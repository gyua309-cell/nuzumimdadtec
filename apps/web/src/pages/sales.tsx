import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight, BarChart3, Building2, Code2, Cpu, FileCheck2,
  FileSpreadsheet, FileText, Filter, PieChart, Plus, Printer, RotateCcw, Save, Search, Send, ShieldCheck, Sparkles,
  Terminal, Trash2, User, Wallet,
} from 'lucide-react';
import { api, Page } from '../lib/api';
import { money, tafqeetArabic, tafqeetEnglish, today } from '../lib/format';
import { PeriodSelect, usePeriods } from '../components/forms';
import { SearchableSelect } from '../components/SearchableSelect';
import { ZatcaTaxInvoiceTemplate, exportInvoiceToExcel } from '../components/ZatcaTaxInvoiceTemplate';
import { ExecutiveBarChart, ExecutiveChartCard, ExecutiveDonutChart } from '../components/ExecutiveCharts';
import { ExportMenu } from '../components/ExportMenu';
import { TreasuryPaymentModal } from '../components/TreasuryPaymentModal';
import { JournalLinkBadge } from '../components/JournalPreviewPill';

import { PrintEngine } from '../engine/print-engine';
import { ExportEngine } from '../engine/export-engine';
import {
  ActionButton, ActionGroup, AddButton, Badge, ConfirmDialog, EmptyState, ErrorState, Field, FormSection, Loading, Modal, PageHeader,
  ReasonDialog, Stat, useToast,
} from '../components/ui';

// ============================================================================
// Types
// ============================================================================
export interface InvoiceLine {
  id?: string;
  lineNo?: number;
  revenueLineId?: string | null;
  employeeId?: string | null;
  employeeName?: string;
  employeeCode?: string;
  positionTitle?: string;
  pricingBasis?: string;
  units?: string | number;
  description: string;
  quantity: string | number;
  unitPrice: string | number;
  discountPct?: string | number;
  subtotal?: string | number;
  vatRate?: string | number;
  vatAmount?: string | number;
  total?: string | number;
}

export interface InvoiceDetail {
  id: string;
  companyId: string;
  invoiceNo: string;
  invoiceType: 'TAX_INVOICE' | 'SIMPLIFIED' | 'CREDIT_NOTE' | 'DEBIT_NOTE';
  invoiceSubType: string;
  clientId: string;
  clientName: string;
  clientNameEn?: string;
  clientVatNumber?: string;
  clientCrNumber?: string;
  clientAddress?: string;
  clientCity?: string;
  projectId?: string;
  projectName?: string;
  projectCode?: string;
  fiscalPeriodId: string;
  periodName?: string;
  issueDate: string;
  issueTime: string;
  dueDate?: string;
  currencyCode: string;
  exchangeRate: string;
  originalInvoiceId?: string;
  originalInvoiceNo?: string;
  returnReason?: string;
  subtotal: string;
  discountAmount: string;
  taxableAmount: string;
  vatRate: string;
  vatAmount: string;
  totalAmount: string;
  subtotalBase: string;
  vatAmountBase: string;
  totalAmountBase: string;
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  paymentStatus: 'UNPAID' | 'PARTIALLY_PAID' | 'PAID';
  paidAmount: string;
  journalEntryId?: string;
  journalEntryNo?: string;
  notes?: string;
  zatcaUuid?: string;
  zatcaIcv?: number;
  zatcaPih?: string;
  zatcaHash?: string;
  zatcaQrCode?: string;
  zatcaStatus: 'PENDING' | 'REPORTED' | 'CLEARED' | 'REJECTED';
  zatcaComplianceStatus: string;
  zatcaSubmittedAt?: string;
  sellerName?: string;
  sellerLegalName?: string;
  sellerVatNumber?: string;
  sellerAddress?: string;
  sellerCrNumber?: string;
  bankName?: string;
  bankAccountNo?: string;
  bankIban?: string;
  bankCurrency?: string;
  lines: InvoiceLine[];
}

// ============================================================================
// Invoices List Page
// ============================================================================
export function InvoicesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();

  const [typeFilter, setTypeFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [paymentFilter, setPaymentFilter] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [showAutoModal, setShowAutoModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [postTargetId, setPostTargetId] = useState<string | null>(null);
  const [repairTargetId, setRepairTargetId] = useState<string | null>(null);
  const [payTargetInv, setPayTargetInv] = useState<any | null>(null);

  const invoices = useQuery({
    queryKey: ['/invoices', typeFilter, statusFilter, paymentFilter, search],
    queryFn: () =>
      api.get<Page<any>>('/invoices', {
        pageSize: 100,
        type: typeFilter || undefined,
        status: statusFilter || undefined,
        paymentStatus: paymentFilter || undefined,
        search: search || undefined,
      }),
  });

  const list = Array.isArray(invoices.data) ? invoices.data : (invoices.data?.data ?? []);

  // Summary Metrics
  const totalCount = list.length;
  const postedCount = list.filter((x) => x.status === 'POSTED').length;
  const draftCount = list.filter((x) => x.status === 'DRAFT').length;
  const totalGross = list
    .filter((x) => x.status !== 'CANCELLED')
    .reduce((acc, x) => acc + (x.invoiceType === 'CREDIT_NOTE' ? -Number(x.totalAmount) : Number(x.totalAmount)), 0);
  const totalVat = list
    .filter((x) => x.status !== 'CANCELLED')
    .reduce((acc, x) => acc + (x.invoiceType === 'CREDIT_NOTE' ? -Number(x.vatAmount) : Number(x.vatAmount)), 0);
  const totalCollected = list
    .filter((x) => x.status === 'POSTED' && x.invoiceType !== 'CREDIT_NOTE')
    .reduce((acc, x) => acc + Number(x.paidAmount || 0), 0);
  const overdueCount = list.filter(
    (x) => x.status === 'POSTED' && (x.paymentStatus || 'UNPAID') !== 'PAID' && x.dueDate && String(x.dueDate).slice(0, 10) < today(),
  ).length;

  const doCancel = async (reason: string) => {
    if (!cancelTargetId) return;
    try {
      await api.post(`/invoices/${cancelTargetId}/cancel`, { reason });
      toast.success('تم إلغاء الفاتورة وعكس القيد المحاسبي');
      qc.invalidateQueries({ queryKey: ['/invoices'] });
      setCancelTargetId(null);
    } catch (e) {
      toast.error(e);
    }
  };

  const confirmPost = async () => {
    if (!postTargetId) return;
    try {
      await api.post(`/invoices/${postTargetId}/post`);
      toast.success('تم ترحيل الفاتورة وتوليد القيد المحاسبي');
      setPostTargetId(null);
      qc.invalidateQueries({ queryKey: ['/invoices'] });
    } catch (e) {
      toast.error(e);
    }
  };

  const confirmRepair = async () => {
    if (!repairTargetId) return;
    try {
      await api.post(`/invoices/${repairTargetId}/repair-journal`);
      toast.success('تم توليد القيد المحاسبي للفاتورة');
      setRepairTargetId(null);
      qc.invalidateQueries({ queryKey: ['/invoices'] });
    } catch (e) {
      toast.error(e);
    }
  };



  const salesByClientChart = useMemo(() => {
    const map = new Map<string, { net: number; vat: number }>();
    for (const inv of list) {
      if (inv.status === 'CANCELLED') continue;
      const sign = inv.invoiceType === 'CREDIT_NOTE' ? -1 : 1;
      const label = inv.clientName || inv.invoiceNo || 'عميل';
      const prev = map.get(label) || { net: 0, vat: 0 };
      prev.net += Number(inv.subtotalBase ?? inv.subtotal ?? 0) * sign;
      prev.vat += Number(inv.vatAmountBase ?? inv.vatAmount ?? 0) * sign;
      map.set(label, prev);
    }
    const entries = Array.from(map.entries()).slice(0, 8);
    return {
      categories: entries.map(([k]) => k),
      net: entries.map(([, v]) => Number(v.net.toFixed(2))),
      vat: entries.map(([, v]) => Number(v.vat.toFixed(2))),
    };
  }, [list]);

  const invoiceStatusDonut = useMemo(() => {
    const cancelledCount = list.filter((i: any) => i.status === 'CANCELLED').length;
    return [
      { name: 'مرحّلة ومعتمدة', value: postedCount, color: '#10b981' },
      { name: 'مسودات', value: draftCount, color: '#f59e0b' },
      { name: 'ملغاة', value: cancelledCount, color: '#f43f5e' },
    ];
  }, [list, postedCount, draftCount]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="فواتير المبيعات الضريبية (الربط مع الزكاة ZATCA)"
        subtitle="إدارة فواتير العملاء وإصدار الفواتير الآلية من إيرادات وساعات الموظفين بالمشاريع المتوافقة مع متطلبات الفاتورة الإلكترونية."
        icon={FileText}
        badge={
          <Badge color="green" dot>
            ZATCA Phase 2
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title="سجل فواتير المبيعات الضريبية"
              filename={`Sales-Invoices-${today()}`}
              columns={[
                { key: 'invoiceNo', header: 'رقم الفاتورة', width: 16 },
                { key: 'issueDate', header: 'تاريخ الإصدار', width: 14 },
                { key: 'clientName', header: 'العميل', width: 25 },
                { key: 'projectName', header: 'المشروع', width: 22 },
                { key: 'subtotal', header: 'المبلغ الخاضع للضريبة', width: 18, format: 'currency' },
                { key: 'vatAmount', header: 'ضريبة 15%', width: 14, format: 'currency' },
                { key: 'totalAmount', header: 'الإجمالي شامل الضريبة', width: 18, format: 'currency' },
                { key: 'status', header: 'الحالة', width: 12 },
              ]}
              data={list}
            />
            <button
              className="btn-primary bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm flex items-center gap-1.5"
              onClick={() => setShowAutoModal(true)}
            >
              <Sparkles className="size-4" /> توليد الفواتير من المشاريع تلقائياً
            </button>
            <AddButton
              label="إنشاء فاتورة يدوية"
              onClick={() => setShowCreateModal(true)}
            />
          </div>
        }
      />

      {/* KPI Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        <Stat label="إجمالي الفواتير" value={String(totalCount)} tone="indigo" icon={FileText} hint={overdueCount > 0 ? `⚠️ ${overdueCount} فاتورة متأخرة السداد` : 'سجلات الفوترة الإلكترونية'} />
        <Stat label="فواتير معتمدة ومرحّلة" value={String(postedCount)} tone="green" icon={ShieldCheck} progress={totalCount > 0 ? Math.round((postedCount / totalCount) * 100) : 0} hint={`المسودات قيد المراجعة: ${draftCount}`} />
        <Stat label="المحصّل الفعلي من العملاء" value={money(totalCollected)} tone="blue" icon={Wallet} progress={totalGross > 0 ? Math.min(100, Math.round((totalCollected / totalGross) * 100)) : 0} hint={`من إجمالي ${money(totalGross)} SAR`} />
        <Stat label="صافي المبيعات (مع الضريبة)" value={money(totalGross)} tone="cyan" icon={Wallet} hint={`ضريبة 15%: ${money(totalVat)}`} />
      </div>

      {/* Sales & ZATCA Interactive Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ExecutiveChartCard
          title="توزيع المبيعات وضريبة القيمة المضافة حسب العملاء"
          subtitle="المبلغ الخاضع للضريبة مقابل ضريبة المخرجات 15% (ZATCA)"
          icon={BarChart3}
          accent="indigo"
          className="lg:col-span-2"
        >
          <ExecutiveBarChart
            categories={salesByClientChart.categories}
            series={[
              { name: 'صافي المبيعات', data: salesByClientChart.net, stack: 'sales', color: '#4f46e5', colorEnd: '#6366f1' },
              { name: 'ضريبة 15%', data: salesByClientChart.vat, stack: 'sales', color: '#10b981', colorEnd: '#34d399' },
            ]}
            height={220}
            unit="SAR"
            emptyText="لا توجد فواتير مبيعات مسجلة بعد"
          />
        </ExecutiveChartCard>

        <ExecutiveChartCard
          title="حالة الفواتير والاعتماد الضريبي"
          subtitle="نسبة الفواتير المرحّلة والمسودات"
          icon={PieChart}
          accent="emerald"
        >
          <ExecutiveDonutChart
            data={invoiceStatusDonut}
            centerValue={String(totalCount)}
            centerLabel="إجمالي الفواتير"
            height={220}
            unit="فاتورة"
            emptyText="لا توجد فواتير"
          />
        </ExecutiveChartCard>
      </div>

      {/* Filters Bar */}
      <div className="card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 font-medium">
            <Filter className="size-4 text-slate-400" /> تصفية:
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
            <input
              className="input h-8 w-52 text-xs"
              style={{ paddingInlineStart: '2rem' }}
              placeholder="بحث بالرقم، العميل، أو الضريبي..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <select
            className="input h-8 text-xs py-1 px-2.5 w-44"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            <option value="">جميع الأنواع</option>
            <option value="TAX_INVOICE">فاتورة ضريبية قياسية (B2B)</option>
            <option value="SIMPLIFIED">فاتورة ضريبية مبسطة (B2C)</option>
            <option value="CREDIT_NOTE">إشعار دائن (381 — مردودات)</option>
            <option value="DEBIT_NOTE">إشعار مدين (383 — إضافات)</option>
          </select>
          <select
            className="input h-8 text-xs py-1 px-2.5 w-36"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="">كل حالات الاعتماد</option>
            <option value="DRAFT">مسودة</option>
            <option value="POSTED">مرحّلة ومعتمدة</option>
            <option value="CANCELLED">ملغاة</option>
          </select>
          <select
            className="input h-8 text-xs py-1 px-2.5 w-36"
            value={paymentFilter}
            onChange={(e) => setPaymentFilter(e.target.value)}
          >
            <option value="">كل حالات التحصيل</option>
            <option value="UNPAID">غير محصلة</option>
            <option value="PARTIALLY_PAID">محصلة جزئياً</option>
            <option value="PAID">محصلة بالكامل</option>
            <option value="OVERDUE">متأخرة السداد ⚠️</option>
          </select>
        </div>
        <div className="text-xs text-slate-500 font-mono">
          إجمالي الضريبة 15%: <strong className="text-emerald-700 dark:text-emerald-400">{money(totalVat)}</strong>
        </div>
      </div>

      {/* Invoices Table */}
      <div className="card overflow-hidden">
        {invoices.isLoading ? (
          <Loading />
        ) : invoices.isError ? (
          <ErrorState error={invoices.error} />
        ) : list.length === 0 ? (
          <EmptyState
            text="لا توجد فواتير مبيعات مسجلة حتى الآن."
            action={
              <button className="btn-primary text-xs" onClick={() => setShowAutoModal(true)}>
                توليد فواتير المشاريع الآن
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="table w-full">
              <thead>
                <tr>
                  <th>رقم الفاتورة</th>
                  <th>النوع</th>
                  <th>العميل</th>
                  <th>المشروع</th>
                  <th>تاريخ الإصدار</th>
                  <th>قبل الضريبة</th>
                  <th>ضريبة 15%</th>
                  <th>الإجمالي شامل الضريبة</th>
                  <th>التحصيل والاستحقاق</th>
                  <th>القيد الآلي</th>
                  <th>الزكاة ZATCA</th>
                  <th>الحالة</th>
                  <th className="text-end">الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {list.map((inv) => {
                  const isCredit = inv.invoiceType === 'CREDIT_NOTE';
                  const paid = Number(inv.paidAmount || 0);
                  const total = Number(inv.totalAmount || 0);
                  const remaining = Math.max(0, total - paid);
                  const isOverdue =
                    inv.status === 'POSTED' &&
                    !isCredit &&
                    remaining > 0.01 &&
                    Boolean(inv.dueDate && String(inv.dueDate).slice(0, 10) < today());
                  const canCollect = inv.status === 'POSTED' && !isCredit && remaining > 0.01;
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                      <td className="font-mono font-medium">
                        <Link
                          to={`/sal/invoices/${inv.id}`}
                          className="text-brand-600 hover:text-brand-700 hover:underline flex items-center gap-1"
                        >
                          {inv.invoiceNo}
                        </Link>
                      </td>
                      <td>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium ${
                          isCredit
                            ? 'bg-purple-100 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300'
                            : inv.invoiceType === 'SIMPLIFIED'
                            ? 'bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300'
                            : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        }`}>
                          {isCredit ? 'إشعار دائن (مردود)' : inv.invoiceType === 'SIMPLIFIED' ? 'مبسطة B2C' : 'ضريبية B2B'}
                        </span>
                      </td>
                      <td>
                        <div className="font-medium text-slate-900 dark:text-slate-100">{inv.clientName}</div>
                        {inv.clientVatNumber && (
                          <div className="text-[11px] font-mono text-slate-400">الرقم الضريبي: {inv.clientVatNumber}</div>
                        )}
                      </td>
                      <td>
                        {inv.projectName ? (
                          <span className="text-xs text-slate-700 dark:text-slate-300">{inv.projectName}</span>
                        ) : (
                          <span className="text-slate-400 text-xs">—</span>
                        )}
                      </td>
                      <td className="text-xs font-mono">{inv.issueDate}</td>
                      <td className="num text-xs">{money(inv.subtotal)}</td>
                      <td className="num text-xs text-amber-700 dark:text-amber-400">{money(inv.vatAmount)}</td>
                      <td className="num font-bold text-slate-900 dark:text-slate-100">
                        {isCredit ? `-${money(inv.totalAmount)}` : money(inv.totalAmount)}
                      </td>
                      <td>
                        {isCredit ? (
                          <span className="text-[11px] text-slate-400">—</span>
                        ) : (
                          <div className="space-y-0.5 text-[11px]">
                            <Badge color={inv.paymentStatus === 'PAID' ? 'green' : inv.paymentStatus === 'PARTIALLY_PAID' ? 'amber' : isOverdue ? 'red' : 'slate'}>
                              {inv.paymentStatus === 'PAID' ? 'محصلة بالكامل' : inv.paymentStatus === 'PARTIALLY_PAID' ? `محصل ${money(paid)}` : isOverdue ? 'متأخرة ⚠️' : 'غير محصلة'}
                            </Badge>
                            {Number((inv as any).creditedAmount || 0) > 0 && (
                              <div>
                                <Badge color={(inv as any).creditStatus === 'FULL' ? 'slate' : 'amber'}>
                                  {(inv as any).creditStatus === 'FULL' ? 'مُخفَّضة بالكامل' : 'مُخفَّضة جزئياً'} · إشعارات {money((inv as any).creditedAmount)}
                                </Badge>
                              </div>
                            )}
                            {inv.dueDate && <div className="font-mono text-[10px] text-slate-400">استحقاق: {String(inv.dueDate).slice(0, 10)}</div>}
                          </div>
                        )}
                      </td>
                      <td>
                        {inv.journalEntryId ? (
                          <JournalLinkBadge entryId={inv.journalEntryId} entryNo={inv.journalEntryNo} compact />
                        ) : inv.status === 'POSTED' ? (
                          <button
                            type="button"
                            onClick={() => setRepairTargetId(inv.id)}
                            className="text-[11px] font-bold text-amber-600 hover:underline cursor-pointer"
                          >
                            توليد القيد ⚡
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400">عند الاعتماد</span>
                        )}
                      </td>
                      <td>
                        {inv.status === 'POSTED' ? (
                          <div className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold bg-emerald-50 dark:bg-emerald-950/50 px-2 py-0.5 rounded">
                            <ShieldCheck className="size-3.5" /> معتمد ZATCA
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">مسودة</span>
                        )}
                      </td>
                      <td>
                        <Badge
                          color={
                            inv.status === 'POSTED'
                              ? 'green'
                              : inv.status === 'CANCELLED'
                              ? 'red'
                              : 'slate'
                          }
                        >
                          {inv.status === 'POSTED' ? 'مرحّل' : inv.status === 'CANCELLED' ? 'ملغى' : 'مسودة'}
                        </Badge>
                      </td>
                      <td className="text-end">
                        <ActionGroup>
                          <ActionButton
                            variant="view"
                            title="معاينة تفاصيل الفاتورة"
                            onClick={() => navigate(`/sal/invoices/${inv.id}`)}
                          />
                          <ActionButton
                            variant="preview"
                            title="معاينة ملكية A4 قبل الطباعة"
                            onClick={() =>
                              ExportEngine.openDetailPreview({
                                title: `فاتورة ضريبية ${inv.invoiceNo}`,
                                subtitle: `${inv.clientName || 'العميل'} — ${inv.projectName || 'خدمات عامة'}`,
                                filename: `invoice-${inv.invoiceNo}`,
                                docNo: inv.invoiceNo,
                                docDate: inv.issueDate,
                                currency: inv.currencyCode || 'SAR',
                                statusLabel: inv.status === 'POSTED' ? 'مرحّلة ومعتمدة' : inv.status === 'CANCELLED' ? 'ملغاة' : 'مسودة',
                                statusTone: inv.status === 'POSTED' ? 'green' : inv.status === 'CANCELLED' ? 'red' : 'amber',
                                kpis: [
                                  { label: 'قبل الضريبة', value: `${money(inv.subtotal)} ${inv.currencyCode || 'SAR'}`, tone: 'navy' },
                                  { label: 'ضريبة 15%', value: `${money(inv.vatAmount)} ${inv.currencyCode || 'SAR'}`, tone: 'amber' },
                                  { label: 'الإجمالي شامل الضريبة', value: `${money(inv.totalAmount)} ${inv.currencyCode || 'SAR'}`, tone: 'emerald' },
                                ],
                                metaFields: [
                                  { label: 'رقم الفاتورة', value: inv.invoiceNo },
                                  { label: 'العميل', value: inv.clientName || '—' },
                                  { label: 'الرقم الضريبي للعميل', value: inv.clientVatNumber || '—' },
                                  { label: 'المشروع', value: inv.projectName || '—' },
                                  { label: 'تاريخ الاستحقاق', value: inv.dueDate || '—' },
                                  { label: 'المحصّل', value: `${money(paid)} / ${money(total)}` },
                                ],
                                totalAmountForTafqeet: total,
                              })
                            }
                          />
                          <ActionButton
                            variant="print"
                            title="طباعة الفاتورة الضريبية"
                            onClick={() => window.open(`#/sal/invoices/${inv.id}?print=true`, '_blank')}
                          />
                          {canCollect && (
                            <button
                              type="button"
                              className="btn-secondary h-8 px-2.5 text-xs text-emerald-700 hover:bg-emerald-50 rounded-xl font-bold flex items-center gap-1"
                              onClick={() => setPayTargetInv(inv)}
                              title="تسجيل تحصيل دفعة نقدية أو بنكية من العميل"
                            >
                              <Wallet className="size-3" /> تحصيل
                            </button>
                          )}
                          {inv.status === 'DRAFT' && (
                            <ActionButton
                              variant="edit"
                              title="تعديل مسودة الفاتورة"
                              onClick={() => navigate(`/sal/invoices/${inv.id}`)}
                            />
                          )}
                          {inv.status === 'DRAFT' && (
                            <button
                              type="button"
                              className="btn-primary h-8 px-2.5 text-xs flex items-center gap-1 shadow-xs rounded-xl"
                              onClick={() => setPostTargetId(inv.id)}
                              title="ترحيل واعتماد الزكاة ZATCA"
                            >
                              <Send className="size-3" /> ترحيل
                            </button>
                          )}
                          {inv.status === 'POSTED' && !inv.journalEntryId && (
                            <button
                              type="button"
                              className="btn-secondary h-8 px-2.5 text-xs text-amber-700 hover:text-amber-800 rounded-xl"
                              onClick={() => setRepairTargetId(inv.id)}
                              title="الفاتورة مرحّلة بلا قيد محاسبي: توليد القيد الآن"
                            >
                              توليد القيد
                            </button>
                          )}
                          {inv.status !== 'CANCELLED' && (
                            <ActionButton
                              variant="delete"
                              title="إلغاء الفاتورة"
                              onClick={() => setCancelTargetId(inv.id)}
                            />
                          )}
                        </ActionGroup>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Auto-generate from Revenue Modal */}
      <AutoGenerateInvoicesModal
        open={showAutoModal}
        onClose={() => setShowAutoModal(false)}
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ['/invoices'] });
        }}
      />

      {/* Manual Invoice Creation Modal */}
      <CreateInvoiceModal
        open={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ['/invoices'] });
        }}
      />

      {/* Cancel Dialog */}
      <ReasonDialog
        open={!!cancelTargetId}
        title="إلغاء الفاتورة الضريبية"
        confirmText="تأكيد الإلغاء وعكس القيد"
        danger
        onClose={() => setCancelTargetId(null)}
        onConfirm={doCancel}
      />

      {/* Post Invoice Confirm */}
      <ConfirmDialog
        open={!!postTargetId}
        title="ترحيل واعتماد الفاتورة الضريبية"
        message="هل تريد ترحيل هذه الفاتورة الضريبية وتوليد قيدها المحاسبي المزدوج وإصدار رمز الاستجابة السريعة (ZATCA)؟"
        confirmText="ترحيل وتوليد القيد"
        onClose={() => setPostTargetId(null)}
        onConfirm={confirmPost}
      />

      {/* Repair Missing Journal Confirm */}
      <ConfirmDialog
        open={!!repairTargetId}
        title="توليد القيد المحاسبي للفاتورة"
        message="هذه الفاتورة مرحّلة بدون قيد يومية؛ هل تريد توليد قيدها المحاسبي الآن لضمان ظهور إيراداتها وضريبتها في القوائم؟"
        confirmText="توليد القيد الآن"
        onClose={() => setRepairTargetId(null)}
        onConfirm={confirmRepair}
      />

      {/* Direct Receipt Collection Modal */}
      {payTargetInv && (
        <TreasuryPaymentModal
          open={!!payTargetInv}
          mode="RECEIPT"
          invoiceId={payTargetInv.id}
          invoiceNo={payTargetInv.invoiceNo}
          partyName={payTargetInv.clientName || 'العميل'}
          totalAmount={Number(payTargetInv.totalAmount || 0)}
          paidAmount={Number(payTargetInv.paidAmount || 0)}
          currencyCode={payTargetInv.currencyCode || 'SAR'}
          onClose={() => setPayTargetInv(null)}
          onSuccess={() => {
            setPayTargetInv(null);
            qc.invalidateQueries({ queryKey: ['/invoices'] });
          }}
        />
      )}
    </div>
  );
}

// ============================================================================
// Auto-Generate Invoices Modal
// ============================================================================
function AutoGenerateInvoicesModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const toast = useToast();
  const [periodId, setPeriodId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [autoPost, setAutoPost] = useState(true);
  const [busy, setBusy] = useState(false);
  const periods = usePeriods(open);

  const selectedPeriod = useMemo(
    () => (periods.data ?? []).find((p) => p.id === periodId),
    [periods.data, periodId]
  );

  const projects = useQuery({
    queryKey: ['ref', '/projects', undefined],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: () => api.get<Page<any>>('/projects', { pageSize: 200 }),
  });

  const projectOptions = useMemo(() => {
    const list = Array.isArray(projects.data) ? projects.data : (projects.data?.data ?? []);
    return list.map((p: any) => ({ value: p.id, label: `${p.code} — ${p.nameAr}` }));
  }, [projects.data]);

  const handleGenerate = async () => {
    if (busy) return;
    if (!periodId) {
      toast.error(new Error('يرجى اختيار الفترة المالية أولاً'));
      return;
    }
    setBusy(true);
    try {
      const res: any = await api.post('/invoices/auto-generate', {
        fiscalPeriodId: periodId,
        projectId: projectId || undefined,
        issueDate: issueDate || undefined,
        autoPost,
      });

      if (res.count > 0) {
        toast.success(
          `تم توليد ${res.count} فاتورة ضريبية بنجاح بإجمالي ${money(res.totalAmount)}!`
        );
        onSuccess();
        onClose();
      } else {
        toast.info('لم يتم العثور على مشاريع جاهزة للفوترة في هذه الفترة المحددة.');
      }
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      dirty={Boolean(projectId)}
      saving={busy}
      onSaveShortcut={handleGenerate}
      title="توليد فواتير المشاريع تلقائياً من محرك الإيرادات"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
          <button
            type="button"
            className="btn-primary bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5"
            onClick={handleGenerate}
            disabled={busy || !periodId}
          >
            <Sparkles className="size-3.5" />
            {busy ? 'جارٍ التوليد والربط...' : 'بدء توليد الفواتير'}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 p-3.5 text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2.5">
          <Sparkles className="size-5 shrink-0 text-emerald-600 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">دورة الفوترة الآلية للمشاريع:</p>
            <p>
              يقوم النظام بجلب خطوط الإيراد المعتمدة للموظفين والمبرمجين (وفق أيام العمل أو نسبة التخصيص وأسعار الخدمات)، وتجميعها آلياً لكل عميل ومشروع، وإصدار فواتير ضريبية مفصلة بالبنود مع حساب ضريبة القيمة المضافة 15% وإنشاء شفرة الاستجابة السريعة لهيئة الزكاة ZATCA.
            </p>
          </div>
        </div>

        <FormSection title="إعدادات دورة الفوترة الآلية" columns={3}>
          <Field label="الفترة المالية المعتمدة للفوترة" required>
            <PeriodSelect value={periodId} onChange={setPeriodId} className="w-full" />
          </Field>

          <Field label="المشروع (اختياري)">
            <SearchableSelect
              options={projectOptions}
              loading={projects.isLoading}
              value={projectId}
              onChange={setProjectId}
              placeholder="جميع المشاريع والعملاء"
            />
          </Field>

          <Field label="تاريخ إصدار الفواتير">
            <input
              type="date"
              dir="ltr"
              className="input w-full font-mono"
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
            />
          </Field>
        </FormSection>

        {selectedPeriod && selectedPeriod.status === 'CLOSED' && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 p-3 text-xs text-amber-800 dark:text-amber-200">
            ⚠️ <strong>تنبيه مالي:</strong> الفترة المالية ({selectedPeriod.name}) مقفلة رسمياً؛ سيتم إنشاء الفاتورة بحالة <strong>مسودة (DRAFT)</strong> حفاظاً على توازن الفترات المحاسبية، ويمكن ترحيلها عند فتح الفترة أو اختيار فترة مفتوحة (مثل نوفمبر 2026).
          </div>
        )}

        <label className="flex items-center gap-2.5 cursor-pointer rounded-xl border border-slate-200/80 dark:border-slate-800 p-3 bg-slate-50/70 dark:bg-slate-900/50">
          <input
            type="checkbox"
            className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
            checked={autoPost}
            onChange={(e) => setAutoPost(e.target.checked)}
          />
          <span className="font-medium text-slate-800 dark:text-slate-200 text-xs">
            ترحيل الفواتير فوراً واعتماد تشفير هيئة الزكاة وإنشاء القيود المحاسبية تلقائياً (للفترات المفتوحة)
          </span>
        </label>
      </div>
    </Modal>
  );
}

// ============================================================================
// Tech Track Presets & Software Engineering Service Definitions
// ============================================================================
const TECH_TRACK_PRESETS = [
  {
    track: 'تطوير Full-Stack',
    badgeColor: 'blue',
    icon: '💻',
    defaultDesc: 'تطوير واجهات المستخدم التفاعلية وربطها بالواجهات الخلفية وقواعد البيانات',
    defaultBasis: 'HOURS' as const,
    defaultRate: 250,
  },
  {
    track: 'تطوير Backend & APIs',
    badgeColor: 'emerald',
    icon: '⚡',
    defaultDesc: 'بناء وتأمين واجهات برمجة التطبيقات REST/GraphQL وهندسة قواعد البيانات والخدمات السحابية',
    defaultBasis: 'HOURS' as const,
    defaultRate: 260,
  },
  {
    track: 'هندسة Frontend & UI/UX',
    badgeColor: 'indigo',
    icon: '🌐',
    defaultDesc: 'تصميم وبناء شاشات النظام التفاعلية المتجاوبة والأنيميشن وتحسين الأداء وSEO',
    defaultBasis: 'HOURS' as const,
    defaultRate: 230,
  },
  {
    track: 'هندسة سحاب DevOps & Infra',
    badgeColor: 'purple',
    icon: '☁️',
    defaultDesc: 'إعداد خطوط النشر المؤتمتة CI/CD، إدارة خوادم Docker/Kubernetes وتأمين الشبكات والمراقبة',
    defaultBasis: 'HOURS' as const,
    defaultRate: 280,
  },
  {
    track: 'تطبيقات الجوال Mobile Apps',
    badgeColor: 'amber',
    icon: '📱',
    defaultDesc: 'برمجة وبناء تطبيقات الهواتف الذكية (iOS / Android / Flutter) والمزامنة الحية',
    defaultBasis: 'HOURS' as const,
    defaultRate: 240,
  },
  {
    track: 'ذكاء اصطناعي وهندسة بيانات AI',
    badgeColor: 'rose',
    icon: '🤖',
    defaultDesc: 'دمج نماذج الذكاء الاصطناعي وبناء خطوط معالجة وتدقيق وتحليل البيانات الضخمة',
    defaultBasis: 'HOURS' as const,
    defaultRate: 300,
  },
  {
    track: 'ضمان جودة وأتمتة QA Testing',
    badgeColor: 'cyan',
    icon: '🧪',
    defaultDesc: 'إعداد سيناريوهات اختبارات الأتمتة الشاملة E2E واختبارات الأمان واختبار الضغط والأداء',
    defaultBasis: 'HOURS' as const,
    defaultRate: 200,
  },
];

interface SoftwareLineItem {
  employeeId?: string;
  employeeCode?: string;
  employeeName?: string;
  positionTitle?: string;
  track: string;
  description: string;
  pricingBasis: 'HOURS' | 'DAYS' | 'MONTH' | 'FIXED';
  units: number;
  unitPrice: number;
  discountPct: number;
  vatRate: number;
}

// ============================================================================
// Create Manual Invoice Modal - Expanded Software Engineering Canvas
// ============================================================================
function CreateInvoiceModal({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const toast = useToast();
  const [clientId, setClientId] = useState('');
  const [projectId, setProjectId] = useState('');
  const [costCenterId, setCostCenterId] = useState('');
  const [revenueAccountId, setRevenueAccountId] = useState('');
  const [periodId, setPeriodId] = useState('');
  const [invoiceType, setInvoiceType] = useState<'TAX_INVOICE' | 'SIMPLIFIED'>('TAX_INVOICE');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState('');
  const [currencyCode, setCurrencyCode] = useState('SAR');
  const [notes, setNotes] = useState('شروط السداد: التحويل البنكي خلال 30 يوماً من تاريخ استلام الفاتورة الضريبية.');
  const [busy, setBusy] = useState(false);

  const [lines, setLines] = useState<SoftwareLineItem[]>([
    {
      track: 'تطوير Full-Stack',
      description: 'تطوير وبناء الميزات البرمجية للواجهات الأمامية والخلفية للنظام',
      pricingBasis: 'HOURS',
      units: 160,
      unitPrice: 250,
      discountPct: 0,
      vatRate: 15,
    },
  ]);

  const clients = useQuery({
    queryKey: ['ref', '/clients', undefined],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: () => api.get<Page<any>>('/clients', { pageSize: 200 }),
  });

  const projects = useQuery({
    queryKey: ['ref', '/projects', undefined],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: () => api.get<Page<any>>('/projects', { pageSize: 200 }),
  });

  const employees = useQuery({
    queryKey: ['ref', '/employees', undefined],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: () => api.get<Page<any>>('/employees', { pageSize: 200 }),
  });

  const costCentersQ = useQuery({
    queryKey: ['ref', '/cost-centers', undefined],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: () => api.get<Page<any>>('/cost-centers', { pageSize: 200 }),
  });

  const clientList = useMemo(
    () => (Array.isArray(clients.data) ? clients.data : (clients.data?.data ?? [])),
    [clients.data]
  );
  const revenueAccountsQ = useQuery({
    queryKey: ['accounts', 'revenue-posting'],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: () => api.get<any>('/accounts', { postingOnly: 'true' }),
  });
  const revenueAccountOptions = useMemo(
    () =>
      (Array.isArray(revenueAccountsQ.data) ? revenueAccountsQ.data : (revenueAccountsQ.data?.data ?? []))
        .filter((a: any) => a.isPosting !== false && a.isActive !== false && /REVENUE|INCOME/i.test(String(a.accountClass || '')))
        .map((a: any) => ({ value: a.id, label: `${a.code} — ${a.nameAr}` })),
    [revenueAccountsQ.data]
  );
  const projectList = useMemo(
    () => (Array.isArray(projects.data) ? projects.data : (projects.data?.data ?? [])),
    [projects.data]
  );
  const employeeList = useMemo(
    () => (Array.isArray(employees.data) ? employees.data : (employees.data?.data ?? [])),
    [employees.data]
  );
  const costCenterOptions = useMemo(
    () =>
      (Array.isArray(costCentersQ.data) ? costCentersQ.data : (costCentersQ.data?.data ?? [])).map((cc: any) => ({
        value: cc.id,
        label: `${cc.code} — ${cc.nameAr}`,
      })),
    [costCentersQ.data]
  );

  const clientOptions = useMemo(
    () =>
      clientList.map((c: any) => ({
        value: c.id,
        label: c.nameAr,
        subLabel: c.vatNumber ? `ضريبي: ${c.vatNumber}` : undefined,
      })),
    [clientList]
  );
  const projectOptions = useMemo(
    () => projectList.map((p: any) => ({ value: p.id, label: `${p.code} — ${p.nameAr}` })),
    [projectList]
  );
  const employeeOptions = useMemo(
    () =>
      employeeList.map((emp: any) => ({
        value: emp.id,
        label: `[${emp.code}] ${emp.fullNameAr || emp.fullNameEn}`,
      })),
    [employeeList]
  );

  const addLine = () => {
    setLines((prev) => [
      ...prev,
      {
        track: 'تطوير Full-Stack',
        description: '',
        pricingBasis: 'HOURS',
        units: 40,
        unitPrice: 250,
        discountPct: 0,
        vatRate: 15,
      },
    ]);
  };

  const addPresetLine = (preset: (typeof TECH_TRACK_PRESETS)[0]) => {
    setLines((prev) => [
      ...prev,
      {
        track: preset.track,
        description: preset.defaultDesc,
        pricingBasis: preset.defaultBasis,
        units: 160,
        unitPrice: preset.defaultRate,
        discountPct: 0,
        vatRate: 15,
      },
    ]);
    toast.success(`تمت إضافة بند: ${preset.track}`);
  };

  const removeLine = (idx: number) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((_, i) => i !== idx));
  };

  const updateLine = (idx: number, patch: Partial<SoftwareLineItem>) => {
    setLines((prev) =>
      prev.map((l, i) => {
        if (i !== idx) return l;
        const next = { ...l, ...patch };

        // If employee selected, set employee name and code
        if (patch.employeeId !== undefined) {
          const emp = employeeList.find((e) => e.id === patch.employeeId);
          if (emp) {
            next.employeeName = emp.fullNameAr || emp.fullNameEn;
            next.employeeCode = emp.code;
            if (emp.positionTitle) {
              next.positionTitle = emp.positionTitle;
            }
          } else {
            next.employeeName = undefined;
            next.employeeCode = undefined;
            next.positionTitle = undefined;
          }
        }
        return next;
      }),
    );
  };

  // Live Calculations — rounded per line (same rule as the engine / ZATCA) so the preview equals the saved invoice
  const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
  const lineCalc = lines.map((l) => {
    const gross = r2((Number(l.units) || 0) * (Number(l.unitPrice) || 0));
    const disc = r2(gross * ((Number(l.discountPct) || 0) / 100));
    const net = r2(gross - disc);
    const vat = r2(net * (Number(l.vatRate ?? 15) / 100));
    return { disc, net, vat };
  });
  const totalUnits = lines.reduce((acc, l) => acc + (Number(l.units) || 0), 0);
  const subtotal = r2(lineCalc.reduce((acc, x) => acc + x.net, 0));
  const totalDiscount = r2(lineCalc.reduce((acc, x) => acc + x.disc, 0));
  const vatAmount = r2(lineCalc.reduce((acc, x) => acc + x.vat, 0));
  const totalAmount = r2(subtotal + vatAmount);

  const selectedClient = clientList.find((c: any) => c.id === clientId);
  const clientHasVat = Boolean(String(selectedClient?.taxNumber || selectedClient?.vatNumber || '').trim());
  const missingBuyerVat = invoiceType === 'TAX_INVOICE' && Boolean(clientId) && !clientHasVat;

  const handleSubmit = async (postNow: boolean) => {
    if (!clientId) {
      toast.error(new Error('يرجى اختيار العميل لإصدار الفاتورة'));
      return;
    }
    if (missingBuyerVat) {
      toast.error(new Error('العميل المختار بلا رقم ضريبي؛ أضف الرقم الضريبي في بطاقة العميل أو اختر "فاتورة ضريبية مبسطة (B2C)"'));
      return;
    }
    if (!periodId) {
      toast.error(new Error('يرجى تحديد الفترة المالية المحاسبية'));
      return;
    }
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.description.trim() && !l.track) {
        toast.error(new Error(`يرجى كتابة وصف أو تحديد مسار للخدمة في البند رقم ${i + 1}`));
        return;
      }
      if (l.units <= 0 || l.unitPrice < 0) {
        toast.error(new Error(`الوحدات / الساعات وسعر الوحدة يجب أن تكون أرقاماً موجبة (البند ${i + 1})`));
        return;
      }
    }

    setBusy(true);
    try {
      const created: any = await api.post('/invoices', {
        invoiceType,
        invoiceSubType: invoiceType === 'SIMPLIFIED' ? 'SIMPLIFIED' : 'STANDARD',
        status: postNow ? 'POSTED' : 'DRAFT',
        clientId,
        projectId: projectId || undefined,
        costCenterId: costCenterId || undefined,
        fiscalPeriodId: periodId,
        issueDate,
        dueDate: dueDate || undefined,
        currencyCode,
        notes: notes || undefined,
        lines: lines.map((l) => {
          const basisLabel =
            l.pricingBasis === 'HOURS'
              ? `${l.units} ساعة`
              : l.pricingBasis === 'DAYS'
              ? `${l.units} يوم`
              : l.pricingBasis === 'MONTH'
              ? `تفرغ شهري ${l.units} شهر`
              : 'مهمة برمجية محددة';

          const trackPrefix = l.track ? `[${l.track}]` : '';
          const devPart = l.employeeName ? `المبرمج: ${l.employeeName} (${l.employeeCode || ''})` : '';
          const fullDesc = [trackPrefix, devPart, l.description, `[${basisLabel}]`]
            .filter(Boolean)
            .join(' | ');

          return {
            employeeId: l.employeeId || undefined,
            description: fullDesc || l.description || 'خدمات برمجية واستشارية',
            quantity: l.units,
            unitPrice: l.unitPrice,
            discountPct: l.discountPct,
            vatRate: l.vatRate,
            revenueAccountId: revenueAccountId || undefined,
          };
        }),
      });

      toast.success(
        postNow
          ? `تم ترحيل الفاتورة ${created?.invoiceNo || ''} وتوليد قيدها المحاسبي`
          : `تم حفظ الفاتورة ${created?.invoiceNo || ''} كمسودة — راجعها ثم اضغط "ترحيل" لتوليد القيد`,
      );
      onSuccess();
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      dirty={Boolean(clientId || projectId || lines.length > 1 || lines[0]?.employeeId)}
      saving={busy}
      onSaveShortcut={() => handleSubmit(false)}
      title="إنشاء فاتورة ضريبية للخدمات البرمجية وتأجير الكفاءات (ZATCA Tax Invoice)"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3 w-full">
          <div className="text-xs text-slate-500 hidden sm:block">
            <span>المجموع الكلي: </span>
            <strong className="text-emerald-700 dark:text-emerald-400 font-mono text-sm">
              {money(totalAmount)} {currencyCode}
            </strong>
            <span className="text-slate-400 ms-2">({tafqeetArabic(totalAmount, currencyCode)})</span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
              إلغاء
            </button>
            <button
              type="button"
              className="btn-secondary flex items-center gap-2"
              onClick={() => handleSubmit(false)}
              disabled={busy}
              title="يحفظ الفاتورة كمسودة دون أي قيد محاسبي، لتراجعها ثم ترحّلها"
            >
              <Save className="size-4" />
              حفظ كمسودة
            </button>
            <button
              type="button"
              className="btn-primary bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-2"
              onClick={() => handleSubmit(true)}
              disabled={busy}
              title="يحفظ الفاتورة ويرحّلها فوراً مع توليد القيد المحاسبي"
            >
              <Save className="size-4" />
              {busy ? 'جارٍ الحفظ وتوليد ZATCA...' : 'حفظ وترحيل'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-5 text-sm">
        {/* Banner Alert */}
        <div className="rounded-xl bg-gradient-to-r from-emerald-50 via-teal-50 to-slate-50 dark:from-emerald-950/40 dark:via-teal-950/30 dark:to-slate-900 border border-emerald-200 dark:border-emerald-800 p-4 flex flex-wrap items-center justify-between gap-3 shadow-sm">
          <div className="flex items-center gap-3">
            <div className="size-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow">
              <Code2 className="size-5" />
            </div>
            <div>
              <h4 className="font-bold text-slate-900 dark:text-slate-100 text-sm">
                نظام فوترة الكفاءات البرمجية والحلول الرقمية
              </h4>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                تسجيل ساعات وأيام عمل المطورين، تخصيص نسب العمل لكل مشروع، وحساب ضريبة القيمة المضافة 15% وتشفير هيئة الزكاة تلقائياً.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 px-2.5 py-1 rounded-full font-semibold border border-emerald-300 dark:border-emerald-700 flex items-center gap-1">
              <ShieldCheck className="size-3.5" /> جاهزية الربط مع ZATCA
            </span>
          </div>
        </div>

        {/* Section 1: Parties & Contract Details */}
        <div className="card p-4 bg-slate-50/60 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 space-y-4">
          <div className="flex items-center gap-2 font-bold text-xs text-slate-700 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700 pb-2">
            <Building2 className="size-4 text-emerald-600" />
            بيانات العميل والمشروع والفترة المالية
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Field label="العميل / المشتري (Buyer)" required>
              <SearchableSelect
                options={clientOptions}
                loading={clients.isLoading}
                value={clientId}
                onChange={setClientId}
                placeholder="— ابحث واختر العميل —"
                clearable={false}
                autoFocus
              />
            </Field>

            <Field label="المشروع المرتبط (Project)">
              <SearchableSelect
                options={projectOptions}
                loading={projects.isLoading}
                value={projectId}
                onChange={setProjectId}
                placeholder="خدمات عامة غير مرتبطة بمشروع"
              />
            </Field>

            <Field label="الفترة المالية المحاسبية" required>
              <PeriodSelect value={periodId} onChange={setPeriodId} className="w-full" />
            </Field>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-5 gap-3 pt-1">
            <Field label="مركز التكلفة (التحليل المالي)">
              <SearchableSelect
                options={costCenterOptions}
                loading={costCentersQ.isLoading}
                value={costCenterId}
                onChange={setCostCenterId}
                placeholder="تلقائي من المشروع"
              />
            </Field>
            <Field label="نوع الفاتورة الضريبية" required>
              <SearchableSelect
                clearable={false}
                value={invoiceType}
                onChange={(v) => setInvoiceType((v || 'TAX_INVOICE') as any)}
                options={[
                  { value: 'TAX_INVOICE', label: 'فاتورة ضريبية قياسية (B2B الشركات والمؤسسات)' },
                  { value: 'SIMPLIFIED', label: 'فاتورة ضريبية مبسطة (B2C الأفراد)' },
                ]}
              />
            </Field>

            <Field label="العملة الرسمية" required>
              <SearchableSelect
                clearable={false}
                value={currencyCode}
                onChange={(v) => setCurrencyCode(v || 'SAR')}
                options={[
                  { value: 'SAR', label: 'SAR - ريال سعودي (الأساس)' },
                  { value: 'USD', label: 'USD - دولار أمريكي' },
                  { value: 'EUR', label: 'EUR - يورو أوروبي' },
                  { value: 'EGP', label: 'EGP - جنيه مصري' },
                ]}
              />
            </Field>

            <Field label="تاريخ الإصدار والتوريد">
              <input
                type="date"
                className="input w-full font-mono"
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
              />
            </Field>

            <Field label="تاريخ الاستحقاق">
              <input
                type="date"
                className="input w-full font-mono"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </Field>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
            <Field label="حساب الإيراد (يُطبّق على كل البنود)">
              <SearchableSelect
                options={revenueAccountOptions}
                loading={revenueAccountsQ.isLoading}
                value={revenueAccountId}
                onChange={setRevenueAccountId}
                placeholder="الافتراضي من إعدادات الحسابات (قواعد الترحيل)"
              />
            </Field>
            {missingBuyerVat && (
              <div className="md:col-span-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200">
                العميل المختار لا يملك رقماً ضريبياً. الفاتورة الضريبية القياسية (B2B) تتطلب الرقم الضريبي للمشتري؛ أضفه في بطاقة العميل أو اختر «فاتورة ضريبية مبسطة (B2C)».
              </div>
            )}
          </div>
        </div>

        {/* Section 2: Quick Tech Presets */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="font-bold text-xs text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Terminal className="size-4 text-emerald-600" />
              إضافة سريعة لمسارات برمجية متخصصة (Software Engineering Tracks):
            </span>
            <span className="text-[11px] text-slate-400">انقر لإضافة بند مسبق الإعداد للجدول</span>
          </div>

          <div className="flex flex-wrap gap-2">
            {TECH_TRACK_PRESETS.map((p) => (
              <button
                key={p.track}
                type="button"
                onClick={() => addPresetLine(p)}
                className="btn-secondary h-8 px-2.5 text-xs flex items-center gap-1.5 border-dashed border-emerald-300 dark:border-emerald-800 hover:border-emerald-500 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 transition"
              >
                <span>{p.icon}</span>
                <span className="font-medium">{p.track}</span>
                <Plus className="size-3 text-emerald-600" />
              </button>
            ))}
          </div>
        </div>

        {/* Section 3: Engineering Services Lines Table */}
        <div className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
            <div>
              <span className="font-bold text-sm text-slate-800 dark:text-slate-200 flex items-center gap-2">
                <Cpu className="size-4 text-emerald-600" />
                تفاصيل بنود الخدمات البرمجية وساعات المهندسين (Line Items)
              </span>
              <p className="text-xs text-slate-500">
                حدد المهندس أو المبرمج، نوع الخدمة، أساس الاحتساب وسعر الوحدة والخصم.
              </p>
            </div>
            <button
              type="button"
              className="btn-primary bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-8 px-3 flex items-center gap-1.5 shadow-sm"
              onClick={addLine}
            >
              <Plus className="size-3.5" /> إضافة بند برمجي مخصص
            </button>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto shadow-xs">
            <table className="table w-full min-w-[1500px] text-xs [&_td]:px-2 [&_th]:px-2">
              <thead className="bg-slate-100/80 dark:bg-slate-800">
                <tr>
                  <th style={{ width: '22%' }}>المبرمج / المهندس التقني</th>
                  <th style={{ width: '18%' }}>المسار البرمجي</th>
                  <th style={{ width: '20%', minWidth: 220 }}>الوصف الفني للمهمة</th>
                  <th style={{ width: '10%' }} className="text-center">أساس الاحتساب</th>
                  <th style={{ width: '7%', minWidth: 90 }} className="text-center">الوقت/الكمية</th>
                  <th style={{ width: '9%', minWidth: 110 }} className="text-end">سعر الوحدة</th>
                  <th style={{ width: '5%', minWidth: 80 }} className="text-center">الخصم %</th>
                  <th style={{ width: '4%', minWidth: 70 }} className="text-center">الضريبة</th>
                  <th style={{ width: '10%', minWidth: 120 }} className="text-end">الإجمالي</th>
                  <th style={{ width: '3%' }}></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {lines.map((line, idx) => {
                  const gross = (line.units || 0) * (line.unitPrice || 0);
                  const net = gross * (1 - (line.discountPct || 0) / 100);
                  const vat = net * ((line.vatRate || 15) / 100);
                  const lineTotal = net + vat;

                  return (
                    <tr key={idx} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      {/* Developer Selector */}
                      <td>
                        <div className="space-y-1 min-w-[200px]">
                          <SearchableSelect
                            options={employeeOptions}
                            loading={employees.isLoading}
                            value={line.employeeId || ''}
                            onChange={(val) => updateLine(idx, { employeeId: val || undefined })}
                            placeholder="مهندس / مطور خارجي"
                          />
                          {line.employeeName && (
                            <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1">
                              <User className="size-3" /> {line.employeeName}
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Technical Track */}
                      <td className="min-w-[165px]">
                        <SearchableSelect
                          clearable={false}
                          value={line.track}
                          onChange={(val) => updateLine(idx, { track: val || 'تطوير Full-Stack' })}
                          options={[
                            { value: 'تطوير Full-Stack', label: '💻 تطوير Full-Stack' },
                            { value: 'تطوير Backend & APIs', label: '⚡ تطوير Backend & APIs' },
                            { value: 'هندسة Frontend', label: '🌐 هندسة Frontend & React' },
                            { value: 'هندسة سحاب DevOps', label: '☁️ هندسة سحاب DevOps & Infra' },
                            { value: 'تطبيقات هواتف Mobile', label: '📱 تطبيقات الهواتف Mobile' },
                            { value: 'ذكاء اصطناعي وبيانات AI', label: '🤖 ذكاء اصطناعي وهندسة بيانات' },
                            { value: 'ضمان جودة وأتمتة QA', label: '🧪 ضمان جودة وأتمتة QA' },
                            { value: 'استشارات معمارية وتأمين', label: '🔒 استشارات معمارية وتأمين' },
                            { value: 'خدمات برمجية عامة', label: '⚙️ خدمات برمجية عامة' },
                          ]}
                        />
                      </td>

                      {/* Detailed Description */}
                      <td>
                        <input
                          type="text"
                          className="input w-full text-xs py-1"
                          placeholder="مثال: تطوير واجهات الدفع الإلكتروني وتأمين الـ APIs..."
                          value={line.description}
                          onChange={(e) => updateLine(idx, { description: e.target.value })}
                        />
                      </td>

                      {/* Basis */}
                      <td className="min-w-[140px]">
                        <SearchableSelect
                          clearable={false}
                          value={line.pricingBasis}
                          onChange={(val) => updateLine(idx, { pricingBasis: (val || 'DAYS') as any })}
                          options={[
                            { value: 'HOURS', label: 'ساعات عمل (Hourly)' },
                            { value: 'DAYS', label: 'أيام عمل (Daily)' },
                            { value: 'MONTH', label: 'تفرغ شهري (Monthly)' },
                            { value: 'FIXED', label: 'مهمة محددة (Milestone)' },
                          ]}
                        />
                      </td>

                      {/* Quantity / Units */}
                      <td>
                        <input
                          type="number"
                          step="0.5"
                          min="0.1"
                          className="input w-full text-xs py-1 text-center font-mono font-bold"
                          value={line.units}
                          onChange={(e) => updateLine(idx, { units: parseFloat(e.target.value) || 0 })}
                        />
                      </td>

                      {/* Unit Price */}
                      <td>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          className="input w-full text-xs py-1 text-end font-mono font-medium"
                          value={line.unitPrice}
                          onChange={(e) => updateLine(idx, { unitPrice: parseFloat(e.target.value) || 0 })}
                        />
                      </td>

                      {/* Discount % */}
                      <td>
                        <input
                          type="number"
                          step="0.5"
                          min="0"
                          max="100"
                          className="input w-full text-xs py-1 text-center font-mono"
                          value={line.discountPct}
                          onChange={(e) => updateLine(idx, { discountPct: parseFloat(e.target.value) || 0 })}
                        />
                      </td>

                      {/* VAT % */}
                      <td className="text-center font-mono font-medium text-slate-500">
                        15%
                      </td>

                      {/* Line Total */}
                      <td className="text-end font-mono font-bold text-emerald-800 dark:text-emerald-300">
                        {money(lineTotal)}
                      </td>

                      {/* Delete */}
                      <td className="text-center">
                        <button
                          type="button"
                          className="text-slate-400 hover:text-rose-600 p-1 transition"
                          onClick={() => removeLine(idx)}
                          disabled={lines.length <= 1}
                          title="حذف هذا البند"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 4: Live Summary & Tafqeet */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
          {/* Notes & Bank Transfer terms */}
          <div className="space-y-3">
            <Field label="شروط الدفع وبيانات التحويل البنكي المعتمدة">
              <textarea
                className="input w-full h-24 py-2 text-xs leading-relaxed"
                placeholder="شروط الدفع، رقم الحساب أو الآيبان، شروط التوريد والتسليم..."
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>

            {/* Tafqeet Preview Card */}
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-3.5 space-y-1.5 text-xs">
              <div className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                <FileCheck2 className="size-4 text-emerald-600" />
                المبلغ الإجمالي كتابة (Tafqeet):
              </div>
              <div className="text-slate-800 dark:text-slate-200 font-medium">
                <strong>بالعربية: </strong> {tafqeetArabic(totalAmount, currencyCode)}
              </div>
              <div className="text-slate-600 dark:text-slate-400 text-[11px] font-sans">
                <strong>In Words: </strong> {tafqeetEnglish(totalAmount, currencyCode)}
              </div>
            </div>
          </div>

          {/* Totals Table */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs shadow-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>إجمالي ساعات / أيام العمل:</span>
              <span className="font-mono font-bold text-slate-900 dark:text-slate-100">
                {totalUnits.toFixed(2)} وحدة
              </span>
            </div>
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>المجموع الفرعي (غير شامل الضريبة):</span>
              <span className="font-mono font-medium">{money(subtotal + totalDiscount)} {currencyCode}</span>
            </div>
            {totalDiscount > 0 && (
              <div className="flex justify-between text-rose-600">
                <span>إجمالي الخصم التجاري:</span>
                <span className="font-mono font-medium">-{money(totalDiscount)} {currencyCode}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>المبلغ الخاضع للضريبة (Net Taxable):</span>
              <span className="font-mono font-medium">{money(subtotal)} {currencyCode}</span>
            </div>
            <div className="flex justify-between text-amber-700 dark:text-amber-400 font-semibold">
              <span>ضريبة القيمة المضافة (15%):</span>
              <span className="font-mono">{money(vatAmount)} {currencyCode}</span>
            </div>
            <div className="pt-2 border-t border-slate-300 dark:border-slate-700 flex justify-between font-black text-base text-slate-900 dark:text-slate-100">
              <span>المجموع الكلي المستحق:</span>
              <span className="font-mono text-emerald-700 dark:text-emerald-400">
                {money(totalAmount)} {currencyCode}
              </span>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ============================================================================
// Invoice Detail & Official Saudi ZATCA Tax Invoice Printable Page
// ============================================================================
export function InvoiceDetailPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const toast = useToast();

  const [cancelOpen, setCancelOpen] = useState(false);
  const [creditNoteOpen, setCreditNoteOpen] = useState(false);
  const [debitNoteOpen, setDebitNoteOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [sendingZatca, setSendingZatca] = useState(false);
  const [copiedIban, setCopiedIban] = useState(false);
  const [printMode, setPrintMode] = useState<'A4' | 'THERMAL_80MM'>('A4');

  const invoice = useQuery({
    queryKey: ['/invoices', id],
    queryFn: () => api.get<InvoiceDetail>(`/invoices/${id}`),
    enabled: !!id,
  });

  const inv = invoice.data;

  const doPost = async () => {
    if (!inv || !confirm('ترحيل هذه الفاتورة وتثبيت القيد المحاسبي؟ (سيتم إرسالها لهيئة الزكاة تلقائياً إذا كان الإرسال التلقائي مفعلاً أو يمكنك إرسالها يدوياً بعد الترحيل)')) return;
    try {
      await api.post(`/invoices/${inv.id}/post`);
      toast.success('تم ترحيل الفاتورة وتوليد القيد المحاسبي');
      qc.invalidateQueries({ queryKey: ['/invoices', id] });
      qc.invalidateQueries({ queryKey: ['zatca-status'] });
    } catch (e) {
      toast.error(e);
    }
  };

  const doTransmitZatca = async () => {
    if (!inv) return;
    setSendingZatca(true);
    try {
      const res: any = await api.post(`/zatca/invoices/${inv.id}/transmit`, {});
      if (res.success) {
        toast.success(`تم اعتماد الفاتورة لدى هيئة الزكاة بحالة (${res.zatcaStatus})`);
      } else {
        toast.error(new Error(res.responseMessage || 'رفضت هيئة الزكاة الفاتورة — راجع ملف ZATCA'));
      }
      qc.invalidateQueries({ queryKey: ['/invoices', id] });
      qc.invalidateQueries({ queryKey: ['zatca-status'] });
      qc.invalidateQueries({ queryKey: ['zatca-invoices'] });
    } catch (e) {
      toast.error(e);
    } finally {
      setSendingZatca(false);
    }
  };

  const doRepair = async () => {
    if (!inv || !confirm('هذه الفاتورة مرحّلة بلا قيد محاسبي. توليد القيد الآن؟')) return;
    try {
      await api.post(`/invoices/${inv.id}/repair-journal`);
      toast.success('تم توليد القيد المحاسبي للفاتورة');
      qc.invalidateQueries({ queryKey: ['/invoices', id] });
    } catch (e) {
      toast.error(e);
    }
  };

  const doCancel = async (reason: string) => {
    if (!inv) return;
    try {
      await api.post(`/invoices/${inv.id}/cancel`, { reason });
      toast.success('تم إلغاء الفاتورة وعكس القيد بنجاح');
      qc.invalidateQueries({ queryKey: ['/invoices', id] });
      setCancelOpen(false);
    } catch (e) {
      toast.error(e);
    }
  };

  const copyIban = (ibanStr: string) => {
    navigator.clipboard.writeText(ibanStr);
    setCopiedIban(true);
    toast.success('تم نسخ رقم الآيبان إلى الحافظة');
    setTimeout(() => setCopiedIban(false), 2500);
  };

  if (invoice.isLoading) return <Loading />;
  if (invoice.isError || !inv) return <ErrorState error={invoice.error} />;

  const isCreditNote = inv.invoiceType === 'CREDIT_NOTE';

  return (
    <div className="space-y-6">
      {/* Non-printed Executive Action Bar */}
      <div className="print:hidden flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 rounded-2xl shadow-sm">
        <div className="flex items-center gap-3">
          <Link
            to="/sal/invoices"
            className="btn-ghost flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900"
          >
            <ArrowRight className="size-4" /> العودة للقائمة
          </Link>
          <div className="h-5 w-px bg-slate-200 dark:bg-slate-700" />
          <div className="flex items-center gap-2">
            <span className="font-bold text-lg text-slate-900 dark:text-slate-100 font-mono">
              {inv.invoiceNo}
            </span>
            <Badge
              color={
                inv.status === 'POSTED' ? 'green' : inv.status === 'CANCELLED' ? 'red' : 'slate'
              }
            >
              {inv.status === 'POSTED' ? 'مرحّلة محاسبياً' : inv.status === 'CANCELLED' ? 'ملغاة' : 'مسودة'}
            </Badge>
            <Badge
              color={
                inv.zatcaStatus === 'CLEARED' || inv.zatcaStatus === 'REPORTED'
                  ? 'green'
                  : inv.zatcaStatus === 'REJECTED'
                    ? 'red'
                    : 'amber'
              }
            >
              ZATCA: {inv.zatcaStatus === 'CLEARED' ? 'مُخلَّصة' : inv.zatcaStatus === 'REPORTED' ? 'مُبلَّغ عنها' : inv.zatcaStatus === 'REJECTED' ? 'مرفوضة' : 'بانتظار الإرسال'}
            </Badge>
            {inv.journalEntryId && (
              <Link
                to={`/acc/journals/${inv.journalEntryId}`}
                className="text-xs text-brand-600 hover:underline font-mono bg-brand-50 dark:bg-brand-950/60 px-2.5 py-1 rounded-lg border border-brand-200 dark:border-brand-800 flex items-center gap-1"
              >
                <FileText className="size-3" /> قيد اليومية: {inv.journalEntryNo}
              </Link>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/zatca/invoices/${inv.id}`}
            className="btn-secondary flex items-center gap-1.5 text-xs border-indigo-200 text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-300"
          >
            <ShieldCheck className="size-3.5" /> ملف ZATCA (7 تبويبات)
          </Link>

          {inv.status === 'POSTED' && !['CLEARED', 'REPORTED'].includes(inv.zatcaStatus || '') && (
            <button
              className="btn-primary bg-teal-600 hover:bg-teal-700 text-white flex items-center gap-1.5 text-xs shadow-sm"
              disabled={sendingZatca}
              onClick={doTransmitZatca}
            >
              <ShieldCheck className="size-3.5" /> {sendingZatca ? 'جارٍ الإرسال للهيئة...' : 'إرسال لهيئة الزكاة (ZATCA)'}
            </button>
          )}

          {inv.status === 'DRAFT' && (
            <button
              className="btn-primary bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 text-xs shadow-sm"
              onClick={doPost}
            >
              <Send className="size-3.5" /> ترحيل الفاتورة وتوليد القيد المحاسبي
            </button>
          )}

          {inv.status === 'POSTED' && !inv.journalEntryId && (
            <button
              className="btn-primary bg-amber-600 hover:bg-amber-700 text-white flex items-center gap-1.5 text-xs shadow-sm"
              onClick={doRepair}
            >
              <RotateCcw className="size-3.5" /> توليد القيد المحاسبي المفقود
            </button>
          )}

          {inv.status === 'POSTED' && !isCreditNote && inv.paymentStatus !== 'PAID' && (
            <button
              className="btn-primary bg-indigo-600 hover:bg-indigo-700 text-white flex items-center gap-1.5 text-xs shadow-sm"
              onClick={() => setPaymentOpen(true)}
            >
              <Wallet className="size-3.5" /> تحصيل دفعة / سند قبض
            </button>
          )}

          {inv.status === 'POSTED' && !isCreditNote && (
            <>
              {(inv as any).creditStatus !== 'FULL' ? (
                <button
                  className="btn-secondary flex items-center gap-1.5 text-xs"
                  onClick={() => setCreditNoteOpen(true)}
                >
                  <RotateCcw className="size-3.5" /> إصدار إشعار دائن (381)
                </button>
              ) : (
                <Badge color="slate">مُخفَّضة بالكامل بإشعارات دائنة</Badge>
              )}
              {(inv as any).creditStatus === 'PARTIAL' && (
                <Badge color="amber">مُخفَّضة جزئياً · {money((inv as any).creditedAmount)}</Badge>
              )}
              <button
                className="btn-secondary flex items-center gap-1.5 text-xs"
                onClick={() => setDebitNoteOpen(true)}
              >
                <Plus className="size-3.5" /> إصدار إشعار مدين (383)
              </button>
            </>
          )}

          {/* Print Format Switcher */}
          <div className="flex items-center rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-0.5 text-xs">
            <button
              type="button"
              className={`px-2.5 py-1 rounded-lg font-semibold transition ${printMode === 'A4' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'}`}
              onClick={() => setPrintMode('A4')}
            >
              A4 معيارية
            </button>
            <button
              type="button"
              className={`px-2.5 py-1 rounded-lg font-semibold transition ${printMode === 'THERMAL_80MM' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'}`}
              onClick={() => setPrintMode('THERMAL_80MM')}
            >
              حراري 80mm
            </button>
          </div>

          <button
            type="button"
            className="btn-secondary flex items-center gap-1.5 text-xs border-indigo-200 text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-300"
            onClick={() => {
              window.dispatchEvent(
                new CustomEvent('idham:element-preview', {
                  detail: {
                    elementId: 'tax-invoice-printable',
                    title: `فاتورة ضريبية - ${inv.invoiceNo}`,
                    subtitle: `${inv.clientName || ''} — ${inv.issueDate}`,
                    filename: `invoice-${inv.invoiceNo}-${inv.issueDate}`,
                    docNo: inv.invoiceNo,
                    pageSize: printMode === 'THERMAL_80MM' ? '80mm' : 'A4',
                    orientation: 'portrait',
                  },
                })
              );
            }}
          >
            <FileText className="size-3.5" /> معاينة قبل الطباعة
          </button>

          <button
            className="btn-primary bg-emerald-700 hover:bg-emerald-800 text-white flex items-center gap-1.5 text-xs shadow-sm"
            onClick={async () => {
              await PrintEngine.print({
                elementId: 'tax-invoice-printable',
                title: `فاتورة ضريبية - ${inv.invoiceNo}`,
                pageSize: printMode === 'THERMAL_80MM' ? '80mm' : 'A4',
                orientation: 'portrait',
              });
            }}
          >
            <Printer className="size-3.5" /> طباعة ({printMode === 'THERMAL_80MM' ? 'إيصال حراري' : 'A4'})
          </button>

          <button
            type="button"
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-rose-600 to-red-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
            onClick={() => {
              window.dispatchEvent(
                new CustomEvent('idham:element-pdf', {
                  detail: {
                    elementId: 'tax-invoice-printable',
                    title: `فاتورة ضريبية - ${inv.invoiceNo}`,
                    filename: `invoice-${inv.invoiceNo}-${inv.issueDate}`,
                    orientation: 'portrait',
                  },
                })
              );
            }}
          >
            <FileText className="size-3.5" /> تصدير PDF مباشر
          </button>

          <button
            className="btn-secondary flex items-center gap-1.5 text-xs border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-300"
            onClick={async () => {
              const ok = await exportInvoiceToExcel(inv);
              if (ok) toast.success('تم تصدير الفاتورة كملف Excel (.xlsx) بنجاح');
            }}
          >
            <FileSpreadsheet className="size-3.5 text-emerald-600" /> تصدير Excel (.xlsx)
          </button>

          {inv.status !== 'CANCELLED' && (
            <button
              className="btn-ghost text-rose-600 hover:bg-rose-50 text-xs"
              onClick={() => setCancelOpen(true)}
            >
              إلغاء الفاتورة
            </button>
          )}
        </div>
      </div>

      {/* Payment Receipts History */}
      {Array.isArray((inv as any).payments) && (inv as any).payments.length > 0 && (
        <div className="print:hidden card p-4 border border-emerald-200 dark:border-emerald-900/50 bg-emerald-50/40 dark:bg-emerald-950/20">
          <div className="flex items-center justify-between mb-2">
            <h4 className="font-bold text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
              <Wallet className="size-3.5 text-emerald-600" /> سجل التحصيلات البنكية وسندات القبض
            </h4>
            <Badge color={inv.paymentStatus === 'PAID' ? 'green' : 'amber'}>
              {inv.paymentStatus === 'PAID' ? 'مسددة بالكامل' : 'مسددة جزئياً'} — المحصّل: {money(inv.paidAmount)}
              {Number((inv as any).creditedAmount || 0) > 0 ? ` (منها إشعارات دائنة ${money((inv as any).creditedAmount)})` : ''}
            </Badge>
          </div>
          <div className="overflow-x-auto">
            <table className="table text-xs">
              <thead><tr><th>التاريخ</th><th>المرجع</th><th>المبلغ</th><th>الحساب</th><th>القيد المحاسبي</th></tr></thead>
              <tbody>
                {(inv as any).payments.map((p: any) => (
                  <tr key={p.id}>
                    <td className="num">{p.paymentDate}</td>
                    <td className="font-mono">{p.reference}</td>
                    <td className="num font-bold text-emerald-700 dark:text-emerald-400">{money(p.amount)}</td>
                    <td className="font-mono">{p.bankGlCode}</td>
                    <td>
                      {p.journalEntryId ? (
                        <JournalLinkBadge entryId={p.journalEntryId} entryNo={p.journalEntryNo} compact />
                      ) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Official Executive ZATCA Tax Invoice Document (Print Ready) */}
      <ZatcaTaxInvoiceTemplate
        invoice={inv}
        mode={printMode}
        copiedIban={copiedIban}
        onCopyIban={copyIban}
      />

      {/* Treasury Customer Receipt Modal */}
      <TreasuryPaymentModal
        open={paymentOpen}
        mode="RECEIPT"
        invoiceId={inv.id}
        invoiceNo={inv.invoiceNo}
        partyName={inv.clientName}
        totalAmount={Number(inv.totalAmount || 0)}
        paidAmount={Number(inv.paidAmount || 0)}
        currencyCode={inv.currencyCode || 'SAR'}
        onClose={() => setPaymentOpen(false)}
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ['/invoices', id] });
          qc.invalidateQueries({ queryKey: ['/invoices'] });
          qc.invalidateQueries({ queryKey: ['/bank-accounts'] });
          qc.invalidateQueries({ queryKey: ['bank-accounts-hub'] });
          qc.invalidateQueries({ queryKey: ['accounts'] });
        }}
      />

      {/* Credit Note Modal */}
      <CreateCreditNoteModal
        open={creditNoteOpen}
        invoice={inv}
        onClose={() => setCreditNoteOpen(false)}
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ['/invoices', id] });
          qc.invalidateQueries({ queryKey: ['/invoices'] });
        }}
      />

      {/* Sales Debit Note Modal (ZATCA Type 383) */}
      <CreateSalesDebitNoteModal
        open={debitNoteOpen}
        invoice={inv}
        onClose={() => setDebitNoteOpen(false)}
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ['/invoices', id] });
          qc.invalidateQueries({ queryKey: ['/invoices'] });
          qc.invalidateQueries({ queryKey: ['zatca-invoices'] });
        }}
      />

      {/* Cancel Reason Dialog */}
      <ReasonDialog
        open={cancelOpen}
        title="إلغاء الفاتورة الضريبية"
        confirmText="تأكيد إلغاء الفاتورة وعكس القيد"
        danger
        onClose={() => setCancelOpen(false)}
        onConfirm={doCancel}
      />
    </div>
  );
}

// ============================================================================
// Create Credit Note (Return) Modal
// ============================================================================
function CreateCreditNoteModal({
  open,
  invoice,
  onClose,
  onSuccess,
}: {
  open: boolean;
  invoice: InvoiceDetail;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const toast = useToast();
  const [returnReason, setReturnReason] = useState('إرجاع خدمات أو تعديل ساعات العمل');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<'FULL' | 'AMOUNT' | 'LINES'>('FULL');
  const [amount, setAmount] = useState('');
  const [lineQty, setLineQty] = useState<Record<string, string>>({});

  const inv: any = invoice;
  const invLines: any[] = Array.isArray(inv.lines) ? inv.lines : [];
  const credited = Number(inv.creditedAmount || 0);
  const remaining = Math.max(0, Math.round((Number(inv.totalAmount || 0) - credited) * 100) / 100);

  const handleCreate = async () => {
    if (!returnReason.trim()) {
      toast.error(new Error('يرجى تحديد سبب الإشعار الدائن / الإرجاع'));
      return;
    }
    const payload: Record<string, any> = {
      originalInvoiceId: invoice.id,
      returnReason,
      issueDate,
      notes: notes || undefined,
    };
    if (mode === 'AMOUNT') {
      const a = Number(amount);
      if (!(a > 0)) {
        toast.error(new Error('أدخل مبلغاً أكبر من صفر للإشعار الدائن'));
        return;
      }
      if (a > remaining + 0.01) {
        toast.error(new Error(`المبلغ يتجاوز المتبقي القابل للتخفيض (${money(remaining)})`));
        return;
      }
      payload.amount = a;
    } else if (mode === 'LINES') {
      const picked = invLines
        .map((l, idx) => ({ lineId: l.id, lineNo: l.lineNo ?? idx + 1, quantity: Number(lineQty[l.id || String(idx)] || 0) }))
        .filter((x) => x.quantity > 0);
      if (picked.length === 0) {
        toast.error(new Error('حدد كمية مرتجعة لبند واحد على الأقل'));
        return;
      }
      payload.lines = picked;
    }

    setBusy(true);
    try {
      const res: any = await api.post('/credit-notes', payload);

      toast.success(`تم إنشاء الإشعار الدائن برقم ${res.invoiceNo} بقيمة ${money(res.totalAmount)} ${res.currencyCode || ''}`);
      onSuccess();
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      dirty={Boolean(notes || amount || returnReason !== 'إرجاع خدمات أو تعديل ساعات العمل')}
      saving={busy}
      onSaveShortcut={handleCreate}
      title={`إصدار إشعار دائن (مردود مبيعات) للفاتورة ${invoice.invoiceNo}`}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
          <button type="button" className="btn-primary bg-purple-600 hover:bg-purple-700 text-white" onClick={handleCreate} disabled={busy || remaining <= 0}>
            {busy ? 'جارٍ الإصدار...' : 'إصدار الإشعار الدائن'}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        <div className="rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 p-3.5 text-xs text-purple-900 dark:text-purple-200 space-y-1">
          <p className="font-semibold">إشعار دائن ضريبي معتمد (Credit Note - ZATCA):</p>
          <p>
            إجمالي الفاتورة {money(invoice.totalAmount)} {invoice.currencyCode}
            {credited > 0 ? ` — سبق تخفيضها بـ ${money(credited)}` : ''} — <strong>المتبقي القابل للتخفيض: {money(remaining)}</strong>.
            لا يمكن أن يتجاوز مجموع الإشعارات الدائنة قيمة الفاتورة الأصلية.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {([
            ['FULL', 'مرتجع كامل المتبقي'],
            ['AMOUNT', 'تخفيض بمبلغ (شامل الضريبة)'],
            ...(invLines.length > 0 ? [['LINES', 'مرتجع بنود وكميات']] : []),
          ] as Array<[typeof mode, string]>).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition ${
                mode === m ? 'bg-purple-600 text-white border-purple-600' : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'AMOUNT' && (
          <Field label={`مبلغ الإشعار الدائن شامل الضريبة (حتى ${money(remaining)})`} required>
            <input type="number" step="any" dir="ltr" className="input w-full font-mono font-bold" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </Field>
        )}

        {mode === 'LINES' && (
          <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700">
            <table className="table text-xs">
              <thead>
                <tr><th>#</th><th>البند</th><th>الكمية المفوترة</th><th>سعر الوحدة</th><th>كمية المرتجع</th></tr>
              </thead>
              <tbody>
                {invLines.map((l, idx) => {
                  const key = l.id || String(idx);
                  return (
                    <tr key={key}>
                      <td className="num">{l.lineNo ?? idx + 1}</td>
                      <td>{l.description}</td>
                      <td className="num">{l.quantity}</td>
                      <td className="num">{money(l.unitPrice)}</td>
                      <td>
                        <input
                          type="number"
                          step="any"
                          min={0}
                          max={Number(l.quantity)}
                          dir="ltr"
                          className="input w-24 font-mono"
                          value={lineQty[key] ?? ''}
                          onChange={(e) => setLineQty((prev) => ({ ...prev, [key]: e.target.value }))}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <FormSection title="بيانات الإشعار الدائن" columns={2}>
          <Field label="سبب الإرجاع / التعديل (إلزامي للزكاة)" required>
            <input
              type="text"
              className="input w-full"
              placeholder="مثال: إلغاء عقد، تخفيض ساعات، تعديل خطأ في الفاتورة..."
              value={returnReason}
              onChange={(e) => setReturnReason(e.target.value)}
            />
          </Field>

          <Field label="تاريخ الإصدار">
            <input
              type="date"
              className="input w-full font-mono"
              value={issueDate}
              onChange={(e) => setIssueDate(e.target.value)}
            />
          </Field>

          <Field label="ملاحظات إضافية" className="col-span-full">
            <textarea
              className="input w-full min-h-[72px] py-1.5 text-xs"
              placeholder="أي تفاصيل تود إضافتها..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>
        </FormSection>
      </div>
    </Modal>
  );
}

// ============================================================================
// Credit Notes Page
// ============================================================================
export function CreditNotesPage() {
  const invoices = useQuery({
    queryKey: ['/invoices', 'CREDIT_NOTE'],
    queryFn: () => api.get<Page<any>>('/credit-notes', { pageSize: 100 }),
  });

  const list = Array.isArray(invoices.data) ? invoices.data : (invoices.data?.data ?? []);

  return (
    <div className="space-y-5">
      <PageHeader
        title="المردودات والإشعارات الدائنة (Credit Notes)"
        subtitle="سجل الإشعارات الدائنة المعتمدة لدى هيئة الزكاة والضريبة والجمارك ومردودات المبيعات المرتبطة بالفواتير الأصلية."
        actions={
          <ExportMenu
            title="سجل المردودات والإشعارات الدائنة (Credit Notes)"
            columns={[
              { key: 'invoiceNo', header: 'رقم الإشعار', width: 16 },
              { key: 'clientName', header: 'العميل', width: 22 },
              { key: 'projectName', header: 'المشروع', width: 20 },
              { key: 'issueDate', header: 'التاريخ', width: 14 },
              { key: 'subtotal', header: 'الصافي', width: 15, type: 'currency', isTotal: true },
              { key: 'vatAmount', header: 'الضريبة', width: 14, type: 'currency', isTotal: true },
              { key: 'totalAmount', header: 'الإجمالي الدائن', width: 16, type: 'currency', isTotal: true },
              { key: 'status', header: 'الحالة', width: 12 },
            ]}
            data={list}
          />
        }
      />

      <div className="card overflow-hidden">
        {invoices.isLoading ? (
          <Loading />
        ) : list.length === 0 ? (
          <EmptyState text="لا توجد إشعارات دائنة أو مردودات مسجلة." />
        ) : (
          <table className="table w-full">
            <thead>
              <tr>
                <th>رقم الإشعار</th>
                <th>العميل</th>
                <th>المشروع</th>
                <th>تاريخ الإصدار</th>
                <th>المبلغ المردود</th>
                <th>الضريبة 15%</th>
                <th>الإجمالي الدائن</th>
                <th>القيد العكسي الآلي</th>
                <th>الحالة</th>
                <th className="text-end">الإجراءات</th>
              </tr>
            </thead>
            <tbody>
              {list.map((inv) => (
                <tr key={inv.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                  <td className="font-mono font-medium">
                    <Link
                      to={`/sal/invoices/${inv.id}`}
                      className="text-purple-600 hover:underline flex items-center gap-1"
                    >
                      {inv.invoiceNo}
                    </Link>
                  </td>
                  <td>{inv.clientName}</td>
                  <td>{inv.projectName || '—'}</td>
                  <td className="font-mono text-xs">{inv.issueDate}</td>
                  <td className="num font-mono text-xs">{money(inv.subtotal)}</td>
                  <td className="num font-mono text-xs text-amber-700 dark:text-amber-400">{money(inv.vatAmount)}</td>
                  <td className="num font-bold text-purple-700 dark:text-purple-300">
                    -{money(inv.totalAmount)}
                  </td>
                  <td>
                    <JournalLinkBadge entryId={inv.journalEntryId} entryNo={inv.journalEntryNo} compact />
                  </td>
                  <td>
                    <Badge color={inv.status === 'POSTED' ? 'green' : inv.status === 'CANCELLED' ? 'red' : 'slate'}>
                      {inv.status === 'POSTED' ? 'معتمد ومرحل' : inv.status === 'CANCELLED' ? 'ملغى' : 'مسودة'}
                    </Badge>
                  </td>
                  <td className="text-end">
                    <div className="inline-flex items-center gap-1 justify-end">
                      <Link
                        to={`/sal/invoices/${inv.id}`}
                        className="btn-ghost h-7 px-2 text-xs text-indigo-700 hover:bg-indigo-50 inline-flex items-center gap-1"
                        title="عرض التفاصيل"
                      >
                        <FileText className="size-3.5" /> عرض
                      </Link>
                      <button
                        type="button"
                        className="btn-ghost h-7 px-2 text-xs text-slate-700 hover:bg-slate-100 inline-flex items-center gap-1"
                        title="معاينة الإشعار الدائن (A4)"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('idham:element-preview', {
                              detail: {
                                detailOptions: {
                                  title: `إشعار دائن ضريبي رقم ${inv.invoiceNo}`,
                                  subtitle: `مرتبط بالعميل: ${inv.clientName || '—'}`,
                                  filename: `credit-note-${inv.invoiceNo}-${inv.issueDate}`,
                                  docNo: inv.invoiceNo,
                                  docDate: inv.issueDate,
                                  currency: inv.currencyCode || 'SAR',
                                  statusLabel: inv.status === 'POSTED' ? 'معتمد ومرحل' : inv.status === 'CANCELLED' ? 'ملغى' : 'مسودة',
                                  statusTone: inv.status === 'POSTED' ? 'green' : inv.status === 'CANCELLED' ? 'red' : 'amber',
                                  kpis: [
                                    { label: 'الصافي المردود', value: money(inv.subtotal), tone: 'navy' },
                                    { label: 'الضريبة 15%', value: money(inv.vatAmount), tone: 'amber' },
                                    { label: 'الإجمالي الدائن', value: money(inv.totalAmount), tone: 'purple' },
                                  ],
                                  metaFields: [
                                    { label: 'رقم الإشعار', value: inv.invoiceNo },
                                    { label: 'العميل', value: inv.clientName || '—' },
                                    { label: 'المشروع', value: inv.projectName || '—' },
                                    { label: 'تاريخ الإصدار', value: inv.issueDate },
                                    { label: 'القيد العكسي', value: inv.journalEntryNo || '—' },
                                  ],
                                  totalAmountForTafqeet: Number(inv.totalAmount || 0),
                                },
                              },
                            })
                          )
                        }
                      >
                        <Printer className="size-3.5" /> معاينة A4
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Create Sales Debit Note Modal (ZATCA UBL Type 383)
// ============================================================================
function CreateSalesDebitNoteModal({
  open,
  invoice,
  onClose,
  onSuccess,
}: {
  open: boolean;
  invoice: InvoiceDetail;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const toast = useToast();
  const [returnReason, setReturnReason] = useState('إضافة خدمات أو فروقات أسعار متفق عليها');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState(`فروقات / إضافات مرتبطة بالفاتورة ${invoice.invoiceNo}`);
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('1000');
  const [vatRate, setVatRate] = useState('15');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const sub = Number(quantity || 0) * Number(unitPrice || 0);
  const vat = sub * (Number(vatRate || 0) / 100);
  const total = sub + vat;

  const handleCreate = async () => {
    if (!returnReason.trim() || !description.trim() || Number(unitPrice) <= 0) {
      toast.error(new Error('يرجى إدخال سبب الإشعار والوصف والمبلغ بشكل صحيح'));
      return;
    }
    setBusy(true);
    try {
      const res: any = await api.post('/invoices/debit-notes', {
        originalInvoiceId: invoice.id,
        returnReason: returnReason.trim(),
        issueDate,
        notes: notes || undefined,
        lines: [
          {
            description: description.trim(),
            quantity: Number(quantity || 1),
            unitPrice: Number(unitPrice || 0),
            discountPct: 0,
            vatRate: Number(vatRate || 15),
            vatCategory: Number(vatRate) > 0 ? 'S' : 'Z',
          },
        ],
      });
      toast.success(`تم إصدار الإشعار المدين برقم ${res.invoiceNo} بنجاح`);
      onSuccess();
      onClose();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      saving={busy}
      title={`إصدار إشعار مدين (Debit Note 383) للفاتورة ${invoice.invoiceNo}`}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
            إلغاء
          </button>
          <button type="button" className="btn-primary" onClick={handleCreate} disabled={busy}>
            {busy ? 'جارٍ الإصدار...' : 'إصدار الإشعار المدين'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs font-bold text-indigo-900">
          يُربط الإشعار المدين (نوع UBL 383) تلقائياً بالفاتورة الأصلية {invoice.invoiceNo} وفق متطلبات هيئة الزكاة (BR-KSA-56 & BR-KSA-17).
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="سبب الإشعار المدين (إلزامي لهيئة الزكاة)" required>
            <input className="input" value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
          </Field>
          <Field label="تاريخ الإشعار" required>
            <input type="date" className="input" value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
          </Field>
        </div>
        <Field label="وصف البند الإضافي" required>
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field label="الكمية" required>
            <input type="number" min="0.01" step="0.01" className="input font-mono" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
          </Field>
          <Field label="سعر الوحدة (قبل الضريبة)" required>
            <input type="number" min="0.01" step="0.01" className="input font-mono" value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
          </Field>
          <Field label="نسبة الضريبة %">
            <select className="input font-mono" value={vatRate} onChange={(e) => setVatRate(e.target.value)}>
              <option value="15">15% (قياسي S)</option>
              <option value="0">0% (نسبة صفرية Z)</option>
            </select>
          </Field>
        </div>
        <Field label="ملاحظات إضافية">
          <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 p-3.5 flex flex-wrap justify-between text-xs font-mono font-bold">
          <span>الصافي: {money(sub)} SAR</span>
          <span>الضريبة: {money(vat)} SAR</span>
          <span className="text-indigo-700 dark:text-indigo-300">الإجمالي: {money(total)} SAR</span>
        </div>
      </div>
    </Modal>
  );
}
