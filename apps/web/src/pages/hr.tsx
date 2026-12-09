import { ReactNode, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  FileText,
  FileUp,
  FolderPlus,
  Landmark,
  Mail,
  Pencil,
  Phone,
  PieChart,
  Plus,
  Printer,
  Save,
  Search,
  Square,
  Trash2,
  Upload,
  User,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { api, Page } from '../lib/api';
import { useBaseCurrency } from '../lib/auth';
import { date, dateTime, money, today } from '../lib/format';
import { normalizePricingBasis } from '../lib/fallback-engine';
import { DOC_TYPE, EMPLOYEE_STATUS, EMPLOYMENT_TYPE, LEAVE_STATUS, LEAVE_TYPE, opts } from '../lib/labels';
import { ExportEngine } from '../engine/export-engine';
import { ActiveBadge, cleanPayload, CrudPage, CsvImportModal, EntityForm, FieldDef, fieldErrors, validateFormFields } from '../components/CrudPage';
import { ExecutiveBarChart, ExecutiveChartCard, ExecutiveDonutChart } from '../components/ExecutiveCharts';
import { ExportMenu } from '../components/ExportMenu';
import { SearchableSelect } from '../components/SearchableSelect';
import { FormModal, PeriodSelect, REF } from '../components/forms';
import {
  ActionButton,
  ActionGroup,
  AddButton,
  Badge,
  ConfirmDialog,
  Drawer,
  EmptyState,
  ErrorState,
  Field,
  FormSection,
  Loading,
  Modal,
  PageHeader,
  Pager,
  ReasonDialog,
  Spinner,
  Stat,
  useToast,
} from '../components/ui';

/**
 * Employee deletion flow. An employee with posted journal entries cannot simply be deleted (that would
 * erase part of the general ledger): the dialog offers archiving (termination) instead, and a documented
 * hard purge only when every related entry sits in an OPEN period.
 */
function EmployeeDeleteDialog({
  target,
  onClose,
  onDone,
}: {
  target: { id: string; name: string } | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [purgeMode, setPurgeMode] = useState(false);
  useEffect(() => {
    setPurgeMode(false);
  }, [target?.id]);
  const check = useQuery({
    queryKey: ['employee-deletion-check', target?.id],
    enabled: !!target,
    queryFn: () => api.get<any>(`/employees/${target!.id}/deletion-check`),
  });
  if (!target) return null;
  const c = check.data;

  const finish = (msg: string) => {
    toast.success(msg);
    qc.invalidateQueries();
    onDone();
  };

  if (check.isLoading || !c) {
    return (
      <Modal open onClose={onClose} title="فحص إمكانية حذف الموظف" size="sm">
        <div className="p-6 text-center"><Loading /></div>
      </Modal>
    );
  }

  if (c.postedEntries === 0) {
    return (
      <ConfirmDialog
        open
        title="حذف ملف موظف"
        message={`هل أنت متأكد من حذف سجل الموظف ${target.name}؟ سيتم حذف بياناته وتخصيصاته غير المرحّلة.`}
        busy={busy}
        onClose={onClose}
        onConfirm={async () => {
          setBusy(true);
          try {
            await api.del(`/employees/${target.id}`);
            finish('تم حذف الموظف بنجاح');
          } catch (err) {
            toast.error(err);
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }

  if (purgeMode) {
    return (
      <ReasonDialog
        open
        danger
        title={`حذف نهائي للموظف ${target.name} مع قيوده المرحّلة`}
        confirmText="حذف نهائي وتوثيق السبب"
        onClose={() => setPurgeMode(false)}
        extra={
          <p className="mb-3 text-xs text-rose-700">
            سيُمحى {c.postedEntries} قيد مرحّل ({c.entryNos.join('، ')}) إجماليه {money(c.totalDebitBase)} نهائياً من الأستاذ العام ويُسجَّل في سجل التدقيق. هذا الخيار مخصص لبيانات تجريبية فقط.
          </p>
        }
        onConfirm={async (reason) => {
          try {
            await api.del(`/employees/${target.id}?purge=1&reason=${encodeURIComponent(reason)}`);
            finish('تم الحذف النهائي وتوثيقه في سجل التدقيق');
          } catch (err) {
            toast.error(err);
          }
        }}
      />
    );
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="لا يمكن حذف موظف له قيود مرحّلة"
      size="md"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="btn-secondary text-xs" onClick={onClose} disabled={busy}>إلغاء</button>
          {c.canPurge && (
            <button type="button" className="btn-secondary text-xs text-rose-600" onClick={() => setPurgeMode(true)} disabled={busy}>
              حذف نهائي (بيانات تجريبية)
            </button>
          )}
          <button
            type="button"
            className="btn-primary text-xs"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api.post(`/employees/${target.id}/status`, {
                  newStatus: 'TERMINATED',
                  effectiveDate: today(),
                  reason: 'إنهاء خدمة وأرشفة الملف بدلاً من الحذف لوجود قيود مرحّلة',
                });
                finish('تم إنهاء خدمة الموظف وأرشفة ملفه مع بقاء قيوده وسجل التدقيق');
              } catch (err) {
                toast.error(err);
              } finally {
                setBusy(false);
              }
            }}
          >
            إنهاء الخدمة وأرشفة الملف (موصى به)
          </button>
        </div>
      }
    >
      <div className="space-y-3 text-sm leading-relaxed">
        <p>
          الموظف <strong>{target.name}</strong> مرتبط بـ <strong>{c.postedEntries}</strong> قيد محاسبي مرحّل
          {c.entryNos.length > 0 ? ` (${c.entryNos.join('، ')})` : ''}، بإجمالي مدين <strong className="font-mono">{money(c.totalDebitBase)}</strong>.
        </p>
        <p className="text-slate-600">
          حذفه يمحو جزءاً من الأستاذ العام وكشوف الرواتب. الإجراء المحاسبي الصحيح هو <strong>إنهاء الخدمة وأرشفة الملف</strong> فيبقى كل شيء قابلاً للتدقيق.
        </p>
        {!c.canPurge && (
          <p className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900">
            {c.closedPeriodEntries} من هذه القيود في فترات مالية مقفلة، لذلك الحذف النهائي غير متاح.
          </p>
        )}
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ positions
export const PositionsPage = () => (
  <CrudPage
    title="الوظائف"
    subtitle="المسميات الوظيفية والدرجات والتبعية الإدارية المستخدمة في تسكين الموظفين."
    path="/positions"
    entityLabel="وظيفة"
    columns={[
      { key: 'code', label: 'الرمز', className: 'num text-start' },
      { key: 'titleAr', label: 'المسمى' },
      { key: 'titleEn', label: 'المسمى (EN)' },
      { key: 'departmentName', label: 'الإدارة / القسم' },
      { key: 'gradeLevel', label: 'الدرجة الوظيفية' },
      { key: 'isActive', label: 'الحالة', render: (r) => <ActiveBadge v={r.isActive} /> },
    ]}
    fields={[
      { name: 'code', label: 'الرمز', type: 'text', required: true, ltr: true, createOnly: true },
      { name: 'titleAr', label: 'المسمى بالعربية', type: 'text', required: true },
      { name: 'titleEn', label: 'المسمى بالإنجليزية', type: 'text', ltr: true },
      { name: 'departmentId', label: 'الإدارة / القسم', type: 'ref', ref: REF.department },
      { name: 'gradeLevel', label: 'الدرجة / المستوى الوظيفي', type: 'text', placeholder: 'مثال: G4 / Senior' },
      { name: 'isActive', label: 'نشطة', type: 'bool', default: true },
    ]}
  />
);

export const StatusBadge = ({ s }: { s: string }) => (
  <Badge color={EMPLOYEE_STATUS[s]?.color}>{EMPLOYEE_STATUS[s]?.label ?? s}</Badge>
);

export const employeeFields: FieldDef[] = [
  { name: 'code', label: 'الرقم الوظيفي', type: 'text', required: true, ltr: true, section: 'البيانات الشخصية والهوية', sectionIcon: <User className="size-4" />, placeholder: 'EMP-001' },
  { name: 'fullNameAr', label: 'الاسم بالعربية', type: 'text', required: true, section: 'البيانات الشخصية والهوية', placeholder: 'مثال: أحمد محمد علي' },
  { name: 'fullNameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true, section: 'البيانات الشخصية والهوية', placeholder: 'e.g. Ahmed Mohamed Ali' },
  { name: 'nationalId', label: 'الرقم القومي / الهوية', type: 'text', ltr: true, section: 'البيانات الشخصية والهوية' },
  { name: 'birthDate', label: 'تاريخ الميلاد', type: 'date', section: 'البيانات الشخصية والهوية' },
  { name: 'gender', label: 'النوع', type: 'select', options: [{ value: 'MALE', label: 'ذكر' }, { value: 'FEMALE', label: 'أنثى' }], section: 'البيانات الشخصية والهوية' },
  { name: 'email', label: 'البريد الإلكتروني', type: 'email', ltr: true, icon: <Mail className="size-3.5" />, section: 'بيانات الاتصال', sectionIcon: <Phone className="size-4" />, placeholder: 'name@company.com' },
  { name: 'phone', label: 'الهاتف', type: 'tel', ltr: true, icon: <Phone className="size-3.5" />, section: 'بيانات الاتصال', placeholder: '+966 5x xxx xxxx' },
  { name: 'employmentType', label: 'نوع التعاقد', type: 'select', options: opts(EMPLOYMENT_TYPE), default: 'FULL_TIME', required: true, section: 'بيانات التوظيف والعقد والتسعير', sectionIcon: <Briefcase className="size-4" /> },
  { name: 'hireDate', label: 'تاريخ التعيين', type: 'date', required: true, default: today(), section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'terminationDate', label: 'تاريخ الخروج إن وجد', type: 'date', hint: 'يُحتسب الراتب والتكلفة بالتناسب حتى تاريخ الخروج', section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'contractEndDate', label: 'تاريخ انتهاء العقد', type: 'date', section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'probationEndDate', label: 'نهاية فترة التجربة', type: 'date', section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'iqamaExpiryDate', label: 'انتهاء الهوية / الإقامة', type: 'date', section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'workCalendarId', label: 'تقويم العمل', type: 'ref', ref: REF.calendar, section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'isBillableResource', label: 'مورد قابل للفوترة للعميل', type: 'bool', default: true, section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'defaultBillingRate', label: 'سعر بيع الخدمة الافتراضي للعميل', type: 'decimal', default: '1500', hint: 'سعر الخدمة اليومي أو الشهري المحسوب على العميل', section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'defaultBillingBasis', label: 'أساس تسعير الخدمة الافتراضي', type: 'select', options: [{ value: 'DAILY', label: 'يومي (باليوم)' }, { value: 'MONTHLY', label: 'شهري (بالشهر)' }, { value: 'HOURLY', label: 'بالساعة' }], default: 'DAILY', section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'requiredMarginPct', label: 'هامش الربح المطلوب %', type: 'decimal', default: '25', min: 0, max: 100, section: 'بيانات التوظيف والعقد والتسعير' },
  { name: 'bankName', label: 'البنك', type: 'text', section: 'الحساب البنكي والملاحظات الإضافية', sectionIcon: <Landmark className="size-4" />, sectionCollapsible: true },
  { name: 'bankAccountNo', label: 'رقم الحساب البنكي', type: 'text', ltr: true, section: 'الحساب البنكي والملاحظات الإضافية' },
  { name: 'iban', label: 'IBAN', type: 'text', ltr: true, section: 'الحساب البنكي والملاحظات الإضافية' },
  { name: 'notes', label: 'ملاحظات', type: 'textarea', section: 'الحساب البنكي والملاحظات الإضافية' },
];

export const placementFields: FieldDef[] = [
  { name: 'departmentId', label: 'القسم', type: 'ref', ref: REF.department },
  { name: 'branchId', label: 'الفرع', type: 'ref', ref: REF.branch },
  { name: 'positionId', label: 'الوظيفة', type: 'ref', ref: REF.position },
  { name: 'costCenterId', label: 'مركز التكلفة', type: 'ref', ref: REF.costCenter },
  { name: 'managerEmployeeId', label: 'المدير المباشر', type: 'ref', ref: REF.employee },
];

export const salaryFields: FieldDef[] = [
  { name: 'basicSalary', label: 'الراتب الأساسي', type: 'decimal', required: true },
  { name: 'salaryCurrency', label: 'عملة الراتب', type: 'ref', ref: REF.currency, required: true },
  { name: 'insuranceSalary', label: 'الأجر التأميني', type: 'decimal', default: '0' },
  { name: 'insuranceCurrency', label: 'عملة الأجر التأميني', type: 'ref', ref: REF.currency, hint: 'افتراضيًا نفس عملة الراتب' },
];

// ------------------------------------------------------------------ employees list
export function EmployeesPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [creating, setCreating] = useState(false);
  const [importingOpen, setImportingOpen] = useState(false);
  const [assignModalEmp, setAssignModalEmp] = useState<any | null>(null);
  const [delEmpTarget, setDelEmpTarget] = useState<any | null>(null);
  const [form, setForm] = useState<Record<string, any>>({
    employmentType: 'FULL_TIME',
    isBillableResource: true,
    requiredMarginPct: '25',
    defaultBillingRate: '1500',
    defaultBillingBasis: 'DAILY',
    salaryCurrency: 'SAR',
    insuranceCurrency: 'SAR',
    hireDate: today(),
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(q);
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const list = useQuery({
    queryKey: ['/employees', page, search, status],
    queryFn: () => api.get<Page<any>>('/employees', { page, pageSize: 50, q: search, status }),
  });
  const hrAlertsQ = useQuery({
    queryKey: ['/hr/alerts', 'employees-page'],
    queryFn: () => api.get<any>('/hr/alerts'),
  });

  const hireFields: FieldDef[] = useMemo(() => [
    { name: 'code', label: 'الرقم الوظيفي (تلقائي إن تُرك فارغاً)', type: 'text', ltr: true, section: 'البيانات الشخصية', sectionIcon: <User className="size-4" />, placeholder: 'تلقائي (EMP-...)' },
    { name: 'fullNameAr', label: 'الاسم بالعربية', type: 'text', required: true, autoFocus: true, section: 'البيانات الشخصية', placeholder: 'الاسم الرباعي بالعربية' },
    { name: 'fullNameEn', label: 'الاسم بالإنجليزية', type: 'text', ltr: true, section: 'البيانات الشخصية', placeholder: 'Full Name in English' },
    { name: 'nationalId', label: 'الرقم القومي / الهوية', type: 'text', ltr: true, section: 'البيانات الشخصية' },
    { name: 'phone', label: 'الهاتف', type: 'tel', ltr: true, icon: <Phone className="size-3.5" />, section: 'بيانات الاتصال', sectionIcon: <Phone className="size-4" />, placeholder: '+966 5x xxx xxxx' },
    { name: 'email', label: 'البريد الإلكتروني', type: 'email', ltr: true, icon: <Mail className="size-3.5" />, section: 'بيانات الاتصال', placeholder: 'employee@company.com' },
    { name: 'hireDate', label: 'تاريخ التعيين', type: 'date', required: true, default: today(), section: 'بيانات التوظيف والهيكل (القسم والفرع والمسمى)', sectionIcon: <Building2 className="size-4" /> },
    { name: 'employmentType', label: 'نوع التعاقد', type: 'select', options: opts(EMPLOYMENT_TYPE), default: 'FULL_TIME', required: true, section: 'بيانات التوظيف والهيكل (القسم والفرع والمسمى)' },
    { name: 'contractEndDate', label: 'تاريخ انتهاء العقد', type: 'date', section: 'بيانات التوظيف والهيكل (القسم والفرع والمسمى)' },
    { name: 'probationEndDate', label: 'نهاية فترة التجربة', type: 'date', section: 'بيانات التوظيف والهيكل (القسم والفرع والمسمى)' },
    { name: 'iqamaExpiryDate', label: 'انتهاء الهوية / الإقامة', type: 'date', section: 'بيانات التوظيف والهيكل (القسم والفرع والمسمى)' },
    ...placementFields.map((f) => ({ ...f, section: 'بيانات التوظيف والهيكل (القسم والفرع والمسمى)' })),
    ...salaryFields.map((f) => ({ ...f, section: 'الراتب والبدلات والتأمينات', sectionIcon: <Wallet className="size-4" /> })),
    { name: 'costProfileId', label: 'ملف التكلفة', type: 'ref', ref: REF.profile, section: 'الراتب والبدلات والتأمينات' },
    { name: 'bankName', label: 'البنك', type: 'text', section: 'البيانات البنكية للفوترة والصرف', sectionIcon: <Landmark className="size-4" />, sectionCollapsible: true },
    { name: 'bankAccountNo', label: 'رقم الحساب البنكي', type: 'text', ltr: true, section: 'البيانات البنكية للفوترة والصرف' },
    { name: 'iban', label: 'IBAN', type: 'text', ltr: true, section: 'البيانات البنكية للفوترة والصرف' },
    { name: 'isBillableResource', label: 'مورد قابل للفوترة للعميل', type: 'bool', default: true, section: 'بيانات العقد والتسعير والربط بالمشروع', sectionIcon: <Briefcase className="size-4" /> },
    { name: 'defaultBillingRate', label: 'سعر بيع الخدمة للعميل (الافتراضي)', type: 'decimal', default: '1500', min: 0, hint: 'السعر الافتراضي للفوترة على العميل', section: 'بيانات العقد والتسعير والربط بالمشروع' },
    { name: 'defaultBillingBasis', label: 'أساس تسعير الخدمة', type: 'select', options: [{ value: 'DAILY', label: 'يومي (باليوم)' }, { value: 'MONTHLY', label: 'شهري (بالشهر)' }, { value: 'HOURLY', label: 'بالساعة' }], default: 'DAILY', section: 'بيانات العقد والتسعير والربط بالمشروع' },
    { name: 'requiredMarginPct', label: 'هامش الربح المطلوب %', type: 'decimal', default: '25', min: 0, max: 100, section: 'بيانات العقد والتسعير والربط بالمشروع' },
    { name: 'initialProjectId', label: 'ربط أولي بمشروع (اختياري)', type: 'ref', ref: REF.project, hint: 'إسناد الموظف لمشروع عمل فور التعيين', section: 'بيانات العقد والتسعير والربط بالمشروع' },
    { name: 'initialAllocationPct', label: 'نسبة التخصيص للمشروع %', type: 'decimal', default: '100', min: 1, max: 100, section: 'بيانات العقد والتسعير والربط بالمشروع' },
  ], []);

  const save = useMutation({
    mutationFn: () => {
      const v = cleanPayload(hireFields, form, false);
      const body: Record<string, any> = {};
      for (const f of employeeFields) {
        if (v[f.name] !== undefined && v[f.name] !== null) body[f.name] = v[f.name];
      }
      body.isBillableResource = v.isBillableResource !== false;
      body.hireDate = v.hireDate || today();
      body.placement = Object.fromEntries(placementFields.map((f) => [f.name, v[f.name] ?? null]));
      if (v.basicSalary) {
        body.compensation = {
          basicSalary: String(v.basicSalary),
          salaryCurrency: v.salaryCurrency || 'SAR',
          insuranceSalary: String(v.insuranceSalary || '0'),
          insuranceCurrency: v.insuranceCurrency || v.salaryCurrency || 'SAR',
        };
        body.basicSalary = String(v.basicSalary);
        body.salaryCurrency = v.salaryCurrency || 'SAR';
        body.insuranceSalary = String(v.insuranceSalary || '0');
        body.insuranceCurrency = v.insuranceCurrency || v.salaryCurrency || 'SAR';
      }
      body.costProfileId = v.costProfileId ?? null;
      if (v.defaultBillingRate) body.defaultBillingRate = String(v.defaultBillingRate);
      if (v.defaultBillingBasis) body.defaultBillingBasis = v.defaultBillingBasis;
      if (v.fullNameAr) body.fullNameAr = v.fullNameAr;
      if (v.fullNameEn) body.fullNameEn = v.fullNameEn;
      if (v.initialProjectId) {
        body.initialProjectId = v.initialProjectId;
        body.initialAllocationPct = v.initialAllocationPct || '100';
      }
      return api.post<any>('/employees', body);
    },
    onSuccess: (e) => {
      toast.success('تم تعيين الموظف بنجاح');
      qc.invalidateQueries({ queryKey: ['/employees'] });
      qc.invalidateQueries({ queryKey: ['employees'] });
      qc.invalidateQueries({ queryKey: ['/assignments/employee-days-report'] });
      qc.invalidateQueries({ queryKey: ['ref'] });
      setCreating(false);
      setForm({
        employmentType: 'FULL_TIME',
        isBillableResource: true,
        requiredMarginPct: '25',
        defaultBillingRate: '1500',
        defaultBillingBasis: 'DAILY',
        salaryCurrency: 'SAR',
        insuranceCurrency: 'SAR',
        hireDate: today(),
      });
      if (e?.id) {
        nav(`/hr/employees/${e.id}`);
      }
    },
    onError: (e) => {
      setErrors(fieldErrors(e));
      toast.error(e);
    },
  });

  const hireDirty = Boolean(
    form.code ||
      form.fullNameAr ||
      form.fullNameEn ||
      form.nationalId ||
      form.phone ||
      form.email ||
      form.departmentId ||
      form.branchId ||
      form.positionId ||
      form.basicSalary ||
      form.initialProjectId
  );

  const handleSaveHire = () => {
    if (save.isPending) return;
    const clientErrs = validateFormFields(hireFields, form, false);
    if (Object.keys(clientErrs).length > 0) {
      setErrors(clientErrs);
      toast.error('يرجى استكمال الحقول الإلزامية المميزة باللون الأحمر');
      return;
    }
    save.mutate();
  };

  const rawData: any = list.data;
  const empList: any[] = Array.isArray(rawData)
    ? rawData
    : Array.isArray(rawData?.data)
    ? rawData.data
    : Array.isArray(rawData?.items)
    ? rawData.items
    : [];
  const totalEmployees = list.data?.meta?.total ?? empList.length;
  const activeCount = empList.filter((x: any) => x?.status === 'ACTIVE').length;
  const billableCount = empList.filter((x: any) => x?.isBillableResource).length;
  const withProfileCount = empList.filter((x: any) => x?.costProfileId || x?.costProfileName).length;
  const activePct = totalEmployees > 0 ? Math.round((activeCount / totalEmployees) * 100) : 0;
  const billablePct = totalEmployees > 0 ? Math.round((billableCount / totalEmployees) * 100) : 0;

  const deptDistribution = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of empList) {
      const dept = e.departmentName || e.positionTitle || 'عام / غير مصنف';
      map.set(dept, (map.get(dept) || 0) + 1);
    }
    return Array.from(map.entries()).map(([name, value]) => ({ name, value }));
  }, [empList]);

  const salaryVsBillingChart = useMemo(() => {
    const top = empList.slice(0, 8);
    return {
      categories: top.map((e: any) => e.fullNameAr || e.code || 'موظف'),
      salaries: top.map((e: any) => Number(e.basicSalary ?? e.monthlyCostBase ?? 0)),
      billing: top.map((e: any) => {
        const rate = Number(e.defaultBillingRate ?? 0);
        const basis = normalizePricingBasis(e.defaultBillingBasis);
        if (rate <= 0) return 0;
        if (basis === 'DAILY') return rate * 22;
        if (basis === 'HOURLY') return rate * 176;
        return rate;
      }),
    };
  }, [empList]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="الموظفون والكوادر البشرية"
        subtitle="إدارة الكوادر والمطورين: الرواتب، التنسيب، ملفات التكلفة، وإسناد المشاريع وحساب الربحية المباشرة."
        icon={Users}
        badge={
          <Badge color="indigo" dot>
            {totalEmployees} كادر مسجل
          </Badge>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title="سجل الموظفين والكوادر البشرية"
              filename={`Employees-${today()}`}
              columns={[
                { key: 'code', header: 'الرقم الوظيفي', width: 14 },
                { key: 'fullNameAr', header: 'الاسم بالعربية', width: 25 },
                { key: 'fullNameEn', header: 'الاسم بالإنجليزية', width: 20 },
                { key: 'departmentName', header: 'القسم', width: 22 },
                { key: 'positionTitle', header: 'المسمى الوظيفي', width: 22 },
                { key: 'hireDate', header: 'تاريخ التعيين', width: 14 },
                { key: 'basicSalary', header: 'الراتب الأساسي', width: 18 },
                { key: 'salaryCurrency', header: 'العملة', width: 10 },
                { key: 'costProfileName', header: 'ملف التكلفة', width: 22 },
                { key: 'status', header: 'الحالة', width: 14 },
              ]}
              data={empList}
            />
            <button
              type="button"
              className="btn-secondary text-xs flex items-center gap-1.5"
              onClick={() => setImportingOpen(true)}
              title="استيراد موظفين من ملف Excel (.xlsx) أو CSV"
            >
              <Upload className="size-3.5 text-cyan-600 dark:text-cyan-400" /> استيراد Excel / CSV
            </button>
            <AddButton
              label="تعيين موظف جديد"
              icon={<UserPlus className="size-3.5" />}
              onClick={() => {
                setForm({
                  employmentType: 'FULL_TIME',
                  isBillableResource: true,
                  requiredMarginPct: '25',
                  defaultBillingRate: '1500',
                  defaultBillingBasis: 'DAILY',
                  salaryCurrency: 'SAR',
                  insuranceCurrency: 'SAR',
                  hireDate: today(),
                });
                setErrors({});
                setCreating(true);
              }}
            />
          </div>
        }
      />

      {/* Executive KPI Cards */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="إجمالي الكوادر" value={totalEmployees} tone="indigo" icon={Users} hint="في كافة الفروع والأقسام" />
        <Stat label="الموظفون النشطون" value={activeCount} tone="green" icon={CheckCircle2} progress={activePct} hint={`${activePct}% على رأس العمل حالياً`} />
        <Stat label="الكوادر المفوترة للمشاريع" value={billableCount} tone="cyan" icon={Briefcase} progress={billablePct} hint={`${billablePct}% مورد قابل للفوترة`} />
        <Stat label="مرتبط بملف تكلفة" value={withProfileCount} tone="amber" icon={Wallet} hint="جاهز لحساب التكلفة والربحية" />
      </div>

      {/* HR Operational Alerts Banner */}
      {(hrAlertsQ.data?.items?.length ?? 0) > 0 && (
        <div className="card p-3.5 border-amber-300/80 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/25 flex flex-wrap items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 font-extrabold text-amber-900 dark:text-amber-200">
            <AlertTriangle className="size-4 text-amber-600 shrink-0" />
            <span>تنبيهات الموارد البشرية والالتزامات ({hrAlertsQ.data.totalAlerts})</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 flex-1">
            {hrAlertsQ.data.items.slice(0, 4).map((al: any) => (
              <Link
                key={al.id}
                to={al.link}
                className="inline-flex items-center rounded-lg border border-amber-300/80 bg-white/90 dark:bg-slate-900 dark:border-amber-700/60 px-2.5 py-1 text-[11px] font-bold text-slate-800 dark:text-slate-200 hover:bg-amber-100/60"
                title={al.detail}
              >
                {al.title}
              </Link>
            ))}
          </div>
          <Link to="/hr/leaves" className="font-bold text-brand-700 dark:text-brand-300 hover:underline shrink-0">
            إدارة الإجازات والتنبيهات ←
          </Link>
        </div>
      )}

      {/* HR Visual Analytics Charts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <ExecutiveChartCard
          title="الراتب الأساسي مقابل العائد الشهري التعاقدي للكوادر"
          subtitle="مقارنة تكلفة الكادر مقابل القيمة البيعية الشهرية المستهدفة (22 يوم عمل)"
          icon={BarChart3}
          accent="indigo"
          className="lg:col-span-2"
        >
          <ExecutiveBarChart
            categories={salaryVsBillingChart.categories}
            series={[
              { name: 'العائد الشهري المستهدف', data: salaryVsBillingChart.billing, color: '#10b981', colorEnd: '#059669' },
              { name: 'الراتب الأساسي', data: salaryVsBillingChart.salaries, color: '#4f46e5', colorEnd: '#3730a3' },
            ]}
            height={225}
            unit="SAR"
            emptyText="أضف كوادر ورواتب لعرض مؤشر المقارنة"
          />
        </ExecutiveChartCard>

        <ExecutiveChartCard
          title="توزيع الكوادر حسب الأقسام والتخصص"
          subtitle="هيكل القوى العاملة المسجلة في المنظومة"
          icon={PieChart}
          accent="emerald"
        >
          <ExecutiveDonutChart
            data={deptDistribution}
            centerValue={String(totalEmployees)}
            centerLabel="إجمالي الكوادر"
            height={225}
            unit="موظف"
            emptyText="لا يوجد موظفون"
          />
        </ExecutiveChartCard>
      </div>

      <div className="card">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4 dark:border-slate-800">
          <div className="flex flex-1 items-center gap-3">
            <div className="relative min-w-[240px] max-w-sm flex-1">
              <Search className="pointer-events-none absolute right-3 top-2.5 size-4 text-slate-400" />
              <input
                className="input pr-9"
                placeholder="بحث بالاسم أو الكود الوظيفي..."
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            </div>
            <select className="input w-36" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">جميع الحالات</option>
              {opts(EMPLOYEE_STATUS).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
        </div>

        {list.isLoading ? (
          <Loading />
        ) : list.error ? (
          <ErrorState error={list.error} />
        ) : empList.length === 0 ? (
          <EmptyState
            text="لم يتم إضافة أي موظف حتى الآن. اضغط على زر تعيين موظف جديد لإدخال بيانات الكادر وراتبه وربطه بالمشاريع."
            action={
              <button className="btn-primary" onClick={() => setCreating(true)}>
                <UserPlus className="size-4" /> تعيين موظف جديد
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th className="w-24">الرقم</th>
                  <th>الاسم</th>
                  <th>القسم</th>
                  <th>المسمى الوظيفي</th>
                  <th>تاريخ التعيين</th>
                  <th>الراتب الأساسي</th>
                  <th>سعر الفوترة</th>
                  <th>المشروع المسند</th>
                  <th>ملف التكلفة</th>
                  <th>الحالة</th>
                  <th className="w-32 text-end">الإجراءات</th>
                </tr>
              </thead>
              <tbody>
                {empList.map((e: any) => {
                  const empName = e.fullNameAr || e.full_name_ar || e.fullNameEn || e.code || 'موظف';
                  return (
                    <tr
                      key={e.id}
                      className="cursor-pointer hover:bg-slate-50/80 dark:hover:bg-slate-800/50"
                      onClick={() => nav(`/hr/employees/${e.id}`)}
                    >
                      <td className="num text-start font-mono font-bold text-slate-800 dark:text-slate-200">
                        {e.code}
                      </td>
                      <td>
                        <div className="flex items-center gap-2.5">
                          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-brand-600 to-indigo-600 text-xs font-bold text-white shadow-2xs">
                            {empName.trim().slice(0, 1) || 'م'}
                          </div>
                          <div>
                            <div className="font-bold text-slate-900 dark:text-white">{empName}</div>
                            {e.fullNameEn && <div className="text-[11px] font-mono text-slate-400">{e.fullNameEn}</div>}
                          </div>
                        </div>
                      </td>
                      <td>
                        {e.departmentName ? (
                          <span className="inline-flex items-center rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {e.departmentName}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <span className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          {e.positionTitle ?? '—'}
                        </span>
                      </td>
                      <td className="text-xs font-mono">{date(e.hireDate || e.hire_date)}</td>
                      <td className="num font-bold text-slate-900 dark:text-white">
                        {e.basicSalary !== undefined ? (e.basicSalary ? `${money(e.basicSalary)} ${e.salaryCurrency || 'SAR'}` : '—') : '•••'}
                      </td>
                      <td className="num text-xs font-semibold text-brand-700 dark:text-brand-300">
                        {e.defaultBillingRate ? `${money(e.defaultBillingRate)} ${e.salaryCurrency || 'SAR'}` : '—'}
                      </td>
                      <td onClick={(evt) => evt.stopPropagation()}>
                        {e.primaryProjectName ? (
                          <Link
                            to={e.primaryProjectId ? `/prj/projects/${e.primaryProjectId}` : '/prj/assignments'}
                            className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-xs font-bold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300"
                          >
                            <span>{e.primaryProjectCode ? `${e.primaryProjectCode} — ` : ''}{e.primaryProjectName}</span>
                            {e.totalAllocationPct ? <span className="font-mono text-[10px]">({e.totalAllocationPct}%)</span> : null}
                            {Number(e.activeAssignmentsCount || 0) > 1 ? <span className="font-mono text-[10px]">+{e.activeAssignmentsCount - 1}</span> : null}
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setAssignModalEmp(e)}
                            className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-700 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300 cursor-pointer"
                            title="انقر لتسكين الموظف على مشروع"
                          >
                            <span>متفرغ (Bench) • تسكين +</span>
                          </button>
                        )}
                      </td>
                      <td>
                        {e.costProfileName ? (
                          <span className="inline-flex items-center rounded-lg bg-indigo-50 px-2 py-0.5 text-xs font-semibold text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
                            {e.costProfileName}
                          </span>
                        ) : (
                          <span className="text-xs font-bold text-amber-600">غير محدد</span>
                        )}
                      </td>
                      <td><StatusBadge s={e.status} /></td>
                      <td onClick={(evt) => evt.stopPropagation()}>
                        <ActionGroup>
                          <ActionButton
                            variant="view"
                            title="معاينة الملف والتخصيص"
                            onClick={() => nav(`/hr/employees/${e.id}`)}
                          />
                          <ActionButton
                            variant="edit"
                            title="تعديل بيانات الموظف"
                            onClick={() => nav(`/hr/employees/${e.id}`)}
                          />
                          <ActionButton
                            variant="custom"
                            icon={<FolderPlus className="size-3.5 stroke-[2.2]" />}
                            title="إسناد الموظف إلى مشروع"
                            className="text-emerald-700 bg-emerald-500/10 border-emerald-300/70 hover:bg-emerald-600 hover:text-white dark:text-emerald-300 dark:bg-emerald-500/15 dark:border-emerald-500/30 dark:hover:bg-emerald-500 dark:hover:text-white"
                            onClick={() => setAssignModalEmp(e)}
                          />
                          <ActionButton
                            variant="delete"
                            title="حذف الموظف"
                            onClick={() => setDelEmpTarget(e)}
                          />
                        </ActionGroup>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {list.data?.meta && (
          <div className="border-t border-slate-200 p-3 dark:border-slate-800">
            <Pager
              page={page}
              pageSize={list.data.meta.pageSize}
              total={list.data.meta.total}
              onPage={setPage}
            />
          </div>
        )}
      </div>

      {/* Creation Drawer */}
      <Drawer
        open={creating}
        onClose={() => setCreating(false)}
        size="xl"
        dirty={creating && hireDirty}
        saving={save.isPending}
        onSaveShortcut={handleSaveHire}
        icon={<UserPlus className="size-4" />}
        title="تعيين موظف جديد — دورة العمل المتكاملة"
        subtitle="إدخال البيانات الشخصية والاتصال والتسكين والراتب وربط المشروع في نموذج واحد منظّم"
        footer={
          <>
            <button type="button" className="btn-secondary" disabled={save.isPending} onClick={() => setCreating(false)}>
              إلغاء
            </button>
            <button type="button" className="btn-primary flex items-center gap-1.5" disabled={save.isPending} onClick={handleSaveHire}>
              {save.isPending ? <Spinner /> : <Save className="size-4" />} حفظ واعتماد التعيين
            </button>
          </>
        }
      >
        <div className="space-y-5">
          <div className="rounded-xl border border-brand-200/80 dark:border-brand-800/60 bg-brand-50/70 dark:bg-brand-950/35 p-3.5 text-xs text-brand-900 dark:text-brand-200 leading-relaxed">
            <strong>دورة العمل المترابطة:</strong> يتم إنشاء بيانات الموظف، تسكينه الوظيفي، راتبه وبدلاته، ملف تكلفته، وربطه الأولي بالمشروع في عملية تشغيلية موحدة لضمان احتساب التكلفة والإيراد بدقة.
          </div>
          <EntityForm fields={hireFields} value={form} onChange={setForm} errors={errors} />
        </div>
      </Drawer>

      <EmployeeDeleteDialog
        target={delEmpTarget ? { id: delEmpTarget.id, name: delEmpTarget.fullNameAr || delEmpTarget.code } : null}
        onClose={() => setDelEmpTarget(null)}
        onDone={() => setDelEmpTarget(null)}
      />

      {/* Direct Assignment Modal from Table */}
      {assignModalEmp && (
        <AssignProjectModal
          employee={assignModalEmp}
          open={!!assignModalEmp}
          onClose={() => setAssignModalEmp(null)}
          onSuccess={() => {
            setAssignModalEmp(null);
            qc.invalidateQueries({ queryKey: ['/employees'] });
          }}
        />
      )}

      {/* Bulk CSV / Excel Import Modal */}
      <CsvImportModal
        open={importingOpen}
        onClose={() => setImportingOpen(false)}
        title="الموظفين والكوادر البشرية"
        fields={hireFields}
        path="/employees"
        transformRow={(v) => {
          const body: Record<string, any> = {};
          for (const f of employeeFields) {
            if (v[f.name] !== undefined && v[f.name] !== null) body[f.name] = v[f.name];
          }
          body.employmentType = v.employmentType || 'FULL_TIME';
          body.hireDate = v.hireDate || today();
          body.placement = Object.fromEntries(placementFields.map((f) => [f.name, v[f.name] ?? null]));
          if (v.basicSalary) {
            body.compensation = {
              basicSalary: String(v.basicSalary),
              salaryCurrency: v.salaryCurrency || 'SAR',
              insuranceSalary: String(v.insuranceSalary || '0'),
              insuranceCurrency: v.insuranceCurrency || v.salaryCurrency || 'SAR',
            };
            body.basicSalary = String(v.basicSalary);
            body.salaryCurrency = v.salaryCurrency || 'SAR';
            body.insuranceSalary = String(v.insuranceSalary || '0');
            body.insuranceCurrency = v.insuranceCurrency || v.salaryCurrency || 'SAR';
          }
          body.costProfileId = v.costProfileId ?? null;
          if (v.defaultBillingRate) body.defaultBillingRate = String(v.defaultBillingRate);
          if (v.defaultBillingBasis) body.defaultBillingBasis = v.defaultBillingBasis;
          if (v.fullNameAr) body.fullNameAr = v.fullNameAr;
          if (v.fullNameEn) body.fullNameEn = v.fullNameEn;
          return body;
        }}
        onSuccess={() => {
          qc.invalidateQueries({ queryKey: ['/employees'] });
          qc.invalidateQueries({ queryKey: ['ref'] });
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ employee detail
type Tab = 'info' | 'placement' | 'salary' | 'assignments' | 'service-prices' | 'profitability' | 'cost' | 'custody' | 'payslips' | 'hr_records' | 'docs' | 'preview' | 'status';
const TABS: Array<[Tab, string]> = [
  ['info', 'البيانات الأساسية'],
  ['placement', 'التنسيب الوظيفي'],
  ['salary', 'الراتب والبدلات'],
  ['assignments', 'المشاريع والتخصيص'],
  ['service-prices', 'أسعار الخدمة (Pricing)'],
  ['profitability', 'تحليل الربحية والأداء'],
  ['cost', 'ملف التكلفة والاستثناءات'],
  ['custody', 'العهد والأصول'],
  ['payslips', 'قسائم الرواتب والسلف'],
  ['hr_records', 'الإجازات والعقود والتقييم'],
  ['docs', 'المستندات والعقود'],
  ['preview', 'محاكاة التكلفة الشاملة'],
  ['status', 'الحالة وتاريخ الخروج'],
];

function Effective({ from, to }: { from: string; to: string | null }) {
  const t = today();
  const current = from <= t && (!to || to >= t);
  return (
    <span className="whitespace-nowrap">
      {date(from)} ← {to ? date(to) : 'مفتوح'} {current && <Badge color="green">ساري</Badge>}
    </span>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="card overflow-hidden">
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5 dark:border-slate-800">
        <h3 className="font-semibold">{title}</h3>
        {action}
      </div>
      {children}
    </div>
  );
}

export function EmployeeDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>('info');
  const [modal, setModal] = useState<string | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [assignModalOpen, setAssignModalOpen] = useState(false);
  const [delEmpOpen, setDelEmpOpen] = useState(false);
  const [delVerTarget, setDelVerTarget] = useState<{ kind: string; vid: string } | null>(null);
  const [endOvrTarget, setEndOvrTarget] = useState<string | null>(null);
  const [delOvrTarget, setDelOvrTarget] = useState<string | null>(null);

  const key = ['employee', id];
  const emp = useQuery({ queryKey: key, queryFn: () => api.get<any>(`/employees/${id}`) });

  const refresh = (data?: any) => {
    if (data) qc.setQueryData(key, data);
    else qc.invalidateQueries({ queryKey: key });
    qc.invalidateQueries({ queryKey: ['/employees'] });
    qc.invalidateQueries({ queryKey: ['assignments', 'employee', id] });
  };

  const act = useMutation({
    mutationFn: (f: () => Promise<any>) => f(),
    onSuccess: (d) => {
      toast.success('تم الحفظ بنجاح');
      refresh(d && typeof d === 'object' && d.id ? d : undefined);
    },
    onError: (e) => toast.error(e),
  });

  const removeVersion = (kind: string, vid: string) => {
    setDelVerTarget({ kind, vid });
  };

  const handleDeleteEmployee = () => {
    setDelEmpOpen(true);
  };

  if (emp.isLoading) return <Loading />;
  if (emp.error || !emp.data) return <ErrorState error={emp.error} />;

  const e = emp.data;
  const cleanDisplay = (v: any) =>
    typeof v === 'string' && v.trim() && v.trim() !== 'undefined' && v.trim() !== 'null' ? v.trim() : '';
  const empTitle =
    cleanDisplay(e.fullNameAr) ||
    cleanDisplay(e.full_name_ar) ||
    cleanDisplay(e.fullNameEn) ||
    cleanDisplay(e.nameAr) ||
    (cleanDisplay(e.code) ? `موظف ${e.code}` : 'ملف الموظف');
  const empCode = e.code || '—';
  const empHireDate = e.hireDate || e.hire_date;
  const empTermDate = e.terminationDate || e.termination_date;

  const placements: any[] = Array.isArray(e?.placements) ? e.placements : [];
  const compensations: any[] | null = Array.isArray(e?.compensations)
    ? e.compensations
    : e?.compensations === null
    ? null
    : [];
  const costProfiles: any[] = Array.isArray(e?.costProfiles) ? e.costProfiles : [];
  const overrides: any[] = Array.isArray(e?.overrides) ? e.overrides : [];
  const custodies: any[] = Array.isArray(e?.custodies) ? e.custodies : [];
  const statusHistory: any[] = Array.isArray(e?.statusHistory) ? e.statusHistory : [];
  const documents: any[] = Array.isArray(e?.documents) ? e.documents : [];

  const submit = (path: string) => async (body: Record<string, any>) => {
    const res = await api.post(`/employees/${id}${path}`, body);
    refresh(res);
    return res;
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={empTitle}
        subtitle={`الرقم الوظيفي: ${empCode} — تاريخ التعيين: ${empHireDate ? date(empHireDate) : 'غير محدد'}${empTermDate ? ` — انتهاء الخدمة: ${date(empTermDate)}` : ''}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge s={e.status} />
            <button
              className="btn-primary"
              onClick={() => setEditModalOpen(true)}
              title="تعديل بيانات الموظف الأساسية"
            >
              <Pencil className="size-4" /> تعديل الموظف
            </button>
            <button
              className="btn-primary bg-emerald-600 hover:bg-emerald-700"
              onClick={() => setAssignModalOpen(true)}
              title="ربط الموظف بمشروع وتحديد نسبة التخصيص وسعر الفوترة"
            >
              <FolderPlus className="size-4" /> ربط بمشروع
            </button>
            {e.status !== 'TERMINATED' && (
              <button
                className="btn-secondary text-amber-700 border-amber-300 hover:bg-amber-50 dark:text-amber-300 dark:border-amber-800 dark:hover:bg-amber-950/30"
                onClick={() => setModal('terminate')}
                title="تسجيل خروج الموظف وإقفال التخصيصات والأسعار المفتوحة تلقائياً بتاريخ الخروج"
              >
                <Square className="size-4" /> تسجيل خروج / إنهاء خدمة
              </button>
            )}
            <button
              className="btn-secondary text-rose-600 hover:bg-rose-50 hover:text-rose-700 dark:hover:bg-rose-950/40"
              onClick={handleDeleteEmployee}
              title="حذف الموظف"
            >
              <Trash2 className="size-4" /> حذف
            </button>
            <button
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-l from-rose-600 to-red-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm hover:brightness-110 transition-all"
              onClick={() =>
                void ExportEngine.exportDetailPdf({
                  title: `ملف الموظف التنفيذي: ${empTitle}`,
                  subtitle: `بطاقة الكادر الوظيفي والمالي والارتباطات — الرقم الوظيفي: ${empCode}`,
                  filename: `employee-${empCode}-${today()}`,
                  docNo: empCode,
                  docDate: today(),
                  statusLabel: EMPLOYEE_STATUS[e.status]?.label ?? e.status,
                  statusTone: e.status === 'ACTIVE' ? 'green' : e.status === 'TERMINATED' ? 'red' : 'amber',
                  kpis: [
                    { label: 'الحالة الوظيفية', value: EMPLOYEE_STATUS[e.status]?.label ?? e.status, tone: e.status === 'ACTIVE' ? 'emerald' : 'amber' },
                    { label: 'نوع التوظيف', value: EMPLOYMENT_TYPE[e.employmentType] ?? e.employmentType ?? '—', tone: 'indigo' },
                    { label: 'الراتب الأساسي', value: `${money(compensations?.[0]?.basicSalary ?? e.basicSalary ?? 0)} ${compensations?.[0]?.currencyCode || 'SAR'}`, tone: 'navy' },
                    { label: 'العهد والمستندات', value: `${custodies.length} عهدة • ${documents.length} مستند`, tone: 'sky' },
                  ],
                  metaFields: [
                    { label: 'الاسم بالعربية', value: empTitle },
                    { label: 'الاسم بالإنجليزية', value: e.fullNameEn || '—' },
                    { label: 'الرقم الوظيفي', value: empCode },
                    { label: 'تاريخ التعيين', value: empHireDate ? date(empHireDate) : '—' },
                    { label: 'البريد الإلكتروني', value: e.email || '—' },
                    { label: 'رقم الجوال', value: e.phone || '—' },
                    { label: 'الفرع / القسم', value: `${placements[0]?.branchName || e.branchName || '—'} / ${placements[0]?.departmentName || e.departmentName || '—'}` },
                    { label: 'المسمى الوظيفي', value: placements[0]?.jobTitleName || e.jobTitle || '—' },
                    { label: 'الجنسية / الهوية', value: `${e.nationality || '—'} / ${e.nationalId || '—'}` },
                  ],
                  sections: [
                    ...(compensations && compensations.length > 0
                      ? [
                          {
                            title: 'سجل الرواتب والتعويضات',
                            columns: [
                              { key: 'effectiveFrom', header: 'ساري من', width: 14, type: 'date' as const },
                              { key: 'effectiveTo', header: 'ساري حتى', width: 14 },
                              { key: 'basicSalary', header: 'الراتب الأساسي', width: 16, type: 'currency' as const },
                              { key: 'currencyCode', header: 'العملة', width: 10 },
                              { key: 'reason', header: 'السبب / المبرر', width: 28 },
                            ],
                            data: compensations.map((c: any) => ({ ...c, effectiveTo: c.effectiveTo ? date(c.effectiveTo) : 'مفتوح' })),
                          },
                        ]
                      : []),
                    ...(placements.length > 0
                      ? [
                          {
                            title: 'التدرج والتسكين التنظيمي',
                            columns: [
                              { key: 'effectiveFrom', header: 'من تاريخ', width: 14, type: 'date' as const },
                              { key: 'branchName', header: 'الفرع', width: 18 },
                              { key: 'departmentName', header: 'القسم', width: 18 },
                              { key: 'jobTitleName', header: 'المسمى الوظيفي', width: 22 },
                            ],
                            data: placements,
                          },
                        ]
                      : []),
                  ],
                  signatureLabels: ['إدارة الموارد البشرية', 'المدير المباشر', 'الاعتماد التنفيذي'],
                })
              }
              title="طباعة وتصدير ملف الموظف PDF ملكي (A4)"
            >
              <Printer className="size-4" /> PDF / طباعة ملكية
            </button>
            <Link to="/hr/employees" className="btn-secondary">
              <ArrowRight className="size-4" /> الموظفون
            </Link>
          </div>
        }
      />

      {/* Inter-Module Quick Jump Strip */}
      <div className="print:hidden flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 bg-slate-50/70 dark:bg-[#091020] px-4 py-2.5 text-xs">
        <span className="font-extrabold text-slate-500 dark:text-slate-400">الترابط السريع بين الأقسام:</span>
        <Link
          to="/prj/employee-tracking"
          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 font-bold text-cyan-700 hover:bg-cyan-500/20 dark:text-cyan-300 transition-colors"
        >
          <Briefcase className="size-3.5" /> كروت التشغيل والتتبع
        </Link>
        <Link
          to="/reports/employee-profitability"
          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-bold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300 transition-colors"
        >
          <Landmark className="size-3.5" /> تقرير ربحية الكوادر
        </Link>
        <Link
          to="/cost/profiles"
          className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1 font-bold text-indigo-700 hover:bg-indigo-500/20 dark:text-indigo-300 transition-colors"
        >
          <Building2 className="size-3.5" /> ملفات التكلفة
        </Link>
        <Link
          to="/pay/runs"
          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-bold text-amber-700 hover:bg-amber-500/20 dark:text-amber-300 transition-colors"
        >
          <Wallet className="size-3.5" /> مسيرات الرواتب
        </Link>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
        {TABS.map(([k, l]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`-mb-px border-b-2 px-3 py-2 text-sm ${
              tab === k
                ? 'border-brand-600 font-bold text-brand-700 dark:text-brand-100'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {l}
          </button>
        ))}
      </div>

      {/* Tab Contents */}
      {tab === 'info' && <InfoTab e={e} onSaved={refresh} />}

      {tab === 'placement' && (
        <Section
          title="سجل التنسيب (القسم / الفرع / الوظيفة / مركز التكلفة)"
          action={
            <button className="btn-primary h-8" onClick={() => setModal('placement')}>
              <Plus className="size-4" /> تغيير التنسيب
            </button>
          }
        >
          <table className="table">
            <thead>
              <tr>
                <th>الفترة</th>
                <th>القسم</th>
                <th>الفرع</th>
                <th>الوظيفة</th>
                <th>مركز التكلفة</th>
                <th>المدير</th>
                <th>السبب</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {placements.length === 0 && (
                <tr>
                  <td colSpan={8} className="text-center text-slate-500">لا يوجد تنسيب مسجل</td>
                </tr>
              )}
              {placements.map((p: any, i: number) => (
                <tr key={p.id}>
                  <td><Effective from={p.effectiveFrom} to={p.effectiveTo} /></td>
                  <td>{p.departmentName ?? '—'}</td>
                  <td>{p.branchName ?? '—'}</td>
                  <td>{p.positionTitle ?? '—'}</td>
                  <td>{p.costCenterName ?? '—'}</td>
                  <td>{p.managerName ?? '—'}</td>
                  <td className="text-xs">{p.changeReason}</td>
                  <td>
                    {i === 0 && placements.length > 1 && (
                      <button className="btn-ghost h-7 px-2 text-rose-600" onClick={() => removeVersion('placements', p.id)}>
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {tab === 'salary' && (
        compensations === null ? (
          <EmptyState text="ليست لديك صلاحية عرض الرواتب." />
        ) : (
          <Section
            title="سجل الراتب والبدلات"
            action={
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 hidden md:inline">التعديل يُنشئ إصدارًا جديدًا ويُغلق الإصدار السابق تلقائيًا</span>
                <button className="btn-primary h-8" onClick={() => setModal('salary')}>
                  <Plus className="size-4" /> تعديل الراتب
                </button>
              </div>
            }
          >
            <table className="table">
              <thead>
                <tr>
                  <th>الفترة</th>
                  <th>الأساسي</th>
                  <th>التأميني</th>
                  <th>السبب</th>
                  <th>بواسطة</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {compensations.length === 0 && (
                  <tr>
                    <td colSpan={6} className="text-center text-slate-500">لم يُسجل راتب بعد</td>
                  </tr>
                )}
                {compensations.map((c: any, i: number) => (
                  <tr key={c.id}>
                    <td><Effective from={c.effectiveFrom} to={c.effectiveTo} /></td>
                    <td className="num font-bold text-slate-900 dark:text-white">
                      {money(c.basicSalary)} {c.salaryCurrency || 'SAR'}
                    </td>
                    <td className="num">
                      {money(c.insuranceSalary)} {c.insuranceCurrency || c.salaryCurrency || 'SAR'}
                    </td>
                    <td className="text-xs">{c.changeReason}</td>
                    <td className="text-xs">{c.createdBy || 'المدير التنفيذي'} — {dateTime(c.createdAt)}</td>
                    <td>
                      {i === 0 && compensations.length > 1 && (
                        <button className="btn-ghost h-7 px-2 text-rose-600" onClick={() => removeVersion('compensations', c.id)}>
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="border-t border-slate-200 p-3 text-xs text-slate-500 dark:border-slate-800">
              التعديل يُنشئ إصدارًا جديدًا يبدأ من تاريخ السريان، ويُغلق الإصدار السابق تلقائيًا للحفاظ على السجلات التاريخية المالية وفق Business Process.
            </p>
          </Section>
        )
      )}

      {/* NEW: Assignments & Projects Tab */}
      {tab === 'assignments' && (
        <EmployeeAssignmentsTab
          employee={e}
          onAssignNew={() => setAssignModalOpen(true)}
          onRefresh={refresh}
        />
      )}

      {/* NEW: Service Prices & Overrides Tab (Section 6 & 32#8) */}
      {tab === 'service-prices' && (
        <EmployeeServicePricesTab employee={e} onRefresh={() => refresh()} />
      )}

      {/* NEW: Profitability Tab */}
      {tab === 'profitability' && (
        <EmployeeProfitabilityTab employee={e} />
      )}

      {tab === 'cost' && (
        <div className="space-y-4">
          <Section
            title="ملف التكلفة (Cost Profile)"
            action={
              <div className="flex gap-2">
                <button className="btn-secondary h-8" onClick={() => setModal('endProfile')}>
                  <Square className="size-3.5" /> إنهاء
                </button>
                <button className="btn-primary h-8" onClick={() => setModal('profile')}>
                  <Plus className="size-4" /> إسناد ملف
                </button>
              </div>
            }
          >
            <table className="table">
              <thead>
                <tr>
                  <th>الفترة</th>
                  <th>الملف</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {costProfiles.length === 0 && (
                  <tr>
                    <td colSpan={3} className="text-center text-amber-600">
                      لا يوجد ملف تكلفة؛ لن تُحسب مكونات التكلفة لهذا الموظف.
                    </td>
                  </tr>
                )}
                {costProfiles.map((p: any, i: number) => (
                  <tr key={p.id}>
                    <td><Effective from={p.effectiveFrom} to={p.effectiveTo} /></td>
                    <td>
                      <Link className="text-brand-600 hover:underline" to={`/cost/profiles/${p.profileId}`}>
                        {p.profileCode} — {p.profileName}
                      </Link>
                    </td>
                    <td>
                      {i === 0 && (
                        <button className="btn-ghost h-7 px-2 text-rose-600" onClick={() => removeVersion('cost-profiles', p.id)}>
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>

          <Section
            title="استثناءات المكونات لهذا الموظف"
            action={
              <button className="btn-primary h-8" onClick={() => setModal('override')}>
                <Plus className="size-4" /> إضافة استثناء
              </button>
            }
          >
            <table className="table">
              <thead>
                <tr>
                  <th>المكون</th>
                  <th>الفترة</th>
                  <th>النسبة</th>
                  <th>المبلغ</th>
                  <th>مستبعد</th>
                  <th>السبب</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {overrides.length === 0 && (
                  <tr>
                    <td colSpan={7} className="text-center text-slate-500">
                      لا توجد استثناءات — تُطبق قيم ملف التكلفة القياسي كما هي.
                    </td>
                  </tr>
                )}
                {overrides.map((o: any) => (
                  <tr key={o.id}>
                    <td>{o.componentCode} — {o.componentName}</td>
                    <td><Effective from={o.effectiveFrom} to={o.effectiveTo} /></td>
                    <td className="num">{o.ratePct ? `${o.ratePct}%` : '—'}</td>
                    <td className="num">{o.amount ? `${money(o.amount)} ${o.currencyCode}` : '—'}</td>
                    <td>{o.isExcluded ? <Badge color="red">مستبعد</Badge> : '—'}</td>
                    <td className="text-xs">{o.reason}</td>
                    <td>
                      <div className="flex justify-end gap-1">
                        {!o.effectiveTo && (
                          <button
                            className="btn-ghost h-7 px-2"
                            title="إنهاء"
                            onClick={() => setEndOvrTarget(o.id)}
                          >
                            <Square className="size-3.5" />
                          </button>
                        )}
                        <button
                          className="btn-ghost h-7 px-2 text-rose-600"
                          onClick={() => setDelOvrTarget(o.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        </div>
      )}

      {tab === 'custody' && (
        <Section
          title="العهد (الأصول في عهدة الموظف)"
          action={<Link to="/assets/list" className="btn-secondary h-8">إدارة الأصول</Link>}
        >
          <table className="table">
            <thead>
              <tr>
                <th>رقم الأصل</th>
                <th>الأصل</th>
                <th>الفترة</th>
                <th>ملاحظات</th>
              </tr>
            </thead>
            <tbody>
              {custodies.length === 0 && (
                <tr>
                  <td colSpan={4} className="text-center text-slate-500">لا توجد عهد مسندة للموظف.</td>
                </tr>
              )}
              {custodies.map((c: any) => (
                <tr key={c.id}>
                  <td className="num text-start">
                    <Link className="text-brand-600 hover:underline" to={`/assets/list/${c.assetId}`}>
                      {c.assetNo || c.assetCode || 'AST'}
                    </Link>
                  </td>
                  <td>{c.assetName || c.assetNameAr || 'أصل تشغيلي'}</td>
                  <td><Effective from={c.effectiveFrom || c.assignedDate || today()} to={c.effectiveTo ?? c.returnedDate ?? null} /></td>
                  <td className="text-xs">{c.notes || (c.monthlyDepreciationBase ? `إهلاك شهري: ${money(c.monthlyDepreciationBase)} SAR` : '—')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {tab === 'payslips' && <EmployeePayslipsTab employee={e} />}
      {tab === 'hr_records' && <EmployeeHrRecordsTab employee={e} onRefresh={() => refresh()} />}
      {tab === 'docs' && <DocumentsTab employeeId={id!} docs={documents} onChange={() => refresh()} />}
      {tab === 'preview' && <CostPreview employeeId={id!} />}

      {tab === 'status' && (
        <Section
          title="سجل الحالة"
          action={
            <button className="btn-primary h-8" onClick={() => setModal('status')}>
              تغيير الحالة
            </button>
          }
        >
          <table className="table">
            <thead>
              <tr>
                <th>من</th>
                <th>إلى</th>
                <th>تاريخ السريان</th>
                <th>السبب</th>
                <th>بواسطة</th>
              </tr>
            </thead>
            <tbody>
              {statusHistory.map((h: any) => (
                <tr key={h.id}>
                  <td>{h.oldStatus ? <StatusBadge s={h.oldStatus} /> : '—'}</td>
                  <td><StatusBadge s={h.newStatus} /></td>
                  <td>{date(h.effectiveDate)}</td>
                  <td className="text-xs">{h.reason === 'HIRED' ? 'تعيين' : h.reason}</td>
                  <td className="text-xs">{h.changedBy ?? '—'} — {dateTime(h.changedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}

      {/* Modals */}
      <FormModal
        open={modal === 'placement'}
        title="تغيير التنسيب الوظيفي"
        onClose={() => setModal(null)}
        onSubmit={submit('/placements')}
        initial={{
          ...Object.fromEntries(placementFields.map((f) => [f.name, (placements[0] as any)?.[f.name] ?? ''])),
          effectiveFrom: today(),
        }}
        fields={[
          { name: 'effectiveFrom', label: 'تاريخ السريان', type: 'date', required: true },
          ...placementFields,
          { name: 'reason', label: 'السبب', type: 'textarea', required: true },
        ]}
      />

      <FormModal
        open={modal === 'salary'}
        title="تعديل الراتب والأجر التأميني"
        onClose={() => setModal(null)}
        onSubmit={submit('/compensations')}
        initial={{
          ...(compensations?.[0]
            ? {
                basicSalary: compensations[0].basicSalary,
                salaryCurrency: compensations[0].salaryCurrency,
                insuranceSalary: compensations[0].insuranceSalary,
                insuranceCurrency: compensations[0].insuranceCurrency,
              }
            : {}),
          effectiveFrom: today(),
        }}
        fields={[
          { name: 'effectiveFrom', label: 'تاريخ السريان', type: 'date', required: true },
          ...salaryFields,
          { name: 'reason', label: 'السبب / المبرر', type: 'textarea', required: true },
        ]}
      />

      <FormModal
        open={modal === 'profile'}
        title="إسناد ملف تكلفة"
        onClose={() => setModal(null)}
        onSubmit={submit('/cost-profiles')}
        initial={{ effectiveFrom: today() }}
        fields={[
          { name: 'profileId', label: 'ملف التكلفة', type: 'ref', ref: REF.profile, required: true },
          { name: 'effectiveFrom', label: 'تاريخ السريان', type: 'date', required: true },
        ]}
      />

      <FormModal
        open={modal === 'endProfile'}
        title="إنهاء ملف التكلفة الحالي"
        onClose={() => setModal(null)}
        onSubmit={submit('/cost-profiles/end')}
        initial={{ effectiveTo: today() }}
        fields={[{ name: 'effectiveTo', label: 'آخر يوم', type: 'date', required: true }]}
      />

      <FormModal
        open={modal === 'override'}
        title="استثناء مكون لهذا الموظف"
        onClose={() => setModal(null)}
        onSubmit={submit('/overrides')}
        initial={{ effectiveFrom: today() }}
        note="الاستثناء يغيّر نسبة أو مبلغ المكون لهذا الموظف فقط خلال الفترة المحددة، أو يستبعده تمامًا. إن لم يكن المكون ضمن ملف التكلفة فسيُضاف له."
        fields={[
          { name: 'componentId', label: 'المكون', type: 'ref', ref: REF.component, required: true },
          { name: 'isExcluded', label: 'استبعاد المكون', type: 'bool', default: false },
          { name: 'ratePct', label: 'النسبة %', type: 'decimal' },
          { name: 'amount', label: 'المبلغ الثابت', type: 'decimal' },
          { name: 'currencyCode', label: 'العملة', type: 'ref', ref: REF.currency },
          { name: 'effectiveFrom', label: 'من تاريخ', type: 'date', required: true },
          { name: 'reason', label: 'السبب', type: 'text', required: true },
        ]}
      />

      <FormModal
        open={modal === 'status' || modal === 'terminate'}
        title={modal === 'terminate' ? 'تسجيل خروج / إنهاء خدمة الموظف' : 'تغيير حالة الموظف'}
        onClose={() => setModal(null)}
        onSubmit={submit('/status')}
        note="عند اختيار 'منتهية خدمته' تُغلق التخصيصات وأسعار الخدمة المفتوحة تلقائياً بتاريخ الخروج وتُحسب التكلفة بالتناسب (Proration) حتى تاريخ الخروج."
        initial={{ effectiveDate: today(), newStatus: modal === 'terminate' ? 'TERMINATED' : 'ACTIVE' }}
        fields={[
          { name: 'newStatus', label: 'الحالة الجديدة', type: 'select', options: opts(EMPLOYEE_STATUS), required: true },
          { name: 'effectiveDate', label: 'تاريخ السريان / تاريخ الخروج', type: 'date', required: true },
          { name: 'reason', label: 'السبب / المبرر', type: 'textarea', required: true },
        ]}
      />

      {/* Edit Employee In-Place Modal */}
      {editModalOpen && (
        <EditEmployeeModal
          employee={e}
          open={editModalOpen}
          onClose={() => setEditModalOpen(false)}
          onSuccess={() => {
            setEditModalOpen(false);
            refresh();
          }}
        />
      )}

      {/* Assign Project Modal */}
      {assignModalOpen && (
        <AssignProjectModal
          employee={e}
          open={assignModalOpen}
          onClose={() => setAssignModalOpen(false)}
          onSuccess={() => {
            setAssignModalOpen(false);
            refresh();
          }}
        />
      )}

      <FormModal
        open={!!endOvrTarget}
        title="إنهاء استثناء مكون التكلفة"
        onClose={() => setEndOvrTarget(null)}
        initial={{ effectiveTo: today() }}
        fields={[{ name: 'effectiveTo', label: 'تاريخ آخر يوم للاستثناء *', type: 'date', required: true }]}
        onSubmit={async (b) => {
          if (!endOvrTarget) return;
          const res = await api.post(`/employees/${id}/overrides/${endOvrTarget}/end`, b);
          setEndOvrTarget(null);
          refresh(res);
          toast.success('تم إنهاء الاستثناء بنجاح');
        }}
      />
      <ConfirmDialog
        open={!!delOvrTarget}
        title="حذف استثناء تكلفة"
        message="هل أنت متأكد من حذف هذا الاستثناء للموظف؟"
        busy={act.isPending}
        onClose={() => setDelOvrTarget(null)}
        onConfirm={() => {
          if (!delOvrTarget) return;
          const targetId = delOvrTarget;
          setDelOvrTarget(null);
          act.mutate(() => api.del(`/employees/${id}/overrides/${targetId}`));
        }}
      />
      <ConfirmDialog
        open={!!delVerTarget}
        title="حذف آخر إصدار"
        message="هل أنت متأكد من حذف آخر إصدار؟ (لتصحيح إدخال خاطئ فقط)"
        busy={act.isPending}
        onClose={() => setDelVerTarget(null)}
        onConfirm={() => {
          if (!delVerTarget) return;
          const v = delVerTarget;
          setDelVerTarget(null);
          act.mutate(() => api.del(`/employees/${id}/${v.kind}/${v.vid}`));
        }}
      />
      <EmployeeDeleteDialog
        target={delEmpOpen ? { id: String(id), name: String(empTitle) } : null}
        onClose={() => setDelEmpOpen(false)}
        onDone={() => {
          setDelEmpOpen(false);
          nav('/hr/employees');
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ Employee Assignments Tab
function EmployeeAssignmentsTab({
  employee,
  onAssignNew,
  onRefresh,
}: {
  employee: any;
  onAssignNew: () => void;
  onRefresh: () => void;
}) {
  const toast = useToast();
  const empId = employee.id;
  const [delAsgTarget, setDelAsgTarget] = useState<string | null>(null);
  const [delAsgBusy, setDelAsgBusy] = useState(false);

  const asgQuery = useQuery({
    queryKey: ['assignments', 'employee', empId],
    queryFn: () => api.get<any>('/assignments', { employeeId: empId }),
  });

  const costQuery = useQuery({
    queryKey: ['employee-cost', empId],
    queryFn: () => api.get<any>(`/employees/${empId}/cost`),
  });

  const rawRows = asgQuery.data?.rows || asgQuery.data?.data || asgQuery.data || [];
  const assignments: any[] = Array.isArray(rawRows) ? rawRows : [];

  // Active assignments calculations (100% aligned with computeAssignmentEconomics)
  const t = today();
  const activeAssignments = assignments.filter((a) => (!a.endDate && !a.effectiveTo) || (a.effectiveTo || a.endDate) >= t);

  let totalAllocPct = 0;
  let totalRevenue = 0;

  for (const a of activeAssignments) {
    const workingDays = Math.max(1, Number(a.workingDaysInMonth || 22));
    const isDays = String(a.allocationBasis || '').toUpperCase() === 'DAYS';
    const allocPct = isDays
      ? Number((((Number(a.allocatedDays ?? workingDays)) / workingDays) * 100).toFixed(2))
      : Number(a.allocationPct ?? 100);
    const days = isDays
      ? Number(a.allocatedDays ?? workingDays)
      : Number(((allocPct / 100) * workingDays).toFixed(2));
    totalAllocPct += allocPct;
    const rate = Number(a.unitPriceBase ?? a.billableRate ?? employee.defaultBillingRate ?? 1500);
    const basis = normalizePricingBasis(a.billingBasis, a.pricingBasis, employee.defaultBillingBasis, 'DAILY');
    if (a.monthlyRevenue != null && Number(a.monthlyRevenue) > 0) {
      totalRevenue += Number(a.monthlyRevenue);
    } else if (basis === 'DAILY') {
      totalRevenue += days * rate;
    } else if (basis === 'MONTHLY') {
      totalRevenue += (allocPct / 100) * rate;
    } else {
      totalRevenue += (Number(a.allocatedHours) || days * 8) * rate;
    }
  }

  const unutilizedPct = Math.max(0, 100 - totalAllocPct);
  const overAllocPct = Math.max(0, totalAllocPct - 100);
  const normRatio = totalAllocPct > 100 ? (100 / totalAllocPct) : 1;

  // Full Loaded Direct Cost from Cost Engine (Basic + GOSI + Medical + Asset Depr)
  const basicSalary = Number(employee.basicSalary || employee.compensations?.[0]?.basicSalary || 0);
  const directLoadedCost = costQuery.data?.distributableCostBase != null
    ? Number(costQuery.data.distributableCostBase)
    : basicSalary;
  const unutilizedCost = Math.round((unutilizedPct / 100) * directLoadedCost * 100) / 100;

  const handleDeleteAssignment = (asgId: string) => {
    setDelAsgTarget(asgId);
  };

  return (
    <div className="space-y-4">
      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="إجمالي نسبة التخصيص"
          value={`${totalAllocPct.toFixed(1)}%`}
          hint={overAllocPct > 0 ? `تخصيص زائد بنسبة ${overAllocPct.toFixed(1)}%` : 'من إجمالي وقت العمل'}
          tone={overAllocPct > 0 ? 'red' : totalAllocPct >= 80 ? 'green' : 'blue'}
        />
        <Stat
          label="الوقت غير المستغل (Bench)"
          value={`${unutilizedPct.toFixed(1)}%`}
          hint="طاقة غير مخصصة لمشاريع"
          tone={unutilizedPct > 0 ? 'amber' : 'green'}
        />
        <Stat
          label="تكلفة الوقت غير المستغل"
          value={`${money(unutilizedCost)} ${employee.salaryCurrency || 'SAR'}`}
          hint="تكلفة مباشرة تتحملها الشركة"
          tone={unutilizedCost > 0 ? 'red' : 'green'}
        />
        <Stat
          label="الإيراد الشهري المقدر"
          value={`${money(totalRevenue)} ${employee.salaryCurrency || 'SAR'}`}
          hint="من عقود بيع الخدمة"
          tone="green"
        />
      </div>

      {/* Warnings & Notes */}
      {overAllocPct > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="size-5 shrink-0 text-amber-600" />
          <div>
            <strong>تنبيه التخصيص الزائد ({overAllocPct.toFixed(1)}%):</strong> الموظف مخصص بأكثر من 100% على المشاريع. وفق سياسة دورة العمل في الشركة، يتم تطبيع التوزيع المحاسبي للتكلفة على المشاريع لمنع تكرار تحميل التكلفة، مع قيد كامل إيراد الفوترة لكل مشروع.
          </div>
        </div>
      )}

      {unutilizedPct > 0 && (
        <div className="flex items-center gap-3 rounded-xl border border-sky-300 bg-sky-50 p-3 text-xs text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
          <CheckCircle2 className="size-4 shrink-0 text-sky-600" />
          <div>
            الموظف لديه <strong>{unutilizedPct.toFixed(1)}% وقت متاح (Bench)</strong> بتكلفة {money(unutilizedCost)} {employee.salaryCurrency || 'SAR'} شهرياً جاهزة للإسناد إلى مشاريع جديدة لتعظيم الربحية.
          </div>
        </div>
      )}

      {/* Section Table */}
      <Section
        title="المشاريع المسند إليها الموظف"
        action={
          <button className="btn-primary h-8" onClick={onAssignNew}>
            <FolderPlus className="size-4" /> إسناد لمشروع جديد
          </button>
        }
      >
        {asgQuery.isLoading ? (
          <Loading />
        ) : assignments.length === 0 ? (
          <EmptyState
            text="الموظف متواجد بالكامل على البنش (Bench) بنسبة 100% وتتحمل الشركة تكلفته دون إيراد مقابل. اضغط على زر إسناد لمشروع لربطه بمشروع وتحديد سعر الفوترة."
            action={
              <button className="btn-primary" onClick={onAssignNew}>
                <FolderPlus className="size-4" /> إسناد الموظف لمشروع
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>المشروع والعميل</th>
                  <th>أساس التوزيع</th>
                  <th>نسبة التخصيص</th>
                  <th>أيام العمل</th>
                  <th>سعر الفوترة (Rate)</th>
                  <th>الإيراد الشهري</th>
                  <th>التكلفة المحملة</th>
                  <th>الهامش %</th>
                  <th>فترة التكليف</th>
                  <th className="w-20 text-end">حذف</th>
                </tr>
              </thead>
              <tbody>
                {assignments.map((a: any) => {
                  const workingDays = Math.max(1, Number(a.workingDaysInMonth || 22));
                  const isDays = String(a.allocationBasis || '').toUpperCase() === 'DAYS';
                  const allocPct = isDays
                    ? Number((((Number(a.allocatedDays ?? workingDays)) / workingDays) * 100).toFixed(2))
                    : Number(a.allocationPct ?? 100);
                  const days = isDays
                    ? Number(a.allocatedDays ?? workingDays)
                    : Number(((allocPct / 100) * workingDays).toFixed(2));
                  const rate = Number(a.unitPriceBase ?? a.billableRate ?? employee.defaultBillingRate ?? 1500);
                  const basis = normalizePricingBasis(a.billingBasis, a.pricingBasis, employee.defaultBillingBasis, 'DAILY');
                  let lineRev = Number(a.monthlyRevenue ?? 0);
                  if (!(lineRev > 0)) {
                    if (basis === 'DAILY') lineRev = days * rate;
                    else if (basis === 'MONTHLY') lineRev = (allocPct / 100) * rate;
                    else lineRev = (Number(a.allocatedHours) || days * 8) * rate;
                  }

                  const lineCost = a.allocatedCost != null
                    ? Number(a.allocatedCost)
                    : Math.round(directLoadedCost * (allocPct / 100) * normRatio * 100) / 100;
                  const lineMargin = lineRev > 0 ? (((lineRev - lineCost) / lineRev) * 100).toFixed(1) : '0';

                  return (
                    <tr key={a.id}>
                      <td>
                        <div className="font-bold text-slate-900 dark:text-white">
                          {a.projectId ? (
                            <Link to={`/prj/projects/${a.projectId}`} className="text-brand-600 hover:text-brand-700 hover:underline">
                              {a.projectName || a.projectCode || 'مشروع'}
                            </Link>
                          ) : (
                            a.projectName || a.projectCode || 'مشروع'
                          )}
                        </div>
                        <div className="text-xs text-slate-500">
                          <Link to="/prj/clients" className="hover:text-slate-700 dark:hover:text-slate-300 hover:underline">
                            {a.clientName || 'عميل'}
                          </Link>
                        </div>
                      </td>
                      <td>
                        <span className="inline-flex items-center rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          {a.allocationBasis === 'DAYS' ? 'أيام عمل فعلية' : 'نسبة مئوية %'}
                        </span>
                      </td>
                      <td className="num font-bold text-brand-700 dark:text-brand-300">
                        {allocPct}%
                      </td>
                      <td className="num">{days} يوم</td>
                      <td className="num font-semibold">
                        {money(rate)} {a.billingCurrency || 'SAR'}
                        <span className="text-[10px] text-slate-400">/{basis === 'DAILY' ? 'يوم' : basis === 'MONTHLY' ? 'شهر' : 'ساعة'}</span>
                      </td>
                      <td className="num font-bold text-emerald-600">
                        {money(lineRev)} SAR
                      </td>
                      <td className="num text-slate-600 dark:text-slate-400">
                        {money(lineCost)} SAR
                      </td>
                      <td className="num font-semibold text-slate-900 dark:text-white">
                        {lineMargin}%
                      </td>
                      <td className="text-xs font-mono">
                        <Effective from={a.effectiveFrom || a.startDate} to={a.effectiveTo || a.endDate} />
                      </td>
                      <td className="text-end">
                        <button
                          className="btn-ghost h-7 px-2 text-rose-600 hover:bg-rose-50"
                          title="إلغاء الإسناد"
                          onClick={() => handleDeleteAssignment(a.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      <ConfirmDialog
        open={!!delAsgTarget}
        title="حذف إسناد المشروع"
        message="هل أنت متأكد من إلغاء إسناد الموظف لهذا المشروع؟"
        busy={delAsgBusy}
        onClose={() => setDelAsgTarget(null)}
        onConfirm={async () => {
          if (!delAsgTarget) return;
          setDelAsgBusy(true);
          try {
            await api.del(`/assignments/${delAsgTarget}`);
            toast.success('تم حذف الإسناد بنجاح');
            setDelAsgTarget(null);
            onRefresh();
          } catch (err: any) {
            toast.error(err);
          } finally {
            setDelAsgBusy(false);
          }
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ Employee Profitability Tab
function EmployeeProfitabilityTab({ employee }: { employee: any }) {
  const empId = employee.id;
  const asgQuery = useQuery({
    queryKey: ['assignments', 'employee', empId],
    queryFn: () => api.get<any>('/assignments', { employeeId: empId }),
  });
  const costQuery = useQuery({
    queryKey: ['employee-cost', empId],
    queryFn: () => api.get<any>(`/employees/${empId}/cost`),
  });
  const spQuery = useQuery({
    queryKey: ['service-prices', empId],
    queryFn: () => api.get<any>('/service-prices'),
  });
  const polQuery = useQuery({
    queryKey: ['overhead-policy'],
    queryFn: () => api.get<any>('/overhead-policy'),
  });

  const rawRows = asgQuery.data?.rows || asgQuery.data?.data || asgQuery.data || [];
  const assignments: any[] = (Array.isArray(rawRows) ? rawRows : []).filter(
    (a: any) =>
      a.employeeId === empId ||
      a.employeeId === employee.code ||
      a.employeeCode === employee.code ||
      a.employeeCode === empId ||
      (employee.fullNameAr && (a.employeeName === employee.fullNameAr || a.employeeNameAr === employee.fullNameAr)),
  );
  const servicePrices: any[] = (spQuery.data?.data || spQuery.data || []).filter((sp: any) => !sp.effectiveTo);

  const basicSalary = Number(employee.basicSalary || employee.compensations?.[0]?.basicSalary || 0);
  const insuranceSalary = Number(employee.insuranceSalary || employee.compensations?.[0]?.insuranceSalary || 0);

  // Direct Cost from Live Cost Engine (Basic + Cost Profile + Asset Depreciation + General Variables)
  const directCost = costQuery.data?.distributableCostBase != null
    ? Number(costQuery.data.distributableCostBase)
    : (basicSalary + insuranceSalary * 0.12);
  const policy = polQuery.data || { method: 'PERCENTAGE', rate: '10' };
  const overhead = policy.method === 'PERCENTAGE'
    ? Math.round(directCost * (Number(policy.rate || 10) / 100))
    : policy.method === 'FIXED_PER_EMPLOYEE'
      ? Math.round(Number(policy.rate || 0))
      : Math.round(directCost * 0.1);
  const totalCost = directCost + overhead;

  // Active revenue & allocations
  const t = today();
  const activeAssignments = assignments.filter((a) => (!a.endDate && !a.effectiveTo) || (a.effectiveTo || a.endDate) >= t);

  const resolveAssignmentRev = (a: any) => {
    if (a.monthlyRevenue != null && Number(a.monthlyRevenue) > 0) return Number(a.monthlyRevenue);
    const projectOverride = servicePrices.find((sp: any) => Boolean(sp.projectId) && (sp.employeeId === empId || sp.employeeCode === employee.code) && (sp.projectId === a.projectId || sp.projectCode === a.projectCode));
    const globalSp = servicePrices.find((sp: any) => !sp.projectId && (sp.employeeId === empId || sp.employeeCode === employee.code));
    const rate = Number(projectOverride?.price ?? a.billableRate ?? globalSp?.price ?? employee.defaultBillingRate ?? 1500);
    const basis = normalizePricingBasis(projectOverride?.pricingBasis, a.billingBasis, a.pricingBasis, globalSp?.pricingBasis, employee.defaultBillingBasis, 'DAILY');
    const workingDays = Math.max(1, Number(a.workingDaysInMonth || 22));
    const isDays = String(a.allocationBasis || '').toUpperCase() === 'DAYS';
    const allocPct = isDays ? ((Number(a.allocatedDays ?? workingDays) / workingDays) * 100) : Number(a.allocationPct ?? 100);
    const days = isDays ? Number(a.allocatedDays ?? workingDays) : (allocPct / 100) * workingDays;
    if (basis === 'DAILY') return days * rate;
    if (basis === 'MONTHLY') return (allocPct / 100) * rate;
    return (Number(a.allocatedHours) || days * 8) * rate;
  };

  let totalAllocPct = 0;
  let totalRevenue = 0;

  for (const a of activeAssignments) {
    const allocPct = Number(a.allocationPct ?? (a.allocationBasis === 'DAYS' ? ((Number(a.allocatedDays) || 22) / 22) * 100 : 100));
    totalAllocPct += allocPct;
    totalRevenue += resolveAssignmentRev(a);
  }

  const isOverAllocated = totalAllocPct > 100;
  const overAllocatedPct = Math.max(0, totalAllocPct - 100);
  const normRatio = isOverAllocated ? (100 / totalAllocPct) : 1;
  const unutilizedPct = Math.max(0, 100 - totalAllocPct);
  const unutilizedCost = Math.round((unutilizedPct / 100) * directCost);
  const netProfit = totalRevenue - totalCost;
  const realizedMarginPct = totalRevenue > 0 ? (netProfit / totalRevenue) * 100 : 0;
  const targetMarginPct = Number(employee.targetMarginPct || employee.requiredMarginPct || 25);
  const delta = realizedMarginPct - targetMarginPct;

  return (
    <div className="space-y-4">
      {/* Financial Summary */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Stat label="إجمالي الإيرادات" value={`${money(totalRevenue)} SAR`} hint="عقود بيع الخدمة" tone="green" />
        <Stat label="التكلفة المباشرة" value={`${money(directCost)} SAR`} hint="الراتب + الملف + الإهلاك + المتغيرات" tone="blue" />
        <Stat label="تكلفة البنش (غير المستغلة)" value={`${money(unutilizedCost)} SAR`} hint={isOverAllocated ? `فائض تخصيص +${overAllocatedPct.toFixed(1)}%` : `${unutilizedPct.toFixed(1)}% طاقة مهدورة`} tone={unutilizedCost > 0 ? 'amber' : 'green'} />
        <Stat label={`الأوفر هيد (${policy.method === 'PERCENTAGE' ? `${policy.rate}%` : policy.method})`} value={`${money(overhead)} SAR`} hint="Overhead محمل" />
        <Stat label="صافي الربح المحقق" value={`${money(netProfit)} SAR`} hint={netProfit >= 0 ? 'ربحية موجبة' : 'خسارة تشغيلية'} tone={netProfit >= 0 ? 'green' : 'red'} />
        <Stat label="الهامش المحقق مقابل المستهدف" value={`${realizedMarginPct.toFixed(1)}% / ${targetMarginPct}%`} hint={`الفارق: ${delta >= 0 ? '+' : ''}${delta.toFixed(1)}%`} tone={delta >= 0 ? 'green' : 'red'} />
      </div>

      {isOverAllocated && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <strong>تنبيه تجاوز التخصيص (Over-Allocation — {totalAllocPct.toFixed(1)}%):</strong> تم تطبيع التكلفة المباشرة على المشاريع نسبياً بمعامل ({(normRatio * 100).toFixed(1)}%) بحيث لا تتجاوز إجمالي التكلفة المحمّلة 100% من تكلفة الموظف الشهرية ({money(directCost)} SAR)، مع احتساب كامل إيرادات المشاريع.
        </div>
      )}

      {/* Profitability Breakdown Table */}
      <Section title="توزيع التكاليف والإيرادات والربحية حسب المشاريع">
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>بند التكليف / المشروع</th>
                <th>نسبة التخصيص</th>
                <th>الإيراد المحقق</th>
                <th>التكلفة المباشرة المحملة</th>
                <th>المصروفات الإدارية</th>
                <th>التكلفة الإجمالية</th>
                <th>صافي الربح</th>
                <th>هامش الربح %</th>
              </tr>
            </thead>
            <tbody>
              {activeAssignments.map((a: any) => {
                const allocPct = Number(a.allocationPct ?? (a.allocationBasis === 'DAYS' ? ((Number(a.allocatedDays) || 22) / 22) * 100 : 100));
                const lineRev = resolveAssignmentRev(a);

                const lineDirectCost = Math.round((allocPct / 100) * normRatio * directCost);
                const lineOverhead = Math.round((allocPct / 100) * normRatio * overhead);
                const lineTotalCost = lineDirectCost + lineOverhead;
                const lineProfit = lineRev - lineTotalCost;
                const lineMargin = lineRev > 0 ? ((lineProfit / lineRev) * 100).toFixed(1) : '0';

                return (
                  <tr key={a.id}>
                    <td>
                      <div className="font-bold text-slate-900 dark:text-white">{a.projectName || 'مشروع'}</div>
                      <div className="text-xs text-slate-500">{a.clientName || 'العميل'}</div>
                    </td>
                    <td className="num font-bold">{allocPct}%</td>
                    <td className="num font-bold text-emerald-600">{money(lineRev)} SAR</td>
                    <td className="num">{money(lineDirectCost)} SAR</td>
                    <td className="num">{money(lineOverhead)} SAR</td>
                    <td className="num font-semibold">{money(lineTotalCost)} SAR</td>
                    <td className={`num font-bold ${lineProfit >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                      {money(lineProfit)} SAR
                    </td>
                    <td className="num font-bold">{lineMargin}%</td>
                  </tr>
                );
              })}

              {/* Unutilized Row */}
              {unutilizedPct > 0 && (
                <tr className="bg-amber-50/50 dark:bg-amber-950/20">
                  <td>
                    <div className="font-bold text-amber-900 dark:text-amber-200">
                      الوقت غير المستغل / البنش (Unutilized Bench)
                    </div>
                    <div className="text-xs text-amber-700 dark:text-amber-400">
                      طاقة عمل شاغرة لا تولد إيراداً
                    </div>
                  </td>
                  <td className="num font-bold text-amber-700">{unutilizedPct.toFixed(1)}%</td>
                  <td className="num font-mono text-slate-400">0.00 SAR</td>
                  <td className="num text-amber-700">{money(unutilizedCost)} SAR</td>
                  <td className="num text-slate-500">{money(unutilizedCost * 0.1)} SAR</td>
                  <td className="num font-semibold text-amber-800">{money(unutilizedCost * 1.1)} SAR</td>
                  <td className="num font-bold text-rose-600">-{money(unutilizedCost * 1.1)} SAR</td>
                  <td className="num font-mono text-rose-600">-100.0%</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-slate-300 font-bold dark:border-slate-700">
                <td>الإجمالي الكلي للموظف</td>
                <td className="num">{totalAllocPct.toFixed(1)}%</td>
                <td className="num text-emerald-700">{money(totalRevenue)} SAR</td>
                <td className="num">{money(directCost)} SAR</td>
                <td className="num">{money(overhead)} SAR</td>
                <td className="num">{money(totalCost)} SAR</td>
                <td className={`num ${netProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                  {money(netProfit)} SAR
                </td>
                <td className="num text-brand-700">{realizedMarginPct.toFixed(1)}%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Section>
    </div>
  );
}

// ------------------------------------------------------------------ Employee Service Prices & Adequacy Tab (Sec 6, 8, 26 & 32#8)
function EmployeeServicePricesTab({ employee, onRefresh }: { employee: any; onRefresh: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const base = useBaseCurrency();
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'DEFAULT' | 'OVERRIDE'>('DEFAULT');
  const [endSpId, setEndSpId] = useState<string | null>(null);

  const spQ = useQuery({
    queryKey: ['/service-prices', employee.id],
    queryFn: () => api.get<any>('/service-prices', { employeeId: employee.id }),
  });
  const costQ = useQuery({
    queryKey: ['employee-cost', employee.id],
    queryFn: () => api.get<any>(`/employees/${employee.id}/cost`),
  });

  const allPrices: any[] = (Array.isArray(spQ.data) ? spQ.data : (spQ.data?.data ?? [])).filter(
    (sp: any) => sp.employeeId === employee.id || (employee.code && sp.employeeCode === employee.code),
  );
  const defaultPrices = allPrices.filter((sp) => !sp.projectId);
  const projectOverrides = allPrices.filter((sp) => Boolean(sp.projectId));

  const activeDefault = defaultPrices.find((sp) => !sp.effectiveTo) || defaultPrices[0];
  const monthlyLoadedCost = Number(costQ.data?.distributableCostBase ?? employee.basicSalary ?? 0);
  const dailyCost = monthlyLoadedCost / 22;
  const targetMargin = Number(employee.requiredMarginPct || employee.targetMarginPct || 25);
  const recommendedDailyRate = targetMargin < 100 ? dailyCost / (1 - targetMargin / 100) : dailyCost * 1.25;

  const effPrice = Number(activeDefault?.price ?? employee.defaultBillingRate ?? 0);
  const effBasis = normalizePricingBasis(activeDefault?.pricingBasis, employee.defaultBillingBasis, 'DAILY');
  const effDailyEquivalent = effBasis === 'MONTHLY' ? effPrice / 22 : effBasis === 'HOURLY' ? effPrice * 8 : effPrice;
  const impliedMarginPct = effDailyEquivalent > 0 ? ((effDailyEquivalent - dailyCost) / effDailyEquivalent) * 100 : 0;
  const isAdequate = effDailyEquivalent >= recommendedDailyRate && effDailyEquivalent > 0;
  const isProfitable = effDailyEquivalent > dailyCost;

  const priceFields: FieldDef[] = [
    ...(modalMode === 'OVERRIDE'
      ? [{ name: 'projectId', label: 'المشروع (سعر خاص Override) *', type: 'ref' as const, ref: REF.project, required: true }]
      : []),
    {
      name: 'pricingBasis',
      label: 'أساس التسعير *',
      type: 'select',
      options: [
        { value: 'DAILY', label: 'يومي (Daily)' },
        { value: 'MONTHLY', label: 'شهري (Monthly)' },
        { value: 'HOURLY', label: 'بالساعة (Hourly)' },
      ],
      required: true,
      default: employee.defaultBillingBasis || 'DAILY',
    },
    { name: 'price', label: 'سعر البيع للعميل *', type: 'decimal', required: true, min: 0 },
    { name: 'currencyCode', label: 'العملة *', type: 'ref', ref: REF.currency, required: true, default: 'SAR' },
    { name: 'effectiveFrom', label: 'تاريخ السريان (يغلق السعر المفتوح السابق تلقائياً) *', type: 'date', required: true, default: today() },
    { name: 'effectiveTo', label: 'تاريخ الانتهاء (اختياري)', type: 'date' },
    { name: 'reason', label: 'المبرر / المرجع التعاقدي *', type: 'text', required: true, default: modalMode === 'OVERRIDE' ? 'سعر تعاقدي خاص بالمشروع' : 'تحديث السعر الافتراضي للموظف' },
  ];

  const handleEndPrice = (spId: string) => {
    setEndSpId(spId);
  };

  return (
    <div className="space-y-4">
      {/* KPI Adequacy Strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat
          label="التكلفة اليومية المحملة للموظف"
          value={`${money(dailyCost)} ${base}`}
          hint={`تكلفة شهرية: ${money(monthlyLoadedCost)} ÷ 22 يوم`}
          tone="blue"
        />
        <Stat
          label="أقل سعر يومي يغطي التكلفة والهامش"
          value={`${money(recommendedDailyRate)} ${base}`}
          hint={`بناءً على هامش مستهدف ${targetMargin}%`}
          tone="indigo"
        />
        <Stat
          label="السعر اليومي الفعلي المعتمد"
          value={`${money(effDailyEquivalent)} ${base}`}
          hint={`أساس التسعير الحالي: ${effBasis === 'DAILY' ? 'يومي' : effBasis === 'MONTHLY' ? 'شهري' : 'ساعي'}`}
          tone={isAdequate ? 'green' : isProfitable ? 'amber' : 'red'}
        />
        <Stat
          label="ملاءمة التسعير ومؤشر الربحية"
          value={effDailyEquivalent <= 0 ? 'غير مسعّر' : isAdequate ? `مربح (${impliedMarginPct.toFixed(1)}%)` : isProfitable ? `دون الهامش (${impliedMarginPct.toFixed(1)}%)` : `خسارة (${impliedMarginPct.toFixed(1)}%)`}
          hint={isAdequate ? 'السعر يغطي التكلفة ويحقق الهامش المطلوب' : 'راجع السعر التعاقدي مع العميل'}
          tone={isAdequate ? 'green' : isProfitable ? 'amber' : 'red'}
        />
      </div>

      {/* Default Service Price History */}
      <Section
        title="السعر الافتراضي للموظف وتاريخ تغيراته (Default Service Price)"
        action={
          <button
            className="btn-primary h-8 text-xs"
            onClick={() => {
              setModalMode('DEFAULT');
              setModalOpen(true);
            }}
          >
            <Plus className="size-3.5" /> إصدار سعر افتراضي جديد
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>الأساس</th>
                <th>السعر</th>
                <th>العملة</th>
                <th>فترة السريان</th>
                <th>السبب</th>
                <th className="w-24 text-end">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {defaultPrices.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-center text-slate-500">
                    لا يوجد سجل أسعار مسجل؛ يُستخدم السعر المرجعي ({money(employee.defaultBillingRate || 0)} {employee.defaultBillingBasis || 'DAILY'}).
                  </td>
                </tr>
              ) : (
                defaultPrices.map((sp: any) => (
                  <tr key={sp.id}>
                    <td>{sp.pricingBasis === 'MONTHLY' ? 'شهري' : sp.pricingBasis === 'HOURLY' ? 'ساعي' : 'يومي'}</td>
                    <td className="num font-bold text-emerald-700 dark:text-emerald-400">{money(sp.price)}</td>
                    <td className="font-mono text-xs">{sp.currencyCode || 'SAR'}</td>
                    <td><Effective from={sp.effectiveFrom} to={sp.effectiveTo} /></td>
                    <td className="text-xs text-slate-500">{sp.reason || '—'}</td>
                    <td className="text-end">
                      {!sp.effectiveTo && (
                        <button className="btn-ghost h-7 px-2 text-xs text-rose-600" onClick={() => handleEndPrice(sp.id)}>
                          إنهاء
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Section>

      {/* Project-Specific Overrides */}
      <Section
        title="أسعار المشاريع الخاصة (Project Service Price Overrides)"
        action={
          <button
            className="btn-secondary h-8 text-xs"
            onClick={() => {
              setModalMode('OVERRIDE');
              setModalOpen(true);
            }}
          >
            <Plus className="size-3.5" /> إضافة سعر خاص بمشروع
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="table">
            <thead>
              <tr>
                <th>المشروع</th>
                <th>الأساس</th>
                <th>السعر</th>
                <th>العملة</th>
                <th>فترة السريان</th>
                <th>السبب</th>
                <th className="w-24 text-end">إجراء</th>
              </tr>
            </thead>
            <tbody>
              {projectOverrides.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center text-slate-500">
                    لا توجد أسعار Override مخصصة لمشاريع؛ تُسعر مشاريعه بالسعر الافتراضي للموظف.
                  </td>
                </tr>
              ) : (
                projectOverrides.map((sp: any) => (
                  <tr key={sp.id}>
                    <td>
                      <Link to={`/prj/projects/${sp.projectId}`} className="font-bold text-brand-600 hover:underline">
                        {sp.projectCode ? `${sp.projectCode} — ` : ''}{sp.projectName || 'مشروع'}
                      </Link>
                    </td>
                    <td>{sp.pricingBasis === 'MONTHLY' ? 'شهري' : sp.pricingBasis === 'HOURLY' ? 'ساعي' : 'يومي'}</td>
                    <td className="num font-bold text-indigo-700 dark:text-indigo-400">{money(sp.price)}</td>
                    <td className="font-mono text-xs">{sp.currencyCode || 'SAR'}</td>
                    <td><Effective from={sp.effectiveFrom} to={sp.effectiveTo} /></td>
                    <td className="text-xs text-slate-500">{sp.reason || '—'}</td>
                    <td className="text-end">
                      {!sp.effectiveTo && (
                        <button className="btn-ghost h-7 px-2 text-xs text-rose-600" onClick={() => handleEndPrice(sp.id)}>
                          إنهاء
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Section>

      <FormModal
        open={modalOpen}
        wide
        title={modalMode === 'OVERRIDE' ? `إضافة سعر خاص بمشروع — ${employee.fullNameAr}` : `إصدار سعر خدمة افتراضي جديد — ${employee.fullNameAr}`}
        note="إصدار سعر جديد بتاريخ سريان يُنهي السعر المفتوح السابق تلقائياً دون التأثير على نتائج الشهور التاريخية السابقة."
        fields={priceFields}
        onClose={() => setModalOpen(false)}
        onSubmit={async (b) => {
          await api.post('/service-prices', {
            ...b,
            employeeId: employee.id,
            ...(modalMode === 'DEFAULT' ? { projectId: null } : {}),
          });
          toast.success('تم تسجيل سعر الخدمة وتحديث السجل التاريخي بنجاح');
          qc.invalidateQueries({ queryKey: ['/service-prices'] });
          qc.invalidateQueries({ queryKey: ['/profitability/projects'] });
          qc.invalidateQueries({ queryKey: ['/profitability/employees'] });
          onRefresh();
        }}
      />
      <FormModal
        open={!!endSpId}
        title="إنهاء سريان سعر الخدمة"
        onClose={() => setEndSpId(null)}
        initial={{ effectiveTo: today() }}
        fields={[{ name: 'effectiveTo', label: 'تاريخ آخر يوم لسريان السعر *', type: 'date', required: true }]}
        onSubmit={async (b) => {
          if (!endSpId) return;
          await api.post(`/service-prices/${endSpId}/end`, b);
          toast.success('تم إنهاء سريان السعر بنجاح وتحديث محركات الربحية');
          qc.invalidateQueries();
          setEndSpId(null);
          onRefresh();
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ Quick In-Place Employee Edit Modal
function EditEmployeeModal({
  employee,
  open,
  onClose,
  onSuccess,
}: {
  employee: any;
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const toast = useToast();
  const initialSeed = useMemo(
    () => ({
      fullNameAr: employee.fullNameAr || employee.full_name_ar || '',
      fullNameEn: employee.fullNameEn || employee.full_name_en || '',
      nationalId: employee.nationalId || '',
      email: employee.email || '',
      phone: employee.phone || '',
      requiredMarginPct: employee.requiredMarginPct || '25',
      defaultBillingRate: employee.defaultBillingRate || '1500',
      defaultBillingBasis: employee.defaultBillingBasis || 'DAILY',
      bankName: employee.bankName || '',
      bankAccountNo: employee.bankAccountNo || '',
      iban: employee.iban || '',
      notes: employee.notes || '',
    }),
    [employee]
  );
  const [form, setForm] = useState<Record<string, any>>(initialSeed);
  const [err, setErr] = useState<string | null>(null);

  const dirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initialSeed), [form, initialSeed]);

  const save = useMutation({
    mutationFn: () => api.patch(`/employees/${employee.id}`, form),
    onSuccess: () => {
      toast.success('تم تحديث بيانات الموظف بنجاح');
      onSuccess();
    },
    onError: (err) => toast.error(err),
  });

  const handleSave = () => {
    if (save.isPending) return;
    if (!String(form.fullNameAr || '').trim()) {
      setErr('يرجى إدخال الاسم بالعربية');
      toast.error('يرجى إدخال الاسم بالعربية');
      return;
    }
    setErr(null);
    save.mutate();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="xl"
      dirty={dirty}
      saving={save.isPending}
      onSaveShortcut={handleSave}
      icon={<Pencil className="size-4" />}
      title="تعديل بيانات الموظف الأساسية"
      subtitle={employee.code ? `الرقم الوظيفي: ${employee.code}` : undefined}
      footer={
        <>
          <button type="button" className="btn-secondary" disabled={save.isPending} onClick={onClose}>
            إلغاء
          </button>
          <button type="button" className="btn-primary flex items-center gap-1.5" disabled={save.isPending} onClick={handleSave}>
            {save.isPending ? <Spinner /> : <Save className="size-3.5" />} حفظ التعديلات
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <FormSection title="البيانات الشخصية وبيانات الاتصال" icon={<User className="size-4" />} columns={3}>
          <Field label="الاسم بالعربية" required error={err ?? undefined} className="md:col-span-2">
            <input
              className={`input ${err ? 'input-error' : ''}`}
              autoFocus
              value={form.fullNameAr}
              onChange={(e) => {
                setErr(null);
                setForm({ ...form, fullNameAr: e.target.value });
              }}
            />
          </Field>
          <Field label="الاسم بالإنجليزية">
            <input
              className="input"
              dir="ltr"
              value={form.fullNameEn}
              onChange={(e) => setForm({ ...form, fullNameEn: e.target.value })}
            />
          </Field>
          <Field label="الرقم القومي / الهوية">
            <input
              className="input"
              dir="ltr"
              value={form.nationalId}
              onChange={(e) => setForm({ ...form, nationalId: e.target.value })}
            />
          </Field>
          <Field label="الهاتف" icon={<Phone className="size-3.5" />}>
            <input
              className="input"
              dir="ltr"
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
            />
          </Field>
          <Field label="البريد الإلكتروني" icon={<Mail className="size-3.5" />}>
            <input
              className="input"
              dir="ltr"
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
            />
          </Field>
        </FormSection>

        <FormSection title="تسعير الخدمة والربحية" icon={<Briefcase className="size-4" />} columns={3}>
          <Field label="سعر بيع الخدمة للعميل الافتراضي">
            <input
              className="input font-mono"
              dir="ltr"
              type="number"
              value={form.defaultBillingRate}
              onChange={(e) => setForm({ ...form, defaultBillingRate: e.target.value })}
            />
          </Field>
          <Field label="أساس تسعير الخدمة">
            <SearchableSelect
              clearable={false}
              value={form.defaultBillingBasis}
              onChange={(val) => setForm({ ...form, defaultBillingBasis: val })}
              options={[
                { value: 'DAILY', label: 'يومي (باليوم)' },
                { value: 'MONTHLY', label: 'شهري (بالشهر)' },
                { value: 'HOURLY', label: 'بالساعة' },
              ]}
            />
          </Field>
          <Field label="هامش الربح المطلوب %">
            <input
              className="input font-mono"
              dir="ltr"
              type="number"
              value={form.requiredMarginPct}
              onChange={(e) => setForm({ ...form, requiredMarginPct: e.target.value })}
            />
          </Field>
        </FormSection>

        <FormSection title="الحساب البنكي والملاحظات" icon={<Landmark className="size-4" />} columns={3} collapsible defaultOpen>
          <Field label="البنك">
            <input
              className="input"
              value={form.bankName}
              onChange={(e) => setForm({ ...form, bankName: e.target.value })}
            />
          </Field>
          <Field label="رقم الحساب البنكي">
            <input
              className="input font-mono"
              dir="ltr"
              value={form.bankAccountNo}
              onChange={(e) => setForm({ ...form, bankAccountNo: e.target.value })}
            />
          </Field>
          <Field label="IBAN">
            <input
              className="input font-mono"
              dir="ltr"
              value={form.iban}
              onChange={(e) => setForm({ ...form, iban: e.target.value })}
            />
          </Field>
          <Field label="ملاحظات" className="md:col-span-2 xl:col-span-3">
            <textarea
              className="input h-20 py-2"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </Field>
        </FormSection>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ Assign Employee to Project Modal
function AssignProjectModal({
  employee,
  open,
  onClose,
  onSuccess,
}: {
  employee: any;
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const toast = useToast();
  const empName = employee.fullNameAr || employee.full_name_ar || employee.code || 'الموظف';
  const [form, setForm] = useState<Record<string, any>>({
    projectId: '',
    allocationBasis: 'PERCENTAGE',
    allocationPct: '100',
    allocatedDays: '22',
    workingDaysInMonth: '22',
    billableRate: employee.defaultBillingRate || '1500',
    billingBasis: employee.defaultBillingBasis || 'DAILY',
    billingCurrency: employee.salaryCurrency || 'SAR',
    startDate: today(),
    endDate: '',
    roleTitle: employee.positionTitle || 'مهندس برمجيات',
    notes: 'إسناد الموظف لتنفيذ مهام المشروع',
  });

  const projectsQuery = useQuery({
    queryKey: ['/projects', 1, '', ''],
    enabled: open,
    staleTime: 5 * 60 * 1000,
    queryFn: () => api.get<any>('/projects', { page: 1, pageSize: 100 }),
  });

  const rawProjects = projectsQuery.data?.rows || projectsQuery.data?.data || projectsQuery.data || [];
  const projects: any[] = Array.isArray(rawProjects) ? rawProjects : [];

  const projectOptions = useMemo(
    () =>
      projects.map((p) => ({
        value: p.id,
        label: `${p.code} — ${p.nameAr || p.name}`,
        subLabel: p.clientName || undefined,
      })),
    [projects]
  );

  const assign = useMutation({
    mutationFn: () => {
      if (!form.projectId) throw new Error('يرجى اختيار المشروع المراد ربطه بالموظف');
      const payload = {
        employeeId: employee.id,
        projectId: form.projectId,
        allocationBasis: form.allocationBasis,
        allocationPct: Number(form.allocationPct || 100),
        allocatedDays: Number(form.allocatedDays || 22),
        workingDaysInMonth: Number(form.workingDaysInMonth || 22),
        billableRate: Number(form.billableRate || 1500),
        billingBasis: form.billingBasis,
        billingCurrency: form.billingCurrency,
        startDate: form.startDate,
        endDate: form.endDate || null,
        roleTitle: form.roleTitle,
        notes: form.notes,
      };
      return api.post('/assignments', payload);
    },
    onSuccess: () => {
      toast.success(`تم ربط الموظف ${empName} بالمشروع بنجاح`);
      onSuccess();
    },
    onError: (err) => toast.error(err),
  });

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      dirty={Boolean(form.projectId)}
      saving={assign.isPending}
      onSaveShortcut={() => form.projectId && !assign.isPending && assign.mutate()}
      icon={<FolderPlus className="size-4" />}
      title={`إسناد الموظف: ${empName} إلى مشروع عمل`}
      footer={
        <>
          <button type="button" className="btn-secondary" disabled={assign.isPending} onClick={onClose}>إلغاء</button>
          <button
            type="button"
            className="btn-primary flex items-center gap-1.5"
            disabled={assign.isPending || !form.projectId}
            onClick={() => assign.mutate()}
          >
            {assign.isPending ? <Spinner /> : <Save className="size-3.5" />} إسناد واعتماد التخصيص
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <FormSection title="اختيار المشروع وتفاصيل التخصيص" icon={<FolderPlus className="size-4" />} columns={3}>
          <Field label="المشروع المراد ربطه بالموظف" required className="md:col-span-2 xl:col-span-3">
            <SearchableSelect
              options={projectOptions}
              loading={projectsQuery.isLoading}
              value={form.projectId}
              onChange={(val) => setForm({ ...form, projectId: val })}
              placeholder="— ابحث واختر المشروع —"
              clearable={false}
              autoFocus
            />
          </Field>

          <Field label="أساس التوزيع" required>
            <SearchableSelect
              clearable={false}
              value={form.allocationBasis}
              onChange={(val) => setForm({ ...form, allocationBasis: val })}
              options={[
                { value: 'PERCENTAGE', label: 'نسبة مئوية % (مثال: 100% أو 50%)' },
                { value: 'DAYS', label: 'أيام عمل فعلية (مثال: 22 يوم أو 10 أيام)' },
              ]}
            />
          </Field>

          {form.allocationBasis === 'PERCENTAGE' ? (
            <Field label="نسبة التخصيص %" required>
              <input
                className="input font-mono"
                dir="ltr"
                type="number"
                value={form.allocationPct}
                onChange={(e) => setForm({ ...form, allocationPct: e.target.value })}
              />
            </Field>
          ) : (
            <Field label="أيام العمل المخصصة" required>
              <input
                className="input font-mono"
                dir="ltr"
                type="number"
                value={form.allocatedDays}
                onChange={(e) => {
                  const d = Number(e.target.value || 0);
                  const w = Number(form.workingDaysInMonth || 22);
                  setForm({
                    ...form,
                    allocatedDays: e.target.value,
                    allocationPct: ((d / w) * 100).toFixed(1),
                  });
                }}
              />
            </Field>
          )}

          <Field label="سعر بيع الخدمة على العميل (Override)">
            <input
              className="input font-mono"
              dir="ltr"
              type="number"
              value={form.billableRate}
              onChange={(e) => setForm({ ...form, billableRate: e.target.value })}
            />
          </Field>
        </FormSection>

        <FormSection title="الفوترة والجدول الزمني والدور" icon={<Briefcase className="size-4" />} columns={3}>
          <Field label="أساس تسعير الخدمة">
            <SearchableSelect
              clearable={false}
              value={form.billingBasis}
              onChange={(val) => setForm({ ...form, billingBasis: val })}
              options={[
                { value: 'DAILY', label: 'يومي (باليوم)' },
                { value: 'MONTHLY', label: 'شهري (بالشهر)' },
                { value: 'HOURLY', label: 'بالساعة' },
              ]}
            />
          </Field>

          <Field label="من تاريخ" required>
            <input
              className="input"
              dir="ltr"
              type="date"
              value={form.startDate}
              onChange={(e) => setForm({ ...form, startDate: e.target.value })}
            />
          </Field>

          <Field label="إلى تاريخ (اختياري)">
            <input
              className="input"
              dir="ltr"
              type="date"
              value={form.endDate}
              onChange={(e) => setForm({ ...form, endDate: e.target.value })}
            />
          </Field>

          <Field label="الدور / التكليف بالمشروع" className="md:col-span-2 xl:col-span-3">
            <input
              className="input"
              value={form.roleTitle}
              onChange={(e) => setForm({ ...form, roleTitle: e.target.value })}
            />
          </Field>

          <Field label="ملاحظات الإسناد" className="md:col-span-2 xl:col-span-3">
            <textarea
              className="input h-16 py-2"
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
            />
          </Field>
        </FormSection>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ InfoTab
function InfoTab({ e, onSaved }: { e: any; onSaved: (d: any) => void }) {
  const toast = useToast();
  const [form, setForm] = useState<Record<string, any>>(e);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => setForm(e), [e]);

  const fields = useMemo(() => employeeFields.filter((f) => f.name !== 'code'), []);
  const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(e), [form, e]);

  const save = useMutation({
    mutationFn: () => {
      const body = cleanPayload(fields, form, true);
      for (const k of ['nationalId', 'bankAccountNo', 'iban']) {
        if (typeof body[k] === 'string' && body[k].includes('*')) delete body[k];
      }
      return api.patch<any>(`/employees/${e.id}`, { ...body, rowVersion: e.rowVersion });
    },
    onSuccess: (d) => {
      toast.success('تم حفظ بيانات الموظف بنجاح');
      onSaved(d);
    },
    onError: (err) => {
      setErrors(fieldErrors(err));
      toast.error(err);
    },
  });

  const handleSave = () => {
    if (save.isPending) return;
    const clientErrs = validateFormFields(fields, form, true);
    if (Object.keys(clientErrs).length > 0) {
      setErrors(clientErrs);
      toast.error('يرجى مراجعة الحقول المطلوبة المميزة باللون الأحمر');
      return;
    }
    save.mutate();
  };

  return (
    <div className="space-y-4">
      <EntityForm fields={fields} value={form} onChange={setForm} errors={errors} editing autoFocusFirst={false} />
      <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-[#0c1427]/95 backdrop-blur-md px-5 py-3 shadow-lg">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {isDirty ? (
            <span className="font-semibold text-amber-600 dark:text-amber-400">يوجد تعديلات غير محفوظة في ملف الموظف</span>
          ) : (
            <span>جميع البيانات محدثة ومتطابقة</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {isDirty && (
            <button type="button" className="btn-secondary text-xs" disabled={save.isPending} onClick={() => setForm(e)}>
              تراجع عن التعديلات
            </button>
          )}
          <button type="button" className="btn-primary flex items-center gap-1.5" disabled={save.isPending} onClick={handleSave}>
            {save.isPending ? <Spinner /> : <Save className="size-4" />} حفظ البيانات
          </button>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ DocumentsTab
function DocumentsTab({
  employeeId,
  docs,
  onChange,
}: {
  employeeId: string;
  docs: any[];
  onChange: () => void;
}) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [meta, setMeta] = useState<Record<string, any>>({ docType: 'CONTRACT', title: '' });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [delDocTarget, setDelDocTarget] = useState<any | null>(null);
  const [delDocBusy, setDelDocBusy] = useState(false);

  const upload = async () => {
    setBusy(true);
    try {
      const fd = new FormData();
      for (const [k, v] of Object.entries(meta)) if (v) fd.append(k, String(v));
      if (file) fd.append('file', file);
      await api.post(`/employees/${employeeId}/documents`, fd);
      toast.success('تم رفع المستند بنجاح');
      setOpen(false);
      onChange();
    } catch (e: any) {
      toast.error(e);
    } finally {
      setBusy(false);
    }
  };

  const download = async (d: any) => {
    try {
      const blob = await api.blob(`/employees/${employeeId}/documents/${d.id}/file`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = d.fileName ?? 'document';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      toast.error(e);
    }
  };

  const remove = (d: any) => {
    setDelDocTarget(d);
  };

  const expiring = (d: any) =>
    d.expiryDate && d.expiryDate <= new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);

  return (
    <Section
      title="المستندات"
      action={
        <button
          className="btn-primary h-8"
          onClick={() => {
            setMeta({ docType: 'CONTRACT', title: '' });
            setFile(null);
            setOpen(true);
          }}
        >
          <FileUp className="size-4" /> رفع مستند
        </button>
      }
    >
      <table className="table">
        <thead>
          <tr>
            <th>النوع</th>
            <th>العنوان</th>
            <th>الرقم</th>
            <th>الإصدار</th>
            <th>الانتهاء</th>
            <th>الملف</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {docs.length === 0 && (
            <tr>
              <td colSpan={7} className="text-center text-slate-500">لا توجد مستندات مرفقة</td>
            </tr>
          )}
          {docs.map((d) => (
            <tr key={d.id}>
              <td>{DOC_TYPE[d.docType] ?? d.docType}</td>
              <td>{d.title}</td>
              <td className="num text-start">{d.docNumber ?? '—'}</td>
              <td>{date(d.issueDate)}</td>
              <td>
                {d.expiryDate ? (
                  <span className={expiring(d) ? 'font-medium text-rose-600' : ''}>{date(d.expiryDate)}</span>
                ) : (
                  '—'
                )}
              </td>
              <td className="text-xs">
                {d.fileName ? `${d.fileName} (${Math.ceil(Number(d.sizeBytes) / 1024)} KB)` : '—'}
              </td>
              <td>
                <div className="flex justify-end gap-1">
                  {d.fileName && (
                    <button className="btn-ghost h-7 px-2" onClick={() => download(d)}>
                      <Download className="size-3.5" />
                    </button>
                  )}
                  <button className="btn-ghost h-7 px-2 text-rose-600" onClick={() => remove(d)}>
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="رفع مستند موظف"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setOpen(false)}>إلغاء</button>
            <button className="btn-primary" disabled={busy || !meta.title} onClick={upload}>
              {busy && <Spinner />} رفع
            </button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label="النوع *">
            <select
              className="input"
              value={meta.docType}
              onChange={(e) => setMeta({ ...meta, docType: e.target.value })}
            >
              {opts(DOC_TYPE).map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </Field>
          <Field label="العنوان *">
            <input
              className="input"
              value={meta.title}
              onChange={(e) => setMeta({ ...meta, title: e.target.value })}
            />
          </Field>
          <Field label="رقم المستند">
            <input
              className="input"
              dir="ltr"
              value={meta.docNumber ?? ''}
              onChange={(e) => setMeta({ ...meta, docNumber: e.target.value })}
            />
          </Field>
          <Field label="تاريخ الإصدار">
            <input
              className="input"
              type="date"
              value={meta.issueDate ?? ''}
              onChange={(e) => setMeta({ ...meta, issueDate: e.target.value })}
            />
          </Field>
          <Field label="تاريخ الانتهاء">
            <input
              className="input"
              type="date"
              value={meta.expiryDate ?? ''}
              onChange={(e) => setMeta({ ...meta, expiryDate: e.target.value })}
            />
          </Field>
          <Field label="الملف (حتى 10 ميجابايت)">
            <input
              className="input py-1.5"
              type="file"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
          </Field>
          <Field label="ملاحظات" className="col-span-2">
            <textarea
              className="input h-16 py-2"
              value={meta.notes ?? ''}
              onChange={(e) => setMeta({ ...meta, notes: e.target.value })}
            />
          </Field>
        </div>
      </Modal>
      <ConfirmDialog
        open={!!delDocTarget}
        title="حذف مستند موظف"
        message={delDocTarget ? `هل أنت متأكد من حذف المستند "${delDocTarget.title}"؟` : ''}
        busy={delDocBusy}
        onClose={() => setDelDocTarget(null)}
        onConfirm={async () => {
          if (!delDocTarget) return;
          setDelDocBusy(true);
          try {
            await api.del(`/employees/${employeeId}/documents/${delDocTarget.id}`);
            toast.success('تم حذف المستند بنجاح');
            setDelDocTarget(null);
            onChange();
          } catch (e: any) {
            toast.error(e);
          } finally {
            setDelDocBusy(false);
          }
        }}
      />
    </Section>
  );
}

// ------------------------------------------------------------------ Employee Payslips & Loans Tab
function EmployeePayslipsTab({ employee }: { employee: any }) {
  const payslips: any[] = Array.isArray(employee?.payslips) ? employee.payslips : [];
  const loans: any[] = Array.isArray(employee?.loans) ? employee.loans : [];

  const exportEmployeePayslip = (ps: any) => {
    void ExportEngine.exportDetailPdf({
      title: `قسيمة راتب شهرية — ${employee.fullNameAr}`,
      subtitle: `مسيّر #${ps.runNo} • فترة ${ps.periodName}`,
      filename: `payslip-${employee.code}-${ps.runNo}`,
      docNo: `${ps.runNo}-${employee.code}`,
      docDate: today(),
      periodLabel: ps.periodName,
      statusLabel: ps.runStatus === 'POSTED' ? 'معتمد ومرحل' : ps.runStatus,
      statusTone: ps.runStatus === 'POSTED' ? 'green' : 'amber',
      kpis: [
        { label: 'إجمالي الاستحقاق', value: `${money(ps.grossBase)} SAR`, tone: 'indigo' },
        { label: 'الاستقطاعات والسلف', value: `${money(Number(ps.deductionsBase || 0) + Number(ps.loanDeductionsBase || 0))} SAR`, tone: 'amber' },
        { label: 'صافي الراتب المستحق', value: `${money(ps.netPayableBase)} SAR`, tone: 'emerald' },
      ],
      metaFields: [
        { label: 'الاسم الكامل', value: employee.fullNameAr },
        { label: 'الرقم الوظيفي', value: employee.code },
        { label: 'القسم / الوظيفة', value: `${employee.departmentName || '—'} / ${employee.positionTitle || '—'}` },
        { label: 'عملة ومبلغ الصرف البنكي', value: `${ps.payoutCurrency || 'SAR'} ${money(ps.payoutAmount || ps.netPayableBase)}` },
        { label: 'IBAN / الحساب البنكي', value: ps.iban || employee.iban || employee.bankAccountNo || '—' },
      ],
      sections: [
        {
          title: 'تفاصيل الاستحقاقات والاستقطاعات',
          columns: [
            { key: 'label', header: 'البند', width: 42 },
            { key: 'kind', header: 'النوع', width: 20 },
            { key: 'amount', header: 'المبلغ (SAR)', width: 24, type: 'currency' },
          ],
          data: [
            { label: 'الراتب الأساسي', kind: 'استحقاق', amount: Number(ps.salaryBase || 0) },
            { label: 'المكافآت والحوافز', kind: 'استحقاق', amount: Number(ps.bonusesBase || 0) },
            { label: 'ساعات العمل الإضافي', kind: 'استحقاق', amount: Number(ps.overtimeBase || 0) },
            { label: 'البدلات والمخصصات', kind: 'استحقاق', amount: Number(ps.allowancesBase || 0) },
            { label: 'خصومات الغياب والجزاءات', kind: 'استقطاع', amount: Number(ps.deductionsBase || 0) },
            { label: 'استقطاع قسط السلفة', kind: 'استقطاع', amount: Number(ps.loanDeductionsBase || 0) },
            { label: 'صافي المستحق للصرف', kind: 'الصافي', amount: Number(ps.netPayableBase || 0) },
          ],
        },
      ],
      totalAmountForTafqeet: Number(ps.netPayableBase || 0),
      signatureLabels: ['الموارد البشرية', 'الإدارة المالية', 'الموظف'],
    });
  };

  return (
    <div className="space-y-4">
      <Section
        title="سجل قسائم الرواتب الشهرية (Payslips)"
        action={
          <Link to="/pay/runs" className="btn-secondary h-8 text-xs">
            مركز مسيّرات الرواتب
          </Link>
        }
      >
        {payslips.length === 0 ? (
          <EmptyState text="لم تصدر قسائم رواتب لهذا الموظف بعد." />
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>رقم المسيّر</th>
                  <th>الفترة المالية</th>
                  <th className="num">الأساسي</th>
                  <th className="num">الإضافي والمكافآت</th>
                  <th className="num">خصومات</th>
                  <th className="num">قسط سلفة</th>
                  <th className="num">الصافي</th>
                  <th>عملة الصرف</th>
                  <th>الحالة</th>
                  <th className="w-28 text-end">قسيمة PDF</th>
                </tr>
              </thead>
              <tbody>
                {payslips.map((ps: any) => (
                  <tr key={ps.runId || ps.id}>
                    <td className="font-mono font-bold text-xs">{ps.runNo}</td>
                    <td>{ps.periodName}</td>
                    <td className="num">{money(ps.salaryBase)}</td>
                    <td className="num text-emerald-700">{money(Number(ps.bonusesBase || 0) + Number(ps.overtimeBase || 0) + Number(ps.allowancesBase || 0))}</td>
                    <td className="num text-rose-600">{money(ps.deductionsBase)}</td>
                    <td className="num text-amber-700">{money(ps.loanDeductionsBase)}</td>
                    <td className="num font-bold text-brand-700 dark:text-brand-300">{money(ps.netPayableBase)}</td>
                    <td className="font-mono text-xs">{ps.payoutCurrency || 'SAR'} ({money(ps.payoutAmount || ps.netPayableBase)})</td>
                    <td>
                      <Badge color={ps.runStatus === 'POSTED' ? 'green' : 'amber'}>
                        {ps.paymentStatus === 'PAID' ? 'تم التحويل' : ps.runStatus === 'POSTED' ? 'مرحّل' : ps.runStatus}
                      </Badge>
                    </td>
                    <td className="text-end">
                      <button
                        type="button"
                        className="btn-ghost h-7 px-2 text-xs text-rose-600 inline-flex items-center gap-1"
                        onClick={() => exportEmployeePayslip(ps)}
                      >
                        <FileText className="size-3.5" /> طباعة PDF
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section
        title="سجل السلف والقروض الشخصية للموظف"
        action={<Link to="/pay/loans" className="btn-secondary h-8 text-xs">إدارة القروض والسلف</Link>}
      >
        {loans.length === 0 ? (
          <EmptyState text="لا توجد سلف أو قروض مسجلة على هذا الموظف." />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>رقم السلفة</th>
                <th className="num">أصل المبلغ</th>
                <th className="num">عدد الأقساط</th>
                <th className="num">المسدّد</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {loans.map((l: any) => {
                const paidCount = (l.installments_list || []).filter((x: any) => x.status === 'DEDUCTED').length;
                return (
                  <tr key={l.id}>
                    <td className="font-mono font-bold">{l.loanNo}</td>
                    <td className="num font-bold">{money(l.principalBase || l.principalAmount)} SAR</td>
                    <td className="num">{paidCount} / {l.installments || (l.installments_list?.length ?? 1)}</td>
                    <td className="num text-emerald-700">{money(paidCount * Number(l.installmentAmount || 0))} SAR</td>
                    <td>
                      <Badge color={l.status === 'COMPLETED' ? 'green' : l.status === 'CANCELLED' ? 'red' : 'blue'}>
                        {l.status === 'COMPLETED' ? 'مكتمل السداد' : l.status === 'CANCELLED' ? 'ملغى' : 'نشط'}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Section>
    </div>
  );
}

// ------------------------------------------------------------------ Employee Leaves, Contracts Compliance & Appraisals Tab
function EmployeeHrRecordsTab({ employee, onRefresh }: { employee: any; onRefresh: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [addLeaveOpen, setAddLeaveOpen] = useState(false);
  const [addApprOpen, setAddApprOpen] = useState(false);
  const [delApprId, setDelApprId] = useState<string | null>(null);

  const leaves: any[] = Array.isArray(employee?.leaves) ? employee.leaves : [];
  const bal = employee?.leaveBalances || { annualQuota: 21, usedAnnual: 0, remainingAnnual: 21, usedSick: 0, usedUnpaid: 0, pendingCount: 0 };
  const appraisals: any[] = Array.isArray(employee?.appraisals) ? employee.appraisals : [];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="الرصيد السنوي المتاح" value={`${bal.remainingAnnual} / ${bal.annualQuota} يوم`} hint={`مستخدم: ${bal.usedAnnual} يوم`} tone="green" icon={Calendar} />
        <Stat label="الإجازات المرضية" value={`${bal.usedSick} يوم`} hint="إجمالي أيام الإجازات المرضية" tone="blue" />
        <Stat label="بدون راتب (تُخصم آلياً)" value={`${bal.usedUnpaid} يوم`} hint="مرتبطة تلقائياً بخصومات الرواتب" tone={bal.usedUnpaid > 0 ? 'amber' : undefined} />
        <Stat label="تواريخ العقد والالتزامات" value={employee.contractEndDate ? date(employee.contractEndDate) : 'عقد غير محدد'} hint={`الإقامة: ${employee.iqamaExpiryDate ? date(employee.iqamaExpiryDate) : '—'} | التجربة: ${employee.probationEndDate ? date(employee.probationEndDate) : '—'}`} tone="indigo" />
      </div>

      <Section
        title="سجل إجازات وغيابات الموظف"
        action={
          <div className="flex items-center gap-2">
            <Link to="/hr/leaves" className="btn-secondary h-8 text-xs">لوحة الإجازات الشاملة</Link>
            <button className="btn-primary h-8 text-xs" onClick={() => setAddLeaveOpen(true)}>
              <Plus className="size-3.5" /> تسجيل إجازة للموظف
            </button>
          </div>
        }
      >
        {leaves.length === 0 ? (
          <EmptyState text="لا توجد إجازات أو غيابات مسجلة لهذا الموظف." />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>نوع الإجازة</th>
                <th>من</th>
                <th>إلى</th>
                <th className="num">الأيام</th>
                <th>السبب</th>
                <th>الحالة</th>
              </tr>
            </thead>
            <tbody>
              {leaves.map((l: any) => (
                <tr key={l.id}>
                  <td className="font-medium">{LEAVE_TYPE[l.leaveType] ?? l.leaveType}</td>
                  <td className="font-mono text-xs">{date(l.startDate)}</td>
                  <td className="font-mono text-xs">{date(l.endDate)}</td>
                  <td className="num font-bold">{l.daysCount} يوم</td>
                  <td className="text-xs text-slate-600">{l.reason || '—'}</td>
                  <td>
                    <Badge color={LEAVE_STATUS[l.status]?.color}>{LEAVE_STATUS[l.status]?.label ?? l.status}</Badge>
                    {l.linkedDeductionAmount && (
                      <span className="ms-1.5 text-[10px] font-bold text-rose-600">خصم {money(l.linkedDeductionAmount)} SAR</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section
        title="تقييمات الأداء السنوية والدورية (Performance Appraisals)"
        action={
          <button className="btn-primary h-8 text-xs" onClick={() => setAddApprOpen(true)}>
            <Award className="size-3.5" /> إضافة تقييم أداء
          </button>
        }
      >
        {appraisals.length === 0 ? (
          <EmptyState text="لا توجد تقييمات أداء مسجلة بعد." />
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>فترة التقييم</th>
                <th>تاريخ المراجعة</th>
                <th className="num">الدرجة (من 5)</th>
                <th>التقدير</th>
                <th>نقاط القوة والتطوير</th>
                <th>المقيّم</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {appraisals.map((a: any) => (
                <tr key={a.id}>
                  <td className="font-bold">{a.periodName}</td>
                  <td className="font-mono text-xs">{date(a.reviewDate)}</td>
                  <td className="num font-bold text-indigo-700 dark:text-indigo-300">{Number(a.score).toFixed(1)} / 5</td>
                  <td><Badge color={Number(a.score) >= 4 ? 'green' : Number(a.score) >= 3 ? 'blue' : 'amber'}>{a.ratingLabel}</Badge></td>
                  <td className="text-xs text-slate-600 dark:text-slate-300">{a.strengths || a.goals || a.notes || '—'}</td>
                  <td className="text-xs">{a.reviewerName}</td>
                  <td className="text-end">
                    <button className="btn-ghost h-7 px-2 text-rose-600" onClick={() => setDelApprId(a.id)}>
                      <Trash2 className="size-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <FormModal
        open={addLeaveOpen}
        title={`تسجيل إجازة للموظف — ${employee.fullNameAr}`}
        onClose={() => setAddLeaveOpen(false)}
        initial={{ startDate: today(), endDate: today(), leaveType: 'ANNUAL', autoApprove: false }}
        fields={[
          { name: 'leaveType', label: 'نوع الإجازة *', type: 'select', options: opts(LEAVE_TYPE), required: true },
          { name: 'startDate', label: 'من تاريخ *', type: 'date', required: true },
          { name: 'endDate', label: 'إلى تاريخ *', type: 'date', required: true },
          { name: 'reason', label: 'السبب / الملاحظات *', type: 'textarea', required: true },
          { name: 'autoApprove', label: 'اعتماد فوري (تُخصم تلقائياً من الرواتب إذا كانت بدون راتب)', type: 'bool', default: false },
        ]}
        onSubmit={async (b) => {
          await api.post('/leaves', { ...b, employeeId: employee.id });
          toast.success('تم تسجيل طلب الإجازة بنجاح');
          qc.invalidateQueries({ queryKey: ['/leaves'] });
          qc.invalidateQueries({ queryKey: ['/hr/alerts'] });
          setAddLeaveOpen(false);
          onRefresh();
        }}
      />

      <FormModal
        open={addApprOpen}
        title={`إضافة تقييم أداء — ${employee.fullNameAr}`}
        onClose={() => setAddApprOpen(false)}
        initial={{ periodName: new Date().toISOString().slice(0, 7), reviewDate: today(), score: '4.5' }}
        fields={[
          { name: 'periodName', label: 'دورة / فترة التقييم *', type: 'text', required: true },
          { name: 'reviewDate', label: 'تاريخ المراجعة *', type: 'date', required: true },
          { name: 'score', label: 'التقييم الرقمي (1 إلى 5) *', type: 'decimal', min: 1, max: 5, required: true },
          { name: 'reviewerName', label: 'المسؤول المقيّم', type: 'text', default: 'المدير التنفيذي' },
          { name: 'strengths', label: 'نقاط القوة والإنجازات', type: 'textarea' },
          { name: 'goals', label: 'أهداف التطوير القادمة', type: 'textarea' },
        ]}
        onSubmit={async (b) => {
          await api.post(`/employees/${employee.id}/appraisals`, b);
          toast.success('تم حفظ تقييم الأداء بنجاح');
          setAddApprOpen(false);
          onRefresh();
        }}
      />

      <ConfirmDialog
        open={!!delApprId}
        title="حذف تقييم أداء"
        message="هل أنت متأكد من حذف هذا التقييم من ملف الموظف؟"
        onClose={() => setDelApprId(null)}
        onConfirm={async () => {
          if (!delApprId) return;
          await api.del(`/employees/${employee.id}/appraisals/${delApprId}`);
          toast.success('تم حذف التقييم');
          setDelApprId(null);
          onRefresh();
        }}
      />
    </div>
  );
}

// ------------------------------------------------------------------ Cost Simulator
export function CostLinesTable({ lines, base }: { lines: any[]; base: string }) {
  return (
    <table className="table">
      <thead>
        <tr>
          <th>المكون</th>
          <th>الطبيعة</th>
          <th>أيام</th>
          <th>المبلغ</th>
          <th>سعر الصرف</th>
          <th>بالعملة الأساسية ({base})</th>
          <th>الربحية</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((l) => (
          <tr key={`${l.componentId}-${l.currencyCode}`}>
            <td>{l.code} — {l.nameAr}</td>
            <td className="text-xs">
              {l.nature === 'EMPLOYEE_DEDUCTION' || l.nature === 'TAX' ? (
                <Badge color="amber">استقطاع</Badge>
              ) : (
                <Badge color="blue">تكلفة</Badge>
              )}
            </td>
            <td className="num">{l.activeDays}</td>
            <td className="num">{money(l.amount)} {l.currencyCode}</td>
            <td className="num text-xs">{Number(l.exchangeRate)}</td>
            <td className="num font-medium">{money(l.amountBase)}</td>
            <td className="text-xs">{l.profitabilityTreatment === 'DISTRIBUTE' ? 'تُوزع' : 'مستبعدة'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function CostPreview({ employeeId }: { employeeId: string }) {
  const base = useBaseCurrency();
  const [periodId, setPeriodId] = useState('');
  const cost = useQuery({
    queryKey: ['employee-cost', employeeId, periodId],
    queryFn: () => api.get<any>(`/employees/${employeeId}/cost`, periodId ? { periodId } : {}),
  });

  return (
    <div className="space-y-4">
      <div className="flex items-end gap-3">
        <Field label="الفترة المالية">
          <PeriodSelect value={periodId} onChange={setPeriodId} />
        </Field>
        <p className="pb-2 text-xs text-slate-500">
          حساب فعلي وتفصيلي من الراتب الساري وملف التكلفة والاستثناءات والعهد والأصول، بالتناسب وفق أيام التقويم الفعلي.
        </p>
      </div>

      {cost.isLoading ? (
        <Loading />
      ) : cost.error ? (
        <ErrorState error={cost.error} />
      ) : cost.data && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="أيام العمل في الفترة" value={`${cost.data.employedDays} / ${cost.data.periodDays}`} />
            <Stat label="إجمالي التكلفة" value={money(cost.data.totalCostBase)} hint={base} tone="blue" />
            <Stat label="القابلة للتوزيع على المشاريع" value={money(cost.data.distributableCostBase)} hint={base} tone="green" />
            <Stat label="استقطاعات الموظف" value={money(cost.data.totalDeductionsBase)} hint="ليست تكلفة على الشركة" />
          </div>
          <div className="card overflow-x-auto">
            {cost.data.lines?.length === 0 ? (
              <EmptyState text="لا توجد مكونات تكلفة لهذه الفترة (تأكد من سريان الراتب وملف التكلفة)." />
            ) : (
              <CostLinesTable lines={cost.data.lines || []} base={cost.data.baseCurrency || base} />
            )}
          </div>
        </>
      )}
    </div>
  );
}
