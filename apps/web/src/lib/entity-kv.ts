/**
 * Entity key/value storage for the local-first ERP engine.
 *
 * Why this exists: the engine used to keep every collection as one JSON string in `localStorage`, which
 * is capped at ~5 MB (≈ 380 invoices with their journal entries) and writes the whole string
 * synchronously on every save.
 *
 * Browser mode  → memory-first: collections live in memory (synchronous reads/writes, so the engine code
 *                 stays unchanged) and are persisted to IndexedDB in the background (coalesced writes,
 *                 hundreds of MB of quota). Legacy `localStorage` data is migrated once on first boot.
 * Node / tests  → transparent pass-through to `localStorage` (or an in-memory map), exactly as before.
 */

const PREFIX = 'idham_prod_';
const IDB_NAME = 'idham_erp_store_v1';
const IDB_STORE = 'kv';
const MIGRATED_FLAG = 'idham_entity_kv_migrated_v1';
const FLUSH_DELAY_MS = 180;

const hasIdb = typeof indexedDB !== 'undefined' && typeof window !== 'undefined';
/** false = pass-through to localStorage (Node/tests, or IndexedDB unavailable e.g. private mode). */
let useIdb = hasIdb;
const SETTINGS_KEYS = /^idham_prod_(zatca_settings|zakat_settings|overhead_policy)/;

const mem = new Map<string, string>();
const dirty = new Set<string>();
const removed = new Set<string>();
let db: IDBDatabase | null = null;
let ready = !hasIdb; // pass-through mode is ready immediately
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing: Promise<void> | null = null;
let lastPersistError: string | null = null;
let persistedWrites = 0;

export interface EntityKvStats {
  mode: 'INDEXEDDB' | 'LOCALSTORAGE';
  keys: number;
  approxBytes: number;
  pendingWrites: number;
  persistedWrites: number;
  lastError: string | null;
}

function ls(): Storage | null {
  return typeof localStorage !== 'undefined' ? localStorage : null;
}

export function isEntityStoreReady(): boolean {
  return ready;
}

export function kvGetItem(key: string): string | null {
  if (!useIdb) return ls()?.getItem(key) ?? null;
  return mem.has(key) ? (mem.get(key) as string) : null;
}

export function kvSetItem(key: string, value: string): void {
  if (!useIdb) {
    ls()?.setItem(key, value);
    return;
  }
  mem.set(key, value);
  removed.delete(key);
  dirty.add(key);
  scheduleFlush();
}

export function kvRemoveItem(key: string): void {
  if (!useIdb) {
    ls()?.removeItem(key);
    return;
  }
  mem.delete(key);
  dirty.delete(key);
  removed.add(key);
  scheduleFlush();
}

/** All stored keys that start with the entity prefix. */
export function kvKeys(): string[] {
  if (!useIdb) {
    const store = ls();
    const out: string[] = [];
    if (!store) return out;
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && k.startsWith(PREFIX)) out.push(k);
    }
    return out;
  }
  return Array.from(mem.keys()).filter((k) => k.startsWith(PREFIX));
}

function openDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) req.result.createObjectStore(IDB_STORE, { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function loadAll(database: IDBDatabase): Promise<Array<{ key: string; value: string }>> {
  return new Promise((resolve) => {
    try {
      const req = database.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result || []) as Array<{ key: string; value: string }>);
      req.onerror = () => resolve([]);
    } catch {
      resolve([]);
    }
  });
}

function scheduleFlush(): void {
  if (!db) return;
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushEntityStore();
  }, FLUSH_DELAY_MS);
}

/** Writes every pending change to IndexedDB in one transaction. Safe to call at any time. */
export function flushEntityStore(): Promise<void> {
  if (!useIdb || !db) return Promise.resolve();
  if (flushing) return flushing.then(() => (dirty.size || removed.size ? flushEntityStore() : undefined));
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  const putKeys = Array.from(dirty);
  const delKeys = Array.from(removed);
  dirty.clear();
  removed.clear();
  if (putKeys.length === 0 && delKeys.length === 0) return Promise.resolve();
  const database = db;
  flushing = new Promise<void>((resolve) => {
    try {
      const tx = database.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      for (const k of putKeys) {
        const v = mem.get(k);
        if (v !== undefined) store.put({ key: k, value: v });
      }
      for (const k of delKeys) store.delete(k);
      tx.oncomplete = () => {
        persistedWrites += putKeys.length + delKeys.length;
        lastPersistError = null;
        resolve();
      };
      const fail = () => {
        lastPersistError = tx.error?.message || 'تعذر حفظ البيانات في قاعدة المتصفح';
        // keep the changes pending so the next flush retries them
        for (const k of putKeys) dirty.add(k);
        for (const k of delKeys) removed.add(k);
        resolve();
      };
      tx.onerror = fail;
      tx.onabort = fail;
    } catch (e: any) {
      lastPersistError = e?.message || 'تعذر حفظ البيانات في قاعدة المتصفح';
      for (const k of putKeys) dirty.add(k);
      for (const k of delKeys) removed.add(k);
      resolve();
    }
  }).finally(() => {
    flushing = null;
  });
  return flushing;
}

export function getEntityKvStats(): EntityKvStats {
  if (!useIdb) {
    const keys = kvKeys();
    let bytes = 0;
    for (const k of keys) bytes += (k.length + (ls()?.getItem(k)?.length || 0)) * 2;
    return { mode: 'LOCALSTORAGE', keys: keys.length, approxBytes: bytes, pendingWrites: 0, persistedWrites: 0, lastError: null };
  }
  let bytes = 0;
  for (const [k, v] of mem) bytes += (k.length + v.length) * 2;
  return {
    mode: 'INDEXEDDB',
    keys: mem.size,
    approxBytes: bytes,
    pendingWrites: dirty.size + removed.size,
    persistedWrites,
    lastError: lastPersistError,
  };
}

/**
 * Loads persisted collections into memory (and migrates legacy localStorage data once).
 * Must complete before the UI renders. Never rejects: on any IndexedDB failure the engine keeps working
 * from `localStorage` pass-through semantics via memory only (data survives until the tab closes).
 */
export async function bootEntityStore(): Promise<void> {
  if (!hasIdb || ready) {
    ready = true;
    return;
  }
  db = await openDb();
  if (!db) {
    useIdb = false; // IndexedDB unavailable: keep using localStorage so data still survives reloads
    ready = true;
    return;
  }
  if (db) {
    const rows = await loadAll(db);
    for (const r of rows) {
      if (r && typeof r.key === 'string' && typeof r.value === 'string') mem.set(r.key, r.value);
    }
  }
  // One-time migration of legacy localStorage collections (frees the 5 MB quota for good).
  const store = ls();
  if (store && !store.getItem(MIGRATED_FLAG)) {
    const legacy: string[] = [];
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i);
      if (k && k.startsWith(PREFIX) && !SETTINGS_KEYS.test(k)) legacy.push(k);
    }
    for (const k of legacy) {
      const v = store.getItem(k);
      if (v !== null && !mem.has(k)) {
        mem.set(k, v);
        dirty.add(k);
      }
    }
    if (db) {
      await flushEntityStore();
      if (!lastPersistError && dirty.size === 0) {
        for (const k of legacy) store.removeItem(k);
        store.setItem(MIGRATED_FLAG, '1');
      }
    }
  }
  ready = true;
  try {
    // Ask the browser not to evict our data under storage pressure (best effort).
    void (navigator as any)?.storage?.persist?.();
  } catch {
    // ignore
  }
  const flushNow = () => {
    void flushEntityStore();
  };
  window.addEventListener('pagehide', flushNow);
  window.addEventListener('beforeunload', flushNow);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushNow();
  });
}
