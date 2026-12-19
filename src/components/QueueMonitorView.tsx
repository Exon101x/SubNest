import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Flag,
  Pause,
  Play,
  Square,
  Upload,
  Eye,
  Settings2,
} from 'lucide-react';
import {
  FORMAT_META,
  type BotSettings,
  type BotStatus,
  type JobRecord,
  type SystemDiagnostics,
  type WorkerSlotSnapshot,
} from '../shared/types.ts';
import { api } from '../lib/api.ts';
import {
  computeModelBaselineBytesPerSec,
  estimateJobRemaining,
  syncJobSpeedTrackers,
  type JobSpeedTracker,
} from '../lib/etrEstimator.ts';
import {
  formatBytes,
  formatDuration,
  formatRelativeTime,
  isActiveJobStatus,
  statusLabel,
} from '../lib/formatters.ts';
import { PipMascot } from './PipMascot.tsx';
import { AudioEqualizer } from './AudioEqualizer.tsx';
import { EngineLoadBar } from './EngineLoadBar.tsx';
import { JobStatusDonut } from './JobStatusDonut.tsx';

interface QueueMonitorViewProps {
  jobs: JobRecord[];
  settings: BotSettings | null;
  botStatus: BotStatus | null;
  diagnostics: SystemDiagnostics | null;
  authToken: string | null;
  reducedMotion?: boolean;
  onOpenUpload: () => void;
  onInspectJob: (id: string) => void;
  onGoToSetup: () => void;
  onToast: (tone: 'info' | 'success' | 'error', msg: string) => void;
}

export function QueueMonitorView({
  jobs,
  settings,
  botStatus,
  diagnostics,
  authToken,
  reducedMotion = false,
  onOpenUpload,
  onInspectJob,
  onGoToSetup,
  onToast,
}: QueueMonitorViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const [nowTick, setNowTick] = useState(Date.now());
  const speedTrackersRef = useRef<Map<string, JobSpeedTracker>>(new Map());

  const activeJobs = useMemo(
    () => jobs.filter((j) => isActiveJobStatus(j.status)),
    [jobs],
  );
  const queuedJobs = jobs
    .filter((j) => j.status === 'queued')
    .sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.createdAt.localeCompare(b.createdAt);
    });
  const hasRetryCountdown = queuedJobs.some((j) => Boolean(j.nextRetryAt));
  const completedCount = jobs.filter((j) => j.status === 'completed').length;
  const recentCompleted = jobs.filter((j) => j.status === 'completed').slice(0, 5);

  const modelBaselines = useMemo(() => {
    const map = new Map<string, number>();
    for (const job of activeJobs) {
      if (!map.has(job.model)) {
        map.set(job.model, computeModelBaselineBytesPerSec(jobs, job.model));
      }
    }
    return map;
  }, [activeJobs, jobs]);

  const [trackerSnapshot, setTrackerSnapshot] = useState<Map<string, JobSpeedTracker>>(
    () => new Map(),
  );

  // Sync EMA speed trackers in an effect so render calculations remain pure
  useEffect(() => {
    const busyInputs = activeJobs.map((job) => ({
      jobId: job.id,
      fileSizeBytes: job.fileSizeBytes,
      progress: job.progress,
      startedAt: job.startedAt,
      baselineBps:
        modelBaselines.get(job.model) ?? computeModelBaselineBytesPerSec(jobs, job.model),
    }));
    syncJobSpeedTrackers({
      activeJobs: busyInputs,
      nowMs: Date.now(),
      trackers: speedTrackersRef.current,
    });
    setTrackerSnapshot(new Map(speedTrackersRef.current));
  }, [activeJobs, jobs, modelBaselines]);

  useEffect(() => {
    if (activeJobs.length === 0 && !hasRetryCountdown) return;
    const timer = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [activeJobs.length, hasRetryCountdown]);

  const handleTogglePause = async () => {
    if (!settings || queueBusy) return;
    setQueueBusy(true);
    try {
      if (settings.queuePaused) {
        await api.resumeQueue(authToken);
        onToast('success', 'Worker pool resumed.');
      } else {
        await api.pauseQueue(authToken);
        onToast('info', 'Worker pool paused.');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not update queue state');
    } finally {
      setQueueBusy(false);
    }
  };

  const handlePrioritize = async (job: JobRecord) => {
    setBusyId(job.id);
    try {
      await api.prioritizeJob(authToken, job.id);
      onToast('success', `Moved ${job.fileName} to top of queue.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Prioritize failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleReorder = async (
    job: JobRecord,
    action: 'up' | 'down' | 'top' | 'bottom' | 'toggle_priority',
  ) => {
    setBusyId(job.id);
    try {
      await api.reorderJob(authToken, job.id, action);
      if (action === 'toggle_priority') {
        onToast(
          'success',
          job.priority > 0
            ? `Cleared high priority for ${job.fileName}.`
            : `Marked ${job.fileName} as high priority.`,
        );
      } else if (action === 'up') {
        onToast('info', `Moved ${job.fileName} up.`);
      } else if (action === 'down') {
        onToast('info', `Moved ${job.fileName} down.`);
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Reorder failed');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelById = async (jobId: string, fileName: string) => {
    setBusyId(jobId);
    try {
      await api.cancelJob(authToken, jobId);
      onToast('info', `Canceled ${fileName}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Cancel failed');
    } finally {
      setBusyId(null);
    }
  };

  const cachedModels = diagnostics?.models.filter((m) => m.cached).length ?? 0;
  const totalModels = diagnostics?.models.length ?? 5;
  const maxWorkers = diagnostics?.maxWorkers ?? settings?.maxConcurrentJobs ?? 2;
  const maxQueueDepth = settings?.maxQueueDepth ?? 50;

  const workerSlots: WorkerSlotSnapshot[] =
    diagnostics?.workerSlots ??
    Array.from({ length: maxWorkers }, (_, idx) => ({
      slotIndex: idx,
      jobId: null,
      fileName: null,
      senderName: null,
      model: null,
      status: 'idle' as const,
      stageDetail: 'Idle — ready for next task',
      progress: 0,
      startedAt: null,
      attemptCount: 0,
      maxAttempts: 0,
    }));

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Quiet 4-Column Operational Summary (2x2 with crisp dividers on mobile/tablet, 4-col on desktop) */}
      <section
        aria-label="Operational summary"
        className="grid grid-cols-2 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] sm:grid-cols-4 dark:border-[#1E293B] dark:bg-[#0F172A]"
      >
        <div className="sn-stagger-0 sn-card-hover border-b border-r border-[#E2E8F0] px-4 py-3.5 sm:border-b-0 sm:px-5 sm:py-4 dark:border-[#1E293B]">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            <span>Active Workers</span>
            {activeJobs.length > 0 && (
              <span
                className="sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current text-[#2563EB] dark:text-[#60A5FA]"
                aria-hidden="true"
              />
            )}
          </p>
          <p className="mt-1 font-mono text-lg font-semibold text-[#0F172A] tabular-nums sm:mt-1.5 sm:text-xl dark:text-[#F8FAFC]">
            <span key={activeJobs.length} className="sn-number-pop">
              {activeJobs.length}
            </span>{' '}
            / {maxWorkers}
          </p>
          <p className="mt-1 truncate text-[11px] text-[#64748B] sm:text-xs dark:text-[#94A3B8]">
            {settings?.queuePaused
              ? 'Pool paused'
              : activeJobs.length > 0
                ? 'Pipelined local execution'
                : `FFmpeg ${diagnostics?.ffmpegAvailable ? 'ready' : 'missing'}`}
          </p>
        </div>

        <div className="sn-stagger-1 sn-card-hover border-b border-[#E2E8F0] px-4 py-3.5 sm:border-b-0 sm:border-r sm:px-5 sm:py-4 dark:border-[#1E293B]">
          <p className="flex items-center gap-1.5 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            <span>Pending Queue</span>
            {queuedJobs.length > 0 && (
              <span
                className="sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current text-[#D97706] dark:text-[#FBBF24]"
                aria-hidden="true"
              />
            )}
          </p>
          <p className="mt-1 font-mono text-lg font-semibold text-[#0F172A] tabular-nums sm:mt-1.5 sm:text-xl dark:text-[#F8FAFC]">
            <span key={queuedJobs.length} className="sn-number-pop">
              {queuedJobs.length}
            </span>{' '}
            / {maxQueueDepth}
          </p>
          <p className="mt-1 truncate text-[11px] text-[#64748B] sm:text-xs dark:text-[#94A3B8]">
            Fair cap ({settings?.maxQueuedPerChat ?? 5}/chat)
          </p>
        </div>

        <div className="sn-stagger-2 sn-card-hover border-r border-[#E2E8F0] px-4 py-3.5 sm:px-5 sm:py-4 dark:border-[#1E293B]">
          <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">Completed Jobs</p>
          <p className="mt-1 font-mono text-lg font-semibold text-[#0F172A] tabular-nums sm:mt-1.5 sm:text-xl dark:text-[#F8FAFC]">
            <span key={completedCount} className="sn-number-pop">
              {completedCount}
            </span>
          </p>
          <p className="mt-1 truncate text-[11px] text-[#64748B] sm:text-xs dark:text-[#94A3B8]">
            {cachedModels}/{totalModels} models cached
          </p>
        </div>

        <div className="sn-stagger-3 sn-card-hover px-4 py-3.5 sm:px-5 sm:py-4">
          <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">Telegram Bot</p>
          <p
            className={`mt-1 flex items-center gap-2 text-lg font-semibold sm:mt-1.5 sm:text-xl ${
              botStatus?.running
                ? 'text-[#16A34A] dark:text-[#4ADE80]'
                : botStatus?.tokenConfigured
                  ? 'text-[#D97706] dark:text-[#FBBF24]'
                  : 'text-[#475569] dark:text-[#CBD5E1]'
            }`}
          >
            {botStatus?.running && (
              <span
                className="sn-live-ping inline-block h-2 w-2 rounded-full bg-current"
                aria-hidden="true"
              />
            )}
            <span>
              {botStatus?.running
                ? 'Polling'
                : botStatus?.tokenConfigured
                  ? 'Stopped'
                  : 'Local Mode'}
            </span>
          </p>
          <p className="mt-1 truncate text-[11px] text-[#64748B] sm:text-xs dark:text-[#94A3B8]">
            {botStatus?.username
              ? `@${botStatus.username}`
              : 'Configure in Bot Setup'}
          </p>
        </div>
      </section>

      {/* Live CPU, Host Memory, Stage Pipelines, and Memory Guard Telemetry */}
      <EngineLoadBar diagnostics={diagnostics} settings={settings} />

      {/* Non-blocking Telegram Bot token notice when running in Local Mode */}
      {botStatus && !botStatus.tokenConfigured && (
        <div className="flex flex-col justify-between gap-3.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4 sm:px-5 dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              Running in Local Test Mode — Telegram bot token not detected
            </p>
            <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Upload any video or audio file now to test multi-task local Whisper subtitling, or add{' '}
              <span className="font-mono text-[#334155] dark:text-[#CBD5E1]">
                TELEGRAM_BOT_TOKEN
              </span>{' '}
              in server secrets to enable Telegram polling.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onGoToSetup}
              className="sn-btn-press inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] sm:min-h-0 sm:flex-initial dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
            >
              <Settings2 className="h-3.5 w-3.5" />
              Bot Setup
            </button>
            <button
              type="button"
              onClick={onOpenUpload}
              className="sn-btn-press inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] sm:min-h-0 sm:flex-initial dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload Media
            </button>
          </div>
        </div>
      )}

      {/* Live Worker Slots + Status Distribution Split */}
      <div className="grid grid-cols-1 items-stretch gap-5 sm:gap-6 lg:grid-cols-[minmax(0,1fr)_320px] xl:grid-cols-[minmax(0,1fr)_350px]">
        <section className="flex h-full flex-col rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-4 py-3.5 sm:px-5 dark:border-[#1E293B]">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Worker Pool Slots ({activeJobs.length} / {maxWorkers} busy)
              </h2>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                Pipelined FFmpeg extraction, local Whisper ONNX inference, and delivery
              </p>
            </div>
            <div className="flex items-center gap-2">
              {settings?.queuePaused ? (
                <button
                  type="button"
                  onClick={handleTogglePause}
                  disabled={queueBusy}
                  className="sn-btn-press inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md bg-[#0F172A] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E293B] sm:min-h-0 dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
                >
                  <Play className="h-3.5 w-3.5" />
                  Resume Pool
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenUpload}
                  className="sn-btn-press inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
                >
                  <Upload className="h-3.5 w-3.5 text-[#475569] dark:text-[#94A3B8]" />
                  Enqueue Media
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-1 flex-col divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
            {workerSlots.map((slot) => {
              const isBusy = slot.jobId !== null && slot.status !== 'idle';
              const job = slot.jobId ? jobs.find((j) => j.id === slot.jobId) ?? null : null;
              const elapsedSec = slot.startedAt
                ? Math.max(0, Math.floor((nowTick - new Date(slot.startedAt).getTime()) / 1000))
                : 0;

              if (!isBusy) {
                const isThrottled = slot.stageDetail.toLowerCase().includes('memory guard');
                return (
                  <div
                    key={slot.slotIndex}
                    className="flex items-center justify-between gap-3 px-4 py-3.5 text-xs sm:gap-4 sm:px-5 sm:py-4"
                  >
                    <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
                      <span className="shrink-0 font-mono font-medium text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                        Slot {slot.slotIndex + 1}
                      </span>
                      <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={`truncate ${
                          isThrottled
                            ? 'font-medium text-[#D97706] dark:text-[#FBBF24]'
                            : 'text-[#64748B] dark:text-[#94A3B8]'
                        }`}
                      >
                        {slot.stageDetail}
                      </span>
                    </div>
                    <span className="shrink-0 font-mono text-[11px] text-[#94A3B8] tabular-nums dark:text-[#64748B]">
                      0%
                    </span>
                  </div>
                );
              }

              const baselineBps =
                (slot.model ? modelBaselines.get(slot.model) : undefined) ??
                computeModelBaselineBytesPerSec(jobs, slot.model);
              const etaEstimate = estimateJobRemaining({
                jobId: slot.jobId!,
                fileSizeBytes: job?.fileSizeBytes ?? 0,
                progress: slot.progress,
                startedAt: slot.startedAt,
                nowMs: nowTick,
                baselineBps,
                tracker: trackerSnapshot.get(slot.jobId!),
              });

              return (
                <div
                  key={slot.slotIndex}
                  className={`sn-stagger-${Math.min(slot.slotIndex, 7)} px-4 py-3.5 sm:px-5 sm:py-4`}
                >
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="shrink-0 font-mono text-xs font-semibold text-[#2563EB] tabular-nums dark:text-[#60A5FA]">
                          Slot {slot.slotIndex + 1}
                        </span>
                        <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
                          ·
                        </span>
                        <p className="truncate text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                          {slot.fileName}
                        </p>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                        <span className="inline-flex items-center gap-1.5 font-medium text-[#2563EB] dark:text-[#60A5FA]">
                          <AudioEqualizer bars={3} size="xs" tone="accent" />
                          {statusLabel(slot.status === 'idle' ? 'queued' : slot.status)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{slot.senderName ?? 'Local Upload'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{slot.model}</span>
                        {job && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatBytes(job.fileSizeBytes)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {job.requestedFormats.map((f) => FORMAT_META[f].shortLabel).join(', ')}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-[#334155] tabular-nums dark:text-[#CBD5E1]">
                          {etaEstimate.formattedSpeed}
                        </span>
                        {slot.attemptCount > 1 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono font-medium text-[#D97706] tabular-nums dark:text-[#FBBF24]">
                              Attempt {slot.attemptCount}/{slot.maxAttempts}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center justify-between gap-3 sm:justify-end">
                      <div className="text-left font-mono tabular-nums sm:text-right">
                        <p className="text-sm font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                          {slot.progress}%
                        </p>
                        <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          Elapsed {formatDuration(elapsedSec)} · ETR{' '}
                          <span className="font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                            {etaEstimate.formattedEta}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCancelById(slot.jobId!, slot.fileName ?? 'job')}
                        disabled={busyId === slot.jobId}
                        className="inline-flex min-h-[36px] items-center gap-1 whitespace-nowrap rounded-md border border-[#FECACA] bg-[#FFFFFF] px-3 py-1.5 text-[11px] font-medium text-[#DC2626] transition-colors hover:bg-[#FEF2F2] disabled:opacity-40 sm:min-h-0 sm:px-2.5 dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]"
                      >
                        <Square className="h-2.5 w-2.5 fill-current" />
                        Cancel
                      </button>
                    </div>
                  </div>

                  <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
                    <div
                      className="sn-progress-bar h-full rounded-full bg-[#2563EB] transition-[width] duration-300 ease-out dark:bg-[#3B82F6]"
                      style={{ width: `${slot.progress}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <p className="min-w-0 break-words text-[#475569] dark:text-[#CBD5E1]">
                      {slot.stageDetail}
                    </p>
                    <span className="shrink-0 font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                      Est. remaining {etaEstimate.formattedEta}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <JobStatusDonut jobs={jobs} reducedMotion={reducedMotion} />
      </div>

      {/* Queue Management Section (Stacked Cards on Mobile, Dense Table on Tablet & Desktop) */}
      <section className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-4 py-3.5 sm:px-5 dark:border-[#1E293B]">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Pending Queue ({queuedJobs.length} / {maxQueueDepth})
            </h2>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Per-chat fair round-robin scheduling with exponential-backoff retries
            </p>
          </div>
          <button
            type="button"
            onClick={handleTogglePause}
            disabled={queueBusy || !settings}
            className="sn-btn-press inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
          >
            {settings?.queuePaused ? (
              <>
                <Play className="h-3.5 w-3.5 text-[#16A34A] dark:text-[#4ADE80]" />
                Resume Queue
              </>
            ) : (
              <>
                <Pause className="h-3.5 w-3.5 text-[#D97706] dark:text-[#FBBF24]" />
                Pause Queue
              </>
            )}
          </button>
        </div>

        {queuedJobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-4 py-9 text-center sm:px-6">
            <PipMascot
              mood={activeJobs.length > 0 ? 'working' : 'sleepy'}
              size="md"
              className="mb-2"
            />
            <p className="text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
              Pending queue is empty
            </p>
            <p className="mt-1 max-w-md text-xs text-[#64748B] dark:text-[#94A3B8]">
              Incoming Telegram videos and local uploads will be scheduled fairly across active worker slots.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Stacked Queue Cards (< 768px) */}
            <div className="divide-y divide-[#E2E8F0] md:hidden dark:divide-[#1E293B]">
              {queuedJobs.map((job, idx) => {
                const retryWaitSec = job.nextRetryAt
                  ? Math.max(0, Math.ceil((Date.parse(job.nextRetryAt) - nowTick) / 1000))
                  : 0;
                return (
                  <div
                    key={job.id}
                    className={`${idx < 8 ? `sn-stagger-${idx} ` : ''}space-y-2.5 px-4 py-3.5 text-xs`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                          <span className="mr-1.5 font-mono text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                            #{idx + 1}
                          </span>
                          {job.fileName}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {job.source === 'telegram' ? job.senderName : 'Local Upload'} · Queued{' '}
                          {formatRelativeTime(job.createdAt)}
                          {job.priority > 0 ? ' · High priority' : ''}
                        </p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-[#475569] tabular-nums dark:text-[#CBD5E1]">
                        {formatBytes(job.fileSizeBytes)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#475569] dark:text-[#CBD5E1]">
                      <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                        {job.model}
                      </span>
                      <span className="text-[#CBD5E1] dark:text-[#334155]">·</span>
                      <span>
                        {job.requestedFormats.map((f) => FORMAT_META[f].shortLabel).join(', ')}
                      </span>
                      <span className="text-[#CBD5E1] dark:text-[#334155]">·</span>
                      {retryWaitSec > 0 ? (
                        <span className="font-mono font-medium text-[#D97706] tabular-nums dark:text-[#FBBF24]">
                          Retry {job.attemptCount + 1}/{job.maxAttempts} in {retryWaitSec}s
                        </span>
                      ) : job.attemptCount > 0 ? (
                        <span className="font-mono text-[#D97706] tabular-nums dark:text-[#FBBF24]">
                          Retry {job.attemptCount + 1}/{job.maxAttempts} ready
                        </span>
                      ) : (
                        <span className="text-[#64748B] dark:text-[#94A3B8]">Fair queue</span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleReorder(job, 'up')}
                          disabled={idx === 0 || busyId === job.id}
                          aria-label={`Move ${job.fileName} up`}
                          title="Move up"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                        >
                          <ChevronUp className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReorder(job, 'down')}
                          disabled={idx === queuedJobs.length - 1 || busyId === job.id}
                          aria-label={`Move ${job.fileName} down`}
                          title="Move down"
                          className="inline-flex h-9 w-9 items-center justify-center rounded-md border border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReorder(job, 'toggle_priority')}
                          disabled={busyId === job.id}
                          aria-label={
                            job.priority > 0
                              ? `Remove high priority from ${job.fileName}`
                              : `Mark ${job.fileName} high priority`
                          }
                          title={job.priority > 0 ? 'Remove high priority' : 'Mark high priority'}
                          className={`inline-flex h-9 w-9 items-center justify-center rounded-md border transition-colors disabled:opacity-40 ${
                            job.priority > 0
                              ? 'border-[#F59E0B] bg-[#FEF3C7] text-[#B45309] hover:bg-[#FDE68A] dark:border-[#D97706] dark:bg-[#451A03]/70 dark:text-[#FBBF24] dark:hover:bg-[#78350F]/60'
                              : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#334155] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:bg-[#334155]'
                          }`}
                        >
                          <Flag className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      {(idx > 1 || retryWaitSec > 0) && (
                        <button
                          type="button"
                          onClick={() => handlePrioritize(job)}
                          disabled={busyId === job.id}
                          className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                          {retryWaitSec > 0 ? 'Run Now' : 'Top'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCancelById(job.id, job.fileName)}
                        disabled={busyId === job.id}
                        className="inline-flex min-h-[36px] flex-1 items-center justify-center rounded-md border border-[#FECACA] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#DC2626] transition-colors hover:bg-[#FEF2F2] disabled:opacity-40 dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Tablet & Desktop Table (>= 768px) */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[#64748B] dark:border-[#1E293B] dark:bg-[#1E293B]/60 dark:text-[#94A3B8]">
                    <th className="px-5 py-2.5 font-medium">#</th>
                    <th className="px-4 py-2.5 font-medium">Media File</th>
                    <th className="px-4 py-2.5 font-medium">Source</th>
                    <th className="px-4 py-2.5 font-medium">Model &amp; Outputs</th>
                    <th className="px-4 py-2.5 font-medium">Schedule</th>
                    <th className="px-4 py-2.5 text-right font-medium">Size</th>
                    <th className="px-5 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
                  {queuedJobs.map((job, idx) => {
                    const retryWaitSec = job.nextRetryAt
                      ? Math.max(0, Math.ceil((Date.parse(job.nextRetryAt) - nowTick) / 1000))
                      : 0;
                    return (
                      <tr
                        key={job.id}
                        className={`${idx < 8 ? `sn-stagger-${idx} ` : ''}transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/40`}
                      >
                        <td className="px-5 py-2.5 font-mono text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                          {idx + 1}
                        </td>
                        <td className="max-w-[230px] px-4 py-2.5">
                          <p className="truncate font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                            {job.fileName}
                          </p>
                          <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            Queued {formatRelativeTime(job.createdAt)}
                            {job.priority > 0 ? ' · High priority' : ''}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-[#475569] dark:text-[#CBD5E1]">
                          {job.source === 'telegram' ? job.senderName : 'Local Upload'}
                        </td>
                        <td className="px-4 py-2.5 text-[#475569] dark:text-[#CBD5E1]">
                          <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                            {job.model}
                          </span>
                          <span className="mx-1.5 text-[#CBD5E1] dark:text-[#334155]">·</span>
                          <span>
                            {job.requestedFormats.map((f) => FORMAT_META[f].shortLabel).join(', ')}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          {retryWaitSec > 0 ? (
                            <span className="font-mono font-medium text-[#D97706] tabular-nums dark:text-[#FBBF24]">
                              Retry {job.attemptCount + 1}/{job.maxAttempts} in {retryWaitSec}s
                            </span>
                          ) : job.attemptCount > 0 ? (
                            <span className="font-mono text-[#D97706] tabular-nums dark:text-[#FBBF24]">
                              Retry {job.attemptCount + 1}/{job.maxAttempts} ready
                            </span>
                          ) : (
                            <span className="text-[#64748B] dark:text-[#94A3B8]">Fair queue</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-[#475569] tabular-nums dark:text-[#CBD5E1]">
                          {formatBytes(job.fileSizeBytes)}
                        </td>
                        <td className="whitespace-nowrap px-5 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleReorder(job, 'up')}
                              disabled={idx === 0 || busyId === job.id}
                              aria-label={`Move ${job.fileName} up`}
                              title="Move up"
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                            >
                              <ChevronUp className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReorder(job, 'down')}
                              disabled={idx === queuedJobs.length - 1 || busyId === job.id}
                              aria-label={`Move ${job.fileName} down`}
                              title="Move down"
                              className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                            >
                              <ChevronDown className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleReorder(job, 'toggle_priority')}
                              disabled={busyId === job.id}
                              aria-label={
                                job.priority > 0
                                  ? `Remove high priority from ${job.fileName}`
                                  : `Mark ${job.fileName} high priority`
                              }
                              title={job.priority > 0 ? 'Remove high priority' : 'Mark high priority'}
                              className={`inline-flex h-7 w-7 items-center justify-center rounded border transition-colors disabled:opacity-40 ${
                                job.priority > 0
                                  ? 'border-[#F59E0B] bg-[#FEF3C7] text-[#B45309] hover:bg-[#FDE68A] dark:border-[#D97706] dark:bg-[#451A03]/70 dark:text-[#FBBF24] dark:hover:bg-[#78350F]/60'
                                  : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#64748B] hover:bg-[#F1F5F9] hover:text-[#334155] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:bg-[#334155]'
                              }`}
                            >
                              <Flag className="h-3 w-3" />
                            </button>
                            {(idx > 1 || retryWaitSec > 0) && (
                              <button
                                type="button"
                                onClick={() => handlePrioritize(job)}
                                disabled={busyId === job.id}
                                className="inline-flex h-7 items-center gap-1 rounded border border-[#CBD5E1] bg-[#FFFFFF] px-2 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#F1F5F9] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                              >
                                <ArrowUp className="h-3 w-3" />
                                {retryWaitSec > 0 ? 'Run Now' : 'Top'}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleCancelById(job.id, job.fileName)}
                              disabled={busyId === job.id}
                              className="h-7 rounded border border-[#FECACA] bg-[#FFFFFF] px-2.5 text-[11px] font-medium text-[#DC2626] transition-colors hover:bg-[#FEF2F2] disabled:opacity-40 dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]"
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Recently Completed Quick Access */}
      {recentCompleted.length > 0 && (
        <section className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="border-b border-[#E2E8F0] px-4 py-3.5 sm:px-5 dark:border-[#1E293B]">
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Recently Completed
            </h2>
          </div>
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
            {recentCompleted.map((job, idx) => (
              <div
                key={job.id}
                className={`${idx < 8 ? `sn-stagger-${idx} ` : ''}flex flex-col justify-between gap-2.5 px-4 py-3 transition-all duration-150 hover:bg-[#F8FAFC] sm:flex-row sm:items-center sm:gap-3 sm:px-5 dark:hover:bg-[#1E293B]/40`}
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    {job.fileName}
                  </p>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    <span className="font-medium text-[#16A34A] dark:text-[#4ADE80]">
                      Completed
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{job.segmentCount} cues</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{job.model}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {job.processingMs ? `${(job.processingMs / 1000).toFixed(1)}s` : '—'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeTime(job.completedAt)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onInspectJob(job.id)}
                  className="sn-btn-press inline-flex min-h-[38px] items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
                >
                  <Eye className="h-3.5 w-3.5 text-[#475569] dark:text-[#94A3B8]" />
                  Inspect Subtitles
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
