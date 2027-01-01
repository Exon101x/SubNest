import type { JobRecord, WhisperModelId } from '../shared/types.ts';

export const LOAD_WARNING_THRESHOLD_PCT = 85;

// Conservative local CPU throughput baselines (bytes/sec) used during early progress
// before enough live progress samples accumulate or when no completed history exists.
const DEFAULT_MODEL_BASELINE_BPS: Record<string, number> = {
  'tinyasr-auto': 1800 * 1024, // ~1.76 MB/s
  'tinyasr-en-ru-uk': 2200 * 1024, // ~2.15 MB/s
  'tinyasr-es-it-pt': 2200 * 1024, // ~2.15 MB/s
  'whisper-tiny': 460 * 1024, // ~0.45 MB/s
  'whisper-base': 256 * 1024, // ~0.25 MB/s
  'whisper-small': 140 * 1024, // ~0.14 MB/s
  'whisper-medium': 72 * 1024, // ~0.07 MB/s
  'whisper-large-v3-turbo': 88 * 1024, // ~0.09 MB/s
};
const FALLBACK_CUSTOM_MODEL_BPS = 95 * 1024;

export interface JobSpeedTracker {
  smoothedBps: number;
  lastProgress: number;
  lastProgressAtMs: number;
  lastEtaSec: number | null;
}

export interface JobEtaEstimate {
  etaSeconds: number | null;
  formattedEta: string;
  speedBytesPerSec: number | null;
  formattedSpeed: string;
}

export function computeModelBaselineBytesPerSec(
  jobs: JobRecord[],
  model: WhisperModelId | null,
): number {
  const targetModel: WhisperModelId = model ?? 'whisper-tiny';
  const samples: number[] = [];

  for (const job of jobs) {
    if (
      job.status === 'completed' &&
      job.model === targetModel &&
      job.fileSizeBytes > 0 &&
      job.processingMs !== null &&
      job.processingMs >= 500
    ) {
      const bps = job.fileSizeBytes / (job.processingMs / 1000);
      if (Number.isFinite(bps) && bps > 1024) {
        samples.push(bps);
      }
      if (samples.length >= 8) break;
    }
  }

  if (samples.length === 0) {
    return DEFAULT_MODEL_BASELINE_BPS[targetModel] ?? FALLBACK_CUSTOM_MODEL_BPS;
  }

  const avg = samples.reduce((sum, v) => sum + v, 0) / samples.length;
  return Math.max(16 * 1024, avg);
}

export function formatSpeedBytesPerSec(bytesPerSec: number | null): string {
  if (bytesPerSec === null || !Number.isFinite(bytesPerSec) || bytesPerSec <= 0) {
    return '—';
  }
  const kb = bytesPerSec / 1024;
  if (kb < 1024) {
    return `${Math.round(kb)} KB/s`;
  }
  const mb = kb / 1024;
  return `${mb.toFixed(2)} MB/s`;
}

export function formatEtaRemaining(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds)) {
    return 'Calculating...';
  }
  if (seconds <= 4) {
    return '< 5s';
  }
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `~${h}h ${String(m).padStart(2, '0')}m`;
  }
  return `~${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function syncJobSpeedTrackers(params: {
  activeJobs: Array<{
    jobId: string;
    fileSizeBytes: number;
    progress: number;
    startedAt: string | null;
    baselineBps: number;
  }>;
  nowMs: number;
  trackers: Map<string, JobSpeedTracker>;
}): void {
  const { activeJobs, nowMs, trackers } = params;
  const activeIds = new Set(activeJobs.map((j) => j.jobId));

  for (const id of trackers.keys()) {
    if (!activeIds.has(id)) {
      trackers.delete(id);
    }
  }

  for (const item of activeJobs) {
    const safeBytes = Math.max(64 * 1024, item.fileSizeBytes || 0);
    const clampedProgress = Math.min(99, Math.max(0, item.progress));
    const startMs = item.startedAt ? Date.parse(item.startedAt) : NaN;
    const elapsedSec =
      Number.isFinite(startMs) && nowMs > startMs ? Math.max(0.5, (nowMs - startMs) / 1000) : 0;

    const existing = trackers.get(item.jobId);

    if (clampedProgress > 0 && elapsedSec >= 1) {
      const processedBytes = safeBytes * (clampedProgress / 100);
      const instantBps = Math.max(8 * 1024, processedBytes / elapsedSec);

      if (!existing) {
        trackers.set(item.jobId, {
          smoothedBps: instantBps,
          lastProgress: clampedProgress,
          lastProgressAtMs: nowMs,
          lastEtaSec: null,
        });
      } else if (clampedProgress !== existing.lastProgress) {
        const alpha = 0.35;
        existing.smoothedBps = alpha * instantBps + (1 - alpha) * existing.smoothedBps;
        existing.lastProgress = clampedProgress;
        existing.lastProgressAtMs = nowMs;
      }
    } else if (!existing) {
      trackers.set(item.jobId, {
        smoothedBps: item.baselineBps,
        lastProgress: clampedProgress,
        lastProgressAtMs: nowMs,
        lastEtaSec: null,
      });
    }
  }
}

export function estimateJobRemaining(params: {
  jobId: string;
  fileSizeBytes: number;
  progress: number;
  startedAt: string | null;
  nowMs: number;
  baselineBps: number;
  tracker?: JobSpeedTracker;
}): JobEtaEstimate {
  const { fileSizeBytes, progress, startedAt, nowMs, baselineBps, tracker } = params;

  if (progress >= 99) {
    const bps = tracker?.smoothedBps ?? baselineBps;
    return {
      etaSeconds: 2,
      formattedEta: '< 5s',
      speedBytesPerSec: bps,
      formattedSpeed: formatSpeedBytesPerSec(bps),
    };
  }

  const safeBytes = Math.max(64 * 1024, fileSizeBytes || 0);
  const clampedProgress = Math.min(99, Math.max(0, progress));
  const startMs = startedAt ? Date.parse(startedAt) : NaN;
  const elapsedSec =
    Number.isFinite(startMs) && nowMs > startMs ? Math.max(0.5, (nowMs - startMs) / 1000) : 0;

  let measuredBps = tracker?.smoothedBps ?? baselineBps;
  if (!tracker && clampedProgress > 0 && elapsedSec >= 1) {
    measuredBps = Math.max(8 * 1024, (safeBytes * (clampedProgress / 100)) / elapsedSec);
  }

  // Smoothly blend file-size/model baseline with measured live speed as progress increases
  const liveWeight = Math.min(1, clampedProgress / 15);
  const effectiveBps =
    liveWeight * measuredBps + (1 - liveWeight) * Math.max(16 * 1024, baselineBps);

  const remainingBytes = safeBytes * ((100 - clampedProgress) / 100);
  let etaSec = remainingBytes / Math.max(8 * 1024, effectiveBps);

  // Between WebSocket progress updates, tick the displayed countdown smoothly by elapsed seconds
  const lastProgressAtMs = tracker?.lastProgressAtMs ?? nowMs;
  const secondsSinceProgress = Math.max(0, (nowMs - lastProgressAtMs) / 1000);
  if (secondsSinceProgress > 0 && clampedProgress > 0) {
    etaSec = Math.max(3, etaSec - secondsSinceProgress * 0.75);
  }

  // Clamp very large initial spikes to keep display clean
  etaSec = Math.min(3 * 3600, Math.max(1, etaSec));

  return {
    etaSeconds: etaSec,
    formattedEta: formatEtaRemaining(etaSec),
    speedBytesPerSec: effectiveBps,
    formattedSpeed: formatSpeedBytesPerSec(effectiveBps),
  };
}
