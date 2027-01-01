export type WhisperQuantization = 'q8' | 'q4' | 'fp32';
export type WhisperModelTier = 'standard' | 'high-scale' | 'custom';
export type AsrEngineType = 'whisper' | 'tinyasr';

export interface WhisperModelDefinition {
  id: string;
  label: string;
  shortLabel: string;
  repoId: string;
  approxSizeMb: number;
  minRamGb: number;
  paramsLabel: string;
  tier: WhisperModelTier;
  dtype: WhisperQuantization;
  builtIn: boolean;
  engine?: AsrEngineType;
  tinyasrSource?: string;
}

export interface CustomWhisperModelConfig {
  id: string;
  label: string;
  repoId: string;
  approxSizeMb: number;
  minRamGb: number;
  dtype: WhisperQuantization;
}

export const BUILTIN_WHISPER_MODELS: ReadonlyArray<WhisperModelDefinition> = [
  {
    id: 'whisper-tiny',
    label: 'Whisper Tiny (Fast · Multilingual)',
    shortLabel: 'Whisper Tiny',
    repoId: 'Xenova/whisper-tiny',
    approxSizeMb: 42,
    minRamGb: 0.5,
    paramsLabel: '39M',
    tier: 'standard',
    dtype: 'q8',
    builtIn: true,
  },
  {
    id: 'whisper-base',
    label: 'Whisper Base (Balanced · Multilingual)',
    shortLabel: 'Whisper Base',
    repoId: 'Xenova/whisper-base',
    approxSizeMb: 77,
    minRamGb: 0.8,
    paramsLabel: '74M',
    tier: 'standard',
    dtype: 'q8',
    builtIn: true,
  },
  {
    id: 'whisper-small',
    label: 'Whisper Small (High-Scale · 244M)',
    shortLabel: 'Whisper Small',
    repoId: 'Xenova/whisper-small',
    approxSizeMb: 250,
    minRamGb: 1.5,
    paramsLabel: '244M',
    tier: 'high-scale',
    dtype: 'q8',
    builtIn: true,
  },
  {
    id: 'whisper-medium',
    label: 'Whisper Medium (High-Scale · 769M)',
    shortLabel: 'Whisper Medium',
    repoId: 'Xenova/whisper-medium',
    approxSizeMb: 770,
    minRamGb: 3.0,
    paramsLabel: '769M',
    tier: 'high-scale',
    dtype: 'q8',
    builtIn: true,
  },
  {
    id: 'whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo (Flagship · 809M)',
    shortLabel: 'Large v3 Turbo',
    repoId: 'onnx-community/whisper-large-v3-turbo',
    approxSizeMb: 850,
    minRamGb: 4.0,
    paramsLabel: '809M',
    tier: 'high-scale',
    dtype: 'q4',
    builtIn: true,
  },
  {
    id: 'tinyasr-auto',
    label: 'TinyASR Auto (Ultra-Fast · 75 Languages)',
    shortLabel: 'TinyASR Auto',
    repoId: 'TelegramMessenger/TinyASR (auto)',
    approxSizeMb: 42,
    minRamGb: 0.3,
    paramsLabel: '60M INT4',
    tier: 'standard',
    dtype: 'q4',
    builtIn: true,
    engine: 'tinyasr',
    tinyasrSource: 'auto',
  },
  {
    id: 'tinyasr-en-ru-uk',
    label: 'TinyASR EN/RU/UK (Ultra-Fast · Zipformer)',
    shortLabel: 'TinyASR EN/RU/UK',
    repoId: 'TelegramMessenger/TinyASR (en-ru-uk)',
    approxSizeMb: 35,
    minRamGb: 0.2,
    paramsLabel: '60M INT4',
    tier: 'standard',
    dtype: 'q4',
    builtIn: true,
    engine: 'tinyasr',
    tinyasrSource: 'en-ru-uk',
  },
  {
    id: 'tinyasr-es-it-pt',
    label: 'TinyASR EN/ES/IT/PT (Ultra-Fast · Zipformer)',
    shortLabel: 'TinyASR ES/IT/PT',
    repoId: 'TelegramMessenger/TinyASR (en-es-it-pt)',
    approxSizeMb: 35,
    minRamGb: 0.2,
    paramsLabel: '60M INT4',
    tier: 'standard',
    dtype: 'q4',
    builtIn: true,
    engine: 'tinyasr',
    tinyasrSource: 'en-es-it-pt',
  },
];

export const RECOMMENDED_CUSTOM_MODEL_TEMPLATES: ReadonlyArray<
  Omit<CustomWhisperModelConfig, 'id'> & { suggestedId: string; note: string }
> = [
  {
    suggestedId: 'distil-large-v3',
    label: 'Distil-Whisper Large v3 (English Fast)',
    repoId: 'distil-whisper/distil-large-v3',
    approxSizeMb: 760,
    minRamGb: 3.5,
    dtype: 'q8',
    note: 'Fast high-accuracy English distillation of Large v3',
  },
  {
    suggestedId: 'whisper-large-v3-onnx',
    label: 'Whisper Large v3 (Full Flagship)',
    repoId: 'onnx-community/whisper-large-v3-ONNX',
    approxSizeMb: 1550,
    minRamGb: 6.0,
    dtype: 'q4',
    note: 'Maximum multilingual accuracy (1.55B params · requires 6+ GB RAM)',
  },
  {
    suggestedId: 'whisper-small-en',
    label: 'Whisper Small English (.en)',
    repoId: 'Xenova/whisper-small.en',
    approxSizeMb: 250,
    minRamGb: 1.5,
    dtype: 'q8',
    note: 'Specialized English-only Small model with lower word error rate',
  },
];

const BUILTIN_ID_SET = new Set(BUILTIN_WHISPER_MODELS.map((m) => m.id));
const REPO_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}\/[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}$/;
const MODEL_ID_PATTERN = /^[a-z0-9][a-z0-9-]{2,47}$/;

export function slugifyModelId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function isValidRepoId(repoId: string): boolean {
  const trimmed = repoId.trim();
  if (!REPO_ID_PATTERN.test(trimmed)) return false;
  if (trimmed.includes('..')) return false;
  return true;
}

export function validateCustomModelInput(input: {
  id?: string;
  label?: string;
  repoId?: string;
  approxSizeMb?: number;
  minRamGb?: number;
  dtype?: string;
}): { model?: CustomWhisperModelConfig; error?: string } {
  const repoId = (input.repoId ?? '').trim();
  if (!isValidRepoId(repoId)) {
    return {
      error:
        'Repository ID must be a valid Hugging Face ONNX slug (e.g. onnx-community/whisper-large-v3-ONNX).',
    };
  }

  const label = (input.label ?? '').trim().slice(0, 64);
  if (label.length < 2) {
    return { error: 'Display name must be at least 2 characters.' };
  }

  const rawId = input.id?.trim() ? slugifyModelId(input.id) : slugifyModelId(repoId.split('/')[1] || label);
  if (!MODEL_ID_PATTERN.test(rawId)) {
    return { error: 'Model ID must be 3–48 lowercase letters, numbers, or hyphens.' };
  }
  if (BUILTIN_ID_SET.has(rawId)) {
    return { error: `Model ID "${rawId}" is reserved for a built-in Whisper model.` };
  }

  const rawSize = Number(input.approxSizeMb);
  const approxSizeMb = Number.isFinite(rawSize)
    ? Math.min(12000, Math.max(20, Math.round(rawSize)))
    : 750;

  const rawRam = Number(input.minRamGb);
  const minRamGb = Number.isFinite(rawRam)
    ? Number(Math.min(64, Math.max(0.5, rawRam)).toFixed(1))
    : 3.0;

  const dtype: WhisperQuantization =
    input.dtype === 'q4' || input.dtype === 'fp32' || input.dtype === 'q8' ? input.dtype : 'q8';

  return {
    model: {
      id: rawId,
      label,
      repoId,
      approxSizeMb,
      minRamGb,
      dtype,
    },
  };
}

export function sanitizeCustomModels(raw: unknown): CustomWhisperModelConfig[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomWhisperModelConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const res = validateCustomModelInput(item as CustomWhisperModelConfig);
    if (res.model && !seen.has(res.model.id)) {
      seen.add(res.model.id);
      out.push(res.model);
      if (out.length >= 12) break;
    }
  }
  return out;
}

export function customConfigToDefinition(cfg: CustomWhisperModelConfig): WhisperModelDefinition {
  return {
    id: cfg.id,
    label: cfg.label,
    shortLabel: cfg.label.split('(')[0].trim().slice(0, 22) || cfg.id,
    repoId: cfg.repoId,
    approxSizeMb: cfg.approxSizeMb,
    minRamGb: cfg.minRamGb,
    paramsLabel: 'Custom ONNX',
    tier: 'custom',
    dtype: cfg.dtype,
    builtIn: false,
  };
}

export function getAllModelDefinitions(
  customModels?: ReadonlyArray<CustomWhisperModelConfig> | null,
): WhisperModelDefinition[] {
  const customDefs = (customModels ?? []).map(customConfigToDefinition);
  return [...BUILTIN_WHISPER_MODELS, ...customDefs];
}

export function getModelLabel(
  modelId: string,
  customModels?: ReadonlyArray<CustomWhisperModelConfig> | null,
): string {
  const found = getAllModelDefinitions(customModels).find((m) => m.id === modelId);
  return found ? found.shortLabel : modelId;
}

export function isTinyAsrModelId(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  return BUILTIN_WHISPER_MODELS.some((m) => m.id === modelId && m.engine === 'tinyasr');
}
