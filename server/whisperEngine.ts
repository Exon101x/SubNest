import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { env, pipeline, Tensor } from '@huggingface/transformers';
import type {
  SubtitleSegment,
  WhisperModelId,
  WhisperModelRuntimeState,
  WhisperModelStatus,
  WhisperQuantization,
  WhisperTask,
} from '../src/shared/types.ts';
import { visualCharLength } from '../src/shared/subtitleStyles.ts';
import {
  BUILTIN_WHISPER_MODELS,
  customConfigToDefinition,
  type CustomWhisperModelConfig,
  type WhisperModelDefinition,
} from '../src/shared/whisperModels.ts';
import { assertPathInside } from './storage.ts';
import { normalizeSegments } from './subtitleFormatters.ts';
import {
  evictIdleTinyAsrModels,
  getTinyAsrModelStatus,
  preloadTinyAsrModel,
  transcribePcm16kWithTinyAsr,
  transcribePcmFileWithTinyAsr,
} from './tinyasrEngine.ts';

const CACHE_DIR = process.env.SUBNEST_CACHE_DIR?.trim()
  ? path.resolve(process.env.SUBNEST_CACHE_DIR.trim())
  : path.resolve(process.cwd(), '.whisper-cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

env.cacheDir = CACHE_DIR;
env.allowLocalModels = true;
env.allowRemoteModels = true;

type RawWhisperChunk = { text?: string; timestamp?: [number | null, number | null] };

interface WhisperGenConfigLike {
  is_multilingual?: boolean | null;
  decoder_start_token_id?: number | null;
  no_timestamps_token_id?: number | null;
  lang_to_id?: Record<string, number> | null;
  task_to_id?: Record<string, number> | null;
}

type AsrPipeline = ((
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{
  text?: string;
  chunks?: RawWhisperChunk[];
}>) & {
  dispose?: () => Promise<void> | void;
  processor?: {
    (audio: Float32Array): Promise<{ input_features: Tensor }>;
    feature_extractor?: {
      config?: {
        chunk_length?: number;
        sampling_rate?: number;
        hop_length?: number;
      };
    };
  };
  tokenizer?: {
    convert_tokens_to_ids?: (token: string) => number | undefined;
    encode?: (text: string, opts?: { add_special_tokens?: boolean }) => number[];
    _decode_asr?: (
      sequences: Array<{ tokens: Array<number | bigint>; stride: [number, number, number] }>,
      options: { time_precision: number; return_timestamps: boolean; force_full_sequences: boolean },
    ) => [string, { chunks?: RawWhisperChunk[] }];
  };
  model?: {
    config?: {
      max_source_positions?: number;
    };
    generation_config?: WhisperGenConfigLike;
    forward?: (inputs: {
      input_features: Tensor;
      decoder_input_ids: Tensor;
    }) => Promise<{ logits?: { data?: ArrayLike<number>; dims?: number[] } }>;
    generate?: (options: Record<string, unknown>) => Promise<Array<{ tolist: () => Array<number | bigint> }>>;
  };
};

interface ModelRuntimeState {
  instance: AsrPipeline | null;
  loadingPromise: Promise<AsrPipeline> | null;
  loading: boolean;
  phase: 'idle' | 'downloading' | 'loading';
  statusDetail: string | null;
  effectiveDtype: WhisperQuantization | null;
  lastLoadedAt: string | null;
  inUseCount: number;
  pendingAcquirers: number;
  lastUsedAt: number;
  downloadProgress: number | null;
  lastError: string | null;
  removed: boolean;
  waiters: Array<(progress: number | null, detail: string) => void>;
}

const modelRegistry = new Map<string, WhisperModelDefinition>();
const runtimeState = new Map<string, ModelRuntimeState>();
const DISK_CACHE_TTL_MS = 10_000;
const diskCacheStatus = new Map<
  string,
  { cached: boolean; diskSizeMb: number | null; checkedAt: number }
>();
let modelStatusListener: (() => void) | null = null;

export function setModelStatusListener(listener: (() => void) | null): void {
  modelStatusListener = listener;
}

function emitModelStatusChange(): void {
  if (!modelStatusListener) return;
  try {
    modelStatusListener();
  } catch {
    // Ignore listener errors
  }
}

function invalidateDiskCache(repoId?: string): void {
  if (repoId) {
    diskCacheStatus.delete(repoId);
  } else {
    diskCacheStatus.clear();
  }
}

function ensureRuntimeEntry(id: string): ModelRuntimeState {
  let st = runtimeState.get(id);
  if (!st) {
    st = {
      instance: null,
      loadingPromise: null,
      loading: false,
      phase: 'idle',
      statusDetail: null,
      effectiveDtype: null,
      lastLoadedAt: null,
      inUseCount: 0,
      pendingAcquirers: 0,
      lastUsedAt: 0,
      downloadProgress: null,
      lastError: null,
      removed: false,
      waiters: [],
    };
    runtimeState.set(id, st);
  }
  return st;
}

for (const def of BUILTIN_WHISPER_MODELS) {
  modelRegistry.set(def.id, def);
  ensureRuntimeEntry(def.id);
}

async function disposePipelineSafely(instance: AsrPipeline | null): Promise<void> {
  if (!instance) return;
  try {
    if (typeof instance.dispose === 'function') {
      await instance.dispose();
    }
  } catch {
    // Ignore ONNX disposal quirks
  }
}

export function syncCustomWhisperModels(customModels: ReadonlyArray<CustomWhisperModelConfig>): void {
  const customIds = new Set(customModels.map((m) => m.id));
  let changed = false;

  // Remove deleted custom models from registry and release in-memory handles
  for (const [id, def] of Array.from(modelRegistry.entries())) {
    if (!def.builtIn && !customIds.has(id)) {
      const st = runtimeState.get(id);
      if (st) {
        st.removed = true;
        if (st.instance && st.inUseCount === 0 && st.pendingAcquirers === 0) {
          const inst = st.instance;
          st.instance = null;
          void disposePipelineSafely(inst);
        }
      }
      invalidateDiskCache(def.repoId);
      modelRegistry.delete(id);
      if (!st || (st.inUseCount === 0 && st.pendingAcquirers === 0 && !st.loadingPromise)) {
        runtimeState.delete(id);
      }
      changed = true;
    }
  }

  // Register or update active custom models
  for (const cfg of customModels) {
    const def = customConfigToDefinition(cfg);
    const prev = modelRegistry.get(def.id);
    modelRegistry.set(def.id, def);
    const st = ensureRuntimeEntry(def.id);
    st.removed = false;
    if (!prev) {
      changed = true;
    } else if (prev.repoId !== def.repoId || prev.dtype !== def.dtype) {
      changed = true;
      if (st.instance && st.inUseCount === 0 && st.pendingAcquirers === 0) {
        const inst = st.instance;
        st.instance = null;
        void disposePipelineSafely(inst);
      } else {
        st.instance = null;
      }
      invalidateDiskCache(prev.repoId);
      invalidateDiskCache(def.repoId);
      st.downloadProgress = null;
      st.effectiveDtype = null;
      st.lastLoadedAt = null;
      st.statusDetail = null;
      st.lastError = null;
    }
  }

  if (changed) {
    emitModelStatusChange();
  }
}

export function isRegisteredWhisperModel(modelId: string): boolean {
  return modelRegistry.has(modelId);
}

export function getWhisperModelDefinition(modelId: string): WhisperModelDefinition | null {
  return modelRegistry.get(modelId) ?? null;
}

export function getRegisteredWhisperModels(): WhisperModelDefinition[] {
  return Array.from(modelRegistry.values());
}

/**
 * Releases idle ONNX Whisper pipelines from RAM (oldest-used first) to prevent
 * OOM crashes when switching between high-scale models or under Memory Guard pressure.
 */
export async function evictIdleWhisperModels(excludeModelId?: string): Promise<string[]> {
  const candidates: Array<{ id: string; st: ModelRuntimeState }> = [];
  for (const [id, st] of runtimeState.entries()) {
    if (id === excludeModelId) continue;
    if (st.instance && !st.loading && !st.loadingPromise && st.inUseCount === 0 && st.pendingAcquirers === 0) {
      candidates.push({ id, st });
    }
  }
  candidates.sort((a, b) => a.st.lastUsedAt - b.st.lastUsedAt);

  const evicted: string[] = [];
  for (const { id, st } of candidates) {
    const inst = st.instance;
    st.instance = null;
    st.effectiveDtype = null;
    st.downloadProgress = null;
    st.statusDetail = null;
    await disposePipelineSafely(inst);
    evicted.push(id);
  }
  const evictedTinyAsr = evictIdleTinyAsrModels(excludeModelId, undefined, emitModelStatusChange);
  evicted.push(...evictedTinyAsr);
  if (evicted.length > evictedTinyAsr.length) {
    emitModelStatusChange();
  }
  return evicted;
}

function getDirectorySizeBytes(dirPath: string): number {
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += getDirectorySizeBytes(fullPath);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(fullPath).size;
        } catch {
          // Ignore transient cache files
        }
      }
    }
  } catch {
    return 0;
  }
  return total;
}

function inspectDiskCache(repoId: string): { cached: boolean; diskSizeMb: number | null } {
  const now = Date.now();
  const cachedEntry = diskCacheStatus.get(repoId);
  if (cachedEntry && now - cachedEntry.checkedAt < DISK_CACHE_TTL_MS) {
    return { cached: cachedEntry.cached, diskSizeMb: cachedEntry.diskSizeMb };
  }

  let modelDir: string;
  try {
    modelDir = assertPathInside(CACHE_DIR, path.join(CACHE_DIR, ...repoId.split('/')));
  } catch {
    return { cached: false, diskSizeMb: null };
  }
  let cached = false;
  let diskSizeMb: number | null = null;
  try {
    if (fs.existsSync(modelDir)) {
      const hasNonEmpty = (filePath: string) => {
        try {
          return fs.statSync(filePath).size > 0;
        } catch {
          return false;
        }
      };
      const hasConfig = hasNonEmpty(path.join(modelDir, 'config.json'));
      const hasTokenizer = hasNonEmpty(path.join(modelDir, 'tokenizer.json'));
      const onnxDir = path.join(modelDir, 'onnx');
      if (hasConfig && hasTokenizer && fs.existsSync(onnxDir)) {
        const files = fs.readdirSync(onnxDir);
        const hasEncoder = files.some(
          (f) => f.includes('encoder') && f.endsWith('.onnx') && hasNonEmpty(path.join(onnxDir, f)),
        );
        const hasDecoder = files.some(
          (f) => f.includes('decoder') && f.endsWith('.onnx') && hasNonEmpty(path.join(onnxDir, f)),
        );
        cached = hasEncoder && hasDecoder;
      } else if (hasConfig && hasTokenizer) {
        const entries = fs.readdirSync(modelDir);
        cached = entries.some((f) => f.endsWith('.onnx') && hasNonEmpty(path.join(modelDir, f)));
      }
      if (cached) {
        const bytes = getDirectorySizeBytes(modelDir);
        diskSizeMb = bytes > 0 ? Math.max(1, Math.round(bytes / (1024 * 1024))) : null;
      }
    }
  } catch {
    cached = false;
    diskSizeMb = null;
  }

  diskCacheStatus.set(repoId, { cached, diskSizeMb, checkedAt: now });
  return { cached, diskSizeMb };
}

function resolveModelRuntimeStatus(
  st: ModelRuntimeState,
  cached: boolean,
): WhisperModelRuntimeState {
  if (st.inUseCount > 0) return 'in_use';
  if (st.loading) return st.phase === 'downloading' ? 'downloading' : 'loading';
  if (st.instance !== null) return 'loaded';
  if (st.lastError) return 'error';
  if (cached) return 'cached';
  return 'not_downloaded';
}

export function getModelStatuses(): WhisperModelStatus[] {
  return Array.from(modelRegistry.values()).map((def) => {
    if (def.engine === 'tinyasr') {
      return getTinyAsrModelStatus(def, CACHE_DIR);
    }
    const st = ensureRuntimeEntry(def.id);
    const disk = inspectDiskCache(def.repoId);
    const cached = st.instance !== null || disk.cached;
    return {
      id: def.id,
      label: def.label,
      shortLabel: def.shortLabel,
      repoId: def.repoId,
      approxSizeMb: def.approxSizeMb,
      minRamGb: def.minRamGb,
      paramsLabel: def.paramsLabel,
      tier: def.tier,
      dtype: def.dtype,
      builtIn: def.builtIn,
      engine: def.engine ?? 'whisper',
      cached,
      loaded: st.instance !== null,
      inUse: st.inUseCount > 0,
      inUseCount: st.inUseCount,
      loading: st.loading,
      status: resolveModelRuntimeStatus(st, cached),
      statusDetail: st.statusDetail,
      effectiveDtype: st.effectiveDtype,
      diskSizeMb: disk.diskSizeMb,
      lastLoadedAt: st.lastLoadedAt,
      downloadProgress: st.downloadProgress,
      lastError: st.lastError,
    };
  });
}

function estimateLoadedModelsRamGb(): number {
  let total = 0;
  for (const [id, st] of runtimeState.entries()) {
    if (st.instance) {
      total += modelRegistry.get(id)?.minRamGb ?? 0.8;
    }
  }
  return total;
}

export async function ensureWhisperModel(
  modelId: WhisperModelId,
  onStatusUpdate?: (progress: number | null, detail: string) => void,
): Promise<AsrPipeline | null> {
  const def = modelRegistry.get(modelId);
  if (!def) {
    throw new Error(`Speech model "${modelId}" is not registered.`);
  }
  if (def.engine === 'tinyasr') {
    await preloadTinyAsrModel(def, CACHE_DIR, onStatusUpdate, emitModelStatusChange);
    return null;
  }
  const st = ensureRuntimeEntry(modelId);

  if (st.instance) {
    st.lastUsedAt = Date.now();
    st.lastError = null;
    onStatusUpdate?.(100, `${def.shortLabel} already loaded in local memory`);
    return st.instance;
  }

  if (st.loadingPromise) {
    if (onStatusUpdate) {
      st.waiters.push(onStatusUpdate);
      onStatusUpdate(
        st.downloadProgress,
        st.statusDetail ?? `Loading ${def.shortLabel}...`,
      );
    }
    return st.loadingPromise;
  }

  const notifyAll = (progress: number | null, detail: string) => {
    st.statusDetail = detail;
    if (onStatusUpdate) {
      try {
        onStatusUpdate(progress, detail);
      } catch {
        // Ignore progress callback error
      }
    }
    for (const waiter of st.waiters) {
      try {
        waiter(progress, detail);
      } catch {
        // Ignore waiter callback error
      }
    }
    emitModelStatusChange();
  };

  const preCached = inspectDiskCache(def.repoId).cached;
  // Set loading state synchronously before any await so concurrent requests share this load cleanly
  st.loading = true;
  st.phase = preCached ? 'loading' : 'downloading';
  st.lastError = null;
  st.downloadProgress = preCached ? null : 0;
  st.statusDetail = preCached
    ? `Initializing ${def.shortLabel} from local cache...`
    : `Preparing ${def.shortLabel} download...`;
  emitModelStatusChange();

  const fileProgress = new Map<string, number>();

  const makeProgressCallback = (activeDtype: WhisperQuantization) => (info: {
    status?: string;
    file?: string;
    progress?: number;
  }) => {
    const fileLabel = info.file ? path.basename(info.file) : null;
    if (info.file && typeof info.progress === 'number') {
      fileProgress.set(info.file, info.progress);
      const values = Array.from(fileProgress.values());
      const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
      st.phase = 'downloading';
      st.downloadProgress = Math.min(99, Math.max(0, avg));
      notifyAll(
        st.downloadProgress,
        fileLabel
          ? `Downloading ${fileLabel} (${st.downloadProgress}%)`
          : `Downloading ${def.shortLabel} (${st.downloadProgress}%)`,
      );
    } else if (info.status === 'initiate' || info.status === 'download') {
      if (!preCached) {
        st.phase = 'downloading';
      }
      notifyAll(
        st.downloadProgress,
        fileLabel
          ? `Fetching ${fileLabel}...`
          : `Preparing ${def.shortLabel} (${activeDtype})...`,
      );
    } else if (info.status === 'done') {
      if (info.file) {
        fileProgress.set(info.file, 100);
      }
      const allDone =
        fileProgress.size > 0 && Array.from(fileProgress.values()).every((p) => p >= 99);
      if (allDone || preCached) {
        st.phase = 'loading';
      }
      notifyAll(
        st.downloadProgress,
        fileLabel
          ? allDone || preCached
            ? `Verified ${fileLabel} — initializing ONNX...`
            : `Downloaded ${fileLabel}...`
          : `Initializing ${def.shortLabel} ONNX runtime...`,
      );
    } else if (info.status === 'ready') {
      st.downloadProgress = 100;
      st.phase = 'loading';
      notifyAll(100, `${def.shortLabel} (${activeDtype}) ready locally`);
    }
  };

  const loadPromise = (async () => {
    try {
      // Proactively evict idle models before loading a heavy model or when memory headroom is tight
      const freeRamGb = os.freemem() / (1024 * 1024 * 1024);
      const loadedRamGb = estimateLoadedModelsRamGb();
      if (
        def.minRamGb >= 1.5 ||
        loadedRamGb + def.minRamGb > 2.2 ||
        freeRamGb < def.minRamGb * 1.6
      ) {
        const evicted = await evictIdleWhisperModels(modelId);
        if (evicted.length > 0) {
          notifyAll(
            st.downloadProgress,
            `Freed RAM from ${evicted.length} idle model${evicted.length > 1 ? 's' : ''} before loading ${def.shortLabel}`,
          );
        }
      }

      let asr: unknown;
      let effectiveDtype: WhisperQuantization = def.dtype;
      try {
        asr = await pipeline('automatic-speech-recognition', def.repoId, {
          dtype: def.dtype,
          progress_callback: makeProgressCallback(def.dtype),
        });
      } catch (primaryErr) {
        // Fallback to q8 if a custom/turbo repo does not publish the requested q4/fp32 graph
        if (def.dtype !== 'q8') {
          effectiveDtype = 'q8';
          fileProgress.clear();
          st.phase = 'downloading';
          st.downloadProgress = 0;
          notifyAll(0, `Retrying ${def.shortLabel} with q8 weights...`);
          asr = await pipeline('automatic-speech-recognition', def.repoId, {
            dtype: 'q8',
            progress_callback: makeProgressCallback('q8'),
          });
        } else {
          throw primaryErr;
        }
      }

      const typedAsr = asr as AsrPipeline;
      // If custom model was removed while loading, dispose immediately instead of keeping an orphan
      if (st.removed || !modelRegistry.has(modelId)) {
        await disposePipelineSafely(typedAsr);
        throw new Error(`Whisper model "${def.shortLabel}" was removed while loading.`);
      }

      st.instance = typedAsr;
      st.effectiveDtype = effectiveDtype;
      st.lastUsedAt = Date.now();
      st.lastLoadedAt = new Date().toISOString();
      st.loading = false;
      st.phase = 'idle';
      st.downloadProgress = 100;
      st.statusDetail = `Loaded in RAM (${effectiveDtype.toUpperCase()})`;
      invalidateDiskCache(def.repoId);
      inspectDiskCache(def.repoId);
      notifyAll(100, `${def.shortLabel} loaded in local memory (${effectiveDtype.toUpperCase()})`);
      return typedAsr;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load Whisper model';
      st.loading = false;
      st.phase = 'idle';
      st.downloadProgress = null;
      st.statusDetail = null;
      st.lastError = msg;
      invalidateDiskCache(def.repoId);
      emitModelStatusChange();
      throw err;
    } finally {
      st.loadingPromise = null;
      st.waiters = [];
      if (st.removed && st.inUseCount === 0 && st.pendingAcquirers === 0) {
        runtimeState.delete(modelId);
      }
    }
  })();

  st.loadingPromise = loadPromise;
  return loadPromise;
}

/**
 * Atomically acquires a Whisper model pipeline and prevents concurrent eviction
 * between model load resolution and inference start.
 */
export async function acquireWhisperModel(
  modelId: WhisperModelId,
  onStatusUpdate?: (progress: number | null, detail: string) => void,
): Promise<{
  transcriber: AsrPipeline;
  effectiveDtype: WhisperQuantization | null;
  release: () => void;
}> {
  const def = modelRegistry.get(modelId);
  if (!def) {
    throw new Error(`Speech model "${modelId}" is not registered.`);
  }
  if (def.engine === 'tinyasr') {
    throw new Error(`TinyASR model "${modelId}" must run through the TinyASR transcriber.`);
  }
  const st = ensureRuntimeEntry(modelId);
  st.pendingAcquirers += 1;
  try {
    let transcriber = st.instance;
    if (!transcriber || st.loading) {
      transcriber = await ensureWhisperModel(modelId, onStatusUpdate);
    }
    if (!transcriber) {
      throw new Error(`Failed to initialize Whisper pipeline for "${modelId}".`);
    }
    st.inUseCount += 1;
    st.lastUsedAt = Date.now();
    st.statusDetail = `Transcribing (${st.inUseCount} active)`;
    emitModelStatusChange();
    let released = false;
    return {
      transcriber,
      effectiveDtype: st.effectiveDtype,
      release: () => {
        if (released) return;
        released = true;
        const cur = runtimeState.get(modelId);
        if (cur) {
          cur.inUseCount = Math.max(0, cur.inUseCount - 1);
          cur.lastUsedAt = Date.now();
          if (cur.inUseCount === 0) {
            cur.statusDetail = cur.instance
              ? `Loaded in RAM (${(cur.effectiveDtype ?? 'q8').toUpperCase()})`
              : null;
          } else {
            cur.statusDetail = `Transcribing (${cur.inUseCount} active)`;
          }
          if (cur.removed && cur.inUseCount === 0 && cur.pendingAcquirers === 0 && cur.instance) {
            const orphan = cur.instance;
            cur.instance = null;
            void disposePipelineSafely(orphan);
            runtimeState.delete(modelId);
          }
          emitModelStatusChange();
        }
      },
    };
  } finally {
    const cur = runtimeState.get(modelId);
    if (cur) {
      cur.pendingAcquirers = Math.max(0, cur.pendingAcquirers - 1);
    }
  }
}

export interface TranscribeOptions {
  modelId: WhisperModelId;
  language: string;
  task?: WhisperTask;
  initialPrompt?: string;
  durationSec: number | null;
  maxCharsPerLine?: number;
  maxLines?: 1 | 2 | 3;
  checkpointPath?: string;
  signal?: AbortSignal;
  onModelProgress?: (progress: number | null, detail: string) => void;
  onTranscribeProgress?: (progress: number, detail: string) => void;
}

interface AdaptiveWindow {
  startSample: number;
  endSample: number;
  hasSpeechEnergy: boolean;
}

const WHISPER_SENTENCE_END_RE = /[.!?।॥。！？؟…]["'”’)\]]*$/;
const WHISPER_LEADING_PUNCT_RE = /^[,.;:!?।॥。！？、；：،؛)\]}>”’]+/;
const CHECKPOINT_PIPELINE_VERSION = 3;

/**
 * Merges Whisper word-level timestamp chunks into natural, readable phrase cues
 * aligned to punctuation, speech pauses, and visual character budgets (excluding
 * combining marks such as Devanagari matras and Arabic diacritics).
 * Returns non-word-level chunk arrays untouched.
 */
export function groupWordChunksIntoPhrases(
  chunks: ReadonlyArray<RawWhisperChunk>,
  options?: {
    maxCharsPerLine?: number;
    maxLines?: 1 | 2 | 3;
  },
): RawWhisperChunk[] {
  const nonEmpty = chunks.filter((c) => typeof c.text === 'string' && c.text.trim().length > 0);
  if (nonEmpty.length < 4) return [...nonEmpty];

  let totalWords = 0;
  let totalDur = 0;
  let durCount = 0;
  for (const ch of nonEmpty) {
    const txt = ch.text!.trim();
    totalWords += txt.split(/\s+/).filter(Boolean).length;
    const t0 = ch.timestamp?.[0];
    const t1 = ch.timestamp?.[1];
    if (typeof t0 === 'number' && typeof t1 === 'number' && Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0) {
      totalDur += t1 - t0;
      durCount += 1;
    }
  }

  const avgWordsPerChunk = totalWords / nonEmpty.length;
  const avgDurSec = durCount > 0 ? totalDur / durCount : 0;
  const looksWordLevel = avgWordsPerChunk <= 1.6 && (durCount === 0 || avgDurSec <= 1.3);
  if (!looksWordLevel) return [...nonEmpty];

  const maxCharsPerLine = Math.min(84, Math.max(16, Math.round(options?.maxCharsPerLine ?? 42)));
  const maxLines = options?.maxLines ?? 2;
  const maxCueChars = Math.min(168, maxCharsPerLine * maxLines);
  const maxCueDurationSec = 6.5;
  const pauseSplitSec = 0.55;

  const grouped: RawWhisperChunk[] = [];
  let cueText = '';
  let cueStart = 0;
  let cueEnd = 0;
  let cueWordCount = 0;

  const flushCue = () => {
    const cleaned = cueText.replace(/\s+/g, ' ').trim();
    if (cleaned) {
      grouped.push({
        text: cleaned,
        timestamp: [cueStart, Math.max(cueStart + 0.1, cueEnd)],
      });
    }
    cueText = '';
    cueStart = 0;
    cueEnd = 0;
    cueWordCount = 0;
  };

  for (const ch of nonEmpty) {
    const trimmed = ch.text!.trim();
    const rawStart = ch.timestamp?.[0];
    const rawEnd = ch.timestamp?.[1];
    const start =
      typeof rawStart === 'number' && Number.isFinite(rawStart) ? Math.max(0, rawStart) : cueEnd;
    const end =
      typeof rawEnd === 'number' && Number.isFinite(rawEnd) ? Math.max(start, rawEnd) : start + 0.15;

    const attachTight = WHISPER_LEADING_PUNCT_RE.test(trimmed);

    if (cueWordCount > 0) {
      const gap = start - cueEnd;
      const candidateLen =
        visualCharLength(cueText) + (attachTight ? 0 : 1) + visualCharLength(trimmed);
      const cueDuration = end - cueStart;
      if (
        gap > pauseSplitSec ||
        (!attachTight && candidateLen > maxCueChars) ||
        (!attachTight && cueDuration > maxCueDurationSec)
      ) {
        flushCue();
      }
    }

    const tokenWords = trimmed.split(/\s+/).filter(Boolean).length || 1;
    if (cueWordCount === 0) {
      cueStart = start;
      cueEnd = end;
      cueText = trimmed;
      cueWordCount = tokenWords;
    } else {
      cueText = attachTight ? `${cueText}${trimmed}` : `${cueText} ${trimmed}`;
      cueEnd = Math.max(cueEnd, end);
      cueWordCount += tokenWords;
    }

    if (
      WHISPER_SENTENCE_END_RE.test(trimmed) &&
      (cueWordCount >= 3 || visualCharLength(cueText) >= 18 || cueEnd - cueStart >= 2.2)
    ) {
      flushCue();
    }
  }

  flushCue();
  return grouped;
}

interface AdaptiveWindowResult {
  windows: AdaptiveWindow[];
  isActiveFrame: Uint8Array;
  frameSize: number;
}

/**
 * Estimates the recording's background noise floor (15th-percentile RMS) and builds
 * pause-aligned speech windows with ±300ms hangover padding and 0.45s continuity
 * overlap across back-to-back active speech windows so fast dialogue is never clipped.
 */
function buildAdaptiveWindowsFromFrameRms(
  frameRms: Float32Array,
  totalSamples: number,
  sampleRate: number,
): AdaptiveWindowResult {
  const frameSize = Math.floor(sampleRate * 0.1); // 100ms frames
  const frameCount = frameRms.length;
  if (frameCount === 0 || totalSamples === 0) {
    return { windows: [], isActiveFrame: new Uint8Array(0), frameSize };
  }

  // Estimate background noise floor from 15th percentile of non-zero frames
  const sortedSample: number[] = [];
  const stride = Math.max(1, Math.floor(frameCount / 2000));
  for (let f = 0; f < frameCount; f += stride) {
    sortedSample.push(frameRms[f]);
  }
  sortedSample.sort((a, b) => a - b);
  const p15 = sortedSample[Math.floor(sortedSample.length * 0.15)] ?? 0;
  const p90 = sortedSample[Math.floor(sortedSample.length * 0.9)] ?? 0;

  // Adaptive threshold stays robust on both noisy street audio and quiet studio speech
  let speechRmsThreshold = Math.max(0.0035, Math.min(0.038, p15 * 2.4 + 0.0022));
  if (p90 > 0 && speechRmsThreshold > p90 * 0.65) {
    speechRmsThreshold = Math.max(0.0025, p90 * 0.45);
  }

  // Hangover dilation (±300ms) keeps soft consonants at start/end of utterances intact
  const isActiveFrame = new Uint8Array(frameCount);
  const hangoverFrames = 3;
  for (let f = 0; f < frameCount; f++) {
    if (frameRms[f] >= speechRmsThreshold) {
      const from = Math.max(0, f - hangoverFrames);
      const to = Math.min(frameCount - 1, f + hangoverFrames);
      for (let k = from; k <= to; k++) {
        isActiveFrame[k] = 1;
      }
    }
  }

  const minWindowFrames = 180; // 18s
  const targetWindowFrames = 250; // 25s
  const maxWindowFrames = 285; // 28.5s (leaves headroom for 0.45s overlap under Whisper's 30s receptive field)
  const overlapSamples = Math.floor(sampleRate * 0.45);

  const windows: AdaptiveWindow[] = [];
  let cursorFrame = 0;

  while (cursorFrame < frameCount) {
    const remaining = frameCount - cursorFrame;
    let endFrame: number;

    if (remaining <= maxWindowFrames) {
      endFrame = frameCount;
    } else {
      // Search for the lowest-energy pause between 18s and 28.5s
      const searchStart = cursorFrame + minWindowFrames;
      const searchEnd = Math.min(frameCount - 1, cursorFrame + maxWindowFrames);
      let bestFrame = Math.min(frameCount, cursorFrame + targetWindowFrames);
      let bestEnergy = Infinity;

      for (let f = searchStart; f <= searchEnd; f++) {
        const localEnergy =
          (frameRms[Math.max(0, f - 1)] + frameRms[f] + frameRms[Math.min(frameCount - 1, f + 1)]) /
          3;
        if (localEnergy < bestEnergy) {
          bestEnergy = localEnergy;
          bestFrame = f;
        }
      }
      endFrame = Math.max(cursorFrame + 1, bestFrame);
    }

    // Check if window contains meaningful speech energy (at least 2 active 100ms frames)
    let activeFrames = 0;
    for (let f = cursorFrame; f < endFrame; f++) {
      if (isActiveFrame[f] === 1) {
        activeFrames += 1;
        if (activeFrames >= 2) break;
      }
    }

    const prevWin = windows[windows.length - 1];
    const hasSpeech = activeFrames >= 2;
    const rawStartSample = cursorFrame * frameSize;
    // Add 0.45s continuity overlap when speech flows directly across the boundary
    const boundaryHasSpeech =
      hasSpeech &&
      Boolean(prevWin?.hasSpeechEnergy) &&
      cursorFrame > 0 &&
      isActiveFrame[cursorFrame] === 1 &&
      isActiveFrame[cursorFrame - 1] === 1;

    const startSample = boundaryHasSpeech
      ? Math.max(0, rawStartSample - overlapSamples)
      : rawStartSample;

    windows.push({
      startSample,
      endSample: Math.min(totalSamples, endFrame * frameSize),
      hasSpeechEnergy: hasSpeech,
    });

    cursorFrame = endFrame;
  }

  // Fallback: if audio is extremely quiet across entire file, keep all windows so user still gets a pass
  if (windows.length > 0 && windows.every((w) => !w.hasSpeechEnergy)) {
    return {
      windows: windows.map((w) => ({ ...w, hasSpeechEnergy: true })),
      isActiveFrame,
      frameSize,
    };
  }

  return { windows, isActiveFrame, frameSize };
}

function computeInMemoryFrameRms(pcm16k: Float32Array, sampleRate: number): Float32Array {
  const totalSamples = pcm16k.length;
  const frameSize = Math.floor(sampleRate * 0.1);
  const frameCount = Math.max(1, Math.ceil(totalSamples / frameSize));
  const frameRms = new Float32Array(frameCount);

  for (let f = 0; f < frameCount; f++) {
    const start = f * frameSize;
    const end = Math.min(totalSamples, start + frameSize);
    let sumSq = 0;
    for (let i = start; i < end; i++) {
      const v = pcm16k[i];
      sumSq += v * v;
    }
    frameRms[f] = Math.sqrt(sumSq / Math.max(1, end - start));
  }
  return frameRms;
}

/**
 * Streams a raw f32le 16kHz mono PCM file in 4 MB chunks to compute 100ms frame RMS
 * using <5 MB of RAM even on 4-hour (~920 MB) recordings.
 */
async function scanPcmFileFrameRms(
  handle: fsp.FileHandle,
  totalSamples: number,
  sampleRate: number,
): Promise<Float32Array> {
  const frameSize = Math.floor(sampleRate * 0.1); // 1600 samples = 6400 bytes
  const frameCount = Math.max(1, Math.ceil(totalSamples / frameSize));
  const frameRms = new Float32Array(frameCount);

  // Read multiples of frameSize (~4 MB aligned ArrayBuffer -> 640 frames per read)
  const framesPerRead = 640;
  const readBytes = framesPerRead * frameSize * 4;
  const ioArrayBuf = new ArrayBuffer(readBytes);
  const ioView = new Uint8Array(ioArrayBuf);

  let frameIdx = 0;
  let fileOffset = 0;
  const maxBytes = totalSamples * 4;

  while (fileOffset < maxBytes && frameIdx < frameCount) {
    const toRead = Math.min(readBytes, maxBytes - fileOffset);
    const { bytesRead } = await handle.read(ioView, 0, toRead, fileOffset);
    if (bytesRead < 4) break;

    const samplesInBuf = Math.floor(bytesRead / 4);
    const floats = new Float32Array(ioArrayBuf, 0, samplesInBuf);

    let sampleCursor = 0;
    while (sampleCursor < samplesInBuf && frameIdx < frameCount) {
      const end = Math.min(samplesInBuf, sampleCursor + frameSize);
      let sumSq = 0;
      for (let i = sampleCursor; i < end; i++) {
        const v = floats[i];
        sumSq += v * v;
      }
      frameRms[frameIdx] = Math.sqrt(sumSq / Math.max(1, end - sampleCursor));
      frameIdx += 1;
      sampleCursor = end;
    }

    fileOffset += samplesInBuf * 4;
  }

  return frameRms;
}

async function readPcmSliceFromFile(
  handle: fsp.FileHandle,
  startSample: number,
  endSample: number,
): Promise<Float32Array> {
  const sampleCount = Math.max(0, endSample - startSample);
  if (sampleCount === 0) return new Float32Array(0);

  const byteLength = sampleCount * 4;
  const aligned = new ArrayBuffer(byteLength);
  const byteView = new Uint8Array(aligned);

  let offsetInBuf = 0;
  let filePos = startSample * 4;
  while (offsetInBuf < byteLength) {
    const { bytesRead } = await handle.read(
      byteView,
      offsetInBuf,
      byteLength - offsetInBuf,
      filePos,
    );
    if (bytesRead <= 0) break;
    offsetInBuf += bytesRead;
    filePos += bytesRead;
  }

  return new Float32Array(aligned, 0, Math.floor(offsetInBuf / 4));
}

interface CheckpointHeader {
  type: 'header';
  pipelineVersion?: number;
  modelId: string;
  language: string;
  task?: string;
  initialPrompt?: string;
  totalWindows: number;
  totalSamples: number;
}

interface CheckpointWindowEntry {
  type: 'window';
  w: number;
  chunks: RawWhisperChunk[];
}

async function loadCheckpointMap(
  checkpointPath: string | undefined,
  expected: Omit<CheckpointHeader, 'type'>,
): Promise<Map<number, RawWhisperChunk[]>> {
  const completed = new Map<number, RawWhisperChunk[]>();
  if (!checkpointPath) return completed;

  try {
    const raw = await fsp.readFile(checkpointPath, 'utf8');
    const lines = raw.split('\n').filter(Boolean);
    if (lines.length === 0) return completed;

    const header = JSON.parse(lines[0]) as Partial<CheckpointHeader>;
    if (
      header.type !== 'header' ||
      (header.pipelineVersion ?? 1) !== (expected.pipelineVersion ?? CHECKPOINT_PIPELINE_VERSION) ||
      header.modelId !== expected.modelId ||
      header.language !== expected.language ||
      (header.task ?? 'transcribe') !== (expected.task ?? 'transcribe') ||
      (header.initialPrompt ?? '') !== (expected.initialPrompt ?? '') ||
      header.totalWindows !== expected.totalWindows ||
      header.totalSamples !== expected.totalSamples
    ) {
      // Settings or media changed — reset stale checkpoint
      await fsp.unlink(checkpointPath).catch(() => {});
      return completed;
    }

    for (let i = 1; i < lines.length; i++) {
      try {
        const entry = JSON.parse(lines[i]) as Partial<CheckpointWindowEntry>;
        if (entry.type === 'window' && typeof entry.w === 'number' && Array.isArray(entry.chunks)) {
          completed.set(entry.w, entry.chunks);
        }
      } catch {
        // Ignore truncated trailing line from an abrupt crash
      }
    }
  } catch {
    // No prior checkpoint exists
  }
  return completed;
}

async function initCheckpointFile(
  checkpointPath: string | undefined,
  header: Omit<CheckpointHeader, 'type'>,
): Promise<void> {
  if (!checkpointPath) return;
  try {
    const line: CheckpointHeader = { type: 'header', ...header };
    await fsp.writeFile(checkpointPath, `${JSON.stringify(line)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
  } catch (err) {
    // Ignore EEXIST (existing checkpoint) and non-fatal disk errors
    if ((err as NodeJS.ErrnoException)?.code !== 'EEXIST') {
      // Non-fatal
    }
  }
}

async function appendCheckpointWindow(
  checkpointPath: string | undefined,
  w: number,
  chunks: RawWhisperChunk[],
): Promise<void> {
  if (!checkpointPath) return;
  try {
    const entry: CheckpointWindowEntry = { type: 'window', w, chunks };
    await fsp.appendFile(checkpointPath, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch {
    // Non-fatal
  }
}

function isModelMultilingual(transcriber: AsrPipeline, modelId: string): boolean {
  const cfgFlag = transcriber.model?.generation_config?.is_multilingual;
  if (typeof cfgFlag === 'boolean') return cfgFlag;
  const def = modelRegistry.get(modelId);
  const name = `${modelId} ${def?.repoId ?? ''}`.toLowerCase();
  if (name.includes('.en') || name.includes('distil-')) return false;
  return true;
}

/**
 * Runs a single Whisper encoder + decoder forward pass over the first active
 * speech slice to detect the spoken language on-device instead of letting
 * transformers.js silently hard-default `language: 'auto'` to English.
 */
async function detectWhisperLanguage(
  transcriber: AsrPipeline,
  sampleSlice: Float32Array,
): Promise<string | null> {
  const genCfg = transcriber.model?.generation_config;
  const langToId = genCfg?.lang_to_id;
  const startTokenId = genCfg?.decoder_start_token_id;
  if (
    !transcriber.processor ||
    !transcriber.model?.forward ||
    !langToId ||
    typeof startTokenId !== 'number'
  ) {
    return null;
  }

  let inputFeatures: { dispose?: () => void } | undefined;
  let decoderInputIds: Tensor | undefined;
  try {
    const trimmed =
      sampleSlice.length > 16_000 * 15 ? sampleSlice.subarray(0, 16_000 * 15) : sampleSlice;
    const processed = await transcriber.processor(trimmed);
    const input_features = processed.input_features;
    inputFeatures = input_features as { dispose?: () => void } | undefined;
    decoderInputIds = new Tensor('int64', BigInt64Array.from([BigInt(startTokenId)]), [1, 1]);
    const out = await transcriber.model.forward({
      input_features,
      decoder_input_ids: decoderInputIds,
    });
    const logits = out.logits?.data;
    if (!logits) return null;

    let bestLang: string | null = null;
    let bestLogit = -Infinity;
    for (const [tokenStr, id] of Object.entries(langToId)) {
      if (typeof id !== 'number' || id < 0 || id >= logits.length) continue;
      const val = Number(logits[id]);
      if (Number.isFinite(val) && val > bestLogit) {
        bestLogit = val;
        bestLang = tokenStr.slice(2, -2);
      }
    }
    return bestLang;
  } catch {
    return null;
  } finally {
    try {
      inputFeatures?.dispose?.();
    } catch {
      // Ignore tensor dispose errors
    }
    try {
      (decoderInputIds as { dispose?: () => void } | undefined)?.dispose?.();
    } catch {
      // Ignore tensor dispose errors
    }
  }
}

/**
 * Builds Whisper `<|startofprev|> ...promptTokens... <|startoftranscript|> [<|lang|>, <|task|>]`
 * decoder input IDs so custom vocabulary prompts actually guide transcription in transformers.js v4.
 */
function buildPromptDecoderInputIds(
  transcriber: AsrPipeline,
  params: {
    initialPrompt: string;
    multilingual: boolean;
    language: string | null;
    task: WhisperTask;
  },
): number[] | null {
  const genCfg = transcriber.model?.generation_config;
  const tok = transcriber.tokenizer;
  if (
    !genCfg ||
    !tok?.convert_tokens_to_ids ||
    !tok.encode ||
    !tok._decode_asr ||
    !transcriber.processor ||
    !transcriber.model?.generate
  ) {
    return null;
  }

  const sopId = tok.convert_tokens_to_ids('<|startofprev|>');
  const sotId = genCfg.decoder_start_token_id;
  if (typeof sopId !== 'number' || sopId < 0 || typeof sotId !== 'number') {
    return null;
  }

  const promptIds = tok
    .encode(params.initialPrompt.trim().slice(0, 400), { add_special_tokens: false })
    .slice(0, 180);
  if (promptIds.length === 0) return null;

  const initIds: number[] = [sopId, ...promptIds, sotId];
  if (params.multilingual) {
    const langCode = params.language && params.language !== 'auto' ? params.language : 'en';
    const langId = genCfg.lang_to_id?.[`<|${langCode}|>`];
    const taskId = genCfg.task_to_id?.[params.task] ?? genCfg.task_to_id?.transcribe;
    if (typeof langId !== 'number' || typeof taskId !== 'number') {
      return null;
    }
    initIds.push(langId, taskId);
  }

  return initIds;
}

function mapRawChunksWithOffset(
  chunks: RawWhisperChunk[] | undefined,
  text: string | undefined,
  windowOffsetSec: number,
  windowDurationSec: number,
  totalDuration: number,
): RawWhisperChunk[] {
  const out: RawWhisperChunk[] = [];
  const rawMaxEnd = windowOffsetSec + Math.max(0.05, windowDurationSec);
  const maxEnd =
    Number.isFinite(totalDuration) && totalDuration > 0
      ? Math.min(totalDuration, rawMaxEnd)
      : rawMaxEnd;

  const clampTs = (val: number): number => Math.min(maxEnd, Math.max(windowOffsetSec, val));

  if (Array.isArray(chunks) && chunks.length > 0) {
    for (const ch of chunks) {
      const ts0 =
        typeof ch.timestamp?.[0] === 'number' && Number.isFinite(ch.timestamp[0])
          ? clampTs(ch.timestamp[0] + windowOffsetSec)
          : windowOffsetSec;
      const rawTs1 =
        typeof ch.timestamp?.[1] === 'number' && Number.isFinite(ch.timestamp[1])
          ? clampTs(ch.timestamp[1] + windowOffsetSec)
          : maxEnd;
      const ts1 = Math.max(ts0, rawTs1);
      out.push({
        text: ch.text,
        timestamp: [ts0, ts1],
      });
    }
  } else if (text && text.trim()) {
    out.push({
      text: text.trim(),
      timestamp: [windowOffsetSec, maxEnd],
    });
  }
  return out;
}

/**
 * Executes Whisper inference on a single window slice with resilience for hard tasks:
 * supports real `<|startofprev|>` prompt conditioning, anti-loop decoding guards,
 * clean fallback to plain pipeline inference, and automatic bisection on >8s slices.
 */
async function inferWindowResilient(
  transcriber: AsrPipeline,
  slice: Float32Array,
  windowOffsetSec: number,
  totalDuration: number,
  sampleRate: number,
  callOptions: Record<string, unknown>,
  promptDecoderIds: number[] | null,
  signal?: AbortSignal,
  depth = 0,
): Promise<RawWhisperChunk[]> {
  if (signal?.aborted) {
    throw new Error('Job canceled');
  }

  const windowDurationSec = slice.length / sampleRate;
  const runPipelineOnce = async (opts: Record<string, unknown>): Promise<RawWhisperChunk[]> => {
    const chunkOpts: Record<string, unknown> = {
      ...opts,
      // Adaptive windows are <=29s, so skip redundant pipeline re-chunking on short slices
      chunk_length_s: windowDurationSec > 30 ? 30 : 0,
      force_full_sequences: false,
    };
    const result = await transcriber(slice, chunkOpts);
    return mapRawChunksWithOffset(
      result.chunks,
      result.text,
      windowOffsetSec,
      windowDurationSec,
      totalDuration,
    );
  };

  const runPromptedOnce = async (initIds: number[]): Promise<RawWhisperChunk[]> => {
    const processor = transcriber.processor!;
    const tokenizer = transcriber.tokenizer!;
    const model = transcriber.model!;
    const { input_features } = await processor(slice);
    const decoderInputTensor = new Tensor(
      'int64',
      BigInt64Array.from(initIds.map((id) => BigInt(id))),
      [1, initIds.length],
    );
    const feCfg = processor.feature_extractor?.config;
    const chunkLen = feCfg?.chunk_length ?? 30;
    const maxSrc = model.config?.max_source_positions ?? 1500;
    const timePrecision = chunkLen / maxSrc;

    let fullTokens: number[];
    try {
      const genOpts: Record<string, unknown> = {
        inputs: input_features,
        decoder_input_ids: decoderInputTensor,
        return_timestamps: true,
      };
      if (typeof callOptions.no_repeat_ngram_size === 'number') {
        genOpts.no_repeat_ngram_size = callOptions.no_repeat_ngram_size;
      }
      if (typeof callOptions.repetition_penalty === 'number') {
        genOpts.repetition_penalty = callOptions.repetition_penalty;
      }
      const generated = await model.generate!(genOpts);
      fullTokens = generated[0].tolist().map(Number);
    } finally {
      try {
        (input_features as { dispose?: () => void } | undefined)?.dispose?.();
      } catch {
        // Ignore tensor dispose errors
      }
      try {
        (decoderInputTensor as { dispose?: () => void } | undefined)?.dispose?.();
      } catch {
        // Ignore tensor dispose errors
      }
    }
    // Strip the prompt + init prefix so prompt words never leak into subtitle cues
    const generatedOnly = fullTokens.slice(initIds.length);
    const [fullText, optional] = tokenizer._decode_asr!(
      [{ tokens: generatedOnly, stride: [windowDurationSec, 0, 0] }],
      {
        time_precision: timePrecision,
        return_timestamps: true,
        force_full_sequences: false,
      },
    );
    return mapRawChunksWithOffset(
      optional?.chunks,
      fullText,
      windowOffsetSec,
      windowDurationSec,
      totalDuration,
    );
  };

  try {
    if (promptDecoderIds && windowDurationSec <= 30) {
      return await runPromptedOnce(promptDecoderIds);
    }
    const primary = await runPipelineOnce(callOptions);
    if (primary.length === 0 && callOptions.return_timestamps === 'word' && slice.length > 0) {
      const fallbackOpts: Record<string, unknown> = {
        ...callOptions,
        return_timestamps: true,
      };
      delete fallbackOpts.no_repeat_ngram_size;
      delete fallbackOpts.repetition_penalty;
      return await runPipelineOnce(fallbackOpts);
    }
    return primary;
  } catch (firstErr) {
    if (signal?.aborted) throw new Error('Job canceled');

    // Fall back cleanly to segment timestamps without prompt conditioning or optional anti-loop kwargs
    const strippedOpts: Record<string, unknown> = {
      ...callOptions,
      return_timestamps: true,
    };
    delete strippedOpts.no_repeat_ngram_size;
    delete strippedOpts.repetition_penalty;

    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    if (signal?.aborted) throw new Error('Job canceled');

    try {
      return await runPipelineOnce(strippedOpts);
    } catch (secondErr) {
      if (signal?.aborted) throw new Error('Job canceled');

      // Bisect hard/problematic windows (>8s) up to 2 levels deep before failing
      if (depth < 2 && slice.length > sampleRate * 8) {
        const mid = Math.floor(slice.length / 2);
        const leftChunks = await inferWindowResilient(
          transcriber,
          slice.subarray(0, mid),
          windowOffsetSec,
          totalDuration,
          sampleRate,
          strippedOpts,
          null,
          signal,
          depth + 1,
        );
        const rightChunks = await inferWindowResilient(
          transcriber,
          slice.subarray(mid),
          windowOffsetSec + mid / sampleRate,
          totalDuration,
          sampleRate,
          strippedOpts,
          null,
          signal,
          depth + 1,
        );
        return [...leftChunks, ...rightChunks];
      }

      throw secondErr instanceof Error ? secondErr : firstErr;
    }
  }
}

async function runWindowedTranscription(params: {
  totalSamples: number;
  frameRms: Float32Array;
  readSlice: (startSample: number, endSample: number) => Promise<Float32Array>;
  options: TranscribeOptions;
}): Promise<{ segments: SubtitleSegment[]; durationSec: number; detectedLanguage: string | null }> {
  const { totalSamples, frameRms, readSlice, options } = params;
  const sampleRate = 16_000;
  const computedDuration = Number((totalSamples / sampleRate).toFixed(2));
  const totalDuration = options.durationSec ?? computedDuration;

  if (options.signal?.aborted) {
    throw new Error('Job canceled');
  }

  const { transcriber, release } = await acquireWhisperModel(options.modelId, options.onModelProgress);
  const st = ensureRuntimeEntry(options.modelId);

  try {
    if (options.signal?.aborted) {
      throw new Error('Job canceled');
    }

    const { windows, isActiveFrame, frameSize } = buildAdaptiveWindowsFromFrameRms(
      frameRms,
      totalSamples,
      sampleRate,
    );
    const speechWindows = windows.filter((w) => w.hasSpeechEnergy);
    const totalSpeechWindows = Math.max(1, speechWindows.length);
    const skippedSilenceCount = windows.length - speechWindows.length;

    const multilingual = isModelMultilingual(transcriber, options.modelId);
    const effectiveTask: WhisperTask = options.task === 'translate' ? 'translate' : 'transcribe';
    const trimmedPrompt =
      typeof options.initialPrompt === 'string' ? options.initialPrompt.trim().slice(0, 400) : '';

    const ckptMeta = {
      pipelineVersion: CHECKPOINT_PIPELINE_VERSION,
      modelId: options.modelId,
      language: options.language,
      task: effectiveTask,
      initialPrompt: trimmedPrompt,
      totalWindows: windows.length,
      totalSamples,
    };
    const resumedMap = await loadCheckpointMap(options.checkpointPath, ckptMeta);
    await initCheckpointFile(options.checkpointPath, ckptMeta);

    // Resolve language once per job (real on-device detection for multilingual 'auto' mode)
    let resolvedLanguage: string | null =
      !multilingual
        ? 'en'
        : options.language && options.language !== 'auto'
          ? options.language
          : null;
    let detectedLanguage: string | null = resolvedLanguage;
    let langDetectAttempted = resolvedLanguage !== null;

    const buildCallOptions = (
      lang: string | null,
      override?: { wordTimestamps?: boolean; noRepeatNgramSize?: number; repetitionPenalty?: number },
    ): Record<string, unknown> => {
      // Cross-attention word timestamps are unreliable for translation in transformers.js
      const useWordTimestamps =
        effectiveTask === 'transcribe' && override?.wordTimestamps !== false;
      const opts: Record<string, unknown> = {
        return_timestamps: useWordTimestamps ? 'word' : true,
        force_full_sequences: false,
        // Keep anti-loop decoding guards enabled on all languages; quantized Whisper
        // collapses into infinite single-token loops (e.g. Hindi "पर पर पर...") without them.
        no_repeat_ngram_size: override?.noRepeatNgramSize ?? 4,
        repetition_penalty: override?.repetitionPenalty ?? 1.05,
      };
      if (multilingual) {
        opts.task = effectiveTask;
        if (lang && lang !== 'auto') {
          opts.language = lang;
        }
      }
      return opts;
    };

    const rawChunks: RawWhisperChunk[] = [];
    let processedSpeechIdx = 0;

    for (let w = 0; w < windows.length; w++) {
      if (options.signal?.aborted) {
        throw new Error('Job canceled');
      }

      const win = windows[w];
      if (!win.hasSpeechEnergy) {
        continue;
      }

      // Resume seamlessly from checkpoint if this window already finished in an earlier attempt
      const cachedWindowChunks = resumedMap.get(w);
      if (cachedWindowChunks) {
        rawChunks.push(...cachedWindowChunks);
        processedSpeechIdx += 1;
        const donePct = Math.round((processedSpeechIdx / totalSpeechWindows) * 100);
        options.onTranscribeProgress?.(
          donePct,
          `Resumed speech segment ${processedSpeechIdx} of ${totalSpeechWindows} from checkpoint`,
        );
        continue;
      }

      const basePct = Math.round((processedSpeechIdx / totalSpeechWindows) * 100);
      const skipNote = skippedSilenceCount > 0 ? ` (${skippedSilenceCount} silent skipped)` : '';
      options.onTranscribeProgress?.(
        Math.max(5, basePct),
        totalSpeechWindows === 1
          ? `Transcribing audio locally with Whisper...${skipNote}`
          : `Transcribing speech segment ${processedSpeechIdx + 1} of ${totalSpeechWindows}...${skipNote}`,
      );

      const slice = await readSlice(win.startSample, win.endSample);
      const windowOffsetSec = win.startSample / sampleRate;

      // Detect spoken language on the first active speech slice when set to Auto-Detect
      if (!langDetectAttempted && multilingual && slice.length > 0) {
        langDetectAttempted = true;
        options.onTranscribeProgress?.(
          Math.max(5, basePct),
          'Detecting spoken language locally...',
        );
        const detected = await detectWhisperLanguage(transcriber, slice);
        if (detected) {
          resolvedLanguage = detected;
          detectedLanguage = detected;
        }
      }

      const callOptions = buildCallOptions(resolvedLanguage);
      const promptDecoderIds = trimmedPrompt
        ? buildPromptDecoderInputIds(transcriber, {
            initialPrompt: trimmedPrompt,
            multilingual,
            language: resolvedLanguage,
            task: effectiveTask,
          })
        : null;

      const rawWindowChunks =
        slice.length > 0
          ? await inferWindowResilient(
              transcriber,
              slice,
              windowOffsetSec,
              totalDuration,
              sampleRate,
              callOptions,
              promptDecoderIds,
              options.signal,
            )
          : [];

      let mergedWindowChunks = groupWordChunksIntoPhrases(rawWindowChunks, {
        maxCharsPerLine: options.maxCharsPerLine,
        maxLines: options.maxLines,
      });

      // Guard against degenerate repetition loops wiping out an active speech window
      if (
        slice.length > 0 &&
        rawWindowChunks.length > 0 &&
        normalizeSegments(mergedWindowChunks, totalDuration, {
          maxCharsPerLine: options.maxCharsPerLine,
          maxLines: options.maxLines,
        }).length === 0
      ) {
        options.onTranscribeProgress?.(
          Math.max(basePct, 8),
          'Retrying speech window with stronger anti-loop guards...',
        );
        const retryOpts = buildCallOptions(resolvedLanguage, {
          wordTimestamps: false,
          noRepeatNgramSize: 3,
          repetitionPenalty: 1.1,
        });
        const retryRaw = await inferWindowResilient(
          transcriber,
          slice,
          windowOffsetSec,
          totalDuration,
          sampleRate,
          retryOpts,
          null,
          options.signal,
        );
        const retryGrouped = groupWordChunksIntoPhrases(retryRaw, {
          maxCharsPerLine: options.maxCharsPerLine,
          maxLines: options.maxLines,
        });
        if (
          normalizeSegments(retryGrouped, totalDuration, {
            maxCharsPerLine: options.maxCharsPerLine,
            maxLines: options.maxLines,
          }).length > 0
        ) {
          mergedWindowChunks = retryGrouped;
        }
      }

      // Automatic missing-tail recovery: if Whisper hits early EOS while active speech
      // continues past lastEndSec + 2.5s, decode the remaining slice up to 2 times.
      const winEndSec = win.endSample / sampleRate;
      const winEndFrame = Math.min(isActiveFrame.length, Math.ceil(win.endSample / frameSize));
      let prevRecoveryStartSample = win.startSample;

      for (let recoveryPass = 0; recoveryPass < 2; recoveryPass++) {
        if (mergedWindowChunks.length === 0 || options.signal?.aborted) break;

        let lastEndSec = windowOffsetSec;
        for (const ch of mergedWindowChunks) {
          const endTs = ch.timestamp?.[1] ?? ch.timestamp?.[0];
          if (typeof endTs === 'number' && Number.isFinite(endTs) && endTs > lastEndSec) {
            lastEndSec = endTs;
          }
        }

        if (winEndSec - lastEndSec <= 2.5) break;

        const checkStartFrame = Math.max(0, Math.floor((lastEndSec * sampleRate) / frameSize));
        let remainingActiveFrames = 0;
        for (let f = checkStartFrame; f < winEndFrame; f++) {
          if (isActiveFrame[f] === 1) {
            remainingActiveFrames += 1;
            if (remainingActiveFrames >= 6) break;
          }
        }
        if (remainingActiveFrames < 6) break;

        const recoveryStartSample = Math.max(
          win.startSample,
          Math.floor(Math.max(0, lastEndSec - 0.25) * sampleRate),
        );
        if (
          recoveryStartSample <= prevRecoveryStartSample + Math.floor(sampleRate * 0.5) ||
          win.endSample - recoveryStartSample < Math.floor(sampleRate * 0.6)
        ) {
          break;
        }
        prevRecoveryStartSample = recoveryStartSample;

        options.onTranscribeProgress?.(
          Math.max(basePct, 10),
          'Recovering remaining speech tail...',
        );
        const tailSlice = await readSlice(recoveryStartSample, win.endSample);
        if (tailSlice.length === 0) break;

        const recoveryOpts = buildCallOptions(resolvedLanguage, {
          wordTimestamps: false,
          noRepeatNgramSize: 4,
          repetitionPenalty: 1.05,
        });
        const recoveryRaw = await inferWindowResilient(
          transcriber,
          tailSlice,
          recoveryStartSample / sampleRate,
          totalDuration,
          sampleRate,
          recoveryOpts,
          null,
          options.signal,
        );
        const recoveryPhrases = groupWordChunksIntoPhrases(recoveryRaw, {
          maxCharsPerLine: options.maxCharsPerLine,
          maxLines: options.maxLines,
        });
        if (recoveryPhrases.length === 0) break;

        const lastTextNorm = (mergedWindowChunks[mergedWindowChunks.length - 1]?.text ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .toLowerCase();
        let addedAny = false;
        let newLastEndSec = lastEndSec;

        for (const ch of recoveryPhrases) {
          const txt = (ch.text ?? '').replace(/\s+/g, ' ').trim();
          if (!txt) continue;
          const t0 = typeof ch.timestamp?.[0] === 'number' ? ch.timestamp[0] : lastEndSec;
          const t1 = typeof ch.timestamp?.[1] === 'number' ? ch.timestamp[1] : t0;
          if (t1 <= lastEndSec - 0.1 && txt.toLowerCase() === lastTextNorm) continue;
          if (t1 <= lastEndSec + 0.05 && t0 < lastEndSec - 0.15) continue;
          mergedWindowChunks.push(ch);
          addedAny = true;
          if (t1 > newLastEndSec) newLastEndSec = t1;
        }

        if (!addedAny || newLastEndSec - lastEndSec < 0.25) break;
      }

      rawChunks.push(...mergedWindowChunks);
      await appendCheckpointWindow(options.checkpointPath, w, mergedWindowChunks);

      processedSpeechIdx += 1;
      st.lastUsedAt = Date.now();
      const donePct = Math.round((processedSpeechIdx / totalSpeechWindows) * 100);
      options.onTranscribeProgress?.(
        donePct,
        totalSpeechWindows === 1
          ? 'Completed local Whisper transcription'
          : `Completed speech segment ${processedSpeechIdx} of ${totalSpeechWindows}`,
      );

      if (processedSpeechIdx < totalSpeechWindows) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
    }

    const segments = normalizeSegments(rawChunks, totalDuration, {
      maxCharsPerLine: options.maxCharsPerLine,
      maxLines: options.maxLines,
    });
    return { segments, durationSec: totalDuration, detectedLanguage };
  } finally {
    release();
  }
}

/**
 * Streaming disk-backed Whisper transcription: reads only ~2 MB audio windows
 * on demand so multi-hour HD recordings run with constant low RAM usage and
 * full per-window checkpoint resumability.
 */
export async function transcribePcmFile(
  pcmPath: string,
  sampleCount: number,
  options: TranscribeOptions,
): Promise<{ segments: SubtitleSegment[]; durationSec: number; detectedLanguage: string | null }> {
  const def = modelRegistry.get(options.modelId);
  if (def?.engine === 'tinyasr') {
    return transcribePcmFileWithTinyAsr(
      def,
      pcmPath,
      sampleCount,
      CACHE_DIR,
      {
        language: options.language,
        task: options.task,
        initialPrompt: options.initialPrompt,
        durationSec: options.durationSec,
        maxCharsPerLine: options.maxCharsPerLine,
        maxLines: options.maxLines,
        signal: options.signal,
        onModelProgress: options.onModelProgress,
        onTranscribeProgress: options.onTranscribeProgress,
      },
      emitModelStatusChange,
    );
  }
  const handle = await fsp.open(pcmPath, 'r');
  try {
    const frameRms = await scanPcmFileFrameRms(handle, sampleCount, 16_000);
    return await runWindowedTranscription({
      totalSamples: sampleCount,
      frameRms,
      readSlice: (startSample, endSample) => readPcmSliceFromFile(handle, startSample, endSample),
      options,
    });
  } finally {
    await handle.close();
  }
}

/**
 * In-memory transcription helper retained for lightweight callers.
 */
export async function transcribePcm16k(
  pcm16k: Float32Array,
  options: TranscribeOptions,
): Promise<{ segments: SubtitleSegment[]; durationSec: number; detectedLanguage: string | null }> {
  const def = modelRegistry.get(options.modelId);
  if (def?.engine === 'tinyasr') {
    return transcribePcm16kWithTinyAsr(
      def,
      pcm16k,
      CACHE_DIR,
      {
        language: options.language,
        task: options.task,
        initialPrompt: options.initialPrompt,
        durationSec: options.durationSec,
        maxCharsPerLine: options.maxCharsPerLine,
        maxLines: options.maxLines,
        signal: options.signal,
        onModelProgress: options.onModelProgress,
        onTranscribeProgress: options.onTranscribeProgress,
      },
      emitModelStatusChange,
    );
  }
  const frameRms = computeInMemoryFrameRms(pcm16k, 16_000);
  return runWindowedTranscription({
    totalSamples: pcm16k.length,
    frameRms,
    readSlice: async (startSample, endSample) => pcm16k.subarray(startSample, endSample),
    options,
  });
}
