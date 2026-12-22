'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Compass,
  Download,
  ExternalLink,
  History,
  LayoutDashboard,
  ListFilter,
  LogOut,
  RefreshCw,
  Send,
  Settings as SettingsIcon,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import {
  CATEGORIES,
  USER_STATUSES,
  VERIFICATION_STATUSES,
  type Category,
  type DailyBriefingReport,
  type DateChangeRecord,
  type NotificationLogRecord,
  type Opportunity,
  type ScanRun,
  type UserStatus,
  type VerificationStatus,
} from '@/lib/types';

type TabKey = 'overview' | 'opportunities' | 'timeline' | 'settings';
type PersonalizedKey = 'ece' | 'batch2027' | 'comp' | 'remote' | 'research';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

type BriefingResponse = {
  briefing: {
    id: string;
    briefing_date: string;
    generated_at: string;
    notification_sent_at: string | null;
    report: DailyBriefingReport;
  } | null;
  scanRuns: ScanRun[];
  lastSuccessfulScan: ScanRun | null;
  recentChanges: DateChangeRecord[];
  schedule: {
    timezone: string;
    discoveryWindowIst: string;
    briefingWindowIst: string;
    nextDiscoveryRunAt: string;
    nextBriefingRunAt: string;
  };
};

type SettingsResponse = {
  vapidPublicKey: string;
  channels: {
    web_push: boolean;
    web_push_subscriptions: number;
    email: boolean;
    telegram: boolean;
  };
  integrations: {
    supabase: boolean;
    serper: boolean;
    openai: boolean;
    cronSecret: boolean;
  };
  candidateProfile: {
    degree: string;
    graduationYear: number;
    institution: string;
    locationPreference: string;
    minFullTimeLpa: number;
    minInternshipMonthlyInr: number;
    interests: readonly string[];
  };
  updateTime: string;
  discoveryTime: string;
  notificationHistory: NotificationLogRecord[];
  scanHistory: ScanRun[];
};

type ScanUiState = {
  ok: boolean;
  status: string;
  sourcesScanned: number;
  added: number;
  updated: number;
  skipped: number;
  failedSources: string[];
  errors: string[];
  ranAt: string;
  pausedReason?: string;
};

const CATEGORY_LABELS: Record<Category, string> = {
  government_job: 'Govt Jobs',
  psu: 'PSUs & R&D',
  pg_entrance: 'PG Entrance',
  open_source: 'Open Source',
  fellowship: 'Fellowships',
  internship: 'Internships',
  full_time: 'Full-Time',
  scholarship: 'Scholarships',
  research: 'Research',
};

const USER_STATUS_LABELS: Record<UserStatus, string> = {
  not_reviewed: 'Not Reviewed',
  interested: 'Interested',
  applied: 'Applied',
  not_interested: 'Not Interested',
  completed: 'Completed',
};

function todayIstClient(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function dayDeltaClient(isoDate: string, refIso: string): number {
  return Math.round((Date.parse(`${isoDate}T00:00:00Z`) - Date.parse(`${refIso}T00:00:00Z`)) / 86400000);
}

function nearestDateForOpp(opp: Opportunity, today: string): { label: string; date: string; days: number } | null {
  const candidates = [
    { label: 'Deadline', date: opp.application_deadline },
    { label: 'Exam', date: opp.exam_date },
    { label: 'Opens', date: opp.application_open_date },
    { label: 'Starts', date: opp.programme_start_date },
    { label: 'Result', date: opp.result_date },
  ].filter((c): c is { label: string; date: string } => Boolean(c.date) && c.date! >= today);
  candidates.sort((a, b) => a.date.localeCompare(b.date));
  const first = candidates[0];
  if (!first) return null;
  return { ...first, days: dayDeltaClient(first.date, today) };
}

function fmtIst(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  try {
    return (
      new Date(iso).toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }) + ' IST'
    );
  } catch {
    return iso;
  }
}

function base64UrlToUint8Array(base64Url: string): ArrayBuffer {
  const pad = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const b64 = (base64Url + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(b64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr.buffer;
}

export default function Dashboard() {
  const [tab, setTab] = useState<TabKey>('overview');
  const [personalizedTab, setPersonalizedTab] = useState<PersonalizedKey>('ece');
  const [opportunities, setOpportunities] = useState<Opportunity[]>([]);
  const [briefingData, setBriefingData] = useState<BriefingResponse | null>(null);
  const [settingsData, setSettingsData] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Scan controls
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<string | null>(null);
  const [lastScanResult, setLastScanResult] = useState<ScanUiState | null>(null);
  const [refreshingBriefing, setRefreshingBriefing] = useState(false);
  const [importingCatalog, setImportingCatalog] = useState(false);

  // Filters & sorting (default: nearest actionable date)
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | Category>('all');
  const [verificationFilter, setVerificationFilter] = useState<'all' | VerificationStatus>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | UserStatus>('all');
  const [fitOnly, setFitOnly] = useState(false);
  const [sortBy, setSortBy] = useState<'nearest' | 'deadline' | 'exam' | 'title'>('nearest');
  const [savingId, setSavingId] = useState<string | null>(null);

  // PWA & Web Push state
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [swRegistration, setSwRegistration] = useState<ServiceWorkerRegistration | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }, []);

  const loadAll = useCallback(async () => {
    setBackendError(null);
    try {
      const [oppRes, briefRes, setRes] = await Promise.all([
        fetch('/api/opportunities', { cache: 'no-store' }),
        fetch('/api/briefing', { cache: 'no-store' }),
        fetch('/api/settings', { cache: 'no-store' }),
      ]);

      const [oppJson, briefJson, setJson] = await Promise.all([
        oppRes.json(),
        briefRes.json(),
        setRes.json(),
      ]);

      if (!oppRes.ok) throw new Error(oppJson.error || `Opportunities error (${oppRes.status})`);
      if (!briefRes.ok) throw new Error(briefJson.error || `Briefing error (${briefRes.status})`);
      if (!setRes.ok) throw new Error(setJson.error || `Settings error (${setRes.status})`);

      setOpportunities(oppJson.opportunities || []);
      setBriefingData(briefJson);
      setSettingsData(setJson);
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const t = params.get('tab');
      if (t === 'overview' || t === 'opportunities' || t === 'timeline' || t === 'settings') {
        setTab(t);
      }

      const standaloneCheck =
        window.matchMedia('(display-mode: standalone)').matches ||
        Boolean((window.navigator as { standalone?: boolean }).standalone);
      setIsStandalone(standaloneCheck);
      setIsIos(/iphone|ipad|ipod/i.test(window.navigator.userAgent));

      const onBeforeInstall = (event: Event) => {
        event.preventDefault();
        setDeferredInstallPrompt(event as BeforeInstallPromptEvent);
      };
      const onInstalled = () => {
        setIsStandalone(true);
        setDeferredInstallPrompt(null);
        showToast('OpportunityOS installed as a standalone app.');
      };
      window.addEventListener('beforeinstallprompt', onBeforeInstall);
      window.addEventListener('appinstalled', onInstalled);

      if ('serviceWorker' in window.navigator) {
        window.navigator.serviceWorker
          .register('/sw.js', { scope: '/' })
          .then((reg) => {
            setSwRegistration(reg);
            if (reg.waiting) {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            }
          })
          .catch(() => {
            // Non-blocking in unsupported environments
          });
      }

      loadAll();
      return () => {
        window.removeEventListener('beforeinstallprompt', onBeforeInstall);
        window.removeEventListener('appinstalled', onInstalled);
      };
    }
    loadAll();
  }, [loadAll, showToast]);

  const today = useMemo(() => todayIstClient(), []);

  async function handleInstallClick() {
    if (isStandalone) {
      showToast('OpportunityOS is already running in installed standalone mode.');
      return;
    }
    if (deferredInstallPrompt) {
      try {
        await deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          setDeferredInstallPrompt(null);
          showToast('Installation accepted. Launch OpportunityOS from your home screen or app drawer.');
        } else {
          setShowInstallHelp(true);
        }
      } catch {
        setShowInstallHelp(true);
      }
      return;
    }
    setShowInstallHelp((prev) => !prev);
  }

  async function handleEnablePush() {
    if (typeof window === 'undefined' || !('Notification' in window) || !('PushManager' in window)) {
      setBackendError('Web Push is not supported in this browser. On iPhone, add OpportunityOS to Home Screen (iOS 16.4+) first.');
      return;
    }
    if (!settingsData?.vapidPublicKey) {
      setBackendError('NEXT_PUBLIC_VAPID_PUBLIC_KEY is not configured on the server.');
      return;
    }

    setPushBusy(true);
    setBackendError(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        throw new Error(`Notification permission was ${permission}. Enable notifications in browser/OS settings.`);
      }

      const reg = swRegistration || (await window.navigator.serviceWorker.ready);
      const subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(settingsData.vapidPublicKey),
      });

      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON()),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Failed to save push subscription (${res.status})`);

      showToast('Phone/browser Web Push notifications activated.');
      await loadAll();
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setPushBusy(false);
    }
  }

  async function handleRunScan() {
    if (scanning) return;
    setScanning(true);
    setBackendError(null);
    setScanProgress('Acquiring lock, checking official sites, recalculating reminders, refreshing briefing...');

    try {
      const res = await fetch('/api/scan', { method: 'POST' });
      const json = await res.json();

      if (res.status === 409) {
        setBackendError(json.error || 'A scan is already running. Please wait for it to finish.');
        return;
      }

      if (!res.ok || !json.ok) {
        throw new Error(json.error || `Scan failed (${res.status})`);
      }

      const d = json.discovery;
      setLastScanResult({
        ok: true,
        status: d.status,
        sourcesScanned: d.sourcesScanned ?? 0,
        added: d.added ?? 0,
        updated: d.updated ?? 0,
        skipped: d.skipped ?? 0,
        failedSources: d.failedSources || [],
        errors: d.errors || [],
        pausedReason: d.pausedReason,
        ranAt: json.scanRun?.completed_at || new Date().toISOString(),
      });

      await loadAll();
      showToast(
        d.pausedReason
          ? 'Official site refresh, reminders & briefing completed (web search key missing).'
          : `Scan completed: ${d.added} new, ${d.updated} updated, ${d.sourcesScanned} sources checked.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBackendError(`Scan error: ${msg}`);
      setLastScanResult({
        ok: false,
        status: 'failed',
        sourcesScanned: 0,
        added: 0,
        updated: 0,
        skipped: 0,
        failedSources: [],
        errors: [msg],
        ranAt: new Date().toISOString(),
      });
    } finally {
      setScanning(false);
      setScanProgress(null);
    }
  }

  async function handleRefreshBriefing(notify = false) {
    setRefreshingBriefing(true);
    setBackendError(null);
    try {
      const res = await fetch('/api/briefing', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notify }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Briefing refresh failed (${res.status})`);
      await loadAll();
      showToast(notify ? 'Daily briefing regenerated and notifications attempted.' : 'Daily briefing refreshed.');
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshingBriefing(false);
    }
  }

  async function handleTestNotification(type: 'general' | 'briefing') {
    setBackendError(null);
    try {
      const res = await fetch('/api/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Test notification failed (${res.status})`);
      showToast('Test notification dispatched to configured channels.');
      await loadAll();
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleReimportResearch() {
    setImportingCatalog(true);
    setBackendError(null);
    try {
      const res = await fetch('/api/import', { method: 'POST' });
      const json = await res.json();
      if (!res.ok || !json.ok) throw new Error(json.error || `Import failed (${res.status})`);
      await loadAll();
      showToast(
        `Research catalog synced: ${json.summary.imported} imported, ${json.summary.updated} updated, ${json.summary.skipped} skipped.`
      );
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setImportingCatalog(false);
    }
  }

  async function handleStatusUpdate(oppId: string, patch: { user_status?: UserStatus; archived?: boolean }) {
    setSavingId(oppId);
    setBackendError(null);
    try {
      const res = await fetch(`/api/opportunities/${oppId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || `Update failed (${res.status})`);
      setOpportunities((prev) =>
        patch.archived
          ? prev.filter((item) => item.id !== oppId)
          : prev.map((item) => (item.id === oppId ? json.opportunity : item))
      );
      showToast('Status updated and reminders recalculated.');
    } catch (err) {
      setBackendError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingId(null);
    }
  }

  async function handleSignOut() {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  const metrics = useMemo(() => {
    const active = opportunities.filter((o) => !o.archived);
    const eligible = active.filter((o) => o.profile_fit_verified && !o.physical_test_required);
    const openNow = active.filter(
      (o) =>
        o.verification_status !== 'closed' &&
        Boolean(o.application_deadline) &&
        o.application_deadline! >= today &&
        (!o.application_open_date || o.application_open_date <= today)
    );
    const deadlines15d = active.filter(
      (o) =>
        o.verification_status !== 'closed' &&
        o.application_deadline &&
        dayDeltaClient(o.application_deadline, today) >= 0 &&
        dayDeltaClient(o.application_deadline, today) <= 15
    );
    const exams30d = active.filter(
      (o) =>
        o.exam_date &&
        dayDeltaClient(o.exam_date, today) >= 0 &&
        dayDeltaClient(o.exam_date, today) <= 30
    );
    const verifiedCount = active.filter((o) => o.verification_status === 'verified').length;
    const tentativeCount = active.filter((o) => o.verification_status === 'tentative').length;
    return {
      total: active.length,
      eligible: eligible.length,
      openNow: openNow.length,
      deadlines15d: deadlines15d.length,
      exams30d: exams30d.length,
      verifiedCount,
      tentativeCount,
      recentChanges: briefingData?.recentChanges.length || 0,
    };
  }, [opportunities, briefingData, today]);

  const filteredOpportunities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = opportunities.filter((o) => {
      if (categoryFilter !== 'all' && o.category !== categoryFilter) return false;
      if (verificationFilter !== 'all' && o.verification_status !== verificationFilter) return false;
      if (userStatusFilter !== 'all' && o.user_status !== userStatusFilter) return false;
      if (fitOnly && (!o.profile_fit_verified || o.physical_test_required)) return false;
      if (q) {
        const hay = [
          o.title,
          o.organization,
          o.subcategory,
          o.branch_eligibility,
          o.eligibility_criteria,
          o.summary,
          o.date_notes,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'title') return a.title.localeCompare(b.title);
      if (sortBy === 'deadline') {
        const da = a.application_deadline && a.application_deadline >= today ? a.application_deadline : '9999-12-31';
        const db = b.application_deadline && b.application_deadline >= today ? b.application_deadline : '9999-12-31';
        return da.localeCompare(db) || a.title.localeCompare(b.title);
      }
      if (sortBy === 'exam') {
        const ea = a.exam_date && a.exam_date >= today ? a.exam_date : '9999-12-31';
        const eb = b.exam_date && b.exam_date >= today ? b.exam_date : '9999-12-31';
        return ea.localeCompare(eb) || a.title.localeCompare(b.title);
      }
      const na = nearestDateForOpp(a, today)?.date || '9999-12-31';
      const nb = nearestDateForOpp(b, today)?.date || '9999-12-31';
      return na.localeCompare(nb) || a.title.localeCompare(b.title);
    });

    return list;
  }, [opportunities, searchQuery, categoryFilter, verificationFilter, userStatusFilter, fitOnly, sortBy, today]);

  const timelineEvents = useMemo(() => {
    const events: Array<{
      id: string;
      oppId: string;
      title: string;
      org: string | null;
      type: string;
      date: string;
      days: number;
      status: VerificationStatus;
      url: string;
    }> = [];

    for (const opp of opportunities) {
      if (opp.user_status === 'not_interested') continue;
      const pairs: Array<[string, string | null]> = [
        ['Applications Open', opp.application_open_date],
        ['Application Deadline', opp.application_deadline],
        ['Examination Date', opp.exam_date],
        ['Result Date', opp.result_date],
        ['Programme Starts', opp.programme_start_date],
      ];
      for (const [label, dt] of pairs) {
        if (!dt || dt < today) continue;
        events.push({
          id: `${opp.id}-${label}-${dt}`,
          oppId: opp.id,
          title: opp.title,
          org: opp.organization,
          type: label,
          date: dt,
          days: dayDeltaClient(dt, today),
          status: opp.verification_status,
          url: opp.official_application_url || opp.source_url,
        });
      }
    }

    events.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
    return events;
  }, [opportunities, today]);

  const report = briefingData?.briefing?.report || null;

  return (
    <div className="ops-shell-wrap">
      <header className="ops-topbar">
        <div className="ops-brand">
          <img src="/icon.svg" alt="OpportunityOS" width={36} height={36} style={{ borderRadius: 10 }} />
          <div>
            <div className="ops-brand-title">
              Opportunity<span>OS</span>
            </div>
            <div className="ops-small-meta" style={{ marginBottom: 0 }}>
              SRM IST · B.Tech ECE 2027 · Autonomous 07:00 / 08:00 IST Monitor
            </div>
          </div>
        </div>

        <div className="ops-topbar-actions">
          <button
            type="button"
            onClick={handleInstallClick}
            className="ops-btn-secondary"
            aria-label="Install OpportunityOS App"
          >
            <Download size={15} />
            {isStandalone ? 'App Installed' : 'Install OpportunityOS App'}
          </button>

          <button
            type="button"
            onClick={handleRunScan}
            disabled={scanning}
            className="ops-btn-primary"
          >
            <RefreshCw size={15} className={scanning ? 'spin' : ''} />
            {scanning ? 'Scanning...' : 'Run a scan'}
          </button>

          <button type="button" onClick={handleSignOut} className="ops-btn-ghost">
            <LogOut size={15} />
            Sign out
          </button>
        </div>
      </header>

      {showInstallHelp && (
        <div className="ops-panel" style={{ marginBottom: 14, borderColor: 'rgba(114, 224, 197, 0.45)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
            <strong>
              <Smartphone size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
              Install OpportunityOS App on Your Phone
            </strong>
            <button type="button" onClick={() => setShowInstallHelp(false)} className="ops-btn-ghost">
              Close
            </button>
          </div>
          <p className="ops-muted" style={{ marginTop: 8, marginBottom: 8 }}>
            OpportunityOS is an installable Web App (PWA) with standalone mode, offline fallback, and Web Push support
            (not a standalone Android APK package).
          </p>
          {isIos ? (
            <ol className="ops-list-clean">
              <li>1. Open this site in <strong>Safari</strong> on iPhone/iPad (iOS 16.4+ for Web Push).</li>
              <li>
                2. Tap the <strong>Share</strong> icon in Safari toolbar and select <strong>Add to Home Screen</strong>.
              </li>
              <li>3. Launch OpportunityOS from your Home Screen icon, then go to Settings → Enable Web Push.</li>
            </ol>
          ) : (
            <ol className="ops-list-clean">
              <li>
                1. In <strong>Android Chrome</strong>, tap <strong>⋮ Menu → Install app</strong> (or{' '}
                <strong>Add to Home screen → Install</strong>).
              </li>
              <li>2. Confirm installation to add OpportunityOS to your home screen & app drawer in standalone mode.</li>
              <li>3. Open Settings → Enable Web Push notifications on your phone.</li>
            </ol>
          )}
        </div>
      )}

      {toast && (
        <div className="ops-toast-inline" style={{ marginBottom: 14 }}>
          {toast}
        </div>
      )}

      {scanProgress && (
        <div className="ops-progress-strip">
          <RefreshCw size={16} />
          <span>{scanProgress}</span>
        </div>
      )}

      {backendError && (
        <div className="ops-error-box" style={{ marginBottom: 14 }}>
          <strong>Backend / Discovery Notice:</strong> {backendError}
        </div>
      )}

      {lastScanResult && (
        <div className="ops-panel" style={{ marginBottom: 16 }}>
          <div className="ops-detail-topbar" style={{ marginBottom: 10 }}>
            <strong>Latest Scan Summary ({lastScanResult.status.toUpperCase()})</strong>
            <span className="ops-muted">Completed: {fmtIst(lastScanResult.ranAt)}</span>
          </div>
          <div className="ops-meta-row">
            <span className="ops-chip">Sources scanned: {lastScanResult.sourcesScanned}</span>
            <span className="ops-chip ops-chip-fit">New discovered: {lastScanResult.added}</span>
            <span className="ops-chip">Updated: {lastScanResult.updated}</span>
            <span className="ops-chip">Duplicates skipped: {lastScanResult.skipped}</span>
            <span className="ops-chip">Failed sources: {lastScanResult.failedSources.length}</span>
          </div>
          {lastScanResult.pausedReason && (
            <div className="ops-note-box" style={{ marginTop: 8 }}>
              {lastScanResult.pausedReason}
            </div>
          )}
          {lastScanResult.failedSources.length > 0 && (
            <div className="ops-note-box" style={{ marginTop: 8 }}>
              <strong>Unreachable / Failed URLs ({lastScanResult.failedSources.length}):</strong>{' '}
              {lastScanResult.failedSources.slice(0, 6).join(' · ')}
            </div>
          )}
        </div>
      )}

      <nav className="ops-nav-tabs" aria-label="Dashboard sections">
        <button
          type="button"
          className={`ops-tab-btn ${tab === 'overview' ? 'active' : ''}`}
          onClick={() => setTab('overview')}
        >
          <LayoutDashboard size={15} /> Overview & Morning Briefing
        </button>
        <button
          type="button"
          className={`ops-tab-btn ${tab === 'opportunities' ? 'active' : ''}`}
          onClick={() => setTab('opportunities')}
        >
          <Compass size={15} /> Opportunities ({opportunities.length})
        </button>
        <button
          type="button"
          className={`ops-tab-btn ${tab === 'timeline' ? 'active' : ''}`}
          onClick={() => setTab('timeline')}
        >
          <Calendar size={15} /> Calendar & Timeline ({timelineEvents.length})
        </button>
        <button
          type="button"
          className={`ops-tab-btn ${tab === 'settings' ? 'active' : ''}`}
          onClick={() => setTab('settings')}
        >
          <SettingsIcon size={15} /> Notifications, PWA & Scan Logs
        </button>
      </nav>

      {loading ? (
        <div className="ops-panel">Loading OpportunityOS command center...</div>
      ) : (
        <>
          {tab === 'overview' && (
            <>
              <div className="ops-kpi-grid">
                <div className="ops-kpi-card">
                  <div className="ops-kpi-label">Total Tracked / ECE Eligible</div>
                  <div className="ops-kpi-value">
                    {metrics.total} <span style={{ fontSize: 16, color: '#72e0c5' }}>/ {metrics.eligible}</span>
                  </div>
                  <div className="ops-kpi-sub">All India & Remote · No physical test</div>
                </div>
                <div className="ops-kpi-card">
                  <div className="ops-kpi-label">Applications Open Now</div>
                  <div className="ops-kpi-value">{metrics.openNow}</div>
                  <div className="ops-kpi-sub">{metrics.deadlines15d} deadlines within 15 days</div>
                </div>
                <div className="ops-kpi-card">
                  <div className="ops-kpi-label">Upcoming Exams (30d)</div>
                  <div className="ops-kpi-value">{metrics.exams30d}</div>
                  <div className="ops-kpi-sub">Independent exam reminders active</div>
                </div>
                <div className="ops-kpi-card">
                  <div className="ops-kpi-label">Verified vs Tentative</div>
                  <div className="ops-kpi-value">
                    {metrics.verifiedCount} <span style={{ fontSize: 16, color: '#fcd34d' }}>/ {metrics.tentativeCount}</span>
                  </div>
                  <div className="ops-kpi-sub">Primary-source checked · {metrics.recentChanges} date updates</div>
                </div>
              </div>

              <section id="daily-briefing" className="briefing-card" aria-label="Daily Opportunity Briefing">
                <div className="briefing-header">
                  <div>
                    <div className="briefing-kicker">
                      Autonomous 08:00 AM IST Personal Briefing · {report?.briefingDate || today}
                    </div>
                    <h2 className="briefing-title">GOOD MORNING – YOUR DAILY OPPORTUNITY BRIEFING</h2>
                    <div className="briefing-meta">
                      <span>Generated: {fmtIst(briefingData?.briefing?.generated_at)}</span>
                      <span>
                        Last successful scan:{' '}
                        {fmtIst(briefingData?.lastSuccessfulScan?.completed_at || report?.scanHealth.lastSuccessfulScanAt)}
                      </span>
                      <span>
                        Next Discovery: {fmtIst(briefingData?.schedule.nextDiscoveryRunAt)} · Next Briefing:{' '}
                        {fmtIst(briefingData?.schedule.nextBriefingRunAt)}
                      </span>
                    </div>
                  </div>
                  <div className="ops-topbar-actions">
                    <button
                      type="button"
                      className="ops-btn-secondary"
                      disabled={refreshingBriefing}
                      onClick={() => handleRefreshBriefing(false)}
                    >
                      <Sparkles size={14} /> {refreshingBriefing ? 'Refreshing...' : 'Refresh Briefing'}
                    </button>
                  </div>
                </div>

                {report && (
                  <div className="briefing-sections">
                    {/* G. Today's Action Plan */}
                    <div className="briefing-box">
                      <h3>
                        <span>G. Today&apos;s Action Plan</span>
                        <span className="ops-chip ops-chip-fit">{report.todaysActionPlan.length} priority</span>
                      </h3>
                      <ul className="briefing-item-list">
                        {report.todaysActionPlan.map((step) => (
                          <li key={`${step.rank}-${step.action}`}>
                            <div className="briefing-item-top">
                              {step.opportunityId ? (
                                <Link href={`/opportunities/${step.opportunityId}`}>
                                  {step.rank}. {step.action}
                                </Link>
                              ) : (
                                <strong>
                                  {step.rank}. {step.action}
                                </strong>
                              )}
                              <span
                                className={`ops-badge ${
                                  step.urgency === 'urgent'
                                    ? 'ops-badge-needs_review'
                                    : step.urgency === 'high'
                                      ? 'ops-badge-tentative'
                                      : 'ops-badge-awaiting_notification'
                                }`}
                              >
                                {step.urgency}
                              </span>
                            </div>
                            <div className="briefing-meta">{step.detail}</div>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* A. New Opportunities */}
                    <div className="briefing-box">
                      <h3>
                        <span>A. New Opportunities (Last 24h)</span>
                        <span className="ops-chip">{report.newOpportunities.count} new</span>
                      </h3>
                      {report.newOpportunities.count === 0 ? (
                        <p className="ops-muted" style={{ lineHeight: 1.55 }}>
                          {report.newOpportunities.emptyMessage ||
                            'No new eligible opportunities discovered in the last 24 hours. Your existing deadlines and upcoming examinations are still being monitored.'}
                        </p>
                      ) : (
                        <ul className="briefing-item-list">
                          {report.newOpportunities.items.map((item) => (
                            <li key={item.id}>
                              <div className="briefing-item-top">
                                <Link href={`/opportunities/${item.id}`}>{item.title}</Link>
                                <a
                                  href={item.official_application_url || item.source_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="ops-chip ops-chip-fit"
                                >
                                  Apply <ExternalLink size={11} />
                                </a>
                              </div>
                              <div className="briefing-meta">
                                <span>{item.organization}</span>
                                <span>Opens: {item.application_open_date || 'TBA'}</span>
                                <span>Closes: {item.application_deadline || 'TBA'}</span>
                                <span>{item.branch_eligibility || 'Check branch'}</span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    {/* B. Deadline Alerts */}
                    <div className="briefing-box">
                      <h3>
                        <span>B. Deadline Alerts</span>
                        <span className="ops-chip">
                          {report.deadlineAlerts.closingToday.length +
                            report.deadlineAlerts.closingIn3Days.length +
                            report.deadlineAlerts.closingIn7Days.length +
                            report.deadlineAlerts.closingIn15Days.length}{' '}
                          upcoming
                        </span>
                      </h3>
                      {[
                        { label: 'Closing Today', list: report.deadlineAlerts.closingToday },
                        { label: 'Closing in 1–3 Days', list: report.deadlineAlerts.closingIn3Days },
                        { label: 'Closing in 4–7 Days', list: report.deadlineAlerts.closingIn7Days },
                        { label: 'Closing in 8–15 Days', list: report.deadlineAlerts.closingIn15Days },
                      ].map((group) => (
                        <div key={group.label} style={{ marginBottom: 10 }}>
                          <div className="ops-small-meta" style={{ fontWeight: 700, color: '#cbd5e1' }}>
                            {group.label} ({group.list.length})
                          </div>
                          {group.list.length > 0 && (
                            <ul className="briefing-item-list">
                              {group.list.map((item) => (
                                <li key={item.id}>
                                  <div className="briefing-item-top">
                                    <Link href={`/opportunities/${item.id}`}>{item.title}</Link>
                                    <span className="ops-chip">{item.application_deadline}</span>
                                  </div>
                                  <div className="briefing-meta">
                                    <span>{item.organization}</span>
                                    <span>{item.days_left === 0 ? 'Closes today' : `${item.days_left}d left`}</span>
                                    <a
                                      href={item.official_application_url || item.source_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                    >
                                      Portal
                                    </a>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* C. Upcoming Examinations */}
                    <div className="briefing-box">
                      <h3>
                        <span>C. Upcoming Examinations</span>
                        <span className="ops-chip">
                          {report.upcomingExams.in7Days.length +
                            report.upcomingExams.in15Days.length +
                            report.upcomingExams.in30Days.length}{' '}
                          scheduled
                        </span>
                      </h3>
                      {[
                        { label: 'Next 7 Days', list: report.upcomingExams.in7Days },
                        { label: '8–15 Days', list: report.upcomingExams.in15Days },
                        { label: '16–30 Days', list: report.upcomingExams.in30Days },
                      ].map((bucket) => (
                        <div key={bucket.label} style={{ marginBottom: 10 }}>
                          <div className="ops-small-meta" style={{ fontWeight: 700, color: '#cbd5e1' }}>
                            {bucket.label} ({bucket.list.length})
                          </div>
                          {bucket.list.length > 0 && (
                            <ul className="briefing-item-list">
                              {bucket.list.map((item) => (
                                <li key={item.id}>
                                  <div className="briefing-item-top">
                                    <Link href={`/opportunities/${item.id}`}>{item.title}</Link>
                                    <span className="ops-chip">{item.exam_date}</span>
                                  </div>
                                  <div className="briefing-meta">
                                    <span>{item.organization}</span>
                                    <span>{item.days_left}d away</span>
                                    <span className={`ops-badge ops-badge-${item.verification_status}`}>
                                      {item.verification_status}
                                    </span>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* D. Date Changes & F. Scan Health */}
                    <div className="briefing-box">
                      <h3>
                        <span>D. Date Changes & F. Scan Health</span>
                        <span className="ops-chip">{report.dateChanges.length} changes</span>
                      </h3>
                      {report.dateChanges.length === 0 ? (
                        <p className="ops-muted" style={{ marginBottom: 12 }}>
                          No official date revisions detected since last verified import.
                        </p>
                      ) : (
                        <ul className="briefing-item-list" style={{ marginBottom: 12 }}>
                          {report.dateChanges.map((dc) => (
                            <li key={dc.id}>
                              <div className="briefing-item-top">
                                <strong>{dc.opportunity_title || 'Tracked Notification'}</strong>
                                <a href={dc.source_url} target="_blank" rel="noopener noreferrer">
                                  Source
                                </a>
                              </div>
                              <div className="briefing-meta">
                                <span>Old: {JSON.stringify(dc.old_dates)}</span>
                                <span>New: {JSON.stringify(dc.new_dates)}</span>
                                <span>Checked: {fmtIst(dc.changed_at)}</span>
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}

                      <div className="ops-note-box">
                        <div>
                          <strong>Scan Health:</strong> Status {report.scanHealth.lastRunStatus || 'initial'} · Checked{' '}
                          {report.scanHealth.totalSourcesChecked} sources · {report.scanHealth.newlyDiscovered} added ·{' '}
                          {report.scanHealth.recordsUpdated} updated · {report.scanHealth.duplicatesSkipped} skipped ·{' '}
                          {report.scanHealth.failedWebsites.length} failed ·{' '}
                          {report.scanHealth.awaitingVerificationCount} awaiting official notice.
                        </div>
                      </div>
                    </div>

                    {/* E. Personalized Opportunities */}
                    <div className="briefing-box">
                      <h3>
                        <span>E. Personalized For Your 2027 ECE Profile</span>
                      </h3>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
                        {(
                          [
                            ['ece', 'ECE Match'],
                            ['batch2027', '2027 Batch'],
                            ['comp', '₹10L / ₹15k+'],
                            ['remote', 'Remote / OSS'],
                            ['research', 'Research'],
                          ] as Array<[PersonalizedKey, string]>
                        ).map(([k, lbl]) => (
                          <button
                            key={k}
                            type="button"
                            className={`ops-btn-status ${personalizedTab === k ? 'active' : ''}`}
                            onClick={() => setPersonalizedTab(k)}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                      <ul className="briefing-item-list">
                        {(personalizedTab === 'ece'
                          ? report.personalizedOpportunities.eceMatches
                          : personalizedTab === 'batch2027'
                            ? report.personalizedOpportunities.batch2027Matches
                            : personalizedTab === 'comp'
                              ? report.personalizedOpportunities.compensationMatches
                              : personalizedTab === 'remote'
                                ? report.personalizedOpportunities.remoteMatches
                                : report.personalizedOpportunities.researchMatches
                        ).map((item) => (
                          <li key={item.id}>
                            <div className="briefing-item-top">
                              <Link href={`/opportunities/${item.id}`}>{item.title}</Link>
                              <span className="ops-chip">
                                {item.application_deadline || item.exam_date || item.application_open_date || 'Monitored'}
                              </span>
                            </div>
                            <div className="briefing-meta">
                              <span>{item.organization}</span>
                              {item.compensation && <span>{item.compensation}</span>}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </section>
            </>
          )}

          {tab === 'opportunities' && (
            <section>
              <div className="ops-panel" style={{ marginBottom: 14 }}>
                <div className="ops-toolbar">
                  <input
                    className="ops-input"
                    type="search"
                    placeholder="Search title, org, GATE, BARC, GSoC, ECE, Tamil Nadu..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                  <select
                    className="ops-select"
                    aria-label="Filter by category"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value as 'all' | Category)}
                  >
                    <option value="all">All Categories</option>
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {CATEGORY_LABELS[c]}
                      </option>
                    ))}
                  </select>
                  <select
                    className="ops-select"
                    aria-label="Filter by verification status"
                    value={verificationFilter}
                    onChange={(e) => setVerificationFilter(e.target.value as 'all' | VerificationStatus)}
                  >
                    <option value="all">All Verification Statuses</option>
                    {VERIFICATION_STATUSES.map((v) => (
                      <option key={v} value={v}>
                        {v.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                  <select
                    className="ops-select"
                    aria-label="Filter by user tracking status"
                    value={userStatusFilter}
                    onChange={(e) => setUserStatusFilter(e.target.value as 'all' | UserStatus)}
                  >
                    <option value="all">All Tracking Statuses</option>
                    {USER_STATUSES.map((u) => (
                      <option key={u} value={u}>
                        {USER_STATUS_LABELS[u]}
                      </option>
                    ))}
                  </select>
                  <select
                    className="ops-select"
                    aria-label="Sort opportunities"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as 'nearest' | 'deadline' | 'exam' | 'title')}
                  >
                    <option value="nearest">Sort: Nearest Actionable Date</option>
                    <option value="deadline">Sort: Application Deadline</option>
                    <option value="exam">Sort: Exam Date</option>
                    <option value="title">Sort: Alphabetical</option>
                  </select>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 13, color: '#cbd5e1', cursor: 'pointer' }}>
                    <input type="checkbox" checked={fitOnly} onChange={(e) => setFitOnly(e.target.checked)} />
                    Only show 2027 B.Tech ECE Profile Matches (excludes non-ECE & physical endurance tests)
                  </label>
                  <span className="ops-muted">
                    <ListFilter size={13} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />
                    Showing {filteredOpportunities.length} of {opportunities.length} records
                  </span>
                </div>
              </div>

              <div className="ops-card-list">
                {filteredOpportunities.map((opp) => {
                  const next = nearestDateForOpp(opp, today);
                  return (
                    <article key={opp.id} className="ops-opp-card">
                      <div className="ops-opp-head">
                        <div>
                          <div className="ops-meta-row" style={{ marginBottom: 4 }}>
                            <span className="ops-chip">{CATEGORY_LABELS[opp.category]}</span>
                            {opp.organization && <span className="ops-chip">{opp.organization}</span>}
                            {opp.subcategory && <span className="ops-chip">{opp.subcategory}</span>}
                            {opp.profile_fit_verified && (
                              <span className="ops-chip ops-chip-fit">
                                <CheckCircle2 size={11} /> ECE 2027 Match
                              </span>
                            )}
                          </div>
                          <Link href={`/opportunities/${opp.id}`} className="ops-opp-title">
                            {opp.title}
                          </Link>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                          {next && (
                            <span className="ops-chip ops-chip-fit">
                              <Clock size={11} /> {next.label}: {next.date} ({next.days === 0 ? 'Today' : `${next.days}d`})
                            </span>
                          )}
                          <span className={`ops-badge ops-badge-${opp.verification_status}`}>
                            {opp.verification_status.replace(/_/g, ' ')}
                          </span>
                        </div>
                      </div>

                      <div className="ops-muted">{opp.summary}</div>

                      <div className="briefing-meta">
                        <span>Opens: {opp.application_open_date || 'TBA'}</span>
                        <span>Deadline: {opp.application_deadline || 'TBA'}</span>
                        <span>Exam: {opp.exam_date || 'TBA'}</span>
                        <span>Branch: {opp.branch_eligibility || 'Check notice'}</span>
                        {opp.compensation && <span>Pay/Stipend: {opp.compensation}</span>}
                      </div>

                      <div className="ops-opp-actions">
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {(['interested', 'applied', 'not_interested', 'completed'] as UserStatus[]).map((st) => (
                            <button
                              key={st}
                              type="button"
                              disabled={savingId === opp.id}
                              onClick={() => handleStatusUpdate(opp.id, { user_status: st })}
                              className={`ops-btn-status ${opp.user_status === st ? 'active' : ''}`}
                            >
                              {USER_STATUS_LABELS[st]}
                            </button>
                          ))}
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          <Link href={`/opportunities/${opp.id}`} className="ops-btn-ghost">
                            Details & Evidence
                          </Link>
                          <a
                            href={opp.official_application_url || opp.source_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="ops-btn-secondary"
                          >
                            Official Portal <ExternalLink size={13} />
                          </a>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {tab === 'timeline' && (
            <section className="ops-panel">
              <h2 className="ops-section-heading">
                <Calendar size={17} /> Chronological Calendar & Upcoming Dates ({timelineEvents.length})
              </h2>
              {timelineEvents.length === 0 ? (
                <p className="ops-muted">No dated future events recorded yet.</p>
              ) : (
                <ul className="ops-list-clean">
                  {timelineEvents.map((ev) => (
                    <li key={ev.id}>
                      <div className="ops-detail-topbar" style={{ flexWrap: 'wrap' }}>
                        <div>
                          <span className="ops-chip ops-chip-fit" style={{ marginRight: 8 }}>
                            {ev.date} ({ev.days === 0 ? 'Today' : `in ${ev.days}d`})
                          </span>
                          <span className="ops-chip" style={{ marginRight: 8 }}>
                            {ev.type}
                          </span>
                          <Link href={`/opportunities/${ev.oppId}`} style={{ color: '#f8fafc', fontWeight: 600 }}>
                            {ev.title}
                          </Link>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span className={`ops-badge ops-badge-${ev.status}`}>{ev.status.replace(/_/g, ' ')}</span>
                          <a href={ev.url} target="_blank" rel="noopener noreferrer" className="ops-btn-ghost">
                            Portal <ExternalLink size={12} />
                          </a>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {tab === 'settings' && (
            <div style={{ display: 'grid', gap: 16 }}>
              <div className="ops-detail-grid">
                <section className="ops-panel">
                  <h2 className="ops-section-heading">
                    <Smartphone size={17} /> Mobile App Installation (PWA) & Web Push
                  </h2>
                  <p className="ops-muted" style={{ marginBottom: 12 }}>
                    Status:{' '}
                    <strong>{isStandalone ? 'Installed Standalone App' : 'Running in Browser Tab'}</strong>
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                    <button type="button" onClick={handleInstallClick} className="ops-btn-primary">
                      <Download size={15} />
                      {isStandalone ? 'App Installed' : 'Install OpportunityOS App'}
                    </button>
                    <button type="button" onClick={handleEnablePush} disabled={pushBusy} className="ops-btn-secondary">
                      <Bell size={15} />
                      {pushBusy ? 'Enabling Push...' : 'Enable Phone Push Notifications'}
                    </button>
                  </div>
                  <p className="ops-muted" style={{ fontSize: 12 }}>
                    Registered Push Subscriptions: <strong>{settingsData?.channels.web_push_subscriptions ?? 0}</strong>.
                    Note: iPhone Safari requires iOS 16.4+ and adding to Home Screen before tapping Enable Phone Push Notifications.
                  </p>
                </section>

                <section className="ops-panel">
                  <h2 className="ops-section-heading">
                    <ShieldCheck size={17} /> Autonomous Channels & Server Health
                  </h2>
                  <dl className="ops-kv-list">
                    <div>
                      <dt>Supabase Database</dt>
                      <dd>{settingsData?.integrations.supabase ? 'Connected' : 'Missing'}</dd>
                    </div>
                    <div>
                      <dt>Web Push (VAPID)</dt>
                      <dd>{settingsData?.channels.web_push ? 'Configured' : 'Missing Keys'}</dd>
                    </div>
                    <div>
                      <dt>Email (Resend)</dt>
                      <dd>{settingsData?.channels.email ? 'Configured' : 'Not configured'}</dd>
                    </div>
                    <div>
                      <dt>Telegram Bot</dt>
                      <dd>{settingsData?.channels.telegram ? 'Configured' : 'Not configured'}</dd>
                    </div>
                    <div>
                      <dt>Web Discovery (Serper)</dt>
                      <dd>{settingsData?.integrations.serper ? 'Configured' : 'Missing SERPER_API_KEY'}</dd>
                    </div>
                    <div>
                      <dt>AI Verification (OpenAI)</dt>
                      <dd>{settingsData?.integrations.openai ? 'Configured' : 'Missing OPENAI_API_KEY'}</dd>
                    </div>
                    <div>
                      <dt>Daily Schedules (IST)</dt>
                      <dd>
                        {settingsData?.discoveryTime} Discovery · {settingsData?.updateTime} Briefing
                      </dd>
                    </div>
                    <div>
                      <dt>Cron Auth Secret</dt>
                      <dd>{settingsData?.integrations.cronSecret ? 'Protected' : 'Missing CRON_SECRET'}</dd>
                    </div>
                  </dl>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                    <button type="button" onClick={() => handleTestNotification('general')} className="ops-btn-secondary">
                      <Send size={14} /> Send Test Alert
                    </button>
                    <button type="button" onClick={() => handleTestNotification('briefing')} className="ops-btn-secondary">
                      <Bell size={14} /> Test Morning Briefing Alert
                    </button>
                    <button
                      type="button"
                      disabled={importingCatalog}
                      onClick={handleReimportResearch}
                      className="ops-btn-ghost"
                    >
                      <RefreshCw size={14} /> {importingCatalog ? 'Syncing...' : 'Sync Research Catalog'}
                    </button>
                  </div>
                </section>
              </div>

              <section className="ops-panel">
                <h2 className="ops-section-heading">
                  <Activity size={17} /> Automated Scan Runs ({settingsData?.scanHistory.length || 0})
                </h2>
                <ul className="ops-list-clean">
                  {(settingsData?.scanHistory || []).map((run) => (
                    <li key={run.id}>
                      <div className="ops-detail-topbar" style={{ flexWrap: 'wrap' }}>
                        <div>
                          <span className={`ops-badge ops-badge-${run.status}`} style={{ marginRight: 8 }}>
                            {run.status}
                          </span>
                          <strong>{run.trigger_type.toUpperCase()}</strong> · {run.sources_scanned} sources · +
                          {run.records_added} added · {run.records_updated} updated · {run.duplicates_skipped} skipped
                        </div>
                        <span className="ops-muted">{fmtIst(run.completed_at || run.started_at)}</span>
                      </div>
                      {run.error_message && (
                        <div className="ops-muted" style={{ marginTop: 4, color: '#fda4af' }}>
                          {run.error_message}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              </section>

              <section className="ops-panel">
                <h2 className="ops-section-heading">
                  <History size={17} /> Notification Delivery History ({settingsData?.notificationHistory.length || 0})
                </h2>
                {(settingsData?.notificationHistory || []).length === 0 ? (
                  <p className="ops-muted">
                    No notifications recorded yet. Subscribe a device or configure Email/Telegram and trigger a test.
                  </p>
                ) : (
                  <ul className="ops-list-clean">
                    {(settingsData?.notificationHistory || []).map((log) => (
                      <li key={log.id}>
                        <div className="ops-small-meta">
                          <span className="ops-chip">{log.channel}</span>
                          <span className="ops-chip">{log.notification_type}</span>
                          <span
                            className={`ops-badge ${
                              log.status === 'sent' ? 'ops-badge-verified' : 'ops-badge-needs_review'
                            }`}
                          >
                            {log.status}
                          </span>
                          <span>{fmtIst(log.sent_at)}</span>
                        </div>
                        <strong>{log.title}</strong>
                        {log.detail && <div className="ops-muted">{log.detail}</div>}
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {settingsData?.candidateProfile && (
                <section className="ops-panel">
                  <h2 className="ops-section-heading">
                    <AlertTriangle size={17} /> Candidate Eligibility Profile
                  </h2>
                  <p className="ops-muted">
                    {settingsData.candidateProfile.degree} · Batch {settingsData.candidateProfile.graduationYear} ·{' '}
                    {settingsData.candidateProfile.institution} · {settingsData.candidateProfile.locationPreference} ·
                    Min Full-Time ₹{settingsData.candidateProfile.minFullTimeLpa} LPA · Min Internship ₹
                    {settingsData.candidateProfile.minInternshipMonthlyInr.toLocaleString('en-IN')}/month · Physical endurance
                    roles excluded unless separately tracked.
                  </p>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
