import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type {
  ActivityLogEntry,
  BotSettings,
  ChatPreferences,
  JobRecord,
} from '../src/shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  sanitizeSubtitleStyle,
} from '../src/shared/subtitleStyles.ts';
import { sanitizeCustomModels } from '../src/shared/whisperModels.ts';

export const DATA_ROOT = path.resolve(process.cwd(), '.sublocal-data');
export const UPLOADS_DIR = path.join(DATA_ROOT, 'uploads');
export const OUTPUTS_DIR = path.join(DATA_ROOT, 'outputs');
const STATE_FILE = path.join(DATA_ROOT, 'state.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(OUTPUTS_DIR, { recursive: true });

export interface PersistedState {
  jobs: JobRecord[];
  settings: BotSettings;
  chatPreferences: Record<string, ChatPreferences>;
  logs: ActivityLogEntry[];
  adminPasscodeHash: string | null;
  sourcePaths: Record<string, string>;
}

export const DEFAULT_SETTINGS: BotSettings = {
  botEnabled: true,
  defaultModel: 'whisper-tiny',
  defaultLanguage: 'auto',
  defaultFormats: ['srt', 'vtt', 'ass', 'txt'],
  defaultSubtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
  customModels: [],
  allowedChatIds: [],
  autoDeleteSourceMedia: true,
  maxDurationMinutes: 30,
  queuePaused: false,
  maxConcurrentJobs: 2,
  maxRetries: 2,
  maxQueueDepth: 50,
  maxQueuedPerChat: 5,
  memoryGuardThresholdPct: 85,
};

export function assertPathInside(baseDir: string, targetPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  if (
    resolvedTarget !== resolvedBase &&
    !resolvedTarget.startsWith(resolvedBase + path.sep)
  ) {
    throw new Error('Invalid path outside workspace boundary');
  }
  return resolvedTarget;
}

export function sanitizeFileName(raw: string): string {
  const base = path.basename(raw || 'media_file');
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/_{2,}/g, '_');
  return cleaned.slice(0, 120) || 'media_file';
}

export function getJobOutputDir(jobId: string): string {
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(jobId)) {
    throw new Error('Invalid job identifier');
  }
  return assertPathInside(OUTPUTS_DIR, path.join(OUTPUTS_DIR, jobId));
}

export function loadPersistedState(): { state: PersistedState; recoveredCount: number } {
  const empty = (): { state: PersistedState; recoveredCount: number } => ({
    state: {
      jobs: [],
      settings: { ...DEFAULT_SETTINGS },
      chatPreferences: {},
      logs: [],
      adminPasscodeHash: null,
      sourcePaths: {},
    },
    recoveredCount: 0,
  });

  try {
    if (!fs.existsSync(STATE_FILE)) {
      return empty();
    }

    const raw = fs.readFileSync(STATE_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    const mergedSettings: BotSettings = {
      ...DEFAULT_SETTINGS,
      ...(parsed.settings ?? {}),
      defaultSubtitleStyle: sanitizeSubtitleStyle(
        parsed.settings?.defaultSubtitleStyle,
        DEFAULT_SUBTITLE_STYLE,
      ),
      customModels: sanitizeCustomModels(parsed.settings?.customModels),
    };

    const validSourcePaths: Record<string, string> = {};
    if (parsed.sourcePaths && typeof parsed.sourcePaths === 'object') {
      for (const [jobId, filePath] of Object.entries(parsed.sourcePaths)) {
        if (typeof filePath !== 'string' || !filePath) continue;
        try {
          const safe = assertPathInside(UPLOADS_DIR, filePath);
          if (fs.existsSync(safe)) {
            validSourcePaths[jobId] = safe;
          }
        } catch {
          // Drop paths outside workspace
        }
      }
    }

    const activeStatuses = new Set([
      'downloading',
      'extracting',
      'loading_model',
      'transcribing',
      'rendering',
      'sending',
    ]);

    let recoveredCount = 0;

    const jobs: JobRecord[] = Array.isArray(parsed.jobs)
      ? parsed.jobs.map((rawJob) => {
          const baseJob: JobRecord = {
            ...rawJob,
            workerSlot: null,
            attemptCount: typeof rawJob.attemptCount === 'number' ? rawJob.attemptCount : 0,
            maxAttempts:
              typeof rawJob.maxAttempts === 'number'
                ? rawJob.maxAttempts
                : mergedSettings.maxRetries + 1,
            nextRetryAt: typeof rawJob.nextRetryAt === 'string' ? rawJob.nextRetryAt : null,
            lastRetryReason:
              typeof rawJob.lastRetryReason === 'string' ? rawJob.lastRetryReason : null,
          };

          const hasSource = Boolean(validSourcePaths[baseJob.id]);

          if (activeStatuses.has(baseJob.status)) {
            if (hasSource) {
              recoveredCount += 1;
              return {
                ...baseJob,
                status: 'queued' as const,
                progress: 0,
                workerSlot: null,
                nextRetryAt: null,
                stageDetail: 'Recovered after server restart — queued',
                errorMessage: null,
              };
            }
            return {
              ...baseJob,
              status: 'failed' as const,
              workerSlot: null,
              nextRetryAt: null,
              stageDetail: 'Interrupted by server restart',
              errorMessage: 'Source media was unavailable after restart.',
              completedAt: new Date().toISOString(),
            };
          }

          if (baseJob.status === 'queued' && !hasSource) {
            return {
              ...baseJob,
              status: 'failed' as const,
              workerSlot: null,
              nextRetryAt: null,
              stageDetail: 'Source file missing after restart',
              errorMessage: 'Queued source media file no longer exists on disk.',
              completedAt: new Date().toISOString(),
            };
          }

          return baseJob;
        })
      : [];

    return {
      state: {
        jobs,
        settings: mergedSettings,
        chatPreferences: parsed.chatPreferences ?? {},
        logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 200) : [],
        adminPasscodeHash:
          typeof parsed.adminPasscodeHash === 'string' ? parsed.adminPasscodeHash : null,
        sourcePaths: validSourcePaths,
      },
      recoveredCount,
    };
  } catch {
    return empty();
  }
}

function serializeState(state: PersistedState): string {
  const retainedJobs = state.jobs.slice(0, 250);
  const retainedIds = new Set(retainedJobs.map((j) => j.id));
  const prunedPaths: Record<string, string> = {};
  for (const [id, p] of Object.entries(state.sourcePaths)) {
    if (retainedIds.has(id)) {
      prunedPaths[id] = p;
    }
  }

  return JSON.stringify(
    {
      ...state,
      jobs: retainedJobs,
      logs: state.logs.slice(0, 200),
      sourcePaths: prunedPaths,
    },
    null,
    2,
  );
}

let writeQueue: Promise<void> = Promise.resolve();

export function savePersistedState(state: PersistedState): void {
  const snapshot = serializeState(state);

  writeQueue = writeQueue
    .then(async () => {
      const tmpPath = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
      await fsp.writeFile(tmpPath, snapshot, 'utf8');
      await fsp.rename(tmpPath, STATE_FILE);
    })
    .catch(() => {
      // Ignore transient disk flush errors
    });
}

export function flushPersistedStateSync(state: PersistedState): void {
  try {
    const snapshot = serializeState(state);
    const tmpPath = `${STATE_FILE}.${process.pid}.shutdown.tmp`;
    fs.writeFileSync(tmpPath, snapshot, 'utf8');
    fs.renameSync(tmpPath, STATE_FILE);
  } catch {
    // Ignore shutdown flush errors
  }
}

export async function safeRemoveFile(filePath: string | null | undefined, allowedRoot: string): Promise<boolean> {
  if (!filePath) return false;
  try {
    const safe = assertPathInside(allowedRoot, filePath);
    await fsp.unlink(safe);
    return true;
  } catch {
    return false;
  }
}

export async function safeRemoveJobOutputs(jobId: string): Promise<void> {
  try {
    const dir = getJobOutputDir(jobId);
    await fsp.rm(dir, { recursive: true, force: true });
  } catch {
    // Ignore missing directory
  }
}

export function hashPasscode(passcode: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasscodeHash(passcode: string, storedHash: string): boolean {
  try {
    const parts = storedHash.split(':');
    if (parts.length !== 2) return false;
    const [salt, keyHex] = parts;
    if (!salt || !keyHex) return false;
    const keyBuf = Buffer.from(keyHex, 'hex');
    const derivedBuf = crypto.scryptSync(passcode, salt, 64);
    if (keyBuf.length !== derivedBuf.length) return false;
    return crypto.timingSafeEqual(keyBuf, derivedBuf);
  } catch {
    return false;
  }
}

export function verifyPlainPasscodeTimingSafe(input: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(input).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}
