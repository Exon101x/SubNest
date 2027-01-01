import {
  Activity,
  ArrowRight,
  Clock,
  Cpu,
  History,
  MessageSquare,
  Palette,
  Settings2,
  Upload,
} from 'lucide-react';
import type {
  BotSettings,
  BotStatus,
  JobRecord,
  SystemDiagnostics,
} from '../shared/types.ts';
import {
  formatDuration,
  formatRelativeTime,
  isActiveJobStatus,
  statusLabel,
  statusTextColor,
} from '../lib/formatters.ts';
import { isTinyAsrModelId } from '../shared/whisperModels.ts';
import { AudioEqualizer } from './AudioEqualizer.tsx';
import { PipMascot } from './PipMascot.tsx';

export type HomeNavTarget = 'queue' | 'history' | 'style' | 'setup' | 'logs';

interface HomeViewProps {
  jobs: JobRecord[];
  settings: BotSettings | null;
  botStatus: BotStatus | null;
  diagnostics: SystemDiagnostics | null;
  wsConnected: boolean;
  onNavigate: (tab: HomeNavTarget) => void;
  onOpenUpload: () => void;
  onInspectJob: (jobId: string) => void;
}

export function HomeView({
  jobs,
  settings,
  botStatus,
  diagnostics,
  wsConnected,
  onNavigate,
  onOpenUpload,
  onInspectJob,
}: HomeViewProps) {
  const activeJobs = jobs.filter((j) => isActiveJobStatus(j.status));
  const queuedJobs = jobs.filter((j) => j.status === 'queued');
  const completedCount = jobs.filter((j) => j.status === 'completed').length;
  const recentJobs = jobs.slice(0, 4);

  const defaultModelId = settings?.defaultModel ?? 'small';
  const modelStatus = diagnostics?.models?.find((m) => m.id === defaultModelId);
  const modelLabel = modelStatus?.shortLabel ?? defaultModelId;
  const enginePrefix =
    modelStatus?.engine === 'tinyasr' || isTinyAsrModelId(defaultModelId) ? 'tinyasr' : 'whisper';
  const modelLoaded = Boolean(modelStatus?.loaded || modelStatus?.inUse);

  const botRunning = Boolean(botStatus?.running);
  const botConfigured = Boolean(botStatus?.tokenConfigured);
  const botStateText = botRunning
    ? 'Running'
    : botConfigured
      ? 'Standby'
      : 'Not configured';
  const botSubText = botStatus?.username
    ? `@${botStatus.username}`
    : botConfigured
      ? 'Token saved'
      : 'Add bot token';

  const heroMascotMood = activeJobs.length > 0 ? 'working' : queuedJobs.length > 0 ? 'listening' : 'idle';
  const sampleCaption =
    activeJobs.length > 0
      ? `Transcribing ${activeJobs[0].fileName}`
      : '“Local Whisper captions stay on your machine.”';

  return (
    <div className="space-y-6 pb-4">
      {/* Editorial Hero Band */}
      <section className="sn-stagger-0 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
        <div className="grid grid-cols-1 lg:grid-cols-12">
          {/* Primary Proposition */}
          <div className="flex flex-col justify-between p-6 sm:p-8 lg:col-span-7 lg:p-10">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#2563EB] dark:text-[#60A5FA]">
                On-Device Whisper · FFmpeg · Telegram
              </p>
              <h2 className="mt-3 font-display text-[clamp(1.85rem,3.4vw,2.65rem)] font-bold leading-[1.12] tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
                Subtitles generated on your own hardware.
              </h2>
              <p className="mt-3.5 max-w-xl text-sm leading-relaxed text-[#475569] sm:text-[15px] dark:text-[#94A3B8]">
                Upload video or audio directly, or forward clips to your Telegram bot.
                SubNest runs Whisper ONNX and FFmpeg locally to render timed SRT, ASS, VTT,
                and burned-in captions with zero cloud transcription APIs.
              </p>
            </div>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onOpenUpload}
                className="sn-btn-press inline-flex h-10 items-center gap-2 whitespace-nowrap rounded-md bg-[#0F172A] px-4 text-sm font-medium text-white hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
              >
                <Upload className="h-4 w-4" />
                Upload Media
              </button>
              <button
                type="button"
                onClick={() => onNavigate('queue')}
                className="sn-btn-press inline-flex h-10 items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-4 text-sm font-medium text-[#334155] hover:border-[#94A3B8] hover:text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:text-[#F8FAFC]"
              >
                Open Queue &amp; Monitor
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Live Caption & Pip Showcase */}
          <div className="flex flex-col justify-between border-t border-[#E2E8F0] bg-[#F8FAFC] p-6 sm:p-8 lg:col-span-5 lg:border-l lg:border-t-0 dark:border-[#1E293B] dark:bg-[#0B1120]">
            <div className="flex items-center justify-between text-xs text-[#64748B] dark:text-[#94A3B8]">
              <span className="font-mono font-medium text-[#334155] dark:text-[#CBD5E1]">
                {enginePrefix}/{modelLabel}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    wsConnected
                      ? 'bg-[#16A34A] dark:bg-[#4ADE80]'
                      : 'bg-[#D97706] dark:bg-[#FBBF24]'
                  }`}
                />
                {wsConnected ? 'Console live' : 'Reconnecting'}
              </span>
            </div>

            <div className="my-6 flex flex-col items-center text-center">
              <PipMascot
                mood={heroMascotMood}
                size="lg"
                decorative={false}
                label="Pip mascot ready to transcribe"
              />
              <div className="mt-4 w-full max-w-sm rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3 text-left dark:border-[#1E293B] dark:bg-[#0F172A]">
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                  <span>00:00:04.200</span>
                  <AudioEqualizer
                    bars={5}
                    size="xs"
                    tone={activeJobs.length > 0 ? 'accent' : 'neutral'}
                  />
                </div>
                <p className="mt-1.5 truncate text-xs font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                  {sampleCaption}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-[#E2E8F0] pt-3 text-[11px] text-[#64748B] tabular-nums dark:border-[#1E293B] dark:text-[#94A3B8]">
              <span>Output formats</span>
              <span className="font-mono text-[#334155] dark:text-[#CBD5E1]">
                SRT · ASS · VTT · MP4
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Live Workspace Snapshot Strip (100% real data) */}
      <section
        aria-label="Workspace summary"
        className="sn-stagger-1 grid grid-cols-2 divide-y divide-[#E2E8F0] overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] lg:grid-cols-4 lg:divide-x lg:divide-y-0 dark:divide-[#1E293B] dark:border-[#1E293B] dark:bg-[#0F172A]"
      >
        <button
          type="button"
          onClick={() => onNavigate('queue')}
          className="flex flex-col items-start gap-1 p-5 text-left transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60"
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            <Activity className="h-3.5 w-3.5" />
            Active &amp; Queued
          </span>
          <span className="font-display text-2xl font-bold tracking-tight text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
            {activeJobs.length + queuedJobs.length}
          </span>
          <span className="text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
            {activeJobs.length} running · {queuedJobs.length} waiting
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('history')}
          className="flex flex-col items-start gap-1 border-l border-[#E2E8F0] p-5 text-left transition-colors hover:bg-[#F8FAFC] lg:border-l-0 dark:border-[#1E293B] dark:hover:bg-[#1E293B]/60"
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            <History className="h-3.5 w-3.5" />
            Completed Jobs
          </span>
          <span className="font-display text-2xl font-bold tracking-tight text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
            {completedCount}
          </span>
          <span className="text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
            {jobs.length} total recorded
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('setup')}
          className="flex flex-col items-start gap-1 p-5 text-left transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60"
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            <Cpu className="h-3.5 w-3.5" />
            Default Model
          </span>
          <span className="font-display text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
            {modelLabel}
          </span>
          <span
            className={`text-xs ${
              modelLoaded
                ? 'text-[#16A34A] dark:text-[#4ADE80]'
                : 'text-[#64748B] dark:text-[#94A3B8]'
            }`}
          >
            {modelLoaded ? 'Loaded in memory' : 'Loads on first job'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('setup')}
          className="flex flex-col items-start gap-1 border-l border-[#E2E8F0] p-5 text-left transition-colors hover:bg-[#F8FAFC] lg:border-l-0 dark:border-[#1E293B] dark:hover:bg-[#1E293B]/60"
        >
          <span className="inline-flex items-center gap-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            <MessageSquare className="h-3.5 w-3.5" />
            Telegram Bot
          </span>
          <span className="font-display text-xl font-bold tracking-tight text-[#0F172A] dark:text-[#F8FAFC]">
            {botStateText}
          </span>
          <span className="truncate text-xs text-[#64748B] dark:text-[#94A3B8]">
            {botSubText}
          </span>
        </button>
      </section>

      {/* Asymmetric Capabilities Bento Grid */}
      <section aria-label="Core capabilities" className="sn-stagger-2 grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="sn-card-hover flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 lg:col-span-2 dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                01
              </span>
              <Cpu className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" aria-hidden="true" />
            </div>
            <h3 className="mt-3 font-display text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Local Whisper ONNX Transcription
            </h3>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Switch cleanly between Tiny, Base, Small, Medium, Large, or custom quantized
              weights with live download and memory load indicators. Supply a custom vocabulary
              prompt for domain jargon, proper nouns, and multilingual clips.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('setup')}
            className="mt-5 inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-[#2563EB] transition-colors hover:text-[#1D4ED8] dark:text-[#60A5FA] dark:hover:text-[#93C5FD]"
          >
            Configure Whisper Engine
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="sn-card-hover flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                02
              </span>
              <Palette className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" aria-hidden="true" />
            </div>
            <h3 className="mt-3 font-display text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Subtitle Style Studio
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Preview creator caption presets, safe-zone overlays, highlight colors, and
              typography before burning MP4s or exporting styled ASS tracks.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('style')}
            className="mt-5 inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-[#2563EB] transition-colors hover:text-[#1D4ED8] dark:text-[#60A5FA] dark:hover:text-[#93C5FD]"
          >
            Open Style Studio
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="sn-card-hover flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                03
              </span>
              <Settings2 className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" aria-hidden="true" />
            </div>
            <h3 className="mt-3 font-display text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Telegram Bot Ingest
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Forward videos, audio files, or voice notes straight to your bot and get timed
              subtitle files delivered back in the same thread.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('setup')}
            className="mt-5 inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-[#2563EB] transition-colors hover:text-[#1D4ED8] dark:text-[#60A5FA] dark:hover:text-[#93C5FD]"
          >
            Manage Bot Setup
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="sn-card-hover flex flex-col justify-between rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] p-6 lg:col-span-2 dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div>
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-semibold text-[#2563EB] dark:text-[#60A5FA]">
                04
              </span>
              <Clock className="h-4 w-4 text-[#64748B] dark:text-[#94A3B8]" aria-hidden="true" />
            </div>
            <h3 className="mt-3 font-display text-lg font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Cue Editor &amp; Multi-Format Archive
            </h3>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              Inspect every finished transcript against synced playback, edit individual
              timestamps and lines with keyboard shortcuts, re-run any job with a larger
              model, and download SRT, VTT, ASS, TXT, JSON, or burned-in video.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="mt-5 inline-flex w-fit items-center gap-1.5 text-xs font-semibold text-[#2563EB] transition-colors hover:text-[#1D4ED8] dark:text-[#60A5FA] dark:hover:text-[#93C5FD]"
          >
            Browse Job History
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </section>

      {/* Recent Jobs Quick Access */}
      <section className="sn-stagger-3 overflow-hidden rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
        <div className="flex items-center justify-between border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#1E293B]">
          <div>
            <h3 className="font-display text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Recent Jobs
            </h3>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              Open any item to inspect cues, retry, or download outputs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-[#2563EB] hover:text-[#1D4ED8] dark:text-[#60A5FA] dark:hover:text-[#93C5FD]"
          >
            View all
            <ArrowRight className="h-3 w-3" />
          </button>
        </div>

        {recentJobs.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-10 text-center">
            <PipMascot mood="idle" size="md" />
            <p className="mt-3 text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
              No transcriptions yet
            </p>
            <p className="mt-1 max-w-md text-xs text-[#64748B] dark:text-[#94A3B8]">
              Upload a video or audio file—or forward a clip to your Telegram bot—to start
              generating local subtitles.
            </p>
            <button
              type="button"
              onClick={onOpenUpload}
              className="sn-btn-press mt-4 inline-flex h-9 items-center gap-1.5 rounded-md bg-[#0F172A] px-3.5 text-xs font-medium text-white hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
            >
              <Upload className="h-3.5 w-3.5" />
              Upload First Media
            </button>
          </div>
        ) : (
          <div className="divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
            {recentJobs.map((job) => (
              <button
                key={job.id}
                type="button"
                onClick={() => onInspectJob(job.id)}
                className="flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition-colors hover:bg-[#F8FAFC] dark:hover:bg-[#1E293B]/60"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-[#0F172A] dark:text-[#F1F5F9]">
                    {job.fileName}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                    <span className="font-mono">{job.model}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatDuration(job.durationSec)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRelativeTime(job.createdAt)}</span>
                  </p>
                </div>
                <span
                  className={`shrink-0 text-xs font-medium ${statusTextColor(job.status)}`}
                >
                  {statusLabel(job.status)}
                </span>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Quiet 3-Step Workflow Strip */}
      <section
        aria-label="How SubNest works"
        className="sn-stagger-4 grid grid-cols-1 divide-y divide-[#E2E8F0] rounded-xl border border-[#E2E8F0] bg-[#FFFFFF] sm:grid-cols-3 sm:divide-x sm:divide-y-0 dark:divide-[#1E293B] dark:border-[#1E293B] dark:bg-[#0F172A]"
      >
        {[
          {
            step: 'Step 1',
            title: 'Drop or forward media',
            body: 'Upload MP4, MP3, WAV, or existing SRT/VTT files, or message your Telegram bot.',
          },
          {
            step: 'Step 2',
            title: 'Whisper transcribes locally',
            body: 'Audio extracts via FFmpeg and runs through your chosen on-device ONNX model.',
          },
          {
            step: 'Step 3',
            title: 'Edit cues & export',
            body: 'Polish lines, apply creator caption styling, and download or burn into video.',
          },
        ].map((item) => (
          <div key={item.step} className="p-5">
            <span className="font-mono text-[11px] font-medium uppercase tracking-wider text-[#64748B] dark:text-[#94A3B8]">
              {item.step}
            </span>
            <p className="mt-1.5 text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              {item.title}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#475569] dark:text-[#94A3B8]">
              {item.body}
            </p>
          </div>
        ))}
      </section>
    </div>
  );
}
