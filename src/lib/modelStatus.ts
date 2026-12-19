import type { WhisperModelRuntimeState, WhisperModelStatus } from '../shared/types.ts';

export interface ModelStatusDisplay {
  state: WhisperModelRuntimeState;
  label: string;
  compactSuffix: string;
  dotClass: string;
  textClass: string;
  isBusy: boolean;
  progress: number | null;
}

export function getModelStatusDisplay(
  model: WhisperModelStatus | undefined,
  localPreloading = false,
): ModelStatusDisplay {
  if (!model) {
    return {
      state: localPreloading ? 'loading' : 'not_downloaded',
      label: localPreloading ? 'Loading...' : 'Checking status...',
      compactSuffix: localPreloading ? ' · Loading' : '',
      dotClass: localPreloading ? 'bg-[#2563EB] animate-pulse' : 'bg-[#CBD5E1] dark:bg-[#475569]',
      textClass: localPreloading
        ? 'text-[#2563EB] dark:text-[#60A5FA]'
        : 'text-[#64748B] dark:text-[#94A3B8]',
      isBusy: localPreloading,
      progress: null,
    };
  }

  if (model.inUse || model.status === 'in_use') {
    const countLabel = model.inUseCount > 1 ? `In use (${model.inUseCount} jobs)` : 'In use';
    return {
      state: 'in_use',
      label: countLabel,
      compactSuffix: ' · In use',
      dotClass: 'bg-[#2563EB] animate-pulse',
      textClass: 'text-[#2563EB] dark:text-[#60A5FA]',
      isBusy: false,
      progress: null,
    };
  }

  if (model.status === 'downloading') {
    const pct = model.downloadProgress ?? 0;
    return {
      state: 'downloading',
      label: `Downloading (${pct}%)`,
      compactSuffix: ` · Downloading ${pct}%`,
      dotClass: 'bg-[#2563EB] animate-pulse',
      textClass: 'text-[#2563EB] dark:text-[#60A5FA]',
      isBusy: true,
      progress: model.downloadProgress,
    };
  }

  if (model.loading || model.status === 'loading' || localPreloading) {
    return {
      state: 'loading',
      label: 'Loading into RAM...',
      compactSuffix: ' · Loading',
      dotClass: 'bg-[#D97706] animate-pulse',
      textClass: 'text-[#D97706] dark:text-[#FBBF24]',
      isBusy: true,
      progress: null,
    };
  }

  if (model.loaded || model.status === 'loaded') {
    const dtypeTag = model.effectiveDtype ? ` · ${model.effectiveDtype.toUpperCase()}` : '';
    return {
      state: 'loaded',
      label: `Loaded in RAM${dtypeTag}`,
      compactSuffix: ' · Ready in RAM',
      dotClass: 'bg-[#16A34A]',
      textClass: 'text-[#16A34A] dark:text-[#4ADE80]',
      isBusy: false,
      progress: 100,
    };
  }

  if (model.status === 'error' && model.lastError) {
    return {
      state: 'error',
      label: 'Load failed',
      compactSuffix: ' · Error',
      dotClass: 'bg-[#DC2626]',
      textClass: 'text-[#DC2626] dark:text-[#F87171]',
      isBusy: false,
      progress: null,
    };
  }

  if (model.cached || model.status === 'cached') {
    const sizeTag = model.diskSizeMb ? ` (${model.diskSizeMb} MB)` : '';
    return {
      state: 'cached',
      label: `Cached on disk${sizeTag}`,
      compactSuffix: ' · Cached',
      dotClass: 'bg-[#059669]',
      textClass: 'text-[#059669] dark:text-[#34D399]',
      isBusy: false,
      progress: null,
    };
  }

  return {
    state: 'not_downloaded',
    label: 'Downloads on first use',
    compactSuffix: '',
    dotClass: 'bg-[#94A3B8] dark:bg-[#475569]',
    textClass: 'text-[#64748B] dark:text-[#94A3B8]',
    isBusy: false,
    progress: null,
  };
}
