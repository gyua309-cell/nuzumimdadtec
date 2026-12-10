/**
 * Persistent Local Store for Production-Ready ERP Frontend
 * Enables live creation, editing, deletion, and retrieval of records
 * in localStorage when operating on static hosting (GitHub Pages).
 */

import { notifyRealtimeEntityWrite } from './realtime-sync';
import { isEntityStoreReady, kvGetItem, kvKeys, kvRemoveItem, kvSetItem } from './entity-kv';

const STORAGE_PREFIX = 'idham_prod_';
let _uidCounter = 1;

export function uid(prefix = 'id'): string {
  return `${prefix}-${Date.now()}-${(_uidCounter++).toString(36)}`;
}

const DOC_COUNTERS_KEY = 'idham_doc_counters_v1';

/**
 * Monotonic, gap-safe document numbering (ZATCA requires unique, non-reused invoice numbers).
 * The next number is max(last issued number stored for this series, highest number found in the
 * existing records of the same prefix) + 1, so deleting a draft or purging a record never lets a
 * number be issued twice.
 */
export function nextDocNo(counterKey: string, prefix: string, existingNos: Array<string | null | undefined> = [], pad = 4): string {
  let counters: Record<string, number> = {};
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DOC_COUNTERS_KEY) : null;
    counters = raw ? JSON.parse(raw) : {};
  } catch {
    counters = {};
  }
  let max = Number(counters[counterKey] || 0);
  for (const n of existingNos) {
    const s = String(n || '');
    if (!s.startsWith(prefix)) continue;
    const m = s.slice(prefix.length).match(/^(\d+)$/);
    if (m) max = Math.max(max, Number(m[1]));
  }
  const next = max + 1;
  counters[counterKey] = next;
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(DOC_COUNTERS_KEY, JSON.stringify(counters));
  } catch {
    // storage full: numbering still safe for this call because it derives from existing records
  }
  return `${prefix}${String(next).padStart(pad, '0')}`;
}

export const defaultFiscalPeriodsList = [
  { id: 'fp-2026-01', name: 'يناير 2026', startDate: '2026-01-01', endDate: '2026-01-31', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-02', name: 'فبراير 2026', startDate: '2026-02-01', endDate: '2026-02-28', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-03', name: 'مارس 2026', startDate: '2026-03-01', endDate: '2026-03-31', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-04', name: 'أبريل 2026', startDate: '2026-04-01', endDate: '2026-04-30', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-05', name: 'مايو 2026', startDate: '2026-05-01', endDate: '2026-05-31', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-06', name: 'يونيو 2026', startDate: '2026-06-01', endDate: '2026-06-30', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-07', name: 'يوليو 2026', startDate: '2026-07-01', endDate: '2026-07-31', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-08', name: 'أغسطس 2026', startDate: '2026-08-01', endDate: '2026-08-31', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-09', name: 'سبتمبر 2026', startDate: '2026-09-01', endDate: '2026-09-30', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-10', name: 'أكتوبر 2026', startDate: '2026-10-01', endDate: '2026-10-31', status: 'CLOSED', isAdjustmentPeriod: false },
  { id: 'fp-2026-11', name: 'نوفمبر 2026', startDate: '2026-11-01', endDate: '2026-11-30', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2026-12', name: 'ديسمبر 2026', startDate: '2026-12-01', endDate: '2026-12-31', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-01', name: 'يناير 2027', startDate: '2027-01-01', endDate: '2027-01-31', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-02', name: 'فبراير 2027', startDate: '2027-02-01', endDate: '2027-02-28', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-03', name: 'مارس 2027', startDate: '2027-03-01', endDate: '2027-03-31', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-04', name: 'أبريل 2027', startDate: '2027-04-01', endDate: '2027-04-30', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-05', name: 'مايو 2027', startDate: '2027-05-01', endDate: '2027-05-31', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-06', name: 'يونيو 2027', startDate: '2027-06-01', endDate: '2027-06-30', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-07', name: 'يوليو 2027', startDate: '2027-07-01', endDate: '2027-07-31', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-08', name: 'أغسطس 2027', startDate: '2027-08-01', endDate: '2027-08-31', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-09', name: 'سبتمبر 2027', startDate: '2027-09-01', endDate: '2027-09-30', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-10', name: 'أكتوبر 2027', startDate: '2027-10-01', endDate: '2027-10-31', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-11', name: 'نوفمبر 2027', startDate: '2027-11-01', endDate: '2027-11-30', status: 'OPEN', isAdjustmentPeriod: false },
  { id: 'fp-2027-12', name: 'ديسمبر 2027', startDate: '2027-12-01', endDate: '2027-12-31', status: 'OPEN', isAdjustmentPeriod: false },
];

const BUILTIN_DEFAULTS: Record<string, any[]> = {
  fiscal_periods: defaultFiscalPeriodsList,
};

export function getEntityList<T = any>(entityKey: string, initialDefaults: any = []): T[] {
  const fallback =
    entityKey === 'fiscal_periods' && (!initialDefaults || initialDefaults.length === 0)
      ? defaultFiscalPeriodsList
      : initialDefaults && initialDefaults.length > 0
        ? initialDefaults
        : (BUILTIN_DEFAULTS[entityKey] || []);

  if (typeof window === 'undefined') return fallback;
  const scoped = _scope.depth > 0 ? _scope.cache.get(entityKey) : undefined;
  if (scoped) return scoped.list.slice() as T[];
  try {
    const raw = kvGetItem(`${STORAGE_PREFIX}${entityKey}`);
    if (!raw) {
      kvSetItem(`${STORAGE_PREFIX}${entityKey}`, JSON.stringify(fallback));
      return fallback;
    }
    let parsed = JSON.parse(raw);
    if (entityKey === 'fiscal_periods') {
      if (!Array.isArray(parsed) || parsed.length < defaultFiscalPeriodsList.length) {
        const merged = [...defaultFiscalPeriodsList];
        if (Array.isArray(parsed)) {
          for (const p of parsed) {
            const idx = merged.findIndex((m) => m.id === p.id);
            if (idx >= 0) merged[idx] = { ...merged[idx], ...p };
            else merged.push(p);
          }
        }
        kvSetItem(`${STORAGE_PREFIX}${entityKey}`, JSON.stringify(merged));
        parsed = merged;
      }
    }
    if (_scope.depth > 0 && Array.isArray(parsed)) {
      _scope.cache.set(entityKey, { list: parsed, dirty: false });
      return parsed.slice() as T[];
    }
    return parsed;
  } catch {
    return fallback;
  }
}

/**
 * Operation scope. Inside one engine call (one `getDemoFallback`) every collection is parsed from storage at
 * most once and written back at most once:
 *  - reads return a fresh shallow copy of the array (callers can sort/push freely), records are shared;
 *  - saves update the in-memory copy and are serialized once when the call ends (or right before a
 *    local transaction starts), instead of re-stringifying the whole collection for every save;
 *  - the cache never outlives the call, so an aborted call can never leave phantom data behind.
 */
const _scope = { depth: 0, seq: 0, cache: new Map<string, { list: any[]; dirty: boolean }>() };
const _versions = new Map<string, number>();

/** Monotonic write counter per collection (lets derived-data memoization know when to recompute). */
export function getEntityVersion(entityKey: string): number {
  return _versions.get(entityKey) || 0;
}
export function isInOperationScope(): boolean {
  return _scope.depth > 0;
}
/** Identifier of the current outermost operation (changes for every operation). */
export function getOperationScopeId(): number {
  return _scope.seq;
}

function persistList(entityKey: string, list: any[]): void {
  _versions.set(entityKey, (_versions.get(entityKey) || 0) + 1);
  if (_scope.depth > 0) {
    _scope.cache.set(entityKey, { list, dirty: true });
    return;
  }
  kvSetItem(`${STORAGE_PREFIX}${entityKey}`, JSON.stringify(list));
}

export function flushOperationScope(): void {
  for (const [key, c] of _scope.cache) {
    if (c.dirty) {
      kvSetItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(c.list));
      c.dirty = false;
    }
  }
}

export function runInOperationScope<T>(fn: () => T): T {
  if (_scope.depth > 0) return fn();
  _scope.depth++;
  _scope.seq++;
  try {
    return fn();
  } finally {
    try {
      flushOperationScope();
    } finally {
      _scope.cache.clear();
      _scope.depth--;
    }
  }
}

export function saveEntityItem<T extends { id?: string }>(entityKey: string, item: T): T {
  const fallbackDefaults = BUILTIN_DEFAULTS[entityKey] || [];
  const list = getEntityList<any>(entityKey, fallbackDefaults);
  const now = new Date().toISOString();
  let result: any;

  if (item.id) {
    const idx = list.findIndex((x) => x.id === item.id);
    if (idx >= 0) {
      result = {
        ...list[idx],
        ...item,
        updatedAt: now,
        rowVersion: (list[idx].rowVersion || 1) + 1,
      };
      list[idx] = result;
    } else {
      result = {
        ...item,
        createdAt: now,
        updatedAt: now,
        rowVersion: 1,
      };
      list.unshift(result);
    }
  } else {
    result = {
      ...item,
      id: uid(entityKey.slice(0, 3)),
      createdAt: now,
      updatedAt: now,
      rowVersion: 1,
    };
    list.unshift(result);
  }

  if (typeof window !== 'undefined') {
    persistList(entityKey, list);
    window.dispatchEvent(new CustomEvent(`idham_${entityKey}_updated`, { detail: list }));
    window.dispatchEvent(new CustomEvent('idham_entity_mutation', { detail: { entityKey, item: result } }));
    notifyRealtimeEntityWrite(entityKey, list, { upsert: result });
  }
  return result;
}

export function deleteEntityItem(entityKey: string, id: string): boolean {
  const list = getEntityList<any>(entityKey);
  const next = list.filter((x) => x.id !== id);
  if (next.length !== list.length) {
    if (typeof window !== 'undefined') {
      persistList(entityKey, next);
      window.dispatchEvent(new CustomEvent(`idham_${entityKey}_updated`, { detail: next }));
      window.dispatchEvent(new CustomEvent('idham_entity_mutation', { detail: { entityKey, deletedId: id } }));
      notifyRealtimeEntityWrite(entityKey, next, { deletedId: id });
    }
    return true;
  }
  return false;
}

/**
 * Purges lingering demo keys while preserving company settings.
 */
export function purgeAllMockData() {
  flushOperationScope();
  _scope.cache.clear();
  if (typeof window === 'undefined') return;
  const existingCompany = localStorage.getItem('idham_company_data');
  const toRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && (k.startsWith('azm_') || k.startsWith('idham_mock_') || k.startsWith('demo_'))) {
      if (k !== 'idham_company_data') {
        toRemove.push(k);
      }
    }
  }
  for (const k of toRemove) {
    localStorage.removeItem(k);
  }
  // Clear any mock entity lists that had fake data
  const mockKeysToClean = ['invoices', 'assignments', 'employees', 'projects', 'clients', 'journal_entries', 'revenue_runs', 'loans', 'custodies'];
  for (const key of mockKeysToClean) {
    const raw = kvGetItem(`${STORAGE_PREFIX}${key}`);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        // Only clear obsolete legacy demo collections from old builds that had the old hardcoded demo company
        if (Array.isArray(parsed) && parsed.some((x: any) => x.isLegacyMock === true || x.customerName === 'شركة عزم للتكنولوجيا والحلول الرقمية' || x.sellerName === 'شركة عزم للتكنولوجيا والحلول الرقمية')) {
          kvRemoveItem(`${STORAGE_PREFIX}${key}`);
        }
      } catch {
        kvRemoveItem(`${STORAGE_PREFIX}${key}`);
      }
    }
  }

  if (existingCompany) {
    localStorage.setItem('idham_company_data', existingCompany);
  }
  sanitizeLegacyMockData();
  window.dispatchEvent(new CustomEvent('idham_all_purged'));
}

/**
 * Proactively sanitizes lingering mock records injected by obsolete demo builds
 */
export function sanitizeLegacyMockData() {
  flushOperationScope();
  _scope.cache.clear();
  if (typeof window === 'undefined') return;

  // Clean employees: ONLY remove obsolete dummy records, NEVER remove legitimate user employees
  const rawEmps = kvGetItem(`${STORAGE_PREFIX}employees`);
  if (rawEmps) {
    try {
      const parsed: any[] = JSON.parse(rawEmps);
      const cleaned = parsed.filter(
        (e) => !e.isLegacyMock && e.fullNameAr !== 'مهندس برمجيات تجريبي'
      );
      if (cleaned.length !== parsed.length) {
        kvSetItem(`${STORAGE_PREFIX}employees`, JSON.stringify(cleaned));
      }
    } catch {
      kvRemoveItem(`${STORAGE_PREFIX}employees`);
    }
  }

  // Clean invoices: ONLY remove obsolete dummy invoices from the old demo company
  const rawInvs = kvGetItem(`${STORAGE_PREFIX}invoices`);
  if (rawInvs) {
    try {
      const parsed: any[] = JSON.parse(rawInvs);
      const cleaned = parsed.filter(
        (inv) => !inv.isLegacyMock && inv.customerName !== 'شركة عزم للتكنولوجيا والحلول الرقمية' && inv.sellerName !== 'شركة عزم للتكنولوجيا والحلول الرقمية'
      );
      if (cleaned.length !== parsed.length) {
        kvSetItem(`${STORAGE_PREFIX}invoices`, JSON.stringify(cleaned));
      }
    } catch {
      kvRemoveItem(`${STORAGE_PREFIX}invoices`);
    }
  }
}

/**
 * Resets all business records to clean zero baseline (0.00 / empty),
 * while preserving the company registration profile and branding.
 */
export function resetSystemToZero() {
  flushOperationScope();
  _scope.cache.clear();
  if (typeof window === 'undefined') return;
  const company = localStorage.getItem('idham_company_data');
  const toDelete: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(STORAGE_PREFIX)) {
      toDelete.push(k);
    }
  }
  for (const k of toDelete) {
    localStorage.removeItem(k);
  }
  for (const k of kvKeys()) kvRemoveItem(k);
  localStorage.removeItem(DOC_COUNTERS_KEY);
  purgeAllMockData();
  if (company) {
    localStorage.setItem('idham_company_data', company);
  }
  window.dispatchEvent(new CustomEvent('idham_all_purged'));
  notifyRealtimeEntityWrite('__all_reset__', []);
}

/**
 * Executes a synchronous multi-entity localStorage operation atomically:
 * snapshots all specified collections before running `fn()`, and rolls every
 * modified collection back cleanly if any error is thrown mid-flight.
 */
export function runLocalAtomicTx<T>(entityKeys: string[], fn: () => T): T {
  if (typeof localStorage === 'undefined') return fn();
  // serialize pending in-scope writes first so the raw snapshots below are the true pre-transaction state
  flushOperationScope();
  const snapshots = new Map<string, string | null>();
  const uniqueKeys = Array.from(new Set([...entityKeys, 'journal_entries', 'audit_logs']));
  for (const key of uniqueKeys) {
    snapshots.set(key, kvGetItem(`${STORAGE_PREFIX}${key}`));
  }
  try {
    return fn();
  } catch (err) {
    for (const [key, prev] of snapshots.entries()) {
      _scope.cache.delete(key); // drop in-memory edits of the aborted transaction
      _versions.set(key, (_versions.get(key) || 0) + 1);
      if (prev === null) kvRemoveItem(`${STORAGE_PREFIX}${key}`);
      else kvSetItem(`${STORAGE_PREFIX}${key}`, prev);
      if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
        try {
          const parsed = prev ? JSON.parse(prev) : [];
          window.dispatchEvent(new CustomEvent(`idham_${key}_updated`, { detail: parsed }));
        } catch {}
      }
    }
    throw err;
  }
}

/**
 * Replaces an entire entity collection in storage and notifies subscribers/React Query.
 */
export function replaceEntityList<T = any>(entityKey: string, items: T[]): T[] {
  const safeList = Array.isArray(items) ? items : [];
  if (typeof localStorage !== 'undefined') {
    persistList(entityKey, safeList.slice());
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(`idham_${entityKey}_updated`, { detail: safeList }));
    window.dispatchEvent(new CustomEvent('idham_entity_mutation', { detail: { entityKey } }));
    notifyRealtimeEntityWrite(entityKey, safeList);
  }
  return safeList;
}

/**
 * Exports entire system state (Company profile + all entity records) to a JSON file
 */
export function exportAllErpData(): void {
  flushOperationScope();
  _scope.cache.clear();
  if (typeof window === 'undefined') return;
  const bundle: Record<string, any> = {
    exportDate: new Date().toISOString(),
    version: '1.0.0',
    company: localStorage.getItem('idham_company_data') ? JSON.parse(localStorage.getItem('idham_company_data')!) : null,
    entities: {},
  };
  // Collections live in the entity store (IndexedDB-backed); small settings keys may still sit in localStorage.
  const exportKeys = new Set<string>(kvKeys());
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(STORAGE_PREFIX)) exportKeys.add(k);
  }
  for (const k of exportKeys) {
    const entityKey = k.replace(STORAGE_PREFIX, '');
    const raw = kvGetItem(k) ?? localStorage.getItem(k);
    try {
      bundle.entities[entityKey] = JSON.parse(raw as string);
    } catch {
      bundle.entities[entityKey] = raw;
    }
  }
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `idham-erp-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * Restores system state from an uploaded JSON backup file
 */
export function importAllErpData(jsonContent: string): { success: boolean; message: string } {
  flushOperationScope();
  _scope.cache.clear();
  try {
    const parsed = JSON.parse(jsonContent);
    if (parsed.company) {
      localStorage.setItem('idham_company_data', JSON.stringify(parsed.company));
    }
    if (parsed.entities && typeof parsed.entities === 'object') {
      for (const [key, val] of Object.entries(parsed.entities)) {
        kvSetItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(val));
        notifyRealtimeEntityWrite(key, val);
      }
    }
    window.dispatchEvent(new CustomEvent('idham_all_purged'));
    return { success: true, message: 'تم استعادة النسخة الاحتياطية بنجاح' };
  } catch (err: any) {
    return { success: false, message: `فشل استيراد الملف: ${err.message || 'تنسيق غير صالح'}` };
  }
}

// Proactive first-run purge. In the browser it runs after the IndexedDB store has been hydrated
// (see bootstrapEntityStore); in Node/tests the store is ready immediately so it runs at import time.
export function runStartupHousekeeping(): void {
  if (typeof window === 'undefined') return;
  const PURGE_KEY = 'idham_clean_prod_baseline_v8';
  if (!localStorage.getItem(PURGE_KEY)) {
    resetSystemToZero();
    localStorage.setItem(PURGE_KEY, 'true');
  }
}
if (typeof window !== 'undefined' && isEntityStoreReady()) runStartupHousekeeping();
