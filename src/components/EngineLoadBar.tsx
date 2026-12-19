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
    cpuPct >= 93
      ? 'bg-[#DC2626] dark:bg-[#EF4444]'
      : cpuWarning
        ? 'bg-[#D97706] dark:bg-[#F59E0B]'
        : 'bg-[#0F172A] dark:bg-[#E2E8F0]';
  const memBarColor =
    diagnostics.memoryGuardActive || memPct >= 93
      ? 'bg-[#DC2626] dark:bg-[#EF4444]'
      : memWarning
        ? 'bg-[#D97706] dark:bg-[#F59E0B]'
        : 'bg-[#2563EB] dark:bg-[#3B82F6]';

  const stages = diagnostics.stageCounts;

  return (
    <section
      aria-label="Engine CPU, memory, and stage pipeline load"
      className="grid grid-cols-1 divide-y divide-[#E2E8F0] rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x dark:divide-[#1E293B] dark:border-[#1E293B] dark:bg-[#0F172A]"
    >
      {/* CPU Load */}
      <div
        className={`px-4 py-3.5 sm:px-5 transition-colors ${
          cpuWarning ? 'bg-[#FFFBEB] dark:bg-[#451A03]/40' : ''
        }`}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            Host CPU Load
            {cpuWarning && (
              <span className="sn-warning-pulse inline-flex items-center gap-1 font-semibold text-[#B45309] dark:text-[#FBBF24]">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                Warning
              </span>
            )}
          </span>
          <span
            key={cpuPct}
            className={`sn-number-pop font-mono text-xs font-semibold tabular-nums ${
              cpuWarning
                ? 'text-[#B45309] dark:text-[#FBBF24]'
                : 'text-[#0F172A] dark:text-[#F8FAFC]'
            }`}
          >
            {cpuPct}%
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
          <div
            className={`${cpuPct > 0 ? 'sn-progress-bar ' : ''}h-full rounded-full transition-[width] duration-500 ease-out ${cpuBarColor}`}
            style={{ width: `${Math.min(100, Math.max(2, cpuPct))}%` }}
          />
        </div>
        <p className="mt-1.5 font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
          {diagnostics.cpuCount} {diagnostics.cpuCount === 1 ? 'core' : 'cores'} · Warn &gt;{LOAD_WARNING_THRESHOLD_PCT}%
        </p>
      </div>

      {/* Host & Process Memory */}
      <div
        className={`border-t border-[#E2E8F0] px-4 py-3.5 sm:px-5 transition-colors sm:border-l sm:border-t-0 lg:border-l dark:border-[#1E293B] ${
          memWarning ? 'bg-[#FFFBEB] dark:bg-[#451A03]/40' : ''
        }`}
      >
        <div className="flex items-baseline justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            Host Memory
            {memWarning && (
              <span className="sn-warning-pulse inline-flex items-center gap-1 font-semibold text-[#B45309] dark:text-[#FBBF24]">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                Warning
              </span>
            )}
          </span>
          <span
            key={memPct}
            className={`sn-number-pop font-mono text-xs font-semibold tabular-nums ${
              memWarning
                ? 'text-[#B45309] dark:text-[#FBBF24]'
                : 'text-[#0F172A] dark:text-[#F8FAFC]'
            }`}
          >
            {memPct}%
          </span>
        </div>
        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
          <div
            className={`${memPct > 0 ? 'sn-progress-bar ' : ''}h-full rounded-full transition-[width] duration-500 ease-out ${memBarColor}`}
            style={{ width: `${Math.min(100, Math.max(2, memPct))}%` }}
          />
        </div>
        <p className="mt-1.5 font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
          RSS {diagnostics.memoryUsageMb} MB · Free {diagnostics.hostMemoryFreeMb} MB
        </p>
      </div>

      {/* Stage Pipelines */}
      <div className="border-t border-[#E2E8F0] px-4 py-3.5 sm:px-5 lg:border-t-0 dark:border-[#1E293B]">
        <span className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
          Pipeline Stages
        </span>
        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 font-mono text-xs text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
          <span className="inline-flex items-center gap-1.5">
            {stages.ffmpegActive > 0 && (
              <span
                className="sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current text-[#2563EB] dark:text-[#60A5FA]"
                aria-hidden="true"
              />
            )}
            <span>
              FFmpeg{' '}
              <span
                className={
                  stages.ffmpegActive > 0
                    ? 'font-semibold text-[#2563EB] dark:text-[#60A5FA]'
                    : 'text-[#64748B] dark:text-[#94A3B8]'
                }
              >
                {stages.ffmpegActive}/{stages.ffmpegLimit}
              </span>
            </span>
          </span>
          <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5">
            {stages.whisperActive > 0 && (
              <span
                className="sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current text-[#2563EB] dark:text-[#60A5FA]"
                aria-hidden="true"
              />
            )}
            <span>
              Whisper{' '}
              <span
                className={
                  stages.whisperActive > 0
                    ? 'font-semibold text-[#2563EB] dark:text-[#60A5FA]'
                    : 'text-[#64748B] dark:text-[#94A3B8]'
                }
              >
                {stages.whisperActive}/{stages.whisperLimit}
              </span>
            </span>
          </span>
          <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
            ·
          </span>
          <span className="inline-flex items-center gap-1.5">
            {stages.deliveryActive > 0 && (
              <span
                className="sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current text-[#2563EB] dark:text-[#60A5FA]"
                aria-hidden="true"
              />
            )}
            <span>
              Send{' '}
              <span
                className={
                  stages.deliveryActive > 0
                    ? 'font-semibold text-[#2563EB] dark:text-[#60A5FA]'
                    : 'text-[#64748B] dark:text-[#94A3B8]'
                }
              >
                {stages.deliveryActive}/{stages.deliveryLimit}
              </span>
            </span>
          </span>
        </div>
        <p className="mt-1.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
          Overlapped I/O, ONNX compute, and delivery
        </p>
      </div>

      {/* Memory Guard */}
      <div className="border-t border-[#E2E8F0] px-4 py-3.5 sm:px-5 sm:border-l lg:border-t-0 dark:border-[#1E293B]">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
            Memory Guard
          </span>
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-semibold ${
              diagnostics.memoryGuardActive
                ? 'sn-warning-pulse text-[#D97706] dark:text-[#FBBF24]'
                : 'text-[#16A34A] dark:text-[#4ADE80]'
            }`}
          >
            <span
              className={`sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current ${
                diagnostics.memoryGuardActive
                  ? 'text-[#D97706] dark:text-[#FBBF24]'
                  : 'text-[#16A34A] dark:text-[#4ADE80]'
              }`}
              aria-hidden="true"
            />
            {diagnostics.memoryGuardActive ? 'Throttling' : 'Nominal'}
          </span>
        </div>
        <p className="mt-2 font-mono text-xs text-[#0F172A] tabular-nums dark:text-[#F1F5F9]">
          {diagnostics.activeWorkers} / {diagnostics.maxWorkers} worker slots active
        </p>
        <p className="mt-1.5 font-mono text-[11px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
          Throttle ceiling {guardThreshold}% host RAM
        </p>
      </div>
    </section>
  );
}
