'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowUpRight,
  Bell,
  BellRing,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Download,
  ExternalLink,
  FileCheck2,
  Filter,
  Globe2,
  GraduationCap,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Radar,
  RefreshCw,
  Search,
  Settings2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Sun,
  Target,
  X,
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

type Nav = 'overview' | 'opportunities' | 'calendar' | 'settings';
type BriefingTab = 'action' | 'new' | 'deadlines' | 'profile' | 'health';
type ThemeMode = 'dark' | 'light';

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
};

type SettingsData = {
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
  updateTime: string;
  discoveryTime: string;
  notificationHistory: NotificationLogRecord[];
  scanHistory: ScanRun[];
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

type ScanReport = {
  status: 'running' | 'success' | 'partial' | 'error';
  startedAt: string;
  completedAt?: string;
  scanned: number;
  added: number;
  updated: number;
  skipped: number;
  reminders: number;
  errors: string[];
  failedSources?: string[];
  message?: string;
};

const LAST_SCAN_KEY = 'opportunityos:lastSuccessfulScanAt';
const THEME_KEY = 'opportunityos:theme';

const categoryMeta: Record<Category, { label: string; icon: string }> = {
  government_job: { label: 'Government', icon: '🏛️' },
  psu: { label: 'PSU', icon: '⚙️' },
  pg_entrance: { label: 'PG entrance', icon: '🎓' },
  open_source: { label: 'Open source', icon: '💻' },
  fellowship: { label: 'Fellowship', icon: '🚀' },
  internship: { label: 'Internship', icon: '🧪' },
  full_time: { label: 'Full-time', icon: '💼' },
  scholarship: { label: 'Scholarship', icon: '🏅' },
  research: { label: 'Research', icon: '🔬' },
};

const overviewScopeCategories: Category[] = [
  'government_job',
  'psu',
  'pg_entrance',
  'open_source',
  'internship',
  'full_time',
  'scholarship',
  'research',
];

const userStatusLabels: Record<UserStatus, string> = {
  not_reviewed: 'Not reviewed',
  interested: 'Interested',
  applied: 'Applied',
  not_interested: 'Not interested',
  completed: 'Completed',
};

const navItems: Array<{ id: Nav; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'opportunities', label: 'Opportunities', icon: Target },
  { id: 'calendar', label: 'Timeline', icon: CalendarDays },
  { id: 'settings', label: 'Settings', icon: Settings2 },
];

function todayIstIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function displayDate(date: string | null): string {
  if (!date) return 'Not announced';
  return new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function displayDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Never';
  return (
    d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }) + ' IST'
  );
}

function dateDiff(date: string): number {
  const today = todayIstIso();
  return Math.ceil((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

function nextMilestone(o: Opportunity): { date: string | null; label: string } | null {
  const list = [
    ['application_deadline', 'Apply by'],
    ['exam_date', 'Exam'],
    ['application_open_date', 'Opens'],
    ['programme_start_date', 'Starts'],
    ['result_date', 'Result'],
  ] as const;
  const upcoming = list
    .map(([field, label]) => ({ date: o[field], label }))
    .filter((x) => x.date && dateDiff(x.date) >= 0)
    .sort((a, b) => a.date!.localeCompare(b.date!));
  return upcoming[0] || null;
}

function countdown(date: string): string {
  const d = dateDiff(date);
  if (d === 0) return 'Today';
  if (d === 1) return 'Tomorrow';
  return `${d} days left`;
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr.buffer;
}

export default function Dashboard() {
  const [items, setItems] = useState<Opportunity[]>([]);
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [briefingData, setBriefingData] = useState<BriefingResponse | null>(null);

  const [nav, setNav] = useState<Nav>('overview');
  const [briefingTab, setBriefingTab] = useState<BriefingTab>('action');
  const [theme, setTheme] = useState<ThemeMode>('dark');
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<'all' | Category>('all');
  const [verStatusFilter, setVerStatusFilter] = useState<'all' | VerificationStatus>('all');
  const [userStatusFilter, setUserStatusFilter] = useState<'all' | UserStatus>('all');
  const [fitOnly, setFitOnly] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanReport, setScanReport] = useState<ScanReport | null>(null);
  const [lastSuccessfulScanAt, setLastSuccessfulScanAt] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [toast, setToast] = useState('');
  const [pushEnabled, setPushEnabled] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);

  const userMenuRef = useRef<HTMLDivElement | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [a, b, c] = await Promise.all([
        fetch('/api/opportunities', { cache: 'no-store' }),
        fetch('/api/settings', { cache: 'no-store' }),
        fetch('/api/briefing', { cache: 'no-store' }),
      ]);
      if (a.status === 401 || b.status === 401 || c.status === 401) {
        window.location.href = '/login';
        return;
      }
      const [ad, bd, cd] = await Promise.all([
        a.json().catch(() => ({})),
        b.json().catch(() => ({})),
        c.json().catch(() => ({})),
      ]);
      if (b.ok) setSettings(bd as SettingsData);
      if (c.ok) {
        const bJson = cd as BriefingResponse;
        setBriefingData(bJson);
        if (bJson.lastSuccessfulScan?.completed_at) {
          setLastSuccessfulScanAt(bJson.lastSuccessfulScan.completed_at);
        }
      }
      if (!a.ok) {
        setItems([]);
        setLoadError(typeof ad.error === 'string' ? ad.error : `Failed to load opportunities (HTTP ${a.status}).`);
      } else {
        const list = (ad.opportunities || []) as Opportunity[];
        setItems(list);
        const latestVerified = list.map((o) => o.last_verified_at).filter((x): x is string => !!x).sort().at(-1) || null;
        if (latestVerified) {
          setLastSuccessfulScanAt((prev) => (prev && prev > latestVerified ? prev : latestVerified));
        }
      }
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load data. Check your database setup.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      const savedScan = window.localStorage.getItem(LAST_SCAN_KEY);
      if (savedScan) setLastSuccessfulScanAt(savedScan);
      const savedTheme = window.localStorage.getItem(THEME_KEY);
      if (savedTheme === 'light' || savedTheme === 'dark') {
        setTheme(savedTheme);
        document.documentElement.setAttribute('data-theme', savedTheme);
      } else {
        document.documentElement.setAttribute('data-theme', 'dark');
      }
      const params = new URLSearchParams(window.location.search);
      const t = params.get('tab');
      if (t === 'overview' || t === 'opportunities' || t === 'calendar' || t === 'settings') {
        setNav(t);
      }
      setIsStandalone(
        window.matchMedia('(display-mode: standalone)').matches ||
          Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone)
      );
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    load();
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setIsStandalone(true);
      setDeferredPrompt(null);
      setToast('OpportunityOS installed in standalone app mode.');
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [load]);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/' })
        .then(async (reg) => {
          if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          const readyReg = await navigator.serviceWorker.ready;
          if (readyReg.pushManager) {
            const existingSub = await readyReg.pushManager.getSubscription();
            if (existingSub) {
              setPushEnabled(true);
              if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
                fetch('/api/push/subscribe', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(existingSub),
                }).catch(() => {});
              }
            }
          }
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setUserMenuOpen(false);
      }
    }
    function handleEsc(event: KeyboardEvent) {
      if (event.key === 'Escape') setUserMenuOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, []);

  useEffect(() => {
    if (toast) {
      const t = setTimeout(() => setToast(''), 4200);
      return () => clearTimeout(t);
    }
  }, [toast]);

  function switchTheme(next: ThemeMode) {
    setTheme(next);
    document.documentElement.setAttribute('data-theme', next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
  }

  const filtered = useMemo(() => {
    return items.filter((o) => {
      if (category !== 'all') {
        if (category === 'open_source') {
          if (o.category !== 'open_source' && o.category !== 'fellowship') return false;
        } else if (o.category !== category) {
          return false;
        }
      }
      if (verStatusFilter !== 'all' && o.verification_status !== verStatusFilter) return false;
      if (userStatusFilter !== 'all' && o.user_status !== userStatusFilter) return false;
      if (fitOnly && (!o.profile_fit_verified || o.physical_test_required)) return false;
      if (
        search &&
        !`${o.title} ${o.organization || ''} ${o.subcategory || ''} ${o.summary || ''} ${o.branch_eligibility || ''}`
          .toLowerCase()
          .includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [items, category, verStatusFilter, userStatusFilter, fitOnly, search]);

  const upcoming = useMemo(
    () =>
      items
        .filter((o) => o.user_status !== 'not_interested')
        .map((o) => ({ o, m: nextMilestone(o) }))
        .filter((x) => x.m)
        .sort((a, b) => a.m!.date!.localeCompare(b.m!.date!)),
    [items]
  );

  const openApplications = items.filter(
    (o) => o.verification_status !== 'closed' && o.application_deadline && dateDiff(o.application_deadline) >= 0
  ).length;
  const upcomingExams = items.filter((o) => o.exam_date && dateDiff(o.exam_date) >= 0).length;
  const newlyDiscovered = items.filter((o) => Date.now() - Date.parse(o.discovered_at) < 7 * 86400000).length;

  async function enablePush() {
    try {
      const vapidKey = settings?.vapidPublicKey || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || '';
      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !vapidKey) {
        throw new Error('Push is not supported in this browser or VAPID keys are missing.');
      }
      const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
      if (isIOS && !isStandalone) {
        setShowInstallHelp(true);
        throw new Error('On iPhone, add OpportunityOS to the Home Screen first, then tap Enable phone notifications.');
      }
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error('Notification permission was denied in browser settings.');

      const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      const readyReg = await navigator.serviceWorker.ready;
      const existingSub = await readyReg.pushManager.getSubscription();
      const sub =
        existingSub ||
        (await readyReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(vapidKey),
        }));

      const r = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub),
      });
      if (!r.ok) throw new Error((await r.json()).error || 'Unable to save notification subscription.');
      setPushEnabled(true);
      await load();
      // Immediately send a live push check so user sees confirmation on their phone
      const testRes = await fetch('/api/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'general' }),
      });
      setToast(testRes.ok ? 'Phone alerts enabled & test alert sent to this device.' : 'Phone notifications registered for this device.');
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Could not enable notifications.');
    }
  }

  async function runScan() {
    if (scanning) return;
    const startedAt = new Date().toISOString();
    setScanning(true);
    setScanReport({
      status: 'running',
      startedAt,
      scanned: 0,
      added: 0,
      updated: 0,
      skipped: 0,
      reminders: 0,
      errors: [],
      message: 'Scanning official portals & live career feeds, verifying dates and eligibility…',
    });
    try {
      const r = await fetch('/api/scan', { method: 'POST' });
      if (r.status === 401) {
        window.location.href = '/login';
        return;
      }
      const data = await r.json().catch(() => ({}));
      if (r.status === 409) {
        throw new Error(data.error || 'Another scan is already running.');
      }
      if (!r.ok) throw new Error(typeof data.error === 'string' ? data.error : `Scan failed (HTTP ${r.status}).`);
      const d = data.discovery || { sourcesScanned: 0, added: 0, updated: 0, skipped: 0, failedSources: [], errors: [] };
      const rem = data.reminders || { sent: 0 };
      const hardErrorsList = Array.isArray(d.errors) ? d.errors.map(String) : [];
      const failedSourcesList = Array.isArray(d.failedSources) ? d.failedSources.map(String) : [];
      const completedAt = data.scanRun?.completed_at || new Date().toISOString();
      const hardErrors = hardErrorsList.length > 0;
      const status: ScanReport['status'] = hardErrors
        ? 'partial'
        : failedSourcesList.length > 0 && d.added === 0 && d.updated === 0
          ? 'partial'
          : 'success';

      const report: ScanReport = {
        status,
        startedAt,
        completedAt,
        scanned: Number(d.sourcesScanned || 0),
        added: Number(d.added || 0),
        updated: Number(d.updated || 0),
        skipped: Number(d.skipped || 0),
        reminders: Number(rem.sent || rem.recalculated || 0),
        errors: hardErrorsList,
        failedSources: failedSourcesList,
        message: hardErrors
          ? `Scan completed with ${hardErrorsList.length} error(s).`
          : `Scan complete · ${Number(d.sourcesScanned || 0)} official sources checked · ${Number(d.added || 0)} verified & added.`,
      };
      setScanReport(report);
      setLastSuccessfulScanAt(completedAt);
      try {
        window.localStorage.setItem(LAST_SCAN_KEY, completedAt);
      } catch {
        // ignore
      }
      setToast(`Scan complete · ${report.scanned} sources · +${report.added} new · ${report.updated} updated`);
      await load();
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Scan failed.';
      setScanReport({
        status: 'error',
        startedAt,
        completedAt: new Date().toISOString(),
        scanned: 0,
        added: 0,
        updated: 0,
        skipped: 0,
        reminders: 0,
        errors: [message],
        message,
      });
      setToast(message);
    } finally {
      setScanning(false);
    }
  }

  async function updateUserStatus(id: string, patch: { user_status?: UserStatus; archived?: boolean }) {
    try {
      const r = await fetch(`/api/opportunities/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(json.error || 'Could not update opportunity');
      if (patch.archived) {
        setItems((x) => x.filter((i) => i.id !== id));
        setToast('Opportunity archived.');
      } else {
        setItems((x) => x.map((i) => (i.id === id ? json.opportunity : i)));
        setToast('Status saved & reminders updated.');
      }
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    }
  }

  async function testNotifications(type: 'general' | 'briefing' = 'general') {
    setTesting(true);
    try {
      const r = await fetch('/api/notifications/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type }),
      });
      const data = await r.json();
      if (!r.ok) throw new Error(data.error || 'Test failed');
      const okChannels = Array.isArray(data.results)
        ? data.results.filter((x: { ok: boolean; channel: string }) => x.ok).map((x: { channel: string }) => x.channel)
        : [];
      setToast(`Test sent via ${okChannels.join(', ') || 'configured channels'}.`);
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Notification test failed.');
    } finally {
      setTesting(false);
    }
  }

  async function reimportResearch() {
    setImporting(true);
    try {
      const r = await fetch('/api/import', { method: 'POST' });
      const json = await r.json();
      if (!r.ok || !json.ok) throw new Error(json.error || 'Import failed');
      setToast(`Catalog synced: ${json.summary.imported} imported, ${json.summary.updated} updated.`);
      await load();
    } catch (e) {
      setToast(e instanceof Error ? e.message : String(e));
    } finally {
      setImporting(false);
    }
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  }

  async function install() {
    if (isStandalone) {
      setToast('OpportunityOS is already running as an installed app.');
      return;
    }
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
        setToast('OpportunityOS installation confirmed.');
      } else {
        setShowInstallHelp(true);
      }
    } else {
      setShowInstallHelp(true);
      setNav('settings');
    }
  }

  const pageTitle = navItems.find((n) => n.id === nav)?.label || 'Overview';
  const report = briefingData?.briefing?.report || null;
  const activeChannelCount = settings
    ? [settings.channels.web_push, settings.channels.email, settings.channels.telegram].filter(Boolean).length
    : 0;

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark small">
            <Radar size={20} />
          </div>
          <div>
            <strong>
              Opportunity<span>OS</span>
            </strong>
            <small>PERSONAL TRACKER</small>
          </div>
          <button className="icon-btn close-sidebar" onClick={() => setMobileMenu(false)} aria-label="Close menu">
            <X size={18} />
          </button>
        </div>

        <div className="sidebar-label">WORKSPACE</div>
        <nav>
          {navItems.map((n) => (
            <button
              key={n.id}
              onClick={() => {
                setNav(n.id);
                setMobileMenu(false);
              }}
              className={`nav-link ${nav === n.id ? 'active' : ''}`}
            >
              <n.icon size={18} />
              <span>{n.label}</span>
              {n.id === 'opportunities' && items.length > 0 && <em>{items.length}</em>}
            </button>
          ))}
        </nav>

        <div className="side-spacer" />

        <div className="sidebar-status">
          <div className="status-orb">
            <ShieldCheck size={18} />
          </div>
          <div>
            <b>Official sources only</b>
            <span>Verified dates, not guesses</span>
          </div>
        </div>

        <button className="nav-link logout-link" onClick={logout}>
          <LogOut size={18} />
          <span>Sign out</span>
        </button>
        <div className="sidebar-bottom">
          PRIVATE WORKSPACE <span>·</span> INDIA / IST
        </div>
      </aside>

      {mobileMenu && <button className="scrim" aria-label="Close menu" onClick={() => setMobileMenu(false)} />}

      <main className="main-area">
        <header className="topbar">
          <button className="icon-btn menu-toggle" onClick={() => setMobileMenu(true)} aria-label="Open menu">
            <Menu size={20} />
          </button>
          <div className="breadcrumb">
            Workspace <ChevronRight size={14} /> <b>{pageTitle}</b>
          </div>

          <div className="top-actions" ref={userMenuRef}>
            <div className="live-pill">
              <span /> DAILY MONITOR
            </div>
            <button className="icon-btn" onClick={load} title="Refresh">
              <RefreshCw size={17} />
            </button>
            <button
              type="button"
              className="avatar-btn"
              aria-label="User menu and theme settings"
              aria-expanded={userMenuOpen}
              onClick={() => setUserMenuOpen((prev) => !prev)}
            >
              AC
            </button>

            {userMenuOpen && (
              <div className="user-dropdown" role="menu">
                <div className="user-dd-head">
                  <b>Amit · B.Tech ECE 2027</b>
                  <small>SRM IST · All India / Remote</small>
                </div>

                <div className="theme-toggle-row" aria-label="Appearance theme">
                  <button
                    type="button"
                    className={`theme-btn ${theme === 'dark' ? 'active' : ''}`}
                    onClick={() => switchTheme('dark')}
                  >
                    <Moon size={13} /> Dark
                  </button>
                  <button
                    type="button"
                    className={`theme-btn ${theme === 'light' ? 'active' : ''}`}
                    onClick={() => switchTheme('light')}
                  >
                    <Sun size={13} /> Light
                  </button>
                </div>

                <button
                  type="button"
                  className="dd-action"
                  onClick={() => {
                    setUserMenuOpen(false);
                    setNav('overview');
                    setTimeout(() => document.getElementById('daily-briefing')?.scrollIntoView({ behavior: 'smooth' }), 60);
                  }}
                >
                  <Sparkles size={14} /> Daily Morning Briefing
                </button>
                <button
                  type="button"
                  className="dd-action"
                  onClick={() => {
                    setUserMenuOpen(false);
                    install();
                  }}
                >
                  <Download size={14} /> {isStandalone ? 'App Installed' : 'Install OpportunityOS App'}
                </button>
                <button
                  type="button"
                  className="dd-action"
                  onClick={() => {
                    setUserMenuOpen(false);
                    setNav('settings');
                  }}
                >
                  <Settings2 size={14} /> Notifications &amp; Logs
                </button>
                <button type="button" className="dd-action danger" onClick={logout}>
                  <LogOut size={14} /> Sign out
                </button>
              </div>
            )}
          </div>
        </header>

        <div className="content-wrap">
          {loadError && (
            <div className="alert-banner" role="alert">
              <AlertTriangle size={17} />
              <div>
                <b>Database or backend error</b>
                <p>{loadError}</p>
              </div>
              <button className="icon-btn" onClick={() => setLoadError(null)} aria-label="Dismiss error">
                <X size={15} />
              </button>
            </div>
          )}

          {(nav === 'overview' || nav === 'opportunities') && (
            <ScanStatusPanel
              report={scanReport}
              lastSuccessfulScanAt={lastSuccessfulScanAt}
              onDismiss={() => setScanReport(null)}
            />
          )}

          {nav === 'overview' && (
            <>
              <section className="welcome-row">
                <div>
                  <div className="eyebrow">
                    <Sparkles size={14} /> YOUR OPPORTUNITY RADAR
                  </div>
                  <h1>
                    Your opportunity radar<span className="heading-dot">.</span>
                  </h1>
                  <p>Every opening, exam and deadline. One place. No missed dates.</p>
                </div>
                <button className="primary-btn compact" onClick={runScan} disabled={scanning}>
                  <RefreshCw size={16} className={scanning ? 'spin' : ''} />
                  {scanning ? 'Scanning official sites' : 'Run a scan'}
                </button>
              </section>

              <section className="stat-grid">
                <StatCard
                  icon={<Target />}
                  label="Tracked opportunities"
                  value={items.length}
                  foot="Verified & monitored official records"
                  tone="mint"
                />
                <StatCard
                  icon={<Clock3 />}
                  label="Application deadlines"
                  value={openApplications}
                  foot="Still open or upcoming"
                  tone="blue"
                />
                <StatCard
                  icon={<GraduationCap />}
                  label="Upcoming exams"
                  value={upcomingExams}
                  foot="Exam calendar tracked"
                  tone="purple"
                />
                <StatCard
                  icon={<Sparkles />}
                  label="New this week"
                  value={newlyDiscovered}
                  foot="Discovered in the last 7 days"
                  tone="amber"
                />
              </section>

              {report && (
                <section id="daily-briefing" className="panel briefing-panel">
                  <div className="panel-head">
                    <div>
                      <div className="eyebrow">
                        <Sparkles size={13} /> GOOD MORNING – YOUR DAILY OPPORTUNITY BRIEFING ({report.briefingDate})
                      </div>
                      <h2>Daily 08:00 AM IST Briefing</h2>
                    </div>
                    <div className="briefing-tabs">
                      {(
                        [
                          ['action', "Action Plan"],
                          ['new', `New (${report.newOpportunities.count})`],
                          ['deadlines', 'Deadlines & Exams'],
                          ['profile', 'ECE 2027 Fit'],
                          ['health', 'Scan & Date Changes'],
                        ] as Array<[BriefingTab, string]>
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          className={`briefing-pill ${briefingTab === k ? 'active' : ''}`}
                          onClick={() => setBriefingTab(k)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>

                  {briefingTab === 'action' && (
                    <div className="briefing-grid">
                      <div className="briefing-subcard">
                        <h4>
                          <span>Today&apos;s Action Plan</span>
                          <span className="verified-tag">{report.todaysActionPlan.length} ranked</span>
                        </h4>
                        <ul className="briefing-list">
                          {report.todaysActionPlan.slice(0, 4).map((step) => (
                            <li key={`${step.rank}-${step.action}`}>
                              {step.opportunityId ? (
                                <Link href={`/opportunities/${step.opportunityId}`}>
                                  <b>
                                    {step.rank}. {step.action}
                                  </b>
                                </Link>
                              ) : (
                                <b>
                                  {step.rank}. {step.action}
                                </b>
                              )}
                              <small>{step.detail}</small>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="briefing-subcard">
                        <h4>
                          <span>Last 24h Discovery &amp; Alerts</span>
                          <span className="pending-tag">{report.newOpportunities.count} new</span>
                        </h4>
                        {report.newOpportunities.count === 0 ? (
                          <p className="panel-description" style={{ marginBottom: 10 }}>
                            {report.newOpportunities.emptyMessage ||
                              'No new eligible opportunities discovered in the last 24 hours. Your existing deadlines and upcoming examinations are still being monitored.'}
                          </p>
                        ) : (
                          <ul className="briefing-list" style={{ marginBottom: 10 }}>
                            {report.newOpportunities.items.slice(0, 3).map((item) => (
                              <li key={item.id}>
                                <Link href={`/opportunities/${item.id}`}>
                                  <b>{item.title}</b>
                                </Link>
                                <small>
                                  {item.organization} · {item.application_deadline || 'Rolling'}
                                </small>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="micro-note" style={{ marginTop: 8 }}>
                          Closing today: <b>{report.deadlineAlerts.closingToday.length}</b> · ≤3d:{' '}
                          <b>{report.deadlineAlerts.closingIn3Days.length}</b> · ≤7d exams:{' '}
                          <b>{report.upcomingExams.in7Days.length}</b>
                        </div>
                      </div>
                    </div>
                  )}

                  {briefingTab === 'new' && (
                    <div className="briefing-subcard">
                      <h4>A. Newly Discovered Opportunities</h4>
                      {report.newOpportunities.count === 0 ? (
                        <p className="panel-description" style={{ marginBottom: 0 }}>
                          {report.newOpportunities.emptyMessage}
                        </p>
                      ) : (
                        <ul className="briefing-list">
                          {report.newOpportunities.items.map((item) => (
                            <li key={item.id}>
                              <Link href={`/opportunities/${item.id}`}>
                                <b>{item.title}</b>
                              </Link>
                              <small>
                                {item.organization} · Opens {item.application_open_date || 'Not released yet'} · Closes{' '}
                                {item.application_deadline || 'Not released yet'} · {item.branch_eligibility}
                              </small>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  {briefingTab === 'deadlines' && (
                    <div className="briefing-grid">
                      <div className="briefing-subcard">
                        <h4>B. Deadline Alerts (0–15 Days)</h4>
                        <ul className="briefing-list">
                          {[
                            ...report.deadlineAlerts.closingToday,
                            ...report.deadlineAlerts.closingIn3Days,
                            ...report.deadlineAlerts.closingIn7Days,
                            ...report.deadlineAlerts.closingIn15Days,
                          ]
                            .slice(0, 6)
                            .map((item) => (
                              <li key={item.id}>
                                <Link href={`/opportunities/${item.id}`}>
                                  <b>{item.title}</b>
                                </Link>
                                <small>
                                  Deadline: {item.application_deadline} ({item.days_left === 0 ? 'Today' : `${item.days_left}d left`})
                                </small>
                              </li>
                            ))}
                        </ul>
                      </div>
                      <div className="briefing-subcard">
                        <h4>C. Upcoming Exams (Next 30 Days)</h4>
                        <ul className="briefing-list">
                          {[
                            ...report.upcomingExams.in7Days,
                            ...report.upcomingExams.in15Days,
                            ...report.upcomingExams.in30Days,
                          ]
                            .slice(0, 6)
                            .map((item) => (
                              <li key={item.id}>
                                <Link href={`/opportunities/${item.id}`}>
                                  <b>{item.title}</b>
                                </Link>
                                <small>
                                  Exam: {item.exam_date} ({item.days_left}d away) · {item.verification_status}
                                </small>
                              </li>
                            ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  {briefingTab === 'profile' && (
                    <div className="briefing-grid">
                      <div className="briefing-subcard">
                        <h4>E. Top B.Tech ECE 2027 Matches</h4>
                        <ul className="briefing-list">
                          {report.personalizedOpportunities.eceMatches.slice(0, 4).map((item) => (
                            <li key={item.id}>
                              <Link href={`/opportunities/${item.id}`}>
                                <b>{item.title}</b>
                              </Link>
                              <small>
                                {item.organization} · {item.compensation || item.branch_eligibility}
                              </small>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div className="briefing-subcard">
                        <h4>Remote, Open Source &amp; Research Picks</h4>
                        <ul className="briefing-list">
                          {[
                            ...report.personalizedOpportunities.remoteMatches.slice(0, 2),
                            ...report.personalizedOpportunities.researchMatches.slice(0, 2),
                          ].map((item) => (
                            <li key={item.id}>
                              <Link href={`/opportunities/${item.id}`}>
                                <b>{item.title}</b>
                              </Link>
                              <small>
                                {item.location_mode} · {item.application_deadline || item.exam_date || 'Dates not released yet'}
                              </small>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  {briefingTab === 'health' && (
                    <div className="briefing-grid">
                      <div className="briefing-subcard">
                        <h4>D. Detected Date Changes ({report.dateChanges.length})</h4>
                        {report.dateChanges.length === 0 ? (
                          <p className="panel-description" style={{ marginBottom: 0 }}>
                            No date revisions detected in the last 14 days.
                          </p>
                        ) : (
                          <ul className="briefing-list">
                            {report.dateChanges.slice(0, 4).map((dc) => (
                              <li key={dc.id}>
                                <b>{dc.opportunity_title || 'Notification Update'}</b>
                                <small>
                                  {displayDateTime(dc.changed_at)} · Old {JSON.stringify(dc.old_dates)} → New{' '}
                                  {JSON.stringify(dc.new_dates)}
                                </small>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div className="briefing-subcard">
                        <h4>F. Autonomous Scan Health</h4>
                        <ul className="briefing-list">
                          <li>
                            <b>Last scan: {displayDateTime(report.scanHealth.lastSuccessfulScanAt)}</b>
                            <small>
                              Checked {report.scanHealth.totalSourcesChecked} sources · +{report.scanHealth.newlyDiscovered}{' '}
                              added · {report.scanHealth.recordsUpdated} updated · {report.scanHealth.awaitingVerificationCount}{' '}
                              awaiting official notification
                            </small>
                          </li>
                          <li>
                            <b>Next Automated Schedule (Asia/Kolkata)</b>
                            <small>
                              Discovery: {displayDateTime(briefingData?.schedule.nextDiscoveryRunAt)} · Briefing:{' '}
                              {displayDateTime(briefingData?.schedule.nextBriefingRunAt)}
                            </small>
                          </li>
                        </ul>
                      </div>
                    </div>
                  )}
                </section>
              )}

              <section className="main-grid">
                <div className="panel opportunities-panel">
                  <div className="panel-head">
                    <div>
                      <div className="eyebrow">YOUR WATCHLIST</div>
                      <h2>Coming up next</h2>
                    </div>
                    <button className="text-button" onClick={() => setNav('opportunities')}>
                      View all <ChevronRight size={15} />
                    </button>
                  </div>
                  {loading ? (
                    <Loading />
                  ) : upcoming.length ? (
                    <div className="opportunity-list">
                      {upcoming.slice(0, 6).map(({ o, m }) => (
                        <OpportunityRow
                          key={o.id}
                          item={o}
                          milestone={m!}
                          onArchive={(id) => updateUserStatus(id, { archived: true })}
                        />
                      ))}
                    </div>
                  ) : (
                    <Empty
                      icon={<CalendarDays />}
                      title="Your timeline is clear"
                      text="Verified opportunities will appear here after the daily scan finds them."
                    />
                  )}
                </div>

                <div className="right-stack">
                  <div className="panel radar-panel">
                    <div className="panel-head">
                      <div>
                        <div className="eyebrow">AUTOMATION</div>
                        <h2>Daily radar</h2>
                      </div>
                      <div className="radar-icon">
                        <Radar size={19} />
                      </div>
                    </div>
                    <div className="radar-time">
                      08:00 <span>AM</span>
                    </div>
                    <p>07:00 AM scan · 08:00 AM briefing · Asia/Kolkata</p>
                    <div className="radar-divider" />
                    <div className="checkline">
                      <CheckCircle2 size={16} /> Official govt, PSU, PG &amp; tech career portals
                    </div>
                    <div className="checkline">
                      <CheckCircle2 size={16} /> Date change detection &amp; verification
                    </div>
                    <div className="checkline">
                      <CheckCircle2 size={16} /> Independent deadline &amp; exam reminders
                    </div>
                    <div className="radar-foot">
                      <span className="green-dot" /> {activeChannelCount} notification channels configured
                    </div>
                  </div>

                  <div className="panel push-panel">
                    <div className="push-icon">
                      <BellRing size={19} />
                    </div>
                    <div className="push-copy">
                      <h3>
                        {pushEnabled && (settings?.channels.web_push_subscriptions ?? 0) > 0
                          ? `Phone alerts on (${settings?.channels.web_push_subscriptions} device)`
                          : 'Get alerts on your phone'}
                      </h3>
                      <p>
                        {pushEnabled && (settings?.channels.web_push_subscriptions ?? 0) > 0
                          ? 'Subscribed for 08:00 AM IST Daily Briefing & deadline reminders.'
                          : '0 devices registered yet — tap below on your phone browser/app to enable daily alerts.'}
                      </p>
                    </div>
                    <button
                      className="outline-btn full"
                      onClick={
                        pushEnabled && (settings?.channels.web_push_subscriptions ?? 0) > 0
                          ? () => testNotifications('general')
                          : enablePush
                      }
                    >
                      {pushEnabled && (settings?.channels.web_push_subscriptions ?? 0) > 0
                        ? 'Send test alert to phone'
                        : 'Enable phone notifications'}{' '}
                      <ChevronRight size={15} />
                    </button>
                  </div>
                </div>
              </section>

              <section className="bottom-grid">
                <div className="panel category-panel">
                  <div className="panel-head">
                    <div>
                      <div className="eyebrow">TRACKING SCOPE</div>
                      <h2>All categories</h2>
                    </div>
                    <Globe2 size={18} className="subtle-icon" />
                  </div>
                  <div className="category-grid">
                    {overviewScopeCategories.map((key) => {
                      const val = categoryMeta[key];
                      return (
                        <button
                          key={key}
                          className="category-chip"
                          onClick={() => {
                            setCategory(key);
                            setNav('opportunities');
                          }}
                        >
                          <span>{val.icon}</span>
                          <b>{val.label}</b>
                          <ChevronRight size={14} />
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="panel reminder-panel">
                  <div className="panel-head">
                    <div>
                      <div className="eyebrow">SMART REMINDERS</div>
                      <h2>Your reminder rhythm</h2>
                    </div>
                    <Bell size={18} className="subtle-icon" />
                  </div>
                  <div className="reminder-rules">
                    <Rule color="mint" time="30+ days" cadence="Every 3 days" />
                    <Rule color="blue" time="8–30 days" cadence="Every 2 days" />
                    <Rule color="amber" time="2–7 days · 1d/0d" cadence="Daily · Urgent / Morning" />
                  </div>
                  <p className="micro-note">
                    Application deadlines and exam dates are tracked independently; paused on Closed / Completed.
                  </p>
                </div>
              </section>
            </>
          )}

          {nav === 'opportunities' && (
            <>
              <section className="page-heading">
                <div>
                  <div className="eyebrow">YOUR TRACKED DATABASE</div>
                  <h1>
                    Opportunities<span className="heading-dot">.</span>
                  </h1>
                  <p>Sorted by nearest actionable date. Every record links back to verified official portals.</p>
                </div>
                <button className="primary-btn compact" disabled={scanning} onClick={runScan}>
                  <RefreshCw size={16} className={scanning ? 'spin' : ''} />
                  {scanning ? 'Scanning…' : 'Scan now'}
                </button>
              </section>

              <div className="filter-bar">
                <div className="search-field">
                  <Search size={17} />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search roles, exams, GATE, BARC, ECE, organisations…"
                  />
                </div>
                <div className="select-field">
                  <Filter size={16} />
                  <select value={category} onChange={(e) => setCategory(e.target.value as 'all' | Category)}>
                    <option value="all">All categories</option>
                    {CATEGORIES.map((k) => (
                      <option value={k} key={k}>
                        {categoryMeta[k].label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="select-field">
                  <select
                    aria-label="Verification status filter"
                    value={verStatusFilter}
                    onChange={(e) => setVerStatusFilter(e.target.value as 'all' | VerificationStatus)}
                  >
                    <option value="all">All statuses</option>
                    {VERIFICATION_STATUSES.map((v) => (
                      <option key={v} value={v}>
                        {v.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="select-field">
                  <select
                    aria-label="User tracking filter"
                    value={userStatusFilter}
                    onChange={(e) => setUserStatusFilter(e.target.value as 'all' | UserStatus)}
                  >
                    <option value="all">All my statuses</option>
                    {USER_STATUSES.map((u) => (
                      <option key={u} value={u}>
                        {userStatusLabels[u]}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  className={`briefing-pill ${fitOnly ? 'active' : ''}`}
                  onClick={() => setFitOnly((p) => !p)}
                >
                  2027 ECE Fit
                </button>
              </div>

              {loading ? (
                <Loading />
              ) : filtered.length ? (
                <div className="all-opportunities">
                  {filtered.map((o) => (
                    <OpportunityCard key={o.id} item={o} onUpdate={updateUserStatus} />
                  ))}
                </div>
              ) : (
                <Empty
                  icon={<Search />}
                  title="No matching opportunities"
                  text="Try resetting filters or running a fresh official-source scan."
                />
              )}
            </>
          )}

          {nav === 'calendar' && (
            <>
              <section className="page-heading">
                <div>
                  <div className="eyebrow">DEADLINES &amp; EXAM DATES</div>
                  <h1>
                    Timeline<span className="heading-dot">.</span>
                  </h1>
                  <p>Upcoming milestones extracted from official notifications.</p>
                </div>
              </section>
              {loading ? (
                <Loading />
              ) : upcoming.length ? (
                <div className="timeline">
                  {upcoming.map(({ o, m }) => (
                    <div className="timeline-item" key={`${o.id}-${m!.label}`}>
                      <div className="timeline-date">
                        <b>{new Date(`${m!.date}T00:00:00`).getDate()}</b>
                        <span>{new Date(`${m!.date}T00:00:00`).toLocaleDateString('en-IN', { month: 'short' })}</span>
                      </div>
                      <div className="timeline-line" />
                      <div className="timeline-body">
                        <div className="timeline-top">
                          <Link href={`/opportunities/${o.id}`}>{o.title}</Link>
                          <span>{countdown(m!.date!)}</span>
                        </div>
                        <p>
                          {m!.label} · {displayDate(m!.date)}
                        </p>
                        <small>
                          {o.organization || categoryMeta[o.category].label} ·{' '}
                          {o.verification_status.replace(/_/g, ' ')}
                        </small>
                      </div>
                      <a href={o.official_application_url || o.source_url} target="_blank" rel="noreferrer" className="icon-btn">
                        <ExternalLink size={16} />
                      </a>
                    </div>
                  ))}
                </div>
              ) : (
                <Empty
                  icon={<CalendarDays />}
                  title="No upcoming dates yet"
                  text="The timeline fills as the scanner verifies dates from official notices."
                />
              )}
            </>
          )}

          {nav === 'settings' && (
            <>
              <section className="page-heading">
                <div>
                  <div className="eyebrow">PERSONAL PREFERENCES</div>
                  <h1>
                    Settings<span className="heading-dot">.</span>
                  </h1>
                  <p>Notification channels, autonomous schedule, PWA installation, and delivery logs.</p>
                </div>
              </section>

              <div className="settings-grid">
                <div className="panel settings-panel">
                  <h2>Notification channels</h2>
                  <p className="panel-description">
                    Connect alerts across phone Web Push, Email, and Telegram. Credentials stay strictly server-side.
                  </p>
                  <Channel
                    icon={<Smartphone />}
                    name="Web push"
                    description={`Registered devices: ${settings?.channels.web_push_subscriptions ?? 0}`}
                    ready={!!settings?.channels.web_push}
                    active={pushEnabled && (settings?.channels.web_push_subscriptions ?? 0) > 0}
                    action={enablePush}
                    actionLabel={
                      pushEnabled && (settings?.channels.web_push_subscriptions ?? 0) > 0
                        ? 'Enabled'
                        : 'Enable on this device'
                    }
                  />
                  <Channel
                    icon={<Activity />}
                    name="Email"
                    description="Daily 08:00 AM IST briefing, date changes & reminders via Resend"
                    ready={!!settings?.channels.email}
                  />
                  <Channel
                    icon={<Bell />}
                    name="Telegram"
                    description="Instant messages to your private Telegram chat"
                    ready={!!settings?.channels.telegram}
                  />
                  <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                    <button
                      className="outline-btn full"
                      onClick={() => testNotifications('general')}
                      disabled={testing}
                    >
                      {testing ? 'Sending test…' : 'Send test alert'} <ChevronRight size={15} />
                    </button>
                    <button
                      className="outline-btn full"
                      onClick={() => testNotifications('briefing')}
                      disabled={testing}
                    >
                      Test morning briefing <ChevronRight size={15} />
                    </button>
                  </div>
                </div>

                <div className="panel settings-panel">
                  <h2>Daily automation</h2>
                  <div className="setting-large">
                    <span className="setting-time">07:00 / 08:00</span>
                    <span>IST · Asia/Kolkata</span>
                  </div>
                  <p className="panel-description">
                    07:00 AM IST scans official recruitment portals &amp; live career boards, verifies dates, and triggers
                    reminders; 08:00 AM IST generates and sends your Daily Briefing.
                  </p>
                  <div className="setting-row">
                    <span>Next discovery run</span>
                    <b>{displayDateTime(briefingData?.schedule.nextDiscoveryRunAt)}</b>
                  </div>
                  <div className="setting-row">
                    <span>Next morning briefing</span>
                    <b>{displayDateTime(briefingData?.schedule.nextBriefingRunAt)}</b>
                  </div>
                  <div className="setting-row">
                    <span>Keyless official feeds + ATS</span>
                    <b>Always active</b>
                  </div>
                  <div className="setting-row">
                    <span>Optional AI &amp; Serper search</span>
                    <b>
                      {settings?.integrations.serper && settings?.integrations.openai
                        ? 'Active'
                        : 'Optional bonus'}
                    </b>
                  </div>
                  <button className="outline-btn full" onClick={reimportResearch} disabled={importing} style={{ marginTop: 10 }}>
                    <RefreshCw size={13} className={importing ? 'spin' : ''} />
                    {importing ? 'Syncing research catalog…' : 'Sync verified research catalog (138 records)'}
                  </button>
                </div>

                <div className="panel settings-panel">
                  <h2>Verification policy</h2>
                  <div className="policy-row">
                    <ShieldCheck />
                    <div>
                      <b>Official domains only</b>
                      <p>Every record must map to an approved government, PSU, university, open-source, or company ATS domain.</p>
                    </div>
                  </div>
                  <div className="policy-row">
                    <FileCheck2 />
                    <div>
                      <b>Strict profile &amp; evidence guard</b>
                      <p>B.Tech ECE 2027 eligibility checked individually; roles with 2+ yr experience or physical running tests excluded.</p>
                    </div>
                  </div>
                  <div className="policy-row">
                    <Archive />
                    <div>
                      <b>Transparent date status</b>
                      <p>Tentative schedules never masquerade as confirmed dates; revisions log automatically in Date Changes.</p>
                    </div>
                  </div>
                </div>

                <div className="panel settings-panel install-panel">
                  <h2>Install OpportunityOS App</h2>
                  <p className="panel-description">
                    Add OpportunityOS to your home screen as an installable Progressive Web App (PWA) for standalone mode
                    and offline fallback (this is a Web App, not a separate Android APK build).
                  </p>
                  <button className="outline-btn full" onClick={install}>
                    <Download size={14} />{' '}
                    {isStandalone ? 'Installed (Standalone App Mode)' : 'Install OpportunityOS App'}{' '}
                    <ChevronRight size={15} />
                  </button>
                  {(showInstallHelp || !deferredPrompt) && (
                    <div className="install-instructions">
                      <b>Android (Chrome)</b>
                      <p>Open in Chrome → ⋮ Menu → Install app / Add to Home screen → Confirm installation.</p>
                      <b>iPhone / iPad (Safari, iOS 16.4+)</b>
                      <p>Open in Safari → Share → Add to Home Screen. Launch the icon, then tap Enable on this device.</p>
                    </div>
                  )}
                </div>

                <div className="panel settings-panel">
                  <h2>
                    <History size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                    Scan history ({settings?.scanHistory.length || 0})
                  </h2>
                  <ul className="briefing-list" style={{ marginTop: 12 }}>
                    {(settings?.scanHistory || []).slice(0, 6).map((run) => (
                      <li key={run.id}>
                        <b>
                          [{run.trigger_type.toUpperCase()}] {run.status} · {run.sources_scanned} sources
                        </b>
                        <small>
                          +{run.records_added} added · {run.records_updated} updated · {run.duplicates_skipped} skipped ·{' '}
                          {displayDateTime(run.completed_at || run.started_at)}
                        </small>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="panel settings-panel">
                  <h2>
                    <Bell size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                    Notification history ({settings?.notificationHistory.length || 0})
                  </h2>
                  {(settings?.notificationHistory || []).length === 0 ? (
                    <p className="panel-description" style={{ marginTop: 10 }}>
                      No notifications sent yet. Enable Web Push or configure Email/Telegram and test above.
                    </p>
                  ) : (
                    <ul className="briefing-list" style={{ marginTop: 12 }}>
                      {(settings?.notificationHistory || []).slice(0, 6).map((log) => (
                        <li key={log.id}>
                          <b>
                            [{log.channel}] {log.title}
                          </b>
                          <small>
                            {log.status} · {displayDateTime(log.sent_at)} {log.detail ? `· ${log.detail}` : ''}
                          </small>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </main>

      <nav className="mobile-tabs">
        {navItems.map((n) => (
          <button key={n.id} onClick={() => setNav(n.id)} className={nav === n.id ? 'selected' : ''}>
            <n.icon size={19} />
            <span>{n.label}</span>
          </button>
        ))}
      </nav>

      {toast && (
        <div className="toast">
          <Check size={16} />
          {toast}
          <button onClick={() => setToast('')} aria-label="Dismiss notice">
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  foot,
  tone,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  foot: string;
  tone: string;
}) {
  return (
    <div className={`stat-card ${tone}`}>
      <div className="stat-top">
        <span>{label}</span>
        <div className="stat-icon">{icon}</div>
      </div>
      <div className="stat-number">{value.toString().padStart(2, '0')}</div>
      <div className="stat-foot">
        <span className="mini-dot" />
        {foot}
      </div>
    </div>
  );
}

function OpportunityRow({
  item,
  milestone,
  onArchive,
}: {
  item: Opportunity;
  milestone: { date: string | null; label: string };
  onArchive: (id: string) => void;
}) {
  const statusTag =
    item.verification_status === 'verified' ? (
      <span className="verified-tag">
        <CheckCircle2 size={12} /> Verified
      </span>
    ) : item.verification_status === 'closed' ? (
      <span className="closed-tag">Closed</span>
    ) : (
      <span className="pending-tag">
        <Clock3 size={12} /> {item.verification_status.replace(/_/g, ' ')}
      </span>
    );

  return (
    <div className="op-row">
      <div className="op-symbol">{categoryMeta[item.category]?.icon || '📌'}</div>
      <div className="op-main">
        <div className="op-title-line">
          <Link href={`/opportunities/${item.id}`}>{item.title}</Link>
          {statusTag}
        </div>
        <p>
          {item.organization || categoryMeta[item.category]?.label} <span>·</span> {milestone.label}{' '}
          {displayDate(milestone.date)}
          {item.date_status === 'tentative' ? ' (Tentative — not officially released)' : ''}
        </p>
      </div>
      <div className="op-deadline">
        <b>{countdown(milestone.date!)}</b>
        <small>{milestone.date}</small>
      </div>
      <a className="row-link" href={item.official_application_url || item.source_url} target="_blank" rel="noreferrer">
        <ExternalLink size={15} />
      </a>
      <button className="row-archive" onClick={() => onArchive(item.id)} title="Archive">
        <Archive size={15} />
      </button>
    </div>
  );
}

function OpportunityCard({
  item,
  onUpdate,
}: {
  item: Opportunity;
  onUpdate: (id: string, patch: { user_status?: UserStatus; archived?: boolean }) => void;
}) {
  const tagClass =
    item.verification_status === 'verified'
      ? 'verified-tag'
      : item.verification_status === 'closed'
        ? 'closed-tag'
        : 'pending-tag';

  return (
    <article className="op-card">
      <div className="op-card-top">
        <span className="category-badge">
          {categoryMeta[item.category]?.icon || '📌'} {categoryMeta[item.category]?.label || item.category}
        </span>
        <span className={tagClass}>
          {item.verification_status === 'verified' ? <CheckCircle2 size={12} /> : <Clock3 size={12} />}
          {item.verification_status.replace(/_/g, ' ')}
        </span>
      </div>
      <h3>
        <Link href={`/opportunities/${item.id}`}>{item.title}</Link>
      </h3>
      <p>{item.summary || item.organization || 'Official opportunity notice'}</p>
      {item.eligibility_summary && (
        <div className="eligibility">
          <b>Eligibility</b>
          <span>{item.eligibility_summary}</span>
        </div>
      )}
      <div className="date-chips">
        {item.application_deadline ? (
          <span>
            <Clock3 size={13} />
            {item.date_status === 'tentative' || item.verification_status === 'tentative'
              ? `Expected close ${displayDate(item.application_deadline)} (Tentative)`
              : `Apply by ${displayDate(item.application_deadline)}`}
          </span>
        ) : (
          <span>
            <Clock3 size={13} />
            Deadline: Not released yet
          </span>
        )}
        {item.exam_date && (
          <span>
            <GraduationCap size={13} />
            {item.date_status === 'tentative' || item.verification_status === 'tentative'
              ? `Expected Exam ${displayDate(item.exam_date)} (Tentative)`
              : `Exam ${displayDate(item.exam_date)}`}
          </span>
        )}
        {item.application_open_date && (
          <span>
            <ArrowUpRight size={13} />
            {item.date_status === 'tentative' || item.verification_status === 'tentative'
              ? `Expected open ${displayDate(item.application_open_date)}`
              : `Opens ${displayDate(item.application_open_date)}`}
          </span>
        )}
        {item.compensation && <span>{item.compensation}</span>}
      </div>

      <div className="status-pill-row">
        {(['interested', 'applied', 'not_interested', 'completed'] as UserStatus[]).map((st) => (
          <button
            key={st}
            type="button"
            className={`mini-status-btn ${item.user_status === st ? 'active' : ''}`}
            onClick={() => onUpdate(item.id, { user_status: st })}
          >
            {userStatusLabels[st]}
          </button>
        ))}
      </div>

      <div className="op-card-foot">
        <span>
          <ShieldCheck size={13} /> {item.source_domain}
        </span>
        <div>
          <Link href={`/opportunities/${item.id}`}>Details</Link>
          <a href={item.official_application_url || item.source_url} target="_blank" rel="noreferrer">
            Official notice <ExternalLink size={13} />
          </a>
          <button onClick={() => onUpdate(item.id, { archived: true })} title="Archive">
            <Archive size={14} />
          </button>
        </div>
      </div>
    </article>
  );
}

function Rule({ color, time, cadence }: { color: string; time: string; cadence: string }) {
  return (
    <div className="rule-row">
      <span className={`rule-dot ${color}`} />
      <b>{time}</b>
      <span>{cadence}</span>
    </div>
  );
}

function Channel({
  icon,
  name,
  description,
  ready,
  active,
  action,
  actionLabel,
}: {
  icon: ReactNode;
  name: string;
  description: string;
  ready: boolean;
  active?: boolean;
  action?: () => void;
  actionLabel?: string;
}) {
  return (
    <div className="channel-row">
      <div className="channel-icon">{icon}</div>
      <div className="channel-copy">
        <b>{name}</b>
        <p>{description}</p>
      </div>
      <div className="channel-state">
        <span className={ready ? 'state-ready' : 'state-missing'}>
          {active ? 'Active' : ready ? 'Configured' : 'Setup needed'}
        </span>
        {action && <button onClick={action}>{actionLabel}</button>}
      </div>
    </div>
  );
}

function Empty({ icon, title, text }: { icon: ReactNode; title: string; text: string }) {
  return (
    <div className="empty-state">
      <div>{icon}</div>
      <b>{title}</b>
      <p>{text}</p>
    </div>
  );
}

function Loading() {
  return (
    <div className="loading-state">
      <span className="loader" />
      Loading your tracker…
    </div>
  );
}

function ScanStatusPanel({
  report,
  lastSuccessfulScanAt,
  onDismiss,
}: {
  report: ScanReport | null;
  lastSuccessfulScanAt: string | null;
  onDismiss: () => void;
}) {
  if (!report) {
    return (
      <div className="scan-strip">
        <span>
          <Clock3 size={14} /> Last successful scan: <b>{displayDateTime(lastSuccessfulScanAt)}</b>
        </span>
        <span>07:00 AM IST discovery · 08:00 AM IST briefing</span>
      </div>
    );
  }
  const badgeLabel =
    report.status === 'running'
      ? 'Scanning…'
      : report.status === 'success'
        ? 'Completed'
        : report.status === 'partial'
          ? 'Completed with notes'
          : 'Failed';
  return (
    <section className={`panel scan-panel scan-${report.status}`} aria-live="polite">
      <div className="scan-head">
        <div className="scan-title">
          {report.status === 'running' ? (
            <RefreshCw size={17} className="spin" />
          ) : report.status === 'success' ? (
            <CheckCircle2 size={17} />
          ) : (
            <AlertTriangle size={17} />
          )}
          <div>
            <b>{report.message || 'Official source scan'}</b>
            <small>
              Last successful scan: {displayDateTime(lastSuccessfulScanAt)}
              {report.completedAt ? ` · This run: ${displayDateTime(report.completedAt)}` : ''}
            </small>
          </div>
        </div>
        <div className="scan-head-right">
          <span className={`scan-badge ${report.status}`}>{badgeLabel}</span>
          {report.status !== 'running' && (
            <button className="icon-btn" onClick={onDismiss} aria-label="Dismiss scan report">
              <X size={15} />
            </button>
          )}
        </div>
      </div>
      {report.status !== 'running' && (
        <div className="scan-metrics">
          <div>
            <span>Sources scanned</span>
            <b>{report.scanned}</b>
          </div>
          <div>
            <span>New discovered</span>
            <b>{report.added}</b>
          </div>
          <div>
            <span>Date updates</span>
            <b>{report.updated}</b>
          </div>
          <div>
            <span>Skipped</span>
            <b>{report.skipped}</b>
          </div>
          <div>
            <span>Errors</span>
            <b>{report.errors.length}</b>
          </div>
        </div>
      )}
      {report.errors.length > 0 && (
        <div className="scan-errors">
          <b>Error details</b>
          <ul>
            {report.errors.map((err, idx) => (
              <li key={`${idx}-${err.slice(0, 24)}`}>{err}</li>
            ))}
          </ul>
        </div>
      )}
      {report.failedSources && report.failedSources.length > 0 && (
        <div className="scan-errors">
          <b>External portal notices ({report.failedSources.length} temporary timeout/unreachable)</b>
          <ul>
            {report.failedSources.slice(0, 4).map((src, idx) => (
              <li key={`${idx}-${src.slice(0, 24)}`}>{src}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
