import { AlertTriangle } from 'lucide-react';
import type { BotSettings, SystemDiagnostics } from '../shared/types.ts';
import { LOAD_WARNING_THRESHOLD_PCT } from '../lib/etrEstimator.ts';

interface EngineLoadBarProps {
  diagnostics: SystemDiagnostics | null;
  settings: BotSettings | null;
}

export function EngineLoadBar({ diagnostics, settings }: EngineLoadBarProps) {
  if (!diagnostics) return null;

  const cpuPct = diagnostics.cpuUsagePct ?? 0;
  const memPct = diagnostics.hostMemoryUsedPct ?? 0;
  const guardThreshold = settings?.memoryGuardThresholdPct ?? 85;

  const cpuWarning = cpuPct > LOAD_WARNING_THRESHOLD_PCT;
  const memWarning = memPct > LOAD_WARNING_THRESHOLD_PCT;

  const cpuBarColor =
    cpuPct >= 93 ? 'bg-[#DC2626]' : cpuWarning ? 'bg-[#D97706]' : 'bg-[#0F172A]';
  const memBarColor =
    diagnostics.memoryGuardActive || memPct >= 93
      ? 'bg-[#DC2626]'
      : memWarning
        ? 'bg-[#D97706]'
        : 'bg-[#2563EB]';

  const stages = diagnostics.stageCounts;

  return (
    <section
      aria-label="Engine CPU, memory, and stage pipeline load"
      className="grid grid-cols-1 divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x"
    >
      {/* CPU Load */}
      <div className={`px-5 py-3.5 transition-colors ${cpuWarning ? 'bg-[#FFFBEB]' : ''}`}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
            Host CPU Load
            {cpuWarning && (
              <span className="inline-flex items-center gap-1 font-semibold text-[#B45309]">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                Warning
              </span>
            )}
          </span>
          <span
            className={`font-mono text-xs font-semibold tabular-nums ${
              cpuWarning ? 'text-[#B45309]' : 'text-[#0F172A]'
            }`}
          >
            {cpuPct}%
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
          <div
            className={`h-full transition-[width] duration-300 ${cpuBarColor}`}
            style={{ width: `${Math.min(100, Math.max(2, cpuPct))}%` }}
          />
        </div>
        <p className="mt-1.5 font-mono text-[11px] text-[#64748B] tabular-nums">
          {diagnostics.cpuCount} {diagnostics.cpuCount === 1 ? 'core' : 'cores'} · Warn &gt;{LOAD_WARNING_THRESHOLD_PCT}%
        </p>
      </div>

      {/* Host & Process Memory */}
      <div
        className={`border-t border-[#E2E8F0] px-5 py-3.5 transition-colors sm:border-l sm:border-t-0 lg:border-l ${
          memWarning ? 'bg-[#FFFBEB]' : ''
        }`}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B]">
            Host Memory
            {memWarning && (
              <span className="inline-flex items-center gap-1 font-semibold text-[#B45309]">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                Warning
              </span>
            )}
          </span>
          <span
            className={`font-mono text-xs font-semibold tabular-nums ${
              memWarning ? 'text-[#B45309]' : 'text-[#0F172A]'
            }`}
          >
            {memPct}%
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]">
          <div
            className={`h-full transition-[width] duration-300 ${memBarColor}`}
            style={{ width: `${Math.min(100, Math.max(2, memPct))}%` }}
          />
        </div>
        <p className="mt-1.5 font-mono text-[11px] text-[#64748B] tabular-nums">
          RSS {diagnostics.memoryUsageMb} MB · Free {diagnostics.hostMemoryFreeMb} MB
        </p>
      </div>

      {/* Stage Pipelines */}
      <div className="border-t border-[#E2E8F0] px-5 py-3.5 lg:border-t-0">
        <span className="text-xs font-medium text-[#64748B]">Pipeline Stages</span>
        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-[#0F172A] tabular-nums">
          <span>
            FFmpeg{' '}
            <span className={stages.ffmpegActive > 0 ? 'font-semibold text-[#2563EB]' : 'text-[#64748B]'}>
              {stages.ffmpegActive}/{stages.ffmpegLimit}
            </span>
          </span>
          <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
          <span>
            Whisper{' '}
            <span className={stages.whisperActive > 0 ? 'font-semibold text-[#2563EB]' : 'text-[#64748B]'}>
              {stages.whisperActive}/{stages.whisperLimit}
            </span>
          </span>
          <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
          <span>
            Send{' '}
            <span className={stages.deliveryActive > 0 ? 'font-semibold text-[#2563EB]' : 'text-[#64748B]'}>
              {stages.deliveryActive}/{stages.deliveryLimit}
            </span>
          </span>
        </div>
        <p className="mt-1.5 text-[11px] text-[#64748B]">
          Overlapped I/O, ONNX compute, and delivery
        </p>
      </div>

      {/* Memory Guard */}
      <div className="border-t border-[#E2E8F0] px-5 py-3.5 sm:border-l lg:border-t-0">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-[#64748B]">Memory Guard</span>
          <span
            className={`text-xs font-semibold ${
              diagnostics.memoryGuardActive ? 'text-[#D97706]' : 'text-[#16A34A]'
            }`}
          >
            {diagnostics.memoryGuardActive ? 'Throttling' : 'Nominal'}
          </span>
        </div>
        <p className="mt-2 font-mono text-xs text-[#0F172A] tabular-nums">
          {diagnostics.activeWorkers} / {diagnostics.maxWorkers} worker slots active
        </p>
        <p className="mt-1.5 font-mono text-[11px] text-[#64748B] tabular-nums">
          Throttle ceiling {guardThreshold}% host RAM
        </p>
      </div>
    </section>
  );
}
