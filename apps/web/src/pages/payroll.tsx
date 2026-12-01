import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BarChart3, Briefcase, Calculator, Award, CheckCircle2, Clock, Eye, FileCheck2, FileSpreadsheet, FileText, Landmark, Pencil, PieChart, Play, Plus, Printer, Search, Trash2, Users, Wallet } from 'lucide-react';
import { api, Page } from '../lib/api';
import { date as _date, money, today } from '../lib/format';
import { ExportEngine, RoyalDetailDocumentOptions } from '../engine/export-engine';
import { ActiveBadge, CrudPage, FieldDef } from '../components/CrudPage';
import { ExecutiveBarChart, ExecutiveChartCard, ExecutiveDonutChart } from '../components/ExecutiveCharts';
import { ExportMenu } from '../components/ExportMenu';
import { FormModal, PeriodSelect, REF } from '../components/forms';
import { SearchableSelect } from '../components/SearchableSelect';
import { JournalLinkBadge } from '../components/JournalPreviewPill';
import { ActionButton, ActionGroup, AddButton, Badge, ConfirmDialog, EmptyState, ErrorState, Field, FormSection, Loading, Modal, PageHeader, Pager, ReasonDialog, Stat, useToast } from '../components/ui';

const CALC_METHOD: Record<string, string> = {
  FIXED: 'مبلغ ثابت',
  HOURS_RATE: 'ساعات × معدل × مضاعف',
  DAYS_RATE: 'أيام × معدل × مضاعف',
  PCT_BASIC: 'نسبة من الراتب الأساسي',
};
const VAR_CATEGORY: Record<string, { label: string; color?: string }> = {
  BONUS: { label: 'مكافأة', color: 'green' },
  OVERTIME: { label: 'إضافي', color: 'blue' },
  ADDITIONAL_PAY: { label: 'أجر إضافي (مشروع)', color: 'blue' },
  REWARD: { label: 'حافز', color: 'green' },
  ALLOWANCE: { label: 'بدل', color: 'blue' },
  DEDUCTION: { label: 'خصم', color: 'red' },
  ADVANCE: { label: 'سلفة', color: 'amber' },
  OTHER: { label: 'أخرى', color: 'slate' },
};
const LOAN_STATUS: Record<string, { label: string; color?: string }> = {
  ACTIVE: { label: 'نشط', color: 'blue' },
  SETTLED: { label: 'مسدد', color: 'green' },
  CANCELLED: { label: 'ملغى', color: 'red' },
};
const INST_STATUS: Record<string, { label: string; color?: string }> = {
  PENDING: { label: 'معلق', color: 'amber' },
  DEDUCTED: { label: 'مخصوم', color: 'green' },
  POSTPONED: { label: 'مؤجل', color: 'blue' },
  WAIVED: { label: 'معفو', color: 'slate' },
};
const RUN_STATUS: Record<string, { label: string; color?: string }> = {
  DRAFT: { label: 'مسودة', color: 'slate' },
  APPROVED: { label: 'معتمد (بانتظار الترحيل)', color: 'blue' },
  PROCESSING: { label: 'قيد المعالجة', color: 'blue' },
  POSTED: { label: 'مرحّل', color: 'green' },
  CANCELLED: { label: 'ملغى', color: 'red' },
};

const opts = (map: Record<string, any>) =>
  Object.entries(map).map(([value, v]) => ({ value, label: typeof v === 'string' ? v : v.label }));

// ================================================================== variable types
export const VariableTypesPage = () => (
  <CrudPage
    title="أنواع المتغيرات الشهرية"
    subtitle="تعريف أنواع المكافآت والإضافي والخصومات. كل نوع له طريقة حساب وحساب محاسبي مرتبط."
    path="/variable-types"
    entityLabel="نوع"
    columns={[
      { key: 'code', label: 'الرمز', className: 'num text-start' },
      { key: 'nameAr', label: 'الاسم' },
      { key: 'category', label: 'الفئة', render: (r) => <Badge color={VAR_CATEGORY[r.category]?.color}>{VAR_CATEGORY[r.category]?.label ?? r.category}</Badge> },
      { key: 'calcMethod', label: 'طريقة الحساب', render: (r) => CALC_METHOD[r.calcMethod] ?? r.calcMethod },
      { key: 'isTaxable', label: 'خاضع للضريبة', render: (r) => r.isTaxable ? 'نعم' : 'لا' },
      { key: 'affectsProfitability', label: 'يؤثر على الربحية', render: (r) => r.affectsProfitability ? 'نعم' : 'لا' },
      { key: 'isActive', label: 'الحالة', render: (r) => <ActiveBadge v={r.isActive} /> },
    ]}
    fields={[
      { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true, createOnly: true },
      { name: 'nameAr', label: 'الاسم بالعربية', type: 'text', required: true },
      { name: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true },
      { name: 'category', label: 'الفئة', type: 'select', options: opts(VAR_CATEGORY), required: true },
      { name: 'calcMethod', label: 'طريقة الحساب', type: 'select', options: opts(CALC_METHOD), required: true, default: 'FIXED' },
      { name: 'defaultAmount', label: 'المبلغ الافتراضي', type: 'decimal', hint: 'للطريقة الثابتة' },
      { name: 'defaultRate', label: 'المعدل الافتراضي', type: 'decimal', hint: 'للساعات/الأيام' },
      { name: 'defaultMultiplier', label: 'المضاعف الافتراضي', type: 'decimal', hint: 'للإضافي: 1.5 أو 2', default: '1' },
      { name: 'isTaxable', label: 'خاضع للضريبة', type: 'bool', default: false },
      { name: 'affectsProfitability', label: 'يؤثر على ربحية المشاريع', type: 'bool', default: true },
      { name: 'debitAccountId', label: 'حساب المدين', type: 'ref', ref: REF.postingAccount },
      { name: 'creditAccountId', label: 'حساب الدائن', type: 'ref', ref: REF.postingAccount },
      { name: 'isActive', label: 'نشط', type: 'bool', default: true },
      { name: 'notes', label: 'ملاحظات', type: 'textarea' },
    ]}
  />
);

// ================================================================== monthly variables
const OVERTIME_PRESETS = [
  { key: 'DAY', label: 'نهاري عادي (1.25x)', multiplier: '1.25' },
  { key: 'NIGHT_WEEKEND', label: 'ليلي / عطلة أسبوعية (1.50x)', multiplier: '1.5' },
  { key: 'HOLIDAY', label: 'عطلة رسمية / عيد (2.00x)', multiplier: '2' },
  { key: 'CUSTOM', label: 'مضاعف مخصص', multiplier: '' },
] as const;

export function MonthlyVariablesPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [periodId, setPeriodId] = useState('fp-2026-11');
  const [q, setQ] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | 'PROJECT' | 'GENERAL' | 'OVERTIME'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'DRAFT' | 'APPROVED' | 'POSTED'>('ALL');
  const [modalRow, setModalRow] = useState<any | null>(null);
  const [adding, setAdding] = useState(false);

  const list = useQuery({
    queryKey: ['/monthly-variables', periodId],
    enabled: !!periodId,
    queryFn: () => api.get<Page<any>>('/monthly-variables', { periodId, pageSize: 200 }),
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['/monthly-variables', periodId] });
    qc.invalidateQueries({ queryKey: ['/profitability/projects', periodId] });
    qc.invalidateQueries({ queryKey: ['/profitability/employees', periodId] });
    qc.invalidateQueries({ queryKey: ['/profitability/clients', periodId] });
  };

  const allRows: any[] = Array.isArray(list.data) ? list.data : (list.data?.data ?? []);
  const rows = allRows.filter((v: any) => {
    if (statusFilter !== 'ALL' && v.status !== statusFilter) return false;
    if (scopeFilter === 'PROJECT' && !v.projectId) return false;
    if (scopeFilter === 'GENERAL' && v.projectId) return false;
    if (scopeFilter === 'OVERTIME' && v.category !== 'OVERTIME') return false;
    if (q.trim()) {
      const s = q.trim().toLowerCase();
      return (
        String(v.employeeName || '').toLowerCase().includes(s) ||
        String(v.variableTypeName || '').toLowerCase().includes(s) ||
        String(v.projectName || '').toLowerCase().includes(s) ||
        String(v.notes || '').toLowerCase().includes(s)
      );
    }
    return true;
  });

  const totalApproved = rows.filter((v: any) => v.status === 'APPROVED' || v.status === 'POSTED').reduce((s: number, v: any) => s + Number(v.computedAmount || 0), 0);
  const totalDraft = rows.filter((v: any) => v.status === 'DRAFT').reduce((s: number, v: any) => s + Number(v.computedAmount || 0), 0);
  const totalOvertimeHours = rows.filter((v: any) => v.category === 'OVERTIME' || Number(v.hours || 0) > 0).reduce((s: number, v: any) => s + Number(v.hours || 0), 0);
  const totalProjectLinked = rows.filter((v: any) => Boolean(v.projectId)).reduce((s: number, v: any) => s + Number(v.computedAmount || 0), 0);

  return (
    <div className="space-y-4">
      <PageHeader
        title="المتغيرات الشهرية والعمل الإضافي"
        subtitle="إدارة الإضافي (عادي/ليلي/عطلات/مخصص)، المكافآت، الخصومات، والأجر الإضافي المرتبط بمشروع (Sections 13–15)"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title="سجل المتغيرات الشهرية والعمل الإضافي"
              periodLabel={periodId || 'الحالية'}
              filename={`monthly-variables-${periodId || today()}`}
              columns={[
                { key: 'employeeName', header: 'الموظف', width: 22 },
                { key: 'variableTypeName', header: 'النوع', width: 20 },
                { key: 'categoryLabel', header: 'الفئة', width: 15 },
                { key: 'scopeLabel', header: 'نطاق التحميل', width: 22 },
                { key: 'formulaLabel', header: 'البيان الحسابي', width: 18 },
                { key: 'computedAmount', header: 'المبلغ المحسوب (أساسي)', width: 18, type: 'currency', isTotal: true },
                { key: 'status', header: 'الحالة', width: 12 },
              ]}
              data={rows.map((v: any) => ({
                ...v,
                categoryLabel: VAR_CATEGORY[v.category]?.label || v.category,
                scopeLabel: v.projectName ? `مباشر على مشروع: ${v.projectName}` : 'عام (موزع بالتخصيص)',
                formulaLabel: Number(v.hours || 0) > 0
                  ? `${v.hours} س × ${money(v.rate || 0)} × ${v.multiplier || 1}x`
                  : Number(v.days || 0) > 0
                    ? `${v.days} يوم × ${money(v.rate || 0)} × ${v.multiplier || 1}x`
                    : v.calcMethod === 'PCT_BASIC'
                      ? `${v.amount || 0}% من الأساسي`
                      : 'مبلغ ثابت',
              }))}
            />
            {allRows.some((v: any) => v.status === 'DRAFT') && (
              <button
                className="btn-secondary text-xs flex items-center gap-1.5 border-emerald-500/40 text-emerald-700 dark:text-emerald-300"
                onClick={async () => {
                  try {
                    const res: any = await api.post('/monthly-variables/approve-all', { periodId });
                    refresh();
                    toast.success(`تم اعتماد ${res.approvedCount || ''} متغير شهري دفعة واحدة وتجهيزها لمسيّر الرواتب!`);
                  } catch (e) {
                    toast.error(e);
                  }
                }}
              >
                <CheckCircle2 className="size-3.5 text-emerald-600" /> اعتماد كافة المسودات
              </button>
            )}
            <button className="btn-primary text-xs flex items-center gap-1.5" onClick={() => { setModalRow(null); setAdding(true); }}>
              <Plus className="size-4" /> إضافة متغير / إضافي
            </button>
          </div>
        }
      />

      <div className="card p-3 flex flex-wrap items-end gap-3">
        <Field label="الفترة المالية"><PeriodSelect value={periodId} onChange={setPeriodId} className="w-56" /></Field>
        <Field label="بحث سريع">
          <div className="relative">
            <Search className="size-3.5 text-slate-400 absolute start-2.5 top-2.5" />
            <input
              className="input ps-8 w-52 text-xs"
              placeholder="اسم الموظف، النوع، المشروع..."
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
        </Field>
        <Field label="التوجيه / النطاق">
          <select className="input w-48 text-xs" value={scopeFilter} onChange={(e) => setScopeFilter(e.target.value as any)}>
            <option value="ALL">الكل ({allRows.length})</option>
            <option value="PROJECT">مرتبط بمشروع مباشر (Direct)</option>
            <option value="GENERAL">عام على الموظف (Allocation-Split)</option>
            <option value="OVERTIME">عمل إضافي (Overtime) فقط</option>
          </select>
        </Field>
        <Field label="الحالة">
          <select className="input w-36 text-xs" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as any)}>
            <option value="ALL">الكل</option>
            <option value="DRAFT">مسودة (Draft)</option>
            <option value="APPROVED">معتمد</option>
            <option value="POSTED">مرحّل</option>
          </select>
        </Field>
      </div>

      {periodId && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="إجمالي المعتمد والمرحّل" value={money(totalApproved)} tone="green" hint="مشمول في الربحية ومسيّر الرواتب" />
            <Stat label="في انتظار الاعتماد" value={money(totalDraft)} tone={totalDraft > 0 ? 'amber' : undefined} hint="مسودات لم تدخل الربحية بعد" />
            <Stat label="ساعات الإضافي المسجلة" value={`${totalOvertimeHours.toFixed(1)} ساعة`} tone="blue" hint="بحسب التوقيت والمضاعف" />
            <Stat label="متغيرات محمّلة لمشاريع" value={money(totalProjectLinked)} tone="indigo" hint="أجر إضافي ومكافآت مباشرة لمشروع" />
          </div>

          <div className="card overflow-hidden">
            {list.isLoading ? <Loading /> : list.error ? <ErrorState error={list.error} /> : rows.length === 0 ? <EmptyState text="لا توجد متغيرات مطابقة لمعايير البحث في هذه الفترة." /> : (
              <table className="table">
                <thead>
                  <tr>
                    <th>الموظف</th>
                    <th>النوع والبيان الحسابي</th>
                    <th>الفئة</th>
                    <th>توجيه التكلفة للربحية</th>
                    <th className="num">المبلغ المحسوب</th>
                    <th>الحالة</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((v: any) => {
                    const formulaBadge = Number(v.hours || 0) > 0
                      ? `${Number(v.hours)} ساعة × ${money(v.rate || 0)} × ${Number(v.multiplier || 1)}x`
                      : Number(v.days || 0) > 0
                        ? `${Number(v.days)} يوم × ${money(v.rate || 0)} × ${Number(v.multiplier || 1)}x`
                        : v.calcMethod === 'PCT_BASIC'
                          ? `${Number(v.amount || 0)}% من الأساسي`
                          : v.currencyCode && v.currencyCode !== 'SAR'
                            ? `${Number(v.amount || v.computedAmount).toLocaleString()} ${v.currencyCode}`
                            : null;
                    return (
                      <tr key={v.id}>
                        <td>
                          <Link to={`/hr/employees/${v.employeeId}`} className="text-brand-600 hover:underline font-medium">
                            {v.employeeName}
                          </Link>
                        </td>
                        <td>
                          <div className="font-medium text-xs">{v.variableTypeName}</div>
                          {formulaBadge && (
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">{formulaBadge}</div>
                          )}
                          {v.notes && <div className="text-[11px] text-slate-400 truncate max-w-xs" title={v.notes}>{v.notes}</div>}
                        </td>
                        <td><Badge color={VAR_CATEGORY[v.category]?.color}>{VAR_CATEGORY[v.category]?.label ?? v.category}</Badge></td>
                        <td className="text-xs">
                          {v.projectId ? (
                            <Link to={`/prj/projects/${v.projectId}`} className="inline-flex items-center gap-1 rounded bg-indigo-50 dark:bg-indigo-950/40 px-2 py-0.5 text-indigo-700 dark:text-indigo-300 font-medium hover:underline">
                              <Briefcase className="size-3" /> مباشر: {v.projectName || v.projectId}
                            </Link>
                          ) : (
                            <span className="text-slate-500 dark:text-slate-400">عام — يُوزع بنسبة التخصيص والـ Bench</span>
                          )}
                        </td>
                        <td className="num font-semibold">{money(v.computedAmount)}</td>
                        <td>
                          <Badge color={v.status === 'APPROVED' ? 'green' : v.status === 'POSTED' ? 'blue' : 'amber'}>
                            {v.status === 'DRAFT' ? 'مسودة' : v.status === 'APPROVED' ? 'معتمد' : v.status === 'POSTED' ? 'مرحّل' : v.status}
                          </Badge>
                        </td>
                        <td>
                          <div className="flex justify-end gap-1">
                            {v.status === 'DRAFT' && (
                              <>
                                <button
                                  title="تعديل المسودة"
                                  className="btn-ghost h-7 px-2 text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1"
                                  onClick={() => { setModalRow(v); setAdding(true); }}
                                >
                                  <Pencil className="size-3.5" /> تعديل
                                </button>
                                <button
                                  className="btn-ghost h-7 px-2 text-xs text-emerald-600 font-medium"
                                  onClick={async () => {
                                    try {
                                      await api.post(`/monthly-variables/${v.id}/approve`, {});
                                      refresh();
                                      toast.success('تم اعتماد المتغير وتضمينه في مسيّر الرواتب والربحية');
                                    } catch (e) {
                                      toast.error(e);
                                    }
                                  }}
                                >
                                  اعتماد
                                </button>
                                <button
                                  title="حذف"
                                  className="btn-ghost h-7 px-2 text-xs text-rose-600 flex items-center gap-1"
                                  onClick={async () => {
                                    if (!confirm('هل تريد حذف هذا المتغير؟')) return;
                                    try {
                                      await api.del(`/monthly-variables/${v.id}`);
                                      refresh();
                                      toast.success('تم الحذف');
                                    } catch (e) {
                                      toast.error(e);
                                    }
                                  }}
                                >
                                  <Trash2 className="size-3.5" /> حذف
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}

      <MonthlyVariableModal
        open={adding}
        periodId={periodId}
        editing={modalRow}
        onClose={() => { setAdding(false); setModalRow(null); }}
        onSuccess={() => {
          setAdding(false);
          setModalRow(null);
          refresh();
        }}
      />
    </div>
  );
}

function MonthlyVariableModal({
  open,
  periodId,
  editing,
  onClose,
  onSuccess,
}: {
  open: boolean;
  periodId: string;
  editing: any | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [employeeId, setEmployeeId] = useState('');
  const [variableTypeId, setVariableTypeId] = useState('');
  const [scope, setScope] = useState<'GENERAL' | 'PROJECT'>('GENERAL');
  const [projectId, setProjectId] = useState('');
  const [overtimePreset, setOvertimePreset] = useState<string>('NIGHT_WEEKEND');
  const [amount, setAmount] = useState('');
  const [hours, setHours] = useState('');
  const [days, setDays] = useState('');
  const [rate, setRate] = useState('');
  const [multiplier, setMultiplier] = useState('1.5');
  const [currencyCode, setCurrencyCode] = useState('SAR');
  const [notes, setNotes] = useState('');

  const employees = useQuery({
    queryKey: ['/employees', 'var-modal'],
    enabled: open,
    queryFn: () => api.get<Page<any>>('/employees', { pageSize: 200 }),
  });
  const varTypes = useQuery({
    queryKey: ['/variable-types', 'var-modal'],
    enabled: open,
    queryFn: () => api.get<Page<any>>('/variable-types', { pageSize: 200 }),
  });
  const projects = useQuery({
    queryKey: ['/projects', 'var-modal'],
    enabled: open,
    queryFn: () => api.get<Page<any>>('/projects', { pageSize: 200 }),
  });
  const empDetail = useQuery({
    queryKey: ['/employees', employeeId, 'var-modal'],
    enabled: open && !!employeeId,
    queryFn: () => api.get<any>(`/employees/${employeeId}`),
  });
  const empAssignments = useQuery({
    queryKey: ['/employees', employeeId, 'assignments', 'var-modal'],
    enabled: open && !!employeeId,
    queryFn: () => api.get<any[]>(`/employees/${employeeId}/assignments`),
  });
  const currencies = useQuery({
    queryKey: ['/company-currencies', 'var-modal'],
    enabled: open,
    queryFn: () => api.get<any[]>('/company-currencies'),
  });
  const rates = useQuery({
    queryKey: ['/exchange-rates', 'var-modal'],
    enabled: open,
    queryFn: () => api.get<Page<any>>('/exchange-rates', { pageSize: 200 }),
  });

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setEmployeeId(editing.employeeId || '');
      setVariableTypeId(editing.variableTypeId || '');
      setScope(editing.projectId ? 'PROJECT' : 'GENERAL');
      setProjectId(editing.projectId || '');
      setAmount(editing.amount != null ? String(editing.amount) : '');
      setHours(editing.hours != null ? String(editing.hours) : '');
      setDays(editing.days != null ? String(editing.days) : '');
      setRate(editing.rate != null ? String(editing.rate) : '');
      setMultiplier(editing.multiplier != null ? String(editing.multiplier) : '1');
      setCurrencyCode(editing.currencyCode || 'SAR');
      setNotes(editing.notes || '');
      const multStr = String(editing.multiplier ?? '');
      const matched = OVERTIME_PRESETS.find((p) => p.multiplier === multStr);
      setOvertimePreset(matched ? matched.key : 'CUSTOM');
    } else {
      setEmployeeId('');
      setVariableTypeId('');
      setScope('GENERAL');
      setProjectId('');
      setAmount('');
      setHours('');
      setDays('');
      setRate('');
      setMultiplier('1.5');
      setOvertimePreset('NIGHT_WEEKEND');
      setCurrencyCode('SAR');
      setNotes('');
    }
  }, [open, editing]);

  const asList = (v: any): any[] =>
    Array.isArray(v) ? v : Array.isArray(v?.data) ? v.data : Array.isArray(v?.assignments) ? v.assignments : [];

  const varTypeList: any[] = asList(varTypes.data);
  const selectedType = varTypeList.find((t) => t.id === variableTypeId);
  const calcMethod = selectedType?.calcMethod || 'FIXED';
  const isOvertimeType = selectedType?.category === 'OVERTIME' || calcMethod === 'HOURS_RATE';

  const empRows: any[] = asList(employees.data);
  const selectedEmp = empRows.find((e) => e.id === employeeId);
  const baseSalary = Number(
    empDetail.data?.currentBaseSalary ??
      empDetail.data?.basicSalary ??
      empDetail.data?.salary?.basicSalary ??
      empDetail.data?.compensation?.baseSalary ??
      selectedEmp?.currentBaseSalary ??
      selectedEmp?.basicSalary ??
      selectedEmp?.baseSalary ??
      0,
  );

  useEffect(() => {
    if (!open || editing || !employeeId || !variableTypeId || baseSalary <= 0) return;
    if (calcMethod === 'HOURS_RATE') {
      setRate((baseSalary / 240).toFixed(2));
    } else if (calcMethod === 'DAYS_RATE') {
      setRate((baseSalary / 30).toFixed(2));
    }
  }, [open, editing, employeeId, variableTypeId, baseSalary, calcMethod]);

  // Determine active exchange rate to SAR base
  const fxRate = useMemo(() => {
    if (!currencyCode || currencyCode === 'SAR') return 1;
    const rateRows: any[] = asList(rates.data);
    const direct = rateRows.find((r: any) => r.fromCurrency === currencyCode && r.toCurrency === 'SAR');
    if (direct && Number(direct.rate) > 0) return Number(direct.rate);
    const rev = rateRows.find((r: any) => r.fromCurrency === 'SAR' && r.toCurrency === currencyCode);
    if (rev && Number(rev.rate) > 0) return 1 / Number(rev.rate);
    return 1;
  }, [currencyCode, rates.data]);

  const effectiveRate = Number(rate || 0) || Number(selectedType?.defaultRate || 0);
  const effectiveMult = Number(multiplier || 0) || Number(selectedType?.defaultMultiplier || 1) || 1;
  const effectiveAmount = Number(amount || 0) || Number(selectedType?.defaultAmount || 0);

  let rawComputed = 0;
  if (calcMethod === 'HOURS_RATE') {
    rawComputed = Number(hours || 0) * effectiveRate * effectiveMult;
  } else if (calcMethod === 'DAYS_RATE') {
    rawComputed = Number(days || 0) * effectiveRate * effectiveMult;
  } else if (calcMethod === 'PCT_BASIC') {
    const pct = Number(amount || selectedType?.defaultAmount || 0);
    rawComputed = (baseSalary * pct) / 100;
  } else {
    rawComputed = effectiveAmount;
  }
  const computedBase = Math.round(rawComputed * fxRate * 100) / 100;

  const activeAllocs = asList(empAssignments.data).filter((a: any) => !a.endDate || a.status === 'ACTIVE');

  const handleSave = async (andApprove = false) => {
    if (busy) return;
    if (!employeeId || !variableTypeId) {
      toast.error(new Error('يرجى اختيار الموظف ونوع المتغير'));
      return;
    }
    if (scope === 'PROJECT' && !projectId) {
      toast.error(new Error('يرجى اختيار المشروع المرتبط عند اختيار التحميل المباشر لمشروع'));
      return;
    }
    setBusy(true);
    try {
      const payload = {
        fiscalPeriodId: periodId,
        employeeId,
        variableTypeId,
        projectId: scope === 'PROJECT' ? projectId : null,
        amount: amount ? Number(amount) : undefined,
        hours: hours ? Number(hours) : undefined,
        days: days ? Number(days) : undefined,
        rate: rate ? Number(rate) : undefined,
        multiplier: multiplier ? Number(multiplier) : undefined,
        currencyCode,
        notes: notes.trim() || undefined,
      };
      let saved: any;
      if (editing) {
        saved = await api.patch(`/monthly-variables/${editing.id}`, payload);
      } else {
        saved = await api.post('/monthly-variables', payload);
      }
      if (andApprove && saved?.id) {
        await api.post(`/monthly-variables/${saved.id}/approve`, {});
        toast.success('تم حفظ واعتماد المتغير الشهري وتضمينه في الربحية ومسيّر الرواتب');
      } else {
        toast.success(editing ? 'تم تحديث مسودة المتغير الشهري' : 'تم حفظ المتغير الشهري كمسودة');
      }
      onSuccess();
    } catch (e) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const currencyList = asList(currencies.data);
  const currencyOpts = (currencyList.length
    ? currencyList.map((c: any) => c.currencyCode || c.code)
    : ['SAR', 'USD', 'EGP', 'AED', 'EUR']).filter((v, i, a) => Boolean(v) && a.indexOf(v) === i);

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      dirty={Boolean(employeeId || variableTypeId || amount || hours || days || notes)}
      saving={busy}
      onSaveShortcut={() => handleSave(false)}
      title={editing ? 'تعديل متغير شهري (مسودة)' : 'إضافة متغير شهري / ساعات عمل إضافي'}
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>إلغاء</button>
          <button type="button" className="btn-secondary" onClick={() => handleSave(false)} disabled={busy}>
            حفظ كمسودة
          </button>
          <button type="button" className="btn-primary" onClick={() => handleSave(true)} disabled={busy}>
            {busy ? 'جارٍ الحفظ...' : 'حفظ واعتماد فوري'}
          </button>
        </>
      }
    >
      <div className="space-y-4 text-xs">
        <FormSection title="بيانات الموظف والنوع" columns={2}>
          <Field label="الموظف" required>
            <SearchableSelect
              clearable={false}
              loading={employees.isLoading}
              value={employeeId}
              onChange={(val) => setEmployeeId(val)}
              options={empRows.map((e: any) => ({ value: e.id, label: `${e.code} — ${e.fullNameAr}` }))}
              placeholder="— اختر الموظف —"
            />
          </Field>
          <Field label="نوع المتغير / الإضافي" required>
            <SearchableSelect
              clearable={false}
              loading={varTypes.isLoading}
              value={variableTypeId}
              onChange={(val) => {
                setVariableTypeId(val);
                const t = varTypeList.find((x) => x.id === val);
                if (t) {
                  if (t.defaultMultiplier != null) setMultiplier(String(t.defaultMultiplier));
                  if (t.category === 'ADDITIONAL_PAY') setScope('PROJECT');
                  if (t.calcMethod === 'HOURS_RATE' && baseSalary > 0 && !rate) {
                    setRate((baseSalary / 240).toFixed(2));
                  } else if (t.calcMethod === 'DAYS_RATE' && baseSalary > 0 && !rate) {
                    setRate((baseSalary / 30).toFixed(2));
                  }
                }
              }}
              options={varTypeList.map((t: any) => ({
                value: t.id,
                label: `${t.code} — ${t.nameAr} (${CALC_METHOD[t.calcMethod] ?? t.calcMethod})`,
              }))}
              placeholder="— اختر نوع المتغير —"
            />
          </Field>
        </FormSection>

        <FormSection title="طريقة الحساب والعملة" subtitle={`الطريقة المطبّقة للنوع المختار: ${CALC_METHOD[calcMethod] ?? calcMethod}`} columns={2}>
          {calcMethod === 'FIXED' && (
            <Field label={`المبلغ الثابت (${currencyCode})`} required>
              <input
                type="number"
                step="0.01"
                className="input w-full font-mono"
                value={amount}
                placeholder={selectedType?.defaultAmount ? String(selectedType.defaultAmount) : '0.00'}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
          )}

          {calcMethod === 'PCT_BASIC' && (
            <Field label="النسبة من الراتب الأساسي (%)" hint={baseSalary > 0 ? `الأساسي الحالي للموظف: ${money(baseSalary)}` : 'اختر الموظف لحساب النسبة تلقائياً'} required>
              <input
                type="number"
                step="0.5"
                className="input w-full font-mono"
                value={amount}
                placeholder={selectedType?.defaultAmount ? String(selectedType.defaultAmount) : '10'}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
          )}

          {isOvertimeType && (
            <>
              <Field label="نوع وتوقيت الإضافي (المضاعف القياسي — Sec 13)">
                <select
                  className="input w-full"
                  value={overtimePreset}
                  onChange={(e) => {
                    const key = e.target.value;
                    setOvertimePreset(key);
                    const p = OVERTIME_PRESETS.find((x) => x.key === key);
                    if (p && p.multiplier) setMultiplier(p.multiplier);
                  }}
                >
                  {OVERTIME_PRESETS.map((p) => (
                    <option key={p.key} value={p.key}>{p.label}</option>
                  ))}
                </select>
              </Field>
              <Field label="عدد الساعات" required>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  className="input w-full font-mono"
                  value={hours}
                  placeholder="مثال: 8"
                  onChange={(e) => setHours(e.target.value)}
                />
              </Field>
              <Field
                label="أجر الساعة / المعدل"
                hint="أو يُستخدم معدل النوع الافتراضي"
              >
                <div className="space-y-1">
                  <input
                    type="number"
                    step="0.01"
                    className="input w-full font-mono"
                    value={rate}
                    placeholder={selectedType?.defaultRate ? String(selectedType.defaultRate) : '0.00'}
                    onChange={(e) => setRate(e.target.value)}
                  />
                  {baseSalary > 0 && (
                    <button
                      type="button"
                      className="text-[11px] text-brand-600 hover:underline font-medium"
                      onClick={() => setRate((baseSalary / 240).toFixed(2))}
                    >
                      استخدام أجر الساعة القياسي ({(baseSalary / 240).toFixed(2)} = الأساسي ÷ 240)
                    </button>
                  )}
                </div>
              </Field>
              <Field label="المضاعف (Multiplier)" hint="عادي 1.25 / ليلي-ويكند 1.5 / رسمي 2.0 / مخصص">
                <input
                  type="number"
                  step="0.05"
                  min="0.1"
                  className="input w-full font-mono"
                  value={multiplier}
                  onChange={(e) => {
                    setMultiplier(e.target.value);
                    const match = OVERTIME_PRESETS.find((p) => p.multiplier === e.target.value);
                    setOvertimePreset(match ? match.key : 'CUSTOM');
                  }}
                />
              </Field>
            </>
          )}

          {calcMethod === 'DAYS_RATE' && (
            <>
              <Field label="عدد الأيام" required>
                <input type="number" step="0.5" min="0" className="input w-full font-mono" value={days} placeholder="مثال: 2" onChange={(e) => setDays(e.target.value)} />
              </Field>
              <Field label="الأجر اليومي / المعدل">
                <div className="space-y-1">
                  <input type="number" step="0.01" className="input w-full font-mono" value={rate} onChange={(e) => setRate(e.target.value)} />
                  {baseSalary > 0 && (
                    <button type="button" className="text-[11px] text-brand-600 hover:underline font-medium" onClick={() => setRate((baseSalary / 30).toFixed(2))}>
                      استخدام أجر اليوم القياسي ({(baseSalary / 30).toFixed(2)} = الأساسي ÷ 30)
                    </button>
                  )}
                </div>
              </Field>
              <Field label="المضاعف">
                <input type="number" step="0.1" className="input w-full font-mono" value={multiplier} onChange={(e) => setMultiplier(e.target.value)} />
              </Field>
            </>
          )}

          <Field label="العملة">
            <select className="input w-full font-mono" value={currencyCode} onChange={(e) => setCurrencyCode(e.target.value)}>
              {currencyOpts.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </Field>
        </FormSection>

        <FormSection title="توجيه التكلفة في تحليل الربحية (Section 14 & 19)" columns={2}>
          <Field label="نطاق التحميل">
            <select className="input w-full" value={scope} onChange={(e) => setScope(e.target.value as any)}>
              <option value="GENERAL">متغير عام على الموظف (يوزع بالتخصيص على المشاريع والـ Bench)</option>
              <option value="PROJECT">مرتبط بمشروع محدد (يحمل 100% على تكلفة المشروع مباشرة)</option>
            </select>
          </Field>
          {scope === 'PROJECT' && (
            <Field label="المشروع المرتبط" required>
              <SearchableSelect
                clearable={false}
                loading={projects.isLoading}
                value={projectId}
                onChange={setProjectId}
                options={(Array.isArray(projects.data) ? projects.data : (projects.data?.data ?? [])).map((p: any) => ({
                  value: p.id,
                  label: `${p.code} — ${p.nameAr}`,
                }))}
                placeholder="— اختر المشروع —"
              />
            </Field>
          )}
        </FormSection>

        {/* Live Calculation & Attribution Preview Box */}
        <div className="rounded-lg border border-brand-200 dark:border-brand-800/60 bg-brand-50/70 dark:bg-brand-950/30 p-3 space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-brand-900 dark:text-brand-200 flex items-center gap-1.5">
              <Clock className="size-4 text-brand-600" /> المعاينة الحية للمتغير وتوزيعه
            </span>
            <span className="text-sm font-bold font-mono text-brand-700 dark:text-brand-300">
              {money(computedBase)} {currencyCode !== 'SAR' ? `(${rawComputed.toFixed(2)} ${currencyCode} × ${fxRate})` : ''}
            </span>
          </div>
          {scope === 'PROJECT' ? (
            <div className="text-[11px] text-indigo-700 dark:text-indigo-300">
              يُحمّل هذا البند بالكامل (100%) كمصروف إضافي مباشر على تكلفة المشروع المختار فقط دون التأثير على تكلفة الـ Bench أو المشاريع الأخرى.
            </div>
          ) : (
            <div className="text-[11px] text-slate-600 dark:text-slate-300">
              {activeAllocs.length > 0
                ? `التوزيع التلقائي المتوقع على تخصيصات الموظف النشطة: ${activeAllocs.map((a: any) => `${a.projectName} (${Number(a.allocationPct)}%)`).join(' ، ')}`
                : 'الموظف ليس لديه تخصيص نشط حالياً — سيتم تحميل هذا المتغير على تكلفة الوقت غير المستغل (Bench) في الربحية.'}
            </div>
          )}
        </div>

        <Field label="ملاحظات إدارية">
          <textarea className="input w-full min-h-[64px]" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="تفاصيل العمل الإضافي أو مبرر الأجر..." />
        </Field>
      </div>
    </Modal>
  );
}

// ================================================================== loans
export function LoansPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SETTLED' | 'CANCELLED'>('ALL');
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<any>(null);
  const [postponeId, setPostponeId] = useState<string | null>(null);
  const [postponePeriodId, setPostponePeriodId] = useState('');
  const [postponeReason, setPostponeReason] = useState('');
  const [cancelLoanId, setCancelLoanId] = useState<string | null>(null);
  const [delLoanTarget, setDelLoanTarget] = useState<any | null>(null);
  const [delLoanBusy, setDelLoanBusy] = useState(false);

  useEffect(() => { const t = setTimeout(() => { setSearch(q); setPage(1); }, 300); return () => clearTimeout(t); }, [q]);

  const list = useQuery({ queryKey: ['/loans', page, search], queryFn: () => api.get<Page<any>>('/loans', { page, pageSize: 100, q: search }) });
  const detail = useQuery({ queryKey: ['loan', selected?.id], enabled: !!selected?.id, queryFn: () => api.get<any>(`/loans/${selected.id}`) });

  const loans = Array.isArray(list.data) ? list.data : (list.data?.data ?? []);

  // Summary KPIs
  const totalPrincipal = loans.reduce((acc: number, l: any) => acc + Number(l.principalBase || 0), 0);
  const activeLoans = loans.filter((l: any) => l.status === 'ACTIVE');
  const settledLoans = loans.filter((l: any) => l.status === 'SETTLED');
  const activeBorrowers = new Set(activeLoans.map((l: any) => l.employeeId)).size;

  const filteredLoans = loans.filter((l: any) => {
    if (statusFilter !== 'ALL' && l.status !== statusFilter) return false;
    return true;
  });

  const loanFields: FieldDef[] = [
    { name: 'employeeId', label: 'الموظف', type: 'ref', ref: REF.employee, required: true, section: 'الموظف وتفاصيل السلفة' },
    { name: 'reason', label: 'السبب / الغرض', type: 'textarea', required: true, autoFocus: true, section: 'الموظف وتفاصيل السلفة' },
    { name: 'principalAmount', label: 'مبلغ القرض / السلفة', type: 'decimal', required: true, min: 1, section: 'المبلغ وجدول الأقساط' },
    { name: 'currencyCode', label: 'العملة', type: 'ref', ref: REF.currency, required: true, section: 'المبلغ وجدول الأقساط' },
    { name: 'installments', label: 'عدد الأقساط', type: 'number', required: true, default: 1, min: 1, section: 'المبلغ وجدول الأقساط' },
    { name: 'startPeriodId', label: 'فترة بداية الخصم', type: 'ref', ref: { path: '/fiscal-periods', label: (p: any) => p.name }, required: true, section: 'المبلغ وجدول الأقساط' },
    { name: 'notes', label: 'ملاحظات', type: 'textarea', section: 'ملاحظات إضافية', sectionCollapsible: true },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="قروض وسلف الموظفين"
        subtitle="إدارة سلف العاملين وجداول الأقساط الشهرية والتتبع الآلي للاستقطاعات من مسيّر الرواتب."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title="سجل قروض وسلف الموظفين"
              filename={`employee-loans-${today()}`}
              columns={[
                { key: 'loanNo', header: 'رقم القرض', width: 14 },
                { key: 'employeeName', header: 'الموظف', width: 22 },
                { key: 'principalBase', header: 'مبلغ السلفة', width: 16, type: 'currency', isTotal: true },
                { key: 'installments', header: 'عدد الأقساط', width: 12, type: 'number' },
                { key: 'startPeriodName', header: 'تاريخ البدء', width: 16 },
                { key: 'statusLabel', header: 'الحالة', width: 12 },
                { key: 'reason', header: 'السبب', width: 26 },
              ]}
              data={filteredLoans.map((l: any) => ({
                ...l,
                startPeriodName: l.startPeriodName || '',
                statusLabel: LOAN_STATUS[l.status]?.label || l.status,
              }))}
            />
            <AddButton
              label="إضافة سلفة جديدة"
              onClick={() => setAdding(true)}
            />
          </div>
        }
      />

      {/* Top Executive KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="card p-4 bg-white border border-slate-200/90 shadow-xs rounded-xl">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>إجمالي السلف المصروفة</span>
            <span className="p-1.5 rounded-lg bg-blue-50 text-blue-600 font-mono font-bold">{loans.length} سلفة</span>
          </div>
          <div className="text-2xl font-black text-slate-900 font-mono mt-2">{money(totalPrincipal)}</div>
          <div className="text-[11px] text-slate-400 mt-1">إجمالي المبالغ المنصرفة تاريخياً</div>
        </div>

        <div className="card p-4 bg-white border border-slate-200/90 shadow-xs rounded-xl">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>السلف النشطة الجارية</span>
            <span className="p-1.5 rounded-lg bg-amber-50 text-amber-600 font-mono font-bold">{activeLoans.length} سلفة</span>
          </div>
          <div className="text-2xl font-black text-amber-700 font-mono mt-2">
            {money(activeLoans.reduce((s: number, l: any) => s + Number(l.principalBase || 0), 0))}
          </div>
          <div className="text-[11px] text-amber-600 font-semibold mt-1">تُخصم دورياً عبر مسيرات الرواتب</div>
        </div>

        <div className="card p-4 bg-white border border-slate-200/90 shadow-xs rounded-xl">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>السلف المسددة بالكامل</span>
            <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 font-mono font-bold">{settledLoans.length} سلفة</span>
          </div>
          <div className="text-2xl font-black text-emerald-600 font-mono mt-2">
            {money(settledLoans.reduce((s: number, l: any) => s + Number(l.principalBase || 0), 0))}
          </div>
          <div className="text-[11px] text-emerald-600 font-semibold mt-1">تم تحصيل أقساطها بالكامل</div>
        </div>

        <div className="card p-4 bg-white border border-slate-200/90 shadow-xs rounded-xl">
          <div className="flex items-center justify-between text-xs text-slate-500 font-semibold">
            <span>عدد المستفيدين الحاليين</span>
            <span className="p-1.5 rounded-lg bg-purple-50 text-purple-600 font-mono font-bold">نشط</span>
          </div>
          <div className="text-2xl font-black text-purple-700 font-mono mt-2">{activeBorrowers} موظف</div>
          <div className="text-[11px] text-slate-400 mt-1">كوادر لديها أقساط جارية</div>
        </div>
      </div>

      {/* Filter Tabs & Search */}
      <div className="card p-3 flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl">
        <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg text-xs font-semibold">
          <button
            className={`px-3 py-1.5 rounded-md transition-all ${
              statusFilter === 'ALL' ? 'bg-white text-slate-900 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => setStatusFilter('ALL')}
          >
            كافة السلف ({loans.length})
          </button>
          <button
            className={`px-3 py-1.5 rounded-md transition-all ${
              statusFilter === 'ACTIVE' ? 'bg-white text-blue-700 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => setStatusFilter('ACTIVE')}
          >
            سلف جارية ({activeLoans.length})
          </button>
          <button
            className={`px-3 py-1.5 rounded-md transition-all ${
              statusFilter === 'SETTLED' ? 'bg-white text-emerald-700 shadow-xs font-bold' : 'text-slate-600 hover:text-slate-900'
            }`}
            onClick={() => setStatusFilter('SETTLED')}
          >
            مسددة بالكامل ({settledLoans.length})
          </button>
        </div>

        <div className="relative w-72">
          <Search className="absolute start-2.5 top-2.5 size-4 text-slate-400" />
          <input
            className="input w-full ps-8 text-xs h-9"
            placeholder="بحث بالموظف أو رقم السلفة…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>

      {/* Main Grid: Loans List + Details Drawer */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className={`card overflow-hidden bg-white border border-slate-200 rounded-xl ${selected ? 'lg:col-span-7' : 'lg:col-span-12'}`}>
          {list.isLoading ? (
            <div className="p-8 text-center"><Loading /></div>
          ) : filteredLoans.length === 0 ? (
            <div className="p-8 text-center"><EmptyState text="لا توجد سلف مطابقة للبحث والتصفية." /></div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="table w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-slate-700 font-bold border-b border-slate-200">
                      <th>رقم السلفة</th>
                      <th>الموظف</th>
                      <th>السبب / الغرض</th>
                      <th className="num">مبلغ السلفة</th>
                      <th className="num">الأقساط</th>
                      <th>قيد الصرف الآلي</th>
                      <th>الحالة</th>
                      <th className="text-center">إجراء</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLoans.map((l: any) => (
                      <tr
                        key={l.id}
                        className={`cursor-pointer transition-colors ${selected?.id === l.id ? 'bg-blue-50/70 font-semibold' : 'hover:bg-slate-50/70'}`}
                        onClick={() => setSelected(l)}
                      >
                        <td className="font-mono text-xs font-bold text-slate-800">{l.loanNo}</td>
                        <td>
                          {l.employeeId ? (
                            <Link
                              to={`/hr/employees/${l.employeeId}`}
                              onClick={(e) => e.stopPropagation()}
                              className="font-bold text-brand-700 hover:underline"
                            >
                              {l.employeeName}
                            </Link>
                          ) : (
                            <div className="font-bold text-slate-900">{l.employeeName}</div>
                          )}
                          <div className="text-[10px] text-slate-400 font-mono">{l.employeeCode || ''}</div>
                        </td>
                        <td className="text-slate-600 max-w-xs">{l.reason}</td>
                        <td className="num font-bold font-mono text-slate-900">{money(l.principalBase)}</td>
                        <td className="num font-mono font-bold text-blue-700">{l.installments} قسط</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <JournalLinkBadge entryId={l.journalEntryId} entryNo={l.journalEntryNo} compact />
                        </td>
                        <td>
                          <Badge color={LOAN_STATUS[l.status]?.color}>{LOAN_STATUS[l.status]?.label ?? l.status}</Badge>
                        </td>
                        <td className="text-center" onClick={(e) => e.stopPropagation()}>
                          <ActionGroup className="justify-center">
                            <ActionButton
                              variant="view"
                              title="معاينة تفاصيل السلفة"
                              onClick={() => setSelected(l)}
                            />
                            <ActionButton
                              variant="print"
                              title="طباعة سند السلفة والأقساط (ملكي A4)"
                              onClick={async () => {
                                try {
                                  const d = await api.get<any>(`/loans/${l.id}`);
                                  await ExportEngine.exportDetailPdf({
                                    title: 'سند قرض / سلفة موظف معتمد',
                                    subtitle: 'تفاصيل أصل القرض وجدول الأقساط الشهرية والاستقطاعات',
                                    filename: `loan-${d.loanNo || l.loanNo}-${today()}`,
                                    docNo: d.loanNo || l.loanNo,
                                    docDate: today(),
                                    statusLabel: LOAN_STATUS[d.status]?.label ?? d.status,
                                    statusTone: d.status === 'SETTLED' ? 'green' : d.status === 'CANCELLED' ? 'red' : 'blue',
                                    watermark: d.status === 'CANCELLED' ? 'CANCELLED' : 'NONE',
                                    kpis: [
                                      { label: 'أصل السلفة', value: `${money(d.principalBase)} SAR`, tone: 'navy' },
                                      { label: 'قسط الشهر', value: `${money(d.installmentAmount)} SAR`, tone: 'indigo' },
                                      { label: 'عدد الأقساط', value: `${d.installments ?? 0} قسط`, tone: 'sky' },
                                      { label: 'الحالة', value: LOAN_STATUS[d.status]?.label ?? d.status, tone: d.status === 'SETTLED' ? 'emerald' : 'amber' },
                                    ],
                                    metaFields: [
                                      { label: 'اسم الموظف', value: d.employeeName || l.employeeName },
                                      { label: 'الرقم الوظيفي', value: d.employeeCode || l.employeeCode || '—' },
                                      { label: 'رقم القيد الآلي', value: d.journalEntryNo || l.journalEntryNo || '—' },
                                      { label: 'الغرض والسبب', value: d.reason || l.reason || '—' },
                                    ],
                                    sections: [
                                      {
                                        title: 'جدول الأقساط الشهرية والاستقطاع',
                                        columns: [
                                          { key: 'installmentNo', header: '#', width: 8, type: 'number' },
                                          { key: 'periodName', header: 'الفترة المالية', width: 22 },
                                          { key: 'dueAmount', header: 'مبلغ القسط', width: 18, type: 'currency', isTotal: true },
                                          { key: 'statusLabel', header: 'حالة القسط', width: 16 },
                                          { key: 'notes', header: 'ملاحظات التأجيل', width: 26 },
                                        ],
                                        data: (d.installments_list ?? []).map((inst: any) => ({
                                          ...inst,
                                          statusLabel: INST_STATUS[inst.status]?.label ?? inst.status,
                                          notes: inst.postponedReason ? `مؤجل من ${inst.postponedFrom || '—'}: ${inst.postponedReason}` : '—',
                                        })),
                                      },
                                    ],
                                    totalAmountForTafqeet: Number(d.principalBase || 0),
                                    signatureLabels: ['توقيع الموظف المستلم', 'إدارة الموارد البشرية', 'الاعتماد المالي'],
                                  });
                                } catch (err) {
                                  toast.error(err);
                                }
                              }}
                            />
                            {l.status === 'DRAFT' && (
                              <ActionButton
                                variant="delete"
                                title="حذف السلفة"
                                onClick={() => setDelLoanTarget(l)}
                              />
                            )}
                          </ActionGroup>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="p-2 border-t border-slate-200">
                <Pager {...list.data!.meta} onPage={setPage} />
              </div>
            </>
          )}
        </div>

        {selected && (
          <div className="card overflow-hidden lg:col-span-5 shadow-md">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-3 bg-slate-50/80 dark:bg-slate-900/60">
              <div>
                <h3 className="font-bold text-slate-900 dark:text-white text-sm">{selected.loanNo}</h3>
                <div className="text-xs text-slate-500 dark:text-slate-400">{detail.data?.employeeName || selected.employeeName}</div>
              </div>
              <div className="flex items-center gap-1.5">
                {detail.data && (
                  <>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-l from-rose-600 to-red-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs hover:brightness-110 transition-all"
                      onClick={() => {
                        const d = detail.data;
                        void ExportEngine.exportDetailPdf({
                          title: 'سند قرض / سلفة موظف معتمد',
                          subtitle: 'تفاصيل أصل القرض وجدول الأقساط الشهرية والاستقطاعات',
                          filename: `loan-${d.loanNo || selected.loanNo}-${today()}`,
                          docNo: d.loanNo || selected.loanNo,
                          docDate: today(),
                          statusLabel: LOAN_STATUS[d.status]?.label ?? d.status,
                          statusTone: d.status === 'SETTLED' ? 'green' : d.status === 'CANCELLED' ? 'red' : 'blue',
                          watermark: d.status === 'CANCELLED' ? 'CANCELLED' : 'NONE',
                          kpis: [
                            { label: 'أصل السلفة', value: `${money(d.principalBase)} SAR`, tone: 'navy' },
                            { label: 'قسط الشهر', value: `${money(d.installmentAmount)} SAR`, tone: 'indigo' },
                            { label: 'عدد الأقساط', value: `${d.installments ?? 0} قسط`, tone: 'sky' },
                          ],
                          metaFields: [
                            { label: 'اسم الموظف', value: d.employeeName || selected.employeeName },
                            { label: 'رقم السند', value: d.loanNo || selected.loanNo },
                            { label: 'الغرض والسبب', value: d.reason || '—' },
                          ],
                          sections: [
                            {
                              title: 'جدول الأقساط الشهرية والاستقطاع',
                              columns: [
                                { key: 'installmentNo', header: '#', width: 8, type: 'number' },
                                { key: 'periodName', header: 'الفترة المالية', width: 22 },
                                { key: 'dueAmount', header: 'مبلغ القسط', width: 18, type: 'currency', isTotal: true },
                                { key: 'statusLabel', header: 'الحالة', width: 16 },
                              ],
                              data: (d.installments_list ?? []).map((inst: any) => ({
                                ...inst,
                                statusLabel: INST_STATUS[inst.status]?.label ?? inst.status,
                              })),
                            },
                          ],
                          totalAmountForTafqeet: Number(d.principalBase || 0),
                          signatureLabels: ['توقيع الموظف المستلم', 'إدارة الموارد البشرية', 'الاعتماد المالي'],
                        });
                      }}
                      title="طباعة وتصدير PDF ملكي لسند السلفة"
                    >
                      <FileText className="size-3.5" /> PDF ملكي
                    </button>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-l from-emerald-600 to-teal-600 px-2.5 py-1 text-[11px] font-bold text-white shadow-xs hover:brightness-110 transition-all"
                      onClick={() => {
                        const d = detail.data;
                        void ExportEngine.exportDetailExcel({
                          title: `جدول أقساط السلفة ${d.loanNo || selected.loanNo}`,
                          filename: `loan-${d.loanNo || selected.loanNo}-${today()}`,
                          docNo: d.loanNo || selected.loanNo,
                          kpis: [
                            { label: 'الموظف', value: d.employeeName || selected.employeeName },
                            { label: 'أصل السلفة', value: `${money(d.principalBase)} SAR` },
                            { label: 'قسط الشهر', value: `${money(d.installmentAmount)} SAR` },
                          ],
                          sections: [
                            {
                              title: 'جدول الأقساط',
                              columns: [
                                { key: 'installmentNo', header: '#', width: 8, type: 'number' },
                                { key: 'periodName', header: 'الفترة المالية', width: 22 },
                                { key: 'dueAmount', header: 'مبلغ القسط', width: 18, type: 'currency', isTotal: true },
                                { key: 'statusLabel', header: 'الحالة', width: 16 },
                              ],
                              data: (d.installments_list ?? []).map((inst: any) => ({
                                ...inst,
                                statusLabel: INST_STATUS[inst.status]?.label ?? inst.status,
                              })),
                            },
                          ],
                        });
                        toast.success('تم تصدير جدول السلفة بصيغة Excel الملكي');
                      }}
                      title="تصدير Excel ملكي لجدول الأقساط"
                    >
                      <FileSpreadsheet className="size-3.5" /> Excel
                    </button>
                  </>
                )}
                {detail.data?.status === 'ACTIVE' && (
                  <button
                    className="btn-ghost text-rose-600 text-xs px-2 py-1 font-bold hover:bg-rose-50"
                    onClick={() => setCancelLoanId(selected.id)}
                  >
                    إلغاء القرض
                  </button>
                )}
                <button className="btn-secondary text-xs px-2.5 py-1" onClick={() => setSelected(null)}>✕ إغلاق</button>
              </div>
            </div>

            {detail.isLoading ? (
              <div className="p-8 text-center"><Loading /></div>
            ) : (
              <div className="p-4 space-y-4 text-xs">
                {/* Loan Overview Strip */}
                <div className="grid grid-cols-2 gap-2 bg-slate-50 p-3 rounded-lg border border-slate-200">
                  <div>
                    <span className="text-slate-500">إجمالي المبلغ:</span>
                    <strong className="font-mono text-slate-900 ms-1 text-sm">{money(detail.data?.principalBase)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">قسط الشهر:</span>
                    <strong className="font-mono text-blue-700 ms-1 text-sm">{money(detail.data?.installmentAmount)}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">عدد الأقساط:</span>
                    <strong className="font-mono ms-1">{detail.data?.installments} قسط</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">الحالة:</span>{' '}
                    <Badge color={LOAN_STATUS[detail.data?.status]?.color}>
                      {LOAN_STATUS[detail.data?.status]?.label ?? detail.data?.status}
                    </Badge>
                  </div>
                  <div className="col-span-2 pt-1 border-t border-slate-200/80">
                    <span className="text-slate-500">السبب والغرض:</span>
                    <div className="text-slate-800 font-medium mt-0.5">{detail.data?.reason}</div>
                  </div>
                </div>

                {/* Installments Schedule */}
                <div>
                  <h4 className="font-extrabold text-slate-950 dark:text-white mb-2">جدول الأقساط الشهرية والاستقطاع:</h4>
                  <div className="max-h-72 overflow-y-auto border border-slate-200 rounded-lg">
                    <table className="table w-full text-xs">
                      <thead className="bg-slate-100 font-bold sticky top-0">
                        <tr>
                          <th>#</th>
                          <th>الفترة المالية</th>
                          <th className="num">مبلغ القسط</th>
                          <th>الحالة</th>
                          <th className="text-center">إجراء</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detail.data?.installments_list?.map((inst: any) => (
                          <tr key={inst.id} className="hover:bg-slate-50">
                            <td className="num font-bold text-slate-500">{inst.installmentNo}</td>
                            <td className="font-medium text-slate-800">
                              <div>{inst.periodName}</div>
                              {inst.postponedFrom && <div className="text-[10px] text-amber-600">مؤجل من: {inst.postponedFrom}</div>}
                              {inst.postponedReason && <div className="text-[10px] text-slate-500">سبب التأجيل: {inst.postponedReason}</div>}
                            </td>
                            <td className="num font-mono font-bold">{money(inst.dueAmount)}</td>
                            <td>
                              <Badge color={INST_STATUS[inst.status]?.color}>{INST_STATUS[inst.status]?.label ?? inst.status}</Badge>
                            </td>
                            <td className="text-center">
                              {inst.status === 'PENDING' && (
                                <button
                                  className="btn-secondary text-[11px] px-2 py-0.5 font-bold"
                                  onClick={() => { setPostponeId(inst.id); setPostponeReason(''); }}
                                >
                                  تأجيل
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <FormModal
        open={adding}
        wide
        title="إضافة قرض / سلفة جديدة لموظف"
        fields={loanFields}
        onClose={() => setAdding(false)}
        note="يُنشأ جدول الأقساط تلقائياً ويُرحّل قيد صرف السلفة فوراً (من حـ/ سلف الموظفين 10401 إلى حـ/ البنك 10201) وتُخصم الأقساط دورياً في مسيّر الرواتب."
        onSubmit={async (b) => {
          const saved: any = await api.post('/loans', b);
          qc.invalidateQueries({ queryKey: ['/loans'] });
          qc.invalidateQueries({ queryKey: ['journals'] });
          qc.invalidateQueries({ queryKey: ['accounts'] });
          toast.success(`تم إنشاء السلفة وتوليد قيد الصرف الآلي (${saved?.journalEntryNo || 'JE-AUTO'}) بنجاح`);
        }}
      />

      <Modal
        open={!!postponeId}
        onClose={() => setPostponeId(null)}
        title="تأجيل موعد استقطاع القسط"
        maxWidth="max-w-md"
        footer={
          <div className="flex justify-end gap-2 w-full">
            <button className="btn-secondary text-xs" onClick={() => setPostponeId(null)}>إلغاء</button>
            <button
              className="btn-primary text-xs"
              onClick={async () => {
                try {
                  if (!postponeReason.trim()) {
                    toast.error('يرجى إدخال سبب تأجيل القسط');
                    return;
                  }
                  await api.post(`/loans/installments/${postponeId}/postpone`, { toPeriodId: postponePeriodId, reason: postponeReason.trim() });
                  qc.invalidateQueries({ queryKey: ['loan', selected?.id] });
                  toast.success('تم تأجيل القسط وتوثيق السبب بنجاح');
                  setPostponeId(null);
                  setPostponeReason('');
                } catch (e) {
                  toast.error(e);
                }
              }}
            >
              تأكيد التأجيل
            </button>
          </div>
        }
      >
        <div className="space-y-4 text-xs">
          <Field label="ترحيل القسط إلى الفترة المالية *" required>
            <PeriodSelect value={postponePeriodId} onChange={setPostponePeriodId} />
          </Field>
          <Field label="سبب التأجيل *" required>
            <input
              type="text"
              className="input"
              placeholder="مثال: طلب الموظف لظروف طارئة / قرار إداري"
              value={postponeReason}
              onChange={(e) => setPostponeReason(e.target.value)}
            />
          </Field>
        </div>
      </Modal>

      <ReasonDialog
        open={!!cancelLoanId}
        danger
        title="إلغاء قرض / سلفة موظف"
        confirmText="تأكيد الإلغاء وعكس المتبقي"
        extra={<p className="mb-3 text-xs text-slate-500">سيتم إلغاء الأقساط المستقبلية وتوليد قيد تسوية عكسي للأقساط المعلقة.</p>}
        onClose={() => setCancelLoanId(null)}
        onConfirm={async (reason) => {
          if (!cancelLoanId) return;
          try {
            await api.post(`/loans/${cancelLoanId}/cancel`, { reason });
            qc.invalidateQueries({ queryKey: ['/loans'] });
            qc.invalidateQueries({ queryKey: ['loan', cancelLoanId] });
            setCancelLoanId(null);
            toast.success('تم إلغاء القرض بنجاح');
          } catch (e) {
            toast.error(e);
          }
        }}
      />
      <ConfirmDialog
        open={!!delLoanTarget}
        title="حذف مسودة سلفة"
        message={delLoanTarget ? `هل أنت متأكد من حذف سلفة ${delLoanTarget.loanNo}؟` : ''}
        busy={delLoanBusy}
        onClose={() => setDelLoanTarget(null)}
        onConfirm={async () => {
          if (!delLoanTarget) return;
          setDelLoanBusy(true);
          try {
            await api.del(`/loans/${delLoanTarget.id}`);
            qc.invalidateQueries({ queryKey: ['/loans'] });
            setDelLoanTarget(null);
            toast.success('تم حذف السلفة');
          } catch (err) {
            toast.error(err);
          } finally {
            setDelLoanBusy(false);
          }
        }}
      />
    </div>
  );
}

// ================================================================== payroll runs
function buildPayrollRunDoc(d: any): RoyalDetailDocumentOptions {
  const lines = Array.isArray(d?.lines) ? d.lines : [];
  return {
    title: `كشف مسيّر الرواتب الشهري المعتمد #${d.runNo}`,
    subtitle: 'كشف استحقاقات الرواتب الأساسية والبدلات والمتغيرات والاستقطاعات وصافي المستحق للكوادر',
    filename: `payroll-run-${d.runNo}-${today()}`,
    docNo: d.runNo,
    docDate: today(),
    periodLabel: d.periodName,
    statusLabel: RUN_STATUS[d.status]?.label ?? d.status,
    statusTone: d.status === 'POSTED' ? 'green' : d.status === 'CANCELLED' ? 'red' : 'amber',
    watermark: d.status === 'CANCELLED' ? 'CANCELLED' : d.status === 'DRAFT' ? 'DRAFT' : 'NONE',
    kpis: [
      { label: 'الموظفون المشمولون', value: `${d.employeeCount ?? lines.length} موظف`, tone: 'indigo' },
      { label: 'إجمالي الرواتب الأساسية', value: `${money(d.totalSalaryBase)} SAR`, tone: 'navy' },
      { label: 'البدلات والمتغيرات', value: `${money(d.totalVariablesBase)} SAR`, tone: 'emerald' },
      { label: 'استقطاع السلف والقروض', value: `${money(d.totalLoanDeductionsBase)} SAR`, tone: 'amber' },
      { label: 'صافي الاستحقاق للصرف', value: `${money(d.netPayableBase)} SAR`, tone: 'sky' },
    ],
    metaFields: [
      { label: 'رقم المسيّر', value: d.runNo },
      { label: 'الفترة المالية', value: d.periodName },
      { label: 'حالة المسيّر', value: RUN_STATUS[d.status]?.label ?? d.status },
      { label: 'رقم قيد الاستحقاق', value: d.journalEntryNo || '—' },
      { label: 'رقم قيد الصرف البنكي', value: d.paymentJournalEntryNo || '—' },
      { label: 'حالة التحويل البنكي', value: d.paymentStatus === 'PAID' ? 'تم الصرف والتحويل' : 'قيد الانتظار' },
    ],
    sections: [
      {
        title: 'تفاصيل كشف استحقاقات الموظفين',
        columns: [
          { key: 'employeeName', header: 'اسم الموظف', width: 24 },
          { key: 'salaryBase', header: 'الراتب الأساسي', width: 15, type: 'currency', isTotal: true },
          { key: 'bonusesBase', header: 'مكافآت', width: 13, type: 'currency', isTotal: true },
          { key: 'overtimeBase', header: 'إضافي', width: 13, type: 'currency', isTotal: true },
          { key: 'allowancesBase', header: 'بدلات', width: 13, type: 'currency', isTotal: true },
          { key: 'deductionsBase', header: 'خصومات', width: 13, type: 'currency', isTotal: true },
          { key: 'loanDeductionsBase', header: 'أقساط السلف', width: 14, type: 'currency', isTotal: true },
          { key: 'grossBase', header: 'الإجمالي', width: 15, type: 'currency', isTotal: true },
          { key: 'netPayableBase', header: 'صافي المستحق', width: 16, type: 'currency', isTotal: true },
        ],
        data: lines,
      },
    ],
    totalAmountForTafqeet: Number(d.netPayableBase || 0),
    signatureLabels: ['إعداد الموارد البشرية', 'مراجعة المحاسب المالي', 'اعتماد المدير العام'],
  };
}

export function PayrollRunsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [periodId, setPeriodId] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const [confirmRunMode, setConfirmRunMode] = useState<'DRAFT' | 'POSTED' | null>(null);
  const [runBusy, setRunBusy] = useState(false);

  const preview = useQuery({ queryKey: ['payroll-preview', periodId], queryFn: () => api.get<any>('/payroll-runs/preview', periodId ? { periodId } : {}) });
  const runs = useQuery({ queryKey: ['/payroll-runs'], queryFn: () => api.get<Page<any>>('/payroll-runs', { pageSize: 50 }) });
  const detail = useQuery({ queryKey: ['payroll-run', viewId], enabled: !!viewId, queryFn: () => api.get<any>(`/payroll-runs/${viewId}`) });

  const executeRun = async (saveAsDraft: boolean) => {
    setRunBusy(true);
    try {
      const r: any = await api.post('/payroll-runs', { periodId, saveAsDraft });
      toast.success(saveAsDraft ? 'تم حفظ مسودة مسيّر الرواتب للمراجعة والاعتماد' : 'تم ترحيل مسيّر الرواتب وتوليد القيد المحاسبي');
      setConfirmRunMode(null);
      qc.invalidateQueries();
      setViewId(r.id);
    } catch (e) {
      toast.error(e);
    } finally {
      setRunBusy(false);
    }
  };

  const buildEmployeePayslipDoc = (runObj: any, l: any): RoyalDetailDocumentOptions => ({
    title: `قسيمة راتب شهرية (Payslip) — ${l.employeeName}`,
    subtitle: `كشف استحقاقات واستقطاعات الموظف عن فترة ${runObj.periodName} (مسيّر #${runObj.runNo})`,
    filename: `payslip-${l.employeeCode || l.employeeId}-${runObj.runNo}`,
    docNo: `${runObj.runNo}-${l.employeeCode || 'EMP'}`,
    docDate: today(),
    periodLabel: runObj.periodName,
    statusLabel: RUN_STATUS[runObj.status]?.label ?? runObj.status,
    statusTone: runObj.status === 'POSTED' ? 'green' : runObj.status === 'CANCELLED' ? 'red' : 'amber',
    kpis: [
      { label: 'إجمالي الاستحقاق (Gross)', value: `${money(l.grossBase)} SAR`, tone: 'indigo' },
      { label: 'إجمالي الاستقطاعات', value: `${money(Number(l.deductionsBase || 0) + Number(l.loanDeductionsBase || 0))} SAR`, tone: 'amber' },
      { label: 'صافي الراتب المستحق', value: `${money(l.netPayableBase)} SAR`, tone: 'emerald' },
    ],
    metaFields: [
      { label: 'اسم الموظف', value: l.employeeName },
      { label: 'الرقم الوظيفي', value: l.employeeCode || '—' },
      { label: 'الإدارة / القسم', value: l.departmentName || '—' },
      { label: 'عملة الصرف البنكي', value: `${l.payoutCurrency || 'SAR'} (${money(l.payoutAmount || l.netPayableBase)})` },
      { label: 'الحساب البنكي / IBAN', value: l.iban || '—' },
      { label: 'مرجع القيد المحاسبي', value: runObj.journalEntryNo || 'مسودة غير مرحّلة' },
    ],
    sections: [
      {
        title: 'تفصيل بنود الراتب والاستحقاقات والاستقطاعات',
        columns: [
          { key: 'item', header: 'البند', width: 40 },
          { key: 'kind', header: 'النوع', width: 20 },
          { key: 'amount', header: 'المبلغ (SAR)', width: 25, type: 'currency' },
        ],
        data: [
          { item: 'الراتب الأساسي', kind: 'استحقاق', amount: Number(l.salaryBase || 0) },
          { item: 'المكافآت والحوافز', kind: 'استحقاق', amount: Number(l.bonusesBase || 0) },
          { item: 'ساعات العمل الإضافي', kind: 'استحقاق', amount: Number(l.overtimeBase || 0) },
          { item: 'البدلات', kind: 'استحقاق', amount: Number(l.allowancesBase || 0) },
          { item: 'خصومات الغياب والجزاءات', kind: 'استقطاع', amount: Number(l.deductionsBase || 0) },
          { item: 'أقساط القروض والسلف الشهرية', kind: 'استقطاع', amount: Number(l.loanDeductionsBase || 0) },
          { item: 'صافي الراتب المحوّل للبنك', kind: 'الصافي', amount: Number(l.netPayableBase || 0) },
        ],
      },
    ],
    totalAmountForTafqeet: Number(l.netPayableBase || 0),
    signatureLabels: ['إدارة الموارد البشرية', 'المدير المالي', 'توقيع الموظف'],
  });

  const runList = useMemo(
    () => (Array.isArray(runs.data) ? runs.data : (runs.data?.data ?? [])),
    [runs.data],
  );

  const payrollChart = useMemo(() => {
    const items = runList.slice(0, 8).reverse();
    return {
      categories: items.map((r: any) => r.periodName || r.runNo || 'فترة'),
      salaries: items.map((r: any) => Number(r.totalSalaryBase || 0)),
      variables: items.map((r: any) => Number(r.totalVariablesBase || 0)),
      net: items.map((r: any) => Number(r.netPayableBase || 0)),
    };
  }, [runList]);

  const currentMixDonut = useMemo(() => {
    const src = preview.data || runList[0];
    if (!src) return [];
    return [
      { name: 'الرواتب الأساسية', value: Number(src.totalSalaryBase || 0), color: '#4f46e5' },
      { name: 'البدلات والمتغيرات', value: Number(src.totalVariablesBase || 0), color: '#10b981' },
      { name: 'استقطاع السلف والقروض', value: Number(src.totalLoanDeductionsBase || 0), color: '#f59e0b' },
    ];
  }, [preview.data, runList]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="مسيّر الرواتب"
        subtitle="تجميع الرواتب الأساسية والمتغيرات المعتمدة وأقساط القروض في قيد واحد شهري. قيد الرواتب لا يمكن حذفه — يُلغى بعكس قيد."
        icon={Wallet}
        badge={
          <Badge color="purple" dot>
            {runList.length} مسيّر مسجل
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title="سجل مسيرات الرواتب الشهرية"
              filename={`payroll-runs-${today()}`}
              columns={[
                { key: 'runNo', header: 'رقم المسيّر', width: 14 },
                { key: 'periodName', header: 'الفترة', width: 16 },
                { key: 'employeeCount', header: 'عدد الموظفين', width: 14, type: 'number', isTotal: true },
                { key: 'totalSalaryBase', header: 'إجمالي الرواتب', width: 18, type: 'currency', isTotal: true },
                { key: 'totalVariablesBase', header: 'إجمالي المتغيرات', width: 18, type: 'currency', isTotal: true },
                { key: 'netPayableBase', header: 'صافي الاستحقاق', width: 18, type: 'currency', isTotal: true },
                { key: 'journalEntryNo', header: 'رقم القيد', width: 14 },
                { key: 'statusLabel', header: 'الحالة', width: 12 },
              ]}
              data={runList.map((r: any) => ({
                ...r,
                journalEntryNo: r.journalEntryNo || '—',
                statusLabel: RUN_STATUS[r.status]?.label || r.status,
              }))}
            />
          </div>
        }
      />
      <div className="card p-4 space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="الفترة المالية"><PeriodSelect value={periodId} onChange={setPeriodId} /></Field>
          <button
            type="button"
            className="btn-secondary"
            disabled={!preview.data || !!preview.data.existingRunId || preview.data.employeeCount === 0 || runBusy}
            onClick={() => setConfirmRunMode('DRAFT')}
          >
            <Clock className="size-4" /> حفظ كمسودة للمراجعة
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!preview.data || !!preview.data.existingRunId || preview.data.employeeCount === 0 || runBusy}
            onClick={() => setConfirmRunMode('POSTED')}
          >
            <Play className="size-4" /> تشغيل وترحيل مسيّر الرواتب
          </button>
        </div>
        {preview.isLoading && <Loading />}
        {preview.data && (
          <div className="space-y-3">
            {preview.data.existingRunId && <p className="text-amber-600 dark:text-amber-400 text-sm font-bold">تم تشغيل مسيّر هذه الفترة مسبقًا. ألغِه لإعادة التشغيل.</p>}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <Stat label="الموظفون المشمولون" value={String(preview.data.employeeCount ?? 0)} tone="indigo" icon={Users} hint="كوادر مستحقة للراتب" />
              <Stat label="إجمالي الرواتب الأساسية" value={money(preview.data.totalSalaryBase)} tone="blue" icon={Wallet} hint="الرواتب الأساسية" />
              <Stat label="البدلات والمتغيرات" value={money(preview.data.totalVariablesBase)} tone="green" icon={Award} hint="معتمدة للفترة" />
              <Stat label="استقطاع القروض والسلف" value={money(preview.data.totalLoanDeductionsBase)} tone="amber" icon={Calculator} hint="ليست تكلفة ربحية" />
              <Stat label="صافي الاستحقاق للصرف" value={money(preview.data.netPayableBase)} tone="purple" icon={Landmark} hint="الصافي المحوّل للبنوك" />
            </div>
          </div>
        )}
      </div>

      {/* Payroll Visual Analytics Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ExecutiveChartCard
          title="تطور مسيرات الرواتب الشهرية وصافي الاستحقاق"
          subtitle="مقارنة الرواتب الأساسية والمتغيرات وصافي المبلغ المصروف للكوادر"
          icon={BarChart3}
          accent="purple"
          className="lg:col-span-2"
        >
          <ExecutiveBarChart
            categories={payrollChart.categories}
            series={[
              { name: 'الرواتب الأساسية', data: payrollChart.salaries, color: '#4f46e5', colorEnd: '#6366f1' },
              { name: 'المتغيرات والبدلات', data: payrollChart.variables, color: '#10b981', colorEnd: '#059669' },
              { name: 'صافي الاستحقاق', data: payrollChart.net, color: '#8b5cf6', colorEnd: '#7c3aed' },
            ]}
            height={220}
            unit="SAR"
            emptyText="قم بتشغيل مسير رواتب لعرض التطور الشهري"
          />
        </ExecutiveChartCard>

        <ExecutiveChartCard
          title="هيكل مكونات مسيّر الرواتب"
          subtitle="نسبة الأساسي مقابل المتغيرات واستقطاعات السلف"
          icon={PieChart}
          accent="indigo"
        >
          <ExecutiveDonutChart
            data={currentMixDonut}
            centerValue={money((preview.data || runList[0])?.netPayableBase ?? 0)}
            centerLabel="صافي الاستحقاق"
            height={220}
            unit="SAR"
            emptyText="لا توجد بيانات"
          />
        </ExecutiveChartCard>
      </div>
      <div className="card overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800">التشغيلات السابقة</div>
        {runs.isLoading ? <Loading /> : (Array.isArray(runs.data) ? runs.data : (runs.data?.data ?? [])).length === 0 ? <EmptyState text="لم يتم تشغيل مسيّر بعد." /> : (
          <table className="table">
            <thead><tr><th>#</th><th>الفترة</th><th>الموظفون</th><th>الرواتب</th><th>المتغيرات</th><th>صافي الاستحقاق</th><th>القيود الآلية (استحقاق / صرف)</th><th>الحالة</th><th /></tr></thead>
            <tbody>
              {(Array.isArray(runs.data) ? runs.data : (runs.data?.data ?? [])).map((r: any) => (
                <tr key={r.id}>
                  <td className="num font-bold">{r.runNo}</td>
                  <td>{r.periodName}</td>
                  <td className="num">{r.employeeCount}</td>
                  <td className="num">{money(r.totalSalaryBase)}</td>
                  <td className="num">{money(r.totalVariablesBase)}</td>
                  <td className="num font-bold text-indigo-700 dark:text-indigo-300">{money(r.netPayableBase)}</td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <JournalLinkBadge entryId={r.journalEntryId} entryNo={r.journalEntryNo} labelPrefix="استحقاق" compact />
                      {r.paymentJournalEntryNo && (
                        <JournalLinkBadge entryId={r.paymentJournalEntryId} entryNo={r.paymentJournalEntryNo} labelPrefix="صرف بنكي" compact />
                      )}
                    </div>
                  </td>
                  <td>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge color={RUN_STATUS[r.status]?.color}>{RUN_STATUS[r.status]?.label ?? r.status}</Badge>
                      {r.paymentStatus === 'PAID' && <Badge color="green" dot>تم الصرف</Badge>}
                    </div>
                  </td>
                  <td>
                    <div className="flex gap-1.5 justify-end items-center">
                      {r.status === 'DRAFT' && (
                        <button
                          type="button"
                          className="btn-secondary h-7 px-2.5 text-[11px] gap-1 border-blue-500/40 text-blue-700 hover:bg-blue-50 dark:text-blue-300"
                          onClick={async () => {
                            try {
                              await api.post(`/payroll-runs/${r.id}/approve`, {});
                              qc.invalidateQueries({ queryKey: ['/payroll-runs'] });
                              toast.success(`تم اعتماد مسودة المسيّر (${r.runNo}) — جاهز للترحيل`);
                            } catch (e) { toast.error(e); }
                          }}
                        >
                          <CheckCircle2 className="size-3.5 text-blue-600" />
                          <span>اعتماد</span>
                        </button>
                      )}
                      {(r.status === 'DRAFT' || r.status === 'APPROVED') && (
                        <button
                          type="button"
                          className="btn-primary h-7 px-2.5 text-[11px] gap-1"
                          onClick={async () => {
                            try {
                              const postedRun: any = await api.post(`/payroll-runs/${r.id}/post`, {});
                              qc.invalidateQueries();
                              toast.success(`تم ترحيل مسيّر الرواتب (${postedRun?.runNo || r.runNo}) وتوليد القيد المحاسبي`);
                            } catch (e) { toast.error(e); }
                          }}
                        >
                          <Play className="size-3.5" />
                          <span>ترحيل</span>
                        </button>
                      )}
                      {r.status === 'POSTED' && r.paymentStatus !== 'PAID' && (
                        <button
                          type="button"
                          className="btn-secondary h-7 px-2.5 text-[11px] gap-1 border-emerald-500/40 text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300 dark:hover:bg-emerald-950/40"
                          onClick={async () => {
                            try {
                              const paid: any = await api.post(`/payroll-runs/${r.id}/pay`, { paymentDate: today() });
                              qc.invalidateQueries({ queryKey: ['/payroll-runs'] });
                              qc.invalidateQueries({ queryKey: ['journals'] });
                              qc.invalidateQueries({ queryKey: ['accounts'] });
                              toast.success(`تم صرف الرواتب من البنك وتوليد قيد الصرف الآلي (${paid?.paymentJournalEntryNo})!`);
                            } catch (e) {
                              toast.error(e);
                            }
                          }}
                          title="صرف صافي الرواتب من الحساب البنكي وتوليد قيد اليومية تلقائياً"
                        >
                          <Wallet className="size-3.5 text-emerald-600" />
                          <span>صرف من البنك</span>
                        </button>
                      )}
                      <ActionButton
                        variant="view"
                        title="معاينة تفاصيل المسيّر"
                        onClick={() => setViewId(r.id)}
                      />
                      <ActionButton
                        variant="preview"
                        title="معاينة قبل الطباعة (ملكي A4)"
                        onClick={async () => {
                          try {
                            const d = await api.get<any>(`/payroll-runs/${r.id}`);
                            ExportEngine.openDetailPreview(buildPayrollRunDoc(d));
                          } catch (err) {
                            toast.error(err);
                          }
                        }}
                      />
                      <ActionButton
                        variant="print"
                        title="طباعة كشف مسيّر الرواتب A4"
                        onClick={async () => {
                          try {
                            const d = await api.get<any>(`/payroll-runs/${r.id}`);
                            await ExportEngine.printDetail(buildPayrollRunDoc(d));
                          } catch (err) {
                            toast.error(err);
                          }
                        }}
                      />
                      <ActionButton
                        variant="pdf"
                        title="تصدير PDF مباشر لكشف مسيّر الرواتب"
                        onClick={async () => {
                          try {
                            const d = await api.get<any>(`/payroll-runs/${r.id}`);
                            await ExportEngine.exportDetailPdf(buildPayrollRunDoc(d));
                          } catch (err) {
                            toast.error(err);
                          }
                        }}
                      />
                      {r.status === 'POSTED' && (
                        <ActionButton
                          variant="delete"
                          title="إلغاء المسيّر وعكس القيد"
                          onClick={() => setCancelId(r.id)}
                        />
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {viewId && detail.data && (
        <div className="card overflow-hidden">
          <div className="flex justify-between items-center border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
            <h3 className="font-semibold">تفاصيل مسيّر #{detail.data.runNo} — {detail.data.periodName}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                className="btn-secondary text-xs flex items-center gap-1.5 border-indigo-200 text-indigo-700"
                onClick={() => ExportEngine.openDetailPreview(buildPayrollRunDoc(detail.data))}
                title="معاينة كشف مسيّر الرواتب قبل الطباعة (A4)"
              >
                <Eye className="size-3.5" /> معاينة A4
              </button>
              <button
                type="button"
                className="btn-secondary text-xs flex items-center gap-1.5"
                onClick={() => void ExportEngine.printDetail(buildPayrollRunDoc(detail.data))}
                title="طباعة كشف مسيّر الرواتب (A4)"
              >
                <Printer className="size-3.5" /> طباعة A4
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-rose-600 to-red-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
                onClick={() => void ExportEngine.exportDetailPdf(buildPayrollRunDoc(detail.data))}
                title="تصدير PDF مباشر لكشف مسيّر الرواتب"
              >
                <FileText className="size-3.5" /> تصدير PDF مباشر
              </button>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
                onClick={async () => {
                  const ok = await ExportEngine.exportDetailExcel(buildPayrollRunDoc(detail.data));
                  if (ok) toast.success('تم تصدير كشف مسيّر الرواتب بصيغة Excel الملكي بنجاح');
                }}
                title="تصدير كشف مسيّر الرواتب إلى Excel الملكي بمعادلات تلقائية"
              >
                <FileSpreadsheet className="size-3.5" /> تصدير Excel ملكي
              </button>
              <button className="btn-ghost h-8 px-2.5 text-xs font-bold" onClick={() => setViewId(null)}>إغلاق</button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="table">
              <thead><tr><th>الموظف</th><th>الراتب</th><th>مكافآت</th><th>إضافي</th><th>بدلات</th><th>خصومات</th><th>أقساط</th><th>الإجمالي</th><th>الصافي</th><th className="w-24 text-end">قسيمة راتب</th></tr></thead>
              <tbody>
                {detail.data.lines?.map((l: any) => (
                  <tr key={l.id}>
                    <td><Link to={`/hr/employees/${l.employeeId}`} className="text-brand-600 hover:underline font-medium">{l.employeeName}</Link></td>
                    <td className="num">{money(l.salaryBase)}</td>
                    <td className="num">{money(l.bonusesBase)}</td>
                    <td className="num">{money(l.overtimeBase)}</td>
                    <td className="num">{money(l.allowancesBase)}</td>
                    <td className="num text-rose-600">{money(l.deductionsBase)}</td>
                    <td className="num text-rose-600">{money(l.loanDeductionsBase)}</td>
                    <td className="num font-medium">{money(l.grossBase)}</td>
                    <td className="num font-bold text-brand-600">{money(l.netPayableBase)}</td>
                    <td className="text-end">
                      <div className="inline-flex items-center gap-1 justify-end">
                        <button
                          type="button"
                          className="btn-ghost h-7 px-2 text-xs text-indigo-600 hover:bg-indigo-50 inline-flex items-center gap-1"
                          title="معاينة قسيمة الراتب A4 قبل الطباعة"
                          onClick={() => ExportEngine.openDetailPreview(buildEmployeePayslipDoc(detail.data, l))}
                        >
                          <Eye className="size-3.5" /> معاينة
                        </button>
                        <button
                          type="button"
                          className="btn-ghost h-7 px-2 text-xs text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
                          title="طباعة وتصدير قسيمة راتب الموظف PDF"
                          onClick={() => void ExportEngine.exportDetailPdf(buildEmployeePayslipDoc(detail.data, l))}
                        >
                          <FileText className="size-3.5" /> PDF
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <ConfirmDialog
        open={!!confirmRunMode}
        title={confirmRunMode === 'DRAFT' ? 'حفظ مسودة مسيّر الرواتب' : 'ترحيل مسيّر الرواتب وتوليد القيد'}
        message={
          confirmRunMode === 'DRAFT'
            ? `سيتم حفظ مسودة مسيّر الرواتب (${preview.data?.employeeCount ?? 0} موظف — صافي ${money(preview.data?.netPayableBase ?? 0)} SAR) للمراجعة قبل الترحيل المحاسبي.`
            : `هل تريد تنفيذ وترحيل مسيّر الرواتب لهذه الفترة؟ سيتم توليد القيد المزدوج واستقطاع أقساط السلف المستحقة.`
        }
        confirmText={confirmRunMode === 'DRAFT' ? 'حفظ المسودة' : 'اعتماد وترحيل المسيّر'}
        danger={false}
        busy={runBusy}
        onClose={() => setConfirmRunMode(null)}
        onConfirm={() => { if (confirmRunMode) void executeRun(confirmRunMode === 'DRAFT'); }}
      />
      <ReasonDialog open={!!cancelId} danger title="إلغاء مسيّر الرواتب" confirmText="إلغاء المسيّر"
        onClose={() => setCancelId(null)}
        extra={<p className="mb-3 text-sm text-slate-500">يُعكس قيد الرواتب تلقائيًا. يمكن إعادة التشغيل بعد التصحيح.</p>}
        onConfirm={async (reason) => {
          try { await api.post(`/payroll-runs/${cancelId}/cancel`, { reason }); toast.success('تم الإلغاء وعكس القيد المحاسبي'); setCancelId(null); qc.invalidateQueries(); } catch (e) { toast.error(e); }
        }} />
    </div>
  );
}

// ================================================================== End of Service Benefits (EOSB) Page
export function EosbPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [employeeId, setEmployeeId] = useState('');
  const [hireDate, setHireDate] = useState('2022-01-01');
  const [terminationDate, setTerminationDate] = useState(today());
  const [monthlySalary, setMonthlySalary] = useState('10000');
  const [terminationType, setTerminationType] = useState('TERMINATION_BY_EMPLOYER');
  const [vacationDays, setVacationDays] = useState('0');
  const [result, setResult] = useState<any>(null);
  const [postedEosb, setPostedEosb] = useState<any>(null);
  const [postingMode, setPostingMode] = useState<string | null>(null);

  const emps = useQuery({
    queryKey: ['/employees', 'eosb-list'],
    queryFn: () => api.get<any>('/employees', { pageSize: 100 }),
  });

  const employeeList = Array.isArray(emps.data) ? emps.data : (emps.data?.data ?? []);

  // When an employee is selected, autofill hireDate and salary
  const onSelectEmp = (id: string) => {
    setEmployeeId(id);
    setResult(null);
    setPostedEosb(null);
    const emp = employeeList.find((e: any) => e.id === id);
    if (emp) {
      const hStr = emp.hireDate || emp.hire_date || emp.placements?.[0]?.effectiveFrom;
      if (hStr) setHireDate(String(hStr).slice(0, 10));
      const sal = Number(emp.basicSalary || emp.basic_salary || emp.compensation?.basicSalary || 0) + Number(emp.housingAllowance || 0) + Number(emp.transportAllowance || 0);
      if (sal > 0) setMonthlySalary(String(sal));
    }
  };

  const calculate = () => {
    const hDate = new Date(hireDate);
    const tDate = new Date(terminationDate);
    const diffMs = tDate.getTime() - hDate.getTime();
    if (diffMs <= 0) {
      toast.error('تاريخ انتهاء الخدمة يجب أن يكون بعد تاريخ التعيين');
      return;
    }

    const totalDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const totalYears = Number((totalDays / 365.25).toFixed(2));
    const sal = Number(monthlySalary) || 0;
    const halfMonth = sal / 2;

    let first5 = 0;
    let after5 = 0;

    if (totalYears <= 5) {
      first5 = halfMonth * totalYears;
    } else {
      first5 = halfMonth * 5;
      after5 = sal * (totalYears - 5);
    }

    const gross = first5 + after5;

    let pct = 100;
    let article = 'المادة 84 من نظام العمل السعودي (استحقاق كامل)';
    let note = 'إنهاء الخدمة من قِبل المنشأة أو انتهاء العقد محدد المدة يوجب صرف المكافأة كاملة 100%.';

    if (terminationType === 'RESIGNATION') {
      article = 'المادة 85 من نظام العمل السعودي (استقالة الموظف)';
      if (totalYears < 2) {
        pct = 0;
        note = 'استقالة مع خدمة أقل من سنتين: لا يستحق مكافأة نهاية خدمة (0%).';
      } else if (totalYears < 5) {
        pct = 33.333;
        note = 'استقالة مع خدمة بين سنتين وأقل من 5 سنوات: يستحق ثلث المكافأة (33.33%).';
      } else if (totalYears < 10) {
        pct = 66.667;
        note = 'استقالة مع خدمة بين 5 سنوات وأقل من 10 سنوات: يستحق ثلثي المكافأة (66.67%).';
      } else {
        pct = 100;
        note = 'استقالة مع خدمة 10 سنوات فأكثر: يستحق المكافأة كاملة (100%).';
      }
    }

    const netEosb = (gross * pct) / 100;
    const vacPay = ((sal / 30) * (Number(vacationDays) || 0));
    const totalSettlement = netEosb + vacPay;

    setResult({
      totalDays,
      totalYears,
      monthlySalary: sal,
      first5,
      after5,
      gross,
      pct,
      netEosb,
      vacPay,
      totalSettlement,
      article,
      note,
    });
    toast.success('تم احتساب تصفية المستحقات بنجاح');
  };

  return (
    <div className="space-y-5 animate-fade-in">
      <PageHeader
        title="احتساب مكافأة نهاية الخدمة وتصفية المستحقات"
        subtitle="حساب نظامي إلزامي وفقاً للمادتين 84 و 85 من نظام العمل السعودي، يشمل احتساب الإجازات المتبقية والبدلات."
        actions={
          <div className="flex items-center gap-2">
            <ExportMenu
              title="إشعار احتساب مكافأة نهاية الخدمة وتصفية المستحقات"
              columns={[
                { key: 'item', header: 'البند', width: 34 },
                { key: 'amount', header: 'المبلغ المستحق', width: 18, type: 'currency', isTotal: true },
              ]}
              data={
                result
                  ? [
                      { item: 'مكافأة الخمس سنوات الأولى', amount: result.first5 },
                      { item: 'مكافأة ما بعد الخمس سنوات', amount: result.after5 },
                      { item: 'بدل رصيد الإجازات المتبقي', amount: result.vacPay },
                    ]
                  : []
              }
            />
          </div>
        }
      />

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Input Form */}
        <div className="card space-y-4 p-5 lg:col-span-5">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3 text-sm font-bold dark:border-slate-800">
            <Calculator className="size-4 text-brand-600" />
            <span>بيانات الموظف وسبب إنهاء الخدمة</span>
          </div>

          <Field label="اختيار موظف من السجل (اختياري)">
            <select
              className="input text-xs"
              value={employeeId}
              onChange={(e) => onSelectEmp(e.target.value)}
            >
              <option value="">-- اختر موظفاً أو أدخل البيانات يدوياً --</option>
              {employeeList.map((e: any) => (
                <option key={e.id} value={e.id}>
                  {e.code} — {e.fullNameAr || e.nameAr || e.name}
                </option>
              ))}
            </select>
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="تاريخ التعيين / المباشرة *">
              <input
                type="date"
                className="input"
                value={hireDate}
                onChange={(e) => setHireDate(e.target.value)}
              />
            </Field>
            <Field label="تاريخ آخر يوم عمل (الإنهاء) *">
              <input
                type="date"
                className="input"
                value={terminationDate}
                onChange={(e) => setTerminationDate(e.target.value)}
              />
            </Field>
          </div>

          <Field label="الراتب الفعلي الكامل (الأساسي + السكن + النقل) *" hint="الراتب الأخير الذي يُبنى عليه احتساب المكافأة">
            <input
              type="number"
              className="input num"
              value={monthlySalary}
              onChange={(e) => setMonthlySalary(e.target.value)}
            />
          </Field>

          <Field label="سبب إنهاء الخدمة (النظامي) *">
            <select
              className="input"
              value={terminationType}
              onChange={(e) => setTerminationType(e.target.value)}
            >
              <option value="TERMINATION_BY_EMPLOYER">إنهاء العقد من صاحب العمل / المنشأة (استحقاق 100%)</option>
              <option value="CONTRACT_EXPIRY">انتهاء مدة العقد محدد المدة دون تجديد (استحقاق 100%)</option>
              <option value="RESIGNATION">استقالة الموظف بمحض إرادته (المادة 85: تدرج نسبي)</option>
              <option value="FORCE_MAJEURE">ترك العمل لظرف قوة قاهرة أو عجز (استحقاق 100%)</option>
              <option value="RETIREMENT">بلوغ سن التقاعد النظامي (استحقاق 100%)</option>
            </select>
          </Field>

          <Field label="رصيد الإجازات المتبقي (أيام)" hint="يُحسب تعويض نقدي عن الأيام غير المستنفذة">
            <input
              type="number"
              className="input num"
              value={vacationDays}
              onChange={(e) => setVacationDays(e.target.value)}
            />
          </Field>

          <button className="btn-primary w-full py-2.5 font-bold" onClick={calculate}>
            <Calculator className="size-4" /> احتساب المكافأة وصافي التصفية
          </button>
        </div>

        {/* Calculation Result Panel */}
        <div className="space-y-4 lg:col-span-7">
          {!result ? (
            <div className="card flex flex-col items-center justify-center p-12 text-center text-slate-500">
              <Award className="size-12 text-slate-300 dark:text-slate-600 mb-3" />
              <div className="font-bold text-slate-700 dark:text-slate-300">أدخل بيانات العقد والإنهاء واضغط على احتساب</div>
              <p className="text-xs text-slate-400 mt-1 max-w-sm">سيتم احتساب المكافأة وفق المواد النظامية وتقدير المستحقات الصافية بدقة متناهية.</p>
            </div>
          ) : (
            <>
              {/* Top Stats */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Stat label="مدة الخدمة" value={`${result.totalYears} سنة`} hint={`${result.totalDays} يوماً`} tone="blue" />
                <Stat label="إجمالي المكافأة" value={money(result.gross)} hint="قبل تطبيق نسب الاستقالة" />
                <Stat label="نسبة الاستحقاق" value={`${result.pct}%`} hint={result.pct === 100 ? 'كامل المستحقات' : 'استحقاق جزئي'} tone="green" />
                <Stat label="صافي التصفية المستحق" value={money(result.totalSettlement)} hint="مكافأة + رصيد إجازات" tone="purple" />
              </div>

              {/* Legal Reference Alert */}
              <div className="card p-4 bg-brand-50/50 dark:bg-brand-950/20 border-brand-200 dark:border-brand-900/40">
                <div className="flex items-start gap-3">
                  <FileCheck2 className="size-5 text-brand-600 dark:text-brand-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-bold text-sm text-slate-900 dark:text-white">{result.article}</div>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{result.note}</p>
                  </div>
                </div>
              </div>

              {/* Detailed Breakdown Table */}
              <div className="card overflow-hidden">
                <div className="border-b border-slate-100 bg-slate-50 px-4 py-2.5 text-xs font-bold dark:border-slate-800 dark:bg-slate-900/60">
                  تفاصيل ورقة التصفية النظامية
                </div>
                <table className="table">
                  <tbody>
                    <tr>
                      <td>الراتب الأخير المعتمد للحساب</td>
                      <td className="num font-bold">{money(result.monthlySalary)}</td>
                    </tr>
                    <tr>
                      <td>مكافأة الخمس سنوات الأولى (نصف راتب لكل سنة)</td>
                      <td className="num">{money(result.first5)}</td>
                    </tr>
                    {result.after5 > 0 && (
                      <tr>
                        <td>مكافأة ما بعد الخمس سنوات (راتب كامل لكل سنة)</td>
                        <td className="num">{money(result.after5)}</td>
                      </tr>
                    )}
                    <tr className="bg-slate-50/50 dark:bg-slate-800/30">
                      <td className="font-bold">إجمالي مكافأة نهاية الخدمة المستحقة</td>
                      <td className="num font-bold">{money(result.netEosb)}</td>
                    </tr>
                    {result.vacPay > 0 && (
                      <tr>
                        <td>بدل رصيد الإجازات المتبقي ({vacationDays} يوم)</td>
                        <td className="num text-emerald-600">{money(result.vacPay)}</td>
                      </tr>
                    )}
                    <tr className="bg-brand-50/70 dark:bg-brand-950/40 font-extrabold text-brand-700 dark:text-brand-300">
                      <td className="text-sm">صافي المبلغ المستحق صرفه للموظف</td>
                      <td className="num text-base font-mono">{money(result.totalSettlement)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {/* Automated Accounting Posting Card */}
              <div className="card p-4 space-y-3 border-emerald-500/30 bg-emerald-500/5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-bold text-xs text-slate-900 dark:text-white">
                    <Landmark className="size-4 text-emerald-600 dark:text-emerald-400" />
                    <span>التوجيه المحاسبي وتوليد القيد المزدوج تلقائياً</span>
                  </div>
                  {postedEosb?.journalEntryNo && (
                    <JournalLinkBadge entryId={postedEosb.journalEntryId} entryNo={postedEosb.journalEntryNo} labelPrefix="سند القيد المرحّل" />
                  )}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  يمكنك إثبات استحقاق المخصص في الدفاتر (من حـ/ مصروف نهاية الخدمة 50103 إلى حـ/ مخصص نهاية الخدمة 20402) أو الصرف النهائي المباشر من البنك (10201).
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={postingMode !== null || result.totalSettlement <= 0}
                    onClick={async () => {
                      setPostingMode('PROVISION');
                      try {
                        const saved: any = await api.post('/eosb/post-journal', {
                          employeeId: employeeId || undefined,
                          terminationDate,
                          totalYears: result.totalYears,
                          netEosb: result.netEosb,
                          vacPay: result.vacPay,
                          totalSettlement: result.totalSettlement,
                          mode: 'PROVISION',
                        });
                        setPostedEosb(saved);
                        qc.invalidateQueries({ queryKey: ['journals'] });
                        qc.invalidateQueries({ queryKey: ['accounts'] });
                        toast.success(`تم ترحيل قيد استحقاق مخصص نهاية الخدمة (${saved.journalEntryNo}) بنجاح!`);
                      } catch (e) {
                        toast.error(e);
                      } finally {
                        setPostingMode(null);
                      }
                    }}
                    className="btn-secondary text-xs flex items-center gap-1.5 border-indigo-500/35 text-indigo-700 dark:text-indigo-300"
                  >
                    <Landmark className="size-3.5" />
                    <span>إثبات قيد المخصص بالدفاتر</span>
                  </button>

                  <button
                    type="button"
                    disabled={postingMode !== null || result.totalSettlement <= 0}
                    onClick={async () => {
                      setPostingMode('PAY_NOW');
                      try {
                        const saved: any = await api.post('/eosb/post-journal', {
                          employeeId: employeeId || undefined,
                          terminationDate,
                          totalYears: result.totalYears,
                          netEosb: result.netEosb,
                          vacPay: result.vacPay,
                          totalSettlement: result.totalSettlement,
                          mode: 'PAY_NOW',
                        });
                        setPostedEosb(saved);
                        qc.invalidateQueries({ queryKey: ['journals'] });
                        qc.invalidateQueries({ queryKey: ['accounts'] });
                        toast.success(`تم صرف التصفية النهائية من البنك وتوليد القيد (${saved.journalEntryNo}) بنجاح!`);
                      } catch (e) {
                        toast.error(e);
                      } finally {
                        setPostingMode(null);
                      }
                    }}
                    className="btn-primary text-xs flex items-center gap-1.5"
                  >
                    <Wallet className="size-3.5" />
                    <span>صرف التصفية النهائية من البنك وتوليد القيد</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
