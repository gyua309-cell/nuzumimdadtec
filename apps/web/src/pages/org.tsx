import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Building2, CalendarDays, Download, FolderTree, Globe, History, Network, Percent, Plus, RotateCcw, Save, Search, Trash2, Upload, Database } from 'lucide-react';
import { api } from '../lib/api';
import { ExportMenu } from '../components/ExportMenu';
import { ExportEngine } from '../engine/export-engine';
import { useAuth } from '../lib/auth';
import { saveStoredCompany } from '../lib/storage-company';
import { exportAllErpData, importAllErpData, resetSystemToZero } from '../lib/local-store';
import { date, dateTime, money, today } from '../lib/format';
import { ActiveBadge, cleanPayload, CrudPage, EntityForm, FieldDef, fieldErrors, validateFormFields } from '../components/CrudPage';
import { FormModal, REF } from '../components/forms';
import { RowActionBar } from '../components/RowActionBar';
import { Badge, ConfirmDialog, Drawer, EmptyState, ErrorState, Field, Loading, Modal, PageHeader, Spinner, Stat, useToast } from '../components/ui';

const nameOf = (r: any) => `${r.code} — ${r.nameAr ?? r.name ?? r.titleAr}`;

// ------------------------------------------------------------------ company
const companyFields: FieldDef[] = [
  { name: 'nameAr', label: 'الاسم بالعربية', type: 'text', required: true, autoFocus: true, section: 'هوية المنشأة', sectionIcon: <Building2 className="size-4" /> },
  { name: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true, section: 'هوية المنشأة' },
  { name: 'legalName', label: 'الاسم القانوني الكامل', type: 'text', section: 'هوية المنشأة' },
  { name: 'taxNumber', label: 'الرقم الضريبي (VAT)', type: 'text', ltr: true, section: 'البيانات القانونية والضريبية' },
  { name: 'commercialReg', label: 'السجل التجاري', type: 'text', ltr: true, section: 'البيانات القانونية والضريبية' },
  { name: 'countryCode', label: 'رمز الدولة', type: 'text', ltr: true, section: 'الإعدادات الإقليمية والعملة والعنوان', sectionIcon: <Globe className="size-4" /> },
  { name: 'timezone', label: 'المنطقة الزمنية', type: 'text', ltr: true, section: 'الإعدادات الإقليمية والعملة والعنوان' },
  { name: 'baseCurrency', label: 'العملة الأساسية (SAR)', type: 'text', ltr: true, section: 'الإعدادات الإقليمية والعملة والعنوان' },
  { name: 'address', label: 'العنوان الوطني / المقر الرئيسي', type: 'textarea', section: 'الإعدادات الإقليمية والعملة والعنوان' },
];

export function CompanyPage() {
  const toast = useToast();
  const { reload } = useAuth();
  const qc = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const q = useQuery({ queryKey: ['company'], queryFn: () => api.get<any>('/companies/current') });
  const [form, setForm] = useState<Record<string, any> | null>(null);
  const save = useMutation({
    mutationFn: async () => {
      const cleaned = cleanPayload(companyFields, form!, true);
      const payload = {
        ...q.data,
        ...form,
        ...cleaned,
        rowVersion: (q.data?.rowVersion ?? 1) + 1,
      };
      saveStoredCompany(payload);
      return api.patch('/companies/current', payload);
    },
    onSuccess: async () => {
      toast.success('تم حفظ بيانات الشركة بنجاح وتحديث كافة الأنظمة');
      setForm(null);
      qc.invalidateQueries({ queryKey: ['company'] });
      await reload();
    },
    onError: (e) => toast.error(e),
  });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  const c = q.data;
  return (
    <div className="space-y-6">
      <div>
        <PageHeader title="بيانات الشركة والترخيص" actions={<button className="btn-primary" onClick={() => setForm({ ...c })}>تعديل بيانات الشركة</button>} />
        <div className="card grid grid-cols-2 gap-4 p-5 md:grid-cols-3">
          {[
            ['الرمز', c.code], ['الاسم بالعربية', c.nameAr], ['الاسم بالإنجليزية', c.nameEn], ['الاسم القانوني', c.legalName],
            ['الرقم الضريبي', c.taxNumber], ['السجل التجاري', c.commercialReg], ['الدولة', c.countryCode], ['المنطقة الزمنية', c.timezone],
            ['العملة الأساسية', c.baseCurrency], ['شهر بداية السنة المالية', c.fiscalYearStartMonth], ['العنوان', c.address],
          ].map(([k, v]) => (
            <div key={k as string}>
              <div className="text-xs text-slate-500">{k}</div>
              <div className="mt-0.5 font-medium">{v ?? '—'}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="card p-5 border border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
          <Database className="size-5 text-brand-600" />
          <div>
            <h3 className="font-semibold text-sm">أدوات إدارة وتأمين بيانات المنظومة</h3>
            <p className="text-xs text-slate-500">حفظ نسخة احتياطية من مدخلاتك الحقيقية، استعادتها بأي وقت، وتصفير البيانات الوهمية لبدء التشغيل الفعلي.</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-4">
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 flex flex-col justify-between">
            <div>
              <div className="font-semibold text-xs text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Download className="size-4 text-emerald-600" />
                تصدير نسخة احتياطية كاملة (JSON)
              </div>
              <p className="text-xs text-slate-500 mt-1">تنزيل ملف يحتوي كافة الموظفين، الفروع، الفواتير، والقيود لحفظها بأمان على جهازك.</p>
            </div>
            <button
              className="btn-secondary text-xs mt-3 w-full flex items-center justify-center gap-1.5"
              onClick={() => {
                exportAllErpData();
                toast.success('تم تصدير النسخة الاحتياطية بنجاح');
              }}
            >
              <Download className="size-3.5" /> تحميل النسخة الاحتياطية
            </button>
          </div>

          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 flex flex-col justify-between">
            <div>
              <div className="font-semibold text-xs text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Upload className="size-4 text-blue-600" />
                استعادة نسخة احتياطية من ملف
              </div>
              <p className="text-xs text-slate-500 mt-1">استيراد ملف النسخة الاحتياطية السابقة واسترجاع كافة البيانات المدخلة بضغطة واحدة.</p>
            </div>
            <div>
              <input
                type="file"
                ref={fileInputRef}
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = async (ev) => {
                    const content = ev.target?.result as string;
                    const res = importAllErpData(content);
                    if (res.success) {
                      toast.success(res.message);
                      qc.invalidateQueries();
                      await reload();
                    } else {
                      toast.error(res.message);
                    }
                  };
                  reader.readAsText(file);
                }}
              />
              <button
                className="btn-secondary text-xs mt-3 w-full flex items-center justify-center gap-1.5"
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="size-3.5" /> اختيار ملف الاستعادة
              </button>
            </div>
          </div>

          <div className="p-3.5 rounded-xl border border-rose-200 dark:border-rose-950 bg-rose-50/30 dark:bg-rose-950/20 flex flex-col justify-between">
            <div>
              <div className="font-semibold text-xs text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                <RotateCcw className="size-4 text-rose-600" />
                تصفير وتهيئة النظام لبدء العمل الفعلي
              </div>
              <p className="text-xs text-slate-500 mt-1">إزالة أي بيانات وهمية أو اختبارية من الذاكرة والبدء بجداول فارغة 100% مع الحفاظ على ترخيص الشركة.</p>
            </div>
            <button
              className="btn-ghost border border-rose-300 text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:text-rose-300 text-xs mt-3 w-full flex items-center justify-center gap-1.5"
              onClick={async () => {
                if (confirm('تأكيد: هل ترغب في تصفير أي بيانات وهمية/اختبارية والبدء ببيانات فارغة وجداول نظيفة؟ لن يتأثر اسم الشركة والترخيص.')) {
                  resetSystemToZero();
                  toast.success('تم تصفير النظام وتهيئته بنجاح. كافة الشاشات فارغة وجاهزة لإدخال بياناتك الحقيقية.');
                  qc.invalidateQueries();
                  await reload();
                }
              }}
            >
              <RotateCcw className="size-3.5" /> تصفير وبدء التشغيل الفعلي
            </button>
          </div>
        </div>
      </div>
      <Modal
        open={!!form}
        onClose={() => setForm(null)}
        size="xl"
        dirty={Boolean(form && c && JSON.stringify(form) !== JSON.stringify(c))}
        saving={save.isPending}
        onSaveShortcut={() => {
          if (!form || save.isPending) return;
          const errs = validateFormFields(companyFields, form, true);
          if (Object.keys(errs).length > 0) {
            toast.error('يرجى التحقق من الحقول الإلزامية');
            return;
          }
          save.mutate();
        }}
        title="تعديل بيانات وهوية المنشأة والترخيص"
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => setForm(null)}>إلغاء</button>
            <button type="button" className="btn-primary flex items-center gap-1.5" disabled={save.isPending} onClick={() => {
              if (!form || save.isPending) return;
              const errs = validateFormFields(companyFields, form, true);
              if (Object.keys(errs).length > 0) {
                toast.error('يرجى التحقق من الحقول الإلزامية');
                return;
              }
              save.mutate();
            }}>
              {save.isPending ? <Spinner /> : <Save className="size-3.5" />} حفظ التعديلات وتحديث المنظومة
            </button>
          </>
        }
      >
        {form && (
          <div className="space-y-4">
            <div className="p-3.5 bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900/40 rounded-xl text-xs text-blue-800 dark:text-blue-300 flex items-center gap-2">
              <span className="font-bold">ملاحظة نظامية:</span>
              <span>تعديلات اسم الشركة والرقم الضريبي والشعار تنعكس فورياً وبشكل دائم على الهوية البصرية، الفواتير، التقارير المالية، والطباعة الملكية A4.</span>
            </div>
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                {form.logoDataUrl ? (
                  <img
                    src={form.logoDataUrl}
                    alt="شعار المنشأة"
                    className="size-14 rounded-xl object-contain border border-slate-300 dark:border-slate-700 bg-white p-1 shadow-xs"
                  />
                ) : (
                  <div className="size-14 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 flex items-center justify-center font-black text-indigo-700 text-lg">
                    إ
                  </div>
                )}
                <div className="text-xs">
                  <div className="font-bold text-slate-900 dark:text-white">الشعار الرسمي للمنشأة (Company Logo)</div>
                  <div className="text-slate-500 mt-0.5">يظهر تلقائياً في ترويسة الطباعة الملكية ومعاينة A4 وملفات PDF المصدرة.</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="company-logo-upload"
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    if (file.size > 400_000) {
                      toast.error('يرجى اختيار صورة شعار بحجم أقل من 400 كيلوبايت لضمان سرعة الطباعة والتخزين');
                      return;
                    }
                    const reader = new FileReader();
                    reader.onload = () => {
                      const dataUrl = String(reader.result || '');
                      setForm((prev) => (prev ? { ...prev, logoDataUrl: dataUrl } : prev));
                    };
                    reader.readAsDataURL(file);
                  }}
                />
                <label htmlFor="company-logo-upload" className="btn-secondary text-xs cursor-pointer inline-flex items-center gap-1.5">
                  <Upload className="size-3.5" /> رفع شعار جديد
                </label>
                {form.logoDataUrl && (
                  <button
                    type="button"
                    className="btn-ghost text-xs text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1"
                    onClick={() => setForm((prev) => (prev ? { ...prev, logoDataUrl: '' } : prev))}
                  >
                    <Trash2 className="size-3.5" /> إزالة الشعار
                  </button>
                )}
              </div>
            </div>
            <EntityForm fields={companyFields} value={form} onChange={setForm} />
          </div>
        )}
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ master data
export const BranchesPage = () => (
  <CrudPage
    title="الفروع والشركات التابعة" path="/branches" entityLabel="فرع"
    columns={[
      { key: 'code', label: 'الرمز' },
      { key: 'nameAr', label: 'الاسم' },
      { key: 'countryCode', label: 'الدولة', render: (r) => r.countryCode === 'SA' ? 'المملكة العربية السعودية' : r.countryCode === 'EG' ? 'جمهورية مصر العربية' : (r.countryCode ?? 'SA') },
      { key: 'functionalCurrency', label: 'العملة الوظيفية', render: (r) => <Badge color={r.functionalCurrency === 'SAR' ? 'blue' : r.functionalCurrency === 'EGP' ? 'cyan' : 'slate'}>{r.functionalCurrency ?? 'SAR'}</Badge> },
      { key: 'documentSequencePrefix', label: 'بادئة الترقيم' },
      { key: 'taxNumber', label: 'الرقم الضريبي' },
      { key: 'address', label: 'العنوان' },
      { key: 'isActive', label: 'الحالة', render: (r) => <ActiveBadge v={r.isActive} /> }
    ]}
    fields={[
      { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true },
      { name: 'nameAr', label: 'الاسم بالعربية', type: 'text', required: true },
      { name: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true },
      { name: 'countryCode', label: 'الدولة', type: 'select', options: [{ value: 'SA', label: 'المملكة العربية السعودية (SA)' }, { value: 'EG', label: 'جمهورية مصر العربية (EG)' }], required: true, default: 'SA' },
      { name: 'functionalCurrency', label: 'العملة الوظيفية', type: 'select', options: [{ value: 'SAR', label: 'ريال سعودي (SAR - عملة الأساس)' }, { value: 'EGP', label: 'جنيه مصري (EGP)' }, { value: 'USD', label: 'دولار أمريكي (USD)' }], required: true, default: 'SAR' },
      { name: 'documentSequencePrefix', label: 'بادئة ترقيم الوثائق (مثال: RUH- / CAI-)', type: 'text', ltr: true },
      { name: 'taxNumber', label: 'الرقم الضريبي للفرع', type: 'text', ltr: true },
      { name: 'isActive', label: 'نشط', type: 'bool', default: true },
      { name: 'address', label: 'العنوان', type: 'textarea' },
    ]}
  />
);

const CC_TYPES = [{ value: 'DIRECT', label: 'مباشر (إيرادي/مشروعي)' }, { value: 'INDIRECT', label: 'غير مباشر (تشغيلي)' }, { value: 'ADMIN', label: 'إداري وعمومي' }];

export function CostCentersPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [viewMode, setViewMode] = useState<'tree' | 'table'>('tree');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<any | null>(null);
  const [delTarget, setDelTarget] = useState<any | null>(null);

  const centersQ = useQuery({
    queryKey: ['/cost-centers'],
    queryFn: () => api.get<any>('/cost-centers', { pageSize: 500 }),
  });

  const analyticsQ = useQuery({
    queryKey: ['cost-centers-live-summary'],
    queryFn: () => api.get<any>('/reports/cost-centers'),
  });

  const rawList: any[] = useMemo(() => {
    const raw = centersQ.data;
    return Array.isArray(raw) ? raw : (raw?.data ?? []);
  }, [centersQ.data]);

  const metricsMap = useMemo(() => {
    const rows: any[] = analyticsQ.data?.hierarchy || [];
    return new Map<string, any>(rows.map((r) => [r.id, r]));
  }, [analyticsQ.data]);

  const orderedTree = useMemo(() => {
    const byParent = new Map<string | null, any[]>();
    for (const c of rawList) {
      const pid = c.parentId || null;
      const arr = byParent.get(pid) || [];
      arr.push(c);
      byParent.set(pid, arr);
    }
    const result: Array<{ row: any; depth: number; childrenCount: number }> = [];
    const visited = new Set<string>();
    const walk = (pid: string | null, depth: number) => {
      const children = (byParent.get(pid) || []).sort((a, b) => String(a.code).localeCompare(String(b.code)));
      for (const ch of children) {
        if (visited.has(ch.id)) continue;
        visited.add(ch.id);
        const kids = byParent.get(ch.id) || [];
        result.push({ row: ch, depth, childrenCount: kids.length });
        walk(ch.id, depth + 1);
      }
    };
    walk(null, 0);
    // Any orphan parent references appended safely at root depth
    for (const c of rawList) {
      if (!visited.has(c.id)) {
        result.push({ row: c, depth: 0, childrenCount: (byParent.get(c.id) || []).length });
      }
    }
    return result;
  }, [rawList]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orderedTree.filter(({ row }) => {
      if (typeFilter && row.ccType !== typeFilter) return false;
      if (!q) return true;
      return (
        String(row.code || '').toLowerCase().includes(q) ||
        String(row.nameAr || '').toLowerCase().includes(q) ||
        String(row.nameEn || '').toLowerCase().includes(q)
      );
    });
  }, [orderedTree, search, typeFilter]);

  const kpis = useMemo(() => {
    const postingCount = rawList.filter((r) => r.isPosting).length;
    const totalAnnualBudget = rawList.reduce((acc, r) => {
      const ann = Number(r.annualBudget || 0);
      const mon = Number(r.monthlyBudget || 0);
      return acc + (ann > 0 ? ann : mon * 12);
    }, 0);
    const totalActualCost = Number(analyticsQ.data?.summary?.totalCost || 0);
    const overBudgetCount = rawList.filter((r) => Boolean(metricsMap.get(r.id)?.isOverBudget)).length;
    return { postingCount, totalAnnualBudget, totalActualCost, overBudgetCount };
  }, [rawList, analyticsQ.data, metricsMap]);

  const fields: FieldDef[] = useMemo(
    () => [
      { name: 'code', label: 'رمز مركز التكلفة *', type: 'text', required: true, ltr: true, autoFocus: true },
      { name: 'nameAr', label: 'اسم المركز بالعربية *', type: 'text', required: true },
      { name: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true },
      { name: 'parentId', label: 'مركز التكلفة الأب', type: 'ref', ref: REF.costCenter },
      { name: 'ccType', label: 'تصنيف المركز *', type: 'select', options: CC_TYPES, required: true, default: 'DIRECT' },
      { name: 'monthlyBudget', label: 'الموازنة الشهرية المعتمدة (SAR)', type: 'decimal', min: 0, default: '0' },
      { name: 'annualBudget', label: 'الموازنة السنوية المعتمدة (SAR)', type: 'decimal', min: 0, default: '0' },
      { name: 'linkedDepartmentId', label: 'القسم المرتبط', type: 'ref', ref: REF.department },
      { name: 'linkedProjectId', label: 'المشروع المرتبط', type: 'ref', ref: REF.project },
      { name: 'managerEmployeeId', label: 'المسؤول عن المركز', type: 'ref', ref: REF.employee },
      { name: 'isPosting', label: 'مركز تحليلي يقبل الترحيل (وليس تجميعي فقط)', type: 'bool', default: true },
      { name: 'isActive', label: 'نشط ومفعل', type: 'bool', default: true },
      { name: 'notes', label: 'ملاحظات وضوابط الصرف', type: 'textarea' },
    ],
    [],
  );

  const openCreate = (parentId?: string) => {
    setEditing(parentId ? { parentId, isPosting: true, isActive: true, ccType: 'DIRECT' } : null);
    setModalOpen(true);
  };

  if (centersQ.isLoading && !centersQ.data) return <Loading />;
  if (centersQ.error) return <ErrorState error={centersQ.error} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="إدارة شجرة وموازنات مراكز التكلفة"
        subtitle="الهيكل الهرمي لمراكز التكلفة وربطها بالمشاريع والأقسام والموظفين مع متابعة الموازنات التقديرية مقابل الصرف الفعلي لحظياً."
        icon={Network}
        badge={<Badge color="blue">{rawList.length} مركز تكلفة</Badge>}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link to="/reports/cost-centers" className="btn-secondary text-xs flex items-center gap-1.5">
              تقرير الأرباح والخسائر التفصيلي <ArrowUpRight className="size-3.5" />
            </Link>
            <ExportMenu
              title="دليل مراكز التكلفة والموازنات والأرصدة الفعلية"
              filename={`cost-centers-${today()}`}
              columns={[
                { key: 'code', header: 'الرمز', width: 14 },
                { key: 'nameAr', header: 'اسم المركز', width: 28 },
                { key: 'ccTypeLabel', header: 'النوع', width: 16 },
                { key: 'annualBudget', header: 'الموازنة السنوية', width: 16, type: 'currency', isTotal: true },
                { key: 'actualCost', header: 'التكلفة الفعلية', width: 16, type: 'currency', isTotal: true },
                { key: 'actualRevenue', header: 'الإيراد الفعلي', width: 16, type: 'currency', isTotal: true },
                { key: 'netContribution', header: 'صافي المساهمة', width: 16, type: 'currency', isTotal: true },
              ]}
              data={filteredRows.map(({ row }) => {
                const m = metricsMap.get(row.id);
                return {
                  code: row.code,
                  nameAr: row.nameAr,
                  ccTypeLabel: CC_TYPES.find((t) => t.value === row.ccType)?.label || row.ccType,
                  annualBudget: Number(row.annualBudget || 0) || Number(row.monthlyBudget || 0) * 12,
                  actualCost: Number(m?.totalCost || 0),
                  actualRevenue: Number(m?.revenue || 0),
                  netContribution: Number(m?.netContribution || 0),
                };
              })}
            />
            <button type="button" className="btn-primary text-xs flex items-center gap-1.5" onClick={() => openCreate()}>
              <Plus className="size-4" /> إضافة مركز تكلفة
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="إجمالي مراكز التكلفة" value={rawList.length} hint={`${kpis.postingCount} مركز تحليلي تفصيلي`} tone="indigo" icon={FolderTree} />
        <Stat label="إجمالي الموازنات المعتمدة" value={`${money(kpis.totalAnnualBudget)} SAR`} hint="مجموع موازنات المراكز" tone="blue" icon={Building2} />
        <Stat label="إجمالي التكاليف الفعلية (P&L)" value={`${money(kpis.totalActualCost)} SAR`} hint="مُرحّلة من القيود والمشاريع والرواتب" tone="amber" icon={Network} />
        <Stat
          label="مراكز متجاوزة للموازنة"
          value={kpis.overBudgetCount}
          hint={kpis.overBudgetCount > 0 ? 'يتطلب مراجعة الانحراف' : 'جميع المراكز ضمن الموازنة'}
          tone={kpis.overBudgetCount > 0 ? 'red' : 'green'}
        />
      </div>

      <div className="card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
              <input
                className="input h-9 w-56 text-xs"
                style={{ paddingInlineStart: '2rem' }}
                placeholder="بحث برمز أو اسم المركز..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>
            <select className="input h-9 text-xs" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="">كل التصنيفات</option>
              {CC_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-800 p-1 text-xs font-bold">
            <button
              type="button"
              onClick={() => setViewMode('tree')}
              className={`rounded-lg px-3 py-1.5 transition ${viewMode === 'tree' ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-xs' : 'text-slate-600'}`}
            >
              الشجرة الهرمية
            </button>
            <button
              type="button"
              onClick={() => setViewMode('table')}
              className={`rounded-lg px-3 py-1.5 transition ${viewMode === 'table' ? 'bg-white dark:bg-slate-900 text-indigo-600 shadow-xs' : 'text-slate-600'}`}
            >
              جدول تحليلي
            </button>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <EmptyState text="لا توجد مراكز تكلفة مطابقة للبحث." />
        ) : (
          <div className="overflow-x-auto">
            <table className="table text-xs">
              <thead>
                <tr>
                  <th>المركز والهيكل</th>
                  <th>النوع</th>
                  <th>المستوى</th>
                  <th className="num">الموازنة المعتمدة</th>
                  <th className="num">التكلفة الفعلية</th>
                  <th className="num">الإيرادات</th>
                  <th className="num">استهلاك الموازنة</th>
                  <th>الحالة</th>
                  <th className="text-end">الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map(({ row: c, depth, childrenCount }) => {
                  const m = metricsMap.get(c.id);
                  const budget = Number(c.annualBudget || 0) || Number(c.monthlyBudget || 0) * 12;
                  const actCost = Number(m?.totalCost || 0);
                  const actRev = Number(m?.revenue || 0);
                  const utilPct = budget > 0 ? Math.round((actCost / budget) * 100) : 0;
                  const overBudget = budget > 0 && actCost > budget;
                  return (
                    <tr key={c.id} className={!c.isPosting || childrenCount > 0 ? 'bg-slate-50/70 dark:bg-slate-900/40 font-semibold' : ''}>
                      <td>
                        <div className="flex items-center gap-2" style={viewMode === 'tree' ? { paddingRight: `${depth * 20}px` } : undefined}>
                          {depth > 0 && viewMode === 'tree' && <span className="text-slate-400">↳</span>}
                          <span className="font-mono rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 text-[11px]">{c.code}</span>
                          <span className="font-bold text-slate-900 dark:text-white">{c.nameAr}</span>
                        </div>
                      </td>
                      <td>{CC_TYPES.find((t) => t.value === c.ccType)?.label || c.ccType}</td>
                      <td>
                        <Badge color={c.isPosting ? 'blue' : 'slate'}>
                          {c.isPosting ? 'تفصيلي مرحّل' : `تجميعي (${childrenCount})`}
                        </Badge>
                      </td>
                      <td className="num font-mono">{budget > 0 ? `${money(budget)} SAR` : '—'}</td>
                      <td className="num font-mono font-bold text-rose-700 dark:text-rose-400">{money(actCost)}</td>
                      <td className="num font-mono text-emerald-700 dark:text-emerald-400">{money(actRev)}</td>
                      <td className="num">
                        {budget > 0 ? (
                          <div className="w-28 ms-auto space-y-1">
                            <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${overBudget ? 'bg-rose-600' : utilPct >= 85 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                style={{ width: `${Math.min(100, utilPct)}%` }}
                              />
                            </div>
                            <div className={`text-[10px] font-mono font-bold ${overBudget ? 'text-rose-600' : 'text-slate-600'}`}>
                              {utilPct}% {overBudget ? '(تجاوز ⚠️)' : ''}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td><ActiveBadge v={c.isActive !== false} /></td>
                      <td className="text-end">
                        <div className="flex items-center justify-end gap-1">
                          <Link
                            to={`/reports/cost-centers?costCenterId=${c.id}`}
                            className="btn-ghost h-7 px-2 text-indigo-600 font-bold"
                            title="عرض الحركات والتحليل التفصيلي للمركز"
                          >
                            تحليل
                          </Link>
                          <button
                            type="button"
                            className="btn-ghost h-7 px-2 text-emerald-700"
                            title="إضافة مركز فرعي تحت هذا المركز"
                            onClick={() => openCreate(c.id)}
                          >
                            + فرعي
                          </button>
                          <RowActionBar
                            onPreview={() =>
                              ExportEngine.openDetailPreview({
                                title: `بطاقة مركز التكلفة: ${c.nameAr}`,
                                subtitle: `${c.code} — ${CC_TYPES.find((t) => t.value === c.ccType)?.label || c.ccType}`,
                                filename: `cost-center-${c.code}`,
                                docNo: c.code,
                                docDate: today(),
                                currency: 'SAR',
                                statusLabel: c.isActive !== false ? 'نشط' : 'معطل',
                                statusTone: c.isActive !== false ? 'green' : 'amber',
                                kpis: [
                                  { label: 'الموازنة المعتمدة', value: `${money(budget)} SAR`, tone: 'navy' },
                                  { label: 'التكلفة الفعلية', value: `${money(actCost)} SAR`, tone: 'rose' },
                                  { label: 'الإيرادات الفعلية', value: `${money(actRev)} SAR`, tone: 'emerald' },
                                ],
                                metaFields: [
                                  { label: 'الرمز', value: c.code },
                                  { label: 'الاسم بالعربية', value: c.nameAr },
                                  { label: 'التصنيف', value: CC_TYPES.find((t) => t.value === c.ccType)?.label || c.ccType },
                                  { label: 'الملاحظات', value: c.notes || '—' },
                                ],
                              })
                            }
                            onEdit={() => {
                              setEditing(c);
                              setModalOpen(true);
                            }}
                            onDelete={() => setDelTarget(c)}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <FormModal
        open={modalOpen}
        wide
        title={editing?.id ? `تعديل مركز التكلفة — ${editing.nameAr}` : 'إنشاء مركز تكلفة وموازنة جديدة'}
        fields={editing?.id ? fields.filter((f) => f.name !== 'code') : fields}
        initial={editing || { ccType: 'DIRECT', isPosting: true, isActive: true }}
        onClose={() => {
          setModalOpen(false);
          setEditing(null);
        }}
        onSubmit={async (body) => {
          if (editing?.id) {
            await api.patch(`/cost-centers/${editing.id}`, body);
          } else {
            await api.post('/cost-centers', body);
          }
          qc.invalidateQueries({ queryKey: ['/cost-centers'] });
          qc.invalidateQueries({ queryKey: ['cost-centers-live-summary'] });
        }}
      />

      <ConfirmDialog
        open={!!delTarget}
        title={`حذف مركز التكلفة: ${delTarget?.nameAr || ''}`}
        message="سيتم التحقق من خلو المركز من أي مراكز فرعية أو قيود محاسبية مرحّلة قبل الحذف. هل تريد المتابعة؟"
        confirmText="تأكيد الحذف"
        danger
        onClose={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget) return;
          try {
            await api.del(`/cost-centers/${delTarget.id}`);
            toast.success('تم حذف مركز التكلفة بنجاح');
            setDelTarget(null);
            qc.invalidateQueries({ queryKey: ['/cost-centers'] });
            qc.invalidateQueries({ queryKey: ['cost-centers-live-summary'] });
          } catch (e) {
            toast.error(e);
          }
        }}
      />
    </div>
  );
}

export const DepartmentsPage = () => (
  <CrudPage
    title="الأقسام" path="/departments" entityLabel="قسم"
    columns={[{ key: 'code', label: 'الرمز' }, { key: 'nameAr', label: 'الاسم' }, { key: 'isActive', label: 'الحالة', render: (r) => <ActiveBadge v={r.isActive} /> }]}
    fields={[
      { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true },
      { name: 'nameAr', label: 'الاسم بالعربية', type: 'text', required: true },
      { name: 'nameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true },
      { name: 'branchId', label: 'الفرع', type: 'ref', ref: { path: '/branches', label: nameOf } },
      { name: 'parentId', label: 'القسم الأب', type: 'ref', ref: { path: '/departments', label: nameOf } },
      { name: 'defaultCostCenterId', label: 'مركز التكلفة الافتراضي', type: 'ref', ref: { path: '/cost-centers', label: nameOf } },
      { name: 'isActive', label: 'نشط', type: 'bool', default: true },
    ]}
  />
);

const TAX_TYPES = [
  { value: 'VAT_OUTPUT', label: 'ضريبة قيمة مضافة - مبيعات' }, { value: 'VAT_INPUT', label: 'ضريبة قيمة مضافة - مشتريات' },
  { value: 'WITHHOLDING', label: 'خصم من المنبع' }, { value: 'PAYROLL_TAX', label: 'ضريبة كسب العمل' },
];

function RatesModal({ taxCode, onClose }: { taxCode: any; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['tax-rates', taxCode.id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<any[]>(`/tax-codes/${taxCode.id}/rates`) });
  const [f, setF] = useState({ ratePct: '', effectiveFrom: '' });
  const add = useMutation({
    mutationFn: () => api.post(`/tax-codes/${taxCode.id}/rates`, f),
    onSuccess: () => {
      toast.success('تمت إضافة النسبة');
      setF({ ratePct: '', effectiveFrom: '' });
      qc.invalidateQueries({ queryKey: key });
    },
    onError: (e) => toast.error(e),
  });
  return (
    <Modal open onClose={onClose} title={`نسب الضريبة — ${taxCode.name}`}>
      <p className="mb-3 text-xs text-slate-500">النسب مؤرخة بتاريخ سريان؛ إضافة نسبة جديدة تنهي النسبة السابقة تلقائيًا دون تغيير الحركات التاريخية.</p>
      {q.isLoading ? <Loading /> : (
        <table className="table mb-4">
          <thead><tr><th>النسبة %</th><th>من</th><th>إلى</th></tr></thead>
          <tbody>
            {(Array.isArray(q.data) ? q.data : ((q.data as any)?.data ?? [])).map((r: any) => <tr key={r.id}><td className="num">{r.ratePct}</td><td>{date(r.effectiveFrom)}</td><td>{date(r.effectiveTo)}</td></tr>)}
            {(Array.isArray(q.data) ? q.data : ((q.data as any)?.data ?? [])).length === 0 && <tr><td colSpan={3} className="text-center text-slate-500">لا توجد نسب بعد</td></tr>}
          </tbody>
        </table>
      )}
      <div className="flex items-end gap-2">
        <Field label="النسبة %" className="flex-1"><input className="input" dir="ltr" value={f.ratePct} onChange={(e) => setF({ ...f, ratePct: e.target.value })} /></Field>
        <Field label="تاريخ السريان" className="flex-1"><input className="input" type="date" value={f.effectiveFrom} onChange={(e) => setF({ ...f, effectiveFrom: e.target.value })} /></Field>
        <button className="btn-primary" disabled={!f.ratePct || !f.effectiveFrom || add.isPending} onClick={() => add.mutate()}><Plus className="size-4" /> إضافة</button>
      </div>
    </Modal>
  );
}

export function TaxesPage() {
  const [rates, setRates] = useState<any | null>(null);
  return (
    <>
      <CrudPage
        title="الضرائب" path="/tax-codes" entityLabel="رمز ضريبي"
        columns={[
          { key: 'code', label: 'الرمز' }, { key: 'name', label: 'الاسم' },
          { key: 'taxType', label: 'النوع', render: (r) => TAX_TYPES.find((t) => t.value === r.taxType)?.label },
          { key: 'isActive', label: 'الحالة', render: (r) => <ActiveBadge v={r.isActive} /> },
        ]}
        fields={[
          { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true },
          { name: 'name', label: 'الاسم', type: 'text', required: true },
          { name: 'taxType', label: 'النوع', type: 'select', options: TAX_TYPES, required: true, default: 'VAT_OUTPUT' },
          { name: 'accountId', label: 'حساب الضريبة', type: 'ref', ref: { path: '/accounts', query: { postingOnly: 'true' }, label: nameOf } },
          { name: 'isActive', label: 'نشط', type: 'bool', default: true },
        ]}
        extraActions={(r) => <button className="btn-ghost h-7 px-2" title="النسب" onClick={() => setRates(r)}><Percent className="size-3.5" /></button>}
      />
      {rates && <RatesModal taxCode={rates} onClose={() => setRates(null)} />}
    </>
  );
}

function HolidaysModal({ cal, onClose }: { cal: any; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const key = ['holidays', cal.id];
  const q = useQuery({ queryKey: key, queryFn: () => api.get<any[]>(`/work-calendars/${cal.id}/holidays`) });
  const [f, setF] = useState({ holidayDate: '', name: '' });
  const add = useMutation({
    mutationFn: () => api.post(`/work-calendars/${cal.id}/holidays`, f),
    onSuccess: () => { setF({ holidayDate: '', name: '' }); qc.invalidateQueries({ queryKey: key }); },
    onError: (e) => toast.error(e),
  });
  const del = useMutation({ mutationFn: (id: string) => api.del(`/work-calendars/${cal.id}/holidays/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: key }), onError: (e) => toast.error(e) });
  return (
    <Modal open onClose={onClose} title={`العطلات — ${cal.name}`}>
      {q.isLoading ? <Loading /> : (
        <table className="table mb-4">
          <thead><tr><th>التاريخ</th><th>الاسم</th><th /></tr></thead>
          <tbody>
            {(Array.isArray(q.data) ? q.data : ((q.data as any)?.data ?? [])).map((h: any) => <tr key={h.id}><td>{date(h.holidayDate)}</td><td>{h.name}</td><td><button className="btn-ghost h-7 px-2 text-rose-600" onClick={() => del.mutate(h.id)}><Trash2 className="size-3.5" /></button></td></tr>)}
            {(Array.isArray(q.data) ? q.data : ((q.data as any)?.data ?? [])).length === 0 && <tr><td colSpan={3} className="text-center text-slate-500">لا توجد عطلات مسجلة</td></tr>}
          </tbody>
        </table>
      )}
      <div className="flex items-end gap-2">
        <Field label="التاريخ" className="flex-1"><input className="input" type="date" value={f.holidayDate} onChange={(e) => setF({ ...f, holidayDate: e.target.value })} /></Field>
        <Field label="الاسم" className="flex-1"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <button className="btn-primary" disabled={!f.holidayDate || !f.name} onClick={() => add.mutate()}><Plus className="size-4" /></button>
      </div>
    </Modal>
  );
}

export function CalendarsPage() {
  const [cal, setCal] = useState<any | null>(null);
  return (
    <>
      <CrudPage
        title="تقويمات العمل" path="/work-calendars" entityLabel="تقويم"
        columns={[
          { key: 'code', label: 'الرمز' }, { key: 'name', label: 'الاسم' },
          { key: 'stdHoursPerDay', label: 'ساعات اليوم', className: 'num' },
          { key: 'isDefault', label: 'افتراضي', render: (r) => (r.isDefault ? <Badge color="blue">افتراضي</Badge> : '') },
        ]}
        fields={[
          { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true },
          { name: 'name', label: 'الاسم', type: 'text', required: true },
          { name: 'stdHoursPerDay', label: 'ساعات العمل اليومية', type: 'decimal', required: true, default: '8' },
          { name: 'isDefault', label: 'افتراضي', type: 'bool', default: false },
          { name: 'weekendDays', label: 'أيام العطلة الأسبوعية', type: 'weekdays', default: [5, 6] },
        ]}
        extraActions={(r) => <button className="btn-ghost h-7 px-2" title="العطلات" onClick={() => setCal(r)}><CalendarDays className="size-3.5" /></button>}
      />
      {cal && <HolidaysModal cal={cal} onClose={() => setCal(null)} />}
    </>
  );
}

// ------------------------------------------------------------------ currencies
export function CurrenciesPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const all = useQuery<any[]>({ queryKey: ['currencies'], queryFn: () => api.get<any>('/currencies').then((r: any) => (Array.isArray(r) ? r : (r?.data ?? [])) as any[]) });
  const mine = useQuery<any[]>({ queryKey: ['company-currencies'], queryFn: () => api.get<any>('/company-currencies').then((r: any) => (Array.isArray(r) ? r : (r?.data ?? [])) as any[]) });
  const [filter, setFilter] = useState({ fromCurrency: '', toCurrency: '' });
  const rates = useQuery({ queryKey: ['exchange-rates', filter], queryFn: () => api.get<any>('/exchange-rates', { ...filter, pageSize: 100 }) });
  const [addCur, setAddCur] = useState('');
  const [rateForm, setRateForm] = useState<Record<string, any> | null>(null);
  const base = mine.data?.find((c) => c.isBase)?.code;

  const enable = useMutation({
    mutationFn: () => api.post('/company-currencies', { code: addCur }),
    onSuccess: () => { setAddCur(''); qc.invalidateQueries({ queryKey: ['company-currencies'] }); toast.success('تم تفعيل العملة'); },
    onError: (e) => toast.error(e),
  });
  const disable = useMutation({ mutationFn: (code: string) => api.del(`/company-currencies/${code}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['company-currencies'] }), onError: (e) => toast.error(e) });
  const saveRate = useMutation({
    mutationFn: () => (rateForm!.id ? api.patch(`/exchange-rates/${rateForm!.id}`, { rate: rateForm!.rate, source: rateForm!.source || null }) : api.post('/exchange-rates', { ...rateForm, source: rateForm!.source || null })),
    onSuccess: () => { setRateForm(null); qc.invalidateQueries({ queryKey: ['exchange-rates'] }); toast.success('تم حفظ سعر الصرف'); },
    onError: (e) => toast.error(e),
  });
  const delRate = useMutation({ mutationFn: (id: string) => api.del(`/exchange-rates/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ['exchange-rates'] }), onError: (e) => toast.error(e) });

  return (
    <div className="space-y-5">
      <PageHeader
        title="العملات وأسعار الصرف"
        subtitle="كل حركة مالية تحفظ عملتها وسعر الصرف المستخدم ومبلغها بالعملة الأساسية، فلا تتغير النتائج التاريخية عند تغير السعر."
        actions={
          <ExportMenu
            title="جدول أسعار الصرف والعملات المعتمدة"
            columns={[
              { key: 'fromCurrency', header: 'من عملة', width: 12 },
              { key: 'toCurrency', header: 'إلى عملة', width: 12 },
              { key: 'rateType', header: 'النوع', width: 14 },
              { key: 'rateDate', header: 'التاريخ', width: 14 },
              { key: 'rate', header: 'سعر الصرف', width: 14, type: 'number' },
              { key: 'source', header: 'المصدر', width: 20 },
            ]}
            data={Array.isArray(rates.data) ? rates.data : (Array.isArray((rates.data as any)?.data) ? (rates.data as any).data : [])}
          />
        }
      />
      <div className="card p-4">
        <h3 className="mb-3 font-semibold">عملات الشركة</h3>
        <div className="mb-3 flex flex-wrap gap-2">
          {mine.data?.map((c) => (
            <span key={c.code} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-1.5 text-sm dark:border-slate-700">
              <b>{c.code}</b> {c.nameAr} {c.isBase ? <Badge color="blue">أساسية</Badge> : <button className="text-rose-500" onClick={() => disable.mutate(c.code)}><Trash2 className="size-3.5" /></button>}
            </span>
          ))}
        </div>
        <div className="flex items-end gap-2">
          <Field label="تفعيل عملة" className="w-64">
            <select className="input" value={addCur} onChange={(e) => setAddCur(e.target.value)}>
              <option value="">—</option>
              {all.data?.filter((c) => !mine.data?.some((m) => m.code === c.code)).map((c) => <option key={c.code} value={c.code}>{c.code} — {c.nameAr}</option>)}
            </select>
          </Field>
          <button className="btn-primary" disabled={!addCur} onClick={() => enable.mutate()}><Plus className="size-4" /> تفعيل</button>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="flex flex-wrap items-end gap-2 border-b border-slate-200 p-3 dark:border-slate-800">
          <h3 className="me-auto font-semibold">أسعار الصرف</h3>
          <select className="input w-32" value={filter.fromCurrency} onChange={(e) => setFilter({ ...filter, fromCurrency: e.target.value })}>
            <option value="">من: الكل</option>{mine.data?.map((c) => <option key={c.code}>{c.code}</option>)}
          </select>
          <select className="input w-32" value={filter.toCurrency} onChange={(e) => setFilter({ ...filter, toCurrency: e.target.value })}>
            <option value="">إلى: الكل</option>{mine.data?.map((c) => <option key={c.code}>{c.code}</option>)}
          </select>
          <button className="btn-primary" onClick={() => setRateForm({ fromCurrency: '', toCurrency: base ?? '', rateType: 'SPOT', rateDate: new Date().toISOString().slice(0, 10), rate: '', source: '' })}>
            <Plus className="size-4" /> سعر جديد
          </button>
        </div>
        {(() => {
          const rawRates: any = rates.data;
          const rateList: any[] = Array.isArray(rawRates) ? rawRates : (Array.isArray(rawRates?.data) ? rawRates.data : []);
          if (rates.isLoading) return <Loading />;
          if (rates.error) return <ErrorState error={rates.error} />;
          if (rateList.length === 0) return <EmptyState text="لا توجد أسعار صرف مسجلة بعد. أضف سعرًا لكل عملة أجنبية تتعامل بها." />;
          return (
            <table className="table">
              <thead><tr><th>من</th><th>إلى</th><th>النوع</th><th>التاريخ</th><th>السعر</th><th>المصدر</th><th /></tr></thead>
              <tbody>
                {rateList.map((r: any) => (
                  <tr key={r.id}>
                    <td>{r.fromCurrency}</td><td>{r.toCurrency}</td>
                    <td>{{ SPOT: 'فوري', MONTHLY_AVG: 'متوسط شهري', CLOSING: 'إقفال' }[r.rateType as string]}</td>
                    <td>{date(r.rateDate)}</td><td className="num">{r.rate}</td><td>{r.source ?? '—'}</td>
                    <td className="text-end">
                      <button className="btn-ghost h-7 px-2" onClick={() => setRateForm({ ...r })}>تعديل</button>
                      <button className="btn-ghost h-7 px-2 text-rose-600" onClick={() => confirm('حذف السعر؟') && delRate.mutate(r.id)}><Trash2 className="size-3.5" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
        })()}
      </div>

      <Modal
        open={!!rateForm}
        onClose={() => setRateForm(null)}
        title={rateForm?.id ? 'تعديل سعر الصرف' : 'سعر صرف جديد'}
        footer={<><button className="btn-secondary" onClick={() => setRateForm(null)}>إلغاء</button><button className="btn-primary" disabled={saveRate.isPending} onClick={() => saveRate.mutate()}>{saveRate.isPending && <Spinner />} حفظ</button></>}
      >
        {rateForm && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="من عملة"><select className="input" disabled={!!rateForm.id} value={rateForm.fromCurrency} onChange={(e) => setRateForm({ ...rateForm, fromCurrency: e.target.value })}><option value="">—</option>{mine.data?.map((c) => <option key={c.code}>{c.code}</option>)}</select></Field>
            <Field label="إلى عملة"><select className="input" disabled={!!rateForm.id} value={rateForm.toCurrency} onChange={(e) => setRateForm({ ...rateForm, toCurrency: e.target.value })}><option value="">—</option>{mine.data?.map((c) => <option key={c.code}>{c.code}</option>)}</select></Field>
            <Field label="نوع السعر"><select className="input" disabled={!!rateForm.id} value={rateForm.rateType} onChange={(e) => setRateForm({ ...rateForm, rateType: e.target.value })}><option value="SPOT">فوري</option><option value="MONTHLY_AVG">متوسط شهري</option><option value="CLOSING">إقفال</option></select></Field>
            <Field label="التاريخ"><input className="input" type="date" disabled={!!rateForm.id} value={rateForm.rateDate} onChange={(e) => setRateForm({ ...rateForm, rateDate: e.target.value })} /></Field>
            <Field label="السعر" hint="1 من العملة الأولى = ؟ من العملة الثانية"><input className="input" dir="ltr" value={rateForm.rate} onChange={(e) => setRateForm({ ...rateForm, rate: e.target.value })} /></Field>
            <Field label="المصدر"><input className="input" value={rateForm.source ?? ''} onChange={(e) => setRateForm({ ...rateForm, source: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
    </div>
  );
}

// ------------------------------------------------------------------ fiscal
export const PERIOD_STATUS: Record<string, { label: string; color: 'green' | 'red' | 'amber' | 'slate' }> = {
  OPEN: { label: 'مفتوحة', color: 'green' },
  CLOSING: { label: 'قيد الإقفال', color: 'amber' },
  CLOSED: { label: 'مقفلة', color: 'red' },
  LOCKED: { label: 'مقفلة نهائيًا', color: 'slate' },
};

export function FiscalPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const years = useQuery<any[]>({ queryKey: ['fiscal-years'], queryFn: () => api.get<any>('/fiscal-years').then((r: any) => (Array.isArray(r) ? r : (r?.data ?? [])) as any[]) });
  const [sel, setSel] = useState<string | null>(null);
  const yearId = sel ?? years.data?.[0]?.id ?? null;
  const year = useQuery({ queryKey: ['fiscal-year', yearId], enabled: !!yearId, queryFn: () => api.get<any>(`/fiscal-years/${yearId}`) });
  const [newYear, setNewYear] = useState<{ code: string; startDate: string } | null>(null);
  const [hist, setHist] = useState<any | null>(null);
  const history = useQuery<any[]>({ queryKey: ['period-history', hist?.id], enabled: !!hist, queryFn: () => api.get<any>(`/fiscal-periods/${hist.id}/history`).then((r: any) => (Array.isArray(r) ? r : (r?.data ?? [])) as any[]) });
  const [errs, setErrs] = useState<Record<string, string>>({});
  const create = useMutation({
    mutationFn: () => api.post<any>('/fiscal-years', newYear),
    onSuccess: (y) => { toast.success('تم إنشاء السنة المالية وفتراتها'); setNewYear(null); setSel(y.id); qc.invalidateQueries({ queryKey: ['fiscal-years'] }); },
    onError: (e) => { setErrs(fieldErrors(e)); toast.error(e); },
  });
  return (
    <div>
      <PageHeader
        title="السنوات والفترات المالية"
        subtitle="كل سنة تنشأ تلقائيًا بـ 12 فترة شهرية + فترة تسويات. الإقفال يتم من شاشة الإقفال."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title={`الفترات المالية — ${year.data?.code || 'السنة المالية'}`}
              columns={[
                { key: 'periodNo', header: 'رقم الفترة', width: 12 },
                { key: 'name', header: 'اسم الفترة', width: 22 },
                { key: 'startDate', header: 'من تاريخ', width: 14 },
                { key: 'endDate', header: 'إلى تاريخ', width: 14 },
                { key: 'status', header: 'الحالة', width: 14 },
              ]}
              data={year.data?.periods ?? []}
            />
            <button className="btn-primary" onClick={() => {
              const last = years.data?.[0];
              const next = last ? new Date(Date.parse(`${last.endDate}T00:00:00Z`) + 86400000).toISOString().slice(0, 10) : `${new Date().getFullYear()}-01-01`;
              setNewYear({ code: `FY${next.slice(0, 4)}`, startDate: next });
            }}><Plus className="size-4" /> سنة مالية جديدة</button>
          </div>
        }
      />
      {years.isLoading ? <Loading /> : years.data?.length === 0 ? <div className="card"><EmptyState text="لا توجد سنوات مالية بعد." /></div> : (
        <div className="grid grid-cols-[220px_1fr] gap-4">
          <div className="card p-2">
            {years.data?.map((y) => (
              <button key={y.id} onClick={() => setSel(y.id)} className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm ${y.id === yearId ? 'bg-brand-50 text-brand-700 dark:bg-brand-500/15' : 'hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
                <span className="font-medium">{y.code}</span>
                <Badge color={y.status === 'OPEN' ? 'green' : 'red'}>{y.status === 'OPEN' ? 'مفتوحة' : 'مقفلة'}</Badge>
              </button>
            ))}
          </div>
          <div className="card overflow-hidden">
            {year.isLoading ? <Loading /> : year.data && (
              <table className="table">
                <thead><tr><th>#</th><th>الفترة</th><th>من</th><th>إلى</th><th>الحالة</th><th>تاريخ الإقفال</th><th>مرات إعادة الفتح</th><th /></tr></thead>
                <tbody>
                  {(year.data?.periods ?? []).map((p: any) => (
                    <tr key={p.id}>
                      <td className="num">{p.periodNo}</td>
                      <td>{p.name} {p.isAdjustmentPeriod && <Badge color="amber">تسويات</Badge>}</td>
                      <td>{date(p.startDate)}</td><td>{date(p.endDate)}</td>
                      <td><Badge color={PERIOD_STATUS[p.status].color}>{PERIOD_STATUS[p.status].label}</Badge></td>
                      <td>{dateTime(p.closedAt)}</td><td className="num">{p.reopenCount}</td>
                      <td><button className="btn-ghost h-7 px-2" title="السجل" onClick={() => setHist(p)}><History className="size-3.5" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
      <Modal open={!!newYear} onClose={() => setNewYear(null)} title="سنة مالية جديدة"
        footer={<><button className="btn-secondary" onClick={() => setNewYear(null)}>إلغاء</button><button className="btn-primary" disabled={create.isPending} onClick={() => create.mutate()}>{create.isPending && <Spinner />} إنشاء</button></>}>
        {newYear && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="الرمز" error={errs.code}><input className="input" dir="ltr" value={newYear.code} onChange={(e) => setNewYear({ ...newYear, code: e.target.value })} /></Field>
            <Field label="تاريخ البداية" hint="أول يوم في الشهر" error={errs.startDate}><input className="input" type="date" value={newYear.startDate} onChange={(e) => setNewYear({ ...newYear, startDate: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
      <Drawer open={!!hist} onClose={() => setHist(null)} title={`سجل حالة الفترة ${hist?.name ?? ''}`}>
        {history.isLoading ? <Loading /> : history.data?.length === 0 ? <EmptyState text="لم تتغير حالة هذه الفترة بعد" /> : (
          <ol className="space-y-3">
            {history.data?.map((h) => (
              <li key={h.id} className="rounded-lg border border-slate-200 p-3 text-sm dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <Badge color={PERIOD_STATUS[h.oldStatus]?.color}>{PERIOD_STATUS[h.oldStatus]?.label}</Badge> ←
                  <Badge color={PERIOD_STATUS[h.newStatus]?.color}>{PERIOD_STATUS[h.newStatus]?.label}</Badge>
                  <span className="ms-auto text-xs text-slate-500">{dateTime(h.changedAt)}</span>
                </div>
                <div className="mt-2">{h.reason}</div>
                <div className="mt-1 text-xs text-slate-500">بواسطة: {h.changedBy ?? '—'}</div>
              </li>
            ))}
          </ol>
        )}
      </Drawer>
    </div>
  );
}
