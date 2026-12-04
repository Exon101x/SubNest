import { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  History,
  Lock,
  Menu,
  Palette,
  Pause,
  Play,
  Settings2,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { useConsoleStore } from './hooks/useConsoleStore.ts';
import { useTheme } from './hooks/useTheme.ts';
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
import { api } from './lib/api.ts';
import { LOAD_WARNING_THRESHOLD_PCT } from './lib/etrEstimator.ts';
import { isActiveJobStatus } from './lib/formatters.ts';

type NavTab = 'queue' | 'history' | 'style' | 'setup' | 'logs';

const NAV_ITEMS: ReadonlyArray<{
  id: NavTab;
  label: string;
  breadcrumb: string;
  icon: typeof Activity;
}> = [
  { id: 'queue', label: 'Queue & Monitor', breadcrumb: 'Queue & Monitor', icon: Activity },
  { id: 'history', label: 'Job History', breadcrumb: 'Job History', icon: History },
  { id: 'style', label: 'Subtitle Style', breadcrumb: 'Subtitle Style & Engine Studio', icon: Palette },
  { id: 'setup', label: 'Bot Setup', breadcrumb: 'Bot Setup & Whisper Engine', icon: Settings2 },
  { id: 'logs', label: 'Activity Log', breadcrumb: 'Activity Log', icon: Terminal },
];

export default function App() {
  const store = useConsoleStore();
  const { theme, toggleTheme } = useTheme();
  const [activeTab, setActiveTab] = useState<NavTab>('queue');
  const [uploadOpen, setUploadOpen] = useState(false);
  const [inspectJobId, setInspectJobId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [warningDismissed, setWarningDismissed] = useState(false);
  const [bannerQueueBusy, setBannerQueueBusy] = useState(false);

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

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center justify-between border-b border-[#E2E8F0] px-5 dark:border-[#1E293B]">
        <span className="font-display text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap dark:text-[#F8FAFC]">
          SubNest
        </span>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="flex h-8 w-8 items-center justify-center rounded-md text-[#64748B] hover:bg-[#F1F5F9] lg:hidden dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Primary navigation">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const count =
            item.id === 'queue'
              ? queuedOrActiveCount
              : item.id === 'history'
                ? historyCount
                : null;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileNavOpen(false);
              }}
              className={`flex w-full items-center justify-between gap-2.5 rounded-md px-3 py-2 text-left text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                  : 'text-[#475569] hover:bg-[#F1F5F9] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:bg-[#1E293B] dark:hover:text-[#F8FAFC]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active
                      ? 'text-[#2563EB] dark:text-[#60A5FA]'
                      : 'text-[#64748B] dark:text-[#64748B]'
                  }`}
                />
                {item.label}
              </span>
              {count !== null && count > 0 && (
                <span className="font-mono text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="border-t border-[#E2E8F0] px-5 py-3.5 text-xs text-[#64748B] dark:border-[#1E293B] dark:text-[#94A3B8]">
        <div className="flex items-center justify-between">
          <span>Stream</span>
          <span
            className={
              store.wsConnected
                ? 'font-medium text-[#16A34A] dark:text-[#4ADE80]'
                : 'text-[#D97706] dark:text-[#FBBF24]'
            }
          >
            {store.wsConnected ? 'Live' : 'Reconnecting'}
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
            className="mt-3 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
          >
            <Lock className="h-3.5 w-3.5" />
            Lock Console
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8FAFC] text-[#0F172A] dark:bg-[#0B1120] dark:text-[#F1F5F9]">
      {/* Desktop Sidebar (240px) */}
      <aside className="hidden w-60 shrink-0 border-r border-[#E2E8F0] bg-[#FFFFFF] lg:block dark:border-[#1E293B] dark:bg-[#0F172A]">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-[#0F172A]/30 dark:bg-black/60" onClick={() => setMobileNavOpen(false)} />
          <aside className="relative z-10 h-full w-64 border-r border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar Contract: Contextual Breadcrumb on left, Theme Toggle + Primary CTA on right */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[#E2E8F0] bg-[#FFFFFF] px-5 lg:px-8 dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="flex h-9 w-9 items-center justify-center rounded-md text-[#475569] hover:bg-[#F1F5F9] lg:hidden dark:text-[#94A3B8] dark:hover:bg-[#1E293B]"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-[#64748B] sm:inline whitespace-nowrap dark:text-[#94A3B8]">
                SubNest
              </span>
              <span className="hidden text-[#CBD5E1] sm:inline dark:text-[#334155]" aria-hidden="true">
                /
              </span>
              <h1 className="truncate font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {activeNav.breadcrumb}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <ThemeToggle theme={theme} onToggle={toggleTheme} />
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Media
            </button>
          </div>
        </header>

        {/* Prominent High-Load (>85% CPU or Memory) Warning Banner */}
        {highLoadActive && !warningDismissed && (
          <div
            role="alert"
            className="border-b border-[#F59E0B] bg-[#FFFBEB] px-5 py-2.5 text-[#92400E] lg:px-8 dark:border-[#B45309] dark:bg-[#451A03]/50 dark:text-[#FDE68A]"
          >
            <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5 text-xs">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#D97706] dark:text-[#FBBF24]" aria-hidden="true" />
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

              <div className="flex items-center gap-2 shrink-0">
                {store.settings && (
                  <button
                    type="button"
                    onClick={handleBannerToggleQueue}
                    disabled={bannerQueueBusy}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#F59E0B] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#78350F] transition-colors hover:bg-[#FEF3C7] disabled:opacity-40 dark:border-[#B45309] dark:bg-[#0F172A] dark:text-[#FDE68A] dark:hover:bg-[#78350F]/40"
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
                  className="flex h-7 w-7 items-center justify-center rounded-md text-[#92400E] transition-colors hover:bg-[#FEF3C7] dark:text-[#FDE68A] dark:hover:bg-[#78350F]/40"
                  aria-label="Dismiss load warning"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Viewport Container */}
        <main className="mx-auto w-full max-w-[1200px] flex-1 px-5 py-6 lg:px-8">
          {store.loading ? (
            <div className="space-y-4">
              <div className="h-24 w-full animate-pulse rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]" />
              <div className="h-52 w-full animate-pulse rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]" />
              <div className="h-48 w-full animate-pulse rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]" />
            </div>
          ) : (
            <>
              {activeTab === 'queue' && (
                <QueueMonitorView
                  jobs={store.jobs}
                  settings={store.settings}
                  botStatus={store.botStatus}
                  diagnostics={store.diagnostics}
                  authToken={store.authToken}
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
                    void store.recheckAuth();
                  }}
                  onToast={store.pushToast}
                />
              )}
              {activeTab === 'logs' && (
                <ActivityLogView
                  logs={store.logs}
                  onInspectJob={(id) => setInspectJobId(id)}
                />
              )}
            </>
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
        onActionSuccess={(msg) => store.pushToast('success', msg)}
        onActionError={(msg) => store.pushToast('error', msg)}
      />

      {/* Toast Stack */}
      {store.toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-2"
        >
          {store.toasts.map((toast) => (
            <div
              key={toast.id}
              className={`flex items-center justify-between gap-3 rounded-md border px-4 py-3 text-xs shadow-sm ${
                toast.tone === 'error'
                  ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A] dark:text-[#FCA5A5]'
                  : toast.tone === 'success'
                    ? 'border-[#BBF7D0] bg-[#FFFFFF] text-[#0F172A] dark:border-[#166534] dark:bg-[#0F172A] dark:text-[#F1F5F9]'
                    : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#0F172A] dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]'
              }`}
            >
              <span>{toast.message}</span>
              <button
                type="button"
                onClick={() => store.dismissToast(toast.id)}
                className="shrink-0 text-[#64748B] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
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
