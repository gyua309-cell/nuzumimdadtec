/**
 * Accounting defaults (configurable GL linkage for the sales cycle).
 *
 * Stored in the `accounting_settings` collection (record id = 'default'):
 *   revenueCode   – default revenue account for invoice lines that do not choose one (40101)
 *   arCode        – customers / accounts-receivable control account (10301)
 *   vatOutputCode – output VAT payable account (20201)
 *
 * Every posted sales document snapshots the codes it used (`arAccountCode` / `vatAccountCode`), so
 * changing a default here only affects NEW documents; credit notes, payments and amendments of an
 * existing invoice always reverse the accounts that the original invoice used.
 */
import { getEntityList, saveEntityItem } from './local-store';
import { getNormalizedAccounts, recordAudit } from './fallback-engine';

export interface AccountingDefaults {
  revenueCode: string;
  arCode: string;
  vatOutputCode: string;
  apCode: string;
  vatInputCode: string;
}

export const FACTORY_ACCOUNTING_DEFAULTS: AccountingDefaults = {
  revenueCode: '40101',
  arCode: '10301',
  vatOutputCode: '20201',
  apCode: '20101',
  vatInputCode: '1250',
};

export function getAccountingDefaults(): AccountingDefaults {
  const saved = getEntityList<any>('accounting_settings', []).find((x) => x.id === 'default') || {};
  return {
    revenueCode: String(saved.revenueCode || FACTORY_ACCOUNTING_DEFAULTS.revenueCode),
    arCode: String(saved.arCode || FACTORY_ACCOUNTING_DEFAULTS.arCode),
    vatOutputCode: String(saved.vatOutputCode || FACTORY_ACCOUNTING_DEFAULTS.vatOutputCode),
    apCode: String(saved.apCode || FACTORY_ACCOUNTING_DEFAULTS.apCode),
    vatInputCode: String(saved.vatInputCode || FACTORY_ACCOUNTING_DEFAULTS.vatInputCode),
  };
}

const ROLE_RULES: Record<keyof AccountingDefaults, { label: string; classRe: RegExp; classLabel: string }> = {
  revenueCode: { label: 'حساب الإيراد الافتراضي', classRe: /REVENUE|INCOME/i, classLabel: 'إيرادات' },
  arCode: { label: 'حساب العملاء (الذمم المدينة)', classRe: /^ASSET/i, classLabel: 'أصول' },
  vatOutputCode: { label: 'حساب ضريبة المخرجات', classRe: /LIABILITY/i, classLabel: 'خصوم' },
  apCode: { label: 'حساب الموردين (الذمم الدائنة)', classRe: /LIABILITY/i, classLabel: 'خصوم' },
  vatInputCode: { label: 'حساب ضريبة المدخلات', classRe: /^ASSET/i, classLabel: 'أصول' },
};

/** Validates and saves the defaults. Accepts account code or id for every field. */
export function saveAccountingDefaults(body: any): AccountingDefaults & { id: string } {
  const accounts = getNormalizedAccounts();
  const current = getAccountingDefaults();
  const next: AccountingDefaults = { ...current };
  for (const field of Object.keys(ROLE_RULES) as Array<keyof AccountingDefaults>) {
    const raw = body?.[field];
    if (raw === undefined || raw === null || String(raw).trim() === '') continue;
    const rule = ROLE_RULES[field];
    const acc = accounts.find((a) => a.code === String(raw).trim() || a.id === String(raw).trim());
    if (!acc) throw new Error(`${rule.label}: الحساب ${raw} غير موجود في شجرة الحسابات`);
    if (!acc.isPosting) throw new Error(`${rule.label}: الحساب ${acc.code} حساب رئيسي (تجميعي) ولا يقبل الترحيل المباشر`);
    if (acc.isActive === false) throw new Error(`${rule.label}: الحساب ${acc.code} غير نشط`);
    if (!rule.classRe.test(String(acc.accountClass || ''))) {
      throw new Error(`${rule.label}: يجب أن يكون الحساب من فئة ${rule.classLabel} (الحساب ${acc.code} من فئة ${acc.accountClass})`);
    }
    next[field] = acc.code;
  }
  const linked = [next.arCode, next.vatOutputCode, next.apCode, next.vatInputCode];
  if (new Set(linked).size !== linked.length) throw new Error('حسابات العملاء والموردين وضريبة المخرجات والمدخلات يجب أن تكون حسابات مختلفة');
  const saved = saveEntityItem('accounting_settings', { id: 'default', ...next });
  recordAudit({
    action: 'UPDATE_ACCOUNTING_DEFAULTS',
    schemaName: 'acc',
    tableName: 'accounting_settings',
    entityId: 'default',
    oldValues: current,
    newValues: next,
    reason: body?.reason || 'تغيير حسابات الربط الافتراضية للمبيعات (يسري على المستندات الجديدة فقط)',
  });
  return saved as any;
}
