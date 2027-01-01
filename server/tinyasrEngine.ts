import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  detectLanguage,
  downloadDetector,
  languages as TINYASR_LANGUAGES,
  loadModel,
  type Model,
  type Word,
} from 'tinyasr-node';
import type {
  SubtitleSegment,
  WhisperModelRuntimeState,
  WhisperModelStatus,
  WhisperTask,
} from '../src/shared/types.ts';
import { visualCharLength } from '../src/shared/subtitleStyles.ts';
import type { WhisperModelDefinition } from '../src/shared/whisperModels.ts';
import { normalizeSegments } from './subtitleFormatters.ts';

// Exact unpacked filenames & byte sizes from tinyasr-node@0.1.2 (TelegramMessenger/TinyASR)
const VAD_FILE = {
  name: 'silero_vad-4f4fd094f7d0.onnx',
  unpacked: 2_204_103,
};
const DETECTOR_FILE = {
  name: 'tinylid-40237963d601.bin',
  unpacked: 4_443_098,
};
const PACK_FILE_META: Record<string, { name: string; unpacked: number }> = {
  'en-ru-uk': {
    name: 'en-ru-uk-5215d4e6c90b.tzf',
    unpacked: 38_257_705,
  },
  'en-es-it-pt': {
    name: 'en-es-it-pt-7f2dcfcf16ab.tzf',
    unpacked: 36_923_569,
  },
};

const SUPPORTED_LANG_SET = new Set<string>(TINYASR_LANGUAGES);
const SUPPORTED_LANG_LOWER = new Map<string, string>(
  TINYASR_LANGUAGES.map((code) => [code.toLowerCase(), code]),
);
const DEFAULT_AUTO_FALLBACK_PACK = 'en-ru-uk';
const DISK_CACHE_TTL_MS = 10_000;

interface LoadedTinyAsrPack {
  source: string;
  model: Model;
  inUseCount: number;
  lastUsedAt: number;
  loadedAt: string;
}

interface TinyAsrUiState {
  loading: boolean;
  phase: 'idle' | 'downloading' | 'loading';
  statusDetail: string | null;
  downloadProgress: number | null;
  lastLoadedAt: string | null;
  lastError: string | null;
  lastUsedAt: number;
  inUseCount: number;
}

const loadedPacks = new Map<string, LoadedTinyAsrPack>();
const loadingPacks = new Map<string, Promise<LoadedTinyAsrPack>>();
const uiStates = new Map<string, TinyAsrUiState>();
const diskCacheInfo = new Map<
  string,
  { cached: boolean; diskSizeMb: number | null; checkedAt: number }
>();

function getTinyAsrCacheDir(baseCacheDir: string): string {
  const dir = path.join(baseCacheDir, 'tinyasr');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function ensureUiState(modelId: string): TinyAsrUiState {
  let st = uiStates.get(modelId);
  if (!st) {
    st = {
      loading: false,
      phase: 'idle',
      statusDetail: null,
      downloadProgress: null,
      lastLoadedAt: null,
      lastError: null,
      lastUsedAt: 0,
      inUseCount: 0,
    };
    uiStates.set(modelId, st);
  }
  return st;
}

function invalidateTinyAsrDiskCache(modelId?: string): void {
  if (modelId) {
    diskCacheInfo.delete(modelId);
  } else {
    diskCacheInfo.clear();
  }
}

function isFileExactSize(filePath: string, expectedBytes: number): boolean {
  try {
    return fs.statSync(filePath).size === expectedBytes;
  } catch {
    return false;
  }
}

function inspectTinyAsrDiskCache(
  def: WhisperModelDefinition,
  baseCacheDir: string,
): { cached: boolean; diskSizeMb: number | null } {
  const now = Date.now();
  const prev = diskCacheInfo.get(def.id);
  if (prev && now - prev.checkedAt < DISK_CACHE_TTL_MS) {
    return { cached: prev.cached, diskSizeMb: prev.diskSizeMb };
  }

  const dir = path.join(baseCacheDir, 'tinyasr');
  let cached = false;
  let diskSizeMb: number | null = null;

  try {
    if (fs.existsSync(dir)) {
      const hasVad = isFileExactSize(path.join(dir, VAD_FILE.name), VAD_FILE.unpacked);
      const source = def.tinyasrSource ?? 'auto';
      if (source === 'auto') {
        const hasDetector = isFileExactSize(
          path.join(dir, DETECTOR_FILE.name),
          DETECTOR_FILE.unpacked,
        );
        const entries = fs.readdirSync(dir);
        let tzfBytes = 0;
        let hasPack = false;
        for (const name of entries) {
          if (name.endsWith('.tzf')) {
            try {
              const sz = fs.statSync(path.join(dir, name)).size;
              if (sz > 1_000_000) {
                hasPack = true;
                tzfBytes += sz;
              }
            } catch {
              // Ignore transient file errors
            }
          }
        }
        cached = hasVad && hasDetector && hasPack;
        if (cached) {
          const totalBytes = VAD_FILE.unpacked + DETECTOR_FILE.unpacked + tzfBytes;
          diskSizeMb = Math.max(1, Math.round(totalBytes / (1024 * 1024)));
        }
      } else {
        const meta = PACK_FILE_META[source];
        if (meta) {
          const hasPack = isFileExactSize(path.join(dir, meta.name), meta.unpacked);
          cached = hasVad && hasPack;
          if (cached) {
            diskSizeMb = Math.max(1, Math.round((VAD_FILE.unpacked + meta.unpacked) / (1024 * 1024)));
          }
        }
      }
    }
  } catch {
    cached = false;
    diskSizeMb = null;
  }

  diskCacheInfo.set(def.id, { cached, diskSizeMb, checkedAt: now });
  return { cached, diskSizeMb };
}

function resolveModelLoaded(def: WhisperModelDefinition): boolean {
  const source = def.tinyasrSource ?? 'auto';
  if (source === 'auto') {
    return loadedPacks.size > 0;
  }
  return loadedPacks.has(source);
}

function resolveRuntimeStatus(
  st: TinyAsrUiState,
  loaded: boolean,
  cached: boolean,
): WhisperModelRuntimeState {
  if (st.inUseCount > 0) return 'in_use';
  if (st.loading) return st.phase === 'downloading' ? 'downloading' : 'loading';
  if (loaded) return 'loaded';
  if (st.lastError) return 'error';
  if (cached) return 'cached';
  return 'not_downloaded';
}

export function getTinyAsrModelStatus(
  def: WhisperModelDefinition,
  baseCacheDir: string,
): WhisperModelStatus {
  const st = ensureUiState(def.id);
  const disk = inspectTinyAsrDiskCache(def, baseCacheDir);
  const loaded = resolveModelLoaded(def);
  const cached = loaded || disk.cached;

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
    engine: 'tinyasr',
    cached,
    loaded,
    inUse: st.inUseCount > 0,
    inUseCount: st.inUseCount,
    loading: st.loading,
    status: resolveRuntimeStatus(st, loaded, cached),
    statusDetail: st.statusDetail,
    effectiveDtype: loaded ? 'q4' : null,
    diskSizeMb: disk.diskSizeMb,
    lastLoadedAt: st.lastLoadedAt,
    downloadProgress: st.downloadProgress,
    lastError: st.lastError,
  };
}

/**
 * Normalizes UI/BCP-47 language codes (e.g. "en-US", "pt-BR", "zh") to a code
 * recognized by tinyasr-node's 94-language registry.
 */
export function resolveTinyAsrLanguageCode(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === 'auto') return null;

  if (SUPPORTED_LANG_SET.has(trimmed)) return trimmed;
  const lowerMatch = SUPPORTED_LANG_LOWER.get(trimmed.toLowerCase());
  if (lowerMatch) return lowerMatch;

  // Common short aliases
  const lower = trimmed.toLowerCase();
  if (lower === 'zh' || lower.startsWith('zh-cn') || lower.startsWith('zh-sg')) return 'zh-Hans';
  if (lower.startsWith('zh-tw') || lower.startsWith('zh-hk')) return 'zh-Hant';
  if (lower === 'uz') return 'uz-Latn';
  if (lower === 'ku') return 'ku-Kurmanji';
  if (lower === 'sr') return 'sr-Cyrl';

  const base = lower.split(/[-_]/)[0];
  if (base && SUPPORTED_LANG_LOWER.has(base)) {
    return SUPPORTED_LANG_LOWER.get(base) ?? null;
  }
  return null;
}

/**
 * Extracts short vocabulary phrases from SubNest's freeform custom vocabulary prompt
 * so TinyASR's beam-search phrase boosting improves names and technical jargon.
 */
export function extractPhrasesFromPrompt(initialPrompt?: string): string[] {
  if (!initialPrompt || typeof initialPrompt !== 'string') return [];
  const rawParts = initialPrompt
    .slice(0, 400)
    .split(/[,;\n\r]+/)
    .map((part) => part.replace(/^["'“”‘’]+|["'“”‘’]+$/g, '').trim());

  const seen = new Set<string>();
  const phrases: string[] = [];
  for (const part of rawParts) {
    if (part.length < 2 || part.length > 80) continue;
    const wordCount = part.split(/\s+/).filter(Boolean).length;
    if (wordCount < 1 || wordCount > 6) continue;
    const key = part.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    phrases.push(part);
    if (phrases.length >= 40) break;
  }
  return phrases;
}

const SENTENCE_END_RE = /[.!?।॥。！？؟…]["'”’)\]]*$/;
const LEADING_PUNCT_RE = /^[,.;:!?।॥。！？、；：،؛)\]}>”’]+/;

/**
 * Converts TinyASR word-level timestamps into balanced subtitle cues, respecting
 * join flags, punctuation, natural pauses, and line/character budgets, then runs
 * SubNest's shared normalizer for consistent cue hygiene across engines.
 */
export function wordsToSubtitleSegments(
  words: ReadonlyArray<Word>,
  totalDuration: number,
  options?: {
    maxCharsPerLine?: number;
    maxLines?: 1 | 2 | 3;
  },
): SubtitleSegment[] {
  if (!Array.isArray(words) || words.length === 0) return [];

  const maxCharsPerLine = Math.min(84, Math.max(16, Math.round(options?.maxCharsPerLine ?? 42)));
  const maxLines = options?.maxLines ?? 2;
  const maxCueChars = Math.min(168, maxCharsPerLine * maxLines);
  const maxCueDurationSec = 6.5;
  const pauseSplitSec = 0.55;

  const rawChunks: Array<{ text: string; timestamp: [number, number] }> = [];
  let cueText = '';
  let cueStart = 0;
  let cueEnd = 0;
  let cueWordCount = 0;

  const flushCue = () => {
    const cleaned = cueText.replace(/\s+/g, ' ').trim();
    if (cleaned) {
      rawChunks.push({
        text: cleaned,
        timestamp: [cueStart, Math.max(cueStart + 0.1, cueEnd)],
      });
    }
    cueText = '';
    cueStart = 0;
    cueEnd = 0;
    cueWordCount = 0;
  };

  for (const w of words) {
    const token = typeof w.text === 'string' ? w.text : '';
    if (!token) continue;

    // Paragraph or explicit line breaks become natural cue boundaries
    if (/^\s*[\r\n]+\s*$/.test(token)) {
      flushCue();
      continue;
    }

    const start = Number.isFinite(w.start) ? Math.max(0, w.start) : cueEnd;
    const end = Number.isFinite(w.end) ? Math.max(start, w.end) : start + 0.15;
    const trimmed = token.trim();
    if (!trimmed) continue;

    const attachTight = Boolean(w.join) || LEADING_PUNCT_RE.test(trimmed);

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

    if (cueWordCount === 0) {
      cueStart = start;
      cueEnd = end;
      cueText = trimmed;
      cueWordCount = 1;
    } else {
      cueText = attachTight ? `${cueText}${trimmed}` : `${cueText} ${trimmed}`;
      cueEnd = Math.max(cueEnd, end);
      cueWordCount += 1;
    }

    if (
      SENTENCE_END_RE.test(trimmed) &&
      (cueWordCount >= 3 || visualCharLength(cueText) >= 18 || cueEnd - cueStart >= 2.2)
    ) {
      flushCue();
    }
  }

  flushCue();

  return normalizeSegments(rawChunks, totalDuration, {
    maxCharsPerLine: options?.maxCharsPerLine,
    maxLines: options?.maxLines,
  });
}

async function acquirePackModel(
  source: string,
  baseCacheDir: string,
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: number | null, detail: string) => void;
    label?: string;
  },
): Promise<{ entry: LoadedTinyAsrPack; release: () => void }> {
  const existing = loadedPacks.get(source);
  if (existing) {
    existing.inUseCount += 1;
    existing.lastUsedAt = Date.now();
    options.onProgress?.(100, `${options.label ?? `TinyASR (${source})`} ready in RAM`);
    let released = false;
    return {
      entry: existing,
      release: () => {
        if (released) return;
        released = true;
        existing.inUseCount = Math.max(0, existing.inUseCount - 1);
        existing.lastUsedAt = Date.now();
      },
    };
  }

  let promise = loadingPacks.get(source);
  if (!promise) {
    const cacheDir = getTinyAsrCacheDir(baseCacheDir);
    promise = (async () => {
      const model = await loadModel(source, {
        cacheDir,
        signal: options.signal,
        onProgress: ({ loaded, total }) => {
          const pct = total > 0 ? Math.min(99, Math.max(0, Math.round((loaded / total) * 100))) : 0;
          options.onProgress?.(
            pct,
            `Downloading TinyASR ${source} (${pct}%)`,
          );
        },
      });
      const entry: LoadedTinyAsrPack = {
        source,
        model,
        inUseCount: 0,
        lastUsedAt: Date.now(),
        loadedAt: new Date().toISOString(),
      };
      loadedPacks.set(source, entry);
      invalidateTinyAsrDiskCache();
      return entry;
    })();
    loadingPacks.set(source, promise);
    promise.finally(() => {
      loadingPacks.delete(source);
    });
  }

  const entry = await promise;
  entry.inUseCount += 1;
  entry.lastUsedAt = Date.now();
  let released = false;
  return {
    entry,
    release: () => {
      if (released) return;
      released = true;
      entry.inUseCount = Math.max(0, entry.inUseCount - 1);
      entry.lastUsedAt = Date.now();
    },
  };
}

export async function preloadTinyAsrModel(
  def: WhisperModelDefinition,
  baseCacheDir: string,
  onStatusUpdate?: (progress: number | null, detail: string) => void,
  onStatusChange?: () => void,
): Promise<void> {
  const st = ensureUiState(def.id);
  const preCached = inspectTinyAsrDiskCache(def, baseCacheDir).cached;
  const source = def.tinyasrSource ?? 'auto';

  st.loading = true;
  st.phase = preCached ? 'loading' : 'downloading';
  st.lastError = null;
  st.downloadProgress = preCached ? null : 0;
  st.statusDetail = preCached
    ? `Initializing ${def.shortLabel} from local cache...`
    : `Preparing ${def.shortLabel} download...`;
  onStatusChange?.();

  const report = (progress: number | null, detail: string) => {
    st.downloadProgress = progress;
    st.statusDetail = detail;
    if (progress !== null && progress < 100 && !preCached) {
      st.phase = 'downloading';
    } else if (progress === 100) {
      st.phase = 'loading';
    }
    onStatusUpdate?.(progress, detail);
    onStatusChange?.();
  };

  try {
    const cacheDir = getTinyAsrCacheDir(baseCacheDir);

    if (source === 'auto') {
      report(preCached ? null : 2, 'Preparing TinyASR language detector...');
      await downloadDetector({
        cacheDir,
        onProgress: ({ loaded, total }) => {
          const pct = total > 0 ? Math.min(20, Math.round((loaded / total) * 20)) : 5;
          report(pct, `Downloading language detector (${pct}%)`);
        },
      });
      const packToWarm = DEFAULT_AUTO_FALLBACK_PACK;
      const { release } = await acquirePackModel(packToWarm, baseCacheDir, {
        label: def.shortLabel,
        onProgress: (pct, detail) => {
          const scaled = pct !== null ? Math.min(99, 20 + Math.round(pct * 0.79)) : null;
          report(scaled, detail);
        },
      });
      release();
    } else {
      const { release } = await acquirePackModel(source, baseCacheDir, {
        label: def.shortLabel,
        onProgress: (pct, detail) => report(pct, detail),
      });
      release();
    }

    st.loading = false;
    st.phase = 'idle';
    st.downloadProgress = 100;
    st.lastLoadedAt = new Date().toISOString();
    st.lastUsedAt = Date.now();
    st.statusDetail = 'Loaded in RAM (INT4)';
    invalidateTinyAsrDiskCache(def.id);
    inspectTinyAsrDiskCache(def, baseCacheDir);
    onStatusUpdate?.(100, `${def.shortLabel} loaded in local memory (INT4)`);
    onStatusChange?.();
  } catch (err) {
    const msg = err instanceof Error ? err.message : `Failed to load ${def.shortLabel}`;
    st.loading = false;
    st.phase = 'idle';
    st.downloadProgress = null;
    st.statusDetail = null;
    st.lastError = msg;
    invalidateTinyAsrDiskCache(def.id);
    onStatusChange?.();
    throw err;
  }
}

export function evictIdleTinyAsrModels(
  excludeModelId?: string,
  excludeSource?: string,
  onStatusChange?: () => void,
): string[] {
  const candidates: LoadedTinyAsrPack[] = [];
  for (const entry of loadedPacks.values()) {
    if (entry.inUseCount > 0) continue;
    if (excludeSource && entry.source === excludeSource) continue;
    if (excludeModelId === 'tinyasr-en-ru-uk' && entry.source === 'en-ru-uk') continue;
    if (excludeModelId === 'tinyasr-es-it-pt' && entry.source === 'en-es-it-pt') continue;
    candidates.push(entry);
  }
  candidates.sort((a, b) => a.lastUsedAt - b.lastUsedAt);

  const evicted: string[] = [];
  for (const entry of candidates) {
    loadedPacks.delete(entry.source);
    try {
      entry.model.close();
    } catch {
      // Ignore native close errors
    }
    evicted.push(`tinyasr:${entry.source}`);
  }

  if (evicted.length > 0) {
    for (const st of uiStates.values()) {
      if (st.inUseCount === 0 && !st.loading) {
        st.statusDetail = null;
        st.downloadProgress = null;
      }
    }
    onStatusChange?.();
  }
  return evicted;
}

/**
 * Streams a raw f32le 16 kHz mono PCM file into a temporary 16-bit PCM WAV file
 * in 1 MB chunks so multi-hour recordings transcribe with constant low RAM.
 */
async function writePcmF32AsTempWav(
  pcmPath: string,
  sampleCount: number,
  wavPath: string,
  signal?: AbortSignal,
): Promise<void> {
  const sampleRate = 16_000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const dataBytes = sampleCount * 2;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  header.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(dataBytes, 40);

  const srcHandle = await fsp.open(pcmPath, 'r');
  const dstHandle = await fsp.open(wavPath, 'w');
  try {
    await dstHandle.write(header, 0, 44, 0);

    const chunkSamples = 256 * 1024; // 1 MB f32le -> 512 KB s16le
    const f32Bytes = new ArrayBuffer(chunkSamples * 4);
    const f32ReadView = new Uint8Array(f32Bytes);
    const s16Buf = Buffer.allocUnsafe(chunkSamples * 2);

    let readPos = 0;
    let writePos = 44;
    const maxReadBytes = sampleCount * 4;

    while (readPos < maxReadBytes) {
      if (signal?.aborted) {
        throw new Error('Job canceled');
      }
      const toRead = Math.min(f32ReadView.byteLength, maxReadBytes - readPos);
      const { bytesRead } = await srcHandle.read(f32ReadView, 0, toRead, readPos);
      if (bytesRead < 4) break;

      const samples = Math.floor(bytesRead / 4);
      const floats = new Float32Array(f32Bytes, 0, samples);
      for (let i = 0; i < samples; i++) {
        const clamped = Math.max(-1, Math.min(1, floats[i]));
        s16Buf.writeInt16LE(clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767), i * 2);
      }

      await dstHandle.write(s16Buf, 0, samples * 2, writePos);
      readPos += samples * 4;
      writePos += samples * 2;
    }

    const actualDataBytes = writePos - 44;
    if (actualDataBytes !== dataBytes) {
      const sizePatch = Buffer.alloc(4);
      sizePatch.writeUInt32LE(36 + actualDataBytes, 0);
      await dstHandle.write(sizePatch, 0, 4, 4);
      sizePatch.writeUInt32LE(actualDataBytes, 0);
      await dstHandle.write(sizePatch, 0, 4, 40);
    }
  } finally {
    await srcHandle.close().catch(() => {});
    await dstHandle.close().catch(() => {});
  }
}

export interface TinyAsrTranscribeOptions {
  language: string;
  task?: WhisperTask;
  initialPrompt?: string;
  durationSec: number | null;
  maxCharsPerLine?: number;
  maxLines?: 1 | 2 | 3;
  signal?: AbortSignal;
  onModelProgress?: (progress: number | null, detail: string) => void;
  onTranscribeProgress?: (progress: number, detail: string) => void;
}

function getPackSupportedLangs(source: string): string[] | null {
  if (source === 'en-ru-uk') return ['en', 'ru', 'uk'];
  if (source === 'en-es-it-pt') return ['en', 'es', 'it', 'pt'];
  return null;
}

async function runTinyAsrTranscription(
  def: WhisperModelDefinition,
  audioInput: string | Float32Array,
  sampleRate: number | undefined,
  totalDurationFallback: number,
  baseCacheDir: string,
  options: TinyAsrTranscribeOptions,
  onStatusChange?: () => void,
): Promise<{ segments: SubtitleSegment[]; durationSec: number; detectedLanguage: string | null }> {
  if (options.signal?.aborted) {
    throw new Error('Job canceled');
  }

  const st = ensureUiState(def.id);
  st.inUseCount += 1;
  st.lastUsedAt = Date.now();
  st.lastError = null;
  st.statusDetail = `Transcribing (${st.inUseCount} active)`;
  onStatusChange?.();

  let releasePack: (() => void) | null = null;
  try {
    const cacheDir = getTinyAsrCacheDir(baseCacheDir);
    const configuredSource = def.tinyasrSource ?? 'auto';
    const normalizedRequestedLang = resolveTinyAsrLanguageCode(options.language);

    let packSource = configuredSource;
    let recognitionLang: string | undefined = normalizedRequestedLang ?? undefined;
    let detectedLanguage: string | null = normalizedRequestedLang;

    if (options.task === 'translate') {
      options.onTranscribeProgress?.(
        5,
        'TinyASR transcribes in the spoken language; switch to a Whisper model for English translation.',
      );
    }

    if (configuredSource === 'auto') {
      if (normalizedRequestedLang) {
        packSource = normalizedRequestedLang;
      } else {
        st.phase = 'loading';
        options.onModelProgress?.(null, 'Detecting spoken language locally with TinyASR...');
        options.onTranscribeProgress?.(8, 'Detecting spoken language locally with TinyASR...');
        try {
          const detected = await detectLanguage(audioInput, {
            cacheDir,
            sampleRate,
            signal: options.signal,
          });
          if (detected?.language) {
            const validCode = resolveTinyAsrLanguageCode(detected.language) ?? detected.language;
            packSource = validCode;
            recognitionLang = validCode;
            detectedLanguage = validCode;
            options.onTranscribeProgress?.(
              14,
              `Detected language: ${validCode} (${Math.round(detected.probability * 100)}%)`,
            );
          } else {
            packSource = DEFAULT_AUTO_FALLBACK_PACK;
            recognitionLang = undefined;
            detectedLanguage = null;
          }
        } catch (err) {
          if (options.signal?.aborted) throw new Error('Job canceled');
          packSource = DEFAULT_AUTO_FALLBACK_PACK;
          recognitionLang = undefined;
          detectedLanguage = null;
          const msg = err instanceof Error ? err.message : 'Language detection unavailable';
          options.onTranscribeProgress?.(14, `${msg} — falling back to EN/RU/UK pack`);
        }
      }
    } else {
      // For fixed multilingual packs, only pass language hint if the pack actually includes it
      const packLangs = getPackSupportedLangs(configuredSource);
      if (packLangs && recognitionLang && !packLangs.includes(recognitionLang)) {
        recognitionLang = undefined;
      }
    }

    if (options.signal?.aborted) {
      throw new Error('Job canceled');
    }

    const acquired = await acquirePackModel(packSource, baseCacheDir, {
      label: def.shortLabel,
      signal: options.signal,
      onProgress: (pct, detail) => {
        st.downloadProgress = pct;
        st.statusDetail = detail;
        options.onModelProgress?.(pct, detail);
        onStatusChange?.();
      },
    });
    releasePack = acquired.release;
    st.lastLoadedAt = acquired.entry.loadedAt;
    st.downloadProgress = 100;
    st.statusDetail = `Transcribing (${st.inUseCount} active)`;
    onStatusChange?.();

    if (options.signal?.aborted) {
      throw new Error('Job canceled');
    }

    const phrases = extractPhrasesFromPrompt(options.initialPrompt);
    const transcribingLabel =
      options.task === 'translate'
        ? `Transcribing locally with ${def.shortLabel} (original language — translation requires Whisper)...`
        : `Transcribing locally with ${def.shortLabel}...`;
    options.onTranscribeProgress?.(25, transcribingLabel);

    const transcript = await acquired.entry.model.transcribe(audioInput, {
      language: recognitionLang,
      phrases: phrases.length > 0 ? phrases : undefined,
      beam: 4,
      sampleRate,
      signal: options.signal,
    });

    const totalDuration = options.durationSec ?? (transcript.duration || totalDurationFallback);
    const resolvedDetected = transcript.language || detectedLanguage || null;

    options.onTranscribeProgress?.(92, 'Formatting subtitle cues...');
    const segments = wordsToSubtitleSegments(transcript.words, totalDuration, {
      maxCharsPerLine: options.maxCharsPerLine,
      maxLines: options.maxLines,
    });

    // If TinyASR produced text without individual word entries, preserve a single fallback cue
    const finalSegments =
      segments.length === 0 && transcript.text.trim()
        ? normalizeSegments(
            [{ text: transcript.text.trim(), timestamp: [0, Math.max(0.5, totalDuration)] }],
            totalDuration,
            { maxCharsPerLine: options.maxCharsPerLine, maxLines: options.maxLines },
          )
        : segments;

    options.onTranscribeProgress?.(100, `Completed local ${def.shortLabel} transcription`);
    return {
      segments: finalSegments,
      durationSec: Number(totalDuration.toFixed(2)),
      detectedLanguage: resolvedDetected,
    };
  } catch (err) {
    if (options.signal?.aborted) {
      throw new Error('Job canceled');
    }
    st.lastError = err instanceof Error ? err.message : `Failed to transcribe with ${def.shortLabel}`;
    throw err;
  } finally {
    releasePack?.();
    st.inUseCount = Math.max(0, st.inUseCount - 1);
    st.lastUsedAt = Date.now();
    if (st.inUseCount === 0) {
      st.statusDetail = resolveModelLoaded(def) ? 'Loaded in RAM (INT4)' : null;
    } else {
      st.statusDetail = `Transcribing (${st.inUseCount} active)`;
    }
    onStatusChange?.();
  }
}

export async function transcribePcmFileWithTinyAsr(
  def: WhisperModelDefinition,
  pcmPath: string,
  sampleCount: number,
  baseCacheDir: string,
  options: TinyAsrTranscribeOptions,
  onStatusChange?: () => void,
): Promise<{ segments: SubtitleSegment[]; durationSec: number; detectedLanguage: string | null }> {
  const computedDuration = Number((sampleCount / 16_000).toFixed(2));
  const tmpWavPath = path.join(os.tmpdir(), `subnest-tinyasr-${crypto.randomUUID()}.wav`);
  try {
    options.onTranscribeProgress?.(3, 'Preparing audio stream for TinyASR...');
    await writePcmF32AsTempWav(pcmPath, sampleCount, tmpWavPath, options.signal);
    return await runTinyAsrTranscription(
      def,
      tmpWavPath,
      undefined,
      computedDuration,
      baseCacheDir,
      options,
      onStatusChange,
    );
  } finally {
    await fsp.unlink(tmpWavPath).catch(() => {});
  }
}

export async function transcribePcm16kWithTinyAsr(
  def: WhisperModelDefinition,
  pcm16k: Float32Array,
  baseCacheDir: string,
  options: TinyAsrTranscribeOptions,
  onStatusChange?: () => void,
): Promise<{ segments: SubtitleSegment[]; durationSec: number; detectedLanguage: string | null }> {
  const computedDuration = Number((pcm16k.length / 16_000).toFixed(2));
  return runTinyAsrTranscription(
    def,
    pcm16k,
    16_000,
    computedDuration,
    baseCacheDir,
    options,
    onStatusChange,
  );
}
