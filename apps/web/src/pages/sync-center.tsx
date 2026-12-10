import { useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  Database,
  HardDrive,
  Laptop,
  Radio,
  RefreshCw,
  Server,
  Wifi,
  AlertTriangle,
} from 'lucide-react';
import {
  SUPABASE_SETUP_SQL,
  getAllLocalEntitySnapshots,
  getRealtimeConfig,
  listIndexedDbStats,
  pullFromCloud,
  pushAllToCloud,
  saveRealtimeConfig,
  testSupabaseConnection,
  useRealtimeSyncState,
  type SyncProviderMode,
} from '../lib/realtime-sync';
import { getCustomApiUrl, setCustomApiUrl, resetApiOfflineCache } from '../lib/api';
import { Badge, PageHeader, Stat, useToast } from '../components/ui';
import { getEntityKvStats, type EntityKvStats } from '../lib/entity-kv';

const TRANSPORT_LABEL: Record<string, string> = {
  BROADCAST: 'بث فوري للتبويبات',
  INDEXEDDB: 'IndexedDB المحلي',
  SUPABASE_WS: 'Supabase WebSocket',
  SUPABASE_REST: 'Supabase Postgres REST',
  NESTJS_SSE: 'NestJS Live SSE',
};

export function SyncCenterPage() {
  const [kvStats, setKvStats] = useState<EntityKvStats>(() => getEntityKvStats());
  useEffect(() => {
    const t = setInterval(() => setKvStats(getEntityKvStats()), 1500);
    return () => clearInterval(t);
  }, []);
  const toast = useToast();
  const sync = useRealtimeSyncState();

  const [cfg, setCfg] = useState(() => getRealtimeConfig());
  const [apiUrl, setApiUrl] = useState(() => getCustomApiUrl());
  const [testing, setTesting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [idbRows, setIdbRows] = useState<Array<{ entityKey: string; count: number; updatedAt: string }>>([]);

  const refreshIdbStats = async () => {
    const rows = await listIndexedDbStats();
    setIdbRows(rows);
  };

  useEffect(() => {
    void refreshIdbStats();
  }, [sync.totalWritesSynced, sync.totalReadsApplied]);

  const localCollections = getAllLocalEntitySnapshots();

  const handleSaveMode = (mode: SyncProviderMode) => {
    const next = { ...cfg, mode };
    setCfg(next);
    saveRealtimeConfig(next);
    toast.success('تم تحديث وضع المزامنة اللحظية وتنشيط القنوات فوراً');
  };

  const handleSaveSupabase = () => {
    saveRealtimeConfig({ ...cfg, mode: 'SUPABASE_REALTIME' });
    setCfg((c) => ({ ...c, mode: 'SUPABASE_REALTIME' }));
    toast.success('تم حفظ إعدادات Supabase Realtime وتفعيل قناة البث السحابي');
  };

  const handleTestSupabase = async () => {
    setTesting(true);
    setTestFeedback(null);
    const res = await testSupabaseConnection(cfg.supabaseUrl, cfg.supabaseAnonKey);
    setTestFeedback(res);
    setTesting(false);
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
  };

  const handlePush = async () => {
    setPushing(true);
    const res = await pushAllToCloud();
    setPushing(false);
    void refreshIdbStats();
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
  };

  const handlePull = async () => {
    setPulling(true);
    const res = await pullFromCloud();
    setPulling(false);
    void refreshIdbStats();
    if (res.ok) toast.success(res.message);
    else toast.error(res.message);
  };

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SETUP_SQL);
      toast.success('تم نسخ سكربت SQL الخاص بـ Supabase Realtime');
    } catch {
      toast.error('تعذر النسخ التلقائي — يمكنك التحديد والنسخ يدوياً');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="مركز قاعدة البيانات اللحظية والمزامنة السحابية"
        subtitle="مزامنة فورية متعددة التبويبات (BroadcastChannel)، تخزين دائم IndexedDB، وبث لحظي مع Supabase Realtime أو خادم PostgreSQL المركزي."
        icon={Database}
        badge={
          sync.status === 'CONNECTED' ? (
            <Badge color="green" dot>سحابة لحظية متصلة</Badge>
          ) : sync.status === 'SYNCING' ? (
            <Badge color="blue" dot>جاري المزامنة…</Badge>
          ) : (
            <Badge color="cyan" dot>تزامن لحظي نشط ({sync.peerCount} تبويب)</Badge>
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="btn-secondary text-xs flex items-center gap-1.5" onClick={handlePull} disabled={pulling}>
              <CloudDownload className="size-3.5" /> {pulling ? 'جاري السحب...' : 'سحب من السحابة'}
            </button>
            <button type="button" className="btn-primary text-xs flex items-center gap-1.5" onClick={handlePush} disabled={pushing}>
              <CloudUpload className="size-3.5" /> {pushing ? 'جاري الدفع...' : 'دفع ومزامنة الكل الآن'}
            </button>
          </div>
        }
      />

      {/* Live Telemetry KPIs */}
      <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div>
          <div className="font-bold">قاعدة البيانات المحلية للمتصفح</div>
          <div className="text-xs text-slate-500">
            {kvStats.mode === 'INDEXEDDB'
              ? 'التخزين الدائم: IndexedDB (سعة بمئات الميجابايت) مع نسخة فورية في الذاكرة، وكتابة خلفية مجمّعة.'
              : 'التخزين الدائم: localStorage (سعة محدودة ~5MB) لأن IndexedDB غير متاح في هذا المتصفح/الوضع.'}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge color={kvStats.mode === 'INDEXEDDB' ? 'green' : 'amber'}>{kvStats.mode === 'INDEXEDDB' ? 'IndexedDB' : 'localStorage'}</Badge>
          <Badge color="blue">{kvStats.keys} جدول</Badge>
          <Badge color="slate">{(kvStats.approxBytes / 1024 / 1024).toFixed(2)} MB</Badge>
          <Badge color={kvStats.pendingWrites > 0 ? 'amber' : 'green'}>{kvStats.pendingWrites > 0 ? `${kvStats.pendingWrites} كتابة معلّقة` : 'كل التغييرات محفوظة'}</Badge>
          {kvStats.lastError && <Badge color="red">{kvStats.lastError}</Badge>}
        </div>
      </div>

      {/* Live Telemetry KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="التبويبات النشطة المتزامنة"
          value={`${sync.peerCount} نافذة`}
          hint={`معرف الجلسة: ${sync.tabId.slice(-6)}`}
          tone="cyan"
          icon={Laptop}
        />
        <Stat
          label="مرآة IndexedDB الدائمة"
          value={`${idbRows.length || localCollections.length} جدول`}
          hint={sync.indexedDbReady ? 'النسخ الاحتياطي اللحظي مفعّل' : 'التخزين المحلي الفوري'}
          tone="green"
          icon={HardDrive}
        />
        <Stat
          label="العمليات المتزامنة (صادر / وارد)"
          value={`${sync.totalWritesSynced} / ${sync.totalReadsApplied}`}
          hint={sync.pendingCount > 0 ? `${sync.pendingCount} بانتظار الرفع` : 'صفر عمليات متأخرة'}
          tone="indigo"
          icon={Activity}
        />
        <Stat
          label="حالة القناة اللحظية السحابية"
          value={sync.supabaseConnected ? 'Supabase WS ✓' : sync.sseConnected ? 'API SSE ✓' : 'وضع محلي حي'}
          hint={sync.lastSyncAt ? `آخر تحديث: ${sync.lastSyncAt.slice(11, 19)}` : 'متزامن الآن'}
          tone={sync.supabaseConnected || sync.sseConnected ? 'green' : 'amber'}
          icon={Radio}
        />
      </div>

      {/* Mode Selection Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {[
          {
            id: 'LOCAL_TABS' as SyncProviderMode,
            title: 'مزامنة محلية لحظية بين التبويبات',
            desc: 'يعمل فوراً بدون خادم خارجي: BroadcastChannel + IndexedDB يعكس كل فاتورة وقيد وموظف في جميع تبويبات هذا المتصفح لحظياً.',
            icon: Wifi,
            active: cfg.mode === 'LOCAL_TABS',
          },
          {
            id: 'SUPABASE_REALTIME' as SyncProviderMode,
            title: 'سحابة Supabase Realtime (متعدد الأجهزة)',
            desc: 'اربط مشروع Supabase المجاني لتعمل الفواتير والرواتب والأصول والخزينة لحظياً بين الكمبيوتر والجوال وكافة الفروع.',
            icon: Cloud,
            active: cfg.mode === 'SUPABASE_REALTIME',
          },
          {
            id: 'NESTJS_SSE' as SyncProviderMode,
            title: 'خادم NestJS + PostgreSQL Live SSE',
            desc: 'ربط مباشر مع API المؤسسة مع بث أحداث Server-Sent Events و PostgreSQL LISTEN/NOTIFY لكل حركة محاسبية.',
            icon: Server,
            active: cfg.mode === 'NESTJS_SSE',
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => handleSaveMode(card.id)}
              className={`card p-4 text-start transition-all cursor-pointer ${
                card.active
                  ? 'border-2 border-indigo-500 ring-2 ring-indigo-500/20 bg-indigo-50/40 dark:bg-indigo-950/20'
                  : 'hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-sm text-slate-900 dark:text-white">
                  <Icon className={`size-4 ${card.active ? 'text-indigo-600' : 'text-slate-400'}`} />
                  {card.title}
                </div>
                {card.active && <Badge color="green">مفعّل</Badge>}
              </div>
              <p className="mt-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">{card.desc}</p>
            </button>
          );
        })}
      </div>

      {/* Supabase Cloud Configuration & SQL Provisioning */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="card p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                <Cloud className="size-4 text-emerald-600" /> إعداد ربط Supabase Cloud Realtime
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">أدخل بيانات مشروع Supabase لتفعيل المزامنة السحابية عبر الأجهزة والجوالات.</p>
            </div>
            {sync.supabaseConnected && <Badge color="green" dot>WebSocket متصل</Badge>}
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <label className="block font-bold mb-1">رابط مشروع Supabase (Project URL)</label>
              <input
                dir="ltr"
                type="url"
                className="input w-full font-mono"
                placeholder="https://xyzcompany.supabase.co"
                value={cfg.supabaseUrl}
                onChange={(e) => setCfg({ ...cfg, supabaseUrl: e.target.value })}
              />
            </div>
            <div>
              <label className="block font-bold mb-1">مفتاح الواجهة العام (Anon / Publishable Key)</label>
              <input
                dir="ltr"
                type="password"
                className="input w-full font-mono"
                placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
                value={cfg.supabaseAnonKey}
                onChange={(e) => setCfg({ ...cfg, supabaseAnonKey: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold mb-1">رمز مساحة العمل (Workspace Key)</label>
                <input
                  dir="ltr"
                  className="input w-full font-mono"
                  value={cfg.workspaceKey}
                  onChange={(e) => setCfg({ ...cfg, workspaceKey: e.target.value })}
                />
              </div>
              <label className="flex items-center gap-2 pt-5 cursor-pointer font-semibold">
                <input
                  type="checkbox"
                  checked={cfg.autoSync}
                  onChange={(e) => {
                    const next = { ...cfg, autoSync: e.target.checked };
                    setCfg(next);
                    saveRealtimeConfig(next);
                  }}
                />
                دفع تلقائي فوري عند كل حفظ
              </label>
            </div>

            {testFeedback && (
              <div className={`p-3 rounded-xl border flex items-center gap-2 ${
                testFeedback.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300'
                  : 'bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/30 dark:text-rose-300'
              }`}>
                {testFeedback.ok ? <CheckCircle2 className="size-4 shrink-0" /> : <AlertTriangle className="size-4 shrink-0" />}
                <span>{testFeedback.message}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button type="button" className="btn-secondary text-xs flex items-center gap-1.5" onClick={handleTestSupabase} disabled={testing}>
                <RefreshCw className={`size-3.5 ${testing ? 'animate-spin' : ''}`} /> فحص الاتصال السحابي
              </button>
              <button type="button" className="btn-primary text-xs" onClick={handleSaveSupabase}>
                حفظ وتفعيل Supabase Realtime
              </button>
            </div>
          </div>

          {/* Central NestJS API Endpoint Override */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-2 text-xs">
            <label className="block font-bold text-slate-800 dark:text-slate-200">أو ربط خادم NestJS API مركزي (اختياري)</label>
            <div className="flex gap-2">
              <input
                dir="ltr"
                type="url"
                className="input flex-1 font-mono"
                placeholder="https://api.yourcompany.com"
                value={apiUrl}
                onChange={(e) => setApiUrl(e.target.value)}
              />
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => {
                  resetApiOfflineCache();
                  setCustomApiUrl(apiUrl || null);
                  saveRealtimeConfig({ ...cfg, mode: apiUrl.trim() ? 'NESTJS_SSE' : 'LOCAL_TABS' });
                  toast.success(apiUrl.trim() ? 'تم حفظ رابط الخادم المركزي وتنشيط SSE' : 'تمت العودة للوضع المحلي الآمن');
                }}
              >
                حفظ الخادم
              </button>
            </div>
          </div>
        </div>

        {/* Supabase Ready SQL Script */}
        <div className="card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">سكربت تفعيل جدول المزامنة اللحظية في Supabase</h3>
              <p className="text-xs text-slate-500 mt-0.5">انسخ الكود ونفّذه مرة واحدة في SQL Editor بمشروعك السحابي.</p>
            </div>
            <button type="button" className="btn-secondary h-8 text-xs flex items-center gap-1.5" onClick={handleCopySql}>
              <Copy className="size-3.5" /> نسخ SQL
            </button>
          </div>
          <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs leading-relaxed text-rose-900 dark:border-rose-800/60 dark:bg-rose-950/30 dark:text-rose-200">
            <b>تحذير أمني:</b> هذه السياسة مفتوحة للجميع — أي شخص يعرف رابط مشروع Supabase ومفتاح <span dir="ltr">anon</span> يستطيع قراءة بيانات الشركة وتعديلها.
            استخدمها للتجربة ببيانات غير حقيقية فقط. المزامنة تعمل بمبدأ «آخر كاتب يفوز» على مستوى الجدول الكامل، فلا ينبغي أن يعدّل مستخدمان نفس الجدول في وقت واحد.
            راجع دليل الربط (docs/supabase-sync-guide.md) قبل التشغيل الفعلي.
          </div>
          <pre
            dir="ltr"
            className="max-h-72 overflow-auto rounded-xl bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-emerald-300"
          >
            {SUPABASE_SETUP_SQL}
          </pre>
        </div>
      </div>

      {/* Bottom: Live Sync Events Feed + IndexedDB Collections */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="card p-4 lg:col-span-2">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white mb-3 flex items-center gap-2">
            <Activity className="size-4 text-indigo-600" /> سجل تدفق المزامنة اللحظية الحية
          </h3>
          {sync.events.length === 0 ? (
            <p className="text-xs text-slate-400 py-8 text-center">لم تُسجل أحداث بعد — أي إضافة أو تعديل سيظهر هنا فوراً.</p>
          ) : (
            <div className="max-h-80 overflow-y-auto overflow-x-auto">
              <table className="table text-xs">
                <thead>
                  <tr>
                    <th>الوقت</th>
                    <th>الاتجاه</th>
                    <th>القناة</th>
                    <th>الجدول</th>
                    <th>البيان</th>
                  </tr>
                </thead>
                <tbody>
                  {sync.events.map((ev) => (
                    <tr key={ev.id}>
                      <td className="font-mono whitespace-nowrap">{ev.timestamp.slice(11, 19)}</td>
                      <td>
                        <Badge color={ev.direction === 'INBOUND' ? 'green' : ev.direction === 'OUTBOUND' ? 'blue' : 'slate'}>
                          {ev.direction === 'INBOUND' ? 'وارد' : ev.direction === 'OUTBOUND' ? 'صادر' : 'نظام'}
                        </Badge>
                      </td>
                      <td className="text-[11px]">{TRANSPORT_LABEL[ev.transport] ?? ev.transport}</td>
                      <td className="font-mono text-[11px]" dir="ltr">{ev.entityKey}</td>
                      <td>{ev.summary}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card p-4">
          <h3 className="font-bold text-sm text-slate-900 dark:text-white mb-3 flex items-center gap-2">
            <HardDrive className="size-4 text-emerald-600" /> الجداول المخزنة والمتزامنة
          </h3>
          <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {localCollections.map((c) => (
              <div key={c.entityKey} className="flex items-center justify-between py-2">
                <span className="font-mono font-semibold text-slate-700 dark:text-slate-200" dir="ltr">{c.entityKey}</span>
                <Badge color="blue">{Array.isArray(c.payload) ? c.payload.length : 1} سجل</Badge>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
