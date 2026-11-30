import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, FileSpreadsheet, Plus, Printer, Square, Trash2 } from 'lucide-react';
import { api } from '../lib/api';
import { ExportMenu } from '../components/ExportMenu';
import { ExportEngine } from '../engine/export-engine';
import { useBaseCurrency } from '../lib/auth';
import { date, money, today } from '../lib/format';
import { useReportCurrency } from '../lib/fx-display';
import { CALC_METHOD, COMPONENT_NATURE, COMPONENT_TYPE, COST_BEHAVIOR, opts, POSTING_TREATMENT, PROFITABILITY_TREATMENT, TAX_TREATMENT } from '../lib/labels';
import { ActiveBadge, CrudPage, FieldDef } from '../components/CrudPage';
import { FormModal, PeriodSelect, REF } from '../components/forms';
import { Badge, ConfirmDialog, EmptyState, ErrorState, Field, Loading, PageHeader, Stat, useToast } from '../components/ui';
import { CostLinesTable } from './hr';

// ------------------------------------------------------------------ cost components
const componentFields: FieldDef[] = [
  { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true, createOnly: true },
  { name: 'nameAr', label: 'الاسم بالعربية', type: 'text', required: true },
  { name: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true },
  { name: 'componentType', label: 'النوع', type: 'select', options: opts(COMPONENT_TYPE), required: true, default: 'SALARY' },
  { name: 'nature', label: 'الطبيعة المحاسبية', type: 'select', options: opts(COMPONENT_NATURE), required: true, default: 'EARNING' },
  { name: 'calcMethod', label: 'طريقة الحساب', type: 'select', options: opts(CALC_METHOD), required: true, default: 'BASIC_SALARY' },
  { name: 'costBehavior', label: 'سلوك التكلفة', type: 'select', options: opts(COST_BEHAVIOR), required: true, default: 'FIXED' },
  { name: 'profitabilityTreatment', label: 'معاملة الربحية', type: 'select', options: opts(PROFITABILITY_TREATMENT), required: true, default: 'DISTRIBUTE' },
  { name: 'postingTreatment', label: 'معاملة الترحيل', type: 'select', options: opts(POSTING_TREATMENT), required: true, default: 'PAYROLL' },
  { name: 'taxTreatment', label: 'المعاملة الضريبية', type: 'select', options: opts(TAX_TREATMENT), required: true, default: 'NOT_APPLICABLE' },
  { name: 'taxablePct', label: 'نسبة الخاضع للضريبة %', type: 'decimal', hint: 'مطلوبة عند "خاضع جزئيًا"' },
  { name: 'affectsNetPay', label: 'يؤثر على صافي الراتب', type: 'bool', default: false },
  { name: 'expenseAccountId', label: 'حساب المصروف', type: 'ref', ref: REF.postingAccount },
  { name: 'liabilityAccountId', label: 'حساب الالتزام', type: 'ref', ref: REF.postingAccount },
  { name: 'sortOrder', label: 'الترتيب', type: 'number', default: 100, required: true },
  { name: 'effectiveFrom', label: 'ساري من', type: 'date', required: true, default: today() },
  { name: 'effectiveTo', label: 'ساري حتى', type: 'date' },
  { name: 'isActive', label: 'نشط', type: 'bool', default: true },
  { name: 'description', label: 'وصف', type: 'textarea' },
];

export const CostComponentsPage = () => (
  <CrudPage
    title="مكونات التكلفة"
    subtitle="لا توجد مكونات مدمجة في الكود: أنشئ ما تحتاجه (راتب، تأمينات، طبي، إهلاك، مزايا…) وحدد لكل مكون طريقة حسابه وحساباته وسلوكه الربحي."
    path="/cost-components"
    entityLabel="مكون"
    columns={[
      { key: 'code', label: 'الرمز', className: 'num text-start' },
      { key: 'nameAr', label: 'الاسم' },
      { key: 'componentType', label: 'النوع', render: (r) => COMPONENT_TYPE[r.componentType] },
      { key: 'nature', label: 'الطبيعة', render: (r) => COMPONENT_NATURE[r.nature] },
      { key: 'calcMethod', label: 'الحساب', render: (r) => CALC_METHOD[r.calcMethod] },
      { key: 'profitabilityTreatment', label: 'الربحية', render: (r) => (r.profitabilityTreatment === 'DISTRIBUTE' ? <Badge color="blue">تُوزع</Badge> : <Badge>مستبعدة</Badge>) },
      { key: 'effective', label: 'السريان', render: (r) => `${date(r.effectiveFrom)} ← ${r.effectiveTo ? date(r.effectiveTo) : 'مفتوح'}`, className: 'text-xs' },
      { key: 'isActive', label: 'الحالة', render: (r) => <ActiveBadge v={r.isActive} /> },
    ]}
    fields={componentFields}
  />
);

// ------------------------------------------------------------------ cost profiles
export const CostProfilesPage = () => {
  const nav = useNavigate();
  return (
    <CrudPage
      title="ملفات التكلفة"
      subtitle="ملف التكلفة مجموعة من المكونات بنسب ومبالغ مؤرخة، تُسند للموظفين بتاريخ سريان."
      path="/cost-profiles"
      entityLabel="ملف"
      onRowClick={(r) => nav(`/cost/profiles/${r.id}`)}
      columns={[
        { key: 'code', label: 'الرمز', className: 'num text-start' },
        { key: 'nameAr', label: 'الاسم' },
        { key: 'description', label: 'الوصف' },
        { key: 'isActive', label: 'الحالة', render: (r) => <ActiveBadge v={r.isActive} /> },
      ]}
      fields={[
        { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true, createOnly: true },
        { name: 'nameAr', label: 'الاسم بالعربية', type: 'text', required: true },
        { name: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true },
        { name: 'description', label: 'وصف', type: 'textarea' },
        { name: 'isActive', label: 'نشط', type: 'bool', default: true },
      ]}
    />
  );
};

export function CostProfileDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [modal, setModal] = useState(false);
  const [endLineTarget, setEndLineTarget] = useState<string | null>(null);
  const [delLineTarget, setDelLineTarget] = useState<string | null>(null);
  const key = ['cost-profile', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<any>(`/cost-profiles/${id}`) });
  const act = useMutation({
    mutationFn: (f: () => Promise<any>) => f(),
    onSuccess: (d) => { if (d?.lines) qc.setQueryData(key, d); toast.success('تم'); },
    onError: (e) => toast.error(e),
  });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} />;
  const p = q.data;
  const lines: any[] = Array.isArray(p?.lines) ? p.lines : (Array.isArray(p?.components) ? p.components : []);
  const t = today();
  const buildCostProfileRoyalDoc = () => ({
    title: `ملف تكلفة الموظفين: ${p.nameAr}`,
    subtitle: `رمز الملف: ${p.code} • عدد الموظفين المرتبطين: ${p.activeEmployees ?? 0} موظف`,
    filename: `cost-profile-${p.code}-${today()}`,
    docNo: p.code,
    docDate: today(),
    kpis: [
      { label: 'رمز الملف', value: p.code, tone: 'navy' as const },
      { label: 'الموظفون المرتبطون', value: `${p.activeEmployees ?? 0} موظف`, tone: 'indigo' as const },
      { label: 'عدد المكونات', value: `${lines.length} مكون`, tone: 'emerald' as const },
    ],
    sections: [
      {
        title: 'مكونات وتفاصيل ملف التكلفة',
        columns: [
          { key: 'componentCode', header: 'الكود', width: 12 },
          { key: 'componentName', header: 'اسم المكون', width: 24 },
          { key: 'calcMethodLabel', header: 'طريقة الحساب', width: 18 },
          { key: 'natureLabel', header: 'الطبيعة', width: 14 },
          { key: 'rateDisplay', header: 'النسبة %', width: 10 },
          { key: 'amount', header: 'المبلغ', width: 14, type: 'currency' as const, isTotal: true },
          { key: 'currencyCode', header: 'العملة', width: 10 },
          { key: 'effectiveRange', header: 'السريان', width: 22 },
        ],
        data: lines.map((l: any) => ({
          ...l,
          calcMethodLabel: CALC_METHOD[l.calcMethod] || l.calcMethod,
          natureLabel: COMPONENT_NATURE[l.nature] || l.nature,
          rateDisplay: l.ratePct ? `${l.ratePct}%` : '—',
          effectiveRange: `${l.effectiveFrom || '—'} ← ${l.effectiveTo || 'مفتوح'}`,
        })),
      },
    ],
    signatureLabels: ['إدارة الموارد البشرية', 'المراقب المالي', 'الاعتماد'] as [string, string, string],
  });

  return (
    <div className="space-y-4">
      <PageHeader
        title={`${p.code} — ${p.nameAr}`}
        subtitle={`${p.activeEmployees} موظف على هذا الملف حاليًا. التغييرات تنشئ إصدارات جديدة بتاريخ سريان ولا تعدّل الماضي.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-rose-600 to-red-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
              onClick={() => void ExportEngine.exportDetailPdf(buildCostProfileRoyalDoc())}
              title="طباعة وتصدير PDF ملكي لملف التكلفة"
            >
              <Printer className="size-3.5" /> طباعة / PDF ملكي
            </button>
            <button
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-emerald-600 to-teal-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
              onClick={async () => {
                const ok = await ExportEngine.exportDetailExcel(buildCostProfileRoyalDoc());
                if (ok) toast.success('تم تصدير مكونات ملف التكلفة إلى Excel الملكي بنجاح');
              }}
              title="تصدير ملف التكلفة إلى Excel الملكي"
            >
              <FileSpreadsheet className="size-3.5" /> تصدير Excel ملكي
            </button>
            <Link to="/cost/profiles" className="btn-secondary text-xs flex items-center gap-1.5"><ArrowRight className="size-3.5" /> الملفات</Link>
          </div>
        }
      />
      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
          <h3 className="font-semibold">مكونات الملف</h3>
          <button className="btn-primary h-8" onClick={() => setModal(true)}><Plus className="size-4" /> إضافة / تعديل مكون</button>
        </div>
        {lines.length === 0 ? <EmptyState text="الملف فارغ. أضف المكونات التي تُحسب لموظفي هذا الملف." /> : (
          <table className="table">
            <thead><tr><th>المكون</th><th>الطبيعة</th><th>النسبة</th><th>المبلغ</th><th>حد أدنى</th><th>حد أقصى</th><th>السريان</th><th /></tr></thead>
            <tbody>
              {lines.map((l: any) => {
                const current = l.effectiveFrom <= t && (!l.effectiveTo || l.effectiveTo >= t);
                return (
                  <tr key={l.id} className={current ? '' : 'opacity-60'}>
                    <td>{l.componentCode} — {l.componentName}<div className="text-xs text-slate-500">{CALC_METHOD[l.calcMethod]}</div></td>
                    <td className="text-xs">{COMPONENT_NATURE[l.nature]}</td>
                    <td className="num">{l.ratePct ? `${l.ratePct}%` : '—'}</td>
                    <td className="num">{l.amount ? `${money(l.amount)} ${l.currencyCode}` : '—'}</td>
                    <td className="num">{l.minAmount ? money(l.minAmount) : '—'}</td>
                    <td className="num">{l.maxAmount ? money(l.maxAmount) : '—'}</td>
                    <td className="whitespace-nowrap text-xs">{date(l.effectiveFrom)} ← {l.effectiveTo ? date(l.effectiveTo) : 'مفتوح'} {current && <Badge color="green">ساري</Badge>}</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        {!l.effectiveTo && <button className="btn-ghost h-7 px-2" title="إنهاء" onClick={() => setEndLineTarget(l.id)}><Square className="size-3.5" /></button>}
                        <button className="btn-ghost h-7 px-2 text-rose-600" title="حذف (آخر إصدار)" onClick={() => setDelLineTarget(l.id)}><Trash2 className="size-3.5" /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      <FormModal
        open={modal}
        title="إضافة / تعديل مكون في الملف"
        onClose={() => setModal(false)}
        initial={{ effectiveFrom: today() }}
        note="إضافة مكون موجود بتاريخ جديد تُنهي إصداره السابق في اليوم السابق وتبدأ القيم الجديدة من تاريخ السريان."
        onSubmit={async (b) => { qc.setQueryData(key, await api.post(`/cost-profiles/${id}/lines`, b)); }}
        fields={[
          { name: 'componentId', label: 'المكون', type: 'ref', ref: REF.component, required: true, full: true },
          { name: 'ratePct', label: 'النسبة %', type: 'decimal', hint: 'للمكونات النسبية' },
          { name: 'amount', label: 'المبلغ الشهري', type: 'decimal', hint: 'للمكونات الثابتة' },
          { name: 'currencyCode', label: 'العملة', type: 'ref', ref: REF.currency },
          { name: 'minAmount', label: 'حد أدنى', type: 'decimal' },
          { name: 'maxAmount', label: 'حد أقصى', type: 'decimal' },
          { name: 'effectiveFrom', label: 'من', type: 'date', required: true },
          { name: 'effectiveTo', label: 'إلى', type: 'date' },
        ]}
      />
      <FormModal
        open={!!endLineTarget}
        title="إنهاء سريان مكون التكلفة"
        onClose={() => setEndLineTarget(null)}
        initial={{ effectiveTo: today() }}
        fields={[{ name: 'effectiveTo', label: 'تاريخ آخر يوم للمكون *', type: 'date', required: true }]}
        onSubmit={async (b) => {
          if (!endLineTarget) return;
          qc.setQueryData(key, await api.post(`/cost-profiles/${id}/lines/${endLineTarget}/end`, b));
          setEndLineTarget(null);
        }}
      />
      <ConfirmDialog
        open={!!delLineTarget}
        title="حذف مكون من ملف التكلفة"
        message="هل أنت متأكد من حذف هذا الإصدار من مكونات ملف التكلفة؟"
        busy={act.isPending}
        onClose={() => setDelLineTarget(null)}
        onConfirm={() => {
          if (!delLineTarget) return;
          const targetId = delLineTarget;
          setDelLineTarget(null);
          act.mutate(() => api.del(`/cost-profiles/${id}/lines/${targetId}`));
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ cost sheet
export function CostSheetPage() {
  const base = useBaseCurrency();
  const [periodId, setPeriodId] = useState('');
  const [currencyCode, setCurrencyCode] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const fx = useReportCurrency(currencyCode);
  const cv = (v: any) => fx.convert(v);
  const fm = (v: any) => money(cv(v));
  const sheet = useQuery({ queryKey: ['cost-sheet', periodId], queryFn: () => api.get<any>('/cost-sheet', periodId ? { periodId } : {}) });
  const rows: any[] = Array.isArray(sheet.data?.rows) ? sheet.data.rows : (Array.isArray(sheet.data) ? sheet.data : []);
  return (
    <div className="space-y-4">
      <PageHeader
        title="كشف تكلفة الموظفين"
        subtitle={`تكلفة كل موظف عن الفترة بعملة العرض (${fx.rateLabel})، محسوبة من البيانات الفعلية المؤرخة ومكونات التكلفة وإهلاك العهد.`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title="كشف تكلفة الموظفين الشهري"
              periodLabel={sheet.data?.period?.name || ''}
              currency={fx.targetCurrency}
              columns={[
                { key: 'code', header: 'الرقم الوظيفي', width: 14 },
                { key: 'fullNameAr', header: 'اسم الموظف', width: 24 },
                { key: 'employedDays', header: 'أيام العمل', width: 12, type: 'number' },
                { key: 'totalCostBase', header: `إجمالي التكلفة (${fx.targetCurrency})`, width: 18, type: 'currency', isTotal: true },
                { key: 'distributableCostBase', header: `القابلة للتوزيع (${fx.targetCurrency})`, width: 18, type: 'currency', isTotal: true },
                { key: 'totalDeductionsBase', header: `الاستقطاعات (${fx.targetCurrency})`, width: 18, type: 'currency', isTotal: true },
              ]}
              data={rows.map((r: any) => ({
                ...r,
                totalCostBase: cv(r.totalCostBase),
                distributableCostBase: cv(r.distributableCostBase),
                totalDeductionsBase: cv(r.totalDeductionsBase),
              }))}
            />
          </div>
        }
      />
      <div className="card p-3 flex flex-wrap items-end gap-3">
        <Field label="الفترة"><PeriodSelect value={periodId} onChange={setPeriodId} /></Field>
        <Field label="عملة العرض">
          <select
            className="input h-9 text-xs font-mono w-48"
            value={currencyCode || fx.baseCurrency}
            onChange={(e) => setCurrencyCode(e.target.value === fx.baseCurrency ? '' : e.target.value)}
            title={fx.rateLabel}
          >
            {fx.currencies.map((c) => (
              <option key={c.code} value={c.code}>{c.code} — {c.nameAr}</option>
            ))}
          </select>
        </Field>
        {fx.isConverted && (
          <Badge color="blue">{fx.rateLabel}</Badge>
        )}
      </div>
      {sheet.isLoading ? <Loading /> : sheet.error ? <ErrorState error={sheet.error} /> : sheet.data && (
        <>
          <div className="grid grid-cols-3 gap-3">
            <Stat label="إجمالي التكلفة" value={fm(sheet.data.totals?.totalCostBase ?? 0)} hint={fx.targetCurrency} tone="blue" />
            <Stat label="القابلة للتوزيع على المشاريع" value={fm(sheet.data.totals?.distributableCostBase ?? 0)} hint={fx.targetCurrency} tone="green" />
            <Stat label="استقطاعات الموظفين" value={fm(sheet.data.totals?.totalDeductionsBase ?? 0)} hint={`ليست تكلفة شركة (${fx.targetCurrency})`} />
          </div>
          <div className="card overflow-x-auto">
            {rows.length === 0 ? <EmptyState text="لا يوجد موظفون عاملون في هذه الفترة." /> : (
              <table className="table">
                <thead><tr><th>الرقم</th><th>الموظف</th><th>أيام العمل</th><th>إجمالي التكلفة ({fx.targetCurrency})</th><th>القابلة للتوزيع</th><th>الاستقطاعات</th></tr></thead>
                <tbody>
                  {rows.map((r: any) => (
                    <Fragment key={r.employeeId}>
                      <tr className="cursor-pointer" onClick={() => setOpen(open === r.employeeId ? null : r.employeeId)}>
                        <td className="num text-start">{r.code}</td>
                        <td><Link className="text-brand-600 hover:underline" to={`/hr/employees/${r.employeeId}`} onClick={(e) => e.stopPropagation()}>{r.fullNameAr}</Link></td>
                        {r.error ? (
                          <td colSpan={4}><Badge color="red">{r.error.code}</Badge> <span className="text-xs text-rose-600">{r.error.message}</span></td>
                        ) : (
                          <>
                            <td className="num">{r.employedDays} / {r.periodDays}</td>
                            <td className="num">{fm(r.totalCostBase)}</td>
                            <td className="num">{fm(r.distributableCostBase)}</td>
                            <td className="num">{fm(r.totalDeductionsBase)}</td>
                          </>
                        )}
                      </tr>
                      {open === r.employeeId && !r.error && (
                        <tr key={`${r.employeeId}-d`}><td colSpan={6} className="bg-slate-50 p-0 dark:bg-slate-800/40">{(r.lines ?? []).length ? <CostLinesTable lines={r.lines ?? []} base={base} /> : <div className="p-3 text-xs text-slate-500">لا توجد مكونات (راجع الراتب وملف التكلفة).</div>}</td></tr>
                      )}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
