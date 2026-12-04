import fs from 'node:fs';
import path from 'node:path';
import { env, pipeline } from '@huggingface/transformers';
import type { SubtitleSegment, WhisperModelId, WhisperModelStatus } from '../src/shared/types.ts';
import {
  BUILTIN_WHISPER_MODELS,
  customConfigToDefinition,
  type CustomWhisperModelConfig,
  type WhisperModelDefinition,
} from '../src/shared/whisperModels.ts';
import { normalizeSegments } from './subtitleFormatters.ts';

const CACHE_DIR = path.resolve(process.cwd(), '.whisper-cache');
fs.mkdirSync(CACHE_DIR, { recursive: true });

env.cacheDir = CACHE_DIR;
env.allowLocalModels = true;
env.allowRemoteModels = true;

type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<{
  text?: string;
  chunks?: Array<{ text?: string; timestamp?: [number | null, number | null] }>;
}>;

interface ModelRuntimeState {
  instance: AsrPipeline | null;
  loadingPromise: Promise<AsrPipeline> | null;
  loading: boolean;
  downloadProgress: number | null;
  lastError: string | null;
}

const modelRegistry = new Map<string, WhisperModelDefinition>();
const runtimeState = new Map<string, ModelRuntimeState>();

function ensureRuntimeEntry(id: string): ModelRuntimeState {
  let st = runtimeState.get(id);
  if (!st) {
    st = {
      instance: null,
      loadingPromise: null,
      loading: false,
      downloadProgress: null,
      lastError: null,
    };
    runtimeState.set(id, st);
  }
  return st;
}

for (const def of BUILTIN_WHISPER_MODELS) {
  modelRegistry.set(def.id, def);
  ensureRuntimeEntry(def.id);
}

export function syncCustomWhisperModels(customModels: ReadonlyArray<CustomWhisperModelConfig>): void {
  const customIds = new Set(customModels.map((m) => m.id));

  // Remove deleted custom models from registry and release in-memory handles
  for (const [id, def] of Array.from(modelRegistry.entries())) {
    if (!def.builtIn && !customIds.has(id)) {
      modelRegistry.delete(id);
      runtimeState.delete(id);
    }
  }

  // Register or update active custom models
  for (const cfg of customModels) {
    const def = customConfigToDefinition(cfg);
    const prev = modelRegistry.get(def.id);
    modelRegistry.set(def.id, def);
    const st = ensureRuntimeEntry(def.id);
    if (prev && (prev.repoId !== def.repoId || prev.dtype !== def.dtype)) {
      st.instance = null;
      st.downloadProgress = null;
      st.lastError = null;
    }
  }
}

export function isRegisteredWhisperModel(modelId: string): boolean {
  return modelRegistry.has(modelId);
}

export function getRegisteredWhisperModels(): WhisperModelDefinition[] {
  return Array.from(modelRegistry.values());
}

function isModelCachedOnDisk(repoId: string): boolean {
  const modelDir = path.join(CACHE_DIR, ...repoId.split('/'));
  try {
    if (!fs.existsSync(modelDir)) return false;
    const onnxDir = path.join(modelDir, 'onnx');
    if (fs.existsSync(onnxDir)) {
      const files = fs.readdirSync(onnxDir);
      return files.some((f) => f.endsWith('.onnx'));
    }
    const entries = fs.readdirSync(modelDir);
    return entries.some((f) => f.endsWith('.onnx') || f === 'config.json');
  } catch {
    return false;
  }
}

export function getModelStatuses(): WhisperModelStatus[] {
  return Array.from(modelRegistry.values()).map((def) => {
    const st = ensureRuntimeEntry(def.id);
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
      cached: st.instance !== null || isModelCachedOnDisk(def.repoId),
      loading: st.loading,
      downloadProgress: st.downloadProgress,
      lastError: st.lastError,
    };
  });
}

export async function ensureWhisperModel(
  modelId: WhisperModelId,
  onStatusUpdate?: (progress: number | null, detail: string) => void,
): Promise<AsrPipeline> {
  const def = modelRegistry.get(modelId);
  if (!def) {
    throw new Error(`Whisper model "${modelId}" is not registered.`);
  }
  const st = ensureRuntimeEntry(modelId);

  if (st.instance) {
    return st.instance;
  }

  if (st.loadingPromise) {
    return st.loadingPromise;
  }

  st.loading = true;
  st.lastError = null;
  st.downloadProgress = 0;

  const fileProgress = new Map<string, number>();

  const makeProgressCallback = () => (info: {
    status?: string;
    file?: string;
    progress?: number;
  }) => {
    if (info.file && typeof info.progress === 'number') {
      fileProgress.set(info.file, info.progress);
      const values = Array.from(fileProgress.values());
      const avg = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
      st.downloadProgress = Math.min(99, Math.max(0, avg));
      onStatusUpdate?.(
        st.downloadProgress,
        `Loading ${def.shortLabel} (${st.downloadProgress}%)`,
      );
    } else if (info.status === 'ready') {
      st.downloadProgress = 100;
      onStatusUpdate?.(100, `${def.shortLabel} ready locally`);
    }
  };

  const loadPromise = (async () => {
    try {
      let asr: unknown;
      try {
        asr = await pipeline('automatic-speech-recognition', def.repoId, {
          dtype: def.dtype,
          progress_callback: makeProgressCallback(),
        });
      } catch (primaryErr) {
        // Fallback to q8 if a custom/turbo repo does not publish the requested q4/fp32 graph
        if (def.dtype !== 'q8') {
          fileProgress.clear();
          asr = await pipeline('automatic-speech-recognition', def.repoId, {
            dtype: 'q8',
            progress_callback: makeProgressCallback(),
          });
        } else {
          throw primaryErr;
        }
      }

      const typedAsr = asr as AsrPipeline;
      st.instance = typedAsr;
      st.loading = false;
      st.downloadProgress = 100;
      onStatusUpdate?.(100, `${def.shortLabel} loaded in local memory`);
      return typedAsr;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load Whisper model';
      st.loading = false;
      st.downloadProgress = null;
      st.lastError = msg;
      throw err;
    } finally {
      st.loadingPromise = null;
    }
  })();

  st.loadingPromise = loadPromise;
  return loadPromise;
}

export interface TranscribeOptions {
  modelId: WhisperModelId;
  language: string;
  durationSec: number | null;
  maxCharsPerLine?: number;
  maxLines?: 1 | 2 | 3;
  signal?: AbortSignal;
  onModelProgress?: (progress: number | null, detail: string) => void;
  onTranscribeProgress?: (progress: number, detail: string) => void;
}

interface AdaptiveWindow {
  startSample: number;
  endSample: number;
  hasSpeechEnergy: boolean;
}

/**
 * Computes RMS energy over 100ms frames to skip silent spans (eliminating Whisper
 * silence hallucinations) and place window splits on low-energy speech pauses between
 * 18s and 29s instead of slicing mid-word.
 */
function buildAdaptiveSpeechWindows(pcm16k: Float32Array, sampleRate: number): AdaptiveWindow[] {
  const totalSamples = pcm16k.length;
  if (totalSamples === 0) return [];

  const frameSize = Math.floor(sampleRate * 0.1); // 100ms frames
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

  const speechRmsThreshold = 0.0042;
  const minWindowFrames = 180; // 18s
  const targetWindowFrames = 260; // 26s
  const maxWindowFrames = 290; // 29s

  const windows: AdaptiveWindow[] = [];
  let cursorFrame = 0;

  while (cursorFrame < frameCount) {
    const remaining = frameCount - cursorFrame;
    let endFrame: number;

    if (remaining <= maxWindowFrames) {
      endFrame = frameCount;
    } else {
      // Search for the lowest-energy pause between 18s and 29s
      const searchStart = cursorFrame + minWindowFrames;
      const searchEnd = Math.min(frameCount - 1, cursorFrame + maxWindowFrames);
      let bestFrame = Math.min(frameCount, cursorFrame + targetWindowFrames);
      let bestEnergy = Infinity;

      for (let f = searchStart; f <= searchEnd; f++) {
        // 3-frame smoothing around candidate cut point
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
      if (frameRms[f] >= speechRmsThreshold) {
        activeFrames += 1;
        if (activeFrames >= 2) break;
      }
    }

    windows.push({
      startSample: cursorFrame * frameSize,
      endSample: Math.min(totalSamples, endFrame * frameSize),
      hasSpeechEnergy: activeFrames >= 2,
    });

    cursorFrame = endFrame;
  }

  // Fallback: if audio is extremely quiet across entire file, keep windows so user still gets a pass
  if (windows.length > 0 && windows.every((w) => !w.hasSpeechEnergy)) {
    return windows.map((w) => ({ ...w, hasSpeechEnergy: true }));
  }

  return windows;
}

export async function transcribePcm16k(
  pcm16k: Float32Array,
  options: TranscribeOptions,
): Promise<{ segments: SubtitleSegment[]; durationSec: number }> {
  const sampleRate = 16_000;
  const computedDuration = Number((pcm16k.length / sampleRate).toFixed(2));
  const totalDuration = options.durationSec ?? computedDuration;

  if (options.signal?.aborted) {
    throw new Error('Job canceled');
  }

  const transcriber = await ensureWhisperModel(options.modelId, options.onModelProgress);

  if (options.signal?.aborted) {
    throw new Error('Job canceled');
  }

  const windows = buildAdaptiveSpeechWindows(pcm16k, sampleRate);
  const speechWindows = windows.filter((w) => w.hasSpeechEnergy);
  const totalSpeechWindows = Math.max(1, speechWindows.length);
  const skippedSilenceCount = windows.length - speechWindows.length;

  const rawChunks: Array<{ text?: string; timestamp?: [number | null, number | null] }> = [];
  let processedSpeechIdx = 0;

  for (let w = 0; w < windows.length; w++) {
    if (options.signal?.aborted) {
      throw new Error('Job canceled');
    }

    const win = windows[w];
    if (!win.hasSpeechEnergy) {
      continue;
    }

    const slice = pcm16k.subarray(win.startSample, win.endSample);
    const windowOffsetSec = win.startSample / sampleRate;
    const windowDurationSec = slice.length / sampleRate;

    const basePct = Math.round((processedSpeechIdx / totalSpeechWindows) * 100);
    const skipNote = skippedSilenceCount > 0 ? ` (${skippedSilenceCount} silent skipped)` : '';
    options.onTranscribeProgress?.(
      Math.max(5, basePct),
      totalSpeechWindows === 1
        ? `Transcribing audio locally with Whisper...${skipNote}`
        : `Transcribing speech segment ${processedSpeechIdx + 1} of ${totalSpeechWindows}...${skipNote}`,
    );

    const callOptions: Record<string, unknown> = {
      return_timestamps: true,
      chunk_length_s: 30,
      stride_length_s: 5,
      task: 'transcribe',
    };

    if (options.language && options.language !== 'auto') {
      callOptions.language = options.language;
    }

    const result = await transcriber(slice, callOptions);

    if (Array.isArray(result.chunks) && result.chunks.length > 0) {
      for (const ch of result.chunks) {
        const ts0 =
          typeof ch.timestamp?.[0] === 'number'
            ? ch.timestamp[0] + windowOffsetSec
            : windowOffsetSec;
        const ts1 =
          typeof ch.timestamp?.[1] === 'number'
            ? ch.timestamp[1] + windowOffsetSec
            : Math.min(totalDuration, windowOffsetSec + windowDurationSec);
        rawChunks.push({
          text: ch.text,
          timestamp: [ts0, ts1],
        });
      }
    } else if (result.text && result.text.trim()) {
      rawChunks.push({
        text: result.text.trim(),
        timestamp: [windowOffsetSec, Math.min(totalDuration, windowOffsetSec + windowDurationSec)],
      });
    }

    processedSpeechIdx += 1;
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
  return { segments, durationSec: totalDuration };
}
