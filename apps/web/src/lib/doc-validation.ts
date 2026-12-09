/**
 * Shared, pure validation guards for financial documents (phase-2 hardening).
 * Every guard throws an Arabic Error so the UI shows the message as-is.
 */

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validates numeric input of an invoice line. `lineNo` is 1-based and used in the message. */
export function assertInvoiceLineNumbers(
  l: { quantity: number; unitPrice: number; discountPct?: number; discountAmount?: number; vatRate: number },
  lineNo: number,
): void {
  const at = `البند رقم ${lineNo}`;
  if (!isNum(l.quantity) || l.quantity <= 0) throw new Error(`${at}: الكمية يجب أن تكون أكبر من صفر`);
  if (!isNum(l.unitPrice) || l.unitPrice < 0) throw new Error(`${at}: سعر الوحدة لا يمكن أن يكون سالباً أو غير رقمي`);
  if (l.discountPct !== undefined && (!isNum(l.discountPct) || l.discountPct < 0 || l.discountPct > 100)) {
    throw new Error(`${at}: نسبة الخصم يجب أن تكون بين 0 و100`);
  }
  if (l.discountAmount !== undefined) {
    if (!isNum(l.discountAmount) || l.discountAmount < 0) throw new Error(`${at}: قيمة الخصم لا يمكن أن تكون سالبة`);
    const gross = Math.round(l.quantity * l.unitPrice * 100) / 100;
    if (l.discountAmount > gross + 0.005) throw new Error(`${at}: قيمة الخصم (${l.discountAmount}) تتجاوز إجمالي البند (${gross})`);
  }
  if (!isNum(l.vatRate) || l.vatRate < 0 || l.vatRate > 100) {
    throw new Error(`${at}: نسبة ضريبة القيمة المضافة يجب أن تكون بين 0 و100`);
  }
}

/** Validates an optional exchange-rate input (empty means "use the recorded rate"). */
export function assertExchangeRateInput(raw: unknown, label = 'سعر الصرف'): void {
  if (raw === undefined || raw === null || raw === '') return;
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`${label} يجب أن يكون رقماً أكبر من صفر`);
}

/** A settlement (payment/receipt) can never pre-date the document it settles. */
export function assertNotBeforeDocument(paymentDate: string, docDate: string | null | undefined, docLabel: string): void {
  const p = String(paymentDate || '').slice(0, 10);
  const d = String(docDate || '').slice(0, 10);
  if (p && d && p < d) {
    throw new Error(`تاريخ السداد (${p}) لا يمكن أن يسبق تاريخ ${docLabel} (${d})`);
  }
}

/** Header-only invoices (no lines) must still carry sane non-negative totals. */
export function assertHeaderTotals(sub: number, vat: number, total: number): void {
  if (![sub, vat, total].every(isNum) || sub < 0 || vat < 0 || total < 0) {
    throw new Error('إجماليات الفاتورة لا يمكن أن تكون سالبة أو غير رقمية');
  }
}

export function assertAssetAmounts(cost: number, residual: number, usefulLifeMonths: number, fx?: unknown): void {
  if (!isNum(cost) || cost < 0) throw new Error('تكلفة الأصل لا يمكن أن تكون سالبة أو غير رقمية');
  if (!isNum(residual) || residual < 0) throw new Error('القيمة التخريدية لا يمكن أن تكون سالبة');
  if (residual > cost + 0.005) throw new Error(`القيمة التخريدية (${residual}) لا يمكن أن تتجاوز تكلفة الأصل (${cost})`);
  if (!isNum(usefulLifeMonths) || usefulLifeMonths < 1 || usefulLifeMonths > 1200) {
    throw new Error('العمر الإنتاجي يجب أن يكون بين 1 و1200 شهر');
  }
  assertExchangeRateInput(fx, 'سعر صرف الأصل');
}
