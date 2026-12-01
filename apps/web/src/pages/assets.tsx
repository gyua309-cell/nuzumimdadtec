import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, ArrowRight, BarChart3, CheckCircle2, Download, Laptop, PieChart, Play, Printer, QrCode, Search, ShieldAlert, Trash2, Upload, Wallet, Wrench } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { api, Page } from '../lib/api';
import { useBaseCurrency } from '../lib/auth';
import { date, downloadCsv, money, today } from '../lib/format';
import { ASSET_KIND, ASSET_STATUS, DEP_METHOD, opts, RUN_STATUS } from '../lib/labels';
import { ActiveBadge, CrudPage, CsvImportModal, FieldDef } from '../components/CrudPage';
import { ExecutiveBarChart, ExecutiveChartCard, ExecutiveDonutChart } from '../components/ExecutiveCharts';
import { ExportMenu } from '../components/ExportMenu';
import { ExportEngine } from '../engine/export-engine';
import { FormModal, PeriodSelect, REF } from '../components/forms';
import { JournalLinkBadge } from '../components/JournalPreviewPill';
import { ActionButton, ActionGroup, AddButton, Badge, ConfirmDialog, EmptyState, ErrorState, Field, Loading, Modal, PageHeader, Pager, ReasonDialog, Stat, useToast } from '../components/ui';

const AssetStatus = ({ s }: { s: string }) => <Badge color={ASSET_STATUS[s]?.color}>{ASSET_STATUS[s]?.label ?? s}</Badge>;

// ------------------------------------------------------------------ categories
export const AssetCategoriesPage = () => (
  <CrudPage
    title="فئات الأصول"
    subtitle="حسابات الأصل ومجمع الإهلاك ومصروف الإهلاك تُحدد هنا، ومنها يحدد النظام الحسابات في قيود الاقتناء والإهلاك والاستبعاد."
    path="/asset-categories"
    entityLabel="فئة"
    columns={[
      { key: 'code', label: 'الرمز', className: 'num text-start' },
      { key: 'nameAr', label: 'الاسم' },
      { key: 'defaultUsefulLifeMonths', label: 'العمر الافتراضي (شهر)', className: 'num' },
      { key: 'defaultMethod', label: 'الطريقة', render: (r) => DEP_METHOD[r.defaultMethod] },
      { key: 'includeInEmployeeCost', label: 'ضمن تكلفة الموظف', render: (r) => (r.includeInEmployeeCost ? 'نعم' : 'لا') },
      { key: 'isActive', label: 'الحالة', render: (r) => <ActiveBadge v={r.isActive} /> },
    ]}
    fields={[
      { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true, createOnly: true },
      { name: 'nameAr', label: 'الاسم بالعربية', type: 'text', required: true },
      { name: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true },
      { name: 'assetAccountId', label: 'حساب الأصل', type: 'ref', ref: REF.postingAccount, required: true },
      { name: 'accumAccountId', label: 'حساب مجمع الإهلاك', type: 'ref', ref: REF.postingAccount, required: true },
      { name: 'expenseAccountId', label: 'حساب مصروف الإهلاك', type: 'ref', ref: REF.postingAccount, required: true },
      { name: 'defaultUsefulLifeMonths', label: 'العمر الافتراضي (شهر)', type: 'number' },
      { name: 'defaultMethod', label: 'طريقة الإهلاك', type: 'select', options: opts(DEP_METHOD), required: true, default: 'STRAIGHT_LINE' },
      { name: 'includeInEmployeeCost', label: 'يدخل في تكلفة الموظف عند العهدة', type: 'bool', default: true },
      { name: 'isActive', label: 'نشطة', type: 'bool', default: true },
    ]}
  />
);

// ------------------------------------------------------------------ assets list
const assetFormFields: FieldDef[] = [
  { name: 'assetNo', label: 'رقم الأصل', type: 'text', required: true, ltr: true, section: 'التعريف والتصنيف' },
  { name: 'name', label: 'اسم الأصل', type: 'text', required: true, autoFocus: true, section: 'التعريف والتصنيف' },
  { name: 'categoryId', label: 'الفئة', type: 'ref', ref: REF.assetCategory, required: true, section: 'التعريف والتصنيف' },
  { name: 'assetKind', label: 'النوع', type: 'select', options: opts(ASSET_KIND), required: true, default: 'LAPTOP', section: 'التعريف والتصنيف' },
  { name: 'serialNo', label: 'الرقم التسلسلي', type: 'text', ltr: true, section: 'التعريف والتصنيف' },
  { name: 'purchaseDate', label: 'تاريخ الشراء', type: 'date', required: true, default: today(), section: 'الشراء والتكلفة' },
  { name: 'acquisitionCost', label: 'التكلفة', type: 'decimal', required: true, min: 0, section: 'الشراء والتكلفة' },
  { name: 'currencyCode', label: 'العملة', type: 'ref', ref: REF.currency, required: true, section: 'الشراء والتكلفة' },
  { name: 'exchangeRate', label: 'سعر الصرف', type: 'decimal', hint: 'اتركه فارغًا ليؤخذ من جدول الأسعار بتاريخ الشراء', section: 'الشراء والتكلفة' },
  { name: 'residualValueBase', label: 'القيمة التخريدية (عملة أساسية)', type: 'decimal', default: '0', min: 0, section: 'الشراء والتكلفة' },
  { name: 'usefulLifeMonths', label: 'العمر الإنتاجي (شهر)', type: 'number', min: 1, hint: 'افتراضيًا من الفئة', section: 'سياسة الإهلاك', sectionCollapsible: true },
  { name: 'depreciationMethod', label: 'طريقة الإهلاك', type: 'select', options: opts(DEP_METHOD), hint: 'افتراضيًا من الفئة', section: 'سياسة الإهلاك' },
  { name: 'decliningRatePct', label: 'معدل القسط المتناقص % سنويًا', type: 'decimal', min: 0, max: 100, section: 'سياسة الإهلاك' },
  { name: 'depreciationStart', label: 'بداية الإهلاك', type: 'date', hint: 'افتراضيًا تاريخ الشراء — يبدأ الإهلاك بالشهر كاملًا', section: 'سياسة الإهلاك' },
  { name: 'branchId', label: 'الفرع', type: 'ref', ref: REF.branch, section: 'الموقع والملاحظات', sectionCollapsible: true },
  { name: 'costCenterId', label: 'مركز التكلفة', type: 'ref', ref: REF.costCenter, section: 'الموقع والملاحظات' },
  { name: 'custodianEmployeeId', label: 'الموظف المستلم للعهدة (اختياري)', type: 'ref', ref: REF.employee, hint: 'عند تفعيل الأصل يُحمّل قسط الإهلاك الشهري على تكلفة الموظف', section: 'الموقع والملاحظات' },
  { name: 'warrantyExpiryDate', label: 'تاريخ انتهاء الضمان', type: 'date', section: 'الموقع والملاحظات' },
  { name: 'notes', label: 'ملاحظات', type: 'textarea', section: 'الموقع والملاحظات' },
];

function AssetQrModal({ asset, onClose, base }: { asset: any | null; onClose: () => void; base: string }) {
  if (!asset) return null;
  const payload = JSON.stringify({
    erp: 'IDHAM',
    id: asset.id,
    assetNo: asset.assetNo,
    name: asset.name,
    serialNo: asset.serialNo || null,
    custodian: asset.custodianName || null,
  });
  return (
    <Modal
      open={true}
      onClose={onClose}
      size="sm"
      title={`بطاقة الجرد والباركود QR — ${asset.assetNo}`}
      footer={
        <div className="flex items-center justify-end gap-2">
          <button type="button" className="btn-secondary text-xs" onClick={onClose}>إغلاق</button>
          <button type="button" className="btn-primary text-xs flex items-center gap-1.5" onClick={() => window.print()}>
            <Printer className="size-3.5" /> طباعة الملصق
          </button>
        </div>
      }
    >
      <div className="flex flex-col items-center text-center gap-3 p-4 rounded-2xl border-2 border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900">
        <div className="text-[11px] font-black tracking-wider text-indigo-700 dark:text-indigo-300">IDHAM ERP — بطاقة أصل ثابت معتمدة</div>
        <div className="p-3 rounded-xl bg-white border border-slate-200 shadow-sm">
          <QRCodeSVG value={payload} size={156} level="M" includeMargin />
        </div>
        <div className="space-y-1">
          <div className="font-mono text-base font-black text-slate-900 dark:text-white">{asset.assetNo}</div>
          <div className="text-sm font-bold text-slate-800 dark:text-slate-100">{asset.name}</div>
          {asset.serialNo && <div className="text-[11px] font-mono text-slate-500">S/N: {asset.serialNo}</div>}
        </div>
        <div className="w-full grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px]">
          <div className="text-slate-500">العهدة: <span className="font-bold text-slate-800 dark:text-slate-200">{asset.custodianName || 'المستودع'}</span></div>
          <div className="text-slate-500">التكلفة: <span className="font-mono font-bold text-slate-800 dark:text-slate-200">{money(asset.costBase)} {base}</span></div>
          {asset.warrantyExpiryDate && (
            <div className="col-span-2 text-slate-500">انتهاء الضمان: <span className="font-mono font-bold">{date(asset.warrantyExpiryDate)}</span></div>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function AssetsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const base = useBaseCurrency();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [costCenterId, setCostCenterId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [qrAsset, setQrAsset] = useState<any | null>(null);
  const [creating, setCreating] = useState(false);
  const [importingOpen, setImportingOpen] = useState(false);
  const [delTarget, setDelTarget] = useState<any | null>(null);
  const [delBusy, setDelBusy] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => { setSearch(q); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const list = useQuery({
    queryKey: ['/assets', page, search, status, costCenterId, employeeId],
    queryFn: () => api.get<Page<any>>('/assets', {
      page,
      pageSize: 50,
      q: search,
      status,
      ...(costCenterId ? { costCenterId } : {}),
      ...(employeeId ? { employeeId } : {}),
    }),
  });
  const costCentersQ = useQuery({ queryKey: ['assets-cc-filter'], staleTime: 5 * 60 * 1000, queryFn: () => api.get<Page<any>>('/cost-centers', { pageSize: 200 }) });
  const employeesQ = useQuery({ queryKey: ['assets-emp-filter'], staleTime: 5 * 60 * 1000, queryFn: () => api.get<Page<any>>('/employees', { pageSize: 200 }) });

  const assetItems = Array.isArray(list.data) ? list.data : (list.data?.data ?? []);
  const totalCost = assetItems.reduce((acc, a) => acc + (parseFloat(a.costBase) || 0), 0);
  const totalBookValue = assetItems.reduce((acc, a) => acc + (parseFloat(a.netBookValueBase) || 0), 0);
  const totalAccumulated = Math.max(0, totalCost - totalBookValue);
  const activeCount = assetItems.filter((a) => a.status === 'ACTIVE').length;
  const bookRatio = totalCost > 0 ? Math.round((totalBookValue / totalCost) * 100) : 0;

  const assetCatCharts = useMemo(() => {
    const map = new Map<string, { cost: number; nbv: number; accDep: number }>();
    for (const a of assetItems) {
      const cat = a.categoryName || 'أصول عامة';
      const prev = map.get(cat) || { cost: 0, nbv: 0, accDep: 0 };
      prev.cost += Number(a.costBase || 0);
      prev.nbv += Number(a.netBookValueBase || 0);
      prev.accDep += Number(a.accumulatedBase || 0);
      map.set(cat, prev);
    }
    const entries = Array.from(map.entries());
    return {
      categories: entries.map(([k]) => k),
      cost: entries.map(([, v]) => Number(v.cost.toFixed(2))),
      nbv: entries.map(([, v]) => Number(v.nbv.toFixed(2))),
      accDep: entries.map(([, v]) => Number(v.accDep.toFixed(2))),
      donut: entries.map(([name, v]) => ({ name, value: Number(v.nbv.toFixed(2)) })),
    };
  }, [assetItems]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="الأصول الثابتة والعهد"
        subtitle="إدارة أصول الشركة وعهد الموظفين التقنية (أجهزة، لابتوبات، تراخيص). تُحسب أقساط إهلاكها وتدخل ضمن تكلفة الموظف."
        icon={Laptop}
        badge={
          <Badge color="teal" dot>
            {activeCount} أصل نشط
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title="سجل الأصول الثابتة والعهد"
              filename={`assets-${today()}`}
              currency={base}
              columns={[
                { key: 'assetNo', header: 'رقم الأصل', width: 14 },
                { key: 'name', header: 'اسم الأصل', width: 25 },
                { key: 'categoryName', header: 'الفئة', width: 20 },
                { key: 'serialNo', header: 'الرقم التسلسلي', width: 18 },
                { key: 'purchaseDate', header: 'تاريخ الشراء', width: 14, type: 'date' },
                { key: 'costBase', header: `التكلفة (${base})`, width: 18, type: 'currency', isTotal: true },
                { key: 'accumulatedBase', header: `مجمع الإهلاك (${base})`, width: 18, type: 'currency', isTotal: true },
                { key: 'netBookValueBase', header: `صافي القيمة الدفترية (${base})`, width: 20, type: 'currency', isTotal: true },
                { key: 'custodianName', header: 'الموظف المسؤول (العهدة)', width: 22 },
                { key: 'status', header: 'الحالة', width: 12 },
              ]}
              data={assetItems}
            />
            <button
              type="button"
              className="btn-secondary text-xs flex items-center gap-1.5"
              onClick={() => setImportingOpen(true)}
              title="استيراد أصول من ملف Excel (.xlsx) أو CSV"
            >
              <Upload className="size-3.5 text-cyan-600 dark:text-cyan-400" /> استيراد Excel / CSV
            </button>
            <AddButton
              label="إضافة أصل"
              onClick={() => setCreating(true)}
            />
          </div>
        }
      />

      {/* KPI Stats Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="إجمالي الأصول" value={String(list.data?.meta.total ?? assetItems.length)} tone="indigo" icon={Laptop} hint="أصول وعهد تقنية ومكتبية" />
        <Stat label="أصول نشطة وقيد الخدمة" value={String(activeCount)} tone="green" icon={CheckCircle2} progress={assetItems.length > 0 ? Math.round((activeCount / assetItems.length) * 100) : 0} hint="تُهلك شهرياً في النظام" />
        <Stat label={`إجمالي تكلفة الاقتناء (${base})`} value={money(totalCost)} tone="amber" icon={Wallet} hint={`مجمع الإهلاك: ${money(totalAccumulated)}`} />
        <Stat label={`صافي القيمة الدفترية (${base})`} value={money(totalBookValue)} tone="teal" icon={BarChart3} progress={bookRatio} hint={`${bookRatio}% من التكلفة التاريخية`} />
      </div>

      {/* Fixed Assets Analytics Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ExecutiveChartCard
          title="تكلفة الاقتناء مقابل القيمة الدفترية ومجمع الإهلاك"
          subtitle={`مقارنة القيم المحاسبية للأصول الثابتة حسب الفئة (${base})`}
          icon={BarChart3}
          accent="indigo"
          className="lg:col-span-2"
        >
          <ExecutiveBarChart
            categories={assetCatCharts.categories}
            series={[
              { name: 'تكلفة الاقتناء', data: assetCatCharts.cost, color: '#4f46e5', colorEnd: '#6366f1' },
              { name: 'القيمة الدفترية', data: assetCatCharts.nbv, color: '#10b981', colorEnd: '#059669' },
              { name: 'مجمع الإهلاك', data: assetCatCharts.accDep, color: '#f59e0b', colorEnd: '#d97706' },
            ]}
            height={220}
            unit={base}
            emptyText="لا توجد أصول ثابتة مسجلة بعد"
          />
        </ExecutiveChartCard>

        <ExecutiveChartCard
          title="توزيع القيمة الدفترية حسب فئة الأصل"
          subtitle="وزن كل فئة في صافي محفظة الأصول"
          icon={PieChart}
          accent="emerald"
        >
          <ExecutiveDonutChart
            data={assetCatCharts.donut}
            centerValue={money(totalBookValue)}
            centerLabel={`القيمة (${base})`}
            height={220}
            unit={base}
            emptyText="لا توجد أصول"
          />
        </ExecutiveChartCard>
      </div>

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-3 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/50">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-72">
              <Search className="absolute start-2.5 top-2.5 size-4 text-slate-400" />
              <input className="input ps-8 h-9 text-xs" placeholder="بحث بالرقم أو الاسم أو التسلسلي…" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <select className="input w-40 h-9 text-xs" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">كل الحالات</option>
              {opts(ASSET_STATUS).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
            <select className="input w-48 h-9 text-xs" value={costCenterId} onChange={(e) => { setCostCenterId(e.target.value); setPage(1); }}>
              <option value="">كل مراكز التكلفة</option>
              {(Array.isArray(costCentersQ.data) ? costCentersQ.data : (costCentersQ.data?.data ?? [])).map((cc: any) => (
                <option key={cc.id} value={cc.id}>{cc.code} — {cc.nameAr}</option>
              ))}
            </select>
            <select className="input w-48 h-9 text-xs" value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); setPage(1); }}>
              <option value="">كل حاملي العهدة</option>
              {(Array.isArray(employeesQ.data) ? employeesQ.data : (employeesQ.data?.data ?? [])).map((em: any) => (
                <option key={em.id} value={em.id}>{em.code} — {em.fullNameAr}</option>
              ))}
            </select>
          </div>
          {list.data?.meta && (
            <div className="text-xs text-slate-500 font-mono">
              المعروض: <strong>{assetItems.length}</strong> من <strong>{list.data?.meta?.total ?? assetItems.length}</strong>
            </div>
          )}
        </div>
        {list.isLoading ? <Loading /> : list.error ? <div className="p-4"><ErrorState error={list.error} /></div> : assetItems.length === 0 ? (
          <EmptyState text="لا توجد أصول. أنشئ فئة أصول أولًا ثم أضف الأصل." />
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>الرقم</th><th>الأصل</th><th>الفئة</th><th>الشراء</th><th>التكلفة (أساسية)</th><th>مجمع الإهلاك</th><th>القيمة الدفترية</th><th>العهدة</th><th>قيد الاقتناء</th><th>الحالة</th>
                    <th className="w-24 text-end">الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {assetItems.map((a) => (
                    <tr key={a.id} className="cursor-pointer" onClick={() => nav(`/assets/list/${a.id}`)}>
                      <td className="num text-start">{a.assetNo}</td><td className="font-medium">{a.name}</td><td>{a.categoryName}</td><td>{date(a.purchaseDate)}</td>
                      <td className="num">{money(a.costBase)}</td><td className="num">{money(a.accumulatedBase)}</td><td className="num">{money(a.netBookValueBase)}</td>
                      <td>{a.custodianName ?? '—'}</td>
                      <td onClick={(evt) => evt.stopPropagation()}><JournalLinkBadge entryId={a.activationJournalEntryId} entryNo={a.activationJournalEntryNo} compact /></td>
                      <td><AssetStatus s={a.status} /></td>
                      <td onClick={(evt) => evt.stopPropagation()}>
                        <ActionGroup>
                          <ActionButton
                            variant="view"
                            title="عرض بطاقة الأصل"
                            onClick={() => nav(`/assets/list/${a.id}`)}
                          />
                          <ActionButton
                            variant="preview"
                            title="معاينة بطاقة الأصل (A4)"
                            onClick={() =>
                              ExportEngine.openDetailPreview({
                                title: `بطاقة أصل ثابت: ${a.name}`,
                                subtitle: `${a.categoryName || 'أصل ثابت'} — ${a.assetNo}`,
                                filename: `asset-${a.assetNo}-${today()}`,
                                docNo: a.assetNo,
                                docDate: date(a.purchaseDate),
                                currency: base,
                                statusLabel: ASSET_STATUS[a.status]?.label ?? a.status,
                                statusTone: a.status === 'ACTIVE' ? 'green' : 'amber',
                                kpis: [
                                  { label: 'تكلفة الاقتناء', value: `${money(a.costBase)} ${base}`, tone: 'indigo' },
                                  { label: 'مجمع الإهلاك', value: `${money(a.accumulatedBase)} ${base}`, tone: 'amber' },
                                  { label: 'القيمة الدفترية', value: `${money(a.netBookValueBase)} ${base}`, tone: 'emerald' },
                                ],
                                metaFields: [
                                  { label: 'رقم الأصل', value: a.assetNo },
                                  { label: 'اسم الأصل', value: a.name },
                                  { label: 'الفئة', value: a.categoryName || '—' },
                                  { label: 'تاريخ الشراء', value: date(a.purchaseDate) },
                                  { label: 'العهدة المسندة', value: a.custodianName || 'بدون عهدة' },
                                  { label: 'رقم قيد الاقتناء', value: a.activationJournalEntryNo || '—' },
                                ],
                              })
                            }
                          />
                          <ActionButton
                            variant="pdf"
                            title="تصدير PDF مباشر لبطاقة الأصل"
                            onClick={() =>
                              void ExportEngine.exportDetailPdf({
                                title: `بطاقة أصل ثابت: ${a.name}`,
                                subtitle: `${a.categoryName || 'أصل ثابت'} — ${a.assetNo}`,
                                filename: `asset-${a.assetNo}-${today()}`,
                                docNo: a.assetNo,
                                docDate: date(a.purchaseDate),
                                currency: base,
                                statusLabel: ASSET_STATUS[a.status]?.label ?? a.status,
                                statusTone: a.status === 'ACTIVE' ? 'green' : 'amber',
                                kpis: [
                                  { label: 'تكلفة الاقتناء', value: `${money(a.costBase)} ${base}`, tone: 'indigo' },
                                  { label: 'مجمع الإهلاك', value: `${money(a.accumulatedBase)} ${base}`, tone: 'amber' },
                                  { label: 'القيمة الدفترية', value: `${money(a.netBookValueBase)} ${base}`, tone: 'emerald' },
                                ],
                                metaFields: [
                                  { label: 'رقم الأصل', value: a.assetNo },
                                  { label: 'اسم الأصل', value: a.name },
                                  { label: 'الفئة', value: a.categoryName || '—' },
                                  { label: 'تاريخ الشراء', value: date(a.purchaseDate) },
                                  { label: 'العهدة المسندة', value: a.custodianName || 'بدون عهدة' },
                                  { label: 'رقم قيد الاقتناء', value: a.activationJournalEntryNo || '—' },
                                ],
                              })
                            }
                          />
                          <ActionButton
                            variant="edit"
                            title="تعديل وإدارة الأصل"
                            onClick={() => nav(`/assets/list/${a.id}`)}
                          />
                          <button
                            type="button"
                            className="inline-flex size-7 items-center justify-center rounded-lg border border-indigo-200 bg-indigo-50 text-indigo-700 hover:bg-indigo-100 dark:border-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300"
                            title="بطاقة الجرد والباركود QR"
                            onClick={() => setQrAsset(a)}
                          >
                            <QrCode className="size-3.5" />
                          </button>
                          {a.status === 'DRAFT' && (
                            <ActionButton
                              variant="delete"
                              title="حذف الأصل"
                              onClick={() => setDelTarget(a)}
                            />
                          )}
                        </ActionGroup>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager {...list.data!.meta} onPage={setPage} />
          </>
        )}
      </div>
      <FormModal open={creating} wide title="إضافة أصل جديد وعهدة" fields={assetFormFields} onClose={() => setCreating(false)}
        onSubmit={async (b) => { const a: any = await api.post('/assets', b); qc.invalidateQueries({ queryKey: ['/assets'] }); nav(`/assets/list/${a.id}`); }} />
      <ConfirmDialog
        open={!!delTarget}
        title="حذف أصل مسودة"
        message={delTarget ? `هل أنت متأكد من حذف الأصل ${delTarget.name} (${delTarget.assetNo})؟` : ''}
        busy={delBusy}
        onClose={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget) return;
          setDelBusy(true);
          try {
            await api.del(`/assets/${delTarget.id}`);
            toast.success('تم حذف الأصل بنجاح');
            setDelTarget(null);
            qc.invalidateQueries({ queryKey: ['/assets'] });
          } catch (err) {
            toast.error(err);
          } finally {
            setDelBusy(false);
          }
        }}
      />
      <CsvImportModal
        open={importingOpen}
        onClose={() => setImportingOpen(false)}
        title="الأصول الثابتة والعهد"
        fields={assetFormFields}
        path="/assets"
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ['/assets'] });
        }}
      />
      <AssetQrModal asset={qrAsset} onClose={() => setQrAsset(null)} base={base} />
    </div>
  );
}

// ------------------------------------------------------------------ asset detail
export function AssetDetailPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const base = useBaseCurrency();
  const [modal, setModal] = useState<string | null>(null);
  const [confirmDelDetail, setConfirmDelDetail] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [delMaintLog, setDelMaintLog] = useState<any | null>(null);
  const key = ['asset', id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<any>(`/assets/${id}`) });
  const refresh = (d?: any) => { if (d) qc.setQueryData(key, d); else qc.invalidateQueries({ queryKey: key }); qc.invalidateQueries({ queryKey: ['/assets'] }); };
  const post = (path: string) => async (b: Record<string, any>) => refresh(await api.post(`/assets/${id}${path}`, b));
  const del = useMutation({ mutationFn: () => api.del(`/assets/${id}`), onSuccess: () => { toast.success('تم الحذف'); history.back(); }, onError: (e) => toast.error(e) });
  if (q.isLoading) return <Loading />;
  if (q.error || !q.data) return <ErrorState error={q.error} />;
  const a = q.data;
  const draft = a.status === 'DRAFT';
  const custodies = Array.isArray(a?.custodies) ? a.custodies : [];
  const schedule = Array.isArray(a?.schedule) ? a.schedule : [];
  const transferHistory = Array.isArray(a?.transferHistory) ? a.transferHistory : [];
  const maintenanceLogs = Array.isArray(a?.maintenanceLogs) ? a.maintenanceLogs : [];
  const custodian = custodies.find((c: any) => !c.effectiveTo || c.effectiveTo >= today());
  const warrantyExpiring = Boolean(a.warrantyExpiryDate && a.warrantyExpiryDate <= new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10));
  return (
    <div className="space-y-4">
      <PageHeader
        title={`${a.assetNo} — ${a.name}`}
        subtitle={`${a.categoryName} • ${ASSET_KIND[a.assetKind]} • شراء ${date(a.purchaseDate)}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <AssetStatus s={a.status} />
            <button
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-rose-600 to-red-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
              onClick={() =>
                void ExportEngine.exportDetailPdf({
                  title: `بطاقة أصل ثابت معتمدة: ${a.name}`,
                  subtitle: `رقم الأصل: ${a.assetNo} • الفئة: ${a.categoryName || '—'}`,
                  filename: `asset-${a.assetNo}-${today()}`,
                  docNo: a.assetNo,
                  docDate: date(a.purchaseDate),
                  currency: base,
                  statusLabel: ASSET_STATUS[a.status]?.label ?? a.status,
                  statusTone: a.status === 'ACTIVE' ? 'green' : a.status === 'DISPOSED' ? 'red' : 'amber',
                  kpis: [
                    { label: 'تكلفة الاقتناء', value: `${money(a.costBase)} ${base}`, tone: 'navy' },
                    { label: 'مجمع الإهلاك', value: `${money(a.accumulatedBase)} ${base}`, tone: 'amber' },
                    { label: 'القيمة الدفترية', value: `${money(a.netBookValueBase)} ${base}`, tone: 'emerald' },
                    { label: 'العمر الإنتاجي', value: `${a.usefulLifeMonths} شهر`, tone: 'indigo' },
                  ],
                  metaFields: [
                    { label: 'رقم الأصل', value: a.assetNo },
                    { label: 'اسم الأصل', value: a.name },
                    { label: 'الفئة', value: a.categoryName || '—' },
                    { label: 'النوع', value: ASSET_KIND[a.assetKind] ?? a.assetKind },
                    { label: 'تاريخ الشراء', value: date(a.purchaseDate) },
                    { label: 'طريقة الإهلاك', value: DEP_METHOD[a.depreciationMethod] ?? a.depreciationMethod },
                    { label: 'بداية / نهاية الإهلاك', value: `${date(a.depreciationStart)} ← ${date(a.depreciationEnd)}` },
                    { label: 'العهدة الحالية', value: custodian ? custodian.employeeName : 'غير مسند لعهدة' },
                  ],
                  sections: [
                    ...(custodies.length > 0
                      ? [
                          {
                            title: 'سجل تسليم واسترجاع العهدة',
                            columns: [
                              { key: 'employeeName', header: 'الموظف', width: 24 },
                              { key: 'effectiveFrom', header: 'من تاريخ', width: 16, type: 'date' as const },
                              { key: 'effectiveTo', header: 'إلى تاريخ', width: 16 },
                              { key: 'notes', header: 'ملاحظات', width: 28 },
                            ],
                            data: custodies.map((c: any) => ({ ...c, effectiveTo: c.effectiveTo ? date(c.effectiveTo) : 'مستمر' })),
                          },
                        ]
                      : []),
                    ...(schedule.length > 0
                      ? [
                          {
                            title: 'جدول الإهلاك الدوري',
                            columns: [
                              { key: 'periodName', header: 'الفترة', width: 18 },
                              { key: 'amountBase', header: `قسط الإهلاك (${base})`, width: 18, type: 'currency' as const, isTotal: true },
                              { key: 'status', header: 'الحالة', width: 14 },
                            ],
                            data: schedule,
                          },
                        ]
                      : []),
                  ],
                  totalAmountForTafqeet: Number(a.costBase || 0),
                  signatureLabels: ['مسؤول الأصول والعهد', 'الموظف المستلم', 'الاعتماد المالي'],
                })
              }
              title="طباعة وتصدير PDF ملكي لبطاقة الأصل الثابت"
            >
              <Printer className="size-3.5" /> طباعة البطاقة الملكية
            </button>
            <button type="button" className="btn-secondary text-xs flex items-center gap-1.5" onClick={() => setQrOpen(true)}>
              <QrCode className="size-3.5 text-indigo-600" /> بطاقة جرد QR
            </button>
            {draft && <button className="btn-primary text-xs flex items-center gap-1.5" onClick={() => setModal('activate')}><Play className="size-3.5" /> تفعيل الأصل</button>}
            {a.status !== 'DISPOSED' && !draft && <button className="btn-secondary text-xs" onClick={() => setModal('dispose')}>استبعاد</button>}
            {draft && <button className="btn-secondary text-xs text-rose-600" onClick={() => setConfirmDelDetail(true)}><Trash2 className="size-3.5" /></button>}
            <Link to="/assets/list" className="btn-secondary text-xs flex items-center gap-1.5"><ArrowRight className="size-3.5" /> الأصول</Link>
          </div>
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="التكلفة" value={money(a.costBase)} hint={`${money(a.acquisitionCost)} ${a.currencyCode} × ${Number(a.exchangeRate || 1)}`} />
        <Stat label="مجمع الإهلاك المرحّل" value={money(a.accumulatedBase)} hint={base} />
        <Stat label="القيمة الدفترية" value={money(a.netBookValueBase)} hint={base} tone="blue" />
        <Stat label="الإهلاك والصيانة" value={`${a.usefulLifeMonths} شهر`} hint={`${DEP_METHOD[a.depreciationMethod]} • صيانة: ${money(a.totalMaintenanceCostBase || 0)} ${base}`} />
      </div>

      {a.warrantyExpiryDate && (
        <div className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between gap-2 ${
          warrantyExpiring
            ? 'border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-200'
            : 'border-emerald-200 bg-emerald-50/70 text-emerald-900 dark:border-emerald-800/50 dark:bg-emerald-950/30 dark:text-emerald-200'
        }`}>
          <div className="flex items-center gap-2 font-bold">
            <ShieldAlert className="size-4 shrink-0" />
            <span>
              تاريخ انتهاء ضمان الشركة المصنعة: <span className="font-mono">{date(a.warrantyExpiryDate)}</span>
              {warrantyExpiring ? ' (تنبيه: الضمان قارب على الانتهاء أو منتهٍ)' : ' (الضمان ساري المفعول)'}
            </span>
          </div>
          <span className="font-mono text-[11px]">{maintenanceLogs.length} سجل صيانة</span>
        </div>
      )}

      {a.acquisitionEntryId && <p className="text-sm">قيد الاقتناء: <Link className="text-brand-600 hover:underline" to={`/acc/journals/${a.acquisitionEntryId}`}>عرض القيد</Link></p>}
      {a.disposalEntryId && <p className="text-sm">قيد الاستبعاد ({date(a.disposalDate)} — {a.disposalReason}): <Link className="text-brand-600 hover:underline" to={`/acc/journals/${a.disposalEntryId}`}>عرض القيد</Link></p>}

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
          <h3 className="font-semibold">سجل العهدة والتنقلات {custodian && <span className="ms-2 text-xs font-normal text-slate-500">الحالي: {custodian.employeeName}</span>}</h3>
          {a.status !== 'DISPOSED' && (
            <div className="flex flex-wrap gap-2">
              {custodian && <button className="btn-secondary h-8" onClick={() => setModal('return')}>استرجاع</button>}
              <button className="btn-secondary h-8 flex items-center gap-1" onClick={() => setModal('transfer')}><ArrowLeftRight className="size-3.5" /> نقل عهدة ومركز تكلفة</button>
              <button className="btn-primary h-8" onClick={() => setModal('assign')}>{custodian ? 'إسناد لموظف جديد' : 'إسناد لموظف'}</button>
            </div>
          )}
        </div>
        <table className="table">
          <thead><tr><th>الموظف</th><th>الفترة</th><th>ملاحظات</th></tr></thead>
          <tbody>
            {custodies.length === 0 && <tr><td colSpan={3} className="text-center text-slate-500">لا توجد عهدة — الإهلاك لن يُحمّل على موظف.</td></tr>}
            {custodies.map((c: any) => (
              <tr key={c.id}><td><Link className="text-brand-600 hover:underline" to={`/hr/employees/${c.employeeId}`}>{c.employeeCode} — {c.employeeName}</Link></td><td>{date(c.effectiveFrom)} ← {c.effectiveTo ? date(c.effectiveTo) : 'مفتوح'}</td><td className="text-xs">{c.notes}</td></tr>
            ))}
          </tbody>
        </table>
        {transferHistory.length > 0 && (
          <div className="border-t border-slate-200 dark:border-slate-800 p-3 bg-slate-50/50 dark:bg-slate-900/30">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-2">تاريخ التنقلات المباشرة:</div>
            <div className="space-y-1.5 text-xs">
              {transferHistory.map((tr: any) => (
                <div key={tr.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white dark:bg-slate-900 px-3 py-1.5 border border-slate-200/80 dark:border-slate-800">
                  <div>
                    <span className="font-mono text-slate-500 me-2">{date(tr.transferDate)}</span>
                    <span className="font-semibold">{tr.fromEmployeeName}</span> ← <span className="font-bold text-indigo-700 dark:text-indigo-300">{tr.toEmployeeName}</span>
                    {tr.toCostCenterName && <span className="ms-2 text-[11px] text-slate-500">({tr.toCostCenterName})</span>}
                  </div>
                  <div className="text-[11px] text-slate-500">{tr.condition || tr.notes || 'تسليم واستلام'}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Wrench className="size-4 text-amber-600" />
            <h3 className="font-semibold">سجل الصيانة الوقائية والإصلاحات</h3>
            <Badge color="amber">إجمالي الصيانة: {money(a.totalMaintenanceCostBase || 0)} {base}</Badge>
          </div>
          {a.status !== 'DISPOSED' && (
            <button type="button" className="btn-primary h-8 text-xs flex items-center gap-1" onClick={() => setModal('maintenance')}>
              <Wrench className="size-3.5" /> تسجيل صيانة
            </button>
          )}
        </div>
        <table className="table">
          <thead><tr><th>التاريخ</th><th>النوع</th><th>الجهة / المورد</th><th>البيان</th><th>الصيانة القادمة</th><th>التكلفة ({base})</th><th>القيد</th><th /></tr></thead>
          <tbody>
            {maintenanceLogs.length === 0 && <tr><td colSpan={8} className="text-center text-slate-500 py-6">لا توجد سجلات صيانة مسجلة لهذا الأصل بعد.</td></tr>}
            {maintenanceLogs.map((m: any) => (
              <tr key={m.id}>
                <td className="num">{date(m.date)}</td>
                <td><Badge color={m.kind === 'REPAIR' ? 'amber' : 'blue'}>{m.kind === 'PREVENTIVE' ? 'وقائية دورية' : m.kind === 'REPAIR' ? 'إصلاح عطل' : m.kind === 'UPGRADE' ? 'ترقية وتطوير' : 'فحص فني'}</Badge></td>
                <td>{m.vendorName || '—'}</td>
                <td className="text-xs">{m.description}</td>
                <td className="num text-xs">{m.nextDueDate ? date(m.nextDueDate) : '—'}</td>
                <td className="num font-bold">{money(m.costBase)}</td>
                <td><JournalLinkBadge entryId={m.journalEntryId} entryNo={m.journalEntryNo} compact /></td>
                <td className="text-end">
                  <button type="button" className="btn-ghost h-7 px-2 text-rose-600" title="حذف سجل الصيانة وعكس القيد" onClick={() => setDelMaintLog(m)}>
                    <Trash2 className="size-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="card overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800">جدول الإهلاك</div>
        <div className="max-h-96 overflow-y-auto">
          <table className="table">
            <thead><tr><th>الشهر</th><th>القسط</th><th>المجمع</th><th>القيمة الدفترية</th><th>الحالة</th></tr></thead>
            <tbody>
              {schedule.map((r: any) => (
                <tr key={r.month}><td>{r.month.slice(0, 7)}</td><td className="num">{money(r.amount ?? r.amountBase)}</td><td className="num">{money(r.accumulated ?? r.accumulatedBase)}</td><td className="num">{money(r.netBookValue ?? r.netBookValueBase)}</td><td>{r.posted ? <Badge color="green">مرحّل #{r.runNo}</Badge> : <Badge>مجدول</Badge>}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <FormModal open={modal === 'activate'} title="تفعيل الأصل" onClose={() => setModal(null)} onSubmit={post('/activate')} initial={{ funding: 'BANK', entryDate: a.purchaseDate }}
        note="التفعيل يُنشئ قيد الاقتناء تلقائيًا من قاعدة الترحيل ASSET.ACQUISITION ويجمّد البيانات المالية للأصل."
        fields={[
          { name: 'funding', label: 'التمويل', type: 'select', required: true, options: [{ value: 'BANK', label: 'مدفوع من بنك/صندوق' }, { value: 'NONE', label: 'مُسجّل مسبقًا (رصيد افتتاحي / فاتورة مورد)' }] },
          { name: 'bankAccountId', label: 'البنك / الصندوق', type: 'ref', ref: REF.bank },
          { name: 'entryDate', label: 'تاريخ القيد', type: 'date' },
          { name: 'reason', label: 'السبب (عند عدم إنشاء قيد)', type: 'textarea' },
        ]} />
      <FormModal open={modal === 'assign'} title="إسناد العهدة" onClose={() => setModal(null)} onSubmit={post('/custody')} initial={{ effectiveFrom: today() }}
        note="بإسناد عهدة جديدة تنتهي العهدة السابقة تلقائيًا في اليوم السابق. الإهلاك يُحمّل على الموظف بعدد أيام العهدة."
        fields={[{ name: 'employeeId', label: 'الموظف', type: 'ref', ref: REF.employee, required: true }, { name: 'effectiveFrom', label: 'من تاريخ', type: 'date', required: true }, { name: 'notes', label: 'ملاحظات', type: 'textarea' }]} />
      <FormModal open={modal === 'return'} title="استرجاع العهدة" onClose={() => setModal(null)} onSubmit={post('/custody/return')} initial={{ effectiveTo: today() }}
        fields={[{ name: 'effectiveTo', label: 'آخر يوم في العهدة', type: 'date', required: true }]} />
      <FormModal open={modal === 'dispose'} title="استبعاد الأصل" onClose={() => setModal(null)} onSubmit={post('/dispose')} initial={{ disposalDate: today(), proceedsBase: '0' }}
        note="يجب ترحيل الإهلاك حتى شهر الاستبعاد. القيد يُظهر ربح/خسارة الاستبعاد = المتحصل − القيمة الدفترية."
        fields={[
          { name: 'disposalDate', label: 'تاريخ الاستبعاد', type: 'date', required: true },
          { name: 'proceedsBase', label: `المتحصل (${base})`, type: 'decimal', required: true },
          { name: 'bankAccountId', label: 'البنك / الصندوق', type: 'ref', ref: REF.bank },
          { name: 'reason', label: 'السبب', type: 'textarea', required: true },
        ]} />
      <FormModal open={modal === 'transfer'} title="نقل عهدة الأصل وتحديث مركز التكلفة" onClose={() => setModal(null)} onSubmit={post('/transfer')} initial={{ transferDate: today(), costCenterId: a.costCenterId || '', branchId: a.branchId || '', condition: 'ممتازة' }}
        note="تُغلق العهدة الحالية تلقائياً وتُفتح للموظف الجديد مع تحديث مركز التكلفة وفرع الأصل."
        fields={[
          { name: 'employeeId', label: 'الموظف المستلم الجديد (اتركه فارغاً للإرجاع للمستودع)', type: 'ref', ref: REF.employee },
          { name: 'transferDate', label: 'تاريخ النقل والتسليم', type: 'date', required: true },
          { name: 'costCenterId', label: 'مركز التكلفة الجديد', type: 'ref', ref: REF.costCenter },
          { name: 'branchId', label: 'الفرع الجديد', type: 'ref', ref: REF.branch },
          { name: 'condition', label: 'حالة الأصل عند الاستلام', type: 'text' },
          { name: 'notes', label: 'ملاحظات التسليم', type: 'textarea' },
        ]} />
      <FormModal open={modal === 'maintenance'} title="تسجيل عملية صيانة وفحص فني للأصل" onClose={() => setModal(null)} onSubmit={post('/maintenance')} initial={{ date: today(), kind: 'PREVENTIVE', costBase: '0', costCenterId: a.costCenterId || '' }}
        note="عند إدخال تكلفة أكبر من صفر يتم إنشاء قيد مصروف صيانة آلي في الأستاذ العام ومركز التكلفة."
        fields={[
          { name: 'date', label: 'تاريخ الصيانة', type: 'date', required: true },
          { name: 'kind', label: 'نوع الصيانة', type: 'select', required: true, options: [{ value: 'PREVENTIVE', label: 'صيانة وقائية دورية' }, { value: 'REPAIR', label: 'إصلاح عطل' }, { value: 'UPGRADE', label: 'ترقية / قطع غيار' }, { value: 'INSPECTION', label: 'فحص ومعايرة' }] },
          { name: 'vendorName', label: 'مركز الصيانة / المورد', type: 'text' },
          { name: 'costBase', label: `التكلفة (${base})`, type: 'decimal', required: true },
          { name: 'bankAccountId', label: 'حساب السداد (عند وجود تكلفة)', type: 'ref', ref: REF.bank },
          { name: 'costCenterId', label: 'مركز التكلفة المحمّل عليه', type: 'ref', ref: REF.costCenter },
          { name: 'nextDueDate', label: 'موعد الصيانة الدورية القادم (للتنبيه)', type: 'date' },
          { name: 'description', label: 'وصف أعمال الصيانة', type: 'textarea', required: true },
        ]} />
      <ConfirmDialog
        open={!!delMaintLog}
        title="حذف سجل صيانة وعكس القيد"
        message={delMaintLog ? `هل تريد حذف سجل الصيانة (${delMaintLog.description}) وعكس قيده المحاسبي إن وجد؟` : ''}
        onClose={() => setDelMaintLog(null)}
        onConfirm={async () => {
          if (!delMaintLog) return;
          try {
            const next = await api.del(`/assets/${id}/maintenance/${delMaintLog.id}`);
            refresh(next);
            toast.success('تم حذف سجل الصيانة وعكس قيده بنجاح');
          } catch (err) {
            toast.error(err);
          } finally {
            setDelMaintLog(null);
          }
        }}
      />
      <AssetQrModal asset={qrOpen ? a : null} onClose={() => setQrOpen(false)} base={base} />
      <ConfirmDialog
        open={confirmDelDetail}
        title="حذف مسودة الأصل"
        message={`هل أنت متأكد من حذف الأصل ${a.assetNo} — ${a.name}؟`}
        busy={del.isPending}
        onClose={() => setConfirmDelDetail(false)}
        onConfirm={() => {
          setConfirmDelDetail(false);
          del.mutate();
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ depreciation runs
export function DepreciationPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const base = useBaseCurrency();
  const [periodId, setPeriodId] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [confirmRunOpen, setConfirmRunOpen] = useState(false);
  const [view, setView] = useState<string | null>(null);
  const preview = useQuery({ queryKey: ['dep-preview', periodId], enabled: !!periodId, queryFn: () => api.get<any>('/depreciation-runs/preview', { periodId }) });
  const runs = useQuery({ queryKey: ['dep-runs'], queryFn: () => api.get<Page<any>>('/depreciation-runs', { pageSize: 50 }) });
  const detail = useQuery({ queryKey: ['dep-run', view], enabled: !!view, queryFn: () => api.get<any>(`/depreciation-runs/${view}`) });
  const done = () => { qc.invalidateQueries({ queryKey: ['dep-preview'] }); qc.invalidateQueries({ queryKey: ['dep-runs'] }); qc.invalidateQueries({ queryKey: ['/assets'] }); };
  const run = useMutation({ mutationFn: () => api.post<any>('/depreciation-runs', { periodId }), onSuccess: (r) => { toast.success('تم ترحيل الإهلاك'); done(); setView(r.id); }, onError: (e) => toast.error(e) });

  const runList = Array.isArray(runs.data) ? runs.data : (runs.data?.data ?? []);

  const handleExportPreview = () => {
    if (!preview.data?.lines?.length) return;
    downloadCsv(`depreciation-preview-${periodId || today()}.csv`, [
      ['رقم الأصل', 'اسم الأصل', 'الشهر', 'الموظف المسؤول', 'أيام العهدة', 'قسط الإهلاك بالعملة الأساسية'],
      ...preview.data.lines.map((l: any) => [
        l.assetNo, l.assetName, l.month?.slice(0, 7) || '', l.employeeName || (l.employeeId ? 'موظف' : 'بدون عهدة'), l.days, l.amountBase,
      ]),
    ]);
    toast.success('تم تصدير معاينة الإهلاك إلى CSV بنجاح');
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="تشغيل الإهلاك الشهري"
        subtitle="يرحّل أقساط الإهلاك المستحقة حتى نهاية الفترة (بما فيها المتأخر) في قيد واحد، موزعة على الموظفين حسب أيام العهدة."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title="سجل تشغيلات الإهلاك الشهري للأصول الثابتة"
              columns={[
                { key: 'runNo', header: 'رقم التشغيل', width: 16 },
                { key: 'periodName', header: 'الفترة المالية', width: 18 },
                { key: 'assetCount', header: 'عدد الأصول', width: 12, type: 'number', isTotal: true },
                { key: 'totalAmountBase', header: 'إجمالي الإهلاك', width: 16, type: 'currency', isTotal: true },
                { key: 'journalEntryNo', header: 'رقم القيد المحاسبي', width: 16 },
                { key: 'status', header: 'الحالة', width: 12 },
              ]}
              data={runList}
            />
          </div>
        }
      />
      <div className="card p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="الفترة"><PeriodSelect value={periodId} onChange={setPeriodId} /></Field>
            <button className="btn-primary" disabled={!preview.data || !!preview.data.existingRunId || preview.data.lines.length === 0 || run.isPending} onClick={() => setConfirmRunOpen(true)}>
              <Play className="size-4" /> ترحيل الإهلاك
            </button>
          </div>
          {preview.data?.lines && preview.data.lines.length > 0 && (
            <button className="btn-secondary text-xs flex items-center gap-1.5" onClick={handleExportPreview}>
              <Download className="size-3.5" /> تصدير معاينة الإهلاك (CSV)
            </button>
          )}
        </div>
        {preview.data && (
          <div className="mt-4">
            {preview.data.existingRunId && <p className="mb-2 text-sm text-amber-600">تم تشغيل الإهلاك لهذه الفترة مسبقًا. ألغِ التشغيل السابق لإعادة التشغيل.</p>}
            {preview.data.lines.length === 0 ? <p className="text-sm text-slate-500">لا يوجد إهلاك مستحق لهذه الفترة.</p> : (
              <>
                <p className="mb-2 text-sm">معاينة: <b>{preview.data.assetCount}</b> أصل — الإجمالي <b className="num">{money(preview.data.totalAmountBase)}</b> {base}</p>
                <div className="max-h-72 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800">
                  <table className="table">
                    <thead><tr><th>الأصل</th><th>الشهر</th><th>الموظف</th><th>أيام</th><th>المبلغ</th></tr></thead>
                    <tbody>
                      {preview.data.lines.map((l: any, i: number) => (
                        <tr key={i}><td>{l.assetNo} — {l.assetName}</td><td>{l.month.slice(0, 7)}</td><td>{l.employeeName ? `✓ ${l.employeeName}` : l.employeeId ? '✓ موظف' : <span className="text-slate-400">بدون عهدة</span>}</td><td className="num">{l.days}</td><td className="num">{money(l.amountBase)}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>
      <div className="card overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-2.5 font-semibold dark:border-slate-800">التشغيلات السابقة</div>
        {runs.isLoading ? <Loading /> : runList.length === 0 ? <EmptyState text="لم يتم تشغيل الإهلاك بعد." /> : (
          <table className="table">
            <thead><tr><th>#</th><th>الفترة</th><th>الأصول</th><th>الإجمالي</th><th>القيد</th><th>الحالة</th><th /></tr></thead>
            <tbody>
              {runList.map((r: any) => (
                <tr key={r.id}>
                  <td className="num">{r.runNo}</td><td>{r.periodName}</td><td className="num">{r.assetCount}</td><td className="num">{money(r.totalAmountBase)}</td>
                  <td><JournalLinkBadge entryId={r.journalEntryId} entryNo={r.journalEntryNo} compact /></td>
                  <td><Badge color={RUN_STATUS[r.status]?.color}>{RUN_STATUS[r.status]?.label ?? r.status}</Badge>{r.cancelReason && <div className="text-xs text-slate-500">{r.cancelReason}</div>}</td>
                  <td><div className="flex justify-end gap-1"><button className="btn-ghost h-7 px-2" onClick={() => setView(r.id)}>تفاصيل</button>{r.status === 'POSTED' && <button className="btn-ghost h-7 px-2 text-rose-600" onClick={() => setCancelId(r.id)}>إلغاء</button>}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {view && detail.data && (
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-slate-800"><h3 className="font-semibold">تشغيل #{detail.data.runNo} — {detail.data.periodName}</h3><button className="btn-ghost h-7" onClick={() => setView(null)}>إغلاق</button></div>
          <table className="table">
            <thead><tr><th>الأصل</th><th>الشهر</th><th>الموظف</th><th>أيام</th><th>المبلغ</th><th>القيمة الدفترية</th></tr></thead>
            <tbody>{(detail.data.lines ?? []).map((l: any) => <tr key={l.id}><td>{l.assetNo} — {l.assetName}</td><td>{l.month?.slice(0, 7) ?? '—'}</td><td>{l.employeeName ?? '—'}</td><td className="num">{l.days}</td><td className="num">{money(l.amountBase)}</td><td className="num">{money(l.netBookValueBase)}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <ReasonDialog open={!!cancelId} danger title="إلغاء تشغيل الإهلاك" confirmText="إلغاء التشغيل" onClose={() => setCancelId(null)}
        extra={<p className="mb-3 text-sm text-slate-500">يُعكس قيد الإهلاك بقيد عكسي (لا يُحذف) ويمكن إعادة التشغيل بعد التصحيح.</p>}
        onConfirm={async (reason) => { try { await api.post(`/depreciation-runs/${cancelId}/cancel`, { reason }); toast.success('تم الإلغاء'); setCancelId(null); done(); } catch (e) { toast.error(e); } }} />
      <ConfirmDialog
        open={confirmRunOpen}
        title="ترحيل قسط الإهلاك الشهري"
        message={`هل تريد ترحيل تشغيل الإهلاك لهذه الفترة وتوليد القيد المحاسبي التلقائي؟ (${preview.data?.assetCount ?? 0} أصل — ${money(preview.data?.totalAmountBase ?? 0)} ${base})`}
        confirmText="تأكيد الترحيل"
        danger={false}
        busy={run.isPending}
        onClose={() => setConfirmRunOpen(false)}
        onConfirm={() => {
          setConfirmRunOpen(false);
          run.mutate();
        }}
      />
    </div>
  );
}
