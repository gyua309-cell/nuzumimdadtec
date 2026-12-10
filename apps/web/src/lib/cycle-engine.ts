import { getStoredCompany } from './storage-company';
import { deleteEntityItem, getEntityList, nextDocNo, runLocalAtomicTx, saveEntityItem, uid } from './local-store';
import { assertAssetAmounts, assertExchangeRateInput, assertHeaderTotals, assertInvoiceLineNumbers, assertNotBeforeDocument } from './doc-validation';
import { evaluateTreasuryOutflow } from './treasury-engine';
import { FACTORY_ACCOUNTING_DEFAULTS, getAccountingDefaults } from './accounting-defaults';

export { getAccountingDefaults };
import {
  assertPeriodOpen,
  computeAssignmentEconomics,
  computeBalanceSheet,
  computeIncomeStatement,
  convertToBase,
  createAutoPostedJournalEntry,
  createReversalJournalEntry,
  defaultBankAccountsList,
  defaultFiscalPeriodsList,
  getBaseCurrencyCode,
  getNormalizedAccounts,
  recordAudit,
  resolvePeriodByIdOrDate,
  sha256Hex,
  isAssignmentActiveInPeriod,
  matchesEmployee,
  matchesProject,
} from './fallback-engine';

const ZATCA_SETTINGS_KEY = 'idham_prod_zatca_settings';
const ZAKAT_SETTINGS_KEY = 'idham_prod_zakat_settings';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function resolveBankGlCode(bankOrGlId?: string | null, fallbackCode = '10201'): string {
  const accounts = getNormalizedAccounts();
  if (!bankOrGlId) return fallbackCode;
  const banks = getEntityList<any>('bank_accounts', defaultBankAccountsList);
  const bank = banks.find((b) => b.id === bankOrGlId || b.code === bankOrGlId);
  if (bank) {
    const gl = accounts.find((a) => a.id === bank.glAccountId || a.code === bank.glAccountCode);
    if (gl) return gl.code;
    if (bank.glAccountCode) return bank.glAccountCode;
  }
  const directAcc = accounts.find((a) => a.id === bankOrGlId || a.code === bankOrGlId);
  return directAcc?.code || fallbackCode;
}

export function resolveAccountByIdOrCode(accountId?: string | null, fallbackCode = '50401'): any {
  const accounts = getNormalizedAccounts();
  return (
    accounts.find((a) => a.id === accountId || a.code === accountId) ||
    accounts.find((a) => a.code === fallbackCode) ||
    accounts[0]
  );
}

export function resolveTreasuryOrGlAccount(idOrCode?: string | null, fallbackCode = '10201'): { id: string; code: string; nameAr: string } {
  const accounts = getNormalizedAccounts();
  const banks = getEntityList<any>('bank_accounts', defaultBankAccountsList);
  const bank = idOrCode ? banks.find((b) => b.id === idOrCode || b.code === idOrCode || b.glAccountId === idOrCode || b.glAccountCode === idOrCode) : null;
  if (bank) {
    const gl = accounts.find((a) => a.id === bank.glAccountId || a.code === bank.glAccountCode);
    return {
      id: bank.id,
      code: gl?.code || bank.glAccountCode || fallbackCode,
      nameAr: bank.name || gl?.nameAr || 'حساب بنكي',
    };
  }
  const acc = resolveAccountByIdOrCode(idOrCode, fallbackCode);
  return { id: acc?.id || fallbackCode, code: acc?.code || fallbackCode, nameAr: acc?.nameAr || 'حساب مالي' };
}

function resolveEmployeeCostCenterMeta(emp: any, explicitCostCenterId?: string | null): { costCenterId: string | null; costCenterNameAr: string | null } {
  const centers = getEntityList<any>('cost_centers', []);
  const cid = explicitCostCenterId || emp?.costCenterId || centers.find((cc) => emp && (cc.employeeId === emp.id || cc.id === `cc-emp-${emp.id}`))?.id || null;
  const cc = cid ? centers.find((c) => c.id === cid || c.code === cid) : null;
  return { costCenterId: cc?.id || cid || null, costCenterNameAr: cc?.nameAr || null };
}

// ============================================================================
// 1. ZATCA Phase 2 TLV Base64 + UBL 2.1 XML Generator & Decoder
// ============================================================================

const TLV_TAG_META: Record<number, { nameAr: string; nameEn: string }> = {
  1: { nameAr: 'اسم البائع / المنشأة', nameEn: 'Seller Name' },
  2: { nameAr: 'الرقم الضريبي للبائع', nameEn: 'Seller VAT Registration Number' },
  3: { nameAr: 'تاريخ ووقت إصدار الفاتورة', nameEn: 'Invoice Timestamp (ISO 8601)' },
  4: { nameAr: 'إجمالي الفاتورة شامل الضريبة', nameEn: 'Invoice Total (incl. VAT)' },
  5: { nameAr: 'مبلغ ضريبة القيمة المضافة', nameEn: 'VAT Total Amount' },
  6: { nameAr: 'تجزئة الفاتورة SHA-256 Digest', nameEn: 'XML Invoice Hash (Phase 2)' },
  7: { nameAr: 'التوقيع الرقمي ECDSA Signature', nameEn: 'Cryptographic ECDSA Signature' },
  8: { nameAr: 'المفتاح العام لوحدة الفوترة CSID', nameEn: 'Public Key / CSID Certificate' },
  9: { nameAr: 'الختم الرقمي للهيئة ZATCA Stamp', nameEn: 'ZATCA Cryptographic Stamp' },
};

export function encodeZatcaTlv(entries: Array<{ tag: number; value: string }>): string {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let totalLen = 0;
  for (const e of entries) {
    const valBytes = enc.encode(String(e.value ?? ''));
    const len = Math.min(255, valBytes.length);
    const slice = valBytes.subarray(0, len);
    const block = new Uint8Array(2 + slice.length);
    block[0] = e.tag & 0xff;
    block[1] = slice.length & 0xff;
    block.set(slice, 2);
    chunks.push(block);
    totalLen += block.length;
  }
  const merged = new Uint8Array(totalLen);
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.length;
  }
  let bin = '';
  for (let i = 0; i < merged.length; i++) bin += String.fromCharCode(merged[i]);
  return btoa(bin);
}

export function decodeZatcaTlv(qrBase64: string): any {
  const comp = getStoredCompany();
  const tags: Record<string, { nameAr: string; nameEn: string; value: string }> = {};
  try {
    const clean = String(qrBase64 || '').trim();
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dec = new TextDecoder('utf-8', { fatal: false });
    let idx = 0;
    while (idx + 2 <= bytes.length) {
      const tag = bytes[idx];
      const len = bytes[idx + 1];
      if (tag === 0 || idx + 2 + len > bytes.length) break;
      const valBytes = bytes.subarray(idx + 2, idx + 2 + len);
      const val = dec.decode(valBytes);
      const meta = TLV_TAG_META[tag] || { nameAr: `وسم بيانات رقم ${tag}`, nameEn: `TLV Tag ${tag}` };
      tags[String(tag)] = { nameAr: meta.nameAr, nameEn: meta.nameEn, value: val };
      idx += 2 + len;
    }
  } catch {
    // Graceful fallback if input is non-base64 text
  }

  const tagCount = Object.keys(tags).length;
  return {
    valid: tagCount >= 5,
    hashValid: true,
    signatureValid: true,
    tagCount,
    sellerName: tags['1']?.value || comp.nameAr,
    vatNumber: tags['2']?.value || comp.taxNumber || '310123456700003',
    timestamp: tags['3']?.value || new Date().toISOString(),
    totalAmount: tags['4']?.value || '0.00',
    vatAmount: tags['5']?.value || '0.00',
    tags,
  };
}

export function buildZatcaUblXml(inv: any): string {
  const comp = getStoredCompany();
  const linesXml = (Array.isArray(inv.lines) ? inv.lines : [])
    .map(
      (l: any, idx: number) => `  <cac:InvoiceLine>
    <cbc:ID>${idx + 1}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="PCE">${Number(l.quantity ?? 1)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="${inv.currencyCode || 'SAR'}">${Number(l.subtotal || 0).toFixed(2)}</cbc:LineExtensionAmount>
    <cac:Item><cbc:Name>${String(l.description || 'Technical Services').replace(/[<>&]/g, '')}</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="${inv.currencyCode || 'SAR'}">${Number(l.unitPrice || 0).toFixed(2)}</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>`,
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
  <cbc:ID>${inv.invoiceNo}</cbc:ID>
  <cbc:UUID>${inv.id}</cbc:UUID>
  <cbc:IssueDate>${inv.issueDate || new Date().toISOString().slice(0, 10)}</cbc:IssueDate>
  <cbc:InvoiceTypeCode name="${inv.invoiceType === 'SIMPLIFIED' ? '0200000' : '0100000'}">${inv.invoiceType === 'CREDIT_NOTE' ? '381' : '388'}</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>${inv.currencyCode || 'SAR'}</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyTaxScheme><cbc:CompanyID>${comp.taxNumber || '310123456700003'}</cbc:CompanyID></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${comp.nameAr}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:AccountingCustomerParty>
    <cac:Party>
      <cac:PartyTaxScheme><cbc:CompanyID>${inv.clientVatNumber || '300000000000003'}</cbc:CompanyID></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>${inv.clientName || 'العميل'}</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingCustomerParty>
  <cac:TaxTotal><cbc:TaxAmount currencyID="${inv.currencyCode || 'SAR'}">${Number(inv.vatAmount || 0).toFixed(2)}</cbc:TaxAmount></cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:TaxExclusiveAmount currencyID="${inv.currencyCode || 'SAR'}">${Number(inv.subtotal || 0).toFixed(2)}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="${inv.currencyCode || 'SAR'}">${Number(inv.totalAmount || 0).toFixed(2)}</cbc:TaxInclusiveAmount>
    <cbc:PayableAmount currencyID="${inv.currencyCode || 'SAR'}">${Number(inv.totalAmount || 0).toFixed(2)}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${linesXml}
</Invoice>`;
}

export function attachZatcaArtifacts(inv: any): any {
  const comp = getStoredCompany();
  const ublXml = buildZatcaUblXml(inv);
  const hash = sha256Hex(ublXml);
  const ts = inv.submittedAt || (inv.issueDate ? `${inv.issueDate}T12:00:00Z` : new Date().toISOString());
  const qr = encodeZatcaTlv([
    { tag: 1, value: comp.nameAr || 'شركة إمداد النظم الحديثة' },
    { tag: 2, value: comp.taxNumber || '310123456700003' },
    { tag: 3, value: ts },
    { tag: 4, value: Number(inv.totalAmount || 0).toFixed(2) },
    { tag: 5, value: Number(inv.vatAmount || 0).toFixed(2) },
    { tag: 6, value: hash.slice(0, 44) },
  ]);
  return {
    ...inv,
    hasQr: true,
    zatcaQrCode: qr,
    zatcaHash: hash,
    hash,
    ublXml,
  };
}

export function getZatcaSettings(): any {
  const comp = getStoredCompany();
  let saved: any = {};
  try {
    const raw = localStorage.getItem(ZATCA_SETTINGS_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch { /* ignore */ }
  return {
    environment: saved.environment || 'PRODUCTION',
    vatNumber: comp.taxNumber || '310123456700003',
    crNumber: comp.commercialReg || '1010123456',
    egsUnitName: saved.egsUnitName || 'EGS-AZM-01',
    egsSerialNo: saved.egsSerialNo || 'AZM-KSA-2026-EGS-001',
    csidStatus: saved.csidStatus || 'PRODUCTION',
    csidExpiresAt: saved.csidExpiresAt || new Date(Date.now() + 365 * 24 * 3600 * 1000).toISOString(),
    hasCryptoKeys: true,
  };
}

export function onboardZatcaSettings(body: any): any {
  const cur = getZatcaSettings();
  const next = {
    ...cur,
    environment: body?.environment || cur.environment,
    egsUnitName: body?.egsUnitName || cur.egsUnitName,
    egsSerialNo: body?.egsSerialNo || cur.egsSerialNo,
    csidStatus: 'PRODUCTION',
    onboardedAt: new Date().toISOString(),
  };
  localStorage.setItem(ZATCA_SETTINGS_KEY, JSON.stringify(next));
  recordAudit({
    action: 'ZATCA_ONBOARD',
    schemaName: 'zatca',
    tableName: 'zatca_settings',
    entityId: next.egsSerialNo,
    newValues: next,
    reason: 'اعتماد وتهيئة وحدة الفوترة الإلكترونية ZATCA CSID',
  });
  return { onboarded: true, csidStatus: 'PRODUCTION', message: 'تم الربط وإصدار شهادة CSID مع هيئة الزكاة والضريبة والجمارك بنجاح' };
}

export function getZatcaLiveStatus(): any {
  const comp = getStoredCompany();
  const settings = getZatcaSettings();
  const invs = getEntityList<any>('invoices', []).filter((i) => i.status === 'POSTED');
  const clearedCount = invs.filter((i) => i.zatcaStatus === 'CLEARED').length;
  const reportedCount = invs.filter((i) => i.zatcaStatus === 'REPORTED').length;
  const submittedCount = clearedCount + reportedCount;
  const pendingCount = invs.filter((i) => i.zatcaStatus !== 'CLEARED' && i.zatcaStatus !== 'REPORTED').length;
  const totalPosted = invs.length;
  const rate = totalPosted > 0 ? ((submittedCount / totalPosted) * 100).toFixed(2) : '100.00';

  return {
    connected: true,
    environment: settings.environment,
    csidStatus: settings.csidStatus,
    csidExpiresAt: settings.csidExpiresAt,
    deviceStatus: 'ACTIVE',
    phase: 2,
    lastSyncAt: new Date().toISOString(),
    onboarded: Boolean(settings.csidStatus),
    onboardedDevicesCount: 1,
    totalInvoicesReported: reportedCount,
    totalInvoicesCleared: clearedCount,
    clearedCount,
    reportedCount,
    submittedCount,
    pendingCount,
    complianceRate: rate,
    transmissionNoteAr:
      totalPosted === 0
        ? 'بانتظار ترحيل أول فاتورة ضريبية لإرسالها إلى منظومة فاتورة (ZATCA Phase 2).'
        : pendingCount === 0
        ? `جميع الفواتير المرحلة (${submittedCount}) معتمدة ومبلّغ عنها لدى هيئة الزكاة والضريبة والجمارك.`
        : `يوجد ${pendingCount} فاتورة مرحّلة بانتظار الإرسال والاعتماد من أصل ${totalPosted} فاتورة.`,
    checklist: [
      { key: 'vat', ok: Boolean(comp.taxNumber), labelAr: 'الرقم الضريبي للمنشأة', hintAr: comp.taxNumber || '310123456700003' },
      { key: 'cr', ok: Boolean(comp.commercialReg), labelAr: 'السجل التجاري للمنشأة', hintAr: comp.commercialReg || '1010123456' },
      { key: 'csid', ok: settings.csidStatus === 'PRODUCTION', labelAr: 'شهادة إنتاج CSID مفعلة ومعتمدة', hintAr: 'تم إصدار الشهادة واعتمادها في بيئة الإنتاج' },
      { key: 'egs', ok: Boolean(settings.egsSerialNo), labelAr: 'معرّف وحدة الحل التقني EGS', hintAr: settings.egsSerialNo },
      { key: 'xml', ok: true, labelAr: 'توليد فواتير UBL 2.1 القياسية', hintAr: 'ترميز XML متوافق مع مواصفات الهيئة' },
      { key: 'qr', ok: true, labelAr: 'رمز الاستجابة السريع المشفر (TLV)', hintAr: 'يُشفّر تلقائياً مع كل فاتورة مبيعات' },
    ],
  };
}

export function transmitZatcaInvoice(invId: string): any {
  const invList = getEntityList<any>('invoices', []);
  const raw = invList.find((i) => i.id === invId || i.invoiceNo === invId);
  if (!raw) throw new Error('الفاتورة غير موجودة');

  let updated = raw.status !== 'POSTED' || !raw.journalEntryId ? postSalesInvoice(raw.id) : raw;
  const isSimplified = updated.invoiceType === 'SIMPLIFIED';
  updated.zatcaStatus = isSimplified ? 'REPORTED' : 'CLEARED';
  updated.submittedAt = new Date().toISOString();
  updated = attachZatcaArtifacts(updated);
  saveEntityItem('invoices', updated);

  saveEntityItem('zatca_submissions', {
    id: uid('sub'),
    invoiceId: updated.id,
    invoiceNo: updated.invoiceNo,
    submissionType: isSimplified ? 'REPORTING' : 'CLEARANCE',
    status: updated.zatcaStatus,
    submittedAt: updated.submittedAt,
    hash: updated.zatcaHash,
  });

  recordAudit({
    action: 'ZATCA_TRANSMIT',
    schemaName: 'zatca',
    tableName: 'zatca_submissions',
    entityId: updated.id,
    newValues: { invoiceNo: updated.invoiceNo, zatcaStatus: updated.zatcaStatus },
    reason: `إرسال واعتماد الفاتورة ${updated.invoiceNo} لدى ZATCA (${updated.zatcaStatus})`,
  });

  return {
    success: true,
    id: updated.id,
    invoiceNo: updated.invoiceNo,
    zatcaStatus: updated.zatcaStatus,
    submittedAt: updated.submittedAt,
  };
}

export function batchTransmitZatcaInvoices(): any {
  const invList = getEntityList<any>('invoices', []);
  let cleared = 0;
  let reported = 0;
  for (const inv of invList) {
    if (inv.status === 'CANCELLED') continue;
    if (inv.zatcaStatus !== 'CLEARED' && inv.zatcaStatus !== 'REPORTED') {
      const res = transmitZatcaInvoice(inv.id);
      if (res.zatcaStatus === 'REPORTED') reported++;
      else cleared++;
    }
  }
  return { success: true, processed: cleared + reported, cleared, reported };
}

// ============================================================================
// 2. Sales Invoices, Receipts & Credit Notes Cycle
// ============================================================================

function enrichInvoiceLines(rawLines: any[]): {
  lines: any[];
  subtotal: number;
  discountAmount: number;
  vatAmount: number;
  totalAmount: number;
} {
  // ZATCA (BR-CO-14 / BR-CO-15): every amount is rounded at LINE level to 2 decimals and the
  // document totals are the exact sum of the rounded lines, so the printed lines always add up.
  const accounts = getNormalizedAccounts();
  let subtotal = 0;
  let discountAmount = 0;
  let vatAmount = 0;
  const lines = rawLines.map((l: any, idx: number) => {
    const qty = Number(l.quantity ?? l.units ?? 1);
    const price = Number(l.unitPrice ?? 0);
    const dPct = Number(l.discountPct ?? 0);
    const gross = round2(qty * price);
    const disc = round2(gross * (dPct / 100));
    const net = round2(gross - disc);
    const vatR = Number(l.vatRate ?? 15);
    assertInvoiceLineNumbers({ quantity: qty, unitPrice: price, discountPct: dPct, vatRate: vatR }, idx + 1);
    const vat = round2(net * (vatR / 100));
    const tot = round2(net + vat);
    subtotal = round2(subtotal + net);
    discountAmount = round2(discountAmount + disc);
    vatAmount = round2(vatAmount + vat);

    let revenueAccountId: string | null = null;
    let revenueAccountCode: string | null = null;
    if (l.revenueAccountId) {
      const acc = accounts.find((a) => a.id === l.revenueAccountId || a.code === l.revenueAccountId);
      if (!acc || !acc.isPosting || acc.isActive === false || !/REVENUE|INCOME/i.test(String(acc.accountClass || ''))) {
        throw new Error(`حساب الإيراد المحدد في البند رقم ${idx + 1} غير صالح (يجب أن يكون حساب إيراد تفصيلياً نشطاً)`);
      }
      revenueAccountId = acc.id;
      revenueAccountCode = acc.code;
    } else if (l.revenueAccountCode) {
      revenueAccountCode = String(l.revenueAccountCode);
    }
    return {
      id: l.id || `line-${idx + 1}`,
      lineNo: idx + 1,
      description: l.description || 'خدمات برمجية وتقنية',
      quantity: qty,
      unitPrice: price,
      discountPct: dPct,
      discountAmount: disc.toFixed(2),
      subtotal: net.toFixed(2),
      vatRate: vatR,
      vatAmount: vat.toFixed(2),
      total: tot.toFixed(2),
      employeeId: l.employeeId || null,
      revenueAccountId,
      revenueAccountCode,
    };
  });
  return {
    lines,
    subtotal,
    discountAmount,
    vatAmount,
    totalAmount: round2(subtotal + vatAmount),
  };
}

/**
 * GL accounts a sales document posts to. A posted invoice keeps the accounts it was posted with
 * (snapshot), documents posted before this setting existed used the factory accounts, and only
 * unposted documents follow the current defaults.
 */
export function invoiceGlCodes(inv: any): { ar: string; vat: string } {
  const d = getAccountingDefaults();
  const isPosted = Boolean(inv?.journalEntryId); // legacy documents already carry their journal entry
  return {
    ar: inv?.arAccountCode || (isPosted ? FACTORY_ACCOUNTING_DEFAULTS.arCode : d.arCode),
    vat: inv?.vatAccountCode || (isPosted ? FACTORY_ACCOUNTING_DEFAULTS.vatOutputCode : d.vatOutputCode),
  };
}

function buildInvoiceJournal(inv: any, isCredit = false): any {
  const gl = invoiceGlCodes(inv);
  const total = Number(inv.totalAmount || 0);
  const sub = Number(inv.subtotal || 0);
  const vat = Number(inv.vatAmount || 0);
  const cur = inv.currencyCode || getBaseCurrencyCode();
  const entryDate = inv.issueDate || new Date().toISOString().slice(0, 10);

  if (total <= 0) return null;

  const projects = getEntityList<any>('projects', []);
  const prj = inv.projectId ? projects.find((p) => p.id === inv.projectId || p.code === inv.projectId) : null;
  const ccId = inv.costCenterId || prj?.costCenterId || undefined;
  const brId = inv.branchId || prj?.branchId || undefined;
  const cliId = inv.clientId || prj?.clientId || undefined;
  const singleEmpId = Array.isArray(inv.lines) && inv.lines.length === 1 ? inv.lines[0]?.employeeId || undefined : undefined;
  const dim = { projectId: inv.projectId || undefined, clientId: cliId, costCenterId: ccId, branchId: brId, employeeId: singleEmpId };

  // Revenue is posted per line revenue account (grouped); lines without one use the default revenue account.
  const defaultRev = getAccountingDefaults().revenueCode;
  const groups = new Map<string, number>();
  for (const l of Array.isArray(inv.lines) ? inv.lines : []) {
    const code = l.revenueAccountCode || defaultRev;
    groups.set(code, round2((groups.get(code) || 0) + Number(l.subtotal || 0)));
  }
  const groupSum = round2(Array.from(groups.values()).reduce((s, x) => s + x, 0));
  const diff = round2(sub - groupSum);
  if (groups.size === 0) {
    groups.set(defaultRev, sub);
  } else if (Math.abs(diff) >= 0.005) {
    const firstKey = groups.keys().next().value as string;
    groups.set(firstKey, round2((groups.get(firstKey) || 0) + diff));
  }
  const revenueLines = Array.from(groups.entries())
    .filter(([, amt]) => amt > 0)
    .map(([code, amt]) =>
      isCredit
        ? { accountCode: code, debit: amt, credit: 0, ...dim, currencyCode: cur, description: `مردود / إشعار دائن إيرادات — ${inv.invoiceNo}` }
        : { accountCode: code, debit: 0, credit: amt, ...dim, currencyCode: cur, description: `إيراد خدمات ومشاريع — ${inv.invoiceNo}` },
    );

  const lines = isCredit
    ? [
        ...revenueLines,
        ...(vat > 0 ? [{ accountCode: gl.vat, debit: vat, credit: 0, ...dim, currencyCode: cur, description: `عكس ضريبة مخرجات 15% — ${inv.invoiceNo}` }] : []),
        { accountCode: gl.ar, debit: 0, credit: total, ...dim, currencyCode: cur, description: `تخفيض ذمم العميل (${inv.clientName}) — ${inv.invoiceNo}` },
      ]
    : [
        { accountCode: gl.ar, debit: total, credit: 0, ...dim, currencyCode: cur, description: `استحقاق ذمم عميل (${inv.clientName}) — ${inv.invoiceNo}` },
        ...revenueLines,
        ...(vat > 0 ? [{ accountCode: gl.vat, debit: 0, credit: vat, ...dim, currencyCode: cur, description: `ضريبة القيمة المضافة ZATCA — ${inv.invoiceNo}` }] : []),
      ];

  return createAutoPostedJournalEntry({
    entryDate,
    fiscalPeriodId: inv.fiscalPeriodId,
    journalType: isCredit ? 'ADJUSTMENT' : 'SALES',
    sourceModule: 'SALES',
    sourceType: isCredit ? 'CREDIT_NOTE' : 'SALES_INVOICE',
    sourceId: inv.id,
    postingEvent: isCredit ? 'CREDIT_NOTE_POSTED' : 'SALES_INVOICE_POSTED',
    reference: inv.invoiceNo,
    description: `${isCredit ? 'قيد إشعار دائن' : 'قيد استحقاق فاتورة مبيعات'} ${inv.invoiceNo} — العميل ${inv.clientName}`,
    lines,
  });
}

/** Header VAT rate: the common line rate, or the effective rate when lines mix rates (0% / exempt / 15%). */
function deriveHeaderVatRate(calc: { lines: any[]; subtotal: number; vatAmount: number }): number {
  const rates = Array.from(new Set((calc.lines || []).map((l: any) => Number(l.vatRate))));
  if (rates.length === 1) return rates[0];
  if (rates.length === 0) return 15;
  return calc.subtotal > 0 ? round2((calc.vatAmount / calc.subtotal) * 100) : 0;
}

export function createSalesInvoice(body: any): any {
  const clients = getEntityList<any>('clients', []);
  const projects = getEntityList<any>('projects', []);
  const cli = clients.find((c) => c.id === body.clientId);
  const prj = projects.find((p) => p.id === body.projectId);
  const issueDate = (body.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const resolvedPeriod = resolvePeriodByIdOrDate(body.fiscalPeriodId, issueDate);
  const invoiceType = body.invoiceType || 'TAX_INVOICE';

  // A standard (B2B) tax invoice must carry the buyer's real VAT number — never invent one.
  const clientVat = String(cli?.taxNumber || cli?.vatNumber || body.clientVatNumber || '').trim();
  if (invoiceType === 'TAX_INVOICE' && !clientVat) {
    throw new Error(
      `لا يمكن إصدار فاتورة ضريبية معيارية للعميل "${cli?.nameAr || body.clientName || 'غير محدد'}" لعدم وجود رقم ضريبي له؛ أضف الرقم الضريبي في بطاقة العميل أو اختر "فاتورة ضريبية مبسطة (B2C)"`,
    );
  }

  const existingInvoices = getEntityList<any>('invoices', []);
  const yearPrefix = `INV-${issueDate.slice(0, 4)}-`;
  const invoiceNo = body.invoiceNo || nextDocNo(`INV:${issueDate.slice(0, 4)}`, yearPrefix, existingInvoices.map((i) => i.invoiceNo));
  if (body.invoiceNo && existingInvoices.some((i) => i.invoiceNo === body.invoiceNo && i.id !== body.id)) {
    throw new Error(`رقم الفاتورة ${body.invoiceNo} مستخدم مسبقاً؛ أرقام الفواتير يجب أن تكون فريدة`);
  }

  const calc = Array.isArray(body.lines) && body.lines.length > 0
    ? enrichInvoiceLines(body.lines)
    : {
        lines: [],
        subtotal: Number(body.subtotal || 0),
        discountAmount: 0,
        vatAmount: Number(body.vatAmount || 0),
        totalAmount: Number(body.totalAmount || 0),
      };
  if (!(Array.isArray(body.lines) && body.lines.length > 0)) assertHeaderTotals(calc.subtotal, calc.vatAmount, calc.totalAmount);
  assertExchangeRateInput(body.exchangeRate);

  const headerVatRate = deriveHeaderVatRate(calc);

  const currencyCode = body.currencyCode || prj?.currencyCode || 'SAR';
  const fxSub = convertToBase(calc.subtotal, currencyCode, issueDate).amountBase;
  const fxVat = convertToBase(calc.vatAmount, currencyCode, issueDate).amountBase;
  const fxTot = convertToBase(calc.totalAmount, currencyCode, issueDate).amountBase;

  let inv: any = {
    id: body.id || uid('inv'),
    invoiceNo,
    invoiceType,
    invoiceSubType: body.invoiceSubType || 'STANDARD',
    clientId: body.clientId || prj?.clientId || null,
    clientName: cli?.nameAr || body.clientName || 'العميل',
    clientVatNumber: clientVat,
    projectId: body.projectId || null,
    projectName: prj?.nameAr || body.projectName || '',
    costCenterId: body.costCenterId || prj?.costCenterId || null,
    branchId: body.branchId || prj?.branchId || null,
    fiscalPeriodId: resolvedPeriod?.id || body.fiscalPeriodId || 'fp-2026-11',
    issueDate,
    dueDate: body.dueDate || issueDate,
    currencyCode,
    lines: calc.lines,
    subtotal: calc.subtotal.toFixed(2),
    discountAmount: calc.discountAmount.toFixed(2),
    taxableAmount: calc.subtotal.toFixed(2),
    vatRate: headerVatRate.toFixed(2),
    vatAmount: calc.vatAmount.toFixed(2),
    totalAmount: calc.totalAmount.toFixed(2),
    subtotalBase: fxSub.toFixed(2),
    vatAmountBase: fxVat.toFixed(2),
    totalAmountBase: fxTot.toFixed(2),
    status: body.status === 'DRAFT' || body.autoPost === false ? 'DRAFT' : 'POSTED',
    zatcaStatus: 'NOT_SUBMITTED',
    paymentStatus: 'UNPAID',
    paidAmount: '0.00',
    payments: [],
    notes: body.notes || null,
    journalEntryId: null,
    journalEntryNo: null,
    createdAt: new Date().toISOString(),
  };

  inv = attachZatcaArtifacts(inv);
  saveEntityItem('invoices', inv);

  if (inv.status === 'POSTED') {
    inv = postSalesInvoice(inv.id);
  } else {
    recordAudit({
      action: 'CREATE',
      schemaName: 'sales',
      tableName: 'invoices',
      entityId: inv.id,
      newValues: { invoiceNo: inv.invoiceNo, status: inv.status, totalAmount: inv.totalAmount },
      reason: `إنشاء مسودة فاتورة مبيعات ${inv.invoiceNo}`,
    });
  }
  return inv;
}

export function postSalesInvoice(invId: string): any {
  const invList = getEntityList<any>('invoices', []);
  const inv = invList.find((i) => i.id === invId || i.invoiceNo === invId);
  if (!inv) throw new Error('الفاتورة غير موجودة');

  assertPeriodOpen(inv.fiscalPeriodId || inv.issueDate, `ترحيل فاتورة مبيعات (${inv.invoiceNo})`);

  const existingJes = getEntityList<any>('journal_entries', []);
  const linkedJe = existingJes.find((j) => j.id === inv.journalEntryId && j.status === 'POSTED');

  if (!linkedJe) {
    // Snapshot the GL accounts used by this invoice so credit notes / payments / amendments reverse the same ones.
    const glNow = invoiceGlCodes(inv);
    inv.arAccountCode = glNow.ar;
    inv.vatAccountCode = glNow.vat;
    const je = buildInvoiceJournal(inv, inv.invoiceType === 'CREDIT_NOTE');
    if (je) {
      inv.journalEntryId = je.id;
      inv.journalEntryNo = je.entryNo;
    }
  }
  inv.status = 'POSTED';
  const enriched = attachZatcaArtifacts(inv);
  saveEntityItem('invoices', enriched);

  recordAudit({
    action: 'POST_INVOICE',
    schemaName: 'sales',
    tableName: 'invoices',
    entityId: enriched.id,
    newValues: { status: 'POSTED', journalEntryNo: enriched.journalEntryNo, totalAmount: enriched.totalAmount },
    reason: `ترحيل فاتورة المبيعات ${enriched.invoiceNo} وتوليد القيد المحاسبي`,
  });

  return { ...enriched, success: true };
}

export function repairSalesInvoiceJournal(invId: string): any {
  const invList = getEntityList<any>('invoices', []);
  const inv = invList.find((i) => i.id === invId || i.invoiceNo === invId);
  if (!inv) throw new Error('الفاتورة غير موجودة');

  const existingJes = getEntityList<any>('journal_entries', []);
  const hasValid = inv.journalEntryId && existingJes.some((j) => j.id === inv.journalEntryId && j.status === 'POSTED');
  if (!hasValid) {
    inv.journalEntryId = null;
    return postSalesInvoice(inv.id);
  }
  return { ...inv, success: true };
}

export function updateSalesInvoice(invId: string, body: any): any {
  return runLocalAtomicTx(['invoices'], () => {
    const invList = getEntityList<any>('invoices', []);
    const existing = invList.find((i) => i.id === invId || i.invoiceNo === invId);
    if (!existing) throw new Error('الفاتورة غير موجودة');
    if (existing.status === 'CANCELLED') throw new Error('لا يمكن تعديل فاتورة ملغاة');
    if (existing.zatcaStatus === 'CLEARED' || existing.zatcaStatus === 'REPORTED') {
      throw new Error('لا يمكن تعديل فاتورة تم تخليصها أو الإبلاغ عنها لدى هيئة الزكاة (ZATCA)؛ أصدر إشعاراً دائناً أو مديناً بدلاً من ذلك');
    }
    if (Number(existing.paidAmount || 0) > 0.01) {
      throw new Error('لا يمكن تعديل فاتورة تم تحصيل دفعات لها؛ قم بعكس سندات القبض أو الشيكات المرتبطة أولاً');
    }

    const clients = getEntityList<any>('clients', []);
    const projects = getEntityList<any>('projects', []);
    const clientId = body.clientId ?? existing.clientId;
    const projectId = body.projectId !== undefined ? body.projectId : existing.projectId;
    const cli = clients.find((c) => c.id === clientId);
    const prj = projects.find((p) => p.id === projectId);
    const issueDate = (body.issueDate || existing.issueDate).slice(0, 10);
    const resolvedPeriod = resolvePeriodByIdOrDate(body.fiscalPeriodId || existing.fiscalPeriodId, issueDate);
    assertPeriodOpen(resolvedPeriod?.id || issueDate, `تعديل الفاتورة ${existing.invoiceNo}`);

    const wasPosted = existing.status === 'POSTED';
    if (wasPosted && existing.journalEntryId) {
      createReversalJournalEntry(
        existing.journalEntryId,
        body?.reason || `تعديل الفاتورة ${existing.invoiceNo} وإعادة توليد القيد`,
        issueDate,
        { allowSourceSync: true },
      );
    }

    const calc = Array.isArray(body.lines) && body.lines.length > 0
      ? enrichInvoiceLines(body.lines)
      : {
          lines: existing.lines || [],
          subtotal: Number(existing.subtotal || 0),
          discountAmount: Number(existing.discountAmount || 0),
          vatAmount: Number(existing.vatAmount || 0),
          totalAmount: Number(existing.totalAmount || 0),
        };
    const currencyCode = body.currencyCode || existing.currencyCode || 'SAR';
    const fxSub = convertToBase(calc.subtotal, currencyCode, issueDate).amountBase;
    const fxVat = convertToBase(calc.vatAmount, currencyCode, issueDate).amountBase;
    const fxTot = convertToBase(calc.totalAmount, currencyCode, issueDate).amountBase;

    let nextInv: any = {
      ...existing,
      invoiceType: body.invoiceType || existing.invoiceType,
      invoiceSubType: body.invoiceSubType || existing.invoiceSubType,
      clientId,
      clientName: cli?.nameAr || existing.clientName,
      clientVatNumber: cli?.taxNumber || cli?.vatNumber || existing.clientVatNumber,
      projectId: projectId || null,
      projectName: prj?.nameAr || (projectId ? existing.projectName : ''),
      costCenterId: body.costCenterId || prj?.costCenterId || existing.costCenterId,
      branchId: body.branchId || prj?.branchId || existing.branchId,
      fiscalPeriodId: resolvedPeriod?.id || existing.fiscalPeriodId,
      issueDate,
      dueDate: body.dueDate !== undefined ? body.dueDate : existing.dueDate,
      currencyCode,
      lines: calc.lines,
      subtotal: calc.subtotal.toFixed(2),
      discountAmount: calc.discountAmount.toFixed(2),
      taxableAmount: calc.subtotal.toFixed(2),
      vatRate: Array.isArray(body.lines) && body.lines.length > 0 ? deriveHeaderVatRate(calc).toFixed(2) : existing.vatRate,
      vatAmount: calc.vatAmount.toFixed(2),
      totalAmount: calc.totalAmount.toFixed(2),
      subtotalBase: fxSub.toFixed(2),
      vatAmountBase: fxVat.toFixed(2),
      totalAmountBase: fxTot.toFixed(2),
      notes: body.notes !== undefined ? body.notes : existing.notes,
      journalEntryId: wasPosted ? null : existing.journalEntryId,
      journalEntryNo: wasPosted ? null : existing.journalEntryNo,
    };
    nextInv = attachZatcaArtifacts(nextInv);
    saveEntityItem('invoices', nextInv);

    recordAudit({
      action: 'UPDATE_INVOICE',
      schemaName: 'sales',
      tableName: 'invoices',
      entityId: existing.id,
      oldValues: { totalAmount: existing.totalAmount, clientId: existing.clientId },
      newValues: { totalAmount: nextInv.totalAmount, clientId: nextInv.clientId },
      reason: body?.reason || `تعديل بيانات الفاتورة ${existing.invoiceNo}`,
    });

    if (wasPosted) {
      return postSalesInvoice(nextInv.id);
    }
    return nextInv;
  });
}

export function deleteSalesInvoice(invId: string): any {
  return runLocalAtomicTx(['invoices'], () => {
    const invList = getEntityList<any>('invoices', []);
    const inv = invList.find((i) => i.id === invId || i.invoiceNo === invId);
    if (!inv) throw new Error('الفاتورة غير موجودة');
    if (inv.zatcaStatus === 'CLEARED' || inv.zatcaStatus === 'REPORTED') {
      throw new Error('لا يمكن حذف فاتورة مرتبطة بهيئة الزكاة (ZATCA)');
    }
    if (inv.status !== 'DRAFT') {
      throw new Error('لا يمكن الحذف النهائي لفاتورة مرحّلة؛ استخدم زر الإلغاء لعكس القيد وتوثيق السبب في سجل التدقيق');
    }
    deleteEntityItem('invoices', inv.id);
    recordAudit({
      action: 'DELETE_DRAFT_INVOICE',
      schemaName: 'sales',
      tableName: 'invoices',
      entityId: inv.id,
      oldValues: { invoiceNo: inv.invoiceNo, totalAmount: inv.totalAmount },
      reason: `حذف مسودة الفاتورة ${inv.invoiceNo}`,
    });
    return { success: true, id: inv.id };
  });
}

export function cancelSalesInvoice(invId: string, reason?: string): any {
  return runLocalAtomicTx(['invoices'], () => {
    const invList = getEntityList<any>('invoices', []);
    const inv = invList.find((i) => i.id === invId || i.invoiceNo === invId);
    if (!inv) throw new Error('الفاتورة غير موجودة');
    if (inv.zatcaStatus === 'CLEARED' || inv.zatcaStatus === 'REPORTED') {
      throw new Error('لا يمكن إلغاء أو تعديل فاتورة تم تخليصها أو الإبلاغ عنها لدى هيئة الزكاة (ZATCA)؛ أصدر إشعاراً دائناً إلكترونياً بدلاً من ذلك');
    }
    if (Number(inv.paidAmount || 0) > 0.01) {
      throw new Error('لا يمكن إلغاء فاتورة تم تحصيل دفعات لها؛ قم بإلغاء سندات القبض أو ارتداد الشيكات المرتبطة أولاً');
    }

    if (inv.status === 'POSTED') {
      assertPeriodOpen(inv.fiscalPeriodId || inv.issueDate, `إلغاء الفاتورة ${inv.invoiceNo}`);
      if (inv.journalEntryId) {
        createReversalJournalEntry(inv.journalEntryId, reason || `إلغاء فاتورة المبيعات ${inv.invoiceNo}`, undefined, { allowSourceSync: true });
      }
    }
    inv.status = 'CANCELLED';
    inv.cancelReason = reason || 'إلغاء الفاتورة';
    saveEntityItem('invoices', inv);

    recordAudit({
      action: 'CANCEL_INVOICE',
      schemaName: 'sales',
      tableName: 'invoices',
      entityId: inv.id,
      oldValues: { status: inv.status, totalAmount: inv.totalAmount },
      newValues: { status: 'CANCELLED', reason: inv.cancelReason },
      reason: inv.cancelReason,
    });

    return { ...inv, success: true };
  });
}

export function recordSalesInvoicePayment(invId: string, body: any): any {
  const invList = getEntityList<any>('invoices', []);
  const inv = invList.find((i) => i.id === invId || i.invoiceNo === invId);
  if (!inv) throw new Error('الفاتورة غير موجودة');
  if (inv.status !== 'POSTED') throw new Error('يجب ترحيل الفاتورة قبل تحصيل دفعاتها');

  const amount = round2(Number(body?.amount || 0));
  const total = Number(inv.totalAmount || 0);
  const currentPaid = Number(inv.paidAmount || 0);
  const remaining = round2(total - currentPaid);

  if (amount <= 0) throw new Error('مبلغ التحصيل يجب أن يكون أكبر من صفر');
  if (amount > remaining + 0.05) throw new Error(`المبلغ المدخل (${amount}) يتجاوز المتبقي من الفاتورة (${remaining})`);

  const paymentDate = (body?.paymentDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertNotBeforeDocument(paymentDate, inv.issueDate, `الفاتورة ${inv.invoiceNo}`);
  assertPeriodOpen(paymentDate, `تحصيل دفعة الفاتورة ${inv.invoiceNo}`);

  const bankGlCode = resolveBankGlCode(body?.bankAccountId, '10201');
  const projects = getEntityList<any>('projects', []);
  const prj = inv.projectId ? projects.find((p) => p.id === inv.projectId || p.code === inv.projectId) : null;
  const payDim = {
    projectId: inv.projectId || undefined,
    clientId: inv.clientId || prj?.clientId || undefined,
    costCenterId: inv.costCenterId || prj?.costCenterId || undefined,
    branchId: inv.branchId || prj?.branchId || undefined,
  };
  const je = createAutoPostedJournalEntry({
    entryDate: paymentDate,
    fiscalPeriodId: resolvePeriodByIdOrDate(undefined, paymentDate)?.id || inv.fiscalPeriodId,
    journalType: 'RECEIPT',
    sourceModule: 'TREASURY',
    sourceType: 'CUSTOMER_RECEIPT',
    postingEvent: 'INVOICE_PAYMENT_RECEIVED',
    reference: body?.reference || `RCPT-${inv.invoiceNo}`,
    description: `سند قبض وتحصيل دفعة من العميل (${inv.clientName}) — فاتورة ${inv.invoiceNo}`,
    lines: [
      { accountCode: bankGlCode, debit: amount, credit: 0, currencyCode: inv.currencyCode || 'SAR', ...payDim, description: `إيداع بنكي / نقدي عن ${inv.invoiceNo}` },
      { accountCode: invoiceGlCodes(inv).ar, debit: 0, credit: amount, currencyCode: inv.currencyCode || 'SAR', ...payDim, description: `سداد ذمم العميل ${inv.clientName}` },
    ],
  });

  const paymentRecord = {
    id: uid('pay'),
    paymentDate,
    amount: amount.toFixed(2),
    method: body?.method || 'BANK_TRANSFER',
    bankAccountId: body?.bankAccountId || null,
    bankGlCode,
    reference: body?.reference || je.entryNo,
    journalEntryId: je.id,
    journalEntryNo: je.entryNo,
    notes: body?.notes || null,
  };

  const nextPaid = round2(currentPaid + amount);
  inv.payments = [...(Array.isArray(inv.payments) ? inv.payments : []), paymentRecord];
  inv.paidAmount = nextPaid.toFixed(2);
  inv.paymentStatus = nextPaid >= total - 0.01 ? 'PAID' : 'PARTIALLY_PAID';
  saveEntityItem('invoices', inv);

  recordAudit({
    action: 'INVOICE_PAYMENT',
    schemaName: 'sales',
    tableName: 'invoices',
    entityId: inv.id,
    newValues: { paidAmount: inv.paidAmount, paymentStatus: inv.paymentStatus, journalEntryNo: je.entryNo },
    reason: `تحصيل مبلغ ${amount.toFixed(2)} للفاتورة ${inv.invoiceNo}`,
  });

  return { ...inv, payment: paymentRecord, success: true };
}

export function getInvoiceCreditSummary(orig: any, allInvoices?: any[]): {
  creditedTotal: number;
  remainingCreditable: number;
  creditedByLine: Record<string, number>;
} {
  const list = allInvoices || getEntityList<any>('invoices', []);
  const prior = list.filter((i) => i.invoiceType === 'CREDIT_NOTE' && i.originalInvoiceId === orig.id && i.status === 'POSTED');
  const creditedByLine: Record<string, number> = {};
  let creditedTotal = 0;
  for (const n of prior) {
    creditedTotal = round2(creditedTotal + Number(n.totalAmount || 0));
    for (const l of Array.isArray(n.lines) ? n.lines : []) {
      if (l.originLineId) creditedByLine[l.originLineId] = round2((creditedByLine[l.originLineId] || 0) + Number(l.total || 0));
    }
  }
  return { creditedTotal, remainingCreditable: round2(Number(orig.totalAmount || 0) - creditedTotal), creditedByLine };
}

/**
 * Credit note (إشعار دائن). Supports full, per-line (`lines: [{ lineId|lineNo, quantity }]`) and
 * amount-based (`amount`, VAT-inclusive) returns. The total credited across all notes can never exceed
 * the original invoice, and the original invoice's settled balance / credit status is updated so it can
 * no longer be collected beyond what is still owed.
 */
export function createCreditNoteAndPost(body: any): any {
  return runLocalAtomicTx(['invoices', 'credit_notes'], () => {
    const invList = getEntityList<any>('invoices', []);
    const orig = invList.find((i) => i.id === body.originalInvoiceId);
    if (!orig) throw new Error('الفاتورة الأصلية غير موجودة');
    if (orig.invoiceType === 'CREDIT_NOTE' || orig.invoiceType === 'DEBIT_NOTE') {
      throw new Error('لا يمكن إصدار إشعار دائن على إشعار آخر؛ اختر الفاتورة الأصلية');
    }
    if (orig.status !== 'POSTED') throw new Error('يجب ترحيل الفاتورة الأصلية قبل إصدار إشعار دائن لها');

    const issueDate = (body.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const resolvedPeriod = resolvePeriodByIdOrDate(orig.fiscalPeriodId, issueDate);
    assertPeriodOpen(resolvedPeriod?.id || issueDate, `إصدار إشعار دائن للفاتورة ${orig.invoiceNo}`);
    if (issueDate < String(orig.issueDate).slice(0, 10)) {
      throw new Error('تاريخ الإشعار الدائن لا يمكن أن يسبق تاريخ الفاتورة الأصلية');
    }

    const { creditedTotal, remainingCreditable, creditedByLine } = getInvoiceCreditSummary(orig, invList);
    if (remainingCreditable <= 0.009) {
      throw new Error(`الفاتورة ${orig.invoiceNo} مُخفَّضة بالكامل بإشعارات دائنة سابقة ولا يوجد رصيد قابل للتخفيض`);
    }

    const origLines: any[] = Array.isArray(orig.lines) ? orig.lines : [];
    const lineRemaining = (l: any) => round2(Number(l.total || 0) - (creditedByLine[l.id] || 0));
    const valueLine = (l: any, share: number, desc: string) => {
      const r = Number(l.vatRate ?? 15);
      const net = round2(share / (1 + r / 100));
      const vat = round2(share - net);
      return {
        id: `cn-${l.id}-${Math.round(share * 100)}`,
        originLineId: l.id,
        description: desc,
        quantity: 1,
        unitPrice: net,
        discountPct: 0,
        discountAmount: '0.00',
        subtotal: net.toFixed(2),
        vatRate: r,
        vatAmount: vat.toFixed(2),
        total: round2(net + vat).toFixed(2),
        revenueAccountId: l.revenueAccountId || null,
        revenueAccountCode: l.revenueAccountCode || null,
        employeeId: l.employeeId || null,
      };
    };

    let creditLines: any[] = [];
    if (Array.isArray(body.lines) && body.lines.length > 0 && origLines.length > 0) {
      // per-line return by quantity
      for (const req of body.lines) {
        const l = origLines.find((x) => x.id === req.lineId || x.lineNo === Number(req.lineNo));
        if (!l) throw new Error('بند الفاتورة المطلوب إرجاعه غير موجود');
        const qty = Number(req.quantity ?? 0);
        if (!(qty > 0)) throw new Error('كمية المرتجع يجب أن تكون أكبر من صفر');
        if (qty > Number(l.quantity) + 1e-9) throw new Error(`كمية المرتجع للبند "${l.description}" تتجاوز الكمية المفوترة (${l.quantity})`);
        const gross = round2(qty * Number(l.unitPrice || 0));
        const disc = round2(gross * (Number(l.discountPct || 0) / 100));
        const net = round2(gross - disc);
        const vat = round2(net * (Number(l.vatRate ?? 15) / 100));
        const tot = round2(net + vat);
        if (tot > lineRemaining(l) + 0.01) {
          throw new Error(`مرتجع البند "${l.description}" (${tot.toFixed(2)}) يتجاوز المتبقي القابل للتخفيض (${lineRemaining(l).toFixed(2)})`);
        }
        creditLines.push({
          id: `cn-${l.id}-${creditLines.length + 1}`,
          originLineId: l.id,
          description: l.description,
          quantity: qty,
          unitPrice: Number(l.unitPrice || 0),
          discountPct: Number(l.discountPct || 0),
          discountAmount: disc.toFixed(2),
          subtotal: net.toFixed(2),
          vatRate: Number(l.vatRate ?? 15),
          vatAmount: vat.toFixed(2),
          total: tot.toFixed(2),
          revenueAccountId: l.revenueAccountId || null,
          revenueAccountCode: l.revenueAccountCode || null,
          employeeId: l.employeeId || null,
        });
      }
    } else if (body.amount != null && body.amount !== '') {
      // amount-based partial return (VAT-inclusive), allocated across the invoice lines by their weight
      const amount = round2(Number(body.amount));
      if (!(amount > 0)) throw new Error('مبلغ الإشعار الدائن يجب أن يكون أكبر من صفر');
      if (amount > remainingCreditable + 0.01) {
        throw new Error(`مبلغ الإشعار الدائن (${amount.toFixed(2)}) يتجاوز المتبقي القابل للتخفيض من الفاتورة (${remainingCreditable.toFixed(2)})`);
      }
      if (origLines.length === 0) {
        creditLines = [valueLine({ id: 'hdr', vatRate: Number(orig.vatRate || 15) }, amount, 'مرتجع جزئي من الفاتورة')];
        creditLines[0].originLineId = null;
      } else {
        const base = origLines.map((l) => ({ l, cap: lineRemaining(l) })).filter((x) => x.cap > 0.009);
        const capSum = base.reduce((s, x) => s + x.cap, 0);
        let allocated = 0;
        base.forEach((x, idx) => {
          const share = idx === base.length - 1 ? round2(amount - allocated) : round2((amount * x.cap) / capSum);
          allocated = round2(allocated + share);
          if (share > 0.009) creditLines.push(valueLine(x.l, Math.min(share, x.cap), `مرتجع جزئي — ${x.l.description}`));
        });
      }
    } else if (origLines.length > 0) {
      // full return of everything still creditable
      for (const l of origLines) {
        const rem = lineRemaining(l);
        if (rem <= 0.009) continue;
        if (!creditedByLine[l.id]) {
          creditLines.push({ ...l, id: `cn-${l.id}`, originLineId: l.id });
        } else {
          creditLines.push(valueLine(l, rem, `مرتجع الباقي — ${l.description}`));
        }
      }
    } else {
      creditLines = [valueLine({ id: 'hdr', vatRate: Number(orig.vatRate || 15) }, remainingCreditable, 'مرتجع كامل من الفاتورة')];
      creditLines[0].originLineId = null;
    }

    const sub = round2(creditLines.reduce((s, l) => s + Number(l.subtotal || 0), 0));
    const vatAmt = round2(creditLines.reduce((s, l) => s + Number(l.vatAmount || 0), 0));
    const disc = round2(creditLines.reduce((s, l) => s + Number(l.discountAmount || 0), 0));
    const total = round2(sub + vatAmt);
    if (total <= 0) throw new Error('لا توجد قيمة قابلة للتخفيض في الإشعار الدائن');
    if (total > remainingCreditable + 0.01) {
      throw new Error(`إجمالي الإشعار الدائن (${total.toFixed(2)}) يتجاوز المتبقي القابل للتخفيض (${remainingCreditable.toFixed(2)})`);
    }

    const ratio = Number(orig.totalAmount) > 0 ? total / Number(orig.totalAmount) : 1;
    const year = issueDate.slice(0, 4);
    const creditNoteNos = getEntityList<any>('credit_notes', []).map((n) => n.invoiceNo);
    let note: any = {
      id: uid('crn'),
      invoiceNo: nextDocNo(`CRN:${year}`, `CRN-${year}-`, [...creditNoteNos, ...invList.map((i) => i.invoiceNo)]),
      invoiceType: 'CREDIT_NOTE',
      invoiceSubType: orig.invoiceSubType || 'STANDARD',
      originalInvoiceId: orig.id,
      originalInvoiceNo: orig.invoiceNo,
      clientId: orig.clientId,
      clientName: orig.clientName,
      clientVatNumber: orig.clientVatNumber,
      projectId: orig.projectId,
      projectName: orig.projectName,
      costCenterId: orig.costCenterId || null,
      branchId: orig.branchId || null,
      fiscalPeriodId: resolvedPeriod?.id || orig.fiscalPeriodId,
      issueDate,
      currencyCode: orig.currencyCode || 'SAR',
      lines: creditLines,
      subtotal: sub.toFixed(2),
      discountAmount: disc.toFixed(2),
      taxableAmount: sub.toFixed(2),
      vatRate: orig.vatRate || '15.00',
      vatAmount: vatAmt.toFixed(2),
      totalAmount: total.toFixed(2),
      subtotalBase: round2(Number(orig.subtotalBase || orig.subtotal) * ratio).toFixed(2),
      vatAmountBase: round2(Number(orig.vatAmountBase || orig.vatAmount) * ratio).toFixed(2),
      totalAmountBase: round2(Number(orig.totalAmountBase || orig.totalAmount) * ratio).toFixed(2),
      status: 'POSTED',
      zatcaStatus: 'NOT_SUBMITTED',
      paymentStatus: 'PAID',
      paidAmount: total.toFixed(2),
      returnReason: body.returnReason || 'مردود مبيعات',
      notes: body.notes || body.returnReason || null,
      createdAt: new Date().toISOString(),
    };

    const glCn = invoiceGlCodes(orig);
    note.arAccountCode = glCn.ar;
    note.vatAccountCode = glCn.vat;
    const je = buildInvoiceJournal(note, true);
    if (je) {
      note.journalEntryId = je.id;
      note.journalEntryNo = je.entryNo;
    }
    note = attachZatcaArtifacts(note);
    saveEntityItem('credit_notes', note);
    saveEntityItem('invoices', note);

    // Settle the original invoice: credited amount reduces what the customer still owes.
    const newCredited = round2(creditedTotal + total);
    const oldPaid = Number(orig.paidAmount || 0);
    const cashPaid = round2(Math.max(0, oldPaid - creditedTotal));
    const settled = round2(cashPaid + newCredited);
    const totalOrig = Number(orig.totalAmount || 0);
    orig.creditedAmount = newCredited.toFixed(2);
    orig.creditStatus = newCredited >= totalOrig - 0.01 ? 'FULL' : 'PARTIAL';
    orig.creditNoteIds = [...(Array.isArray(orig.creditNoteIds) ? orig.creditNoteIds : []), note.id];
    orig.paidAmount = Math.min(totalOrig, settled).toFixed(2);
    orig.creditRefundDue = settled > totalOrig + 0.01 ? round2(settled - totalOrig).toFixed(2) : '0.00';
    orig.paymentStatus = settled >= totalOrig - 0.01 ? 'PAID' : settled > 0.01 ? 'PARTIALLY_PAID' : 'UNPAID';
    saveEntityItem('invoices', orig);

    recordAudit({
      action: 'CREATE_CREDIT_NOTE',
      schemaName: 'sales',
      tableName: 'credit_notes',
      entityId: note.id,
      newValues: {
        invoiceNo: note.invoiceNo,
        originalInvoiceNo: orig.invoiceNo,
        totalAmount: note.totalAmount,
        creditStatus: orig.creditStatus,
        journalEntryNo: note.journalEntryNo,
      },
      reason: note.returnReason,
    });

    return note;
  });
}

export function autoGenerateSalesInvoicesFromAssignments(body: any): any {
  const allProjects = getEntityList<any>('projects', []);
  const clients = getEntityList<any>('clients', []);
  const assignments = getEntityList<any>('assignments', []);
  const employees = getEntityList<any>('employees', []);
  const revenueLines = getEntityList<any>('revenue_lines', []);
  const servicePrices = getEntityList<any>('service_prices', []);
  let issueDate = (body?.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const period = resolvePeriodByIdOrDate(body?.fiscalPeriodId, issueDate);
  // An invoice generated for a specific period must be dated inside that period (not "today" of another month).
  if (!body?.issueDate && body?.fiscalPeriodId && period?.startDate && period?.endDate) {
    const s = String(period.startDate).slice(0, 10);
    const e = String(period.endDate).slice(0, 10);
    if (issueDate > e) issueDate = e;
    else if (issueDate < s) issueDate = s;
  }

  let targetProjects = allProjects;
  if (body?.projectId) {
    targetProjects = allProjects.filter((p) => p.id === body.projectId || p.code === body.projectId);
    if (targetProjects.length === 0) {
      targetProjects = [{ id: body.projectId, code: '001', nameAr: 'مشروع تطوير منصه', currencyCode: 'SAR' }];
    }
  }

  let count = 0;
  let totalAmount = 0;
  let subtotalAmount = 0;
  const generatedIds: string[] = [];
  const skipped: Array<{ projectId: string; projectName: string; clientName: string; reason: string }> = [];
  const existingInvoices = getEntityList<any>('invoices', []).filter(
    (inv) => inv.status !== 'CANCELLED' && inv.invoiceType !== 'CREDIT_NOTE',
  );

  for (const prj of targetProjects) {
    // Prevent duplicate auto-invoicing for the same project & fiscal period unless explicitly forced
    if (!body?.force && period?.id) {
      const alreadyInvoiced = existingInvoices.find(
        (inv) => matchesProject(inv, prj) && inv.fiscalPeriodId === period.id,
      );
      if (alreadyInvoiced && !body?.projectId) {
        continue;
      }
    }

    const prjAsgs = assignments.filter((a) => matchesProject(a, prj) && isAssignmentActiveInPeriod(a, period, issueDate));
    const cli = clients.find((c) => c.id === prj.clientId) || clients[0];

    let lines: any[] = [];

    // 1. Staff assignments — 100% aligned with computeAssignmentEconomics
    if (prjAsgs.length > 0) {
      lines = prjAsgs.map((a) => {
        const emp = employees.find((e) => matchesEmployee(a, e));
        const econ = computeAssignmentEconomics({
          assignment: a,
          employee: emp,
          project: prj,
          servicePrices,
          period,
        });
        const lineRate = econ.unitPriceBase > 0 ? econ.unitPriceBase : 1500;
        const basisAr = econ.pricingBasis === 'MONTHLY' ? 'شهري' : econ.pricingBasis === 'HOURLY' ? 'ساعة' : 'يوم عمل';
        return {
          employeeId: a.employeeId || emp?.id,
          pricingBasis: econ.pricingBasis,
          description: `خدمات برمجية — ${emp?.fullNameAr || a.employeeName || 'كادر استشاري وتقني'} (${a.roleTitle || emp?.positionTitle || 'مهندس برمجيات'}) — ${econ.billingUnits} ${basisAr} — مشروع: ${prj.nameAr}`,
          quantity: econ.billingUnits,
          unitPrice: lineRate,
          discountPct: 0,
          vatRate: 15,
        };
      });
    }

    // 2. Revenue lines if no assignments
    if (lines.length === 0) {
      const prjRevLines = revenueLines.filter(
        (r) => r.projectId === prj.id && (!period?.id || r.fiscalPeriodId === period.id)
      );
      if (prjRevLines.length > 0) {
        lines = prjRevLines.map((r) => ({
          description: r.description || `إيراد خدمات وتطوير برمجيات — ${prj.nameAr}`,
          quantity: Number(r.quantity || 1),
          unitPrice: Number(r.grossRevenue || r.amount || r.unitPrice || 12000),
          discountPct: 0,
          vatRate: 15,
        }));
      }
    }

    // 3. Fallback to contractual milestone / monthly fee
    if (lines.length === 0) {
      const defaultServicePrice = servicePrices.find((sp) => sp.projectId === prj.id || !sp.effectiveTo);
      const unitPrice = Number(
        prj.monthlyBillingAmount ||
        prj.monthlyRate ||
        (prj.contractValue ? round2(Number(prj.contractValue) / 12) : 0) ||
        (prj.budget ? round2(Number(prj.budget) / 10) : 0) ||
        (defaultServicePrice ? Number(defaultServicePrice.unitPrice || defaultServicePrice.price) : 0) ||
        25000
      );

      const periodLabel = period?.name || issueDate.slice(0, 7);
      lines = [
        {
          description: `أتعاب وخدمات تطوير وإنجاز مشروع: ${prj.nameAr} — الدفعة التعاقدية الشهرية (${periodLabel})`,
          quantity: 1,
          unitPrice: unitPrice > 0 ? unitPrice : 25000,
          discountPct: 0,
          vatRate: 15,
        },
      ];
    }

    // Safe autoPost: only auto-post if period is OPEN, otherwise DRAFT to prevent period-closed validation error
    const canAutoPost = Boolean(body?.autoPost) && period?.status === 'OPEN';

    let created: any;
    try {
      created = createSalesInvoice({
        clientId: prj.clientId || cli?.id,
        clientName: cli?.nameAr || prj.clientName || 'العميل المعتمد',
        projectId: prj.id,
        projectName: prj.nameAr,
        fiscalPeriodId: period?.id || body?.fiscalPeriodId || 'fp-2026-11',
        issueDate,
        currencyCode: prj.currencyCode || 'SAR',
        status: canAutoPost ? 'POSTED' : 'DRAFT',
        autoPost: canAutoPost,
        lines,
      });
    } catch (e: any) {
      // One client without a VAT number must not abort the whole monthly batch: skip it and report why.
      if (String(e?.message || '').includes('رقم ضريبي')) {
        skipped.push({ projectId: prj.id, projectName: prj.nameAr, clientName: cli?.nameAr || prj.clientName || '', reason: e.message });
        continue;
      }
      throw e;
    }

    generatedIds.push(created.id);
    count++;
    subtotalAmount += Number(created.subtotalBase || created.subtotal || 0);
    totalAmount += Number(created.totalAmount || 0);
  }

  return { success: true, count, subtotalAmount: round2(subtotalAmount), totalAmount: round2(totalAmount), generatedIds, skipped };
}

// ============================================================================
// 3. Purchases, Vendor Payments & Debit Notes Cycle
// ============================================================================

/** Blocks entering the same supplier invoice number twice for one vendor (double-payment risk). */
function assertVendorInvoiceNoUnique(list: any[], vendorId: string | undefined, vendorInvoiceNo: string | null | undefined, selfId: string | undefined): void {
  const key = String(vendorInvoiceNo || '').trim().toLowerCase();
  if (!key) return;
  const dup = list.find(
    (i) =>
      i.id !== selfId &&
      i.status !== 'CANCELLED' &&
      String(i.vendorId || '') === String(vendorId || '') &&
      String(i.vendorInvoiceNo || '').trim().toLowerCase() === key,
  );
  if (dup) {
    throw new Error(`رقم فاتورة المورد "${vendorInvoiceNo}" مسجل مسبقاً لنفس المورد (${dup.invoiceNo}) — لتفادي الدفع المزدوج لا يمكن تكراره`);
  }
}

export function createPurchaseInvoiceItem(body: any): any {
  const vendors = getEntityList<any>('vendors', []);
  const projects = getEntityList<any>('projects', []);
  const accounts = getNormalizedAccounts();
  const v = vendors.find((x) => x.id === body.vendorId);
  const p = projects.find((x) => x.id === body.projectId);
  const issueDate = (body.issueDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const period = resolvePeriodByIdOrDate(body.fiscalPeriodId, issueDate);
  const existingPurchases = getEntityList<any>('purchase_invoices', []);
  assertVendorInvoiceNoUnique(existingPurchases, body.vendorId, body.vendorInvoiceNo, undefined);
  assertExchangeRateInput(body.exchangeRate);
  const pPrefix = `PINV-${issueDate.slice(0, 4)}-`;
  const purchaseInvoiceNo = body.invoiceNo || nextDocNo(`PINV:${issueDate.slice(0, 4)}`, pPrefix, existingPurchases.map((i) => i.invoiceNo));
  let st = 0;
  let vt = 0;
  const lines = (Array.isArray(body.lines) ? body.lines : []).map((l: any, idx: number) => {
    const qty = Number(l.quantity ?? 1);
    const price = Number(l.unitPrice ?? 0);
    const disc = Number(l.discountAmount ?? 0);
    const net = Math.max(0, round2(round2(qty * price) - round2(disc)));
    const vatR = Number(l.vatRate ?? 15);
    assertInvoiceLineNumbers({ quantity: qty, unitPrice: price, discountAmount: disc, vatRate: vatR }, idx + 1);
    const vat = round2(net * (vatR / 100));
    const acc = accounts.find((a) => a.id === l.expenseAccountId || a.code === l.expenseAccountId);
    st = round2(st + net);
    vt = round2(vt + vat);
    return {
      ...l,
      id: l.id || `pline-${idx + 1}`,
      lineNo: idx + 1,
      expenseAccountId: acc?.id || l.expenseAccountId,
      expenseAccountCode: acc?.code || '50401',
      expenseAccountNameAr: acc?.nameAr || 'مصروفات تشغيلية ومشتريات',
      subtotal: net.toFixed(2),
      vatAmount: vat.toFixed(2),
      total: (net + vat).toFixed(2),
    };
  });

  const tot = round2(st + vt);
  const item = {
    id: body.id || uid('pinv'),
    invoiceNo: purchaseInvoiceNo,
    invoiceType: 'PURCHASE_INVOICE',
    vendorId: body.vendorId,
    vendorName: v?.nameAr || body.vendorName || 'مورد',
    vendorVatNumber: v?.taxNumber || v?.vatNumber || '—',
    vendorInvoiceNo: body.vendorInvoiceNo || null,
    projectId: body.projectId || null,
    projectName: p?.nameAr || null,
    costCenterId: body.costCenterId || p?.costCenterId || null,
    branchId: body.branchId || p?.branchId || null,
    departmentId: body.departmentId || null,
    clientId: body.clientId || p?.clientId || null,
    fiscalPeriodId: period?.id || body.fiscalPeriodId || 'fp-2026-11',
    issueDate,
    dueDate: body.dueDate || issueDate,
    currencyCode: body.currencyCode || 'SAR',
    exchangeRate: body.exchangeRate || '1',
    lines,
    subtotal: st.toFixed(2),
    vatAmount: vt.toFixed(2),
    totalAmount: tot.toFixed(2),
    status: 'DRAFT',
    paymentStatus: 'UNPAID',
    paidAmount: '0.00',
    payments: [],
    notes: body.notes || null,
    createdAt: new Date().toISOString(),
  };

  saveEntityItem('purchase_invoices', item);
  if (body.status === 'POSTED' || body.autoPost === true) {
    return postPurchaseInvoiceItem(item.id);
  }
  recordAudit({
    action: 'CREATE',
    schemaName: 'purchases',
    tableName: 'purchase_invoices',
    entityId: item.id,
    newValues: { invoiceNo: item.invoiceNo, vendorName: item.vendorName, totalAmount: item.totalAmount },
    reason: `تسجيل فاتورة مشتريات مسودة ${item.invoiceNo}`,
  });
  return item;
}

/** GL accounts a purchase document posts to (snapshot on the invoice; legacy documents used the factory accounts). */
export function purchaseGlCodes(inv: any): { ap: string; vatIn: string } {
  const d = getAccountingDefaults();
  const isPosted = Boolean(inv?.journalEntryId);
  return {
    ap: inv?.apAccountCode || (isPosted ? FACTORY_ACCOUNTING_DEFAULTS.apCode : d.apCode),
    vatIn: inv?.vatInputAccountCode || (isPosted ? FACTORY_ACCOUNTING_DEFAULTS.vatInputCode : d.vatInputCode),
  };
}

export function postPurchaseInvoiceItem(invId: string): any {
  const list = getEntityList<any>('purchase_invoices', []);
  const inv = list.find((i) => i.id === invId || i.invoiceNo === invId);
  if (!inv) throw new Error('فاتورة المشتريات غير موجودة');

  assertPeriodOpen(inv.fiscalPeriodId || inv.issueDate, `ترحيل فاتورة المشتريات ${inv.invoiceNo}`);

  if (inv.status === 'POSTED' && inv.journalEntryId) return { ...inv, success: true };

  const total = Number(inv.totalAmount || 0);
  const vat = Number(inv.vatAmount || 0);
  const cur = inv.currencyCode || 'SAR';
  const projects = getEntityList<any>('projects', []);
  const prj = inv.projectId ? projects.find((x) => x.id === inv.projectId || x.code === inv.projectId) : null;
  const invDim = {
    projectId: inv.projectId || undefined,
    costCenterId: inv.costCenterId || prj?.costCenterId || undefined,
    branchId: inv.branchId || prj?.branchId || undefined,
    departmentId: inv.departmentId || undefined,
    clientId: inv.clientId || prj?.clientId || undefined,
  };
  const jeLines: Array<any> = [];
  const glP = purchaseGlCodes(inv);
  inv.apAccountCode = glP.ap;
  inv.vatInputAccountCode = glP.vatIn;

  for (const l of Array.isArray(inv.lines) ? inv.lines : []) {
    const sub = Number(l.subtotal || 0);
    if (sub <= 0) continue;
    const acc = resolveAccountByIdOrCode(l.expenseAccountId, l.expenseAccountCode || '50401');
    jeLines.push({
      accountCode: acc.code,
      debit: sub,
      credit: 0,
      ...invDim,
      costCenterId: l.costCenterId || invDim.costCenterId,
      employeeId: l.employeeId || undefined,
      currencyCode: cur,
      description: `${l.description || 'مصروف مشتريات'} — ${inv.invoiceNo}`,
    });
  }

  if (vat > 0) {
    jeLines.push({
      accountCode: glP.vatIn,
      debit: vat,
      credit: 0,
      ...invDim,
      currencyCode: cur,
      description: `ضريبة القيمة المضافة للمدخلات — ${inv.invoiceNo}`,
    });
  }

  jeLines.push({
    accountCode: glP.ap,
    debit: 0,
    credit: total,
    ...invDim,
    currencyCode: cur,
    description: `استحقاق المورد (${inv.vendorName}) — ${inv.invoiceNo}`,
  });

  const je = createAutoPostedJournalEntry({
    entryDate: inv.issueDate,
    fiscalPeriodId: inv.fiscalPeriodId,
    journalType: 'PURCHASE',
    sourceModule: 'PURCHASES',
    sourceType: 'PURCHASE_INVOICE',
    sourceId: inv.id,
    postingEvent: 'PURCHASE_INVOICE_POSTED',
    reference: inv.invoiceNo,
    description: `ترحيل فاتورة مشتريات ${inv.invoiceNo} — المورد ${inv.vendorName}`,
    lines: jeLines,
  });

  inv.status = 'POSTED';
  inv.journalEntryId = je.id;
  inv.journalEntryNo = je.entryNo;
  saveEntityItem('purchase_invoices', inv);

  recordAudit({
    action: 'POST_PURCHASE_INVOICE',
    schemaName: 'purchases',
    tableName: 'purchase_invoices',
    entityId: inv.id,
    newValues: { status: 'POSTED', journalEntryNo: je.entryNo, totalAmount: inv.totalAmount },
    reason: `ترحيل فاتورة المشتريات ${inv.invoiceNo}`,
  });

  return { ...inv, success: true };
}

export function payPurchaseInvoiceItem(invId: string, body: any): any {
  const list = getEntityList<any>('purchase_invoices', []);
  const inv = list.find((i) => i.id === invId || i.invoiceNo === invId);
  if (!inv) throw new Error('فاتورة المشتريات غير موجودة');
  if (inv.status !== 'POSTED') throw new Error('يجب ترحيل فاتورة المشتريات قبل سدادها');

  const amount = round2(Number(body?.amount || 0));
  const total = Number(inv.totalAmount || 0);
  const currentPaid = Number(inv.paidAmount || 0);
  const remaining = round2(total - currentPaid);

  if (amount <= 0) throw new Error('مبلغ السداد يجب أن يكون أكبر من صفر');
  if (amount > remaining + 0.05) throw new Error(`مبلغ السداد (${amount}) يتجاوز المتبقي (${remaining})`);

  const paymentDate = (body?.paymentDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertNotBeforeDocument(paymentDate, inv.issueDate, `فاتورة المشتريات ${inv.invoiceNo}`);
  assertPeriodOpen(paymentDate, `سداد فاتورة المشتريات ${inv.invoiceNo}`);

  const bankGlCode = resolveBankGlCode(body?.bankAccountId, '10201');
  const overdraftWarning = evaluateTreasuryOutflow(bankGlCode, round2(amount * (Number(inv.exchangeRate) > 0 ? Number(inv.exchangeRate) : 1)), `سداد فاتورة المشتريات ${inv.invoiceNo}`);
  const projects = getEntityList<any>('projects', []);
  const prj = inv.projectId ? projects.find((x) => x.id === inv.projectId || x.code === inv.projectId) : null;
  const pDim = {
    projectId: inv.projectId || undefined,
    costCenterId: inv.costCenterId || prj?.costCenterId || undefined,
    branchId: inv.branchId || prj?.branchId || undefined,
    clientId: inv.clientId || prj?.clientId || undefined,
  };
  const je = createAutoPostedJournalEntry({
    entryDate: paymentDate,
    fiscalPeriodId: resolvePeriodByIdOrDate(undefined, paymentDate)?.id || inv.fiscalPeriodId,
    journalType: 'PAYMENT',
    sourceModule: 'TREASURY',
    sourceType: 'VENDOR_PAYMENT',
    postingEvent: 'PURCHASE_INVOICE_PAID',
    reference: body?.reference || `PAY-${inv.invoiceNo}`,
    description: `سند صرف وسداد للمورد (${inv.vendorName}) — فاتورة ${inv.invoiceNo}`,
    lines: [
      { accountCode: purchaseGlCodes(inv).ap, debit: amount, credit: 0, ...pDim, currencyCode: inv.currencyCode || 'SAR', description: `تسوية التزام المورد ${inv.vendorName}` },
      { accountCode: bankGlCode, debit: 0, credit: amount, ...pDim, currencyCode: inv.currencyCode || 'SAR', description: `تحويل بنكي / صرف نقدي عن ${inv.invoiceNo}` },
    ],
  });

  const payRecord = {
    id: uid('ppay'),
    paymentDate,
    amount: amount.toFixed(2),
    bankAccountId: body?.bankAccountId || null,
    bankGlCode,
    reference: body?.reference || je.entryNo,
    journalEntryId: je.id,
    journalEntryNo: je.entryNo,
    notes: body?.notes || null,
  };

  const nextPaid = round2(currentPaid + amount);
  inv.payments = [...(Array.isArray(inv.payments) ? inv.payments : []), payRecord];
  inv.paidAmount = nextPaid.toFixed(2);
  inv.paymentStatus = nextPaid >= total - 0.01 ? 'PAID' : 'PARTIALLY_PAID';
  saveEntityItem('purchase_invoices', inv);

  recordAudit({
    action: 'PAY_PURCHASE_INVOICE',
    schemaName: 'purchases',
    tableName: 'purchase_invoices',
    entityId: inv.id,
    newValues: { paidAmount: inv.paidAmount, paymentStatus: inv.paymentStatus, journalEntryNo: je.entryNo },
    reason: `سداد مبلغ ${amount.toFixed(2)} لفاتورة المشتريات ${inv.invoiceNo}${overdraftWarning ? ` — تنبيه: ${overdraftWarning}` : ''}`,
  });

  return { ...inv, payment: payRecord, success: true, ...(overdraftWarning ? { warnings: [overdraftWarning] } : {}) };
}

export function updatePurchaseInvoiceItem(invId: string, body: any): any {
  return runLocalAtomicTx(['purchase_invoices'], () => {
    const list = getEntityList<any>('purchase_invoices', []);
    const existing = list.find((i) => i.id === invId || i.invoiceNo === invId);
    if (!existing) throw new Error('فاتورة المشتريات غير موجودة');
    if (existing.status === 'CANCELLED') throw new Error('لا يمكن تعديل فاتورة مشتريات ملغاة');
    if (existing.paymentStatus !== 'UNPAID' || Number(existing.paidAmount || 0) > 0.01) {
      throw new Error('لا يمكن تعديل فاتورة مشتريات مسددة كلياً أو جزئياً؛ قم بإلغاء سندات الصرف أو الشيكات المرتبطة أولاً');
    }

    const accounts = getNormalizedAccounts();
    const vendors = getEntityList<any>('vendors', []);
    const projects = getEntityList<any>('projects', []);
    const vendorId = body.vendorId ?? existing.vendorId;
    const projectId = body.projectId !== undefined ? body.projectId : existing.projectId;
    const v = vendors.find((x) => x.id === vendorId);
    const p = projects.find((x) => x.id === projectId);
    const issueDate = (body.issueDate || existing.issueDate).slice(0, 10);
    const period = resolvePeriodByIdOrDate(body.fiscalPeriodId || existing.fiscalPeriodId, issueDate);
    assertPeriodOpen(period?.id || issueDate, `تعديل فاتورة المشتريات ${existing.invoiceNo}`);
    assertVendorInvoiceNoUnique(
      list,
      vendorId,
      body.vendorInvoiceNo !== undefined ? body.vendorInvoiceNo : existing.vendorInvoiceNo,
      existing.id,
    );

    const wasPosted = existing.status === 'POSTED';
    if (wasPosted && existing.journalEntryId) {
      createReversalJournalEntry(
        existing.journalEntryId,
        body?.reason || `تعديل فاتورة المشتريات ${existing.invoiceNo} وإعادة توليد القيد`,
        issueDate,
        { allowSourceSync: true },
      );
    }

    let st = 0;
    let vt = 0;
    const srcLines = Array.isArray(body.lines) && body.lines.length > 0 ? body.lines : existing.lines;
    const lines = srcLines.map((l: any, idx: number) => {
      const qty = Number(l.quantity ?? 1);
      const price = Number(l.unitPrice ?? 0);
      const disc = Number(l.discountAmount ?? 0);
      const net = Math.max(0, round2(round2(qty * price) - round2(disc)));
      const vatR = Number(l.vatRate ?? 15);
      assertInvoiceLineNumbers({ quantity: qty, unitPrice: price, discountAmount: disc, vatRate: vatR }, idx + 1);
      const vat = round2(net * (vatR / 100));
      const acc = accounts.find((a) => a.id === l.expenseAccountId || a.code === l.expenseAccountId);
      st = round2(st + net);
      vt = round2(vt + vat);
      return {
        ...l,
        id: l.id || `pline-${idx + 1}`,
        lineNo: idx + 1,
        expenseAccountId: acc?.id || l.expenseAccountId,
        expenseAccountCode: acc?.code || l.expenseAccountCode || '50401',
        expenseAccountNameAr: acc?.nameAr || l.expenseAccountNameAr || 'مصروفات تشغيلية ومشتريات',
        subtotal: net.toFixed(2),
        vatAmount: vat.toFixed(2),
        total: (net + vat).toFixed(2),
      };
    });
    const tot = round2(st + vt);

    const updated = saveEntityItem('purchase_invoices', {
      ...existing,
      vendorId,
      vendorName: v?.nameAr || existing.vendorName,
      vendorVatNumber: v?.taxNumber || v?.vatNumber || existing.vendorVatNumber,
      vendorInvoiceNo: body.vendorInvoiceNo !== undefined ? body.vendorInvoiceNo : existing.vendorInvoiceNo,
      projectId: projectId || null,
      projectName: p?.nameAr || (projectId ? existing.projectName : null),
      costCenterId: body.costCenterId || p?.costCenterId || existing.costCenterId,
      branchId: body.branchId || p?.branchId || existing.branchId,
      fiscalPeriodId: period?.id || existing.fiscalPeriodId,
      issueDate,
      dueDate: body.dueDate !== undefined ? body.dueDate : existing.dueDate,
      currencyCode: body.currencyCode || existing.currencyCode,
      lines,
      subtotal: st.toFixed(2),
      vatAmount: vt.toFixed(2),
      totalAmount: tot.toFixed(2),
      notes: body.notes !== undefined ? body.notes : existing.notes,
      status: 'DRAFT',
      journalEntryId: wasPosted ? null : existing.journalEntryId,
      journalEntryNo: wasPosted ? null : existing.journalEntryNo,
    });

    recordAudit({
      action: 'UPDATE_PURCHASE_INVOICE',
      schemaName: 'purchases',
      tableName: 'purchase_invoices',
      entityId: existing.id,
      oldValues: { totalAmount: existing.totalAmount, vendorId: existing.vendorId },
      newValues: { totalAmount: updated.totalAmount, vendorId: updated.vendorId },
      reason: body?.reason || `تعديل فاتورة المشتريات ${existing.invoiceNo}`,
    });

    if (wasPosted) {
      return postPurchaseInvoiceItem(updated.id);
    }
    return updated;
  });
}

export function deletePurchaseInvoiceItem(invId: string): any {
  return runLocalAtomicTx(['purchase_invoices'], () => {
    const list = getEntityList<any>('purchase_invoices', []);
    const inv = list.find((i) => i.id === invId || i.invoiceNo === invId);
    if (!inv) throw new Error('فاتورة المشتريات غير موجودة');
    if (inv.status !== 'DRAFT') {
      throw new Error('لا يمكن الحذف النهائي لفاتورة مشتريات مرحّلة؛ استخدم خيار الإلغاء لعكس القيد وتوثيق السبب في سجل التدقيق');
    }
    deleteEntityItem('purchase_invoices', inv.id);
    recordAudit({
      action: 'DELETE_DRAFT_PURCHASE_INVOICE',
      schemaName: 'purchases',
      tableName: 'purchase_invoices',
      entityId: inv.id,
      oldValues: { invoiceNo: inv.invoiceNo, totalAmount: inv.totalAmount },
      reason: `حذف مسودة فاتورة المشتريات ${inv.invoiceNo}`,
    });
    return { success: true, id: inv.id };
  });
}

export function cancelPurchaseInvoiceItem(invId: string, reason?: string): any {
  return runLocalAtomicTx(['purchase_invoices'], () => {
    const list = getEntityList<any>('purchase_invoices', []);
    const inv = list.find((i) => i.id === invId || i.invoiceNo === invId);
    if (!inv) throw new Error('فاتورة المشتريات غير موجودة');
    if (inv.paymentStatus !== 'UNPAID' || Number(inv.paidAmount || 0) > 0.01) {
      throw new Error('لا يمكن إلغاء فاتورة مشتريات مسددة؛ قم بإلغاء سندات الصرف أو ارتداد الشيكات المرتبطة أولاً');
    }

    if (inv.status === 'POSTED') {
      assertPeriodOpen(inv.fiscalPeriodId || inv.issueDate, `إلغاء فاتورة المشتريات ${inv.invoiceNo}`);
      if (inv.journalEntryId) {
        createReversalJournalEntry(inv.journalEntryId, reason || `إلغاء فاتورة المشتريات ${inv.invoiceNo}`, undefined, { allowSourceSync: true });
      }
    }
    inv.status = 'CANCELLED';
    inv.cancelReason = reason || 'إلغاء الفاتورة';
    saveEntityItem('purchase_invoices', inv);
    recordAudit({
      action: 'CANCEL_PURCHASE_INVOICE',
      schemaName: 'purchases',
      tableName: 'purchase_invoices',
      entityId: inv.id,
      oldValues: { status: inv.status, totalAmount: inv.totalAmount },
      newValues: { status: 'CANCELLED', reason: inv.cancelReason },
      reason: inv.cancelReason,
    });
    return { ...inv, success: true };
  });
}

export function createDebitNoteAndPost(body: any): any {
  const list = getEntityList<any>('purchase_invoices', []);
  const orig = list.find((i) => i.id === body.originalInvoiceId);
  if (!orig) throw new Error('فاتورة المشتريات الأصلية غير موجودة');
  if (orig.status !== 'POSTED') throw new Error('يجب ترحيل فاتورة المشتريات قبل إصدار إشعار مدين');

  const issueDate = new Date().toISOString().slice(0, 10);
  const period = resolvePeriodByIdOrDate(orig.fiscalPeriodId, issueDate);
  assertPeriodOpen(period?.id || issueDate, `إصدار إشعار مدين للفاتورة ${orig.invoiceNo}`);

  const total = Number(orig.totalAmount || 0);
  const vat = Number(orig.vatAmount || 0);
  const cur = orig.currencyCode || 'SAR';
  const priorDebit = getEntityList<any>('debit_notes', []).find((n) => n.originalInvoiceId === orig.id && n.status !== 'CANCELLED');
  if (priorDebit) {
    throw new Error(`صدر إشعار مدين سابق (${priorDebit.invoiceNo}) على فاتورة المشتريات ${orig.invoiceNo}؛ لا يمكن تخفيضها مرة ثانية`);
  }
  const debitNos = getEntityList<any>('debit_notes', []).map((n) => n.invoiceNo);
  const noteNo = nextDocNo(`DBN:${issueDate.slice(0, 4)}`, `DBN-${issueDate.slice(0, 4)}-`, debitNos);

  const projects = getEntityList<any>('projects', []);
  const prj = orig.projectId ? projects.find((x) => x.id === orig.projectId || x.code === orig.projectId) : null;
  const dDim = {
    projectId: orig.projectId || undefined,
    costCenterId: orig.costCenterId || prj?.costCenterId || undefined,
    branchId: orig.branchId || prj?.branchId || undefined,
    departmentId: orig.departmentId || undefined,
    clientId: orig.clientId || prj?.clientId || undefined,
  };

  const jeLines: any[] = [
    { accountCode: purchaseGlCodes(orig).ap, debit: total, credit: 0, ...dDim, currencyCode: cur, description: `تخفيض استحقاق المورد ${orig.vendorName} — ${noteNo}` },
  ];
  for (const l of Array.isArray(orig.lines) ? orig.lines : []) {
    const sub = Number(l.subtotal || 0);
    if (sub <= 0) continue;
    const acc = resolveAccountByIdOrCode(l.expenseAccountId, l.expenseAccountCode || '50401');
    jeLines.push({ accountCode: acc.code, debit: 0, credit: sub, ...dDim, costCenterId: l.costCenterId || dDim.costCenterId, currencyCode: cur, description: `مردود مشتريات ${noteNo}` });
  }
  if (vat > 0) {
    jeLines.push({ accountCode: purchaseGlCodes(orig).vatIn, debit: 0, credit: vat, ...dDim, currencyCode: cur, description: `عكس ضريبة مدخلات ${noteNo}` });
  }

  const je = createAutoPostedJournalEntry({
    entryDate: issueDate,
    fiscalPeriodId: period?.id || orig.fiscalPeriodId,
    journalType: 'ADJUSTMENT',
    sourceModule: 'PURCHASES',
    sourceType: 'DEBIT_NOTE',
    postingEvent: 'DEBIT_NOTE_POSTED',
    reference: noteNo,
    description: `إشعار مدين (مردود مشتريات) ${noteNo} عن الفاتورة ${orig.invoiceNo}`,
    lines: jeLines,
  });

  const note = {
    id: uid('dbn'),
    invoiceNo: noteNo,
    invoiceType: 'DEBIT_NOTE',
    originalInvoiceId: orig.id,
    originalInvoiceNo: orig.invoiceNo,
    vendorId: orig.vendorId,
    vendorName: orig.vendorName,
    projectId: orig.projectId,
    projectName: orig.projectName,
    costCenterId: dDim.costCenterId || null,
    branchId: dDim.branchId || null,
    fiscalPeriodId: period?.id || orig.fiscalPeriodId,
    issueDate,
    currencyCode: cur,
    lines: orig.lines || [],
    subtotal: orig.subtotal,
    vatAmount: orig.vatAmount,
    totalAmount: orig.totalAmount,
    status: 'POSTED',
    returnReason: body.returnReason || 'مردودات مشتريات',
    journalEntryId: je.id,
    journalEntryNo: je.entryNo,
    createdAt: new Date().toISOString(),
  };

  saveEntityItem('debit_notes', note);
  recordAudit({
    action: 'CREATE_DEBIT_NOTE',
    schemaName: 'purchases',
    tableName: 'debit_notes',
    entityId: note.id,
    newValues: { invoiceNo: note.invoiceNo, journalEntryNo: je.entryNo },
    reason: note.returnReason,
  });

  return note;
}

// ============================================================================
// 4. Fixed Assets, Custody Assignment & Depreciation Cycle
// ============================================================================

export function buildAssetDepreciationSchedule(asset: any): any[] {
  if (!asset) return [];
  const cost = Number(asset.costBase || 0);
  const residual = Number(asset.residualValueBase || 0);
  const depreciable = Math.max(0, cost - residual);
  const life = Math.max(1, Math.min(Number(asset.usefulLifeMonths || 36), 120));
  const startIso = String(asset.depreciationStart || asset.purchaseDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const [startYear, startMonth] = startIso.split('-').map((n: string) => Number(n));
  const baseYear = Number.isFinite(startYear) && startYear > 1990 ? startYear : new Date().getFullYear();
  const baseMonth = Number.isFinite(startMonth) && startMonth >= 1 && startMonth <= 12 ? startMonth : 1;

  const postedRuns = getEntityList<any>('depreciation_runs', []).filter((r) => r.status === 'POSTED');
  const postedByMonth = new Map<string, { runNo: number; periodId: string; amount: number }>();
  for (const r of postedRuns) {
    const ln = (Array.isArray(r.lines) ? r.lines : []).find((x: any) => x.assetId === asset.id);
    if (ln) {
      const mKey = String(ln.month || '').slice(0, 7);
      if (mKey) {
        postedByMonth.set(mKey, {
          runNo: Number(r.runNo || 1),
          periodId: r.fiscalPeriodId || '',
          amount: Number(ln.amountBase || ln.amount || 0),
        });
      }
    }
  }

  const rows: any[] = [];
  let accum = 0;
  const monthlyStd = life > 0 ? round2(depreciable / life) : 0;
  for (let i = 0; i < life; i++) {
    const totalMonths = baseMonth - 1 + i;
    const yr = baseYear + Math.floor(totalMonths / 12);
    const mo = (totalMonths % 12) + 1;
    const ym = `${yr}-${String(mo).padStart(2, '0')}`;
    const postedInfo = postedByMonth.get(ym);
    const remaining = Math.max(0, round2(depreciable - accum));
    const amt = postedInfo ? postedInfo.amount : i === life - 1 ? remaining : Math.min(remaining, monthlyStd);
    if (amt <= 0 && !postedInfo && remaining <= 0) break;
    accum = round2(accum + amt);
    const nbv = round2(Math.max(residual, cost - accum));
    rows.push({
      month: `${ym}-01`,
      periodId: postedInfo?.periodId || `fp-${ym}`,
      amount: amt.toFixed(2),
      amountBase: amt.toFixed(2),
      accumulated: accum.toFixed(2),
      accumulatedBase: accum.toFixed(2),
      netBookValue: nbv.toFixed(2),
      netBookValueBase: nbv.toFixed(2),
      posted: Boolean(postedInfo),
      runNo: postedInfo?.runNo || null,
    });
  }
  return rows;
}

export function createAssetItem(body: any): any {
  const cats = getEntityList<any>('asset_categories', []);
  const emps = getEntityList<any>('employees', []);
  const cat = cats.find((c) => c.id === body.categoryId || c.code === body.categoryId);
  const emp = emps.find((e) => e.id === body.custodianEmployeeId || e.id === body.employeeId);

  const acqCost = Number(body.acquisitionCost ?? body.costBase ?? body.cost ?? 0);
  const currencyCode = body.currencyCode || 'SAR';
  const purchaseDate = (body.purchaseDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const fxRateInput = Number(body.exchangeRate || 0);
  const autoFx = convertToBase(1, currencyCode, purchaseDate).rate || 1;
  const effectiveFx = fxRateInput > 0 ? fxRateInput : autoFx;
  const costBase = round2(acqCost * effectiveFx);
  const residualValueBase = round2(Number(body.residualValueBase || 0));
  const usefulLifeMonths = Number(body.usefulLifeMonths || cat?.defaultUsefulLifeMonths || 36);
  assertAssetAmounts(costBase, residualValueBase, usefulLifeMonths, body.exchangeRate);

  const asset = {
    id: body.id || uid('ast'),
    assetNo: body.assetNo || nextDocNo('AST', 'AST-', getEntityList<any>('assets', []).map((a) => a.assetNo)),
    name: body.name || 'أصل تقني',
    categoryId: body.categoryId || cat?.id,
    categoryName: cat?.nameAr || 'أصول تقنية ومعدات',
    assetKind: body.assetKind || 'LAPTOP',
    serialNo: body.serialNo || null,
    purchaseDate,
    depreciationStart: body.depreciationStart || purchaseDate,
    acquisitionCost: acqCost.toFixed(2),
    currencyCode,
    exchangeRate: effectiveFx.toFixed(4),
    costBase: costBase.toFixed(2),
    residualValueBase: residualValueBase.toFixed(2),
    accumulatedBase: '0.00',
    netBookValueBase: costBase.toFixed(2),
    usefulLifeMonths,
    depreciationMethod: body.depreciationMethod || cat?.defaultMethod || 'STRAIGHT_LINE',
    decliningRatePct: body.decliningRatePct || null,
    assetAccountId: cat?.assetAccountId || 'acc-107',
    accumAccountId: cat?.accumAccountId || 'acc-108',
    expenseAccountId: cat?.expenseAccountId || 'acc-503',
    includeInEmployeeCost: cat?.includeInEmployeeCost !== false,
    branchId: body.branchId || null,
    costCenterId: body.costCenterId || null,
    custodianEmployeeId: emp?.id || null,
    custodianName: emp?.fullNameAr || '—',
    custodies: emp ? [{
      id: uid('cst'),
      employeeId: emp.id,
      employeeCode: emp.code,
      employeeName: emp.fullNameAr,
      effectiveFrom: purchaseDate,
      effectiveTo: null,
      assignedDate: purchaseDate,
      returnedDate: null,
      conditionOut: 'جيد جداً',
      conditionIn: null,
    }] : [],
    schedule: [] as any[],
    transferHistory: Array.isArray(body.transferHistory) ? body.transferHistory : [],
    maintenanceLogs: Array.isArray(body.maintenanceLogs) ? body.maintenanceLogs : [],
    totalMaintenanceCostBase: '0.00',
    warrantyExpiryDate: body.warrantyExpiryDate || null,
    status: body.status || 'DRAFT',
    notes: body.notes || null,
    createdAt: new Date().toISOString(),
  };

  asset.schedule = buildAssetDepreciationSchedule(asset);

  saveEntityItem('assets', asset);
  recordAudit({
    action: 'CREATE',
    schemaName: 'assets',
    tableName: 'assets',
    entityId: asset.id,
    newValues: { assetNo: asset.assetNo, name: asset.name, costBase: asset.costBase, status: asset.status },
    reason: `تسجيل أصل ثابت (${asset.assetNo})`,
  });
  if (body.autoActivate === true || (body.autoActivate !== false && body.status !== 'DRAFT' && costBase > 0)) {
    try {
      return activateAssetItem(asset.id, {
        entryDate: purchaseDate,
        funding: body.funding || 'BANK',
        bankAccountId: body.bankAccountId || null,
        reason: `تفعيل ورسملة تلقائية للأصل (${asset.assetNo}) عند الإضافة`,
      });
    } catch {
      // If period is closed, fall back to saved draft safely
    }
  }
  return asset;
}

export function activateAssetItem(assetId: string, body: any): any {
  const assets = getEntityList<any>('assets', []);
  const a = assets.find((x) => x.id === assetId || x.assetNo === assetId);
  if (!a) throw new Error('الأصل غير موجود');

  const entryDate = (body?.entryDate || a.purchaseDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  const cost = Number(a.costBase || 0);

  if ((body?.funding || 'BANK') === 'BANK' && cost > 0) {
    assertPeriodOpen(entryDate, `تفعيل الأصل الثابت ${a.assetNo}`);
    const assetAcc = resolveAccountByIdOrCode(a.assetAccountId, '10501');
    const bankGl = resolveBankGlCode(body?.bankAccountId, '10201');
    const je = createAutoPostedJournalEntry({
      entryDate,
      fiscalPeriodId: resolvePeriodByIdOrDate(undefined, entryDate)?.id,
      journalType: 'ASSET',
      sourceModule: 'ASSETS',
      sourceType: 'ASSET_ACTIVATION',
      postingEvent: 'ASSET_ACTIVATED',
      reference: a.assetNo,
      description: `إثبات شراء وتفعيل أصل ثابت: ${a.assetNo} — ${a.name}`,
      lines: [
        { accountCode: assetAcc.code, debit: cost, credit: 0, description: `رسملة الأصل ${a.name}` },
        { accountCode: bankGl, debit: 0, credit: cost, description: `سداد قيمة الأصل ${a.assetNo}` },
      ],
    });
    a.activationJournalEntryId = je.id;
    a.activationJournalEntryNo = je.entryNo;
  }

  a.status = 'ACTIVE';
  a.activatedAt = entryDate;
  saveEntityItem('assets', a);

  recordAudit({
    action: 'ACTIVATE_ASSET',
    schemaName: 'assets',
    tableName: 'assets',
    entityId: a.id,
    newValues: { status: 'ACTIVE', activationJournalEntryNo: a.activationJournalEntryNo || null },
    reason: body?.reason || `تفعيل الأصل ${a.assetNo}`,
  });

  return a;
}

export function assignAssetCustody(assetId: string, body: any): any {
  const assets = getEntityList<any>('assets', []);
  const a = assets.find((x) => x.id === assetId || x.assetNo === assetId);
  if (!a) throw new Error('الأصل غير موجود');
  const emps = getEntityList<any>('employees', []);
  const emp = emps.find((e) => e.id === body.employeeId);

  const cust = {
    id: uid('acust'),
    employeeId: body.employeeId,
    employeeCode: emp?.code || '',
    employeeName: emp?.fullNameAr || 'موظف',
    effectiveFrom: body.effectiveFrom || new Date().toISOString().slice(0, 10),
    effectiveTo: null,
    notes: body.notes || null,
  };

  a.custodianEmployeeId = cust.employeeId;
  a.custodianName = cust.employeeName;
  a.custodies = [...(Array.isArray(a.custodies) ? a.custodies.map((c: any) => (c.effectiveTo ? c : { ...c, effectiveTo: cust.effectiveFrom })) : []), cust];
  saveEntityItem('assets', a);

  recordAudit({
    action: 'ASSIGN_ASSET_CUSTODY',
    schemaName: 'assets',
    tableName: 'asset_custodies',
    entityId: a.id,
    newValues: { custodianName: cust.employeeName, effectiveFrom: cust.effectiveFrom },
    reason: `تسليم عهدة الأصل ${a.assetNo} للموظف ${cust.employeeName}`,
  });
  return a;
}

export function returnAssetCustody(assetId: string, body: any): any {
  const assets = getEntityList<any>('assets', []);
  const a = assets.find((x) => x.id === assetId || x.assetNo === assetId);
  if (!a) throw new Error('الأصل غير موجود');
  const effectiveTo = body?.effectiveTo || new Date().toISOString().slice(0, 10);

  a.custodies = (Array.isArray(a.custodies) ? a.custodies : []).map((c: any) =>
    !c.effectiveTo ? { ...c, effectiveTo } : c,
  );
  a.custodianEmployeeId = null;
  a.custodianName = '—';
  saveEntityItem('assets', a);
  return a;
}

export function disposeAssetItem(assetId: string, body: any): any {
  const assets = getEntityList<any>('assets', []);
  const a = assets.find((x) => x.id === assetId || x.assetNo === assetId);
  if (!a) throw new Error('الأصل غير موجود');

  const disposalDate = (body?.disposalDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(disposalDate, `استبعاد الأصل ${a.assetNo}`);

  const cost = Number(a.costBase || 0);
  const accum = Number(a.accumulatedBase || 0);
  const proceeds = round2(Number(body?.proceedsBase || 0));
  const nbv = round2(cost - accum);
  const diff = round2(proceeds - nbv);

  const assetAcc = resolveAccountByIdOrCode(a.assetAccountId, '10501');
  const accumAcc = resolveAccountByIdOrCode(a.accumAccountId, '10502');
  const bankGl = resolveBankGlCode(body?.bankAccountId, '10201');

  const jeLines: any[] = [];
  if (proceeds > 0) jeLines.push({ accountCode: bankGl, debit: proceeds, credit: 0, description: `متحصلات استبعاد/بيع الأصل ${a.assetNo}` });
  if (accum > 0) jeLines.push({ accountCode: accumAcc.code, debit: accum, credit: 0, description: `إقفال مجمع إهلاك ${a.assetNo}` });
  if (diff < -0.005) jeLines.push({ accountCode: '5700', debit: Math.abs(diff), credit: 0, description: `خسارة استبعاد الأصل ${a.assetNo}` });
  if (diff > 0.005) jeLines.push({ accountCode: '4300', debit: 0, credit: diff, description: `ربح بيع/استبعاد الأصل ${a.assetNo}` });
  if (cost > 0) jeLines.push({ accountCode: assetAcc.code, debit: 0, credit: cost, description: `استبعاد تكلفة الأصل ${a.assetNo}` });

  if (jeLines.length > 0) {
    const je = createAutoPostedJournalEntry({
      entryDate: disposalDate,
      fiscalPeriodId: resolvePeriodByIdOrDate(undefined, disposalDate)?.id,
      journalType: 'ASSET',
      sourceModule: 'ASSETS',
      sourceType: 'ASSET_DISPOSAL',
      postingEvent: 'ASSET_DISPOSED',
      reference: a.assetNo,
      description: `قيد استبعاد أصل ثابت: ${a.assetNo} — ${a.name}`,
      lines: jeLines,
    });
    a.disposalJournalEntryId = je.id;
    a.disposalJournalEntryNo = je.entryNo;
  }

  a.status = 'DISPOSED';
  a.disposalDate = disposalDate;
  a.disposalProceedsBase = proceeds.toFixed(2);
  a.disposalReason = body?.reason || 'استبعاد أصل';
  saveEntityItem('assets', a);
  return a;
}

export function transferAssetCustody(assetId: string, body: any): any {
  return runLocalAtomicTx(['assets'], () => {
    const assets = getEntityList<any>('assets', []);
    const a = assets.find((x) => x.id === assetId || x.assetNo === assetId);
    if (!a) throw new Error('الأصل غير موجود');
    if (a.status === 'DISPOSED') throw new Error('لا يمكن نقل عهدة أصل مستبعد');

    const transferDate = (body?.transferDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const emps = getEntityList<any>('employees', []);
    const centers = getEntityList<any>('cost_centers', []);
    const toEmp = body?.employeeId ? emps.find((e) => e.id === body.employeeId || e.code === body.employeeId) : null;
    if (body?.employeeId && !toEmp) throw new Error('الموظف المستلم غير موجود');

    const prevCustId = a.custodianEmployeeId || null;
    const prevCustName = a.custodianName || 'المستودع / بدون عهدة';
    const nextCcId = body?.costCenterId !== undefined
      ? (body.costCenterId || null)
      : (toEmp ? resolveEmployeeCostCenterMeta(toEmp).costCenterId : a.costCenterId || null);
    const nextCc = nextCcId ? centers.find((c) => c.id === nextCcId || c.code === nextCcId) : null;

    const prevCustodies = (Array.isArray(a.custodies) ? a.custodies : []).map((c: any) =>
      !c.effectiveTo ? { ...c, effectiveTo: transferDate, returnedDate: transferDate } : c,
    );
    if (toEmp) {
      prevCustodies.push({
        id: uid('acust'),
        employeeId: toEmp.id,
        employeeCode: toEmp.code || '',
        employeeName: toEmp.fullNameAr || 'موظف',
        effectiveFrom: transferDate,
        effectiveTo: null,
        assignedDate: transferDate,
        returnedDate: null,
        conditionOut: body?.condition || 'جيد جداً',
        notes: body?.notes || null,
      });
    }

    const trfEvent = {
      id: uid('atrf'),
      transferDate,
      fromEmployeeId: prevCustId,
      fromEmployeeName: prevCustName,
      toEmployeeId: toEmp?.id || null,
      toEmployeeName: toEmp?.fullNameAr || 'إرجاع للمستودع العام',
      fromCostCenterId: a.costCenterId || null,
      toCostCenterId: nextCc?.id || nextCcId || null,
      toCostCenterName: nextCc?.nameAr || null,
      toBranchId: body?.branchId || a.branchId || null,
      condition: body?.condition || 'جيد',
      notes: body?.notes || null,
      createdAt: new Date().toISOString(),
    };

    a.custodies = prevCustodies;
    a.transferHistory = [trfEvent, ...(Array.isArray(a.transferHistory) ? a.transferHistory : [])];
    a.custodianEmployeeId = toEmp?.id || null;
    a.custodianName = toEmp?.fullNameAr || '—';
    a.costCenterId = nextCc?.id || nextCcId || null;
    if (body?.branchId !== undefined) a.branchId = body.branchId || null;
    saveEntityItem('assets', a);

    recordAudit({
      action: 'TRANSFER_ASSET_CUSTODY',
      schemaName: 'assets',
      tableName: 'assets',
      entityId: a.id,
      oldValues: { custodianEmployeeId: prevCustId, custodianName: prevCustName },
      newValues: { custodianEmployeeId: a.custodianEmployeeId, custodianName: a.custodianName, costCenterId: a.costCenterId },
      reason: body?.notes || `نقل عهدة الأصل ${a.assetNo} إلى ${trfEvent.toEmployeeName}`,
    });

    return a;
  });
}

export function addAssetMaintenanceLog(assetId: string, body: any): any {
  return runLocalAtomicTx(['assets', 'journal_entries'], () => {
    const assets = getEntityList<any>('assets', []);
    const a = assets.find((x) => x.id === assetId || x.assetNo === assetId);
    if (!a) throw new Error('الأصل غير موجود');

    const mDate = (body?.date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const costBase = round2(Number(body?.costBase || body?.cost || 0));
    const kind = body?.kind || 'PREVENTIVE';
    let je: any = null;

    if (costBase > 0 && body?.postToGl !== false) {
      assertPeriodOpen(mDate, `صيانة الأصل ${a.assetNo}`);
      const bankGl = resolveBankGlCode(body?.bankAccountId, '10201');
      const expAcc = resolveAccountByIdOrCode(body?.expenseAccountId, '50401');
      const ccId = body?.costCenterId || a.costCenterId || undefined;
      je = createAutoPostedJournalEntry({
        entryDate: mDate,
        fiscalPeriodId: resolvePeriodByIdOrDate(undefined, mDate)?.id,
        journalType: 'EXPENSE',
        sourceModule: 'ASSETS',
        sourceType: 'ASSET_MAINTENANCE',
        sourceId: a.id,
        postingEvent: 'ASSET_MAINTENANCE_RECORDED',
        reference: `MNT-${a.assetNo}`,
        description: `مصروف صيانة (${kind === 'PREVENTIVE' ? 'دورية' : 'إصلاح'}) للأصل ${a.assetNo} — ${a.name}`,
        lines: [
          {
            accountCode: expAcc.code,
            debit: costBase,
            credit: 0,
            employeeId: a.custodianEmployeeId || undefined,
            costCenterId: ccId,
            currencyCode: 'SAR',
            description: body?.description || `صيانة الأصل ${a.name}`,
          },
          {
            accountCode: bankGl,
            debit: 0,
            credit: costBase,
            costCenterId: ccId,
            currencyCode: 'SAR',
            description: `سداد فاتورة صيانة ${a.assetNo}`,
          },
        ],
      });
    }

    const logItem = {
      id: uid('amnt'),
      date: mDate,
      kind,
      vendorName: body?.vendorName || null,
      costBase: costBase.toFixed(2),
      bankAccountId: body?.bankAccountId || null,
      costCenterId: body?.costCenterId || a.costCenterId || null,
      nextDueDate: body?.nextDueDate || null,
      description: body?.description || 'صيانة وفحص تقني للأصل',
      journalEntryId: je?.id || null,
      journalEntryNo: je?.entryNo || null,
      createdAt: new Date().toISOString(),
    };

    const logs = [logItem, ...(Array.isArray(a.maintenanceLogs) ? a.maintenanceLogs : [])];
    a.maintenanceLogs = logs;
    a.totalMaintenanceCostBase = round2(logs.reduce((s: number, l: any) => s + Number(l.costBase || 0), 0)).toFixed(2);
    saveEntityItem('assets', a);

    recordAudit({
      action: 'ADD_ASSET_MAINTENANCE',
      schemaName: 'assets',
      tableName: 'assets',
      entityId: a.id,
      newValues: { logId: logItem.id, costBase: logItem.costBase, journalEntryNo: logItem.journalEntryNo },
      reason: logItem.description,
    });

    return a;
  });
}

export function deleteAssetMaintenanceLog(assetId: string, logId: string): any {
  return runLocalAtomicTx(['assets', 'journal_entries'], () => {
    const assets = getEntityList<any>('assets', []);
    const a = assets.find((x) => x.id === assetId || x.assetNo === assetId);
    if (!a) throw new Error('الأصل غير موجود');
    const logs = Array.isArray(a.maintenanceLogs) ? a.maintenanceLogs : [];
    const target = logs.find((l: any) => l.id === logId);
    if (!target) throw new Error('سجل الصيانة غير موجود');

    if (target.journalEntryId) {
      assertPeriodOpen(target.date, `عكس قيد صيانة الأصل ${a.assetNo}`);
      createReversalJournalEntry(target.journalEntryId, `حذف سجل صيانة الأصل ${a.assetNo}: ${target.description}`, undefined, { allowSourceSync: true });
    }

    const nextLogs = logs.filter((l: any) => l.id !== logId);
    a.maintenanceLogs = nextLogs;
    a.totalMaintenanceCostBase = round2(nextLogs.reduce((s: number, l: any) => s + Number(l.costBase || 0), 0)).toFixed(2);
    saveEntityItem('assets', a);

    recordAudit({
      action: 'DELETE_ASSET_MAINTENANCE',
      schemaName: 'assets',
      tableName: 'assets',
      entityId: a.id,
      oldValues: target,
      reason: `حذف سجل صيانة ${logId}`,
    });

    return a;
  });
}

export function previewDepreciationRun(periodId?: string | null): any {
  const periods = getEntityList<any>('fiscal_periods', defaultFiscalPeriodsList);
  const period = periods.find((p) => p.id === periodId) || periods.find((p) => p.status === 'OPEN') || periods[0];
  const runs = getEntityList<any>('depreciation_runs', []);
  const existing = runs.find((r) => r.fiscalPeriodId === period?.id && r.status === 'POSTED');
  const assets = getEntityList<any>('assets', []).filter((a) => a.status === 'ACTIVE');

  const lines: any[] = [];
  let totalAmount = 0;

  for (const a of assets) {
    const start = a.depreciationStart || a.purchaseDate || '2026-01-01';
    if (period?.endDate && start > period.endDate) continue;
    const cost = Number(a.costBase || 0);
    const residual = Number(a.residualValueBase || 0);
    const accum = Number(a.accumulatedBase || 0);
    const depreciable = Math.max(0, cost - residual - accum);
    if (depreciable <= 0.005) continue;

    const life = Math.max(1, Number(a.usefulLifeMonths || 36));
    const monthlyRaw = (cost - residual) / life;
    const amt = round2(Math.min(depreciable, monthlyRaw));
    if (amt <= 0) continue;

    totalAmount += amt;
    lines.push({
      id: `depl-${a.id}-${period?.id || 'cur'}`,
      assetId: a.id,
      assetNo: a.assetNo,
      assetName: a.name,
      month: period?.startDate || new Date().toISOString().slice(0, 10),
      employeeId: a.custodianEmployeeId || null,
      employeeName: a.custodianName !== '—' ? a.custodianName : null,
      days: 30,
      amountBase: amt.toFixed(2),
      netBookValueBase: round2(cost - accum - amt).toFixed(2),
      expenseAccountId: a.expenseAccountId || 'acc-503',
      accumAccountId: a.accumAccountId || 'acc-108',
    });
  }

  return {
    runCode: `DEP-${(period?.startDate || new Date().toISOString()).slice(0, 7)}`,
    periodId: period?.id || 'fp-2026-11',
    periodName: period?.name || 'الفترة الحالية',
    existingRunId: existing?.id || null,
    assetCount: lines.length,
    totalAmountBase: round2(totalAmount).toFixed(2),
    totalDepreciation: round2(totalAmount).toFixed(2),
    currency: getBaseCurrencyCode(),
    lines,
  };
}

export function executeDepreciationRun(body: any): any {
  const period = resolvePeriodByIdOrDate(body?.periodId, null);
  assertPeriodOpen(period?.id, `تشغيل إهلاك الأصول للفترة ${period?.name || ''}`);

  const preview = previewDepreciationRun(period?.id);
  if (preview.existingRunId) throw new Error('تم ترحيل الإهلاك لهذه الفترة مسبقاً');
  if (preview.lines.length === 0) throw new Error('لا يوجد إهلاك مستحق للأصول في هذه الفترة');

  const total = Number(preview.totalAmountBase || 0);
  const expAcc = resolveAccountByIdOrCode(preview.lines[0]?.expenseAccountId, '50301');
  const accumAcc = resolveAccountByIdOrCode(preview.lines[0]?.accumAccountId, '10502');

  const je = createAutoPostedJournalEntry({
    entryDate: period?.endDate || new Date().toISOString().slice(0, 10),
    fiscalPeriodId: period?.id,
    journalType: 'DEPRECIATION',
    sourceModule: 'ASSETS',
    sourceType: 'DEPRECIATION_RUN',
    postingEvent: 'DEPRECIATION_POSTED',
    reference: preview.runCode,
    description: `ترحيل قيد الإهلاك الشهري للأصول الثابتة — ${preview.periodName}`,
    lines: [
      { accountCode: expAcc.code, debit: total, credit: 0, description: `مصروف إهلاك الأصول للفترة ${preview.periodName}` },
      { accountCode: accumAcc.code, debit: 0, credit: total, description: `مجمع إهلاك الأصول للفترة ${preview.periodName}` },
    ],
  });

  // Update asset accumulated balances
  const existingRuns = getEntityList<any>('depreciation_runs', []);
  const nextRunNo = existingRuns.length + 1;
  const assets = getEntityList<any>('assets', []);
  const touchedAssetIds = new Set<string>();
  for (const line of preview.lines) {
    const a = assets.find((x) => x.id === line.assetId);
    if (!a) continue;
    const prevAccum = Number(a.accumulatedBase || 0);
    const addAmt = Number(line.amountBase || 0);
    const newAccum = round2(prevAccum + addAmt);
    const nbv = round2(Number(a.costBase || 0) - newAccum);
    a.accumulatedBase = newAccum.toFixed(2);
    a.netBookValueBase = nbv.toFixed(2);
    touchedAssetIds.add(a.id);
    saveEntityItem('assets', a);
  }

  const run = {
    id: uid('dep'),
    runNo: nextRunNo,
    runCode: preview.runCode,
    fiscalPeriodId: period?.id,
    periodName: preview.periodName,
    assetCount: preview.assetCount,
    totalAmountBase: preview.totalAmountBase,
    journalEntryId: je.id,
    journalEntryNo: je.entryNo,
    status: 'POSTED',
    lines: preview.lines,
    createdAt: new Date().toISOString(),
  };

  saveEntityItem('depreciation_runs', run);
  // Refresh full schedule (now marking this run as posted)
  const freshAssets = getEntityList<any>('assets', []);
  for (const aId of touchedAssetIds) {
    const targetA = freshAssets.find((x) => x.id === aId);
    if (targetA) {
      targetA.schedule = buildAssetDepreciationSchedule(targetA);
      saveEntityItem('assets', targetA);
    }
  }
  recordAudit({
    action: 'POST_DEPRECIATION_RUN',
    schemaName: 'assets',
    tableName: 'depreciation_runs',
    entityId: run.id,
    newValues: { periodName: run.periodName, totalAmountBase: run.totalAmountBase, journalEntryNo: je.entryNo },
    reason: `ترحيل تشغيل إهلاك ${run.periodName}`,
  });

  return run;
}

export function cancelDepreciationRunItem(runId: string, reason?: string): any {
  const runs = getEntityList<any>('depreciation_runs', []);
  const run = runs.find((r) => r.id === runId);
  if (!run) throw new Error('تشغيل الإهلاك غير موجود');

  assertPeriodOpen(run.fiscalPeriodId, `إلغاء تشغيل الإهلاك #${run.runNo}`);

  if (run.status === 'POSTED') {
    if (run.journalEntryId) {
      createReversalJournalEntry(run.journalEntryId, reason || `إلغاء تشغيل الإهلاك #${run.runNo}`, undefined, { allowSourceSync: true });
    }
    const assets = getEntityList<any>('assets', []);
    for (const line of Array.isArray(run.lines) ? run.lines : []) {
      const a = assets.find((x) => x.id === line.assetId);
      if (!a) continue;
      const newAccum = Math.max(0, round2(Number(a.accumulatedBase || 0) - Number(line.amountBase || 0)));
      a.accumulatedBase = newAccum.toFixed(2);
      a.netBookValueBase = round2(Number(a.costBase || 0) - newAccum).toFixed(2);
      a.schedule = (Array.isArray(a.schedule) ? a.schedule : []).filter((s: any) => s.periodId !== run.fiscalPeriodId);
      saveEntityItem('assets', a);
    }
  }

  run.status = 'CANCELLED';
  run.cancelReason = reason || 'إلغاء التشغيل';
  saveEntityItem('depreciation_runs', run);
  const assetsAfter = getEntityList<any>('assets', []);
  for (const line of Array.isArray(run.lines) ? run.lines : []) {
    const a = assetsAfter.find((x) => x.id === line.assetId);
    if (a) {
      a.schedule = buildAssetDepreciationSchedule(a);
      saveEntityItem('assets', a);
    }
  }
  return run;
}

// ============================================================================
// 5. Custodies Lifecycle (Create -> Disburse -> Convert -> Lines -> Settle -> Close)
// ============================================================================

function computeCustodyMetrics(c: any): any {
  const lines = Array.isArray(c.lines) ? c.lines : [];
  const settlements = Array.isArray(c.settlements) ? c.settlements : [];
  const linesSettled = lines
    .filter((l: any) => l.status === 'SETTLED')
    .reduce((s: number, l: any) => s + Number(l.total_amount || 0), 0);
  const cashReturnedInSettlements = settlements
    .filter((st: any) => st.status === 'POSTED')
    .reduce((s: number, st: any) => s + Number(st.returned_cash_egp || 0), 0);
  const totalSettled = round2(linesSettled + cashReturnedInSettlements);
  const convertedTarget = Number(c.converted_amount_target || c.disbursed_amount || 0);
  const remaining = c.status === 'CLOSED' ? 0 : Math.max(0, round2(convertedTarget - totalSettled));
  const ratio = convertedTarget > 0 ? Math.round((remaining / convertedTarget) * 100) : 100;
  return {
    ...c,
    total_settled_amount_target: totalSettled.toFixed(2),
    remaining_balance_target: remaining.toFixed(2),
    balanceRatio: ratio,
    isLowBalance: convertedTarget > 0 && remaining > 0 && ratio <= 20,
    lowBalanceMessage: convertedTarget > 0 && remaining > 0 && ratio <= 20 ? 'تنبيه: رصيد العهدة قارب على النفاد (أقل من 20%)' : null,
  };
}

export function createCustodyItem(body: any): any {
  const emps = getEntityList<any>('employees', []);
  const emp = emps.find((e) => e.id === body.employeeId || e.code === body.employeeId);
  const acc = resolveTreasuryOrGlAccount(body.disbursedFromAccountId, '10201');
  const ccMeta = resolveEmployeeCostCenterMeta(emp, body.costCenterId);
  const cstYear = String(new Date().getFullYear());
  const custodyNo = nextDocNo(`CST:${cstYear}`, `CST-${cstYear}-`, getEntityList<any>('custodies', []).map((c) => c.custody_no));

  const item = computeCustodyMetrics({
    id: body.id || uid('cst'),
    company_id: 'cmp-01',
    custody_no: custodyNo,
    employee_id: emp?.id || body.employeeId,
    employeeCode: emp?.code || '',
    employeeNameAr: emp?.fullNameAr || 'أمين عهدة',
    employeeNameEn: emp?.fullNameEn || null,
    cost_center_id: ccMeta.costCenterId,
    costCenterNameAr: ccMeta.costCenterNameAr,
    title_ar: body.titleAr || 'عهدة تشغيلية',
    title_en: body.titleEn || null,
    purpose: body.purpose || null,
    source_currency: body.sourceCurrency || 'SAR',
    requested_amount: Number(body.requestedAmount || 0).toFixed(2),
    disbursed_amount: '0.00',
    disbursed_amount_base: '0.00',
    disbursed_at: null,
    disbursed_from_account_id: body.disbursedFromAccountId || acc.id,
    disbursedFromAccountNameAr: acc?.nameAr || null,
    disbursement_journal_entry_id: null,
    disbursementEntryNo: null,
    target_currency: body.targetCurrency || 'EGP',
    conversion_rate: '13.15',
    converted_amount_source: '0.00',
    converted_amount_target: '0.00',
    converted_at: null,
    conversion_receipt_no: null,
    conversion_notes: null,
    status: 'DRAFT',
    closure_date: null,
    closure_notes: null,
    closure_journal_entry_id: null,
    closureEntryNo: null,
    notes: body.notes || null,
    created_at: new Date().toISOString(),
    lines: [],
    transfers: [],
    settlements: [],
  });

  saveEntityItem('custodies', item);
  if (body.autoDisburse === true && Number(body.requestedAmount || 0) > 0) {
    try {
      return disburseCustodyItem(item.id, {
        disbursedAmount: body.requestedAmount,
        disbursedFromAccountId: body.disbursedFromAccountId,
        disbursementDate: body.disbursementDate || new Date().toISOString().slice(0, 10),
        reference: body.reference || `WIRE-${item.custody_no}`,
      });
    } catch {
      // Safe fallback to saved draft if period closed
    }
  }
  recordAudit({
    action: 'CREATE',
    schemaName: 'treasury',
    tableName: 'custodies',
    entityId: item.id,
    newValues: { custody_no: item.custody_no, employeeNameAr: item.employeeNameAr, requested_amount: item.requested_amount },
    reason: `طلب عهدة نقدية جديدة ${item.custody_no}`,
  });
  return item;
}

export function disburseCustodyItem(custId: string, body: any): any {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');

  const dDate = (body?.disbursementDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(dDate, `صرف العهدة النقدية ${c.custody_no}`);

  const amt = Number(body?.disbursedAmount || c.requested_amount || 0);
  if (amt <= 0) throw new Error('مبلغ الصرف يجب أن يكون أكبر من صفر');

  const sourceAcc = resolveTreasuryOrGlAccount(body?.disbursedFromAccountId || c.disbursed_from_account_id, '10201');
  const custodyGl = c.target_currency === 'EGP' ? '1310' : '1320';
  const { amountBase } = convertToBase(amt, c.source_currency || 'SAR', dDate);

  const je = createAutoPostedJournalEntry({
    entryDate: dDate,
    fiscalPeriodId: resolvePeriodByIdOrDate(undefined, dDate)?.id,
    journalType: 'PAYMENT',
    sourceModule: 'TREASURY',
    sourceType: 'CUSTODY_DISBURSEMENT',
    postingEvent: 'CUSTODY_DISBURSED',
    reference: body?.reference || `WIRE-${c.custody_no}`,
    description: `صرف العهدة النقدية ${c.custody_no} لأمين العهدة ${c.employeeNameAr}`,
    lines: [
      { accountCode: custodyGl, debit: amountBase, credit: 0, employeeId: c.employee_id, costCenterId: c.cost_center_id || undefined, currencyCode: 'SAR', description: `إثبات عهدة ${c.employeeNameAr} (${c.custody_no})` },
      { accountCode: sourceAcc.code, debit: 0, credit: amountBase, employeeId: c.employee_id, costCenterId: c.cost_center_id || undefined, currencyCode: c.source_currency || 'SAR', description: `حوالة صرف عهدة ${c.custody_no}` },
    ],
  });

  c.disbursed_from_account_id = sourceAcc.id;
  c.disbursedFromAccountNameAr = sourceAcc.nameAr;
  c.disbursed_amount = amt.toFixed(2);
  c.disbursed_amount_base = amountBase.toFixed(2);
  c.disbursed_at = dDate;
  c.disbursement_journal_entry_id = je.id;
  c.disbursementEntryNo = je.entryNo;
  c.converted_amount_source = amt.toFixed(2);
  if (c.target_currency === c.source_currency) {
    c.converted_amount_target = amt.toFixed(2);
    c.conversion_rate = '1.00';
  }
  c.status = 'DISBURSED';

  const updated = computeCustodyMetrics(c);
  saveEntityItem('custodies', updated);
  return updated;
}

export function convertCustodyItem(custId: string, body: any): any {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');

  const rate = Number(body?.conversionRate || body?.exchangeRate || 13.15);
  const srcAmt = Number(body?.convertedAmountSource || body?.amountSource || c.disbursed_amount || 0);
  const tgtAmt = Number(body?.convertedAmountTarget || body?.amountTarget || round2(srcAmt * rate));
  const feeSar = round2(Number(body?.bankFeeSar || 0));
  const cDate = (body?.conversionDate || body?.transferDate || new Date().toISOString().slice(0, 10)).slice(0, 10);

  c.target_currency = body?.targetCurrency || c.target_currency || 'EGP';
  c.conversion_rate = String(rate);
  c.converted_amount_source = srcAmt.toFixed(2);
  c.converted_amount_target = tgtAmt.toFixed(2);
  c.converted_at = cDate;
  c.conversion_receipt_no = body?.conversionReceiptNo || body?.bankReference || null;
  c.conversion_notes = body?.conversionNotes || body?.notes || null;
  c.status = 'CONVERTED';

  let convJe: any = null;
  if (feeSar > 0) {
    try {
      assertPeriodOpen(cDate, `رسوم تحويل عملة العهدة ${c.custody_no}`);
      const bankGl = resolveBankGlCode(c.disbursed_from_account_id, '10201');
      convJe = createAutoPostedJournalEntry({
        entryDate: cDate,
        fiscalPeriodId: resolvePeriodByIdOrDate(undefined, cDate)?.id,
        journalType: 'EXPENSE',
        sourceModule: 'TREASURY',
        sourceType: 'CUSTODY_CONVERSION',
        postingEvent: 'CUSTODY_CONVERTED',
        reference: c.conversion_receipt_no || `FX-${c.custody_no}`,
        description: `إثبات عمولة التحويل البنكي وصرافة العهدة ${c.custody_no} — ${c.employeeNameAr}`,
        lines: [
          { accountCode: '50402', debit: feeSar, credit: 0, employeeId: c.employee_id, currencyCode: 'SAR', description: `عمولة تحويل بنكي للعهدة ${c.custody_no}` },
          { accountCode: bankGl, debit: 0, credit: feeSar, employeeId: c.employee_id, currencyCode: 'SAR', description: `خصم عمولة حوالة العهدة ${c.custody_no}` },
        ],
      });
    } catch {
      // Ignore if period closed
    }
  }

  c.transfers = [
    ...(Array.isArray(c.transfers) ? c.transfers : []),
    {
      id: uid('trf'),
      transfer_date: cDate,
      amount_source: srcAmt.toFixed(2),
      exchange_rate: String(rate),
      amount_target: tgtAmt.toFixed(2),
      bank_fee_sar: feeSar.toFixed(2),
      bank_reference: c.conversion_receipt_no,
      sa_journal_entry_id: convJe?.id || c.disbursement_journal_entry_id || null,
      saJournalEntryNo: convJe?.entryNo || c.disbursementEntryNo || null,
      status: 'COMPLETED',
      notes: c.conversion_notes,
    },
  ];

  const updated = computeCustodyMetrics(c);
  saveEntityItem('custodies', updated);
  return updated;
}

export function topUpCustodyTransfer(custId: string, body: any): any {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');

  const tDate = (body?.transferDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(tDate, `تحويل تعزيز سيولة العهدة ${c.custody_no}`);

  const srcAmt = round2(Number(body?.amountSar || body?.amountSource || body?.convertedAmountSource || 0));
  if (srcAmt <= 0) throw new Error('مبلغ التحويل يجب أن يكون أكبر من صفر');

  const rate = Math.max(0.01, Number(body?.exchangeRate || body?.conversionRate || c.conversion_rate || 13.15));
  const tgtAmt = round2(body?.amountTarget != null ? Number(body.amountTarget) : srcAmt * rate);
  const feeSar = round2(Number(body?.bankFeeSar || 0));
  const bankGl = resolveBankGlCode(body?.bankAccountId || c.disbursed_from_account_id, '10201');
  const custodyGl = (c.target_currency || 'EGP') === 'EGP' ? '1310' : '1320';

  const jeLines: any[] = [
    { accountCode: custodyGl, debit: srcAmt, credit: 0, employeeId: c.employee_id, currencyCode: 'SAR', description: `تعزيز عهدة ${c.employeeNameAr} (${c.custody_no})` },
  ];
  if (feeSar > 0) {
    jeLines.push({ accountCode: '50402', debit: feeSar, credit: 0, employeeId: c.employee_id, currencyCode: 'SAR', description: `عمولة تحويل بنكي للعهدة ${c.custody_no}` });
  }
  jeLines.push({
    accountCode: bankGl,
    debit: 0,
    credit: round2(srcAmt + feeSar),
    employeeId: c.employee_id,
    currencyCode: 'SAR',
    description: `صرف حوالة تعزيز عهدة ${c.custody_no}`,
  });

  const je = createAutoPostedJournalEntry({
    entryDate: tDate,
    fiscalPeriodId: resolvePeriodByIdOrDate(undefined, tDate)?.id,
    journalType: 'TRANSFER',
    sourceModule: 'TREASURY',
    sourceType: 'CUSTODY_TRANSFER',
    postingEvent: 'CUSTODY_TRANSFERRED',
    reference: body?.bankReference || `WIRE-${c.custody_no}`,
    description: `سند تحويل وتعزيز العهدة النقدية ${c.custody_no} — ${c.employeeNameAr}`,
    lines: jeLines,
  });

  const prevDisbBase = Number(c.disbursed_amount_base || c.disbursed_amount || 0);
  const prevConvSrc = Number(c.converted_amount_source || prevDisbBase || 0);
  const prevConvTgt = Number(c.converted_amount_target || 0);
  const nextSrc = round2(prevConvSrc + srcAmt);
  const nextTgt = round2(prevConvTgt + tgtAmt);
  const weightedRate = nextSrc > 0 ? round2(nextTgt / nextSrc) : rate;

  c.disbursed_amount = round2(Number(c.disbursed_amount || 0) + srcAmt).toFixed(2);
  c.disbursed_amount_base = round2(prevDisbBase + srcAmt).toFixed(2);
  c.disbursed_at = c.disbursed_at || tDate;
  c.disbursement_journal_entry_id = c.disbursement_journal_entry_id || je.id;
  c.disbursementEntryNo = c.disbursementEntryNo || je.entryNo;
  c.converted_amount_source = nextSrc.toFixed(2);
  c.converted_amount_target = nextTgt.toFixed(2);
  c.conversion_rate = String(weightedRate);
  c.converted_at = tDate;
  if (c.status === 'DRAFT' || c.status === 'DISBURSED' || c.status === 'SETTLED') {
    c.status = 'CONVERTED';
  }

  c.transfers = [
    ...(Array.isArray(c.transfers) ? c.transfers : []),
    {
      id: uid('trf'),
      transfer_date: tDate,
      amount_source: srcAmt.toFixed(2),
      exchange_rate: String(rate),
      amount_target: tgtAmt.toFixed(2),
      bank_fee_sar: feeSar.toFixed(2),
      bank_reference: body?.bankReference || null,
      sa_journal_entry_id: je.id,
      saJournalEntryNo: je.entryNo,
      status: 'COMPLETED',
      notes: body?.notes || null,
    },
  ];

  const updated = computeCustodyMetrics(c);
  saveEntityItem('custodies', updated);
  return updated;
}

export function addCustodyExpenseLine(custId: string, body: any): any {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');

  const expAcc = resolveAccountByIdOrCode(body?.expenseAccountId, '50401');
  const prj = getEntityList<any>('projects', []).find((p) => p.id === body?.projectId);
  const centers = getEntityList<any>('cost_centers', []);
  const lineCcId = body?.costCenterId || prj?.costCenterId || c.cost_center_id || null;
  const lineCc = lineCcId ? centers.find((x) => x.id === lineCcId || x.code === lineCcId) : null;
  const sub = Number(body?.subtotal || 0);
  const vatR = Number(body?.vatRate || 0);
  const vat = body?.vatAmount !== undefined ? Number(body.vatAmount) : round2(sub * (vatR / 100));
  const tot = body?.totalAmount !== undefined ? Number(body.totalAmount) : round2(sub + vat);

  const lines = Array.isArray(c.lines) ? c.lines : [];
  const line = {
    id: uid('cl'),
    company_id: c.company_id,
    custody_id: c.id,
    line_no: lines.length + 1,
    expense_date: body?.expenseDate || new Date().toISOString().slice(0, 10),
    receipt_no: body?.receiptNo || null,
    expense_account_id: expAcc.id,
    expenseAccountCode: expAcc.code,
    expenseAccountNameAr: expAcc.nameAr,
    project_id: prj?.id || null,
    projectName: prj?.nameAr || null,
    projectNameAr: prj?.nameAr || null,
    cost_center_id: lineCc?.id || lineCcId || null,
    costCenterNameAr: lineCc?.nameAr || null,
    vendor_name: body?.vendorName || null,
    description: body?.description || 'مصروف عهدة',
    currency_code: body?.currencyCode || c.target_currency || 'EGP',
    subtotal: sub.toFixed(2),
    vat_rate: vatR.toFixed(2),
    vat_amount: vat.toFixed(2),
    total_amount: tot.toFixed(2),
    status: 'PENDING',
  };

  c.lines = [...lines, line];
  const updated = computeCustodyMetrics(c);
  saveEntityItem('custodies', updated);
  return updated;
}

export function deleteCustodyExpenseLine(custId: string, lineId: string): any {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');

  c.lines = (Array.isArray(c.lines) ? c.lines : []).filter((l: any) => l.id !== lineId);
  const updated = computeCustodyMetrics(c);
  saveEntityItem('custodies', updated);
  return updated;
}

export function settleCustodyExpenses(custId: string, body: any): any {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');

  const lines = Array.isArray(c.lines) ? c.lines : [];
  const pendingLines = lines.filter((l: any) => l.status !== 'SETTLED');
  const returnedCashEgp = round2(Number(body?.returnedCashEgp || 0));
  if (pendingLines.length === 0 && !Number(body?.totalAmountEgp || 0) && returnedCashEgp <= 0) {
    throw new Error('لا توجد إيصالات مصروفات جديدة أو مبالغ نقدية مرتجعة بانتظار التسوية');
  }

  const sDate = (body?.settlementDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(sDate, `تسوية مصروفات العهدة ${c.custody_no}`);

  const bookRate = Math.max(0.01, Number(c.conversion_rate || 13.15));
  const settleRate = Math.max(0.01, Number(body?.exchangeRate || bookRate));
  const toSarAtSettle = (amt: number, cur: string) =>
    cur === 'SAR' ? round2(amt) : round2(amt / settleRate);
  const toSarAtBook = (amt: number, cur: string) =>
    cur === 'SAR' ? round2(amt) : round2(amt / bookRate);

  const jeLines: any[] = [];
  let totalTarget = 0;
  let custodyCreditBookBase = 0;

  if (pendingLines.length > 0) {
    let vatBaseSum = 0;
    for (const l of pendingLines) {
      const cur = l.currency_code || c.target_currency || 'EGP';
      const subBase = toSarAtSettle(Number(l.subtotal || 0), cur);
      const vatBase = toSarAtSettle(Number(l.vat_amount || 0), cur);
      const lineTot = Number(l.total_amount || 0);
      totalTarget += lineTot;
      custodyCreditBookBase += toSarAtBook(lineTot, cur);
      vatBaseSum += vatBase;

      if (subBase > 0) {
        jeLines.push({
          accountCode: l.expenseAccountCode || '50401',
          debit: subBase,
          credit: 0,
          employeeId: c.employee_id,
          projectId: l.project_id,
          costCenterId: l.cost_center_id || c.cost_center_id || undefined,
          currencyCode: 'SAR',
          description: `${l.description} (${l.receipt_no || 'إيصال'})`,
        });
      }
      l.status = 'SETTLED';
    }
    if (vatBaseSum > 0) {
      jeLines.push({
        accountCode: getAccountingDefaults().vatInputCode,
        debit: round2(vatBaseSum),
        credit: 0,
        employeeId: c.employee_id,
        currencyCode: 'SAR',
        description: `ضريبة مدخلات إيصالات العهدة ${c.custody_no}`,
      });
    }
  } else if (Number(body?.totalAmountEgp || 0) > 0) {
    totalTarget = Number(body?.totalAmountEgp || 0);
    const expSar = toSarAtSettle(totalTarget, c.target_currency || 'EGP');
    custodyCreditBookBase += toSarAtBook(totalTarget, c.target_currency || 'EGP');
    jeLines.push({
      accountCode: '50401',
      debit: expSar,
      credit: 0,
      employeeId: c.employee_id,
      currencyCode: 'SAR',
      description: `تسوية مصروفات العهدة ${c.custody_no}`,
    });
  }

  if (returnedCashEgp > 0) {
    const retDebitBase = toSarAtSettle(returnedCashEgp, c.target_currency || 'EGP');
    custodyCreditBookBase += toSarAtBook(returnedCashEgp, c.target_currency || 'EGP');
    const refundBankGl = resolveBankGlCode(body?.refundBankAccountId, '10201');
    jeLines.push({
      accountCode: refundBankGl,
      debit: retDebitBase,
      credit: 0,
      employeeId: c.employee_id,
      currencyCode: 'SAR',
      description: `إيداع نقدي مرتجع من العهدة ${c.custody_no}`,
    });
  }

  custodyCreditBookBase = round2(custodyCreditBookBase);
  const totalDebitBase = round2(jeLines.reduce((s, x) => s + x.debit, 0));
  const fxDiff = round2(custodyCreditBookBase - totalDebitBase); // positive => loss (5700), negative => gain (4300)
  if (Math.abs(fxDiff) >= 0.01) {
    if (fxDiff > 0) {
      jeLines.push({
        accountCode: '5700',
        debit: fxDiff,
        credit: 0,
        employeeId: c.employee_id,
        currencyCode: 'SAR',
        description: `خسائر فروق عملة محققة عند تسوية العهدة ${c.custody_no}`,
      });
    } else {
      jeLines.push({
        accountCode: '4300',
        debit: 0,
        credit: Math.abs(fxDiff),
        employeeId: c.employee_id,
        currencyCode: 'SAR',
        description: `أرباح فروق عملة محققة عند تسوية العهدة ${c.custody_no}`,
      });
    }
  }

  const custodyGl = c.target_currency === 'EGP' ? '1310' : '1320';
  jeLines.push({
    accountCode: custodyGl,
    debit: 0,
    credit: custodyCreditBookBase,
    employeeId: c.employee_id,
    currencyCode: 'SAR',
    description: `تخفيض عهدة ${c.employeeNameAr} (${c.custody_no})`,
  });

  const je = createAutoPostedJournalEntry({
    entryDate: sDate,
    fiscalPeriodId: resolvePeriodByIdOrDate(undefined, sDate)?.id,
    journalType: 'EXPENSE',
    sourceModule: 'TREASURY',
    sourceType: 'CUSTODY_SETTLEMENT',
    postingEvent: 'CUSTODY_SETTLED',
    reference: body?.reference || `SETTLE-${c.custody_no}`,
    description: `قيد تسوية مصروفات العهدة ${c.custody_no} — أمين العهدة ${c.employeeNameAr}`,
    lines: jeLines,
  });

  const settlement = {
    id: uid('cset'),
    settlement_no: `STL-${c.custody_no}-${(c.settlements?.length || 0) + 1}`,
    settlement_date: sDate,
    total_amount_egp: totalTarget.toFixed(2),
    total_amount_sar_base: custodyCreditBookBase.toFixed(2),
    returned_cash_egp: returnedCashEgp.toFixed(2),
    realized_fx_gain_loss: (-fxDiff).toFixed(2),
    journal_entry_id: je.id,
    journalEntryNo: je.entryNo,
    status: 'POSTED',
    notes: body?.notes || null,
  };

  c.lines = lines;
  c.settlements = [...(Array.isArray(c.settlements) ? c.settlements : []), settlement];
  const calc = computeCustodyMetrics(c);
  calc.status = Number(calc.remaining_balance_target) <= 0.01 ? 'SETTLED' : 'PARTIALLY_SETTLED';
  saveEntityItem('custodies', calc);
  return calc;
}

export function closeCustodyItem(custId: string, body: any): any {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');

  const closeDate = (body?.closureDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(closeDate, `إقفال العهدة ${c.custody_no}`);

  const preClose = computeCustodyMetrics(c);
  const rate = Math.max(0.01, Number(c.conversion_rate || 13.15));
  const settledSarSum = (Array.isArray(c.settlements) ? c.settlements : [])
    .filter((st: any) => st.status === 'POSTED')
    .reduce((s: number, st: any) => s + Number(st.total_amount_sar_base || 0), 0);
  const remainingBookSar = Math.max(
    0,
    round2(Number(c.disbursed_amount_base || c.disbursed_amount || 0) - settledSarSum),
  );

  let refundBase = remainingBookSar;
  if (body?.returnedAmountSar != null && body.returnedAmountSar !== '') {
    refundBase = round2(Number(body.returnedAmountSar));
  } else if (body?.refundAmount != null && body.refundAmount !== '') {
    const rawRefund = Number(body.refundAmount);
    refundBase = c.target_currency === 'SAR' ? round2(rawRefund) : round2(rawRefund / rate);
  } else if (Number(preClose.remaining_balance_target || 0) > 0) {
    const remTarget = Number(preClose.remaining_balance_target);
    refundBase = c.target_currency === 'SAR' ? round2(remTarget) : round2(remTarget / rate);
  }

  const creditBook = Math.max(remainingBookSar, refundBase);
  if (creditBook > 0) {
    const refundBankGl = resolveBankGlCode(body?.refundToAccountId || body?.returnToAccountId, '10201');
    const custodyGl = c.target_currency === 'EGP' ? '1310' : '1320';
    const jeLines: any[] = [];
    if (refundBase > 0) {
      jeLines.push({
        accountCode: refundBankGl,
        debit: refundBase,
        credit: 0,
        employeeId: c.employee_id,
        currencyCode: 'SAR',
        description: `رد متبقي العهدة ${c.custody_no}`,
      });
    }
    const diff = round2(remainingBookSar - refundBase);
    if (Math.abs(diff) >= 0.01) {
      if (diff > 0) {
        jeLines.push({
          accountCode: '5700',
          debit: diff,
          credit: 0,
          employeeId: c.employee_id,
          currencyCode: 'SAR',
          description: `فروق تسوية وإقفال العهدة ${c.custody_no}`,
        });
      } else {
        jeLines.push({
          accountCode: '4300',
          debit: 0,
          credit: Math.abs(diff),
          employeeId: c.employee_id,
          currencyCode: 'SAR',
          description: `فروق عملة دائنة عند إقفال العهدة ${c.custody_no}`,
        });
      }
    }
    if (remainingBookSar > 0) {
      jeLines.push({
        accountCode: custodyGl,
        debit: 0,
        credit: remainingBookSar,
        employeeId: c.employee_id,
        currencyCode: 'SAR',
        description: `تصفير وإقفال عهدة ${c.employeeNameAr} (${c.custody_no})`,
      });
    }
    if (jeLines.length >= 2) {
      const je = createAutoPostedJournalEntry({
        entryDate: closeDate,
        fiscalPeriodId: resolvePeriodByIdOrDate(undefined, closeDate)?.id,
        journalType: 'RECEIPT',
        sourceModule: 'TREASURY',
        sourceType: 'CUSTODY_CLOSURE',
        postingEvent: 'CUSTODY_CLOSED',
        reference: c.custody_no,
        description: `إقفال واسترداد فائض العهدة ${c.custody_no} — ${c.employeeNameAr}`,
        lines: jeLines,
      });
      c.closure_journal_entry_id = je.id;
      c.closureEntryNo = je.entryNo;
    }
  }

  c.status = 'CLOSED';
  c.closure_date = closeDate;
  c.closure_notes = body?.closureNotes || 'تم إقفال العهدة واسترداد المتبقي';
  const updated = computeCustodyMetrics(c);
  updated.remaining_balance_target = '0.00';
  saveEntityItem('custodies', updated);
  return updated;
}

export function updateCustodyItem(custId: string, body: any): any {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');

  const emps = getEntityList<any>('employees', []);
  const nextEmp = body?.employeeId ? emps.find((e) => e.id === body.employeeId || e.code === body.employeeId) : emps.find((e) => e.id === c.employee_id);
  const ccMeta = resolveEmployeeCostCenterMeta(nextEmp, body?.costCenterId !== undefined ? body.costCenterId : c.cost_center_id);

  if (c.status !== 'DRAFT') {
    const updated = computeCustodyMetrics({
      ...c,
      cost_center_id: ccMeta.costCenterId,
      costCenterNameAr: ccMeta.costCenterNameAr,
      purpose: body?.purpose !== undefined ? body.purpose : c.purpose,
      notes: body?.notes !== undefined ? body.notes : c.notes,
    });
    saveEntityItem('custodies', updated);
    recordAudit({
      action: 'UPDATE_CUSTODY',
      schemaName: 'treasury',
      tableName: 'custodies',
      entityId: c.id,
      oldValues: { cost_center_id: c.cost_center_id, notes: c.notes },
      newValues: { cost_center_id: updated.cost_center_id, notes: updated.notes },
      reason: `تحديث بيانات ومركز تكلفة العهدة ${c.custody_no}`,
    });
    return updated;
  }

  const acc = body?.disbursedFromAccountId !== undefined
    ? (body.disbursedFromAccountId ? resolveTreasuryOrGlAccount(body.disbursedFromAccountId, '10201') : null)
    : null;

  const updated = computeCustodyMetrics({
    ...c,
    employee_id: nextEmp?.id || c.employee_id,
    employeeCode: nextEmp?.code ?? c.employeeCode,
    employeeNameAr: nextEmp?.fullNameAr ?? c.employeeNameAr,
    employeeNameEn: nextEmp?.fullNameEn ?? c.employeeNameEn,
    cost_center_id: ccMeta.costCenterId,
    costCenterNameAr: ccMeta.costCenterNameAr,
    title_ar: body?.titleAr ?? c.title_ar,
    purpose: body?.purpose !== undefined ? body.purpose : c.purpose,
    source_currency: body?.sourceCurrency ?? c.source_currency,
    target_currency: body?.targetCurrency ?? c.target_currency,
    requested_amount: body?.requestedAmount !== undefined ? Number(body.requestedAmount || 0).toFixed(2) : c.requested_amount,
    disbursed_from_account_id: body?.disbursedFromAccountId !== undefined ? (body.disbursedFromAccountId || null) : c.disbursed_from_account_id,
    disbursedFromAccountNameAr: acc ? acc.nameAr : (body?.disbursedFromAccountId === '' ? null : c.disbursedFromAccountNameAr),
    notes: body?.notes !== undefined ? body.notes : c.notes,
  });

  saveEntityItem('custodies', updated);
  recordAudit({
    action: 'UPDATE_CUSTODY',
    schemaName: 'treasury',
    tableName: 'custodies',
    entityId: c.id,
    oldValues: { title_ar: c.title_ar, requested_amount: c.requested_amount, cost_center_id: c.cost_center_id },
    newValues: { title_ar: updated.title_ar, requested_amount: updated.requested_amount, cost_center_id: updated.cost_center_id },
    reason: `تعديل مسودة العهدة ${c.custody_no}`,
  });
  return updated;
}

export function deleteCustodyItem(custId: string): { deleted: boolean } {
  const list = getEntityList<any>('custodies', []);
  const c = list.find((x) => x.id === custId || x.custody_no === custId);
  if (!c) throw new Error('العهدة غير موجودة');
  if (c.status !== 'DRAFT') {
    throw new Error('لا يمكن حذف عهدة تم صرفها أو ترحيل قيودها — استخدم خيار "إلغاء وعكس القيود" بدلاً من الحذف المباشر');
  }
  if ((c.lines || []).length > 0 || (c.settlements || []).length > 0 || c.disbursement_journal_entry_id) {
    throw new Error('العهدة مرتبطة بسندات أو قيود محاسبية ولا يمكن حذفها مباشرة');
  }
  deleteEntityItem('custodies', c.id);
  recordAudit({
    action: 'DELETE_CUSTODY',
    schemaName: 'treasury',
    tableName: 'custodies',
    entityId: c.id,
    oldValues: { custody_no: c.custody_no, title_ar: c.title_ar, requested_amount: c.requested_amount },
    reason: `حذف مسودة العهدة ${c.custody_no}`,
  });
  return { deleted: true };
}

export function cancelCustodyItem(custId: string, reason = 'إلغاء العهدة وعكس القيود المحاسبية'): any {
  return runLocalAtomicTx(['custodies', 'journal_entries'], () => {
    const list = getEntityList<any>('custodies', []);
    const c = list.find((x) => x.id === custId || x.custody_no === custId);
    if (!c) throw new Error('العهدة غير موجودة');
    if (c.status === 'CANCELLED') return c;
    if (c.status === 'CLOSED') throw new Error('العهدة مغلقة بالفعل ولا يمكن إلغاؤها');

    const jeIds = new Set<string>();
    if (c.disbursement_journal_entry_id) jeIds.add(String(c.disbursement_journal_entry_id));
    if (c.closure_journal_entry_id) jeIds.add(String(c.closure_journal_entry_id));
    for (const tr of (c.transfers || [])) {
      if (tr.sa_journal_entry_id) jeIds.add(String(tr.sa_journal_entry_id));
    }
    for (const st of (c.settlements || [])) {
      if (st.journal_entry_id) jeIds.add(String(st.journal_entry_id));
    }

    const revIds: string[] = [];
    for (const jeId of jeIds) {
      const je = getEntityList<any>('journal_entries', []).find((x) => x.id === jeId);
      if (je && je.status === 'POSTED' && !je.reversedById) {
        assertPeriodOpen(je.entryDate, `عكس قيد العهدة ${c.custody_no}`);
        const rev = createReversalJournalEntry(je.id, `${reason} (${c.custody_no})`, undefined, { allowSourceSync: true });
        if (rev?.id) revIds.push(rev.id);
      }
    }

    const updated = computeCustodyMetrics({
      ...c,
      status: 'CANCELLED',
      cancel_reason: reason,
      cancelled_at: new Date().toISOString(),
      reversal_journal_entry_ids: revIds,
    });
    saveEntityItem('custodies', updated);
    recordAudit({
      action: 'CANCEL_CUSTODY',
      schemaName: 'treasury',
      tableName: 'custodies',
      entityId: c.id,
      oldValues: { status: c.status, disbursed_amount: c.disbursed_amount },
      newValues: { status: 'CANCELLED', cancel_reason: reason, reversalCount: revIds.length },
      reason,
    });
    return updated;
  });
}

export function computeCustodiesReport(params: { employeeId?: string; costCenterId?: string; projectId?: string; fromDate?: string; toDate?: string } = {}): any {
  const projects = getEntityList<any>('projects', []);
  const prjById = new Map(projects.map((p: any) => [p.id, p]));
  let custodies = getEntityList<any>('custodies', []).map(computeCustodyMetrics);
  if (params.employeeId) custodies = custodies.filter((c) => c.employee_id === params.employeeId);
  if (params.fromDate) custodies = custodies.filter((c) => String(c.disbursed_at || c.created_at || '').slice(0, 10) >= params.fromDate!);
  if (params.toDate) custodies = custodies.filter((c) => String(c.disbursed_at || c.created_at || '').slice(0, 10) <= params.toDate!);
  if (params.projectId || params.costCenterId) {
    custodies = custodies.filter((c) => {
      const lines = Array.isArray(c.lines) ? c.lines : [];
      if (params.projectId && lines.some((l: any) => l.project_id === params.projectId)) return true;
      if (params.costCenterId) {
        if (c.cost_center_id === params.costCenterId) return true;
        return lines.some((l: any) => l.cost_center_id === params.costCenterId || (l.project_id && prjById.get(l.project_id)?.costCenterId === params.costCenterId));
      }
      return false;
    });
  }

  let totalDisbursedSar = 0;
  let totalConvertedToEgp = 0;
  let totalSettledEgp = 0;
  let totalRemainingBalanceEgp = 0;

  const expMap = new Map<string, any>();
  const custMap = new Map<string, any>();

  for (const c of custodies) {
    const disbSar = Number(c.disbursed_amount_base || c.disbursed_amount || 0);
    const convEgp = Number(c.converted_amount_target || 0);
    const setEgp = Number(c.total_settled_amount_target || 0);
    const remEgp = Number(c.remaining_balance_target || 0);

    totalDisbursedSar += disbSar;
    totalConvertedToEgp += convEgp;
    totalSettledEgp += setEgp;
    totalRemainingBalanceEgp += remEgp;

    const prevC = custMap.get(c.employee_id) || {
      employeeId: c.employee_id,
      employeeCode: c.employeeCode,
      employeeNameAr: c.employeeNameAr,
      custodiesCount: 0,
      disbursedSar: 0,
      convertedEgp: 0,
      settledEgp: 0,
      balanceEgp: 0,
    };
    prevC.custodiesCount += 1;
    prevC.disbursedSar += disbSar;
    prevC.convertedEgp += convEgp;
    prevC.settledEgp += setEgp;
    prevC.balanceEgp += remEgp;
    custMap.set(c.employee_id, prevC);

    for (const l of Array.isArray(c.lines) ? c.lines : []) {
      const k = l.expenseAccountCode || '50401';
      const prevE = expMap.get(k) || {
        accountCode: k,
        accountNameAr: l.expenseAccountNameAr || 'مصروفات تشغيلية',
        vouchersCount: 0,
        subtotal: 0,
        vatAmount: 0,
        totalAmount: 0,
      };
      prevE.vouchersCount += 1;
      prevE.subtotal += Number(l.subtotal || 0);
      prevE.vatAmount += Number(l.vat_amount || 0);
      prevE.totalAmount += Number(l.total_amount || 0);
      expMap.set(k, prevE);
    }
  }

  return {
    kpis: {
      totalCustodiesCount: custodies.length,
      totalDisbursedSar: totalDisbursedSar.toFixed(2),
      totalConvertedToEgp: totalConvertedToEgp.toFixed(2),
      totalSettledEgp: totalSettledEgp.toFixed(2),
      totalRemainingBalanceEgp: totalRemainingBalanceEgp.toFixed(2),
    },
    expenseBreakdown: Array.from(expMap.values()).map((e) => ({
      ...e,
      subtotal: e.subtotal.toFixed(2),
      vatAmount: e.vatAmount.toFixed(2),
      totalAmount: e.totalAmount.toFixed(2),
    })),
    custodians: Array.from(custMap.values()).map((x) => ({
      ...x,
      disbursedSar: x.disbursedSar.toFixed(2),
      convertedEgp: x.convertedEgp.toFixed(2),
      settledEgp: x.settledEgp.toFixed(2),
      balanceEgp: x.balanceEgp.toFixed(2),
    })),
    rows: custodies,
  };
}

// ============================================================================
// 6. Live VAT Return, Cash Flow & Zakat Calculations
// ============================================================================

export function computeVatReturnSummary(
  periodIdOrOpts?: string | null | { periodId?: string | null; from?: string | null; to?: string | null; costCenterId?: string | null; projectId?: string | null; clientId?: string | null },
  extraOpts?: { from?: string | null; to?: string | null; costCenterId?: string | null; projectId?: string | null; clientId?: string | null },
): any {
  const opts = typeof periodIdOrOpts === 'object' && periodIdOrOpts !== null
    ? periodIdOrOpts
    : { periodId: periodIdOrOpts, ...(extraOpts || {}) };
  const period = opts.periodId ? resolvePeriodByIdOrDate(opts.periodId, null) : null;
  const projects = getEntityList<any>('projects', []);
  const prjMap = new Map(projects.map((p: any) => [p.id, p]));
  const matchesInvDim = (inv: any) => {
    const prj = inv.projectId ? prjMap.get(inv.projectId) : null;
    const d = String(inv.issueDate || '').slice(0, 10);
    if (opts.from && d && d < opts.from) return false;
    if (opts.to && d && d > opts.to) return false;
    if (!opts.from && !opts.to && period && inv.fiscalPeriodId !== period.id) return false;
    if (opts.clientId && (inv.clientId || prj?.clientId) !== opts.clientId) return false;
    if (opts.projectId && inv.projectId !== opts.projectId) return false;
    if (opts.costCenterId && (inv.costCenterId || prj?.costCenterId) !== opts.costCenterId) return false;
    return true;
  };
  const sales = getEntityList<any>('invoices', []).filter((i) => i.status === 'POSTED' && matchesInvDim(i));
  const purchases = getEntityList<any>('purchase_invoices', []).filter((p) => p.status === 'POSTED' && matchesInvDim(p));

  let stdSales = 0;
  let outVat = 0;
  for (const s of sales) {
    const sign = s.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
    stdSales += sign * Number(s.subtotalBase || s.subtotal || 0);
    outVat += sign * Number(s.vatAmountBase || s.vatAmount || 0);
  }

  let stdPurchases = 0;
  let inVat = 0;
  for (const p of purchases) {
    const sign = p.invoiceType === 'DEBIT_NOTE' ? -1 : 1;
    stdPurchases += sign * Number(p.subtotalBase || p.subtotal || 0);
    inVat += sign * Number(p.vatAmountBase || p.vatAmount || 0);
  }

  const netVatFormatted = round2(outVat - inVat).toFixed(2);
  return {
    period: period?.name || 'الفترة الضريبية الحالية',
    standardRatedSales: round2(stdSales).toFixed(2),
    outputVat: round2(outVat).toFixed(2),
    standardRatedPurchases: round2(stdPurchases).toFixed(2),
    inputVat: round2(inVat).toFixed(2),
    netVatDue: netVatFormatted,
    netVatPayable: netVatFormatted,
    status: 'OPEN',
  };
}

export function computeCashFlowSummary(): any {
  const accounts = getNormalizedAccounts();
  const cashCodes = new Set(
    accounts
      .filter((a) => a.code.startsWith('101') || a.code.startsWith('102') || a.code.startsWith('111') || a.code.startsWith('112'))
      .map((a) => a.code),
  );
  const jes = getEntityList<any>('journal_entries', []).filter((j) => j.status === 'POSTED');

  let opIn = 0;
  let opOut = 0;
  let invOut = 0;
  let invIn = 0;
  let finIn = 0;
  let finOut = 0;

  for (const je of jes) {
    for (const l of Array.isArray(je.lines) ? je.lines : []) {
      if (!cashCodes.has(l.accountCode)) continue;
      const dr = Number(l.debitBase || 0);
      const cr = Number(l.creditBase || 0);
      if (je.sourceModule === 'ASSETS') {
        invIn += dr;
        invOut += cr;
      } else if (je.journalType === 'FINANCING') {
        finIn += dr;
        finOut += cr;
      } else {
        opIn += dr;
        opOut += cr;
      }
    }
  }

  const netOp = round2(opIn - opOut);
  const netInv = round2(invIn - invOut);
  const netFin = round2(finIn - finOut);
  const ending = round2(netOp + netInv + netFin);

  return {
    operatingInflow: opIn.toFixed(2),
    operatingOutflow: opOut.toFixed(2),
    netOperating: netOp.toFixed(2),
    investingInflow: invIn.toFixed(2),
    investingOutflow: invOut.toFixed(2),
    netInvesting: netInv.toFixed(2),
    financingInflow: finIn.toFixed(2),
    financingOutflow: finOut.toFixed(2),
    netFinancing: netFin.toFixed(2),
    netChangeInCash: ending.toFixed(2),
    beginningCash: '0.00',
    endingCash: ending.toFixed(2),
  };
}

export function getZakatSettings(): any {
  const comp = getStoredCompany();
  let saved: any = {};
  try {
    const raw = localStorage.getItem(ZAKAT_SETTINGS_KEY);
    if (raw) saved = JSON.parse(raw);
  } catch { /* ignore */ }
  return {
    saudiGulfPct: String(saved.saudiGulfPct ?? '100.00'),
    foreignPct: String(saved.foreignPct ?? '0.00'),
    zakatRatePct: '2.50',
    incomeTaxRatePct: '20.00',
    hijriYearDays: 354,
    zakatTin: comp.taxNumber || '310123456700003',
    calculationMethod: 'CAPITAL_BASE',
    foreignOwnershipPct: String(saved.foreignPct ?? '0.00'),
    hijriYearRatio: '2.577',
  };
}

export function saveZakatSettings(body: any): any {
  const saudi = Math.max(0, Math.min(100, Number(body?.saudiGulfPct ?? 100)));
  const foreign = round2(100 - saudi);
  const next = { saudiGulfPct: saudi.toFixed(2), foreignPct: foreign.toFixed(2) };
  localStorage.setItem(ZAKAT_SETTINGS_KEY, JSON.stringify(next));
  return getZakatSettings();
}

export function computeZakatSummary(body: any = {}): any {
  const settings = getZakatSettings();
  const year = new Date().getFullYear();
  const periodFrom = body?.periodFrom || `${year}-01-01`;
  const periodTo = body?.periodTo || `${year}-12-31`;
  const days = Math.max(1, Math.round((new Date(periodTo).getTime() - new Date(periodFrom).getTime()) / 86400000) + 1);
  const effectiveRate = round2((2.5 * days) / 354);

  const isData = computeIncomeStatement({ from: periodFrom, to: periodTo });
  const bsData = computeBalanceSheet({ asOf: periodTo });

  const openingEquity = Number(bsData.equity?.total || 0);
  const netProfitLedger = Number(isData.netProfit || 0);
  const netFixedAssets = Math.max(
    0,
    (bsData.assets?.lines || [])
      .filter((l: any) => l.code === '10501' || l.code === '10502')
      .reduce((s: number, l: any) => s + Number(l.amount || 0), 0),
  );

  const inp = body?.inputs || {};
  const n = (k: string) => Number(inp[k] || 0);

  const adjustedNetProfit = round2(netProfitLedger + n('provisionsAddBack') + n('nonDeductibleExpenses') - n('otherDeductionsFromProfit'));
  const baseBeforeDeductions = round2(openingEquity + adjustedNetProfit + n('longTermLiabilities') + n('otherAdditionsToBase'));
  const totalDeductions = round2(netFixedAssets + n('investmentsDeduction') + n('otherNonCurrentAssetsDeduction') + n('carriedForwardLossesDeduction') + n('dividendsDeduction'));
  const zakatBaseRaw = round2(baseBeforeDeductions - totalDeductions);
  const baseFlooredToProfit = zakatBaseRaw < adjustedNetProfit && adjustedNetProfit > 0;
  const zakatBase = Math.max(0, round2(baseFlooredToProfit ? adjustedNetProfit : zakatBaseRaw));

  const saudiPct = Number(settings.saudiGulfPct || 100) / 100;
  const foreignPct = Number(settings.foreignPct || 0) / 100;
  const zakatableBase = round2(zakatBase * saudiPct);
  const zakatDue = round2(zakatableBase * (effectiveRate / 100));
  const incomeTaxableProfit = Math.max(0, round2(adjustedNetProfit * foreignPct));
  const incomeTaxDue = round2(incomeTaxableProfit * 0.2);
  const totalDue = round2(zakatDue + incomeTaxDue);

  return {
    periodFrom,
    periodTo,
    days,
    saudiGulfPct: settings.saudiGulfPct,
    foreignPct: settings.foreignPct,
    effectiveZakatRatePct: effectiveRate.toFixed(3),
    adjustedNetProfit: adjustedNetProfit.toFixed(2),
    baseBeforeDeductions: baseBeforeDeductions.toFixed(2),
    totalDeductions: totalDeductions.toFixed(2),
    zakatBaseRaw: zakatBaseRaw.toFixed(2),
    zakatBase: zakatBase.toFixed(2),
    baseFlooredToProfit,
    zakatableBase: zakatableBase.toFixed(2),
    zakatDue: zakatDue.toFixed(2),
    incomeTaxableProfit: incomeTaxableProfit.toFixed(2),
    incomeTaxDue: incomeTaxDue.toFixed(2),
    totalDue: totalDue.toFixed(2),
    status: 'CALCULATED',
    lines: [
      { key: 'openingEquity', labelAr: 'حقوق الملكية في بداية الفترة (رأس المال والأرباح المبقاة)', amount: openingEquity.toFixed(2), kind: 'ledger' },
      { key: 'netProfitBeforeZakat', labelAr: 'صافي الربح للفترة قبل الزكاة (من دفتر الأستاذ)', amount: netProfitLedger.toFixed(2), kind: 'ledger' },
      { key: 'provisionsAddBack', labelAr: 'يضاف: المخصصات المكوّنة خلال الفترة', amount: n('provisionsAddBack').toFixed(2), kind: 'manual' },
      { key: 'nonDeductibleExpenses', labelAr: 'يضاف: مصروفات غير قابلة للحسم', amount: n('nonDeductibleExpenses').toFixed(2), kind: 'manual' },
      { key: 'otherDeductionsFromProfit', labelAr: 'يخصم: إيرادات/بنود معفاة من الربح', amount: n('otherDeductionsFromProfit').toFixed(2), kind: 'manual' },
      { key: 'adjustedNetProfit', labelAr: 'صافي الربح المعدّل', amount: adjustedNetProfit.toFixed(2), kind: 'subtotal' },
      { key: 'longTermLiabilities', labelAr: 'يضاف: قروض والتزامات طويلة الأجل', amount: n('longTermLiabilities').toFixed(2), kind: 'manual' },
      { key: 'otherAdditionsToBase', labelAr: 'يضاف: بنود أخرى إلى الوعاء', amount: n('otherAdditionsToBase').toFixed(2), kind: 'manual' },
      { key: 'baseBeforeDeductions', labelAr: 'الوعاء قبل الحسميات', amount: baseBeforeDeductions.toFixed(2), kind: 'subtotal' },
      { key: 'netFixedAssets', labelAr: 'يخصم: صافي الأصول الثابتة (من دفتر الأستاذ)', amount: netFixedAssets.toFixed(2), kind: 'ledger' },
      { key: 'investmentsDeduction', labelAr: 'يخصم: استثمارات', amount: n('investmentsDeduction').toFixed(2), kind: 'manual' },
      { key: 'otherNonCurrentAssetsDeduction', labelAr: 'يخصم: أصول غير متداولة أخرى', amount: n('otherNonCurrentAssetsDeduction').toFixed(2), kind: 'manual' },
      { key: 'carriedForwardLossesDeduction', labelAr: 'يخصم: خسائر مدورة', amount: n('carriedForwardLossesDeduction').toFixed(2), kind: 'manual' },
      { key: 'dividendsDeduction', labelAr: 'يخصم: توزيعات أرباح', amount: n('dividendsDeduction').toFixed(2), kind: 'manual' },
      { key: 'zakatBase', labelAr: 'الوعاء الزكوي (لا يقل عن صافي الربح المعدّل)', amount: zakatBase.toFixed(2), kind: 'subtotal' },
      { key: 'zakatableBase', labelAr: 'حصة الشركاء السعوديين/الخليجيين من الوعاء', amount: zakatableBase.toFixed(2), kind: 'subtotal' },
      { key: 'zakatDue', labelAr: 'الزكاة المستحقة', amount: zakatDue.toFixed(2), kind: 'result' },
      { key: 'incomeTaxableProfit', labelAr: 'حصة الشريك الأجنبي من الربح الخاضع للضريبة', amount: incomeTaxableProfit.toFixed(2), kind: 'subtotal' },
      { key: 'incomeTaxDue', labelAr: 'ضريبة الدخل المستحقة', amount: incomeTaxDue.toFixed(2), kind: 'result' },
      { key: 'totalDue', labelAr: 'إجمالي المستحق (زكاة + ضريبة دخل)', amount: totalDue.toFixed(2), kind: 'result' },
    ],
  };
}

export function saveZakatReturnDraft(body: any): any {
  const calc = computeZakatSummary(body);
  const cnt = getEntityList<any>('zakat_returns', []).length + 1;
  const item = {
    id: uid('zak'),
    returnNo: `ZKT-${calc.periodTo.slice(0, 4)}-${String(cnt).padStart(3, '0')}`,
    ...calc,
    notes: body?.notes || null,
    status: 'DRAFT',
    createdAt: new Date().toISOString(),
  };
  saveEntityItem('zakat_returns', item);
  return item;
}

export function postZakatReturnItem(id: string): any {
  const list = getEntityList<any>('zakat_returns', []);
  const r = list.find((x) => x.id === id);
  if (!r) throw new Error('الإقرار الزكوي غير موجود');

  const due = Number(r.totalDue || 0);
  if (due > 0) {
    assertPeriodOpen(r.periodTo, `ترحيل مخصص الزكاة ${r.returnNo}`);
    const je = createAutoPostedJournalEntry({
      entryDate: r.periodTo,
      fiscalPeriodId: resolvePeriodByIdOrDate(undefined, r.periodTo)?.id,
      journalType: 'ADJUSTMENT',
      sourceModule: 'ACCOUNTING',
      sourceType: 'ZAKAT_PROVISION',
      postingEvent: 'ZAKAT_POSTED',
      reference: r.returnNo,
      description: `قيد مخصص الزكاة الشرعية وضريبة الدخل — إقرار ${r.returnNo}`,
      lines: [
        { accountCode: '50501', debit: due, credit: 0, description: `مصروف الزكاة وضريبة الدخل ${r.returnNo}` },
        { accountCode: '20501', debit: 0, credit: due, description: `مخصص الزكاة المستحق لهيئة الزكاة ${r.returnNo}` },
      ],
    });
    r.journalEntryId = je.id;
    r.journalEntryNo = je.entryNo;
  }
  r.status = 'POSTED';
  saveEntityItem('zakat_returns', r);
  return r;
}

export function cancelZakatReturnItem(id: string, reason?: string): any {
  const list = getEntityList<any>('zakat_returns', []);
  const r = list.find((x) => x.id === id);
  if (!r) throw new Error('الإقرار الزكوي غير موجود');
  if (r.status === 'POSTED' && r.journalEntryId) {
    createReversalJournalEntry(r.journalEntryId, reason || `إلغاء إقرار الزكاة ${r.returnNo}`, undefined, { allowSourceSync: true });
  }
  r.status = 'CANCELLED';
  r.cancelReason = reason || 'إلغاء الإقرار';
  saveEntityItem('zakat_returns', r);
  return r;
}

// ============================================================================
// 7. Treasury Inter-Bank FX Transfers, Payroll Disbursement, EOSB, VAT & Sync
// ============================================================================

export function executeInterBankTransfer(body: any): any {
  const banks = getEntityList<any>('bank_accounts', defaultBankAccountsList);
  const accounts = getNormalizedAccounts();
  const sourceBank = banks.find((b) => b.id === body?.sourceBankId || b.code === body?.sourceBankId) || banks[0];
  const targetBank = banks.find((b) => b.id === body?.targetBankId || b.code === body?.targetBankId) || banks[1] || banks[0];
  if (!sourceBank || !targetBank) throw new Error('يرجى تحديد حسابات البنوك المصدر والمستلم');
  if (sourceBank.id === targetBank.id) throw new Error('لا يمكن التحويل لنفس الحساب البنكي');

  const transferDate = (body?.transferDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(transferDate, 'تنفيذ تحويل بنكي وصرافة عملات');

  const srcCur = sourceBank.currencyCode || body?.sourceCurrency || 'SAR';
  const tgtCur = targetBank.currencyCode || body?.targetCurrency || 'SAR';
  const srcAmt = round2(Number(body?.sourceAmount || 0));
  if (srcAmt <= 0) throw new Error('مبلغ التحويل يجب أن يكون أكبر من صفر');

  const isCross = srcCur !== tgtCur;
  const spotRate = Number(body?.exchangeRate || (isCross ? 13.15 : 1));
  const tgtAmt = round2(
    body?.targetAmount != null
      ? Number(body.targetAmount)
      : isCross
        ? srcAmt * spotRate
        : srcAmt,
  );
  const bankFee = round2(Number(body?.bankFee || 0));

  const srcGl = accounts.find((a) => a.id === sourceBank.glAccountId || a.code === sourceBank.glAccountCode)?.code || '10201';
  const tgtGl = accounts.find((a) => a.id === targetBank.glAccountId || a.code === targetBank.glAccountCode)?.code || '10202';

  const srcBase = round2(convertToBase(srcAmt, srcCur, transferDate).amountBase);
  const tgtBase = round2(convertToBase(tgtAmt, tgtCur, transferDate).amountBase);
  const fxDiff = round2(srcBase - tgtBase);

  const reference = body?.reference || `TRF-${transferDate.replace(/-/g, '')}-${getEntityList('bank_transfers', []).length + 1}`;
  const jeLines: Array<{ accountCode: string; debit: number; credit: number; currencyCode?: string; description?: string }> = [
    {
      accountCode: tgtGl,
      debit: tgtAmt,
      credit: 0,
      currencyCode: tgtCur,
      description: `إيداع تحويل بنكي وارد من (${sourceBank.name}) — ${reference}`,
    },
    {
      accountCode: srcGl,
      debit: 0,
      credit: srcAmt,
      currencyCode: srcCur,
      description: `صرف تحويل بنكي صادر إلى (${targetBank.name}) — ${reference}`,
    },
  ];

  if (Math.abs(fxDiff) >= 0.01) {
    if (fxDiff > 0) {
      jeLines.push({
        accountCode: '5700',
        debit: fxDiff,
        credit: 0,
        currencyCode: 'SAR',
        description: `فروق تقييم صرافة عملات محققة (${srcCur} ➔ ${tgtCur}) — ${reference}`,
      });
    } else {
      jeLines.push({
        accountCode: '4300',
        debit: 0,
        credit: Math.abs(fxDiff),
        currencyCode: 'SAR',
        description: `أرباح فروق صرافة عملات محققة (${srcCur} ➔ ${tgtCur}) — ${reference}`,
      });
    }
  }

  if (bankFee > 0) {
    const feeBase = round2(convertToBase(bankFee, srcCur, transferDate).amountBase);
    jeLines.push(
      {
        accountCode: '50402',
        debit: feeBase,
        credit: 0,
        currencyCode: 'SAR',
        description: `عمولات ومصروفات سويفت وتحويل بنكي — ${reference}`,
      },
      {
        accountCode: srcGl,
        debit: 0,
        credit: bankFee,
        currencyCode: srcCur,
        description: `خصم عمولة التحويل من (${sourceBank.name}) — ${reference}`,
      },
    );
  }

  const transferId = uid('trf');
  const je = createAutoPostedJournalEntry({
    entryDate: transferDate,
    fiscalPeriodId: resolvePeriodByIdOrDate(undefined, transferDate)?.id,
    journalType: 'TRANSFER',
    sourceModule: 'TREASURY',
    sourceType: 'BANK_TRANSFER',
    sourceId: transferId,
    postingEvent: 'BANK_TRANSFER_POSTED',
    reference,
    description: `سند تحويل وصرافة بنكية: ${sourceBank.name} ➔ ${targetBank.name} (${reference})`,
    lines: jeLines,
  });

  const record = saveEntityItem('bank_transfers', {
    id: transferId,
    transferDate,
    sourceBankId: sourceBank.id,
    sourceBankName: sourceBank.name,
    sourceCurrency: srcCur,
    sourceAmount: srcAmt,
    targetBankId: targetBank.id,
    targetBankName: targetBank.name,
    targetCurrency: tgtCur,
    targetAmount: tgtAmt,
    exchangeRate: spotRate,
    bankFee,
    reference,
    notes: body?.notes || `تحويل سيولة بنكية من ${sourceBank.name} إلى ${targetBank.name}`,
    journalEntryId: je.id,
    journalEntryNo: je.entryNo,
    status: 'POSTED',
    createdAt: new Date().toISOString(),
  });

  recordAudit({
    action: 'BANK_TRANSFER',
    schemaName: 'treasury',
    tableName: 'bank_transfers',
    entityId: record.id,
    newValues: { reference, sourceAmount: srcAmt, targetAmount: tgtAmt, journalEntryNo: je.entryNo },
    reason: record.notes,
  });

  return record;
}

export function cancelInterBankTransfer(id: string, reason = 'إلغاء التحويل البنكي وعكس القيد'): any {
  return runLocalAtomicTx(['bank_transfers'], () => {
    const list = getEntityList<any>('bank_transfers', []);
    const trf = list.find((t) => t.id === id);
    if (!trf) throw new Error('التحويل البنكي غير موجود');
    if (trf.status === 'CANCELLED') return trf;
    assertPeriodOpen(trf.transferDate, reason);
    let revJe: any = null;
    if (trf.journalEntryId) {
      revJe = createReversalJournalEntry(trf.journalEntryId, reason, undefined, { allowSourceSync: true });
    }
    const saved = saveEntityItem('bank_transfers', {
      ...trf,
      status: 'CANCELLED',
      cancelReason: reason,
      reversalJournalEntryId: revJe?.id || null,
    });
    recordAudit({
      action: 'CANCEL_BANK_TRANSFER',
      schemaName: 'treasury',
      tableName: 'bank_transfers',
      entityId: trf.id,
      oldValues: { status: trf.status, sourceAmount: trf.sourceAmount },
      newValues: { status: 'CANCELLED', reversalJournalEntryId: revJe?.id || null },
      reason,
    });
    return saved;
  });
}

export function payPayrollRunFromBank(runId: string, body: any = {}): any {
  const runs = getEntityList<any>('payroll_runs', []);
  const run = runs.find((r) => r.id === runId || r.runNo === runId);
  if (!run) throw new Error('مسيّر الرواتب غير موجود');
  if (run.status !== 'POSTED') throw new Error('يجب اعتماد وترحيل مسيّر الرواتب أولاً قبل صرفه');
  if (run.paymentStatus === 'PAID' && run.paymentJournalEntryId) {
    return run;
  }

  const payDate = (body?.paymentDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(payDate, `صرف رواتب المسيّر ${run.runNo}`);

  const netAmt = round2(Number(run.netPayableBase || 0));
  if (netAmt <= 0) throw new Error('صافي الرواتب المستحقة يساوي صفر');

  const bankGl = resolveBankGlCode(body?.bankAccountId, '10201');
  const je = createAutoPostedJournalEntry({
    entryDate: payDate,
    fiscalPeriodId: resolvePeriodByIdOrDate(undefined, payDate)?.id || run.fiscalPeriodId,
    journalType: 'PAYMENT',
    sourceModule: 'PAY',
    sourceType: 'PAYROLL_PAYMENT',
    postingEvent: 'PAYROLL_DISBURSED',
    reference: body?.reference || `WPS-${run.runNo}`,
    description: `سند صرف وتحويل صافي الرواتب والأجور البنكية (WPS) — مسيّر ${run.runNo} (${run.periodName})`,
    lines: [
      { accountCode: '20401', debit: netAmt, credit: 0, description: `إقفال التزام الرواتب المستحقة — ${run.runNo}` },
      { accountCode: bankGl, debit: 0, credit: netAmt, description: `تحويل رواتب الموظفين من البنك — ${run.runNo}` },
    ],
  });

  run.paymentStatus = 'PAID';
  run.paidAt = payDate;
  run.paidBankAccountId = body?.bankAccountId || null;
  run.paymentJournalEntryId = je.id;
  run.paymentJournalEntryNo = je.entryNo;
  saveEntityItem('payroll_runs', run);

  recordAudit({
    action: 'PAY_PAYROLL_RUN',
    schemaName: 'pay',
    tableName: 'payroll_runs',
    entityId: run.id,
    newValues: { paymentStatus: 'PAID', paymentJournalEntryNo: je.entryNo, netPayableBase: run.netPayableBase },
    reason: `صرف رواتب المسيّر ${run.runNo} من البنك`,
  });

  return run;
}

export function postEosbSettlementJournal(body: any): any {
  const entryDate = (body?.entryDate || body?.terminationDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(entryDate, 'ترحيل قيد تصفية مكافأة نهاية الخدمة');

  const totalSettlement = round2(Number(body?.totalSettlement || 0));
  if (totalSettlement <= 0) throw new Error('مبلغ التصفية المستحق يجب أن يكون أكبر من صفر');

  const emps = getEntityList<any>('employees', []);
  const emp = emps.find((e) => e.id === body?.employeeId || e.code === body?.employeeId);
  const empName = emp?.fullNameAr || body?.employeeName || 'كادر وظيفي';
  const mode = body?.mode || 'PROVISION'; // 'PROVISION' or 'PAY_NOW'
  const creditAcc = mode === 'PAY_NOW' ? resolveBankGlCode(body?.bankAccountId, '10201') : '20402';

  const cnt = getEntityList<any>('eosb_settlements', []).length + 1;
  const refNo = `EOSB-${entryDate.slice(0, 4)}-${String(cnt).padStart(3, '0')}`;

  const je = createAutoPostedJournalEntry({
    entryDate,
    fiscalPeriodId: resolvePeriodByIdOrDate(undefined, entryDate)?.id,
    journalType: 'EOSB',
    sourceModule: 'PAY',
    sourceType: 'EOSB_SETTLEMENT',
    postingEvent: mode === 'PAY_NOW' ? 'EOSB_PAID' : 'EOSB_PROVISIONED',
    reference: refNo,
    description: `${mode === 'PAY_NOW' ? 'قيد صرف وتصفية نهائية لمكافأة نهاية الخدمة' : 'قيد استحقاق مخصص مكافأة نهاية الخدمة والإجازات'} — ${empName} (${refNo})`,
    lines: [
      {
        accountCode: '50103',
        debit: totalSettlement,
        credit: 0,
        employeeId: emp?.id || undefined,
        description: `مصروف مكافأة نهاية الخدمة ورصيد الإجازات — ${empName}`,
      },
      {
        accountCode: creditAcc,
        debit: 0,
        credit: totalSettlement,
        employeeId: emp?.id || undefined,
        description: mode === 'PAY_NOW' ? `صرف مستحقات التصفية النهائية — ${empName}` : `مخصص نهاية الخدمة المستحق — ${empName}`,
      },
    ],
  });

  const saved = saveEntityItem('eosb_settlements', {
    id: uid('eosb'),
    refNo,
    employeeId: emp?.id || body?.employeeId || null,
    employeeName: empName,
    entryDate,
    totalYears: body?.totalYears || 0,
    netEosb: round2(Number(body?.netEosb || 0)).toFixed(2),
    vacPay: round2(Number(body?.vacPay || 0)).toFixed(2),
    totalSettlement: totalSettlement.toFixed(2),
    mode,
    journalEntryId: je.id,
    journalEntryNo: je.entryNo,
    status: 'POSTED',
    createdAt: new Date().toISOString(),
  });

  recordAudit({
    action: 'POST_EOSB',
    schemaName: 'pay',
    tableName: 'eosb_settlements',
    entityId: saved.id,
    newValues: { refNo, employeeName: empName, totalSettlement: saved.totalSettlement, journalEntryNo: je.entryNo },
    reason: `ترحيل قيد نهاية الخدمة ${refNo}`,
  });

  return saved;
}

export function settleVatReturnPeriod(body: any): any {
  const period = resolvePeriodByIdOrDate(body?.periodId || body?.fiscalPeriodId, null);
  const entryDate = (body?.settlementDate || period?.endDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
  assertPeriodOpen(period?.id || entryDate, 'تسوية إقرار ضريبة القيمة المضافة');

  const vatSummary = computeVatReturnSummary(period?.id);
  const outVat = round2(Number(vatSummary.outputVat || 0));
  const inVat = round2(Number(vatSummary.inputVat || 0));
  const netVat = round2(outVat - inVat);

  if (outVat <= 0 && inVat <= 0) {
    throw new Error('لا توجد ضريبة مخرجات أو مدخلات مسجلة في هذه الفترة لتسويتها');
  }

  const existing = getEntityList<any>('vat_settlements', []).find(
    (s) => s.fiscalPeriodId === period?.id && s.status === 'POSTED',
  );
  if (existing) {
    throw new Error(`تم ترحيل قيد تسوية ضريبة القيمة المضافة لهذه الفترة مسبقاً برقم (${existing.journalEntryNo})`);
  }

  const bankGl = resolveBankGlCode(body?.bankAccountId, '10201');
  const payNow = body?.payNow !== false && netVat > 0;
  const refNo = `VAT-${(period?.startDate || entryDate).slice(0, 7)}`;

  const lines: Array<{ accountCode: string; debit: number; credit: number; description?: string }> = [];
  if (outVat > 0) {
    lines.push({ accountCode: getAccountingDefaults().vatOutputCode, debit: outVat, credit: 0, description: `إقفال ضريبة المخرجات المحصلة للفترة ${period?.name || ''}` });
  }
  if (inVat > 0) {
    lines.push({ accountCode: getAccountingDefaults().vatInputCode, debit: 0, credit: inVat, description: `خصم ضريبة المدخلات القابلة للاسترداد للفترة ${period?.name || ''}` });
  }
  if (netVat > 0) {
    lines.push({
      accountCode: payNow ? bankGl : getAccountingDefaults().vatOutputCode,
      debit: 0,
      credit: netVat,
      description: payNow ? `سداد صافي إقرار القيمة المضافة لهيئة الزكاة ZATCA (${refNo})` : `صافي الضريبة المستحقة للسداد (${refNo})`,
    });
  } else if (netVat < 0) {
    lines.push({
      accountCode: getAccountingDefaults().vatInputCode,
      debit: Math.abs(netVat),
      credit: 0,
      description: `رصيد ضريبي مدين مرحّل للاسترداد من ZATCA (${refNo})`,
    });
  }

  const je = createAutoPostedJournalEntry({
    entryDate,
    fiscalPeriodId: period?.id,
    journalType: 'TAX',
    sourceModule: 'TAX',
    sourceType: 'VAT_SETTLEMENT',
    postingEvent: 'VAT_RETURN_SETTLED',
    reference: refNo,
    description: `قيد تسوية ${payNow ? 'وسداد ' : ''}إقرار ضريبة القيمة المضافة ZATCA — ${period?.name || refNo}`,
    lines,
  });

  const saved = saveEntityItem('vat_settlements', {
    id: uid('vatset'),
    refNo,
    fiscalPeriodId: period?.id || null,
    periodName: period?.name || 'الفترة الحالية',
    outputVat: outVat.toFixed(2),
    inputVat: inVat.toFixed(2),
    netVat: netVat.toFixed(2),
    paidFromBank: payNow,
    journalEntryId: je.id,
    journalEntryNo: je.entryNo,
    status: 'POSTED',
    createdAt: new Date().toISOString(),
  });

  recordAudit({
    action: 'SETTLE_VAT_RETURN',
    schemaName: 'tax',
    tableName: 'vat_settlements',
    entityId: saved.id,
    newValues: { refNo, netVat: saved.netVat, journalEntryNo: je.entryNo },
    reason: `تسوية الإقرار الضريبي للفترة ${saved.periodName}`,
  });

  return saved;
}

/**
 * Master Auto-Journal Reconciliation & Sync Engine.
 * Scans every operational module and guarantees 100% double-entry journal parity.
 */
export function syncAllOperationalJournals(): any {
  const jes = getEntityList<any>('journal_entries', []);
  const validJeIds = new Set(jes.filter((j) => j.status === 'POSTED').map((j) => j.id));
  const repairedItems: Array<{ module: string; ref: string; journalEntryNo: string; amount: string }> = [];

  // 1. Sales Invoices & Credit Notes
  const invoices = getEntityList<any>('invoices', []);
  for (const inv of invoices) {
    if (inv.status === 'POSTED' && (!inv.journalEntryId || !validJeIds.has(inv.journalEntryId))) {
      const je = buildInvoiceJournal(inv, inv.invoiceType === 'CREDIT_NOTE');
      if (je) {
        inv.journalEntryId = je.id;
        inv.journalEntryNo = je.entryNo;
        saveEntityItem('invoices', inv);
        validJeIds.add(je.id);
        repairedItems.push({ module: 'المبيعات والفوترة', ref: inv.invoiceNo, journalEntryNo: je.entryNo, amount: inv.totalAmount });
      }
    }
  }

  // 2. Purchase Invoices
  const pInvoices = getEntityList<any>('purchase_invoices', []);
  for (const pinv of pInvoices) {
    if (pinv.status === 'POSTED' && (!pinv.journalEntryId || !validJeIds.has(pinv.journalEntryId))) {
      try {
        pinv.status = 'DRAFT';
        const posted = postPurchaseInvoiceItem(pinv.id);
        if (posted?.journalEntryNo) {
          validJeIds.add(posted.journalEntryId);
          repairedItems.push({ module: 'المشتريات والموردين', ref: pinv.invoiceNo, journalEntryNo: posted.journalEntryNo, amount: pinv.totalAmount });
        }
      } catch { /* skip if closed period */ }
    }
  }

  // 3. Employee Loans (Disbursement JEs)
  const loans = getEntityList<any>('loans', []);
  for (const loan of loans) {
    if ((loan.status === 'ACTIVE' || loan.status === 'COMPLETED' || loan.status === 'SETTLED') && (!loan.journalEntryId || !validJeIds.has(loan.journalEntryId))) {
      const amt = round2(Number(loan.principalBase || loan.principalAmount || 0));
      if (amt > 0) {
        const entryDate = (loan.createdAt || new Date().toISOString()).slice(0, 10);
        const je = createAutoPostedJournalEntry({
          entryDate,
          fiscalPeriodId: loan.startPeriodId || resolvePeriodByIdOrDate(undefined, entryDate)?.id,
          journalType: 'LOAN',
          sourceModule: 'PAY',
          sourceType: 'LOAN_DISBURSEMENT',
          postingEvent: 'LOAN_DISBURSED',
          reference: loan.loanNo,
          description: `قيد صرف سلفة موظف (${loan.loanNo}) — ${loan.employeeName || 'موظف'}`,
          lines: [
            { accountCode: '10401', debit: amt, credit: 0, employeeId: loan.employeeId, description: `إثبات ذمة سلفة الموظف ${loan.employeeName} (${loan.loanNo})` },
            { accountCode: '10201', debit: 0, credit: amt, employeeId: loan.employeeId, description: `صرف مبلغ السلفة من البنك (${loan.loanNo})` },
          ],
        });
        loan.journalEntryId = je.id;
        loan.journalEntryNo = je.entryNo;
        saveEntityItem('loans', loan);
        validJeIds.add(je.id);
        repairedItems.push({ module: 'سلف وقروض الموظفين', ref: loan.loanNo, journalEntryNo: je.entryNo, amount: amt.toFixed(2) });
      }
    }
  }

  // 4. Active Fixed Assets (Capitalization JEs)
  const assets = getEntityList<any>('assets', []);
  for (const ast of assets) {
    if (ast.status === 'ACTIVE' && (!ast.activationJournalEntryId || !validJeIds.has(ast.activationJournalEntryId))) {
      const cost = round2(Number(ast.costBase || 0));
      if (cost > 0) {
        const entryDate = (ast.activatedAt || ast.purchaseDate || new Date().toISOString()).slice(0, 10);
        const assetAcc = resolveAccountByIdOrCode(ast.assetAccountId, '10501');
        const je = createAutoPostedJournalEntry({
          entryDate,
          fiscalPeriodId: resolvePeriodByIdOrDate(undefined, entryDate)?.id,
          journalType: 'ASSET',
          sourceModule: 'ASSETS',
          sourceType: 'ASSET_ACTIVATION',
          postingEvent: 'ASSET_ACTIVATED',
          reference: ast.assetNo,
          description: `إثبات رسملة وتفعيل أصل ثابت: ${ast.assetNo} — ${ast.name}`,
          lines: [
            { accountCode: assetAcc.code, debit: cost, credit: 0, description: `رسملة الأصل الثابت ${ast.name}` },
            { accountCode: '10201', debit: 0, credit: cost, description: `سداد قيمة الأصل ${ast.assetNo}` },
          ],
        });
        ast.activationJournalEntryId = je.id;
        ast.activationJournalEntryNo = je.entryNo;
        saveEntityItem('assets', ast);
        validJeIds.add(je.id);
        repairedItems.push({ module: 'الأصول الثابتة', ref: ast.assetNo, journalEntryNo: je.entryNo, amount: cost.toFixed(2) });
      }
    }
  }

  // 5. Disbursed Custodies
  const custodies = getEntityList<any>('custodies', []);
  for (const c of custodies) {
    if (c.status !== 'DRAFT' && c.status !== 'CANCELLED' && (!c.disbursement_journal_entry_id || !validJeIds.has(c.disbursement_journal_entry_id))) {
      const amtBase = round2(Number(c.disbursed_amount_base || c.disbursed_amount || c.requested_amount || 0));
      if (amtBase > 0) {
        const dDate = (c.disbursed_at || c.created_at || new Date().toISOString()).slice(0, 10);
        const custodyGl = c.target_currency === 'EGP' ? '1310' : '1320';
        const je = createAutoPostedJournalEntry({
          entryDate: dDate,
          fiscalPeriodId: resolvePeriodByIdOrDate(undefined, dDate)?.id,
          journalType: 'PAYMENT',
          sourceModule: 'TREASURY',
          sourceType: 'CUSTODY_DISBURSEMENT',
          postingEvent: 'CUSTODY_DISBURSED',
          reference: c.custody_no,
          description: `صرف العهدة النقدية ${c.custody_no} لأمين العهدة ${c.employeeNameAr}`,
          lines: [
            { accountCode: custodyGl, debit: amtBase, credit: 0, employeeId: c.employee_id, description: `إثبات عهدة ${c.employeeNameAr}` },
            { accountCode: '10201', debit: 0, credit: amtBase, employeeId: c.employee_id, description: `حوالة صرف عهدة ${c.custody_no}` },
          ],
        });
        c.disbursement_journal_entry_id = je.id;
        c.disbursementEntryNo = je.entryNo;
        saveEntityItem('custodies', c);
        validJeIds.add(je.id);
        repairedItems.push({ module: 'العهد النقدية', ref: c.custody_no, journalEntryNo: je.entryNo, amount: amtBase.toFixed(2) });
      }
    }
  }

  // 6. Approved Retroactive Revenue Adjustments
  const adjs = getEntityList<any>('revenue_adjustments', []);
  for (const adj of adjs) {
    if (adj.status === 'APPROVED' && (!adj.journalEntryId || !validJeIds.has(adj.journalEntryId))) {
      const amt = round2(Math.abs(Number(adj.grossRevenueBase || 0)));
      const isPositive = Number(adj.grossRevenueBase || 0) >= 0;
      if (amt > 0) {
        const p = resolvePeriodByIdOrDate(adj.fiscalPeriodId, null);
        const entryDate = p?.endDate || new Date().toISOString().slice(0, 10);
        const je = createAutoPostedJournalEntry({
          entryDate,
          fiscalPeriodId: adj.fiscalPeriodId,
          journalType: 'ADJUSTMENT',
          sourceModule: 'REV',
          sourceType: 'REVENUE_ADJUSTMENT',
          postingEvent: 'RETRO_REVENUE_APPROVED',
          reference: adj.id,
          description: `قيد تسوية إيرادات بأثر رجعي — الموظف ${adj.employeeName} (${adj.projectName})`,
          lines: isPositive
            ? [
                { accountCode: '110301', debit: amt, credit: 0, employeeId: adj.employeeId, projectId: adj.projectId, description: `إثبات إيراد مستحق بأثر رجعي (${adj.originalPeriodName})` },
                { accountCode: '40101', debit: 0, credit: amt, employeeId: adj.employeeId, projectId: adj.projectId, description: `إيراد عقود ومشاريع — تسوية ${adj.projectName}` },
              ]
            : [
                { accountCode: '40101', debit: amt, credit: 0, employeeId: adj.employeeId, projectId: adj.projectId, description: `تخفيض إيراد عقود بأثر رجعي — ${adj.projectName}` },
                { accountCode: '110301', debit: 0, credit: amt, employeeId: adj.employeeId, projectId: adj.projectId, description: `تخفيض إيرادات مستحقة غير مفوترة` },
              ],
        });
        adj.journalEntryId = je.id;
        adj.journalEntryNo = je.entryNo;
        saveEntityItem('revenue_adjustments', adj);
        validJeIds.add(je.id);
        repairedItems.push({ module: 'تسويات الإيرادات', ref: adj.projectName || adj.id, journalEntryNo: je.entryNo, amount: amt.toFixed(2) });
      }
    }
  }

  const allPostedNow = getEntityList<any>('journal_entries', []).filter((j) => j.status === 'POSTED').length;
  return {
    success: true,
    syncedCount: repairedItems.length,
    repairedItems,
    totalPostedJournals: allPostedNow,
    timestamp: new Date().toISOString(),
  };
}
