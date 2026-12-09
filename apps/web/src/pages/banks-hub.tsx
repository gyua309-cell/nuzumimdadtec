import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight, BarChart3, Building, CheckCircle2, FileCheck,
  Landmark, Layers, PieChart, Plus, Printer, RefreshCw, Save, Scale, Search, Wallet
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { ExecutiveBarChart, ExecutiveChartCard, ExecutiveDonutChart } from '../components/ExecutiveCharts';
import { ExportMenu } from '../components/ExportMenu';
import { ExportEngine, type RoyalDetailDocumentOptions } from '../engine/export-engine';
import { useAuth, useBaseCurrency } from '../lib/auth';
import { date, money, today } from '../lib/format';
import { Badge, ConfirmDialog, EmptyState, ErrorState, Field, FormSection, Loading, Modal, PageHeader, ReasonDialog, Spinner, useToast } from '../components/ui';
import { RowActionBar } from '../components/RowActionBar';
import { JournalLinkBadge } from '../components/JournalPreviewPill';
import { SearchableSelect } from '../components/SearchableSelect';
import { clearFormDraft, handleErpFormKeyDown, loadFormDraft, saveFormDraft } from '../lib/form-draft';

export interface BankAccount {
  id: string;
  code: string;
  name: string;
  kind: 'BANK' | 'CASH';
  bankName: string | null;
  accountNumber: string | null;
  iban: string | null;
  currencyCode: string;
  glAccountId: string;
  glAccountCode?: string;
  glAccountNameAr?: string;
  balance?: number;
  isActive: boolean;
}

export interface BankTransferRecord {
  id: string;
  transferDate: string;
  sourceBankName: string;
  sourceCurrency: string;
  sourceAmount: number;
  targetBankName: string;
  targetCurrency: string;
  targetAmount: number;
  exchangeRate: number;
  bankFee: number;
  reference: string;
  notes: string;
  journalEntryNo: string;
  journalEntryId?: string;
}

export function BanksHubPage() {
  const toast = useToast();
  const qc = useQueryClient();

  // State
  const [tab, setTab] = useState<'directory' | 'transfers' | 'reconciliation'>('directory');
  const [bankSearch, setBankSearch] = useState('');
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [newBankModalOpen, setNewBankModalOpen] = useState(false);
  const [editingBank, setEditingBank] = useState<BankAccount | null>(null);
  const [deletingBank, setDeletingBank] = useState<BankAccount | null>(null);
  const [cancellingTransfer, setCancellingTransfer] = useState<BankTransferRecord | null>(null);
  const [printTransfer, setPrintTransfer] = useState<BankTransferRecord | null>(null);

  // Bank Reconciliation state
  const [reconBankId, setReconBankId] = useState('');
  const [statementDate, setStatementDate] = useState(today());
  const [statementBalance, setStatementBalance] = useState('');
  const [bankCharges, setBankCharges] = useState('0');
  const [reconCostCenterId, setReconCostCenterId] = useState('');
  const [reconNotes, setReconNotes] = useState('');
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);

  const deleteBankMut = useMutation({
    mutationFn: (id: string) => api.del(`/treasury/accounts/${id}`),
    onSuccess: () => {
      toast.success('تم حذف الحساب البنكي / الخزينة بنجاح');
      setDeletingBank(null);
      qc.invalidateQueries({ queryKey: ['bank-accounts-hub'] });
      qc.invalidateQueries({ queryKey: ['treasury-accounts'] });
      qc.invalidateQueries({ queryKey: ['treasury-overview'] });
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
    onError: (e) => toast.error(e),
  });

  const cancelTransferMut = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      api.post(`/bank-transfers/${id}/cancel`, { reason }),
    onSuccess: () => {
      toast.success('تم إلغاء التحويل البنكي وعكس القيد المحاسبي آلياً');
      setCancellingTransfer(null);
      qc.invalidateQueries({ queryKey: ['recent-bank-transfers'] });
      qc.invalidateQueries({ queryKey: ['bank-accounts-hub'] });
      qc.invalidateQueries({ queryKey: ['journals'] });
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
    onError: (e) => toast.error(e),
  });

  const buildBankDoc = (b: BankAccount): RoyalDetailDocumentOptions => ({
    title: `بطاقة حساب ${b.kind === 'BANK' ? 'بنكي' : 'خزينة نقدية'}: ${b.name}`,
    subtitle: `${b.bankName || 'الخزينة المركزية'} — ${b.code}`,
    filename: `bank-account-${b.code}-${today()}`,
    docNo: b.code,
    docDate: today(),
    currency: b.currencyCode,
    statusLabel: b.isActive ? 'نشط' : 'معطل',
    statusTone: b.isActive ? 'green' : 'amber',
    kpis: [
      { label: 'الرصيد الدفتري', value: `${money(b.balance)} ${b.currencyCode}`, tone: 'emerald' },
      { label: 'حساب الأستاذ (GL)', value: b.glAccountCode || '1100', tone: 'navy' },
      { label: 'العملة', value: b.currencyCode, tone: 'sky' },
      { label: 'النوع', value: b.kind === 'BANK' ? 'حساب بنكي' : 'خزينة نقدية', tone: 'indigo' },
    ],
    metaFields: [
      { label: 'كود الحساب', value: b.code },
      { label: 'اسم الحساب', value: b.name },
      { label: 'البنك / المؤسسة', value: b.bankName || 'الخزينة المركزية' },
      { label: 'رقم الحساب', value: b.accountNumber || '—' },
      { label: 'رقم الآيبان IBAN', value: b.iban || '—' },
      { label: 'حساب الأستاذ المرتبط', value: `${b.glAccountCode || ''} — ${b.glAccountNameAr || ''}` },
    ],
    totalAmountForTafqeet: Math.max(0, Number(b.balance || 0)),
    signatureLabels: ['مسؤول الخزينة والبنوك', 'المحاسب المالي', 'اعتماد المدير المالي'],
  });

  const buildTransferDoc = (transfer: BankTransferRecord): RoyalDetailDocumentOptions => ({
    title: 'سند تحويل بنكي وصرافة عملات رسمي معتمد',
    subtitle: 'مستند تحويل مصرفي بين الحسابات البنكية ومطابقة سعر الصرف',
    filename: `bank-transfer-${transfer.reference}-${transfer.transferDate}`,
    docNo: transfer.reference,
    docDate: date(transfer.transferDate),
    currency: transfer.sourceCurrency,
    statusLabel: (transfer as any).status === 'CANCELLED' ? 'ملغى ومعكوس' : 'تحويل مرحّل ومعتمد',
    statusTone: (transfer as any).status === 'CANCELLED' ? 'red' : 'green',
    watermark: (transfer as any).status === 'CANCELLED' ? 'CANCELLED' : 'NONE',
    kpis: [
      { label: 'المبلغ المحول منه', value: `${money(transfer.sourceAmount)} ${transfer.sourceCurrency}`, tone: 'navy' },
      { label: 'المبلغ المستلم', value: `${money(transfer.targetAmount)} ${transfer.targetCurrency}`, tone: 'emerald' },
      { label: 'سعر الصرف المطبق', value: String(transfer.exchangeRate), tone: 'sky' },
      { label: 'العمولة البنكية', value: transfer.bankFee > 0 ? `${money(transfer.bankFee)} ${transfer.sourceCurrency}` : '0.00', tone: 'amber' },
    ],
    metaFields: [
      { label: 'رقم السند والمرجع', value: transfer.reference },
      { label: 'تاريخ التحويل', value: date(transfer.transferDate) },
      { label: 'رقم القيد المحاسبي', value: transfer.journalEntryNo || '—' },
      { label: 'الحساب المحول منه', value: transfer.sourceBankName },
      { label: 'الحساب المستلم', value: transfer.targetBankName },
      { label: 'البيان والغرض', value: transfer.notes || '—' },
    ],
    totalAmountForTafqeet: Number(transfer.sourceAmount || 0),
    signatureLabels: ['أمين الخزينة / المحاسب', 'المراجعة والتدقيق', 'اعتماد المدير المالي'],
  });

  const buildReconDoc = (rec: any): RoyalDetailDocumentOptions => ({
    title: `بيان مطابقة وتسوية كشف حساب بنكي`,
    subtitle: `${rec.bankAccountName || 'الحساب البنكي'} — كشف حتى ${date(rec.statementDate)}`,
    filename: `bank-reconciliation-${rec.statementDate}-${rec.id?.slice(0, 6) || 'rec'}`,
    docNo: rec.adjustmentJournalEntryNo || `REC-${rec.statementDate}`,
    docDate: date(rec.statementDate),
    currency: rec.currencyCode || 'SAR',
    statusLabel: Math.abs(Number(rec.difference || 0)) < 0.01 ? 'متطابق 100%' : 'مرحّل مع فرق تسوية',
    statusTone: Math.abs(Number(rec.difference || 0)) < 0.01 ? 'green' : 'amber',
    kpis: [
      { label: 'رصيد كشف البنك', value: `${money(rec.statementBalance)} ${rec.currencyCode || 'SAR'}`, tone: 'navy' },
      { label: 'الرصيد الدفتري المعدّل', value: `${money(rec.clearedBalance || rec.bookBalance)} ${rec.currencyCode || 'SAR'}`, tone: 'emerald' },
      { label: 'العمولات البنكية', value: `${money(rec.bankCharges || 0)} ${rec.currencyCode || 'SAR'}`, tone: 'amber' },
      { label: 'فرق التسوية', value: `${money(rec.difference || 0)} ${rec.currencyCode || 'SAR'}`, tone: Math.abs(Number(rec.difference || 0)) < 0.01 ? 'emerald' : 'rose' },
    ],
    metaFields: [
      { label: 'الحساب البنكي', value: rec.bankAccountName || '—' },
      { label: 'تاريخ الكشف', value: date(rec.statementDate) },
      { label: 'عدد الحركات المطابقة', value: `${Array.isArray(rec.clearedLineIds) ? rec.clearedLineIds.length : 0} حركة` },
      { label: 'قيد العمولات البنكية', value: rec.adjustmentJournalEntryNo || 'بدون عمولة' },
      { label: 'ملاحظات التسوية', value: rec.notes || '—' },
    ],
    totalAmountForTafqeet: Math.max(0, Number(rec.statementBalance || 0)),
    signatureLabels: ['المحاسب المسؤول', 'المراجعة الداخلية', 'اعتماد المدير المالي'],
  });

  // Queries
  const { data: bankAccounts = [], isLoading, error, refetch } = useQuery({
    queryKey: ['bank-accounts-hub'],
    queryFn: async () => {
      const treasuryRes = await api.get<any>('/treasury/accounts').catch(() => null);
      const res = treasuryRes && (Array.isArray(treasuryRes) || Array.isArray(treasuryRes?.data))
        ? treasuryRes
        : await api.get<any>('/bank-accounts', { pageSize: '50' }).catch(() => []);
      const rawAccounts = Array.isArray(res) ? res : (res?.data || []);
      const glAccounts = await api.get<any[]>('/accounts', { postingOnly: 'true' }).catch(() => []);
      const glMap = new Map<string, any>(glAccounts.map((a: any) => [a.id, a]));

      return rawAccounts.map((b: any) => {
        const gl = glMap.get(b.glAccountId);
        const actualBal = Number(b.balance ?? gl?.currentBalance ?? 0);

        return {
          ...b,
          glAccountCode: b.glAccountCode || gl?.code || '1100',
          glAccountNameAr: b.glAccountNameAr || gl?.nameAr || 'النقدية بالبنوك',
          balance: actualBal,
        };
      });
    },
  });

  // Query: GL Accounts for Account Picker
  const { data: glAccounts = [] } = useQuery({
    queryKey: ['gl-cash-accounts'],
    queryFn: () => api.get<any[]>('/accounts', { postingOnly: 'true' }).catch(() => []),
  });

  // Query: Recent Bank Transfers
  const { data: recentTransfers = [] } = useQuery({
    queryKey: ['recent-bank-transfers'],
    queryFn: async () => {
      const res: any = await api.get<any>('/bank-transfers').catch(() => []);
      return Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
    },
  });

  // Query: Cost Centers for Bank Fee allocation
  const { data: costCenters = [] } = useQuery({
    queryKey: ['banks-cost-centers'],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const res: any = await api.get<any>('/cost-centers', { pageSize: '200' }).catch(() => []);
      return Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
    },
  });

  const effectiveReconBankId = reconBankId || bankAccounts[0]?.id || '';

  const { data: reconItemsData, isLoading: isReconItemsLoading } = useQuery({
    queryKey: ['bank-reconciliation-items', effectiveReconBankId],
    enabled: tab === 'reconciliation' && Boolean(effectiveReconBankId),
    queryFn: () => api.get<any>('/treasury/reconciliation-items', { bankAccountId: effectiveReconBankId }),
  });

  const { data: reconHistory = [] } = useQuery({
    queryKey: ['bank-reconciliations', effectiveReconBankId],
    enabled: tab === 'reconciliation',
    queryFn: async () => {
      const res: any = await api.get<any>('/treasury/reconciliations', effectiveReconBankId ? { bankAccountId: effectiveReconBankId } : undefined).catch(() => []);
      return Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : []);
    },
  });

  const reconcileMut = useMutation({
    mutationFn: () => {
      if (!effectiveReconBankId) throw new Error('يرجى اختيار الحساب البنكي أولاً');
      if (statementBalance === '') throw new Error('يرجى إدخال رصيد كشف الحساب البنكي الفعلي');
      return api.post('/treasury/reconciliations', {
        bankAccountId: effectiveReconBankId,
        statementDate,
        statementBalance: Number(statementBalance || 0),
        bankCharges: Number(bankCharges || 0),
        costCenterId: reconCostCenterId || undefined,
        clearedLineIds: selectedLineIds,
        notes: reconNotes || undefined,
      });
    },
    onSuccess: (res: any) => {
      toast.success(`تم اعتماد التسوية البنكية بنجاح${res?.adjustmentJournalEntryNo ? ` وتوليد قيد العمولات ${res.adjustmentJournalEntryNo}` : ''}`);
      setSelectedLineIds([]);
      setBankCharges('0');
      setReconNotes('');
      qc.invalidateQueries({ queryKey: ['bank-reconciliation-items'] });
      qc.invalidateQueries({ queryKey: ['bank-reconciliations'] });
      qc.invalidateQueries({ queryKey: ['bank-accounts-hub'] });
      qc.invalidateQueries({ queryKey: ['treasury-accounts'] });
      qc.invalidateQueries({ queryKey: ['journals'] });
      qc.invalidateQueries({ queryKey: ['accounts'] });
    },
    onError: (e) => toast.error(e),
  });

  const base = useBaseCurrency();

  const filteredBanks = useMemo(() => {
    const q = bankSearch.trim().toLowerCase();
    if (!q) return bankAccounts;
    return bankAccounts.filter((b: any) =>
      [b.code, b.name, b.bankName, b.iban, b.accountNumber, b.glAccountCode].some((f) => String(f || '').toLowerCase().includes(q)),
    );
  }, [bankAccounts, bankSearch]);

  const bankCharts = useMemo(() => {
    const top = bankAccounts.slice(0, 8);
    return {
      categories: top.map((b: any) => b.name || b.code),
      balances: top.map((b: any) => Number(Number(b.balance || 0).toFixed(2))),
      inflows: top.map((b: any) => Number(Number(b.totalInflows || 0).toFixed(2))),
      outflows: top.map((b: any) => Number(Number(b.totalOutflows || 0).toFixed(2))),
      donut: top
        .filter((b: any) => Number(b.balance || 0) > 0)
        .map((b: any) => ({ name: b.name, value: Number(Number(b.balance || 0).toFixed(2)) })),
    };
  }, [bankAccounts]);

  const reconCalc = useMemo(() => {
    const bookBal = Number(reconItemsData?.bookBalance || 0);
    const charges = Number(bankCharges || 0);
    const adjustedBook = Math.round((bookBal - charges) * 100) / 100;
    const stmtBal = statementBalance === '' ? adjustedBook : Number(statementBalance || 0);
    const variance = Math.round((stmtBal - adjustedBook) * 100) / 100;
    const allItems: any[] = Array.isArray(reconItemsData?.items) ? reconItemsData.items : [];
    const selectedSet = new Set(selectedLineIds);
    const selectedSum = allItems
      .filter((it) => selectedSet.has(it.lineId))
      .reduce((s, it) => s + Number(it.netAmount || 0), 0);
    return { bookBal, charges, adjustedBook, stmtBal, variance, selectedSum: Math.round(selectedSum * 100) / 100, items: allItems };
  }, [reconItemsData, bankCharges, statementBalance, selectedLineIds]);

  const stats = useMemo(() => {
    const banksOnly = bankAccounts.filter((b: any) => b.kind === 'BANK');
    const cashOnly = bankAccounts.filter((b: any) => b.kind === 'CASH');
    const bankBalance = banksOnly.reduce((s: number, b: any) => s + Number(b.balance || 0), 0);
    const cashBalance = cashOnly.reduce((s: number, b: any) => s + Number(b.balance || 0), 0);
    const totalInflows = bankAccounts.reduce((s: number, b: any) => s + Number(b.totalInflows || 0), 0);
    const totalOutflows = bankAccounts.reduce((s: number, b: any) => s + Number(b.totalOutflows || 0), 0);
    return {
      bankCount: banksOnly.length,
      cashCount: cashOnly.length,
      bankBalance,
      cashBalance,
      totalInflows,
      totalOutflows,
    };
  }, [bankAccounts]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="الحسابات البنكية والتحويلات وصرافة العملات (Banks & Transfers)"
        subtitle="إدارة الحسابات البنكية الفعلية المربوطة بالأستاذ العام، التحويلات بين البنوك والخزائن، صرافة العملات، وتوليد القيود الآلية"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => refetch()}
              className="btn btn-secondary text-xs flex items-center gap-1.5"
            >
              <RefreshCw className="size-3.5" />
              تحديث
            </button>
            <ExportMenu
              title="كشف الحسابات البنكية والخزينة والسيولة النقدية"
              columns={[
                { key: 'code', header: 'الكود', width: 12 },
                { key: 'name', header: 'اسم البنك / الخزينة', width: 24 },
                { key: 'kind', header: 'النوع', width: 12 },
                { key: 'currencyCode', header: 'العملة', width: 10 },
                { key: 'accountNumber', header: 'رقم الحساب', width: 20 },
                { key: 'iban', header: 'IBAN', width: 26 },
                { key: 'balance', header: 'الرصيد الدفتري', width: 16, type: 'currency', isTotal: true },
              ]}
              data={bankAccounts}
            />
            <Link to="/treasury/hub" className="btn btn-secondary text-xs">لوحة الخزينة</Link>
            <Link to="/treasury/cashboxes" className="btn btn-secondary text-xs">الخزائن النقدية</Link>
            <Link to="/treasury/cheques" className="btn btn-secondary text-xs">الشيكات</Link>
            <button
              onClick={() => setNewBankModalOpen(true)}
              className="btn btn-secondary text-xs flex items-center gap-1.5"
            >
              <Plus className="size-3.5" />
              إضافة بنك / خزينة
            </button>
            <button
              onClick={() => setTransferModalOpen(true)}
              className="btn-primary text-xs flex items-center gap-1.5"
            >
              <ArrowLeftRight className="size-3.5" />
              تحويل بنكي / صرافة عملات
            </button>
          </div>
        }
      />

      {/* 4 Live Dynamic Bank & Treasury Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card cyber-card-blue p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-slate-700 dark:text-slate-300">أرصدة الحسابات البنكية</span>
            <span className="p-2 bg-blue-500/12 text-blue-600 dark:text-blue-400 ring-1 ring-blue-500/25 rounded-xl">
              <Landmark className="size-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 dark:text-white tracking-tight font-mono">
              {money(stats.bankBalance)} <span className="text-xs font-bold text-slate-500">{base}</span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              {stats.bankCount} حسابات بنكية مربوطة بدفتر الأستاذ
            </div>
          </div>
        </div>

        <div className="card cyber-card-emerald p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-slate-700 dark:text-slate-300">أرصدة الخزائن والصناديق</span>
            <span className="p-2 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400 ring-1 ring-emerald-500/25 rounded-xl">
              <Wallet className="size-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 dark:text-white tracking-tight font-mono">
              {money(stats.cashBalance)} <span className="text-xs font-bold text-slate-500">{base}</span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              {stats.cashCount} خزائن نقدية متصلة
            </div>
          </div>
        </div>

        <div className="card cyber-card-cyan p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-slate-700 dark:text-slate-300">إجمالي المقبوضات والإيداعات</span>
            <span className="p-2 bg-cyan-500/12 text-cyan-600 dark:text-cyan-400 ring-1 ring-cyan-500/25 rounded-xl">
              <Building className="size-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 dark:text-white tracking-tight font-mono">
              {money(stats.totalInflows)} <span className="text-xs font-bold text-slate-500">{base}</span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              مجموع الحركات المدينة المرحلة للبنوك والخزائن
            </div>
          </div>
        </div>

        <div className="card cyber-card-amber p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-extrabold text-slate-700 dark:text-slate-300">إجمالي المدفوعات والسحوبات</span>
            <span className="p-2 bg-amber-500/12 text-amber-600 dark:text-amber-400 ring-1 ring-amber-500/25 rounded-xl">
              <ArrowLeftRight className="size-4" />
            </span>
          </div>
          <div className="mt-3">
            <div className="text-2xl font-black text-slate-900 dark:text-white tracking-tight font-mono">
              {money(stats.totalOutflows)} <span className="text-xs font-bold text-slate-500">{base}</span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
              مجموع الحركات الدائنة والتحويلات الصادرة
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Module Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-1.5 shadow-sm">
          {[
            { id: 'directory' as const, label: `دليل البنوك والخزائن والسيولة (${bankAccounts.length})`, icon: Landmark },
            { id: 'transfers' as const, label: `التحويلات وصرافة العملات (${recentTransfers.length})`, icon: ArrowLeftRight },
            { id: 'reconciliation' as const, label: 'المطابقة والتسوية البنكية', icon: Scale },
          ].map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold transition-all ${
                  active
                    ? 'bg-gradient-to-l from-indigo-600 to-blue-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="size-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
        {tab === 'directory' && (
          <div className="relative w-64">
            <Search className="absolute start-2.5 top-2.5 size-4 text-slate-400" />
            <input
              type="text"
              value={bankSearch}
              onChange={(e) => setBankSearch(e.target.value)}
              placeholder="بحث باسم البنك، الكود، أو IBAN..."
              className="input ps-8 h-9 text-xs"
            />
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="p-12 text-center"><Loading /></div>
      ) : error ? (
        <div className="p-8"><ErrorState error={error} /></div>
      ) : (
        <div className="space-y-6">
          {tab === 'directory' && (
            <>
              {/* Interactive Bank & Cash Liquidity Charts */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <ExecutiveChartCard
                  title="مقارنة أرصدة السيولة والتدفقات النقدية"
                  subtitle="الأرصدة الدفترية الحالية مقابل المقبوضات والمدفوعات لكل حساب"
                  icon={BarChart3}
                  accent="indigo"
                  className="lg:col-span-2"
                >
                  <ExecutiveBarChart
                    categories={bankCharts.categories}
                    series={[
                      { name: 'الرصيد الحالي', data: bankCharts.balances, color: '#2563eb', colorEnd: '#4f46e5' },
                      { name: 'المقبوضات', data: bankCharts.inflows, color: '#10b981', colorEnd: '#059669' },
                      { name: 'المدفوعات', data: bankCharts.outflows, color: '#f59e0b', colorEnd: '#d97706' },
                    ]}
                    height={220}
                    unit={base}
                    emptyText="لا توجد حسابات بنكية مسجلة بعد"
                  />
                </ExecutiveChartCard>

                <ExecutiveChartCard
                  title="توزيع السيولة النقدية على الحسابات"
                  subtitle="الحصة النسبية لكل بنك وخزينة"
                  icon={PieChart}
                  accent="emerald"
                >
                  <ExecutiveDonutChart
                    data={bankCharts.donut}
                    height={220}
                    unit={base}
                    emptyText="الأرصدة صفرية"
                  />
                </ExecutiveChartCard>
              </div>

              {/* Section 1: Registered Bank Accounts Table */}
              <div className="card bg-white border border-slate-200 shadow-sm rounded-xl overflow-hidden p-6">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-black text-slate-950 dark:text-white flex items-center gap-2">
                    <Landmark className="size-4 text-blue-600" />
                    دليل الحسابات البنكية والخزائن المعتمدة (Bank Accounts Directory)
                  </h3>
                  <span className="text-xs text-slate-500 font-mono">
                    المعروض: <strong>{filteredBanks.length}</strong> من <strong>{bankAccounts.length}</strong>
                  </span>
                </div>

                <div className="overflow-x-auto custom-scrollbar">
                  <table className="table w-full text-right text-xs">
                    <thead className="bg-slate-50/80 border-b border-slate-200 font-bold text-slate-700">
                      <tr>
                        <th className="py-3 px-4">كود الحساب</th>
                        <th className="py-3 px-4">اسم الحساب البنكي / الخزينة</th>
                        <th className="py-3 px-4">اسم البنك والمؤسسة</th>
                        <th className="py-3 px-4 text-center">النوع</th>
                        <th className="py-3 px-4 text-center">العملة</th>
                        <th className="py-3 px-4">رقم الآيبان IBAN / الحساب</th>
                        <th className="py-3 px-4">حساب الأستاذ العام (GL)</th>
                        <th className="py-3 px-4 text-center font-bold">الرصيد الدفتري</th>
                        <th className="py-3 px-4 text-center">الحالة</th>
                        <th className="py-3 px-4 text-center">الإجراءات التشغيلية</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredBanks.map((b: BankAccount) => {
                        const cleanIban = String(b.iban || '').replace(/\s+/g, '');
                        const hasValidIban = b.kind === 'CASH' || (cleanIban.length >= 15 && /^[A-Z]{2}\d{2}/.test(cleanIban));
                        return (
                          <tr key={b.id} className="hover:bg-slate-50/60">
                            <td className="py-3 px-4 font-mono font-bold text-blue-600">{b.code}</td>
                            <td className="py-3 px-4 font-bold text-slate-900">{b.name}</td>
                            <td className="py-3 px-4 text-slate-700">{b.bankName || 'الخزينة المركزية'}</td>
                            <td className="py-3 px-4 text-center">
                              <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-100 text-slate-700">
                                {b.kind === 'BANK' ? 'حساب بنكي' : 'خزينة نقدية'}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span className={`px-2 py-0.5 rounded text-[11px] font-mono font-bold ${
                                b.currencyCode === 'SAR' ? 'bg-blue-100 text-blue-800' : 'bg-emerald-100 text-emerald-800'
                              }`}>
                                {b.currencyCode}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-600">
                              <div>{b.iban || b.accountNumber || '—'}</div>
                              {b.kind === 'BANK' && b.iban && (
                                <span className={`inline-block text-[10px] px-1.5 rounded ${hasValidIban ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-700'}`}>
                                  {hasValidIban ? 'IBAN مكتمل' : 'تحقق من IBAN'}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <span className="font-mono text-slate-500 font-bold">{b.glAccountCode}</span> — {b.glAccountNameAr}
                            </td>
                            <td className="py-3 px-4 text-center font-mono font-bold text-slate-900">
                              {money(b.balance)} {b.currencyCode}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <Badge color={b.isActive ? 'green' : 'slate'}>
                                {b.isActive ? 'نشط' : 'معطل'}
                              </Badge>
                            </td>
                            <td className="py-3 px-4 text-center">
                              <div className="flex items-center justify-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReconBankId(b.id);
                                    setSelectedLineIds([]);
                                    setTab('reconciliation');
                                  }}
                                  className="px-2 py-1 rounded bg-indigo-50 text-indigo-700 hover:bg-indigo-100 text-[11px] font-bold whitespace-nowrap"
                                  title="بدء مطابقة وتسوية كشف حساب هذا البنك"
                                >
                                  مطابقة
                                </button>
                                <Link
                                  to={`/reports/account-statement?accountId=${b.glAccountId}`}
                                  className="btn btn-ghost text-[11px] py-1 px-2 text-blue-600 hover:bg-blue-50 font-bold whitespace-nowrap"
                                >
                                  كشف حساب
                                </Link>
                                <RowActionBar
                                  onPreview={() => ExportEngine.openDetailPreview(buildBankDoc(b))}
                                  onPrint={() => void ExportEngine.printDetail(buildBankDoc(b))}
                                  onPdf={() => void ExportEngine.exportDetailPdf(buildBankDoc(b))}
                                  onExcel={() => void ExportEngine.exportDetailExcel(buildBankDoc(b))}
                                  onEdit={() => {
                                    setEditingBank(b);
                                    setNewBankModalOpen(true);
                                  }}
                                  editTitle="تعديل بيانات الحساب البنكي"
                                  onDelete={() => setDeletingBank(b)}
                                  deleteTitle="حذف الحساب البنكي"
                                />
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {tab === 'transfers' && (
            /* Section 2: Recent Bank Transfers & Operations Ledger */
            <div className="card bg-white border border-slate-200 shadow-sm rounded-xl overflow-hidden p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-black text-slate-950 dark:text-white flex items-center gap-2">
                  <ArrowLeftRight className="size-4 text-indigo-600" />
                  سجل التحويلات البنكية وصرافة العملات الدولية (Inter-Bank Transfers & FX Ledger)
                </h3>
                <button
                  onClick={() => setTransferModalOpen(true)}
                  className="btn btn-secondary text-xs flex items-center gap-1.5"
                >
                  <Plus className="size-3.5" />
                  تحويل جديد
                </button>
              </div>

              {recentTransfers.length === 0 ? (
                <div className="p-8 border border-dashed border-slate-200 rounded-xl bg-slate-50/50">
                  <EmptyState
                    text="لا توجد تحويلات بنكية مسجلة حتى الآن."
                    action={
                      <button
                        onClick={() => setTransferModalOpen(true)}
                        className="btn-primary text-xs inline-flex items-center gap-1.5 mt-2"
                      >
                        <Plus className="size-3.5" />
                        إجراء أول تحويل بنكي
                      </button>
                    }
                  />
                </div>
              ) : (
                <div className="overflow-x-auto custom-scrollbar">
                  <table className="table w-full text-right text-xs">
                    <thead className="bg-slate-50/80 border-b border-slate-200 font-bold text-slate-700">
                      <tr>
                        <th className="py-3 px-4">التاريخ</th>
                        <th className="py-3 px-4">رقم الإشعار / السويفت</th>
                        <th className="py-3 px-4">الحساب المحول منه (المصدر)</th>
                        <th className="py-3 px-4">الحساب المستلم (الهدف)</th>
                        <th className="py-3 px-4 text-center font-bold">المبلغ المصروف</th>
                        <th className="py-3 px-4 text-center">سعر الصرف</th>
                        <th className="py-3 px-4 text-center font-bold">المبلغ المستلم</th>
                        <th className="py-3 px-4 text-center">العمولة البنكية</th>
                        <th className="py-3 px-4 text-center">قيد اليومية</th>
                        <th className="py-3 px-4 text-center">الحالة</th>
                        <th className="py-3 px-4 text-center">إجراءات</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {recentTransfers.map((trf: any) => (
                        <tr key={trf.id} className="hover:bg-slate-50/60">
                          <td className="py-3 px-4 font-mono">{date(trf.transferDate)}</td>
                          <td className="py-3 px-4 font-mono font-bold text-slate-700">{trf.reference}</td>
                          <td className="py-3 px-4 font-semibold text-slate-900">{trf.sourceBankName}</td>
                          <td className="py-3 px-4 font-semibold text-slate-900">{trf.targetBankName}</td>
                          <td className="py-3 px-4 text-center font-mono font-bold text-blue-900">
                            {money(trf.sourceAmount)} {trf.sourceCurrency}
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-semibold text-cyan-800">
                            {trf.exchangeRate}
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-bold text-emerald-700">
                            {money(trf.targetAmount)} {trf.targetCurrency}
                          </td>
                          <td className="py-3 px-4 text-center font-mono text-slate-500">
                            {trf.bankFee > 0 ? `${money(trf.bankFee)} ${trf.sourceCurrency || 'SAR'}` : '—'}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <JournalLinkBadge entryId={trf.journalEntryId} entryNo={trf.journalEntryNo} compact />
                          </td>
                          <td className="py-3 px-4 text-center">
                            <Badge color={trf.status === 'CANCELLED' ? 'red' : 'green'}>
                              {trf.status === 'CANCELLED' ? 'ملغى ومعكوس' : 'مرحّل'}
                            </Badge>
                          </td>
                          <td className="py-3 px-4 text-center">
                            <RowActionBar
                              className="justify-center"
                              onView={() => setPrintTransfer(trf)}
                              viewTitle="عرض سند التحويل"
                              onPreview={() => ExportEngine.openDetailPreview(buildTransferDoc(trf))}
                              onPrint={() => void ExportEngine.printDetail(buildTransferDoc(trf))}
                              onPdf={() => void ExportEngine.exportDetailPdf(buildTransferDoc(trf))}
                              onExcel={() => void ExportEngine.exportDetailExcel(buildTransferDoc(trf))}
                              onDelete={trf.status !== 'CANCELLED' ? () => setCancellingTransfer(trf) : undefined}
                              deleteTitle="إلغاء التحويل وعكس القيد المحاسبي"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'reconciliation' && (
            /* Section 3: Full Bank Reconciliation Workspace */
            <div className="space-y-5">
              <div className="card bg-white border border-slate-200 shadow-sm rounded-xl p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-black text-slate-950 dark:text-white flex items-center gap-2">
                      <Scale className="size-4 text-indigo-600" />
                      التسوية والمطابقة البنكية لكشوف الحساب (Bank Reconciliation Workspace)
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      طابق حركات الأستاذ العام لحساب البنك مع رصيد كشف الحساب الفعلي، وسجل العمولات البنكية (حساب 50402) آلياً مع ربطها بمركز التكلفة.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge color={Math.abs(reconCalc.variance) < 0.01 ? 'green' : 'amber'}>
                      {Math.abs(reconCalc.variance) < 0.01 ? 'متطابق 100% (0.00)' : `فرق مطابقة: ${money(reconCalc.variance)}`}
                    </Badge>
                  </div>
                </div>

                {/* Statement Input Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3 bg-slate-50/80 dark:bg-slate-900/40 p-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                  <Field label="الحساب البنكي / الخزينة" required className="lg:col-span-2">
                    <select
                      className="input w-full font-bold"
                      value={effectiveReconBankId}
                      onChange={(e) => {
                        setReconBankId(e.target.value);
                        setSelectedLineIds([]);
                      }}
                    >
                      {bankAccounts.map((b: BankAccount) => (
                        <option key={b.id} value={b.id}>{b.code} — {b.name} ({b.currencyCode})</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="تاريخ كشف البنك" required>
                    <input
                      type="date"
                      dir="ltr"
                      lang="en"
                      className="input w-full font-mono"
                      value={statementDate}
                      onChange={(e) => setStatementDate(e.target.value)}
                    />
                  </Field>
                  <Field label="رصيد كشف البنك الفعلي" required>
                    <input
                      type="number"
                      step="any"
                      dir="ltr"
                      placeholder={reconCalc.adjustedBook.toFixed(2)}
                      className="input w-full font-mono font-bold"
                      value={statementBalance}
                      onChange={(e) => setStatementBalance(e.target.value)}
                    />
                  </Field>
                  <Field label="عمولات ورسوم بنكية">
                    <input
                      type="number"
                      step="any"
                      dir="ltr"
                      className="input w-full font-mono"
                      value={bankCharges}
                      onChange={(e) => setBankCharges(e.target.value)}
                    />
                  </Field>
                  <Field label="مركز التكلفة (للعمولات)">
                    <select
                      className="input w-full"
                      value={reconCostCenterId}
                      onChange={(e) => setReconCostCenterId(e.target.value)}
                    >
                      <option value="">عام / بدون مركز</option>
                      {costCenters.map((cc: any) => (
                        <option key={cc.id} value={cc.id}>{cc.code} — {cc.nameAr}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="ملاحظات التسوية والمطابقة" className="md:col-span-2 lg:col-span-4">
                    <input
                      className="input w-full"
                      placeholder="مثال: مطابقة كشف حساب شهر نوفمبر وإثبات رسوم التحويلات..."
                      value={reconNotes}
                      onChange={(e) => setReconNotes(e.target.value)}
                    />
                  </Field>
                  <div className="md:col-span-1 lg:col-span-2 flex items-end justify-end">
                    <button
                      type="button"
                      disabled={reconcileMut.isPending || !effectiveReconBankId}
                      onClick={() => reconcileMut.mutate()}
                      className="btn-primary w-full justify-center text-xs flex items-center gap-1.5"
                    >
                      {reconcileMut.isPending ? <Spinner className="size-3.5" /> : <FileCheck className="size-3.5" />}
                      اعتماد وترحيل التسوية البنكية
                    </button>
                  </div>
                </div>

                {/* Live Reconciliation Calculator KPIs */}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                  <div className="rounded-xl border border-slate-200 p-3 bg-white dark:bg-slate-900">
                    <div className="text-slate-500">الرصيد الدفتري بالأستاذ</div>
                    <div className="font-mono text-base font-black text-slate-900 dark:text-white mt-1">{money(reconCalc.bookBal)}</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-white dark:bg-slate-900">
                    <div className="text-slate-500">مجموع الحركات المحددة ({selectedLineIds.length})</div>
                    <div className="font-mono text-base font-black text-indigo-700 mt-1">{money(reconCalc.selectedSum)}</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-white dark:bg-slate-900">
                    <div className="text-slate-500">العمولات البنكية تخصم (-)</div>
                    <div className="font-mono text-base font-black text-amber-700 mt-1">{money(reconCalc.charges)}</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 p-3 bg-white dark:bg-slate-900">
                    <div className="text-slate-500">الرصيد الدفتري المعدل</div>
                    <div className="font-mono text-base font-black text-emerald-700 mt-1">{money(reconCalc.adjustedBook)}</div>
                  </div>
                  <div className={`rounded-xl border p-3 ${Math.abs(reconCalc.variance) < 0.01 ? 'border-emerald-300 bg-emerald-50/70 text-emerald-900' : 'border-amber-300 bg-amber-50/80 text-amber-900'}`}>
                    <div className="font-bold">فارق التسوية (الكشف − المعدل)</div>
                    <div className="font-mono text-base font-black mt-1">{money(reconCalc.variance)}</div>
                  </div>
                </div>

                {/* GL Bank Movements Checklist */}
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800">
                    <div className="flex items-center gap-2 text-xs font-bold">
                      <CheckCircle2 className="size-4 text-emerald-600" />
                      <span>حركات دفتر الأستاذ لحساب البنك ({reconItemsData?.items?.length || 0} حركة)</span>
                      <span className="text-slate-500 font-normal">
                        ({reconItemsData?.unreconciledCount || 0} معلّقة بانتظار المطابقة)
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="btn-secondary text-[11px] py-1 px-2.5"
                        onClick={() => {
                          const pendingIds = reconCalc.items.filter((i) => !i.reconciled).map((i) => i.lineId);
                          setSelectedLineIds(pendingIds);
                        }}
                      >
                        تحديد كافة المعلّقة
                      </button>
                      <button
                        type="button"
                        className="btn-ghost text-[11px] py-1 px-2.5"
                        onClick={() => setSelectedLineIds([])}
                      >
                        مسح التحديد
                      </button>
                    </div>
                  </div>

                  {isReconItemsLoading ? (
                    <div className="p-8 text-center"><Loading /></div>
                  ) : reconCalc.items.length === 0 ? (
                    <div className="p-8 text-center text-xs text-slate-500">لا توجد قيود مرحّلة على هذا الحساب البنكي حتى الآن.</div>
                  ) : (
                    <div className="max-h-80 overflow-auto">
                      <table className="table w-full text-right text-xs">
                        <thead className="bg-slate-50/90 sticky top-0 border-b border-slate-200 font-bold text-slate-700">
                          <tr>
                            <th className="py-2.5 px-3 w-10 text-center">مطابق</th>
                            <th className="py-2.5 px-3">التاريخ</th>
                            <th className="py-2.5 px-3">رقم القيد</th>
                            <th className="py-2.5 px-3">المرجع</th>
                            <th className="py-2.5 px-3">البيان</th>
                            <th className="py-2.5 px-3 text-center">وارد / مدين (+)</th>
                            <th className="py-2.5 px-3 text-center">صادر / دائن (-)</th>
                            <th className="py-2.5 px-3 text-center">حالة المطابقة</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {reconCalc.items.map((item: any) => {
                            const checked = selectedLineIds.includes(item.lineId);
                            return (
                              <tr key={item.lineId} className={item.reconciled ? 'bg-emerald-50/30 text-slate-500' : 'hover:bg-indigo-50/30'}>
                                <td className="py-2 px-3 text-center">
                                  <input
                                    type="checkbox"
                                    disabled={item.reconciled}
                                    checked={item.reconciled || checked}
                                    onChange={(e) => {
                                      setSelectedLineIds((prev) =>
                                        e.target.checked ? [...prev, item.lineId] : prev.filter((x) => x !== item.lineId),
                                      );
                                    }}
                                  />
                                </td>
                                <td className="py-2 px-3 font-mono">{date(item.entryDate)}</td>
                                <td className="py-2 px-3"><JournalLinkBadge entryId={item.journalEntryId} entryNo={item.entryNo} compact /></td>
                                <td className="py-2 px-3 font-mono text-slate-600">{item.reference || '—'}</td>
                                <td className="py-2 px-3 max-w-xs truncate">{item.description}</td>
                                <td className="py-2 px-3 text-center font-mono text-emerald-700 font-bold">{item.debit > 0 ? money(item.debit) : '—'}</td>
                                <td className="py-2 px-3 text-center font-mono text-rose-700 font-bold">{item.credit > 0 ? money(item.credit) : '—'}</td>
                                <td className="py-2 px-3 text-center">
                                  <Badge color={item.reconciled ? 'green' : checked ? 'blue' : 'amber'}>
                                    {item.reconciled ? 'تمت مطابقتها' : checked ? 'محددة للاعتماد' : 'معلّقة'}
                                  </Badge>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>

              {/* Reconciliation History */}
              <div className="card bg-white border border-slate-200 shadow-sm rounded-xl overflow-hidden p-6">
                <h4 className="text-sm font-black text-slate-900 mb-3 flex items-center gap-2">
                  <FileCheck className="size-4 text-emerald-600" />
                  سجل التسويات البنكية المعتمدة (Reconciliations History)
                </h4>
                {reconHistory.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
                    لم يتم ترحيل تسويات بنكية لهذا الحساب بعد.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="table w-full text-right text-xs">
                      <thead className="bg-slate-50/80 border-b border-slate-200 font-bold text-slate-700">
                        <tr>
                          <th className="py-2.5 px-3">تاريخ الكشف</th>
                          <th className="py-2.5 px-3">الحساب البنكي</th>
                          <th className="py-2.5 px-3 text-center">رصيد الكشف الفعلي</th>
                          <th className="py-2.5 px-3 text-center">الرصيد الدفتري المعدل</th>
                          <th className="py-2.5 px-3 text-center">العمولات البنكية</th>
                          <th className="py-2.5 px-3 text-center">فرق التسوية</th>
                          <th className="py-2.5 px-3 text-center">قيد العمولات</th>
                          <th className="py-2.5 px-3 text-center">الحالة</th>
                          <th className="py-2.5 px-3 text-center">بيان التسوية</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {reconHistory.map((rec: any) => (
                          <tr key={rec.id} className="hover:bg-slate-50/60">
                            <td className="py-2.5 px-3 font-mono">{date(rec.statementDate)}</td>
                            <td className="py-2.5 px-3 font-bold">{rec.bankAccountName}</td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-blue-800">{money(rec.statementBalance)}</td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold text-emerald-700">{money(rec.clearedBalance || rec.bookBalance)}</td>
                            <td className="py-2.5 px-3 text-center font-mono text-amber-700">{money(rec.bankCharges || 0)}</td>
                            <td className="py-2.5 px-3 text-center font-mono font-bold">{money(rec.difference || 0)}</td>
                            <td className="py-2.5 px-3 text-center">
                              <JournalLinkBadge entryId={rec.adjustmentJournalEntryId} entryNo={rec.adjustmentJournalEntryNo} compact />
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <Badge color={Math.abs(Number(rec.difference || 0)) < 0.01 ? 'green' : 'amber'}>
                                {Math.abs(Number(rec.difference || 0)) < 0.01 ? 'متطابق' : 'مرحّل بفارق'}
                              </Badge>
                            </td>
                            <td className="py-2.5 px-3 text-center">
                              <RowActionBar
                                className="justify-center"
                                onPreview={() => ExportEngine.openDetailPreview(buildReconDoc(rec))}
                                onPrint={() => void ExportEngine.printDetail(buildReconDoc(rec))}
                                onPdf={() => void ExportEngine.exportDetailPdf(buildReconDoc(rec))}
                                onExcel={() => void ExportEngine.exportDetailExcel(buildReconDoc(rec))}
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ================= MODAL: Inter-Bank FX Transfer ================= */}
      {transferModalOpen && (
        <InterBankTransferModal
          bankAccounts={bankAccounts}
          onClose={() => setTransferModalOpen(false)}
          onSuccess={() => {
            setTransferModalOpen(false);
            qc.invalidateQueries({ queryKey: ['bank-accounts-hub'] });
            qc.invalidateQueries({ queryKey: ['recent-bank-transfers'] });
            toast.success('تم تنفيذ التحويل البنكي وتوليد القيد المحاسبي المتزن بنجاح');
          }}
        />
      )}

      {/* ================= MODAL: Add / Edit Bank Account ================= */}
      {newBankModalOpen && (
        <AddNewBankAccountModal
          glAccounts={glAccounts}
          editingAccount={editingBank}
          onClose={() => {
            setNewBankModalOpen(false);
            setEditingBank(null);
          }}
          onSuccess={() => {
            const wasEdit = Boolean(editingBank);
            setNewBankModalOpen(false);
            setEditingBank(null);
            qc.invalidateQueries({ queryKey: ['bank-accounts-hub'] });
            qc.invalidateQueries({ queryKey: ['treasury-accounts'] });
            toast.success(wasEdit ? 'تم تحديث بيانات الحساب البنكي بنجاح' : 'تمت إضافة الحساب البنكي بنجاح');
          }}
        />
      )}

      <ConfirmDialog
        open={Boolean(deletingBank)}
        title={`حذف الحساب: ${deletingBank?.name || ''}`}
        message="سيتم التحقق من خلو الحساب من السندات والشيكات والحركات المرحّلة قبل الحذف. هل تريد المتابعة؟"
        danger
        busy={deleteBankMut.isPending}
        onClose={() => setDeletingBank(null)}
        onConfirm={() => deletingBank && deleteBankMut.mutate(deletingBank.id)}
      />

      <ReasonDialog
        open={Boolean(cancellingTransfer)}
        title={`إلغاء التحويل البنكي ${cancellingTransfer?.reference || ''}`}
        confirmText="إلغاء التحويل وعكس القيد المحاسبي"
        danger
        onClose={() => setCancellingTransfer(null)}
        onConfirm={async (reason) => {
          if (cancellingTransfer) {
            await cancelTransferMut.mutateAsync({ id: cancellingTransfer.id, reason });
          }
        }}
      />

      {/* ================= MODAL: Print Transfer Voucher ================= */}
      {printTransfer && (
        <PrintTransferVoucherModal
          transfer={printTransfer}
          onClose={() => setPrintTransfer(null)}
        />
      )}
    </div>
  );
}

// -----------------------------------------------------------------------------
// Sub-Modal: Inter-Bank FX Transfer
// -----------------------------------------------------------------------------
function InterBankTransferModal({
  bankAccounts, onClose, onSuccess,
}: {
  bankAccounts: BankAccount[];
  onClose: () => void;
  onSuccess: () => void;
}) {
  const draft = loadFormDraft<any>('bank-transfer-new');
  const [sourceId, setSourceId] = useState(draft?.sourceId || bankAccounts[0]?.id || '');
  const [targetId, setTargetId] = useState(draft?.targetId || bankAccounts[1]?.id || '');
  const [transferDate, setTransferDate] = useState(draft?.transferDate || today());
  const [sourceAmount, setSourceAmount] = useState(draft?.sourceAmount || '50000');
  const [rate, setRate] = useState(draft?.rate || '13.15');
  const [bankFee, setBankFee] = useState(draft?.bankFee || '150');
  const [reference, setReference] = useState(draft?.reference || `TRF-${today().replace(/-/g, '')}-01`);
  const [notes, setNotes] = useState(draft?.notes || 'تحويل سيولة بنكية بين الحسابات لتغطية التزامات الفرع والتشغيل');

  const persistTransferDraft = (patch: Record<string, any>) => {
    saveFormDraft('bank-transfer-new', {
      sourceId, targetId, transferDate, sourceAmount, rate, bankFee, reference, notes, ...patch,
    });
  };

  const sourceAcc = bankAccounts.find((b) => b.id === sourceId) || bankAccounts[0];
  const targetAcc = bankAccounts.find((b) => b.id === targetId) || bankAccounts[1];

  const isCrossCurrency = sourceAcc?.currencyCode !== targetAcc?.currencyCode;

  // Compute target amount
  const computedTargetAmount = useMemo(() => {
    const s = parseFloat(sourceAmount || '0');
    const r = parseFloat(rate || '1');
    if (!isCrossCurrency) return s;
    return Math.round(s * r * 100) / 100;
  }, [sourceAmount, rate, isCrossCurrency]);

  const toast = useToast();
  const qc = useQueryClient();

  const transferMut = useMutation({
    mutationFn: async () => {
      if (!sourceAcc || !targetAcc) throw new Error('يرجى تحديد حسابات البنوك');
      if (sourceAcc.id === targetAcc.id) throw new Error('لا يمكن التحويل لنفس الحساب');

      return api.post('/bank-transfers', {
        sourceBankId: sourceAcc.id,
        targetBankId: targetAcc.id,
        transferDate,
        sourceCurrency: sourceAcc.currencyCode,
        sourceAmount: parseFloat(sourceAmount || '0'),
        targetCurrency: targetAcc.currencyCode,
        targetAmount: computedTargetAmount,
        exchangeRate: parseFloat(rate || '1'),
        bankFee: parseFloat(bankFee || '0'),
        reference,
        notes,
      });
    },
    onSuccess: () => {
      clearFormDraft('bank-transfer-new');
      qc.invalidateQueries({ queryKey: ['journals'] });
      qc.invalidateQueries({ queryKey: ['accounts'] });
      onSuccess();
    },
    onError: (e) => toast.error(e),
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      dirty={Boolean(sourceAmount || notes)}
      saving={transferMut.isPending}
      onSaveShortcut={() => !transferMut.isPending && transferMut.mutate()}
      title="تحويل بين الحسابات البنكية وصرافة العملات (Inter-Bank FX Transfer)"
      footer={
        <div className="flex items-center gap-2">
          <button type="button" className="btn-secondary text-xs" disabled={transferMut.isPending} onClick={onClose}>إلغاء</button>
          <button
            type="button"
            className="btn-primary text-xs flex items-center gap-1.5"
            onClick={() => transferMut.mutate()}
            disabled={transferMut.isPending}
          >
            {transferMut.isPending && <Spinner className="size-3.5" />}
            تأكيد التحويل وتوليد القيد المحاسبي
          </button>
        </div>
      }
    >
      <form
        data-erp-form
        onSubmit={(e) => {
          e.preventDefault();
          transferMut.mutate();
        }}
        onKeyDown={(e) => handleErpFormKeyDown(e, { onSave: () => !transferMut.isPending && transferMut.mutate() })}
        className="space-y-4 text-xs"
      >
        {/* Source & Target Accounts */}
        <FormSection title="أطراف التحويل البنكي" columns={2}>
          <Field label="من الحساب البنكي (المصدر)" required>
            <SearchableSelect
              clearable={false}
              value={sourceId}
              onChange={(val) => {
                setSourceId(val);
                persistTransferDraft({ sourceId: val });
              }}
              options={bankAccounts.map((b) => ({ value: b.id, label: `${b.name} (${b.currencyCode})` }))}
            />
          </Field>

          <Field label="إلى الحساب البنكي (المستلم)" required>
            <SearchableSelect
              clearable={false}
              value={targetId}
              onChange={(val) => {
                setTargetId(val);
                persistTransferDraft({ targetId: val });
              }}
              options={bankAccounts.map((b) => ({ value: b.id, label: `${b.name} (${b.currencyCode})` }))}
            />
          </Field>
        </FormSection>

        {/* Currency Conversion Alert Banner */}
        {isCrossCurrency && (
          <div className="p-3 bg-cyan-50 border border-cyan-200 rounded-lg text-cyan-900 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="size-4 text-cyan-700 shrink-0" />
              <span>
                عملية صرافة عملات دولية: <strong>{sourceAcc?.currencyCode}</strong> ➔ <strong>{targetAcc?.currencyCode}</strong>
              </span>
            </div>
            <span className="font-mono font-bold text-xs bg-cyan-100 text-cyan-800 px-2 py-0.5 rounded">
              سعر الصرف: {rate}
            </span>
          </div>
        )}

        {/* Transfer Amounts & Rate */}
        <FormSection title="تفاصيل المبالغ وأسعار الصرف والتوثيق" columns={3}>
          <Field label={`المبلغ المحول (${sourceAcc?.currencyCode || ''})`} required>
            <input
              type="number"
              step="any"
              className="input w-full font-mono font-bold text-blue-900"
              value={sourceAmount}
              onChange={(e) => {
                setSourceAmount(e.target.value);
                persistTransferDraft({ sourceAmount: e.target.value });
              }}
              required
            />
          </Field>

          <Field label="سعر الصرف المطبق (Spot Rate)">
            <input
              type="number"
              step="any"
              className="input w-full font-mono font-bold text-cyan-800"
              value={rate}
              onChange={(e) => {
                setRate(e.target.value);
                persistTransferDraft({ rate: e.target.value });
              }}
              disabled={!isCrossCurrency}
            />
          </Field>

          <Field label={`المبلغ المستلم (${targetAcc?.currencyCode || ''})`}>
            <input
              type="number"
              step="any"
              className="input w-full font-mono font-bold text-emerald-700 bg-slate-50"
              value={computedTargetAmount}
              readOnly
            />
          </Field>

          <Field label="تاريخ التحويل" required>
            <input
              type="date"
              className="input w-full font-mono"
              value={transferDate}
              onChange={(e) => {
                setTransferDate(e.target.value);
                persistTransferDraft({ transferDate: e.target.value });
              }}
              required
            />
          </Field>

          <Field label="عمولة التحويل البنكي (إن وجدت)">
            <input
              type="number"
              step="any"
              className="input w-full font-mono"
              value={bankFee}
              onChange={(e) => {
                setBankFee(e.target.value);
                persistTransferDraft({ bankFee: e.target.value });
              }}
            />
          </Field>

          <Field label="رقم إشعار التحويل / السويفت">
            <input
              className="input w-full font-mono"
              placeholder="مثال: SWIFT-99120"
              value={reference}
              onChange={(e) => {
                setReference(e.target.value);
                persistTransferDraft({ reference: e.target.value });
              }}
            />
          </Field>

          <Field label="البيان والغرض من التحويل" className="md:col-span-3">
            <textarea
              className="input w-full h-16 py-2"
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                persistTransferDraft({ notes: e.target.value });
              }}
            />
          </Field>
        </FormSection>

        {/* Accounting Journal Preview Strip */}
        <div className="p-3.5 bg-slate-900 text-white rounded-xl space-y-2 font-mono text-xs">
          <div className="flex items-center justify-between text-slate-300 font-sans border-b border-slate-700 pb-1.5">
            <span className="font-bold flex items-center gap-1.5">
              <Layers className="size-3.5 text-cyan-400" />
              المعاينة المحاسبية للقيد الآلي المتزن:
            </span>
            <span className="text-[11px] text-cyan-400">DOUBLE-ENTRY BALANCED</span>
          </div>
          <div className="flex justify-between items-center text-emerald-400">
            <span>من حـ/ {targetAcc?.name} ({targetAcc?.glAccountCode}) [مدين]:</span>
            <span className="font-bold">+{money(computedTargetAmount)} {targetAcc?.currencyCode}</span>
          </div>
          <div className="flex justify-between items-center text-rose-400">
            <span>إلى حـ/ {sourceAcc?.name} ({sourceAcc?.glAccountCode}) [دائن]:</span>
            <span className="font-bold">-{money(parseFloat(sourceAmount || '0'))} {sourceAcc?.currencyCode}</span>
          </div>
        </div>
      </form>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// Sub-Modal: Add / Edit Bank Account
// -----------------------------------------------------------------------------
function AddNewBankAccountModal({
  glAccounts,
  editingAccount,
  onClose,
  onSuccess,
}: {
  glAccounts: any[];
  editingAccount?: BankAccount | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const base = useBaseCurrency();
  const toast = useToast();
  const isEdit = Boolean(editingAccount?.id);
  const draft = !isEdit ? loadFormDraft<any>('bank-account-new') : null;

  const [code, setCode] = useState(editingAccount?.code ?? draft?.code ?? '');
  const [name, setName] = useState(editingAccount?.name ?? draft?.name ?? '');
  const [kind, setKind] = useState<'BANK' | 'CASH'>(editingAccount?.kind ?? draft?.kind ?? 'BANK');
  const [bankName, setBankName] = useState(editingAccount?.bankName ?? draft?.bankName ?? '');
  const [accountNumber, setAccountNumber] = useState(editingAccount?.accountNumber ?? draft?.accountNumber ?? '');
  const [iban, setIban] = useState(editingAccount?.iban ?? draft?.iban ?? '');
  const [currencyCode, setCurrencyCode] = useState(editingAccount?.currencyCode ?? draft?.currencyCode ?? base ?? 'SAR');
  const [autoCreateGlAccount, setAutoCreateGlAccount] = useState(!isEdit);
  const [glAccountId, setGlAccountId] = useState(editingAccount?.glAccountId ?? glAccounts[0]?.id ?? '');
  const [openingBalance, setOpeningBalance] = useState('0');
  const [isActive, setIsActive] = useState(editingAccount ? editingAccount.isActive : true);
  const [blockOverdraft, setBlockOverdraft] = useState(Boolean((editingAccount as any)?.blockOverdraft));

  const persistDraft = (patch: Record<string, any>) => {
    if (isEdit) return;
    saveFormDraft('bank-account-new', {
      code, name, kind, bankName, accountNumber, iban, currencyCode, ...patch,
    });
  };

  const createMut = useMutation({
    mutationFn: () => {
      if (!name.trim()) throw new Error('يرجى إدخال اسم الحساب البنكي أو الخزينة');
      if (isEdit && editingAccount) {
        return api.patch(`/treasury/accounts/${editingAccount.id}`, {
          code: code.trim() || editingAccount.code,
          name: name.trim(),
          bankName: kind === 'BANK' ? (bankName.trim() || null) : 'خزينة نقدية',
          accountNumber: accountNumber.trim() || null,
          iban: iban.trim() || null,
          isActive,
          blockOverdraft,
        });
      }
      return api.post('/treasury/accounts', {
        code: code || `${kind === 'CASH' ? 'CSH' : 'BNK'}-${Date.now().toString().slice(-4)}`,
        name: name.trim(),
        kind,
        bankName: kind === 'BANK' ? bankName : 'خزينة نقدية',
        accountNumber: accountNumber || null,
        iban: iban || null,
        currencyCode,
        autoCreateGlAccount,
        glAccountId: autoCreateGlAccount ? undefined : glAccountId,
        openingBalance: Number(openingBalance || 0),
        isActive: true,
        blockOverdraft,
      });
    },
    onSuccess: () => {
      if (!isEdit) clearFormDraft('bank-account-new');
      onSuccess();
    },
    onError: (e) => toast.error(e),
  });

  return (
    <Modal
      open
      onClose={onClose}
      size="xl"
      dirty={Boolean(code || name || accountNumber || iban)}
      saving={createMut.isPending}
      onSaveShortcut={() => !createMut.isPending && createMut.mutate()}
      title={isEdit ? `تعديل بيانات الحساب: ${editingAccount?.name}` : 'إضافة حساب بنكي أو خزينة نقدية جديدة'}
      footer={
        <div className="flex items-center gap-2">
          <button type="button" className="btn-secondary text-xs" disabled={createMut.isPending} onClick={onClose}>إلغاء</button>
          <button
            type="button"
            className="btn-primary text-xs flex items-center gap-1.5"
            onClick={() => createMut.mutate()}
            disabled={createMut.isPending || !name.trim()}
          >
            {createMut.isPending ? <Spinner className="size-3.5" /> : <Save className="size-3.5" />}
            {isEdit ? 'حفظ التعديلات' : 'حفظ الحساب البنكي'}
          </button>
        </div>
      }
    >
      <form
        data-erp-form
        onSubmit={(e) => {
          e.preventDefault();
          createMut.mutate();
        }}
        onKeyDown={(e) => handleErpFormKeyDown(e, { onSave: () => !createMut.isPending && createMut.mutate() })}
        className="space-y-4 text-xs"
      >
        <FormSection title="الهوية المصرفية والعملة" columns={3}>
          <Field label="كود الحساب البنكي" required>
            <input
              dir="ltr"
              autoFocus
              className="input w-full font-mono"
              placeholder="مثال: BNK-ALBILAD-01"
              value={code}
              onChange={(e) => {
                const v = e.target.value.toUpperCase();
                setCode(v);
                persistDraft({ code: v });
              }}
              required
            />
          </Field>

          <Field label="نوع الحساب" required>
            <SearchableSelect
              clearable={false}
              disabled={isEdit}
              value={kind}
              onChange={(v) => {
                const k = (v || 'BANK') as 'BANK' | 'CASH';
                setKind(k);
                persistDraft({ kind: k });
              }}
              options={[
                { value: 'BANK', label: 'حساب بنكي (Bank Account)' },
                { value: 'CASH', label: 'خزينة وصندوق نقدي (Cash Safe)' },
              ]}
            />
          </Field>

          <Field label="عملة الحساب" required>
            <SearchableSelect
              clearable={false}
              disabled={isEdit}
              value={currencyCode}
              onChange={(v) => {
                const c = v || 'SAR';
                setCurrencyCode(c);
                persistDraft({ currencyCode: c });
              }}
              options={[
                { value: 'SAR', label: 'SAR — ريال سعودي' },
                { value: 'EGP', label: 'EGP — جنيه مصري' },
                { value: 'USD', label: 'USD — دولار أمريكي' },
              ]}
            />
          </Field>

          <Field label="اسم الحساب الكامل" required className="md:col-span-2">
            <input
              className="input w-full font-bold"
              placeholder="مثال: حساب مصرف البلاد - فرع الرياض الرئيسي"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                persistDraft({ name: e.target.value });
              }}
              required
            />
          </Field>

          {kind === 'BANK' && (
            <Field label="اسم البنك / المؤسسة المصرفية" required>
              <input
                className="input w-full"
                placeholder="مثال: بنك الرياض / مصرف الإنماء / CIB"
                value={bankName}
                onChange={(e) => {
                  setBankName(e.target.value);
                  persistDraft({ bankName: e.target.value });
                }}
              />
            </Field>
          )}
          <label className="flex items-center gap-2 text-sm font-bold cursor-pointer rounded-xl border border-amber-200 bg-amber-50/60 px-3 py-2 dark:border-amber-800/60 dark:bg-amber-950/20">
            <input type="checkbox" checked={blockOverdraft} onChange={(e) => setBlockOverdraft(e.target.checked)} />
            منع السحب على المكشوف (رفض أي صرف يجعل الرصيد سالباً؛ وإلا يظهر تنبيه فقط)
          </label>
        </FormSection>

        {!isEdit && (
          <FormSection title="الرصيد الافتتاحي والربط المحاسبي" columns={2}>
            <Field label="الرصيد الافتتاحي (يولد قيداً افتتاحياً)">
              <input
                type="number"
                step="any"
                min="0"
                className="input w-full font-mono font-bold"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
              />
            </Field>
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-2.5 bg-slate-50/70 dark:bg-slate-900/50">
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input type="checkbox" checked={autoCreateGlAccount} onChange={(e) => setAutoCreateGlAccount(e.target.checked)} />
                إنشاء حساب أستاذ فرعي تلقائياً لهذا الحساب في شجرة الحسابات (تحت 1101)
              </label>
              {!autoCreateGlAccount && (
                <Field label="حساب الأستاذ العام المرتبط (GL Account)" required>
                  <SearchableSelect
                    clearable={false}
                    value={glAccountId}
                    onChange={setGlAccountId}
                    options={glAccounts.map((a) => ({ value: a.id, label: `${a.code} — ${a.nameAr}` }))}
                  />
                </Field>
              )}
            </div>
          </FormSection>
        )}

        {kind === 'BANK' && (
          <FormSection title="التفاصيل المصرفية الدولية والحالة" columns={isEdit ? 3 : 2}>
            <Field label="رقم الحساب البنكي">
              <input
                className="input w-full font-mono"
                placeholder="رقم الحساب الداخلي"
                value={accountNumber}
                onChange={(e) => {
                  setAccountNumber(e.target.value);
                  persistDraft({ accountNumber: e.target.value });
                }}
              />
            </Field>

            <Field label="رقم الآيبان الدولي (IBAN)">
              <input
                className="input w-full font-mono"
                placeholder="SA..."
                value={iban}
                onChange={(e) => {
                  const v = e.target.value.toUpperCase();
                  setIban(v);
                  persistDraft({ iban: v });
                }}
              />
            </Field>

            {isEdit && (
              <Field label="حالة الحساب">
                <SearchableSelect
                  clearable={false}
                  value={isActive ? 'ACTIVE' : 'INACTIVE'}
                  onChange={(v) => setIsActive(v !== 'INACTIVE')}
                  options={[
                    { value: 'ACTIVE', label: 'نشط ومفعل للاستخدام' },
                    { value: 'INACTIVE', label: 'معطل ومجمد مؤقتاً' },
                  ]}
                />
              </Field>
            )}
          </FormSection>
        )}
      </form>
    </Modal>
  );
}

// -----------------------------------------------------------------------------
// Sub-Modal: Print Transfer Voucher A4
// -----------------------------------------------------------------------------
function PrintTransferVoucherModal({
  transfer, onClose,
}: {
  transfer: BankTransferRecord;
  onClose: () => void;
}) {
  const { company } = useAuth();
  const buildDoc = (): RoyalDetailDocumentOptions => ({
    title: 'سند تحويل بنكي وصرافة عملات رسمي معتمد',
    subtitle: 'مستند تحويل مصرفي بين الحسابات البنكية ومطابقة سعر الصرف',
    filename: `bank-transfer-${transfer.reference}-${transfer.transferDate}`,
    docNo: transfer.reference,
    docDate: date(transfer.transferDate),
    currency: transfer.sourceCurrency,
    statusLabel: (transfer as any).status === 'CANCELLED' ? 'ملغى ومعكوس' : 'تحويل مرحّل ومعتمد',
    statusTone: (transfer as any).status === 'CANCELLED' ? 'red' : 'green',
    watermark: (transfer as any).status === 'CANCELLED' ? 'CANCELLED' : 'NONE',
    kpis: [
      { label: 'المبلغ المحول منه', value: `${money(transfer.sourceAmount)} ${transfer.sourceCurrency}`, tone: 'navy' },
      { label: 'المبلغ المستلم', value: `${money(transfer.targetAmount)} ${transfer.targetCurrency}`, tone: 'emerald' },
      { label: 'سعر الصرف المطبق', value: String(transfer.exchangeRate), tone: 'sky' },
      { label: 'العمولة البنكية', value: transfer.bankFee > 0 ? `${money(transfer.bankFee)} ${transfer.sourceCurrency}` : '0.00', tone: 'amber' },
    ],
    metaFields: [
      { label: 'رقم السند والمرجع', value: transfer.reference },
      { label: 'تاريخ التحويل', value: date(transfer.transferDate) },
      { label: 'رقم القيد المحاسبي', value: transfer.journalEntryNo || '—' },
      { label: 'الحساب المحول منه', value: transfer.sourceBankName },
      { label: 'الحساب المستلم', value: transfer.targetBankName },
      { label: 'البيان والغرض', value: transfer.notes || '—' },
    ],
    totalAmountForTafqeet: Number(transfer.sourceAmount || 0),
    signatureLabels: ['أمين الخزينة / المحاسب', 'المراجعة والتدقيق', 'اعتماد المدير المالي'],
  });
  return (
    <Modal
      open
      onClose={onClose}
      title="سند تحويل بنكي وصرافة عملات رسمي (للطباعة A4)"
      maxWidth="max-w-3xl"
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-secondary text-xs" onClick={onClose}>إغلاق</button>
          <button
            className="btn-secondary text-xs flex items-center gap-1.5 border-indigo-200 text-indigo-700"
            onClick={() => ExportEngine.openDetailPreview(buildDoc())}
          >
            <Printer className="size-3.5" /> معاينة قبل الطباعة (A4)
          </button>
          <button
            className="btn-secondary text-xs flex items-center gap-1.5"
            onClick={() => void ExportEngine.printDetail(buildDoc())}
          >
            <Printer className="size-3.5" /> طباعة A4
          </button>
          <button
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-rose-600 to-red-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
            onClick={() => void ExportEngine.exportDetailPdf(buildDoc())}
          >
            <Printer className="size-3.5" /> تصدير PDF مباشر
          </button>
          <button
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
            onClick={() =>
              void ExportEngine.exportDetailExcel({
                title: `سند تحويل بنكي ${transfer.reference}`,
                filename: `bank-transfer-${transfer.reference}-${transfer.transferDate}`,
                docNo: transfer.reference,
                currency: transfer.sourceCurrency,
                metaFields: [
                  { label: 'رقم السند', value: transfer.reference },
                  { label: 'تاريخ التحويل', value: date(transfer.transferDate) },
                  { label: 'رقم القيد المحاسبي', value: transfer.journalEntryNo || '—' },
                  { label: 'الحساب المحول منه', value: transfer.sourceBankName },
                  { label: 'الحساب المستلم', value: transfer.targetBankName },
                  { label: 'المبلغ المصروف', value: `${money(transfer.sourceAmount)} ${transfer.sourceCurrency}` },
                  { label: 'المبلغ المستلم', value: `${money(transfer.targetAmount)} ${transfer.targetCurrency}` },
                  { label: 'سعر الصرف', value: transfer.exchangeRate },
                  { label: 'عمولة التحويل', value: transfer.bankFee },
                  { label: 'البيان', value: transfer.notes || '—' },
                ],
              })
            }
          >
            Excel ملكي
          </button>
        </div>
      }
    >
      <div className="space-y-6 p-4 bg-white border border-slate-300 rounded-xl text-slate-900" id="print-transfer-voucher">
        {/* Header */}
        <div className="flex items-center justify-between border-b-2 border-slate-900 pb-4">
          <div>
            <div className="text-xl font-black text-slate-900">{company?.nameAr || 'شركة نظم إمداد للتقنية والحلول الرقمية'}</div>
            <div className="text-xs text-slate-600 mt-1">سند تحويل بنكي وصرافة عملات بين الحسابات المصرفية</div>
          </div>
          <div className="text-left font-mono text-xs">
            <div>التاريخ: {date(transfer.transferDate)}</div>
            <div>رقم السند: {transfer.reference}</div>
            <div className="text-blue-800 font-bold">قيد اليومية: {transfer.journalEntryNo}</div>
          </div>
        </div>

        {/* Transfer Grid */}
        <div className="grid grid-cols-2 gap-4 text-xs border border-slate-300 p-4 rounded-lg bg-slate-50/50">
          <div><span className="font-bold">الحساب المحول منه:</span> {transfer.sourceBankName}</div>
          <div><span className="font-bold">الحساب المستلم:</span> {transfer.targetBankName}</div>
          <div><span className="font-bold">المبلغ المصروف:</span> <strong className="font-mono text-blue-900 text-sm">{money(transfer.sourceAmount)} {transfer.sourceCurrency}</strong></div>
          <div><span className="font-bold">المبلغ المستلم المحول:</span> <strong className="font-mono text-emerald-800 text-sm">{money(transfer.targetAmount)} {transfer.targetCurrency}</strong></div>
          <div><span className="font-bold">سعر الصرف المطبق:</span> <span className="font-mono font-bold text-cyan-800">{transfer.exchangeRate}</span></div>
          <div><span className="font-bold">عمولة التحويل البنكي:</span> {transfer.bankFee > 0 ? `${money(transfer.bankFee)} EGP` : 'لا توجد عمولة'}</div>
          {transfer.notes && (
            <div className="col-span-2 pt-2 border-t border-slate-200">
              <span className="font-bold">البيان والغرض:</span> {transfer.notes}
            </div>
          )}
        </div>

        {/* Signatures */}
        <div className="pt-8 grid grid-cols-3 gap-6 text-center text-xs">
          <div className="space-y-12">
            <div className="font-bold">مسؤول الخزينة والبنوك</div>
            <div className="border-t border-slate-400 pt-1 font-mono text-[11px] text-slate-600">التوقيع والتاريخ</div>
          </div>
          <div className="space-y-12">
            <div className="font-bold">المحاسب المالي</div>
            <div className="border-t border-slate-400 pt-1 font-mono text-[11px] text-slate-600">التوقيع والمراجعة</div>
          </div>
          <div className="space-y-12">
            <div className="font-bold">المدير المالي التنفيذي (CFO)</div>
            <div className="border-t border-slate-400 pt-1 font-mono text-[11px] text-slate-600">الاعتماد والخاتم</div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
