import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  History,
  Home,
  Lock,
  Menu,
  Palette,
  Pause,
  Play,
  Search,
  Settings2,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { useConsoleStore } from './hooks/useConsoleStore.ts';
import { useMotionPreference } from './hooks/useMotionPreference.ts';
import { useTheme } from './hooks/useTheme.ts';
import { HomeView } from './components/HomeView.tsx';
import { QueueMonitorView } from './components/QueueMonitorView.tsx';
import { JobHistoryView } from './components/JobHistoryView.tsx';
import { SubtitleStyleStudioView } from './components/SubtitleStyleStudioView.tsx';
import { BotSetupView } from './components/BotSetupView.tsx';
import { ActivityLogView } from './components/ActivityLogView.tsx';
import { UploadMediaDrawer } from './components/UploadMediaDrawer.tsx';
import { SubtitleInspectorDrawer } from './components/SubtitleInspectorDrawer.tsx';
import { PasscodeGate } from './components/PasscodeGate.tsx';
import { AppFooter } from './components/AppFooter.tsx';
import { ThemeToggle } from './components/ThemeToggle.tsx';
import { PipCompanion } from './components/PipCompanion.tsx';
import { PipMascot } from './components/PipMascot.tsx';
import { CommandPalette } from './components/CommandPalette.tsx';
import { ConfettiBurst } from './components/ConfettiBurst.tsx';
import { api } from './lib/api.ts';
import { LOAD_WARNING_THRESHOLD_PCT } from './lib/etrEstimator.ts';
import { isActiveJobStatus } from './lib/formatters.ts';

type NavTab = 'home' | 'queue' | 'history' | 'style' | 'setup' | 'logs';

const NAV_ITEMS: ReadonlyArray<{
  id: NavTab;
  label: string;
  breadcrumb: string;
  icon: typeof Activity;
}> = [
  { id: 'home', label: 'Home', breadcrumb: 'Home', icon: Home },
  { id: 'queue', label: 'Queue & Monitor', breadcrumb: 'Queue & Monitor', icon: Activity },
  { id: 'history', label: 'Job History', breadcrumb: 'Job History', icon: History },
  { id: 'style', label: 'Subtitle Style', breadcrumb: 'Subtitle Style & Engine Studio', icon: Palette },
  { id: 'setup', label: 'Bot Setup', breadcrumb: 'Bot Setup & Whisper Engine', icon: Settings2 },
  { id: 'logs', label: 'Activity Log', breadcrumb: 'Activity Log', icon: Terminal },
];

export default function App() {
  const store = useConsoleStore();
  const { theme, toggleTheme } = useTheme();
  const { reducedMotion, toggleMotion } = useMotionPreference();
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [inspectJobId, setInspectJobId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [warningDismissed, setWarningDismissed] = useState(false);
  const [bannerQueueBusy, setBannerQueueBusy] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [confettiKey, setConfettiKey] = useState(0);
  const [notificationsEnabled, setNotificationsEnabled] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('subnest_desktop_notify') === '1';
    } catch {
      return false;
    }
  });
  const prevJobCountsRef = useRef<{ completed: number; failed: number } | null>(null);

  const cpuPct = store.diagnostics?.cpuUsagePct ?? 0;
  const memPct = store.diagnostics?.hostMemoryUsedPct ?? 0;
  const cpuOverload = cpuPct > LOAD_WARNING_THRESHOLD_PCT;
  const memOverload = memPct > LOAD_WARNING_THRESHOLD_PCT;
  const highLoadActive = cpuOverload || memOverload;

  // Automatically re-arm the header warning banner once load drops back to nominal (<= 85%)
  useEffect(() => {
    if (!highLoadActive && warningDismissed) {
      setWarningDismissed(false);
    }
  }, [highLoadActive, warningDismissed]);

  // Close mobile drawer on Escape key and lock background scrolling while open
  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [mobileNavOpen]);

  // Global Cmd/Ctrl+K shortcut for quick command palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Desktop browser notifications on background job completion/failure
  useEffect(() => {
    const completed = store.jobs.filter((j) => j.status === 'completed').length;
    const failed = store.jobs.filter((j) => j.status === 'failed').length;
    const prev = prevJobCountsRef.current;
    prevJobCountsRef.current = { completed, failed };
    if (!prev || !notificationsEnabled) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    if (!document.hidden) return;

    if (failed > prev.failed) {
      new Notification('SubNest — Job failed', {
        body: 'One of your Whisper jobs encountered an error. Open SubNest to inspect.',
      });
    } else if (completed > prev.completed) {
      new Notification('SubNest — Subtitles ready', {
        body: 'A Whisper transcription finished and is ready to review or download.',
      });
    }
  }, [store.jobs, notificationsEnabled]);

  const handleToggleNotifications = async () => {
    if (typeof Notification === 'undefined') {
      store.pushToast('info', 'Desktop notifications are not supported in this browser.');
      return;
    }
    if (notificationsEnabled) {
      setNotificationsEnabled(false);
      try {
        window.localStorage.setItem('subnest_desktop_notify', '0');
      } catch {
        // Ignore storage errors
      }
      store.pushToast('info', 'Desktop notifications turned off.');
      return;
    }
    try {
      const permission =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      if (permission === 'granted') {
        setNotificationsEnabled(true);
        try {
          window.localStorage.setItem('subnest_desktop_notify', '1');
        } catch {
          // Ignore storage errors
        }
        store.pushToast('success', 'Desktop notifications enabled for background jobs.');
      } else {
        store.pushToast('info', 'Notification permission was denied by the browser.');
      }
    } catch {
      store.pushToast('error', 'Could not enable desktop notifications.');
    }
  };

  const handleBannerToggleQueue = async () => {
    if (!store.settings || bannerQueueBusy) return;
    setBannerQueueBusy(true);
    try {
      if (store.settings.queuePaused) {
        await api.resumeQueue(store.authToken);
        store.pushToast('success', 'Worker queue resumed.');
      } else {
        await api.pauseQueue(store.authToken);
        store.pushToast('info', 'Worker queue paused to relieve system load.');
      }
    } catch (err) {
      store.pushToast('error', err instanceof Error ? err.message : 'Failed to update queue state');
    } finally {
      setBannerQueueBusy(false);
    }
  };

  if (store.authStatus && store.authStatus.passcodeRequired && !store.authStatus.authenticated) {
    return (
      <PasscodeGate
        onUnlock={store.unlockConsole}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab) ?? NAV_ITEMS[0];
  const queuedOrActiveCount = store.jobs.filter(
    (j) => j.status === 'queued' || isActiveJobStatus(j.status),
  ).length;
  const historyCount = store.jobs.filter(
    (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'canceled',
  ).length;

  const getItemCount = (id: NavTab): number | null =>
    id === 'queue' ? queuedOrActiveCount : id === 'history' ? historyCount : null;

  const activeJobCount = store.jobs.filter((j) => isActiveJobStatus(j.status)).length;
  const logoMood = activeJobCount > 0 ? 'working' : 'idle';

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between border-b border-[#E2E8F0] px-4 dark:border-[#1E293B]">
        <button
          type="button"
          onClick={() => {
            setActiveTab('home');
            setMobileNavOpen(false);
          }}
          className="inline-flex items-center gap-2 font-display text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap transition-opacity hover:opacity-80 dark:text-[#F8FAFC]"
        >
          <PipMascot mood={logoMood} size="xs" className="h-8 w-8" />
          <span>SubNest</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="flex h-10 w-10 items-center justify-center rounded-md text-[#64748B] hover:bg-[#F1F5F9] md:hidden dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const count = getItemCount(item.id);

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileNavOpen(false);
              }}
              aria-current={active ? 'page' : undefined}
              className={`relative flex min-h-[44px] w-full items-center justify-between gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition-all duration-150 whitespace-nowrap lg:min-h-0 ${
                active
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                  : 'text-[#475569] hover:translate-x-0.5 hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
              }`}
            >
              {active && (
                <span
                  aria-hidden="true"
                  className="sn-nav-indicator absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-full bg-[#2563EB] dark:bg-[#60A5FA]"
                />
              )}
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 transition-transform duration-150 ${
                    active
                      ? 'scale-105 text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#64748B] dark:text-[#64748B]'
                  }`}
                />
                {item.label}
              </span>
              {count !== null && count > 0 && (
                <span
                  key={count}
                  className="sn-number-pop font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]"
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="shrink-0 border-t border-[#E2E8F0] px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))] text-xs text-[#64748B] dark:border-[#1E293B] dark:text-[#94A3B8]">
        <div className="flex items-center justify-between">
          <span>Stream</span>
          <span
            className={`inline-flex items-center gap-1.5 ${
              store.wsConnected
                ? 'font-medium text-[#16A34A] dark:text-[#4ADE80]'
                : 'text-[#D97706] dark:text-[#FBBF24]'
            }`}
          >
            {store.wsConnected && (
              <span
                className="sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current"
                aria-hidden="true"
              />
            )}
            <span>{store.wsConnected ? 'Live' : 'Reconnecting'}</span>
          </span>
        </div>
        <div className="mt-1 flex items-center justify-between">
          <span>Inference</span>
          <span className="font-mono text-[#334155] dark:text-[#CBD5E1]">Local ONNX</span>
        </div>
        {store.authStatus?.passcodeRequired && (
          <button
            type="button"
            onClick={store.lockConsole}
            className="mt-3 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] lg:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
          >
            <Lock className="h-3.5 w-3.5" />
            Lock Console
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-[100dvh] bg-[#F8FAFC] text-[#0F172A] dark:bg-[#0B1120] dark:text-[#F1F5F9]">
      {/* Tablet Compact Icon Rail (768px – 1023px) with Hover/Focus Tooltips */}
      <aside
        aria-label="Tablet navigation rail"
        className="hidden w-[68px] shrink-0 border-r border-[#E2E8F0] bg-[#FFFFFF] md:block lg:hidden dark:border-[#1E293B] dark:bg-[#0F172A]"
      >
        <div className="sticky top-0 flex h-[100dvh] flex-col items-center">
          <div className="flex h-14 w-full shrink-0 items-center justify-center border-b border-[#E2E8F0] dark:border-[#1E293B]">
            <button
              type="button"
              onClick={() => setActiveTab('home')}
              aria-label="Go to SubNest homepage"
              title="SubNest Home"
              className="flex h-10 w-10 items-center justify-center rounded-md transition-transform duration-150 hover:scale-105"
            >
              <PipMascot mood={logoMood} size="xs" className="h-9 w-9" />
            </button>
          </div>

          <nav className="flex flex-1 flex-col items-center gap-1.5 py-4" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              const count = getItemCount(item.id);

              return (
                <div key={item.id} className="group relative flex items-center">
                  <button
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    aria-label={item.label}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex h-11 w-11 items-center justify-center rounded-md transition-colors ${
                      active
                        ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                        : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    <Icon
                      className={`h-[18px] w-[18px] shrink-0 ${
                        active
                          ? 'text-[#2563EB] dark:text-[#60A5FA]'
                          : 'text-[#64748B] dark:text-[#94A3B8]'
                      }`}
                    />
                    {count !== null && count > 0 && (
                      <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded border border-[#E2E8F0] bg-[#FFFFFF] px-1 font-mono text-[10px] font-semibold leading-none text-[#0F172A] tabular-nums dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC]">
                        {count > 99 ? '99+' : count}
                      </span>
                    )}
                  </button>

                  {/* Hover & keyboard-focus floating label */}
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute left-[calc(100%+10px)] z-50 whitespace-nowrap rounded-md border border-[#E2E8F0] bg-[#0F172A] px-2.5 py-1.5 text-xs font-medium text-[#F8FAFC] opacity-0 shadow-md transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 dark:border-[#334155] dark:bg-[#1E293B]"
                  >
                    {item.label}
                    {count !== null && count > 0 ? ` (${count})` : ''}
                  </span>
                </div>
              );
            })}
          </nav>

          <div className="flex w-full shrink-0 flex-col items-center gap-2.5 border-t border-[#E2E8F0] py-3.5 dark:border-[#1E293B]">
            <div className="group relative flex items-center justify-center">
              <span
                className={`inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase tracking-wide ${
                  store.wsConnected
                    ? 'text-[#16A34A] dark:text-[#4ADE80]'
                    : 'text-[#D97706] dark:text-[#FBBF24]'
                }`}
              >
                {store.wsConnected && (
                  <span
                    className="sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current"
                    aria-hidden="true"
                  />
                )}
                {store.wsConnected ? 'Live' : 'Wait'}
              </span>
              <span
                role="tooltip"
                className="pointer-events-none absolute left-[calc(100%+14px)] z-50 whitespace-nowrap rounded-md border border-[#E2E8F0] bg-[#0F172A] px-2.5 py-1.5 text-xs font-medium text-[#F8FAFC] opacity-0 shadow-md transition-opacity duration-150 group-hover:opacity-100 dark:border-[#334155] dark:bg-[#1E293B]"
              >
                Stream: {store.wsConnected ? 'Live' : 'Reconnecting'} · Local ONNX
              </span>
            </div>

            {store.authStatus?.passcodeRequired && (
              <div className="group relative flex items-center">
                <button
                  type="button"
                  onClick={store.lockConsole}
                  aria-label="Lock Console"
                  className="flex h-10 w-10 items-center justify-center rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] transition-colors hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                >
                  <Lock className="h-4 w-4" />
                </button>
                <span
                  role="tooltip"
                  className="pointer-events-none absolute left-[calc(100%+10px)] z-50 whitespace-nowrap rounded-md border border-[#E2E8F0] bg-[#0F172A] px-2.5 py-1.5 text-xs font-medium text-[#F8FAFC] opacity-0 shadow-md transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 dark:border-[#334155] dark:bg-[#1E293B]"
                >
                  Lock Console
                </span>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Desktop Sidebar (240px, >= 1024px) */}
      <aside className="hidden w-60 shrink-0 border-r border-[#E2E8F0] bg-[#FFFFFF] lg:block dark:border-[#1E293B] dark:bg-[#0F172A]">
        <div className="sticky top-0 h-[100dvh]">{sidebarContent}</div>
      </aside>

      {/* Mobile Slide-Out Hamburger Drawer (< 768px only) */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex md:hidden" role="dialog" aria-modal="true" aria-label="Navigation menu">
          <div
            className="sn-backdrop-in fixed inset-0 bg-[#0F172A]/40 backdrop-blur-[1px] dark:bg-black/65"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="sn-drawer-left-in relative z-10 h-full w-[min(84vw,288px)] border-r border-[#E2E8F0] bg-[#FFFFFF] shadow-xl dark:border-[#1E293B] dark:bg-[#0F172A]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract: Contextual Breadcrumb on left, Theme Toggle + Primary CTA on right */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2.5 border-b border-[#E2E8F0] bg-[#FFFFFF] px-3.5 sm:gap-4 sm:px-5 md:px-6 lg:px-8 dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-[#475569] hover:bg-[#F1F5F9] md:hidden dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-[#64748B] sm:inline whitespace-nowrap dark:text-[#94A3B8]">
                SubNest
              </span>
              <span className="hidden text-[#CBD5E1] sm:inline dark:text-[#334155]" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                <span className="sm:hidden">{activeNav.label}</span>
                <span className="hidden sm:inline">{activeNav.breadcrumb}</span>
              </h1>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              aria-label="Open quick command palette"
              title="Quick commands (Ctrl+K)"
              className="inline-flex h-10 items-center gap-2 whitespace-nowrap shrink-0 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] px-2.5 text-xs text-[#64748B] transition-colors hover:border-[#CBD5E1] hover:text-[#0F172A] sm:h-9 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Commands</span>
              <kbd className="hidden rounded border border-[#E2E8F0] bg-[#FFFFFF] px-1 py-0.5 font-mono text-[10px] leading-none text-[#64748B] md:inline dark:border-[#475569] dark:bg-[#0F172A] dark:text-[#94A3B8]">
                ⌘K
              </kbd>
            </button>
            <button
              type="button"
              onClick={() => void handleToggleNotifications()}
              aria-label={
                notificationsEnabled
                  ? 'Disable desktop notifications'
                  : 'Enable desktop notifications'
              }
              title={
                notificationsEnabled
                  ? 'Desktop notifications on'
                  : 'Enable desktop notifications'
              }
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-md border transition-colors sm:h-9 sm:w-9 ${
                notificationsEnabled
                  ? 'border-[#BFDBFE] bg-[#EFF6FF] text-[#2563EB] dark:border-[#1E3A8A] dark:bg-[#1E3A5F]/60 dark:text-[#60A5FA]'
                  : 'border-transparent text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
              }`}
            >
              <Bell className="h-4 w-4" />
            </button>
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex h-10 items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#0F172A] px-3 text-xs font-medium text-white transition-[background-color,transform] duration-150 hover:bg-[#1E293B] active:scale-[0.97] sm:h-9 sm:px-3.5 dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span className="sm:hidden">Upload</span>
              <span className="hidden sm:inline">Upload Media</span>
            </button>
          </div>
        </header>

        {/* Prominent High-Load (>85% CPU or Memory) Warning Banner */}
        {highLoadActive && !warningDismissed && (
          <div
            role="alert"
            className="sn-banner-in border-b border-[#F59E0B] bg-[#FFFBEB] px-3.5 py-2.5 text-[#92400E] sm:px-5 md:px-6 lg:px-8 dark:border-[#B45309] dark:bg-[#451A03]/50 dark:text-[#FDE68A]"
          >
            <div className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-2.5 2xl:max-w-[1440px]">
              <div className="flex min-w-0 items-start gap-2 text-xs sm:items-center sm:gap-2.5">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#D97706] sm:mt-0 dark:text-[#FBBF24]" aria-hidden="true" />
                <p className="leading-snug">
                  <span className="font-semibold text-[#78350F] dark:text-[#FEF3C7]">
                    High System Load Warning:
                  </span>{' '}
                  <span className="font-mono font-medium tabular-nums">
                    {[
                      cpuOverload ? `CPU ${cpuPct}%` : null,
                      memOverload ? `Host Memory ${memPct}%` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>{' '}
                  (threshold &gt;{LOAD_WARNING_THRESHOLD_PCT}%). Local transcription throughput may experience slowdowns.
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                {store.settings && (
                  <button
                    type="button"
                    onClick={handleBannerToggleQueue}
                    disabled={bannerQueueBusy}
                    className="inline-flex min-h-[36px] items-center gap-1.5 whitespace-nowrap rounded-md border border-[#F59E0B] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#78350F] transition-colors hover:bg-[#FEF3C7] disabled:opacity-40 sm:min-h-0 dark:border-[#B45309] dark:bg-[#0F172A] dark:text-[#FDE68A] dark:hover:bg-[#78350F]/40"
                  >
                    {store.settings.queuePaused ? (
                      <>
                        <Play className="h-3 w-3" />
                        Resume Queue
                      </>
                    ) : (
                      <>
                        <Pause className="h-3 w-3" />
                        Pause Queue
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setWarningDismissed(true)}
                  className="flex h-8 w-8 items-center justify-center rounded-md text-[#92400E] transition-colors hover:bg-[#FEF3C7] sm:h-7 sm:w-7 dark:text-[#FDE68A] dark:hover:bg-[#78350F]/40"
                  aria-label="Dismiss load warning"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Fluid Responsive Viewport Container */}
        <main className="mx-auto w-full max-w-[1280px] flex-1 px-3.5 py-4 sm:px-5 sm:py-5 md:px-6 md:py-6 lg:px-8 2xl:max-w-[1440px]">
          {store.loading ? (
            <div className="space-y-4">
              <div className="flex flex-col items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] py-6 text-center dark:border-[#1E293B] dark:bg-[#0F172A]">
                <PipMascot mood="listening" size="md" decorative={false} label="Loading SubNest console" />
                <p className="mt-2 text-xs font-medium text-[#475569] dark:text-[#94A3B8]">
                  Warming up the nest...
                </p>
              </div>
              <div className="h-24 w-full animate-pulse rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]" />
              <div className="h-52 w-full animate-pulse rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]" />
              <div className="h-48 w-full animate-pulse rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]" />
            </div>
          ) : (
            <div key={activeTab} className="sn-view-enter">
              {activeTab === 'home' && (
                <HomeView
                  jobs={store.jobs}
                  settings={store.settings}
                  botStatus={store.botStatus}
                  diagnostics={store.diagnostics}
                  wsConnected={store.wsConnected}
                  onNavigate={(tab) => setActiveTab(tab)}
                  onOpenUpload={() => setUploadOpen(true)}
                  onInspectJob={(id) => setInspectJobId(id)}
                />
              )}
              {activeTab === 'queue' && (
                <QueueMonitorView
                  jobs={store.jobs}
                  settings={store.settings}
                  botStatus={store.botStatus}
                  diagnostics={store.diagnostics}
                  authToken={store.authToken}
                  reducedMotion={reducedMotion}
                  onOpenUpload={() => setUploadOpen(true)}
                  onInspectJob={(id) => setInspectJobId(id)}
                  onGoToSetup={() => setActiveTab('setup')}
                  onToast={store.pushToast}
                />
              )}
              {activeTab === 'history' && (
                <JobHistoryView
                  jobs={store.jobs}
                  authToken={store.authToken}
                  onInspectJob={(id) => setInspectJobId(id)}
                  onOpenUpload={() => setUploadOpen(true)}
                  onToast={store.pushToast}
                />
              )}
              {activeTab === 'style' && (
                <SubtitleStyleStudioView
                  settings={store.settings}
                  authToken={store.authToken}
                  onToast={store.pushToast}
                />
              )}
              {activeTab === 'setup' && (
                <BotSetupView
                  settings={store.settings}
                  botStatus={store.botStatus}
                  diagnostics={store.diagnostics}
                  authToken={store.authToken}
                  onTokenUpdated={(t) => {
                    store.setAuthToken(t);
                    void store.recheckAuth(t);
                  }}
                  onToast={store.pushToast}
                />
              )}
              {activeTab === 'logs' && (
                <ActivityLogView
                  logs={store.logs}
                  authToken={store.authToken}
                  onInspectJob={(id) => setInspectJobId(id)}
                  onToast={store.pushToast}
                />
              )}
            </div>
          )}
        </main>

        <AppFooter variant="workspace" />
      </div>

      {/* Drawers */}
      <UploadMediaDrawer
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        authToken={store.authToken}
        settings={store.settings}
        models={store.diagnostics?.models}
        onUploaded={(name) => {
          store.pushToast('success', `Enqueued ${name} for local Whisper transcription.`);
          setActiveTab('queue');
        }}
        onError={(msg) => store.pushToast('error', msg)}
      />

      <SubtitleInspectorDrawer
        jobId={inspectJobId}
        onClose={() => setInspectJobId(null)}
        authToken={store.authToken}
        customModels={store.settings?.customModels}
        defaultModel={store.settings?.defaultModel}
        defaultVideoQuality={store.settings?.defaultVideoQuality}
        models={store.diagnostics?.models}
        onActionSuccess={(msg) => store.pushToast('success', msg)}
        onActionError={(msg) => store.pushToast('error', msg)}
      />

      {/* Quick Command Palette (Ctrl/Cmd+K) */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        jobs={store.jobs}
        theme={theme}
        queuePaused={Boolean(store.settings?.queuePaused)}
        notificationsEnabled={notificationsEnabled}
        reducedMotion={reducedMotion}
        onNavigate={(tab) => setActiveTab(tab)}
        onOpenUpload={() => setUploadOpen(true)}
        onToggleQueue={() => void handleBannerToggleQueue()}
        onToggleTheme={toggleTheme}
        onToggleNotifications={() => void handleToggleNotifications()}
        onToggleMotion={() => {
          toggleMotion();
          store.pushToast(
            'info',
            reducedMotion ? 'Animations turned on.' : 'Animations reduced for calmer motion.',
          );
        }}
        onInspectJob={(id) => setInspectJobId(id)}
      />

      {/* Celebratory Confetti Overlay */}
      <ConfettiBurst burstKey={confettiKey} reducedMotion={reducedMotion} />

      {/* Interactive Corner Mascot Companion */}
      <PipCompanion
        jobs={store.jobs}
        settings={store.settings}
        loading={store.loading}
        highLoadActive={highLoadActive}
        uploadOpen={uploadOpen}
        overlayOpen={uploadOpen || Boolean(inspectJobId) || paletteOpen || mobileNavOpen}
        toasts={store.toasts}
        reducedMotion={reducedMotion}
        onToggleMotion={() => {
          toggleMotion();
          store.pushToast(
            'info',
            reducedMotion ? 'Animations turned on.' : 'Animations reduced for calmer motion.',
          );
        }}
        onCelebrate={() => setConfettiKey((k) => k + 1)}
      />

      {/* Responsive Toast Stack (safe insets on narrow phones) */}
      {store.toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed inset-x-3.5 bottom-[max(1rem,env(safe-area-inset-bottom))] z-50 flex flex-col gap-2 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:w-full sm:max-w-sm"
        >
          {store.toasts.map((toast) => (
            <div
              key={toast.id}
              className={`sn-toast-in flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-xs shadow-sm ${
                toast.tone === 'error'
                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A] dark:text-[#FCA5A5]'
                  : toast.tone === 'success'
                    ? 'border-[#BBF7D0] bg-[#FFFFFF] text-[#0F172A] dark:border-[#166534] dark:bg-[#0F172A] dark:text-[#F1F5F9]'
                    : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]'
              }`}
            >
              <span className="min-w-0 break-words">{toast.message}</span>
              <button
                type="button"
                onClick={() => store.dismissToast(toast.id)}
                className="sn-btn-press flex h-7 w-7 shrink-0 items-center justify-center rounded text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
                aria-label="Dismiss notification"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
