import os from 'node:os';

/**
 * Bounded async semaphore with AbortSignal support and optional priority queuing
 * for pipelining FFmpeg, Whisper ONNX, and Telegram delivery stages safely.
 */
export class AsyncSemaphore {
  private active = 0;
  private maxConcurrent: number;
  private waiters: Array<{
    priority: number;
    resolve: () => void;
    reject: (err: Error) => void;
    signal?: AbortSignal;
    onAbort?: () => void;
  }> = [];

  constructor(limit: number) {
    this.maxConcurrent = Math.max(1, Math.floor(limit));
  }

  public get activeCount(): number {
    return this.active;
  }

  public get waitingCount(): number {
    return this.waiters.length;
  }

  public get limit(): number {
    return this.maxConcurrent;
  }

  public setLimit(nextLimit: number): void {
    this.maxConcurrent = Math.max(1, Math.floor(nextLimit));
    this.drain();
  }

  public acquire(signal?: AbortSignal, priority = 0): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(new Error('Job canceled'));
    }

    if (this.active < this.maxConcurrent) {
      this.active += 1;
      return Promise.resolve();
    }

    return new Promise((resolve, reject) => {
      const entry: {
        priority: number;
        resolve: () => void;
        reject: (err: Error) => void;
        signal?: AbortSignal;
        onAbort?: () => void;
      } = { priority, resolve, reject, signal };

      if (signal) {
        entry.onAbort = () => {
          const idx = this.waiters.indexOf(entry);
          if (idx !== -1) {
            this.waiters.splice(idx, 1);
          }
          reject(new Error('Job canceled'));
        };
        signal.addEventListener('abort', entry.onAbort, { once: true });
      }

      // Insert in descending priority order while preserving FIFO within equal priority
      let insertIdx = this.waiters.length;
      if (priority !== 0) {
        for (let i = 0; i < this.waiters.length; i++) {
          if (this.waiters[i].priority < priority) {
            insertIdx = i;
            break;
          }
        }
      }
      this.waiters.splice(insertIdx, 0, entry);
    });
  }

  public release(): void {
    this.active = Math.max(0, this.active - 1);
    this.drain();
  }

  public async run<T>(fn: () => Promise<T>, signal?: AbortSignal, priority = 0): Promise<T> {
    await this.acquire(signal, priority);
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private drain(): void {
    while (this.active < this.maxConcurrent && this.waiters.length > 0) {
      const next = this.waiters.shift();
      if (!next) break;
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener('abort', next.onAbort);
      }
      if (next.signal?.aborted) {
        continue;
      }
      this.active += 1;
      next.resolve();
    }
  }
}

export interface HostResourceSample {
  cpuUsagePct: number;
  memoryUsageMb: number;
  hostMemoryUsedPct: number;
  hostMemoryTotalMb: number;
  hostMemoryFreeMb: number;
}

/**
 * Computes real host CPU utilization via os.cpus() tick deltas and
 * host/process memory footprints without fabricated metrics.
 */
export class ResourceMonitor {
  private prevIdle = 0;
  private prevTotal = 0;
  private lastCpuPct = 0;

  constructor() {
    const snap = this.readCpuTicks();
    this.prevIdle = snap.idle;
    this.prevTotal = snap.total;
  }

  private readCpuTicks(): { idle: number; total: number } {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      idle += cpu.times.idle;
      total +=
        cpu.times.user +
        cpu.times.nice +
        cpu.times.sys +
        cpu.times.irq +
        cpu.times.idle;
    }
    return { idle, total };
  }

  public sample(): HostResourceSample {
    const cur = this.readCpuTicks();
    const diffIdle = cur.idle - this.prevIdle;
    const diffTotal = cur.total - this.prevTotal;

    if (diffTotal > 0) {
      const busy = Math.max(0, diffTotal - diffIdle);
      this.lastCpuPct = Math.min(100, Math.max(0, Math.round((busy / diffTotal) * 100)));
      this.prevIdle = cur.idle;
      this.prevTotal = cur.total;
    }

    const totalMemBytes = os.totalmem();
    const freeMemBytes = os.freemem();
    const usedMemBytes = Math.max(0, totalMemBytes - freeMemBytes);
    const rssBytes = process.memoryUsage().rss;

    return {
      cpuUsagePct: this.lastCpuPct,
      memoryUsageMb: Math.round(rssBytes / (1024 * 1024)),
      hostMemoryTotalMb: Math.round(totalMemBytes / (1024 * 1024)),
      hostMemoryFreeMb: Math.round(freeMemBytes / (1024 * 1024)),
      hostMemoryUsedPct:
        totalMemBytes > 0
          ? Math.min(100, Math.max(0, Math.round((usedMemBytes / totalMemBytes) * 100)))
          : 0,
    };
  }
}

export class QueueCapacityError extends Error {
  public readonly statusCode = 429;
  constructor(message: string) {
    super(message);
    this.name = 'QueueCapacityError';
  }
}

/**
 * Classifies whether a task failure is likely transient (worth exponential-backoff retry)
 * vs permanent (invalid/corrupt media, duration limit, canceled, missing source).
 */
export function isTransientError(message: string): boolean {
  const lower = message.toLowerCase();
  const nonTransientMarkers = [
    'job canceled',
    'no audio track detected',
    'exceeds configured limit',
    'source media file is missing',
    'ffmpeg binary is unavailable',
    'unsupported file type',
    'invalid file',
    'invalid data found when processing input',
    'moov atom not found',
    'is not registered',
    'invalid path outside workspace',
  ];
  return !nonTransientMarkers.some((marker) => lower.includes(marker));
}

/**
 * Computes exponential backoff delay (2s -> 6s -> 18s -> 54s, capped at 60s) with ±15% jitter.
 */
export function computeRetryBackoffMs(failedAttemptNumber: number): number {
  const baseMs = 2000 * Math.pow(3, Math.max(0, failedAttemptNumber - 1));
  const capped = Math.min(60_000, baseMs);
  const jitter = 0.85 + Math.random() * 0.3;
  return Math.round(capped * jitter);
}

/**
 * Computes a sensible FFmpeg thread cap so parallel FFmpeg jobs never starve
 * Whisper ONNX inference or the Node.js event loop on heavy workloads.
 */
export function computeFfmpegThreadBudget(activeWorkers: number): number {
  const cpus = Math.max(1, os.cpus().length);
  if (cpus <= 2) return 1;
  const reserved = activeWorkers > 1 ? 1 : 0;
  const budget = Math.floor((cpus - reserved) / Math.max(1, Math.min(activeWorkers, 2)));
  return Math.max(1, Math.min(6, budget));
}
