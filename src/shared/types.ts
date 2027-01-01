import type { CustomStylePreset, SubtitleStyle } from './subtitleStyles.ts';
import type {
  AsrEngineType,
  CustomWhisperModelConfig,
  WhisperModelTier,
  WhisperQuantization,
} from './whisperModels.ts';

export type {
  CustomStylePreset,
  SubtitleAlignment,
  SubtitleFontFamily,
  SubtitleHighlightMode,
  SubtitleStyle,
  SubtitleStylePreset,
  SubtitleStylePresetId,
  WatermarkPosition,
} from './subtitleStyles.ts';

export type {
  AsrEngineType,
  CustomWhisperModelConfig,
  WhisperModelDefinition,
  WhisperModelTier,
  WhisperQuantization,
} from './whisperModels.ts';

export type SubtitleFormat = 'srt' | 'vtt' | 'ass' | 'txt' | 'json' | 'burned_mp4';

export type WhisperModelId = string;

export type WhisperTask = 'transcribe' | 'translate';

export type VideoExportAspect = 'source' | '16:9' | '9:16' | '1:1';

export type VideoExportQuality = 'master' | 'high' | 'balanced' | 'compact';

export const VIDEO_QUALITY_OPTIONS: ReadonlyArray<{
  id: VideoExportQuality;
  label: string;
  shortLabel: string;
  crf: string;
  preset: string;
}> = [
  {
    id: 'master',
    label: 'Master (CRF 16 · Visually Lossless · Slow)',
    shortLabel: 'Master (CRF 16)',
    crf: '16',
    preset: 'slow',
  },
  {
    id: 'high',
    label: 'High (CRF 18 · Crisp · Medium)',
    shortLabel: 'High (CRF 18)',
    crf: '18',
    preset: 'medium',
  },
  {
    id: 'balanced',
    label: 'Balanced (CRF 23 · Fast)',
    shortLabel: 'Balanced (CRF 23)',
    crf: '23',
    preset: 'fast',
  },
  {
    id: 'compact',
    label: 'Compact (CRF 28 · Small File)',
    shortLabel: 'Compact (CRF 28)',
    crf: '28',
    preset: 'veryfast',
  },
];

export function sanitizeVideoExportQuality(raw: unknown): VideoExportQuality {
  if (raw === 'master' || raw === 'high' || raw === 'balanced' || raw === 'compact') {
    return raw;
  }
  return 'master';
}

export type JobSource = 'telegram' | 'local_upload';

export type MediaType = 'video' | 'audio' | 'voice';

export type JobStatus =
  | 'queued'
  | 'downloading'
  | 'extracting'
  | 'loading_model'
  | 'transcribing'
  | 'rendering'
  | 'sending'
  | 'completed'
  | 'failed'
  | 'canceled';

export interface SubtitleSegment {
  index: number;
  start: number;
  end: number;
  text: string;
}

export interface JobOutputFile {
  format: SubtitleFormat;
  fileName: string;
  sizeBytes: number;
}

export interface JobRecord {
  id: string;
  source: JobSource;
  senderName: string;
  chatId?: string;
  telegramMessageId?: number;
  fileName: string;
  mediaType: MediaType;
  fileSizeBytes: number;
  durationSec: number | null;
  model: WhisperModelId;
  language: string;
  requestedFormats: SubtitleFormat[];
  status: JobStatus;
  progress: number;
  stageDetail: string;
  priority: number;
  workerSlot: number | null;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  lastRetryReason: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  processingMs: number | null;
  errorMessage: string | null;
  detectedLanguage?: string | null;
  videoWidth?: number | null;
  videoHeight?: number | null;
  subtitleStyle?: SubtitleStyle;
  enhanceSpeech?: boolean;
  task?: WhisperTask;
  initialPrompt?: string;
  segmentCount: number;
  segments?: SubtitleSegment[];
  outputs: JobOutputFile[];
  sourceDeleted: boolean;
}

export interface ChatPreferences {
  formats: SubtitleFormat[];
  model: WhisperModelId;
  language: string;
  task?: WhisperTask;
  subtitleStyle?: SubtitleStyle;
}

export type WebhookEventType = 'completed' | 'failed';

export interface BotSettings {
  botEnabled: boolean;
  defaultModel: WhisperModelId;
  defaultLanguage: string;
  defaultFormats: SubtitleFormat[];
  defaultSubtitleStyle: SubtitleStyle;
  customStylePresets: CustomStylePreset[];
  customModels: CustomWhisperModelConfig[];
  allowedChatIds: string[];
  autoDeleteSourceMedia: boolean;
  maxDurationMinutes: number;
  queuePaused: boolean;
  maxConcurrentJobs: number;
  maxRetries: number;
  maxQueueDepth: number;
  maxQueuedPerChat: number;
  memoryGuardThresholdPct: number;
  defaultEnhanceSpeech: boolean;
  defaultTask: WhisperTask;
  defaultVideoQuality: VideoExportQuality;
  initialPrompt: string;
  telegramApiBaseUrl: string;
  retentionDays: number;
  telegramDailyLimitPerChat: number;
  webhookUrl: string;
  webhookEvents: WebhookEventType[];
  watchFolderEnabled: boolean;
}

export interface BotStatus {
  tokenConfigured: boolean;
  running: boolean;
  username: string | null;
  displayName: string | null;
  lastError: string | null;
  lastPollAt: string | null;
  activeChatsCount: number;
  botApiMode?: 'official' | 'local';
  botMaxFileMb?: number;
}

export type WhisperModelRuntimeState =
  | 'not_downloaded'
  | 'cached'
  | 'downloading'
  | 'loading'
  | 'loaded'
  | 'in_use'
  | 'error';

export interface WhisperModelStatus {
  id: WhisperModelId;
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
  cached: boolean;
  loaded: boolean;
  inUse: boolean;
  inUseCount: number;
  loading: boolean;
  status: WhisperModelRuntimeState;
  statusDetail: string | null;
  effectiveDtype: WhisperQuantization | null;
  diskSizeMb: number | null;
  lastLoadedAt: string | null;
  downloadProgress: number | null;
  lastError: string | null;
}

export interface WorkerSlotSnapshot {
  slotIndex: number;
  jobId: string | null;
  fileName: string | null;
  senderName: string | null;
  model: WhisperModelId | null;
  status: JobStatus | 'idle';
  stageDetail: string;
  progress: number;
  startedAt: string | null;
  attemptCount: number;
  maxAttempts: number;
}

export interface StagePoolCounts {
  ffmpegActive: number;
  ffmpegLimit: number;
  whisperActive: number;
  whisperLimit: number;
  deliveryActive: number;
  deliveryLimit: number;
}

export interface SystemDiagnostics {
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  ffprobeAvailable: boolean;
  nodeVersion: string;
  platform: string;
  arch: string;
  cpuCount: number;
  cpuUsagePct: number;
  memoryUsageMb: number;
  hostMemoryUsedPct: number;
  hostMemoryTotalMb: number;
  hostMemoryFreeMb: number;
  activeWorkers: number;
  maxWorkers: number;
  memoryGuardActive: boolean;
  stageCounts: StagePoolCounts;
  workerSlots: WorkerSlotSnapshot[];
  models: WhisperModelStatus[];
  passcodeEnabled: boolean;
  passcodeFromEnv: boolean;
}

export type LogLevel = 'info' | 'warn' | 'error';

export interface ActivityLogEntry {
  id: string;
  timestamp: string;
  level: LogLevel;
  category: 'bot' | 'worker' | 'whisper' | 'ffmpeg' | 'system';
  message: string;
  jobId?: string;
}

export interface QueueSnapshot {
  jobs: JobRecord[];
  settings: BotSettings;
  botStatus: BotStatus;
  diagnostics: SystemDiagnostics;
  logs: ActivityLogEntry[];
}

export type WsServerEvent =
  | { type: 'state:init'; payload: QueueSnapshot }
  | { type: 'job:created'; payload: JobRecord }
  | { type: 'job:updated'; payload: JobRecord }
  | { type: 'job:deleted'; payload: { id: string } }
  | { type: 'settings:updated'; payload: BotSettings }
  | { type: 'bot:status'; payload: BotStatus }
  | { type: 'diagnostics:updated'; payload: SystemDiagnostics }
  | { type: 'log:entry'; payload: ActivityLogEntry }
  | { type: 'logs:cleared' };

export const SUPPORTED_LANGUAGES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'auto', label: 'Auto-detect (Multilingual)' },
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ur', label: 'Urdu' },
  { code: 'ar', label: 'Arabic' },
  { code: 'ru', label: 'Russian' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'tr', label: 'Turkish' },
];

export const FORMAT_META: Record<
  SubtitleFormat,
  { label: string; shortLabel: string; ext: string; mime: string; description: string }
> = {
  srt: {
    label: 'SubRip (.srt)',
    shortLabel: 'SRT',
    ext: '.srt',
    mime: 'application/x-subrip; charset=utf-8',
    description: 'Universal subtitle format for media players and video editors',
  },
  vtt: {
    label: 'Styled WebVTT (.vtt)',
    shortLabel: 'VTT',
    ext: '.vtt',
    mime: 'text/vtt; charset=utf-8',
    description: 'Web-native captions with STYLE rules and cue positioning',
  },
  ass: {
    label: 'Styled SubStation (.ass)',
    shortLabel: 'ASS',
    ext: '.ass',
    mime: 'text/plain; charset=utf-8',
    description: 'Rich typography, colors, box opacity, and 9-point placement',
  },
  txt: {
    label: 'Plain Transcript (.txt)',
    shortLabel: 'TXT',
    ext: '.txt',
    mime: 'text/plain; charset=utf-8',
    description: 'Clean continuous text transcript without timecodes',
  },
  json: {
    label: 'Timestamped JSON (.json)',
    shortLabel: 'JSON',
    ext: '.json',
    mime: 'application/json; charset=utf-8',
    description: 'Structured segment array with start/end seconds and style metadata',
  },
  burned_mp4: {
    label: 'Burned-in Video (.mp4)',
    shortLabel: 'Burned MP4',
    ext: '.mp4',
    mime: 'video/mp4',
    description: 'Hard-subtitled video rendered locally via FFmpeg ASS filter',
  },
};
