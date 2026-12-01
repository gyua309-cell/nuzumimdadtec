import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  Clock,
  Plus,
  Search,
  Trash2,
  Users,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { date, money, today } from '../lib/format';
import { LEAVE_STATUS, LEAVE_TYPE, opts } from '../lib/labels';
import { ExportColumnDef } from '../engine/export-engine';
import { ExportMenu } from '../components/ExportMenu';
import { FormModal, REF } from '../components/forms';
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Loading,
  PageHeader,
  ReasonDialog,
  Stat,
  useToast,
} from '../components/ui';

type TabKey = 'requests' | 'attendance' | 'balances' | 'alerts';

const ATTENDANCE_STATUS: Record<string, { label: string; color: 'green' | 'amber' | 'red' | 'blue' | 'slate' }> = {
  PRESENT: { label: 'حاضر منتظم', color: 'green' },
  LATE: { label: 'تأخير صباحي', color: 'amber' },
  ABSENT: { label: 'غياب بدون عذر', color: 'red' },
  OVERTIME: { label: 'دوام بساعات إضافية', color: 'blue' },
  REMOTE: { label: 'عمل عن بُعد', color: 'slate' },
};

export function LeavesPage() {
  const qc = useQueryClient();
  const toast = useToast();

  const [tab, setTab] = useState<TabKey>('requests');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [attModalOpen, setAttModalOpen] = useState(false);
  const [approveTarget, setApproveTarget] = useState<any | null>(null);
  const [rejectTarget, setRejectTarget] = useState<any | null>(null);
  const [cancelTarget, setCancelTarget] = useState<any | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<any | null>(null);
  const [delAttTarget, setDelAttTarget] = useState<any | null>(null);

  const leavesQ = useQuery({
    queryKey: ['/leaves'],
    queryFn: () => api.get<any>('/leaves'),
  });

  const attendanceQ = useQuery({
    queryKey: ['/attendance'],
    queryFn: () => api.get<any>('/attendance'),
  });

  const balancesQ = useQuery({
    queryKey: ['/leaves/balances'],
    queryFn: () => api.get<any>('/leaves/balances'),
  });

  const alertsQ = useQuery({
    queryKey: ['/hr/alerts'],
    queryFn: () => api.get<any>('/hr/alerts'),
  });

  const allLeaves: any[] = useMemo(() => {
    const raw = leavesQ.data;
    return Array.isArray(raw) ? raw : (raw?.data ?? []);
  }, [leavesQ.data]);

  const allAttendance: any[] = useMemo(() => {
    const raw = attendanceQ.data;
    return Array.isArray(raw) ? raw : (raw?.data ?? []);
  }, [attendanceQ.data]);

  const balances: any[] = useMemo(() => {
    const raw = balancesQ.data;
    return Array.isArray(raw) ? raw : (raw?.data ?? []);
  }, [balancesQ.data]);

  const alertsPayload = alertsQ.data ?? {};
  const alertItems: any[] = useMemo(() => {
    return Array.isArray(alertsPayload?.items) ? alertsPayload.items : [];
  }, [alertsPayload]);

  const filteredLeaves = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allLeaves.filter((l: any) => {
      if (statusFilter && l.status !== statusFilter) return false;
      if (typeFilter && l.leaveType !== typeFilter) return false;
      if (!q) return true;
      const empName = String(l.employeeName ?? l.employee?.fullNameAr ?? '').toLowerCase();
      const empCode = String(l.employeeCode ?? l.employee?.code ?? '').toLowerCase();
      const dept = String(l.departmentName ?? '').toLowerCase();
      const reason = String(l.reason ?? '').toLowerCase();
      return empName.includes(q) || empCode.includes(q) || dept.includes(q) || reason.includes(q);
    });
  }, [allLeaves, search, statusFilter, typeFilter]);

  const filteredBalances = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return balances;
    return balances.filter((b: any) => {
      const name = String(b.employeeName ?? '').toLowerCase();
      const code = String(b.employeeCode ?? '').toLowerCase();
      const dept = String(b.departmentName ?? '').toLowerCase();
      return name.includes(q) || code.includes(q) || dept.includes(q);
    });
  }, [balances, search]);

  const filteredAlerts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return alertItems;
    return alertItems.filter((a: any) => {
      const title = String(a.title ?? '').toLowerCase();
      const detail = String(a.detail ?? '').toLowerCase();
      return title.includes(q) || detail.includes(q);
    });
  }, [alertItems, search]);

  const filteredAttendance = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return allAttendance;
    return allAttendance.filter((a: any) =>
      String(a.employeeName || '').toLowerCase().includes(q) ||
      String(a.employeeCode || '').toLowerCase().includes(q) ||
      String(a.workDate || '').includes(q) ||
      String(a.notes || '').toLowerCase().includes(q),
    );
  }, [allAttendance, search]);

  const stats = useMemo(() => {
    const pendingCount = allLeaves.filter((l) => l.status === 'PENDING').length;
    const approvedDays = allLeaves
      .filter((l) => l.status === 'APPROVED')
      .reduce((acc, l) => acc + Number(l.daysCount || 0), 0);
    const unpaidApprovedDays = allLeaves
      .filter((l) => l.status === 'APPROVED' && l.leaveType === 'UNPAID')
      .reduce((acc, l) => acc + Number(l.daysCount || 0), 0);
    const totalAlerts = Number(alertsPayload?.totalAlerts ?? alertItems.length ?? 0);
    const highAlerts = Number(
      alertsPayload?.highCount ?? alertItems.filter((a) => a.severity === 'HIGH').length,
    );
    return { pendingCount, approvedDays, unpaidApprovedDays, totalAlerts, highAlerts };
  }, [allLeaves, alertsPayload, alertItems]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['/leaves'] });
    qc.invalidateQueries({ queryKey: ['/attendance'] });
    qc.invalidateQueries({ queryKey: ['/leaves/balances'] });
    qc.invalidateQueries({ queryKey: ['/hr/alerts'] });
    qc.invalidateQueries({ queryKey: ['/monthly-variables'] });
    qc.invalidateQueries({ queryKey: ['/employees'] });
  };

  const exportConfig = useMemo<{
    title: string;
    subtitle: string;
    filename: string;
    columns: ExportColumnDef[];
    rows: Array<Record<string, any>>;
  }>(() => {
    if (tab === 'balances') {
      return {
        title: 'تقرير أرصدة الإجازات السنوية والمرضية للموظفين',
        subtitle: 'بيان الرصيد السنوي المستحق والمستخدم والمتبقي وسجل الإجازات غير المدفوعة',
        filename: 'employee-leave-balances',
        columns: [
          { key: 'employeeCode', header: 'الرمز الوظيفي', width: 14 },
          { key: 'employeeName', header: 'اسم الموظف', width: 26 },
          { key: 'departmentName', header: 'الإدارة / القسم', width: 20 },
          { key: 'annualQuota', header: 'الرصيد السنوي', width: 14, type: 'number' },
          { key: 'usedAnnual', header: 'المستخدم (سنوي)', width: 14, type: 'number', isTotal: true },
          { key: 'remainingAnnual', header: 'المتبقي (سنوي)', width: 14, type: 'number', isTotal: true },
          { key: 'usedSick', header: 'أيام مرضية', width: 13, type: 'number', isTotal: true },
          { key: 'usedUnpaid', header: 'بدون راتب', width: 13, type: 'number', isTotal: true },
          { key: 'pendingCount', header: 'طلبات معلقة', width: 12, type: 'number', isTotal: true },
        ],
        rows: filteredBalances.map((b: any) => ({
          employeeCode: b.employeeCode ?? '—',
          employeeName: b.employeeName ?? '—',
          departmentName: b.departmentName ?? '—',
          annualQuota: Number(b.annualQuota ?? 21),
          usedAnnual: Number(b.usedAnnual ?? 0),
          remainingAnnual: Number(b.remainingAnnual ?? 0),
          usedSick: Number(b.usedSick ?? 0),
          usedUnpaid: Number(b.usedUnpaid ?? 0),
          pendingCount: Number(b.pendingCount ?? 0),
        })),
      };
    }

    if (tab === 'attendance') {
      return {
        title: 'سجل الحضور والانصراف وساعات العمل الإضافي للموظفين',
        subtitle: 'متابعة الانضباط اليومي وربط ساعات الإضافي والغياب بمتغيرات مسيّر الرواتب',
        filename: 'hr-attendance-sheet',
        columns: [
          { key: 'workDate', header: 'التاريخ', width: 14, type: 'date' },
          { key: 'employeeCode', header: 'الرمز', width: 12 },
          { key: 'employeeName', header: 'الموظف', width: 24 },
          { key: 'statusLabel', header: 'الحالة', width: 16 },
          { key: 'checkIn', header: 'الحضور', width: 10 },
          { key: 'checkOut', header: 'الانصراف', width: 10 },
          { key: 'workedHours', header: 'ساعات العمل', width: 13, type: 'number', isTotal: true },
          { key: 'overtimeHours', header: 'ساعات إضافي', width: 13, type: 'number', isTotal: true },
          { key: 'syncedImpactText', header: 'الأثر بالرواتب', width: 20 },
        ],
        rows: filteredAttendance.map((a: any) => ({
          workDate: date(a.workDate),
          employeeCode: a.employeeCode ?? '—',
          employeeName: a.employeeName ?? '—',
          statusLabel: ATTENDANCE_STATUS[a.status]?.label ?? a.status,
          checkIn: a.checkIn ?? '—',
          checkOut: a.checkOut ?? '—',
          workedHours: Number(a.workedHours ?? 0),
          overtimeHours: Number(a.overtimeHours ?? 0),
          syncedImpactText: a.syncedImpactText ?? '—',
        })),
      };
    }

    if (tab === 'alerts') {
      return {
        title: 'سجل التنبيهات والالتزامات التعاقدية للموارد البشرية',
        subtitle: 'رصد انتهاء العقود والإقامات وفترات التجربة وتجاوز نسب التخصيص والكوادر المتاحة',
        filename: 'hr-compliance-alerts',
        columns: [
          { key: 'severity', header: 'درجة الأهمية', width: 14 },
          { key: 'kind', header: 'التصنيف', width: 18 },
          { key: 'title', header: 'عنوان التنبيه', width: 32 },
          { key: 'detail', header: 'التفاصيل والتوصية', width: 45 },
        ],
        rows: filteredAlerts.map((a: any) => ({
          severity: a.severity === 'HIGH' ? 'عاجل' : a.severity === 'MEDIUM' ? 'متوسط' : 'معلومة',
          kind: a.kind ?? '—',
          title: a.title ?? '—',
          detail: a.detail ?? '—',
        })),
      };
    }

    return {
      title: 'سجل طلبات الإجازات والغيابات وخصومات الرواتب',
      subtitle: 'متابعة طلبات الإجازة واعتمادها وربط الإجازات غير المدفوعة بمتغيرات مسيّر الرواتب',
      filename: 'hr-leaves-requests',
      columns: [
        { key: 'employeeCode', header: 'الرمز', width: 12 },
        { key: 'employeeName', header: 'الموظف', width: 24 },
        { key: 'leaveTypeLabel', header: 'نوع الإجازة', width: 16 },
        { key: 'startDate', header: 'من تاريخ', width: 13, type: 'date' },
        { key: 'endDate', header: 'إلى تاريخ', width: 13, type: 'date' },
        { key: 'daysCount', header: 'عدد الأيام', width: 12, type: 'number', isTotal: true },
        { key: 'statusLabel', header: 'الحالة', width: 14 },
        { key: 'deductionAmount', header: 'خصم مسيّر الرواتب', width: 16, type: 'currency', isTotal: true },
        { key: 'reason', header: 'السبب والملاحظات', width: 28 },
      ],
      rows: filteredLeaves.map((l: any) => ({
        employeeCode: l.employeeCode ?? l.employee?.code ?? '—',
        employeeName: l.employeeName ?? l.employee?.fullNameAr ?? '—',
        leaveTypeLabel: LEAVE_TYPE[l.leaveType] ?? l.leaveType,
        startDate: date(l.startDate),
        endDate: date(l.endDate),
        daysCount: Number(l.daysCount ?? 0),
        statusLabel: LEAVE_STATUS[l.status]?.label ?? l.status,
        deductionAmount: Number(l.linkedDeductionAmount ?? 0),
        reason: l.reason ?? '—',
      })),
    };
  }, [tab, filteredBalances, filteredAlerts, filteredLeaves, filteredAttendance]);

  if (leavesQ.isLoading && !leavesQ.data) return <Loading />;
  if (leavesQ.error) return <ErrorState error={leavesQ.error} />;

  return (
    <div className="space-y-5">
      <PageHeader
        title="الإجازات والغياب والتقييم والالتزامات"
        subtitle="إدارة طلبات الإجازات والأرصدة السنوية وربط الإجازات غير المدفوعة بخصومات مسيّر الرواتب، مع مركز تنبيهات العقود والإقامة."
        icon={CalendarCheck}
        badge={
          stats.pendingCount > 0 ? (
            <Badge color="amber">{stats.pendingCount} طلب بانتظار الاعتماد</Badge>
          ) : (
            <Badge color="green">جميع الطلبات محدثة</Badge>
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ExportMenu
              title={exportConfig.title}
              subtitle={exportConfig.subtitle}
              filename={exportConfig.filename}
              columns={exportConfig.columns}
              data={exportConfig.rows}
              summaryKpis={[
                { label: 'إجمالي الطلبات', value: String(allLeaves.length), tone: 'navy' },
                { label: 'طلبات معلقة', value: String(stats.pendingCount), tone: 'amber' },
                { label: 'الأيام المعتمدة', value: `${stats.approvedDays} يوم`, tone: 'emerald' },
                { label: 'تنبيهات الالتزام', value: String(stats.totalAlerts), tone: 'rose' },
              ]}
            />
            <button type="button" className="btn-secondary text-xs flex items-center gap-1.5" onClick={() => setAttModalOpen(true)}>
              <Clock className="size-3.5" /> تسجيل حضور / إضافي
            </button>
            <button type="button" className="btn-primary flex items-center gap-1.5" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" /> تسجيل طلب إجازة
            </button>
          </div>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="طلبات بانتظار الاعتماد"
          value={stats.pendingCount}
          hint={`من إجمالي ${allLeaves.length} طلب إجازة مسجل`}
          tone={stats.pendingCount > 0 ? 'amber' : 'green'}
          icon={Clock}
        />
        <Stat
          label="إجمالي أيام الإجازات المعتمدة"
          value={`${stats.approvedDays} يوم`}
          hint="سنوية ومرضية وطارئة ومهام عمل"
          tone="green"
          icon={Calendar}
        />
        <Stat
          label="بدون راتب (مخصومة آلياً)"
          value={`${stats.unpaidApprovedDays} يوم`}
          hint="تُرحّل تلقائياً إلى متغيرات مسيّر الرواتب"
          tone={stats.unpaidApprovedDays > 0 ? 'amber' : 'blue'}
          icon={Users}
        />
        <Stat
          label="تنبيهات الموارد البشرية النشطة"
          value={stats.totalAlerts}
          hint={`${stats.highAlerts} تنبيهات عاجلة للعقود والإقامات`}
          tone={stats.highAlerts > 0 ? 'amber' : 'indigo'}
          icon={AlertTriangle}
        />
      </div>

      {/* Tabs + Filters Bar */}
      <div className="card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 p-1">
            <button
              type="button"
              onClick={() => setTab('requests')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                tab === 'requests'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              طلبات الإجازات ({allLeaves.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('attendance')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                tab === 'attendance'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              سجل الحضور والإضافي ({allAttendance.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('balances')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                tab === 'balances'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              أرصدة الموظفين ({balances.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('alerts')}
              className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                tab === 'alerts'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900'
              }`}
            >
              التنبيهات والالتزامات ({alertItems.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
              <input
                className="input h-9 w-60 text-xs"
                style={{ paddingInlineStart: '2.1rem' }}
                placeholder="بحث بالاسم، الرمز، القسم..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            {tab === 'requests' && (
              <>
                <select
                  className="input h-9 text-xs"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="">كل الحالات</option>
                  {Object.entries(LEAVE_STATUS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v.label}
                    </option>
                  ))}
                </select>
                <select
                  className="input h-9 text-xs"
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                >
                  <option value="">كل الأنواع</option>
                  {Object.entries(LEAVE_TYPE).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        </div>

        {/* Tab 1: Leave Requests */}
        {tab === 'requests' && (
          <div className="overflow-x-auto">
            {filteredLeaves.length === 0 ? (
              <EmptyState text="لا توجد طلبات إجازات مطابقة لمعايير البحث الحالية." />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>الموظف</th>
                    <th>القسم</th>
                    <th>نوع الإجازة</th>
                    <th>من تاريخ</th>
                    <th>إلى تاريخ</th>
                    <th className="num">الأيام</th>
                    <th>السبب / الملاحظة</th>
                    <th>الحالة وتأثير الرواتب</th>
                    <th className="text-end">الإجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredLeaves.map((l: any) => {
                    const empName = l.employeeName ?? l.employee?.fullNameAr ?? '—';
                    const empCode = l.employeeCode ?? l.employee?.code ?? '';
                    const decisionReason = l.rejectReason ?? l.rejectionReason ?? l.decisionReason;
                    return (
                      <tr key={l.id}>
                        <td>
                          <Link
                            to={`/hr/employees/${l.employeeId}`}
                            className="font-semibold text-brand-700 dark:text-brand-300 hover:underline"
                          >
                            {empName}
                          </Link>
                          {empCode && (
                            <div className="font-mono text-[11px] text-slate-500">{empCode}</div>
                          )}
                        </td>
                        <td className="text-xs text-slate-600 dark:text-slate-300">
                          {l.departmentName ?? '—'}
                        </td>
                        <td className="font-medium text-xs">{LEAVE_TYPE[l.leaveType] ?? l.leaveType}</td>
                        <td className="font-mono text-xs">{date(l.startDate)}</td>
                        <td className="font-mono text-xs">{date(l.endDate)}</td>
                        <td className="num font-bold">{l.daysCount} يوم</td>
                        <td className="max-w-[220px] text-xs text-slate-600 dark:text-slate-300">
                          <div>{l.reason || '—'}</div>
                          {decisionReason && (
                            <div className="mt-0.5 text-[11px] text-rose-600">
                              ملاحظة القرار: {decisionReason}
                            </div>
                          )}
                        </td>
                        <td>
                          <div className="flex flex-col items-start gap-1">
                            <Badge color={LEAVE_STATUS[l.status]?.color}>
                              {LEAVE_STATUS[l.status]?.label ?? l.status}
                            </Badge>
                            {Number(l.linkedDeductionAmount || 0) > 0 && (
                              <span className="rounded bg-rose-50 dark:bg-rose-950/50 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 dark:text-rose-300">
                                خصم رواتب: {money(l.linkedDeductionAmount)} SAR
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center justify-end gap-1">
                            <Link
                              to={`/hr/employees/${l.employeeId}`}
                              className="btn-ghost h-7 px-2 text-xs"
                              title="فتح ملف الموظف وتقييماته"
                            >
                              <ArrowUpRight className="size-3.5" />
                            </Link>
                            {l.status === 'PENDING' && (
                              <>
                                <button
                                  type="button"
                                  className="btn-ghost h-7 px-2 text-emerald-700 dark:text-emerald-400"
                                  title="اعتماد الإجازة"
                                  onClick={() => setApproveTarget(l)}
                                >
                                  <CheckCircle2 className="size-3.5" />
                                </button>
                                <button
                                  type="button"
                                  className="btn-ghost h-7 px-2 text-amber-700 dark:text-amber-400"
                                  title="رفض الطلب"
                                  onClick={() => setRejectTarget(l)}
                                >
                                  <XCircle className="size-3.5" />
                                </button>
                              </>
                            )}
                            {l.status === 'APPROVED' && (
                              <button
                                type="button"
                                className="btn-ghost h-7 px-2 text-amber-700 dark:text-amber-400"
                                title="إلغاء الاعتماد وعكس الخصم"
                                onClick={() => setCancelTarget(l)}
                              >
                                <XCircle className="size-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn-ghost h-7 px-2 text-rose-600"
                              title="حذف السجل"
                              onClick={() => setDeleteTarget(l)}
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Tab 4: Attendance & Overtime Logs */}
        {tab === 'attendance' && (
          <div className="overflow-x-auto">
            {attendanceQ.isLoading ? (
              <Loading />
            ) : filteredAttendance.length === 0 ? (
              <EmptyState
                text="لا توجد سجلات حضور أو إضافي مسجلة بعد."
                action={
                  <button type="button" className="btn-primary text-xs" onClick={() => setAttModalOpen(true)}>
                    <Clock className="size-3.5" /> تسجيل أول حركة حضور
                  </button>
                }
              />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>التاريخ</th>
                    <th>الموظف</th>
                    <th>القسم</th>
                    <th>الحالة</th>
                    <th>الحضور / الانصراف</th>
                    <th className="num">ساعات العمل</th>
                    <th className="num">الإضافي / التأخير</th>
                    <th>الربط بمسير الرواتب</th>
                    <th className="text-end">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredAttendance.map((a: any) => (
                    <tr key={a.id}>
                      <td className="font-mono text-xs">{date(a.workDate)}</td>
                      <td>
                        <Link to={`/hr/employees/${a.employeeId}`} className="font-semibold text-brand-700 hover:underline">
                          {a.employeeName}
                        </Link>
                        {a.employeeCode && <div className="font-mono text-[11px] text-slate-500">{a.employeeCode}</div>}
                      </td>
                      <td className="text-xs text-slate-600">{a.departmentName || '—'}</td>
                      <td>
                        <Badge color={ATTENDANCE_STATUS[a.status]?.color}>
                          {ATTENDANCE_STATUS[a.status]?.label ?? a.status}
                        </Badge>
                      </td>
                      <td className="font-mono text-xs" dir="ltr">
                        {a.checkIn ? `${a.checkIn} → ${a.checkOut || '—'}` : '—'}
                      </td>
                      <td className="num font-mono">{a.workedHours} ساعة</td>
                      <td className="num text-xs">
                        {Number(a.overtimeHours || 0) > 0 && (
                          <Badge color="blue">+{a.overtimeHours} س إضافي</Badge>
                        )}
                        {Number(a.lateMinutes || 0) > 0 && (
                          <Badge color="amber">تأخير {a.lateMinutes} د</Badge>
                        )}
                        {!Number(a.overtimeHours || 0) && !Number(a.lateMinutes || 0) && '—'}
                      </td>
                      <td className="text-xs">
                        {a.syncedImpactText ? (
                          <span className={`font-bold ${String(a.syncedImpactText).startsWith('-') ? 'text-rose-600' : 'text-emerald-600'}`}>
                            {a.syncedImpactText}
                          </span>
                        ) : (
                          <span className="text-slate-400">منتظم</span>
                        )}
                      </td>
                      <td className="text-end">
                        <button
                          type="button"
                          className="btn-ghost h-7 px-2 text-rose-600"
                          title="حذف السجل وعكس أثره"
                          onClick={() => setDelAttTarget(a)}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Tab 2: Employee Leave Balances */}
        {tab === 'balances' && (
          <div className="overflow-x-auto">
            {balancesQ.isLoading ? (
              <Loading />
            ) : filteredBalances.length === 0 ? (
              <EmptyState text="لا توجد أرصدة إجازات لعرضها." />
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>الرمز</th>
                    <th>الموظف</th>
                    <th>الإدارة / القسم</th>
                    <th className="num">الرصيد السنوي المستحق</th>
                    <th className="num">المستخدم (سنوي)</th>
                    <th className="num">المتبقي (سنوي)</th>
                    <th className="num">المرضية</th>
                    <th className="num">بدون راتب</th>
                    <th className="num">طلبات معلقة</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredBalances.map((b: any) => (
                    <tr key={b.employeeId}>
                      <td className="font-mono text-xs">{b.employeeCode}</td>
                      <td>
                        <Link
                          to={`/hr/employees/${b.employeeId}`}
                          className="font-semibold text-brand-700 dark:text-brand-300 hover:underline"
                        >
                          {b.employeeName}
                        </Link>
                      </td>
                      <td className="text-xs text-slate-600 dark:text-slate-300">
                        {b.departmentName ?? '—'}
                      </td>
                      <td className="num">{b.annualQuota} يوم</td>
                      <td className="num font-medium">{b.usedAnnual} يوم</td>
                      <td className="num">
                        <Badge color={Number(b.remainingAnnual) <= 3 ? 'amber' : 'green'}>
                          {b.remainingAnnual} يوم
                        </Badge>
                      </td>
                      <td className="num">{b.usedSick} يوم</td>
                      <td className="num">
                        {Number(b.usedUnpaid) > 0 ? (
                          <Badge color="red">{b.usedUnpaid} يوم</Badge>
                        ) : (
                          '0 يوم'
                        )}
                      </td>
                      <td className="num">
                        {Number(b.pendingCount) > 0 ? (
                          <Badge color="amber">{b.pendingCount}</Badge>
                        ) : (
                          '0'
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {/* Tab 3: HR Compliance & Obligations Alerts */}
        {tab === 'alerts' && (
          <div className="space-y-2.5">
            {alertsQ.isLoading ? (
              <Loading />
            ) : filteredAlerts.length === 0 ? (
              <EmptyState text="لا توجد تنبيهات نشطة للعقود أو الإقامات أو التخصيص حالياً — جميع السجلات ملتزمة." />
            ) : (
              filteredAlerts.map((a: any) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 px-4 py-3"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      className={`mt-0.5 size-4 shrink-0 ${
                        a.severity === 'HIGH'
                          ? 'text-rose-600'
                          : a.severity === 'MEDIUM'
                            ? 'text-amber-600'
                            : 'text-sky-600'
                      }`}
                    />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          {a.title}
                        </span>
                        <Badge
                          color={
                            a.severity === 'HIGH'
                              ? 'red'
                              : a.severity === 'MEDIUM'
                                ? 'amber'
                                : 'blue'
                          }
                        >
                          {a.severity === 'HIGH' ? 'عاجل' : a.severity === 'MEDIUM' ? 'متوسط' : 'معلومة'}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{a.detail}</p>
                    </div>
                  </div>
                  {a.link && (
                    <Link to={a.link} className="btn-secondary h-8 text-xs shrink-0">
                      مراجعة الآن <ArrowUpRight className="size-3.5" />
                    </Link>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      {/* Create Leave Modal */}
      <FormModal
        open={createOpen}
        title="تسجيل طلب إجازة أو غياب جديد"
        subtitle="الربط الآلي بين نظام الموارد البشرية ومتغيرات مسيّر الرواتب"
        note="ملاحظة محاسبية: الإجازة غير المدفوعة (بدون راتب) عند اعتمادها تنشئ تلقائياً متغير خصم شهري (vt-deduction) معتمداً لشهر الإجازة، ويُخصم مباشرة من صافي راتب الموظف عند تشغيل مسيّر الرواتب."
        onClose={() => setCreateOpen(false)}
        initial={{
          leaveType: 'ANNUAL',
          startDate: today(),
          endDate: today(),
          autoApprove: false,
        }}
        fields={[
          { name: 'employeeId', label: 'الموظف *', type: 'ref', ref: REF.employee, required: true },
          {
            name: 'leaveType',
            label: 'نوع الإجازة *',
            type: 'select',
            options: opts(LEAVE_TYPE),
            required: true,
          },
          { name: 'startDate', label: 'من تاريخ *', type: 'date', required: true },
          { name: 'endDate', label: 'إلى تاريخ *', type: 'date', required: true },
          { name: 'reason', label: 'السبب / المبرر *', type: 'textarea', required: true },
          {
            name: 'autoApprove',
            label: 'اعتماد فوري للطلب وتطبيق أثره في مسيّر الرواتب والأرصدة',
            type: 'bool',
            default: false,
          },
        ]}
        onSubmit={async (body) => {
          await api.post('/leaves', body);
          invalidateAll();
        }}
      />

      {/* Approve Leave Confirm */}
      <ConfirmDialog
        open={!!approveTarget}
        title="اعتماد طلب الإجازة"
        confirmText="تأكيد الاعتماد"
        message={
          approveTarget?.leaveType === 'UNPAID'
            ? `سيتم اعتماد إجازة بدون راتب للموظف (${approveTarget?.employeeName ?? ''}) لمدة ${approveTarget?.daysCount ?? 0} يوم، وإنشاء متغير خصم شهري آلي يُستقطع من مسيّر الرواتب. هل تريد المتابعة؟`
            : `هل تريد اعتماد طلب الإجازة للموظف (${approveTarget?.employeeName ?? ''}) لمدة ${approveTarget?.daysCount ?? 0} يوم وتحديث رصيده؟`
        }
        onClose={() => setApproveTarget(null)}
        onConfirm={async () => {
          if (!approveTarget) return;
          await api.post(`/leaves/${approveTarget.id}/approve`, {});
          toast.success('تم اعتماد الإجازة وتحديث الأرصدة ومتغيرات الرواتب');
          setApproveTarget(null);
          invalidateAll();
        }}
      />

      {/* Reject Leave Reason */}
      <ReasonDialog
        open={!!rejectTarget}
        title="رفض طلب الإجازة"
        confirmText="تأكيد رفض الطلب"
        danger
        onClose={() => setRejectTarget(null)}
        onConfirm={async (reason) => {
          if (!rejectTarget) return;
          await api.post(`/leaves/${rejectTarget.id}/reject`, { reason });
          toast.success('تم رفض طلب الإجازة');
          setRejectTarget(null);
          invalidateAll();
        }}
      />

      {/* Cancel Approved Leave Reason */}
      <ReasonDialog
        open={!!cancelTarget}
        title="إلغاء اعتماد الإجازة وعكس الخصم"
        confirmText="تأكيد الإلغاء واسترجاع الرصيد"
        danger
        onClose={() => setCancelTarget(null)}
        onConfirm={async (reason) => {
          if (!cancelTarget) return;
          await api.post(`/leaves/${cancelTarget.id}/cancel`, { reason });
          toast.success('تم إلغاء الإجازة وعكس أي خصومات مرتبطة بها');
          setCancelTarget(null);
          invalidateAll();
        }}
      />

      {/* Delete Leave Confirm */}
      <ConfirmDialog
        open={!!deleteTarget}
        title="حذف سجل الإجازة"
        message="سيتم حذف سجل الإجازة نهائياً وإزالة أي متغير خصم رواتب مرتبط بها لم يُرحّل بعد. هل أنت متأكد؟"
        onClose={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          await api.del(`/leaves/${deleteTarget.id}`);
          toast.success('تم حذف سجل الإجازة بنجاح');
          setDeleteTarget(null);
          invalidateAll();
        }}
      />

      {/* Record Attendance / Overtime Modal */}
      <FormModal
        open={attModalOpen}
        title="تسجيل حركة حضور وانصراف وساعات إضافي"
        subtitle="الربط الآلي بسجل الدوام ومتغيرات مسيّر الرواتب"
        note="عند تسجيل ساعات إضافي أو غياب بدون عذر وتفعيل خيار التزامن، ينشئ النظام تلقائياً متغير مسيّر رواتب معتمداً للراتب الشهري."
        onClose={() => setAttModalOpen(false)}
        initial={{
          workDate: today(),
          status: 'PRESENT',
          checkIn: '09:00',
          checkOut: '17:00',
          workedHours: '8',
          overtimeHours: '0',
          lateMinutes: '0',
          syncToPayroll: true,
        }}
        fields={[
          { name: 'employeeId', label: 'الموظف *', type: 'ref', ref: REF.employee, required: true },
          { name: 'workDate', label: 'تاريخ الدوام *', type: 'date', required: true },
          { name: 'status', label: 'حالة الحضور *', type: 'select', options: opts(ATTENDANCE_STATUS), required: true },
          { name: 'checkIn', label: 'وقت الحضور (مثال 09:00)', type: 'text', ltr: true },
          { name: 'checkOut', label: 'وقت الانصراف (مثال 17:00)', type: 'text', ltr: true },
          { name: 'workedHours', label: 'ساعات العمل الفعلية', type: 'decimal', default: '8' },
          { name: 'overtimeHours', label: 'ساعات العمل الإضافي (×1.5)', type: 'decimal', default: '0' },
          { name: 'lateMinutes', label: 'دقائق التأخير', type: 'number', default: '0' },
          { name: 'notes', label: 'ملاحظات الدوام', type: 'textarea' },
          { name: 'syncToPayroll', label: 'ترحيل أثر الإضافي أو الغياب آلياً لمتغيرات الرواتب', type: 'bool', default: true },
        ]}
        onSubmit={async (body) => {
          await api.post('/attendance', body);
          invalidateAll();
          setTab('attendance');
        }}
      />

      {/* Delete Attendance Confirm */}
      <ConfirmDialog
        open={!!delAttTarget}
        title="حذف سجل الحضور"
        message="سيتم حذف سجل الحضور وإزالة أي قيد إضافي أو خصم مرتبط به من متغيرات الرواتب. هل أنت متأكد؟"
        onClose={() => setDelAttTarget(null)}
        onConfirm={async () => {
          if (!delAttTarget) return;
          await api.del(`/attendance/${delAttTarget.id}`);
          toast.success('تم حذف سجل الحضور وعكس أثره');
          setDelAttTarget(null);
          invalidateAll();
        }}
      />
    </div>
  );
}
