/**
 * IDHAM ERP — Unified Real-Time Database & Multi-Device Synchronization Engine
 * Provides 3 synchronized layers:
 * 1. Instant Cross-Tab BroadcastChannel (<5ms reactive UI sync across tabs)
 * 2. IndexedDB Durable Mirror & Offline Outbox Queue
 * 3. Cloud Real-Time Transport: Supabase Postgres + Realtime WebSocket AND NestJS SSE Stream
 */

import { useEffect, useState } from 'react';
import { getStoredCompany } from './storage-company';
import { kvGetItem, kvKeys, kvSetItem } from './entity-kv';

let _runtimeBridge: {
  getApiBaseUrl: () => string;
  getCustomApiUrl: () => string;
  isDemoFallbackEnabled: () => boolean;
  env?: Record<string, string | undefined>;
} = {
  getApiBaseUrl: () => {
    const custom = typeof localStorage !== 'undefined' ? (localStorage.getItem('idham.api_url') || '') : '';
    return (custom || '/api/v1').replace(/\/$/, '');
  },
  getCustomApiUrl: () => (typeof localStorage !== 'undefined' ? (localStorage.getItem('idham.api_url') || '') : ''),
  isDemoFallbackEnabled: () => !(typeof localStorage !== 'undefined' && Boolean(localStorage.getItem('idham.api_url'))),
  env: {},
};

export function registerRealtimeBridge(bridge: Partial<typeof _runtimeBridge>): void {
  _runtimeBridge = { ..._runtimeBridge, ...bridge };
}

const STORAGE_PREFIX = 'idham_prod_';
const COMPANY_KEY = 'idham_company_data';
const SYNC_CFG_KEY = 'idham.realtime.config.v1';
const SYNC_META_KEY = 'idham.realtime.meta.v1';
const CHANNEL_NAME = 'idham_erp_realtime_v1';
const IDB_NAME = 'idham_erp_realtime_db';
const IDB_STORE = 'entities';

export type SyncProviderMode = 'LOCAL_TABS' | 'SUPABASE_REALTIME' | 'NESTJS_SSE';

export interface RealtimeConfig {
  mode: SyncProviderMode;
  supabaseUrl: string;
  supabaseAnonKey: string;
  workspaceKey: string;
  autoSync: boolean;
}

export interface SyncEventItem {
  id: string;
  timestamp: string;
  direction: 'OUTBOUND' | 'INBOUND' | 'TAB_PEER' | 'SYSTEM';
  transport: 'BROADCAST' | 'INDEXEDDB' | 'SUPABASE_WS' | 'SUPABASE_REST' | 'NESTJS_SSE';
  entityKey: string;
  summary: string;
  ok: boolean;
}

export interface RealtimeStateSnapshot {
  initialized: boolean;
  tabId: string;
  mode: SyncProviderMode;
  status: 'CONNECTED' | 'SYNCING' | 'LOCAL_LIVE' | 'OFFLINE' | 'ERROR';
  peerCount: number;
  pendingCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  totalWritesSynced: number;
  totalReadsApplied: number;
  indexedDbReady: boolean;
  supabaseConnected: boolean;
  sseConnected: boolean;
  events: SyncEventItem[];
}

export const SUPABASE_SETUP_SQL = `-- IDHAM ERP Real-Time Multi-Device Sync Schema for Supabase PostgreSQL
CREATE TABLE IF NOT EXISTS public.idham_sync_state (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id text NOT NULL,
  workspace_key text NOT NULL DEFAULT 'default',
  entity_key text NOT NULL,
  payload jsonb NOT NULL DEFAULT '[]'::jsonb,
  version bigint NOT NULL DEFAULT 1,
  updated_by text NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (company_id, workspace_key, entity_key)
);

ALTER TABLE public.idham_sync_state ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'idham_sync_state' AND policyname = 'idham_sync_open_rw'
  ) THEN
    CREATE POLICY "idham_sync_open_rw"
      ON public.idham_sync_state
      FOR ALL
      USING (true)
      WITH CHECK (true);
  END IF;
END $$;

ALTER PUBLICATION supabase_realtime ADD TABLE public.idham_sync_state;
`;

const TAB_ID = `tab-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

let _isApplyingRemote = false;
let _initialized = false;
let _channel: BroadcastChannel | null = null;
let _supabaseWs: WebSocket | null = null;
let _supabaseHbTimer: any = null;
let _sseSource: EventSource | null = null;
let _peerPingTimer: any = null;
let _pushFlushTimer: any = null;
let _idb: IDBDatabase | null = null;

const _peers = new Map<string, number>();
const _pendingKeys = new Set<string>();
const _listeners = new Set<() => void>();

function loadInitialConfig(): RealtimeConfig {
  const env = _runtimeBridge.env || {};
  const envApiUrl = String(env.VITE_API_URL ?? '').trim();
  const customApiUrl = typeof localStorage !== 'undefined' ? (localStorage.getItem('idham.api_url') || '') : '';
  const hasRemoteApi = Boolean(customApiUrl || envApiUrl);
  const defaults: RealtimeConfig = {
    mode: hasRemoteApi ? 'NESTJS_SSE' : 'LOCAL_TABS',
    supabaseUrl: env.VITE_SUPABASE_URL || '',
    supabaseAnonKey: env.VITE_SUPABASE_ANON_KEY || '',
    workspaceKey: 'default',
    autoSync: true,
  };
  if (typeof localStorage === 'undefined') return defaults;
  try {
    const raw = localStorage.getItem(SYNC_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { ...defaults, ...parsed };
    }
  } catch {
    // ignore invalid stored config
  }
  return defaults;
}

let _config: RealtimeConfig = loadInitialConfig();

const _state: RealtimeStateSnapshot = {
  initialized: false,
  tabId: TAB_ID,
  mode: _config.mode,
  status: 'LOCAL_LIVE',
  peerCount: 1,
  pendingCount: 0,
  lastSyncAt: typeof localStorage !== 'undefined' ? localStorage.getItem(SYNC_META_KEY) : null,
  lastError: null,
  totalWritesSynced: 0,
  totalReadsApplied: 0,
  indexedDbReady: false,
  supabaseConnected: false,
  sseConnected: false,
  events: [],
};

function emitChange() {
  for (const l of _listeners) {
    try {
      l();
    } catch {
      // ignore listener errors
    }
  }
}

function logEvent(ev: Omit<SyncEventItem, 'id' | 'timestamp'>) {
  const item: SyncEventItem = {
    id: `se-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...ev,
  };
  _state.events = [item, ..._state.events].slice(0, 60);
  emitChange();
}

export function isApplyingRemoteSync(): boolean {
  return _isApplyingRemote;
}

export function getRealtimeConfig(): RealtimeConfig {
  return { ..._config };
}

export function getRealtimeState(): RealtimeStateSnapshot {
  return {
    ..._state,
    mode: _config.mode,
    pendingCount: _pendingKeys.size,
    events: [..._state.events],
  };
}

export function subscribeRealtimeState(cb: () => void): () => void {
  _listeners.add(cb);
  return () => {
    _listeners.delete(cb);
  };
}

export function useRealtimeSyncState(): RealtimeStateSnapshot {
  const [snap, setSnap] = useState<RealtimeStateSnapshot>(() => getRealtimeState());
  useEffect(() => {
    setSnap(getRealtimeState());
    return subscribeRealtimeState(() => setSnap(getRealtimeState()));
  }, []);
  return snap;
}

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (_idb) return Promise.resolve(_idb);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'entityKey' });
        }
      };
      req.onsuccess = () => {
        _idb = req.result;
        _state.indexedDbReady = true;
        emitChange();
        resolve(_idb);
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

const _mirrorTimers = new Map<string, any>();
/** Coalesces the durable mirror: a burst of writes to one collection produces a single IndexedDB put. */
function scheduleMirror(entityKey: string) {
  if (_mirrorTimers.has(entityKey)) return;
  _mirrorTimers.set(entityKey, setTimeout(() => {
    _mirrorTimers.delete(entityKey);
    try {
      const raw = kvGetItem(`${STORAGE_PREFIX}${entityKey}`);
      if (raw) void mirrorToIndexedDb(entityKey, JSON.parse(raw));
    } catch {
      // ignore
    }
  }, 1500));
}

async function mirrorToIndexedDb(entityKey: string, payload: any) {
  const db = await openIdb();
  if (!db) return;
  try {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put({
      entityKey,
      payload,
      updatedAt: new Date().toISOString(),
    });
  } catch {
    // non-fatal mirror error
  }
}

export async function listIndexedDbStats(): Promise<Array<{ entityKey: string; count: number; updatedAt: string }>> {
  const db = await openIdb();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const rows = (req.result || []).map((r: any) => ({
          entityKey: String(r.entityKey),
          count: Array.isArray(r.payload) ? r.payload.length : 1,
          updatedAt: String(r.updatedAt || ''),
        }));
        resolve(rows.sort((a, b) => a.entityKey.localeCompare(b.entityKey)));
      };
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

export function getAllLocalEntitySnapshots(): Array<{ entityKey: string; payload: any }> {
  if (typeof localStorage === 'undefined') return [];
  const items: Array<{ entityKey: string; payload: any }> = [];
  const keys = new Set<string>(kvKeys());
  // small settings keys may still live in localStorage
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(STORAGE_PREFIX)) keys.add(k);
  }
  for (const k of keys) {
    const entityKey = k.replace(STORAGE_PREFIX, '');
    try {
      items.push({ entityKey, payload: JSON.parse(kvGetItem(k) ?? localStorage.getItem(k) ?? '[]') });
    } catch {
      // skip non-json
    }
  }
  const compRaw = localStorage.getItem(COMPANY_KEY);
  if (compRaw) {
    try {
      items.push({ entityKey: '__company__', payload: [JSON.parse(compRaw)] });
    } catch {
      // ignore
    }
  }
  return items;
}

function applyIncomingDelta(entityKey: string, delta: { upsert?: any; deletedId?: string } | undefined, sourceLabel: string) {
  if (!delta) return;
  try {
    const raw = kvGetItem(`${STORAGE_PREFIX}${entityKey}`);
    let list: any[] = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(list)) list = [];
    if (delta.deletedId) {
      list = list.filter((x) => x?.id !== delta.deletedId);
    } else if (delta.upsert && delta.upsert.id) {
      const idx = list.findIndex((x) => x?.id === delta.upsert.id);
      if (idx >= 0) {
        // never let an older record overwrite a newer local one
        if (Number(list[idx]?.rowVersion || 0) > Number(delta.upsert.rowVersion || 0)) return;
        list[idx] = delta.upsert;
      } else {
        list.unshift(delta.upsert);
      }
    } else {
      return;
    }
    applyIncomingEntityData(entityKey, list, sourceLabel, 'BROADCAST');
  } catch {
    // a malformed delta must never break the receiving tab
  }
}

function applyIncomingEntityData(entityKey: string, payload: any, sourceLabel: string, transport: SyncEventItem['transport']) {
  if (typeof localStorage === 'undefined' || typeof window === 'undefined') return;
  _isApplyingRemote = true;
  try {
    if (entityKey === '__all_reset__') {
      window.dispatchEvent(new CustomEvent('idham_all_purged'));
    } else if (entityKey === '__company__') {
      const companyObj = Array.isArray(payload) ? payload[0] : payload;
      if (companyObj && typeof companyObj === 'object') {
        localStorage.setItem(COMPANY_KEY, JSON.stringify(companyObj));
        window.dispatchEvent(new CustomEvent('idham_company_updated', { detail: companyObj }));
      }
    } else {
      kvSetItem(`${STORAGE_PREFIX}${entityKey}`, JSON.stringify(payload ?? []));
      scheduleMirror(entityKey);
      window.dispatchEvent(new CustomEvent(`idham_${entityKey}_updated`, { detail: payload ?? [] }));
    }
    window.dispatchEvent(new CustomEvent('idham_entity_mutation', { detail: { entityKey, remote: true, sourceLabel } }));
    _state.totalReadsApplied += 1;
    _state.lastSyncAt = new Date().toISOString();
    localStorage.setItem(SYNC_META_KEY, _state.lastSyncAt);
    logEvent({
      direction: 'INBOUND',
      transport,
      entityKey,
      summary: `تطبيق تحديث وارد من ${sourceLabel} (${Array.isArray(payload) ? `${payload.length} سجل` : 'تحديث'})`,
      ok: true,
    });
  } finally {
    _isApplyingRemote = false;
  }
}

function updatePeerCount() {
  const now = Date.now();
  for (const [peerId, seenAt] of _peers.entries()) {
    if (now - seenAt > 25_000) _peers.delete(peerId);
  }
  _state.peerCount = Math.max(1, _peers.size + 1);
  emitChange();
}

function setupBroadcastChannel() {
  if (typeof BroadcastChannel === 'undefined') return;
  if (_channel) {
    try { _channel.close(); } catch {}
  }
  _channel = new BroadcastChannel(CHANNEL_NAME);
  _channel.onmessage = (ev) => {
    const msg = ev?.data;
    if (!msg || msg.tabId === TAB_ID) return;
    if (msg.type === 'PEER_PING' || msg.type === 'PEER_PONG') {
      _peers.set(msg.tabId, Date.now());
      updatePeerCount();
      if (msg.type === 'PEER_PING') {
        try { _channel?.postMessage({ type: 'PEER_PONG', tabId: TAB_ID }); } catch {}
      }
      return;
    }
    if (msg.type === 'PEER_BYE') {
      _peers.delete(msg.tabId);
      updatePeerCount();
      return;
    }
    if (msg.type === 'ENTITY_UPDATE') {
      _peers.set(msg.tabId, Date.now());
      updatePeerCount();
      applyIncomingEntityData(msg.entityKey, msg.payload, `تبويب آخر (${msg.tabId.slice(-4)})`, 'BROADCAST');
    }
    if (msg.type === 'ENTITY_DELTA') {
      // Delta sync: only the changed record travels between tabs (not the whole collection).
      _peers.set(msg.tabId, Date.now());
      updatePeerCount();
      applyIncomingDelta(msg.entityKey, msg.delta, `تبويب آخر (${msg.tabId.slice(-4)})`);
    }
  };
  try {
    _channel.postMessage({ type: 'PEER_PING', tabId: TAB_ID });
  } catch {}

  if (_peerPingTimer) clearInterval(_peerPingTimer);
  _peerPingTimer = setInterval(() => {
    updatePeerCount();
    try { _channel?.postMessage({ type: 'PEER_PING', tabId: TAB_ID }); } catch {}
  }, 9000);
  if (typeof (_peerPingTimer as any)?.unref === 'function') (_peerPingTimer as any).unref();

  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', () => {
      try { _channel?.postMessage({ type: 'PEER_BYE', tabId: TAB_ID }); } catch {}
    });
  }
}

function cleanSupabaseBase(url: string): string {
  return url.trim().replace(/\/$/, '');
}

async function pushToSupabase(entityKeys: string[]) {
  const url = cleanSupabaseBase(_config.supabaseUrl);
  const key = _config.supabaseAnonKey.trim();
  if (!url || !key) return;
  const companyId = getStoredCompany().id;
  const all = getAllLocalEntitySnapshots();
  const targetSet = new Set(entityKeys);
  const rows = all
    .filter((item) => targetSet.size === 0 || targetSet.has(item.entityKey))
    .map((item) => ({
      company_id: companyId,
      workspace_key: _config.workspaceKey || 'default',
      entity_key: item.entityKey,
      payload: item.payload,
      updated_by: TAB_ID,
      updated_at: new Date().toISOString(),
    }));

  if (rows.length === 0) return;

  _state.status = 'SYNCING';
  emitChange();
  try {
    const res = await fetch(`${url}/rest/v1/idham_sync_state?on_conflict=company_id,workspace_key,entity_key`, {
      method: 'POST',
      headers: {
        apikey: key,
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(rows),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`Supabase HTTP ${res.status}: ${txt.slice(0, 120)}`);
    }
    for (const r of rows) _pendingKeys.delete(r.entity_key);
    _state.totalWritesSynced += rows.length;
    _state.lastSyncAt = new Date().toISOString();
    _state.lastError = null;
    _state.status = _state.supabaseConnected ? 'CONNECTED' : 'LOCAL_LIVE';
    if (typeof localStorage !== 'undefined') localStorage.setItem(SYNC_META_KEY, _state.lastSyncAt);
    logEvent({
      direction: 'OUTBOUND',
      transport: 'SUPABASE_REST',
      entityKey: rows.length === 1 ? rows[0].entity_key : `${rows.length} collections`,
      summary: `تمت مزامنة ${rows.length} جدول إلى قاعدة بيانات Supabase السحابية`,
      ok: true,
    });
  } catch (err: any) {
    _state.lastError = err?.message || 'تعذر المزامنة السحابية';
    _state.status = 'ERROR';
    logEvent({
      direction: 'OUTBOUND',
      transport: 'SUPABASE_REST',
      entityKey: entityKeys.join(', ') || '*',
      summary: `تعذر دفع التغييرات إلى السحابة (تم حفظها في قائمة الانتظار): ${_state.lastError}`,
      ok: false,
    });
  } finally {
    emitChange();
  }
}

export async function pullFromCloud(): Promise<{ ok: boolean; count: number; message: string }> {
  const companyId = getStoredCompany().id;
  if (_config.mode === 'SUPABASE_REALTIME' && _config.supabaseUrl && _config.supabaseAnonKey) {
    const url = cleanSupabaseBase(_config.supabaseUrl);
    const key = _config.supabaseAnonKey.trim();
    _state.status = 'SYNCING';
    emitChange();
    try {
      const res = await fetch(
        `${url}/rest/v1/idham_sync_state?company_id=eq.${encodeURIComponent(companyId)}&workspace_key=eq.${encodeURIComponent(_config.workspaceKey || 'default')}&select=entity_key,payload,updated_by,updated_at`,
        {
          headers: {
            apikey: key,
            Authorization: `Bearer ${key}`,
          },
        },
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows: any[] = await res.json();
      for (const r of rows) {
        if (r?.entity_key) {
          applyIncomingEntityData(r.entity_key, r.payload, 'Supabase Cloud', 'SUPABASE_REST');
        }
      }
      _state.status = 'CONNECTED';
      _state.lastError = null;
      emitChange();
      return { ok: true, count: rows.length, message: `تم سحب ومزامنة ${rows.length} مجموعة بيانات من Supabase بنجاح.` };
    } catch (e: any) {
      _state.status = 'ERROR';
      _state.lastError = e?.message || 'فشل السحب';
      emitChange();
      return { ok: false, count: 0, message: `فشل سحب البيانات: ${_state.lastError}` };
    }
  }

  if (_config.mode === 'NESTJS_SSE' && (_runtimeBridge.getCustomApiUrl() || !_runtimeBridge.isDemoFallbackEnabled())) {
    const base = _runtimeBridge.getApiBaseUrl();
    try {
      const res = await fetch(`${base}/realtime/sync/pull?workspaceKey=${encodeURIComponent(_config.workspaceKey || 'default')}`, {
        headers: { 'X-Company-Id': companyId },
        credentials: 'include',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      const list: any[] = body?.entities || [];
      for (const r of list) {
        if (r?.entityKey) {
          applyIncomingEntityData(r.entityKey, r.payload, 'NestJS Server', 'NESTJS_SSE');
        }
      }
      _state.status = 'CONNECTED';
      _state.lastError = null;
      emitChange();
      return { ok: true, count: list.length, message: `تم سحب ${list.length} جدول من قاعدة البيانات المركزية.` };
    } catch (e: any) {
      const msg = e?.message || 'تعذر الاتصال بالسيرفر';
      _state.lastError = msg;
      emitChange();
      return { ok: false, count: 0, message: msg };
    }
  }

  return { ok: true, count: getAllLocalEntitySnapshots().length, message: 'الوضع المحلي النشط متزامن بين جميع تبويبات المتصفح.' };
}

export async function pushAllToCloud(): Promise<{ ok: boolean; count: number; message: string }> {
  const all = getAllLocalEntitySnapshots();
  const companyId = getStoredCompany().id;

  if (_config.mode === 'SUPABASE_REALTIME' && _config.supabaseUrl && _config.supabaseAnonKey) {
    await pushToSupabase(all.map((a) => a.entityKey));
    return {
      ok: !_state.lastError,
      count: all.length,
      message: _state.lastError ? _state.lastError : `تم رفع ومزامنة ${all.length} جدول بنجاح إلى Supabase.`,
    };
  }

  if (_config.mode === 'NESTJS_SSE' && (_runtimeBridge.getCustomApiUrl() || !_runtimeBridge.isDemoFallbackEnabled())) {
    const base = _runtimeBridge.getApiBaseUrl();
    try {
      const res = await fetch(`${base}/realtime/sync/push`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Company-Id': companyId },
        credentials: 'include',
        body: JSON.stringify({
          workspaceKey: _config.workspaceKey || 'default',
          originTab: TAB_ID,
          entities: all.map((a) => ({ entityKey: a.entityKey, payload: Array.isArray(a.payload) ? a.payload : [a.payload] })),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      _pendingKeys.clear();
      _state.lastSyncAt = new Date().toISOString();
      _state.totalWritesSynced += all.length;
      _state.status = 'CONNECTED';
      emitChange();
      return { ok: true, count: all.length, message: `تم رفع ${all.length} جدول إلى قاعدة البيانات المركزية بنجاح.` };
    } catch (e: any) {
      const msg = e?.message || 'فشل الرفع للسيرفر';
      _state.lastError = msg;
      emitChange();
      return { ok: false, count: 0, message: msg };
    }
  }

  // Push across peer browser tabs + IndexedDB mirror
  for (const item of all) {
    void mirrorToIndexedDb(item.entityKey, item.payload);
    try {
      _channel?.postMessage({ type: 'ENTITY_UPDATE', tabId: TAB_ID, entityKey: item.entityKey, payload: item.payload });
    } catch {}
  }
  _state.lastSyncAt = new Date().toISOString();
  _pendingKeys.clear();
  emitChange();
  return { ok: true, count: all.length, message: `تمت مزامنة ${all.length} جدول مع IndexedDB وجميع التبويبات المفتوحة.` };
}

function connectSupabaseRealtimeSocket() {
  if (_supabaseWs) {
    try { _supabaseWs.close(); } catch {}
    _supabaseWs = null;
  }
  if (_supabaseHbTimer) {
    clearInterval(_supabaseHbTimer);
    _supabaseHbTimer = null;
  }
  if (_config.mode !== 'SUPABASE_REALTIME' || !_config.supabaseUrl || !_config.supabaseAnonKey) {
    _state.supabaseConnected = false;
    emitChange();
    return;
  }
  const base = cleanSupabaseBase(_config.supabaseUrl);
  const key = _config.supabaseAnonKey.trim();
  const wsUrl = base.replace(/^http/i, 'ws') + `/realtime/v1/websocket?apikey=${encodeURIComponent(key)}&vsn=1.0.0`;

  try {
    const ws = new WebSocket(wsUrl);
    _supabaseWs = ws;
    let ref = 1;

    ws.onopen = () => {
      _state.supabaseConnected = true;
      _state.status = 'CONNECTED';
      _state.lastError = null;
      emitChange();
      ws.send(
        JSON.stringify({
          topic: 'realtime:public:idham_sync_state',
          event: 'phx_join',
          payload: {
            config: {
              broadcast: { self: false },
              presence: { key: TAB_ID },
              postgres_changes: [{ event: '*', schema: 'public', table: 'idham_sync_state' }],
            },
          },
          ref: String(ref++),
        }),
      );
      _supabaseHbTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(ref++) }));
        }
      }, 28_000);
      if (typeof (_supabaseHbTimer as any)?.unref === 'function') (_supabaseHbTimer as any).unref();
      logEvent({
        direction: 'SYSTEM',
        transport: 'SUPABASE_WS',
        entityKey: 'realtime',
        summary: 'تم فتح قناة البث اللحظي WebSocket مع قاعدة بيانات Supabase بنجاح',
        ok: true,
      });
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data || '{}'));
        if (msg?.event === 'postgres_changes') {
          const rec = msg?.payload?.data?.record;
          if (rec && rec.updated_by !== TAB_ID && rec.entity_key) {
            const curComp = getStoredCompany().id;
            if (!rec.company_id || rec.company_id === curComp) {
              applyIncomingEntityData(rec.entity_key, rec.payload, 'Supabase Live WebSocket', 'SUPABASE_WS');
            }
          }
        }
      } catch {
        // ignore non-json ws frames
      }
    };

    ws.onerror = () => {
      _state.supabaseConnected = false;
      _state.status = 'ERROR';
      _state.lastError = 'تعذر الحفاظ على قناة Supabase WebSocket';
      emitChange();
    };

    ws.onclose = () => {
      _state.supabaseConnected = false;
      if (_supabaseHbTimer) clearInterval(_supabaseHbTimer);
      emitChange();
    };
  } catch (e: any) {
    _state.supabaseConnected = false;
    _state.lastError = e?.message || 'فشل فتح WebSocket';
    emitChange();
  }
}

function connectNestSseStream() {
  if (_sseSource) {
    try { _sseSource.close(); } catch {}
    _sseSource = null;
  }
  const shouldConnect = _config.mode === 'NESTJS_SSE' && (!!_runtimeBridge.getCustomApiUrl() || !_runtimeBridge.isDemoFallbackEnabled());
  if (!shouldConnect || typeof EventSource === 'undefined') {
    _state.sseConnected = false;
    emitChange();
    return;
  }
  const base = _runtimeBridge.getApiBaseUrl().replace(/\/$/, '');
  const companyId = getStoredCompany().id;
  try {
    const es = new EventSource(`${base}/realtime/stream?companyId=${encodeURIComponent(companyId)}`, { withCredentials: true });
    _sseSource = es;
    es.onopen = () => {
      _state.sseConnected = true;
      _state.status = 'CONNECTED';
      emitChange();
      logEvent({
        direction: 'SYSTEM',
        transport: 'NESTJS_SSE',
        entityKey: 'stream',
        summary: 'تم تفعيل قناة البث المباشر SSE مع خادم PostgreSQL المركزي',
        ok: true,
      });
    };
    es.onmessage = (evt) => {
      try {
        const msg = JSON.parse(String(evt.data || '{}'));
        if (msg?.action === 'HEARTBEAT' || msg?.originTab === TAB_ID) return;
        window.dispatchEvent(new CustomEvent('idham_entity_mutation', { detail: { entityKey: msg?.entityKey || '*', remote: true } }));
        _state.totalReadsApplied += 1;
        _state.lastSyncAt = new Date().toISOString();
        logEvent({
          direction: 'INBOUND',
          transport: 'NESTJS_SSE',
          entityKey: msg?.entityKey || '*',
          summary: `تحديث فوري من الخادم (${msg?.reason || msg?.action})`,
          ok: true,
        });
      } catch {
        // ignore parse errors
      }
    };
    es.onerror = () => {
      _state.sseConnected = false;
      emitChange();
    };
  } catch {
    _state.sseConnected = false;
  }
}

export async function testSupabaseConnection(urlInput: string, keyInput: string): Promise<{ ok: boolean; message: string }> {
  const url = cleanSupabaseBase(urlInput);
  const key = keyInput.trim();
  if (!url || !key) return { ok: false, message: 'يرجى إدخال رابط مشروع Supabase ومفتاح Anon Key.' };
  const t0 = Date.now();
  try {
    const res = await fetch(`${url}/rest/v1/idham_sync_state?select=entity_key&limit=1`, {
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    });
    const ms = Date.now() - t0;
    if (res.ok) {
      return { ok: true, message: `متصل بجدول المزامنة اللحظية في Supabase بنجاح! زمن الاستجابة: ${ms}ms` };
    }
    const text = await res.text().catch(() => '');
    if (res.status === 404 || text.includes('does not exist')) {
      return {
        ok: false,
        message: 'تم الوصول إلى Supabase لكن جدول idham_sync_state غير مُنشأ بعد. انسخ سكربت SQL أدناه ونفّذه في SQL Editor.',
      };
    }
    return { ok: false, message: `استجاب Supabase بالرمز ${res.status}: ${text.slice(0, 140)}` };
  } catch (e: any) {
    return { ok: false, message: `تعذر الوصول إلى Supabase: ${e?.message || 'خطأ شبكة'}` };
  }
}

export function saveRealtimeConfig(next: Partial<RealtimeConfig>) {
  _config = { ..._config, ...next };
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(_config));
  }
  _state.mode = _config.mode;
  connectSupabaseRealtimeSocket();
  connectNestSseStream();
  emitChange();
}

export function notifyRealtimeEntityWrite(entityKey: string, payload: any, delta?: { upsert?: any; deletedId?: string }) {
  if (typeof window === 'undefined' || _isApplyingRemote) return;
  scheduleMirror(entityKey);
  try {
    if (delta && (delta.upsert || delta.deletedId)) {
      _channel?.postMessage({ type: 'ENTITY_DELTA', tabId: TAB_ID, entityKey, delta });
    } else {
      _channel?.postMessage({ type: 'ENTITY_UPDATE', tabId: TAB_ID, entityKey, payload });
    }
  } catch {
    // ignore broadcast issues
  }
  _state.lastSyncAt = new Date().toISOString();
  _state.totalWritesSynced += 1;
  logEvent({
    direction: 'OUTBOUND',
    transport: 'BROADCAST',
    entityKey,
    summary: `تحديث محلي وبث فوري للتبويبات (${Array.isArray(payload) ? `${payload.length} سجل` : 'تحديث'})`,
    ok: true,
  });

  if (_config.mode === 'SUPABASE_REALTIME' && _config.autoSync && _config.supabaseUrl && _config.supabaseAnonKey) {
    _pendingKeys.add(entityKey);
    emitChange();
    if (_pushFlushTimer) clearTimeout(_pushFlushTimer);
    _pushFlushTimer = setTimeout(() => {
      const keys = Array.from(_pendingKeys);
      if (keys.length > 0) void pushToSupabase(keys);
    }, 650);
  }
}

export function initRealtimeSyncEngine() {
  if (_initialized || typeof window === 'undefined') return;
  _initialized = true;
  _config = loadInitialConfig();
  _state.mode = _config.mode;
  _state.initialized = true;

  void openIdb();
  setupBroadcastChannel();
  connectSupabaseRealtimeSocket();
  connectNestSseStream();

  // Mirror initial local collections into IndexedDB softly on boot
  setTimeout(() => {
    for (const item of getAllLocalEntitySnapshots()) {
      void mirrorToIndexedDb(item.entityKey, item.payload);
    }
  }, 500);

  logEvent({
    direction: 'SYSTEM',
    transport: 'BROADCAST',
    entityKey: 'boot',
    summary: 'تم تفعيل محرك قاعدة البيانات اللحظية والمزامنة الفورية بين التبويبات',
    ok: true,
  });
}

export function stopRealtimeSyncEngine() {
  if (_peerPingTimer) { clearInterval(_peerPingTimer); _peerPingTimer = null; }
  if (_supabaseHbTimer) { clearInterval(_supabaseHbTimer); _supabaseHbTimer = null; }
  if (_pushFlushTimer) { clearTimeout(_pushFlushTimer); _pushFlushTimer = null; }
  if (_sseSource) { try { _sseSource.close(); } catch {} _sseSource = null; }
  if (_supabaseWs) { try { _supabaseWs.close(); } catch {} _supabaseWs = null; }
  if (_channel) { try { _channel.close(); } catch {} _channel = null; }
  _initialized = false;
  _state.initialized = false;
  _state.supabaseConnected = false;
  _state.sseConnected = false;
  emitChange();
}
