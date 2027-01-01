import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  sanitizeVideoExportQuality,
  type ActivityLogEntry,
  type BotSettings,
  type ChatPreferences,
  type JobRecord,
  type SubtitleSegment,
} from '../src/shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  sanitizeCustomStylePresets,
  sanitizeSubtitleStyle,
} from '../src/shared/subtitleStyles.ts';
import { sanitizeCustomModels } from '../src/shared/whisperModels.ts';

export const DATA_ROOT = process.env.SUBNEST_DATA_DIR?.trim()
  ? path.resolve(process.env.SUBNEST_DATA_DIR.trim())
  : path.resolve(process.cwd(), '.sublocal-data');
export const UPLOADS_DIR = path.join(DATA_ROOT, 'uploads');
export const OUTPUTS_DIR = path.join(DATA_ROOT, 'outputs');
export const TMP_DIR = path.join(DATA_ROOT, 'tmp');
export const WATCH_DIR = path.join(DATA_ROOT, 'watch');
const STATE_FILE = path.join(DATA_ROOT, 'state.json');
const STATE_BACKUP_FILE = path.join(DATA_ROOT, 'state.json.bak');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(OUTPUTS_DIR, { recursive: true });
fs.mkdirSync(TMP_DIR, { recursive: true });
fs.mkdirSync(WATCH_DIR, { recursive: true });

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
  customStylePresets: [],
  customModels: [],
  allowedChatIds: [],
  autoDeleteSourceMedia: true,
  maxDurationMinutes: 60,
  queuePaused: false,
  maxConcurrentJobs: 2,
  maxRetries: 2,
  maxQueueDepth: 50,
  maxQueuedPerChat: 5,
  memoryGuardThresholdPct: 85,
  defaultEnhanceSpeech: true,
  defaultTask: 'transcribe',
  defaultVideoQuality: 'master',
  initialPrompt: '',
  telegramApiBaseUrl: '',
  retentionDays: 0,
  telegramDailyLimitPerChat: 0,
  webhookUrl: '',
  webhookEvents: ['completed', 'failed'],
  watchFolderEnabled: false,
};

function isLocalOrPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // Single-label Docker/Compose service hostname (no dots, no colons)
  if (!host.includes('.') && !host.includes(':')) {
    return /^[a-z0-9][a-z0-9-]{0,62}$/.test(host);
  }
  if (host.includes(':')) {
    const mappedV4 = parseIpv4MappedIpv6(host);
    if (mappedV4) return isPrivateOrSpecialIpv4(mappedV4);
    if (/^f[cd][0-9a-f]{0,2}:/i.test(host) || /^fe[89ab][0-9a-f]:/i.test(host)) {
      return true;
    }
    return false;
  }
  if (isIpv4Literal(host)) {
    return isPrivateOrSpecialIpv4(host);
  }
  return false;
}

export function normalizeTelegramApiBaseUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Local Bot API URL must be a valid http:// or https:// URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Local Bot API URL must use http:// or https://');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Local Bot API URL must not contain embedded credentials');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('Local Bot API URL must not include query parameters or fragments');
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (/\/bot\d+:/i.test(cleanPath)) {
    throw new Error('Enter only the Bot API base URL (without /bot<token>)');
  }
  const origin = parsed.origin.toLowerCase();
  const isOfficial = origin === 'https://api.telegram.org';
  const envRaw = (process.env.TELEGRAM_API_BASE_URL ?? '').trim();
  let matchesEnv = false;
  if (envRaw) {
    try {
      matchesEnv = new URL(envRaw).origin.toLowerCase() === origin;
    } catch {
      matchesEnv = false;
    }
  }
  if (!isOfficial && !matchesEnv && !isLocalOrPrivateHost(parsed.hostname)) {
    throw new Error(
      'Custom Bot API URL must point to localhost, a private LAN/Docker host, or match TELEGRAM_API_BASE_URL',
    );
  }
  return `${parsed.origin}${cleanPath}`;
}

export function sanitizeInitialPrompt(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 400);
}

function isIpv4Literal(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  return m.slice(1).every((part) => Number(part) >= 0 && Number(part) <= 255);
}

function isPrivateOrSpecialIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function parseIpv4MappedIpv6(host: string): string | null {
  const dotted = /^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/i.exec(host);
  if (dotted && isIpv4Literal(dotted[1])) {
    return dotted[1];
  }
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(host);
  if (hex) {
    const hi = parseInt(hex[1], 16);
    const lo = parseInt(hex[2], 16);
    return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
  }
  return null;
}

export function isBlockedWebhookHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '::1' ||
    host === '::' ||
    host === '0.0.0.0' ||
    host === 'metadata.google.internal' ||
    host === 'metadata.goog' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // IPv6 loopback, unspecified, unique local (fc00::/7), link-local (fe80::/10), IPv4-mapped
  if (host.includes(':')) {
    const mappedV4 = parseIpv4MappedIpv6(host);
    if (mappedV4) {
      return isPrivateOrSpecialIpv4(mappedV4);
    }
    if (
      /^f[cd][0-9a-f]{0,2}:/i.test(host) ||
      /^fe[89ab][0-9a-f]:/i.test(host) ||
      host.startsWith('0:0:0:0:0:ffff:')
    ) {
      return true;
    }
    return false;
  }
  if (isIpv4Literal(host)) {
    return isPrivateOrSpecialIpv4(host);
  }
  return false;
}

export function normalizeWebhookUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Webhook URL must be a valid http:// or https:// URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Webhook URL must use http:// or https://');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Webhook URL must not include embedded credentials');
  }
  if (isBlockedWebhookHost(parsed.hostname)) {
    throw new Error('Webhook URL cannot target loopback, private, or link-local addresses');
  }
  return parsed.toString();
}

export async function assertWebhookTargetIsPublic(urlString: string): Promise<string> {
  const safeUrl = normalizeWebhookUrl(urlString);
  const parsed = new URL(safeUrl);
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!isIpv4Literal(host) && !host.includes(':')) {
    let records: Array<{ address: string }>;
    try {
      records = await dns.lookup(host, { all: true, verbatim: true });
    } catch {
      throw new Error('Webhook hostname could not be resolved');
    }
    if (records.length === 0) {
      throw new Error('Webhook hostname did not resolve to an IP address');
    }
    for (const rec of records) {
      if (isBlockedWebhookHost(rec.address)) {
        throw new Error('Webhook URL resolves to a blocked private or internal address');
      }
    }
  }
  return safeUrl;
}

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

export function getJobTempPath(jobId: string, suffix: string): string {
  if (!/^[a-zA-Z0-9_-]{4,64}$/.test(jobId)) {
    throw new Error('Invalid job identifier');
  }
  const safeSuffix = suffix.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48);
  return assertPathInside(TMP_DIR, path.join(TMP_DIR, `${jobId}_${safeSuffix}`));
}

const MAX_SEGMENT_CACHE_ENTRIES = 16;
const segmentCache = new Map<string, SubtitleSegment[]>();

function cloneSegments(segments: SubtitleSegment[]): SubtitleSegment[] {
  return segments.map((s) => ({ ...s }));
}

function setCachedSegments(jobId: string, segments: SubtitleSegment[]): void {
  if (segmentCache.has(jobId)) {
    segmentCache.delete(jobId);
  }
  segmentCache.set(jobId, cloneSegments(segments));
  while (segmentCache.size > MAX_SEGMENT_CACHE_ENTRIES) {
    const oldestKey = segmentCache.keys().next().value;
    if (!oldestKey) break;
    segmentCache.delete(oldestKey);
  }
}

/**
 * Externalizes heavy subtitle segment arrays out of state.json into per-job
 * files under outputs/<jobId>/segments.json so state persistence stays tiny
 * and fast even with hundreds of multi-hour transcription jobs.
 */
export async function saveJobSegments(jobId: string, segments: SubtitleSegment[]): Promise<void> {
  const outDir = getJobOutputDir(jobId);
  await fsp.mkdir(outDir, { recursive: true });
  const targetPath = assertPathInside(outDir, path.join(outDir, 'segments.json'));
  const tmpPath = `${targetPath}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    await fsp.writeFile(tmpPath, JSON.stringify(segments), 'utf8');
    await fsp.rename(tmpPath, targetPath);
    setCachedSegments(jobId, segments);
  } catch (err) {
    await fsp.unlink(tmpPath).catch(() => {});
    throw err;
  }
}

export function loadJobSegmentsSync(jobId: string): SubtitleSegment[] | null {
  const cached = segmentCache.get(jobId);
  if (cached) {
    // Refresh LRU recency
    segmentCache.delete(jobId);
    segmentCache.set(jobId, cached);
    return cloneSegments(cached);
  }
  try {
    const outDir = getJobOutputDir(jobId);
    const targetPath = assertPathInside(outDir, path.join(outDir, 'segments.json'));
    if (!fs.existsSync(targetPath)) return null;
    const raw = fs.readFileSync(targetPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    const segments = parsed as SubtitleSegment[];
    setCachedSegments(jobId, segments);
    return cloneSegments(segments);
  } catch {
    return null;
  }
}

/**
 * Removes orphaned temporary PCM / checkpoint files whose jobs are no longer
 * queued or active (e.g. after an abrupt kill or crash).
 */
export async function cleanupStaleTempFiles(activeJobIds: ReadonlySet<string>): Promise<number> {
  let removed = 0;
  try {
    const entries = await fsp.readdir(TMP_DIR);
    for (const entry of entries) {
      const fullPath = assertPathInside(TMP_DIR, path.join(TMP_DIR, entry));
      // Keep checkpoint files for jobs still queued/active so they can resume
      const belongsToActive = Array.from(activeJobIds).some((id) => entry.startsWith(`${id}_`));
      if (belongsToActive && entry.endsWith('.ckpt.jsonl')) {
        continue;
      }
      try {
        await fsp.unlink(fullPath);
        removed += 1;
      } catch {
        // Ignore individual removal errors
      }
    }
  } catch {
    // Ignore missing tmp directory
  }
  return removed;
}

export async function cleanupJobTempFiles(jobId: string, keepCheckpoint = false): Promise<void> {
  try {
    const entries = await fsp.readdir(TMP_DIR);
    const prefix = `${jobId}_`;
    for (const entry of entries) {
      if (!entry.startsWith(prefix)) continue;
      if (keepCheckpoint && entry.endsWith('.ckpt.jsonl')) continue;
      const fullPath = assertPathInside(TMP_DIR, path.join(TMP_DIR, entry));
      try {
        await fsp.unlink(fullPath);
      } catch {
        // Ignore
      }
    }
  } catch {
    // Ignore
  }
}

function cleanupStaleStateTempFiles(): void {
  try {
    for (const entry of fs.readdirSync(DATA_ROOT)) {
      if (entry.startsWith('state.json.') && entry.endsWith('.tmp')) {
        try {
          fs.unlinkSync(assertPathInside(DATA_ROOT, path.join(DATA_ROOT, entry)));
        } catch {
          // Ignore individual cleanup failures
        }
      }
    }
  } catch {
    // Ignore missing DATA_ROOT
  }
}

export function loadPersistedState(): { state: PersistedState; recoveredCount: number } {
  cleanupStaleStateTempFiles();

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

  const readParsedState = (filePath: string): Partial<PersistedState> | null => {
    try {
      if (!fs.existsSync(filePath)) return null;
      const raw = fs.readFileSync(filePath, 'utf8');
      if (!raw.trim()) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? (parsed as Partial<PersistedState>) : null;
    } catch {
      return null;
    }
  };

  try {
    let parsed = readParsedState(STATE_FILE);
    if (!parsed) {
      parsed = readParsedState(STATE_BACKUP_FILE);
      if (parsed) {
        console.warn('[SubNest] Primary state.json unreadable — recovered state from state.json.bak');
      }
    }
    if (!parsed) {
      return empty();
    }

    const mergedSettings: BotSettings = {
      ...DEFAULT_SETTINGS,
      ...(parsed.settings ?? {}),
      defaultSubtitleStyle: sanitizeSubtitleStyle(
        parsed.settings?.defaultSubtitleStyle,
        DEFAULT_SUBTITLE_STYLE,
      ),
      customStylePresets: sanitizeCustomStylePresets(parsed.settings?.customStylePresets),
      customModels: sanitizeCustomModels(parsed.settings?.customModels),
      defaultEnhanceSpeech:
        typeof parsed.settings?.defaultEnhanceSpeech === 'boolean'
          ? parsed.settings.defaultEnhanceSpeech
          : DEFAULT_SETTINGS.defaultEnhanceSpeech,
      defaultTask:
        parsed.settings?.defaultTask === 'translate' ? 'translate' : 'transcribe',
      defaultVideoQuality: sanitizeVideoExportQuality(parsed.settings?.defaultVideoQuality),
      initialPrompt: sanitizeInitialPrompt(parsed.settings?.initialPrompt),
      telegramApiBaseUrl: (() => {
        try {
          return normalizeTelegramApiBaseUrl(parsed.settings?.telegramApiBaseUrl);
        } catch {
          return '';
        }
      })(),
      retentionDays:
        typeof parsed.settings?.retentionDays === 'number' &&
        Number.isFinite(parsed.settings.retentionDays)
          ? Math.min(365, Math.max(0, Math.round(parsed.settings.retentionDays)))
          : 0,
      telegramDailyLimitPerChat:
        typeof parsed.settings?.telegramDailyLimitPerChat === 'number' &&
        Number.isFinite(parsed.settings.telegramDailyLimitPerChat)
          ? Math.min(500, Math.max(0, Math.round(parsed.settings.telegramDailyLimitPerChat)))
          : 0,
      webhookUrl: (() => {
        try {
          return normalizeWebhookUrl(parsed.settings?.webhookUrl);
        } catch {
          return '';
        }
      })(),
      webhookEvents: Array.isArray(parsed.settings?.webhookEvents)
        ? Array.from(
            new Set(
              parsed.settings.webhookEvents.filter(
                (e): e is 'completed' | 'failed' => e === 'completed' || e === 'failed',
              ),
            ),
          )
        : ['completed', 'failed'],
      watchFolderEnabled:
        typeof parsed.settings?.watchFolderEnabled === 'boolean'
          ? parsed.settings.watchFolderEnabled
          : false,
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
          // Migrate legacy inline segments out of state.json into per-job segments.json
          if (Array.isArray(rawJob.segments) && rawJob.segments.length > 0 && rawJob.id) {
            try {
              const outDir = getJobOutputDir(rawJob.id);
              fs.mkdirSync(outDir, { recursive: true });
              const segPath = assertPathInside(outDir, path.join(outDir, 'segments.json'));
              if (!fs.existsSync(segPath)) {
                fs.writeFileSync(segPath, JSON.stringify(rawJob.segments), 'utf8');
              }
            } catch {
              // Ignore migration failure
            }
          }

          const { segments: _migratedSegments, ...restJob } = rawJob;
          const baseJob: JobRecord = {
            ...restJob,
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
  // Never inline heavy segment arrays inside state.json — they live in outputs/<jobId>/segments.json
  const retainedJobs = state.jobs.slice(0, 250).map((job) => {
    if (!job.segments) return job;
    const { segments: _omitted, ...compact } = job;
    return compact;
  });
  const retainedIds = new Set(retainedJobs.map((j) => j.id));
  const prunedPaths: Record<string, string> = {};
  for (const [id, p] of Object.entries(state.sourcePaths)) {
    if (retainedIds.has(id)) {
      prunedPaths[id] = p;
    }
  }

  return JSON.stringify({
    ...state,
    jobs: retainedJobs,
    logs: state.logs.slice(0, 200),
    sourcePaths: prunedPaths,
  });
}

let writeQueue: Promise<void> = Promise.resolve();
let pendingSaveTimer: ReturnType<typeof setTimeout> | null = null;
let latestPendingState: PersistedState | null = null;

/**
 * Coalesces rapid state mutations into a single atomic disk write every ~250ms,
 * preventing JSON serialization and disk I/O storms during heavy multi-job runs.
 */
export function savePersistedState(state: PersistedState): void {
  latestPendingState = state;
  if (pendingSaveTimer) return;

  pendingSaveTimer = setTimeout(() => {
    pendingSaveTimer = null;
    const toFlush = latestPendingState;
    latestPendingState = null;
    if (!toFlush) return;

    const snapshot = serializeState(toFlush);
    writeQueue = writeQueue
      .then(async () => {
        const tmpPath = `${STATE_FILE}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
        try {
          await fsp.writeFile(tmpPath, snapshot, 'utf8');
          try {
            await fsp.copyFile(STATE_FILE, STATE_BACKUP_FILE);
          } catch {
            // No prior state.json yet or transient backup copy error
          }
          await fsp.rename(tmpPath, STATE_FILE);
        } catch (err) {
          await fsp.unlink(tmpPath).catch(() => {});
          throw err;
        }
      })
      .catch(() => {
        // Ignore transient disk flush errors
      });
  }, 250);
}

export function flushPersistedStateSync(state: PersistedState): void {
  if (pendingSaveTimer) {
    clearTimeout(pendingSaveTimer);
    pendingSaveTimer = null;
  }
  latestPendingState = null;

  const tmpPath = `${STATE_FILE}.${process.pid}.shutdown.tmp`;
  try {
    const snapshot = serializeState(state);
    fs.writeFileSync(tmpPath, snapshot, 'utf8');
    try {
      if (fs.existsSync(STATE_FILE)) {
        fs.copyFileSync(STATE_FILE, STATE_BACKUP_FILE);
      }
    } catch {
      // Ignore backup copy error during shutdown
    }
    fs.renameSync(tmpPath, STATE_FILE);
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error
    }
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
  segmentCache.delete(jobId);
  try {
    const dir = getJobOutputDir(jobId);
    await fsp.rm(dir, { recursive: true, force: true });
  } catch {
    // Ignore missing directory
  }
}

const MAX_PASSCODE_LENGTH = 256;

export function hashPasscode(passcode: string): string {
  if (passcode.length > MAX_PASSCODE_LENGTH) {
    throw new Error(`Passcode must be ${MAX_PASSCODE_LENGTH} characters or fewer`);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPasscodeHash(passcode: string, storedHash: string): boolean {
  if (passcode.length > MAX_PASSCODE_LENGTH) {
    return false;
  }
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
