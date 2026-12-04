import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  FORMAT_META,
  SUPPORTED_LANGUAGES,
  type CustomWhisperModelConfig,
  type SubtitleAlignment,
  type SubtitleFormat,
  type SubtitleStyle,
  type WhisperModelId,
} from '../shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getAlignmentLabel,
  getPresetStyle,
  SUBTITLE_FONTS,
  SUBTITLE_STYLE_PRESETS,
} from '../shared/subtitleStyles.ts';
import { getAllModelDefinitions, getModelLabel } from '../shared/whisperModels.ts';

type PreviewMode =
  | 'start'
  | 'format'
  | 'model'
  | 'style'
  | 'progress'
  | 'completed'
  | 'restyle'
  | 'failed'
  | 'status'
  | 'help';

type ModelTab = 'models' | 'languages';
type StyleTab = 'presets' | 'type' | 'position' | 'colors';

interface TelegramBotPreviewProps {
  botUsername: string | null;
  model: WhisperModelId;
  customModels?: CustomWhisperModelConfig[];
  language: string;
  formats: SubtitleFormat[];
  subtitleStyle?: SubtitleStyle;
  autoDeleteSourceMedia: boolean;
  maxDurationMinutes?: number;
  onToggleFormat: (fmt: SubtitleFormat) => void;
  onSetFormats: (formats: SubtitleFormat[], label: string) => void;
  onSelectModel: (model: WhisperModelId) => void;
  onSelectLanguage: (language: string) => void;
  onUpdateStyle: (style: SubtitleStyle, feedback?: string) => void;
  onApplyPreset: (preset: {
    model: WhisperModelId;
    formats: SubtitleFormat[];
    label: string;
  }) => void;
}

const ALL_FORMATS: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];

const HOME_PRESETS: ReadonlyArray<{
  id: 'fast_voice' | 'accurate_video' | 'high_scale' | 'burned_mp4';
  shortLabel: string;
  label: string;
  model: WhisperModelId;
  formats: SubtitleFormat[];
}> = [
  {
    id: 'fast_voice',
    shortLabel: 'Fast Voice',
    label: 'Fast Voice (Tiny · SRT + TXT)',
    model: 'whisper-tiny',
    formats: ['srt', 'txt'],
  },
  {
    id: 'accurate_video',
    shortLabel: 'Accurate Video',
    label: 'Accurate Video (Base · SRT + VTT)',
    model: 'whisper-base',
    formats: ['srt', 'vtt'],
  },
  {
    id: 'high_scale',
    shortLabel: 'High-Scale ★',
    label: 'High-Scale Studio (Small ★ · SRT + VTT + ASS)',
    model: 'whisper-small',
    formats: ['srt', 'vtt', 'ass'],
  },
  {
    id: 'burned_mp4',
    shortLabel: 'Burned MP4',
    label: 'Burned MP4 (Base · SRT + ASS + MP4)',
    model: 'whisper-base',
    formats: ['srt', 'ass', 'burned_mp4'],
  },
];

const FORMAT_BUNDLES: ReadonlyArray<{
  label: string;
  formats: SubtitleFormat[];
}> = [
  { label: 'SRT + VTT', formats: ['srt', 'vtt'] },
  { label: 'Creator Pack', formats: ['srt', 'vtt', 'ass', 'txt'] },
  { label: 'SRT + Burned MP4', formats: ['srt', 'ass', 'burned_mp4'] },
];

const STYLE_COLORS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: 'White', hex: '#FFFFFF' },
  { label: 'Gold', hex: '#FDE047' },
  { label: 'Cyan', hex: '#38BDF8' },
  { label: 'Mint', hex: '#4ADE80' },
  { label: 'Coral', hex: '#FB7185' },
  { label: 'Lime', hex: '#BEF264' },
];

const FONT_SIZES = [16, 18, 20, 22, 24, 28, 32, 36];
const MAX_CHARS_OPTIONS = [28, 34, 42, 48, 56];
const MAX_LINES_OPTIONS: Array<1 | 2 | 3> = [1, 2, 3];
const MARGIN_OPTIONS = [16, 28, 36, 48, 64, 96, 120];
const OPACITY_OPTIONS = [35, 55, 75, 90];
const OUTLINE_OPTIONS = [0, 1, 2, 3, 4];

function buildProgressBar(pct: number): string {
  const filled = Math.round((pct / 100) * 10);
  return `${'▓'.repeat(filled)}${'░'.repeat(10 - filled)} ${pct}%`;
}

function nextInCycle<T>(list: readonly T[], current: T): T {
  const idx = list.indexOf(current);
  return list[(idx + 1) % list.length];
}

function isSameFormatSet(a: SubtitleFormat[], b: SubtitleFormat[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((f) => set.has(f));
}

const BTN_BASE =
  'truncate rounded-md border px-2 py-2 text-[11px] font-medium transition-colors sm:py-1.5';
const BTN_DEFAULT =
  'border-[#CBD5E1] bg-[#FFFFFF]/90 text-[#1E293B] hover:border-[#2563EB] hover:text-[#1D4ED8] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#E2E8F0] dark:hover:border-[#60A5FA] dark:hover:text-[#93C5FD]';
const BTN_ACTIVE =
  'border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]';
const BTN_NAV =
  'border-[#CBD5E1] bg-[#FFFFFF]/90 text-[#334155] hover:bg-[#FFFFFF] hover:text-[#0F172A] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155] dark:hover:text-[#F8FAFC]';
const BTN_DANGER =
  'border-[#FECACA] bg-[#FFFFFF] text-[#DC2626] hover:bg-[#FEF2F2] dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]';

export function TelegramBotPreview({
  botUsername,
  model,
  customModels,
  language,
  formats,
  subtitleStyle,
  autoDeleteSourceMedia,
  maxDurationMinutes = 60,
  onToggleFormat,
  onSetFormats,
  onSelectModel,
  onSelectLanguage,
  onUpdateStyle,
  onApplyPreset,
}: TelegramBotPreviewProps) {
  const [mode, setMode] = useState<PreviewMode>('start');
  const [modelTab, setModelTab] = useState<ModelTab>('models');
  const [styleTab, setStyleTab] = useState<StyleTab>('presets');
  const [previewCanceled, setPreviewCanceled] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(1);
  const [completedStyle, setCompletedStyle] = useState<SubtitleStyle | null>(null);
  const [simNotice, setSimNotice] = useState<string | null>(null);

  const activeStyle = subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
  const shownCompletedStyle = completedStyle ?? activeStyle;

  const stylePresetName = (style: SubtitleStyle) =>
    SUBTITLE_STYLE_PRESETS.find((p) => p.id === style.presetId)?.name ??
    `Custom (${style.fontFamily})`;

  const allModels = getAllModelDefinitions(customModels);
  const currentModelDef = allModels.find((m) => m.id === model);
  const modelLabel = getModelLabel(model, customModels);
  const langLabel =
    SUPPORTED_LANGUAGES.find((l) => l.code === language)?.label ?? language.toUpperCase();
  const formatList = formats.map((f) => FORMAT_META[f].shortLabel).join(', ');
  const handleDisplay = botUsername ? `@${botUsername}` : '@subnest_bot';

  const openFromJobCard = (target: PreviewMode, label: string) => {
    setMode(target);
    if (target === 'model') setModelTab('models');
    if (target === 'style') setStyleTab('presets');
    setSimNotice(`Opened ${label} as a new message so the job receipt stays intact.`);
  };

  const handleToggleFormatClick = (fmt: SubtitleFormat) => {
    if (formats.includes(fmt) && formats.length === 1) {
      setSimNotice('At least one output format must stay enabled.');
      return;
    }
    setSimNotice(null);
    onToggleFormat(fmt);
  };

  const handleApplyRestyle = (targetStyle: SubtitleStyle, label: string, reburn: boolean) => {
    setCompletedStyle(targetStyle);
    setMode('completed');
    setSimNotice(
      reburn
        ? `Restyled with ${label} + re-burned MP4 and delivered fresh files.`
        : `Re-exported styled SRT, VTT & ASS with ${label} instantly (no Whisper re-run).`,
    );
  };

  const primaryTabs: ReadonlyArray<[PreviewMode, string]> = [
    ['start', '/start'],
    ['format', '/format'],
    ['model', '/model'],
    ['style', '/style'],
    ['progress', 'Live'],
    ['completed', 'Done'],
    ['failed', 'Failed'],
  ];

  const activePrimaryTab: PreviewMode =
    mode === 'restyle' ? 'completed' : mode === 'status' || mode === 'help' ? 'start' : mode;

  return (
    <section
      aria-label="Live Telegram card preview"
      className="flex h-full flex-col rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]"
    >
      <div className="space-y-3 border-b border-[#E2E8F0] px-4 py-3.5 sm:px-5 dark:border-[#1E293B]">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
            Live Telegram UI Preview
          </h2>
          <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
            Interactive mirror of every Telegram card, sub-menu, and job action
          </p>
        </div>

        <div className="no-scrollbar flex max-w-full items-center gap-1 overflow-x-auto rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
          {primaryTabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                setSimNotice(null);
                if (id === 'progress') {
                  setPreviewCanceled(false);
                  setPreviewAttempt(1);
                }
              }}
              className={`min-h-[32px] flex-1 shrink-0 whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium transition-colors sm:min-h-0 sm:px-2 ${
                activePrimaryTab === id
                  ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                  : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Simulated Telegram Chat Canvas */}
      <div className="flex flex-1 flex-col justify-between bg-[#F1F5F9] p-4 dark:bg-[#0B1120]">
        <div>
          <div className="mb-2.5 flex items-center justify-between text-[11px] text-[#64748B] dark:text-[#94A3B8]">
            <span className="font-mono font-medium text-[#334155] dark:text-[#CBD5E1]">
              {handleDisplay}
            </span>
            <span className="font-mono tabular-nums">HTML · Inline Keyboard</span>
          </div>

          {simNotice && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] px-2.5 py-1.5 text-[11px] text-[#1D4ED8] dark:border-[#1E3A8A] dark:bg-[#172554]/60 dark:text-[#93C5FD]">
              <span>{simNotice}</span>
              <button
                type="button"
                onClick={() => setSimNotice(null)}
                className="shrink-0 font-mono text-[10px] underline-offset-2 hover:underline"
              >
                Hide
              </button>
            </div>
          )}

          {/* Bot Message Bubble */}
          <div className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5 text-xs leading-relaxed text-[#0F172A] dark:border-[#1E293B] dark:bg-[#0F172A] dark:text-[#F1F5F9]">
            {mode === 'start' && (
              <div className="space-y-2.5">
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  SubNest · On-Device Whisper Subtitles
                </p>
                <p className="text-[#475569] dark:text-[#94A3B8]">
                  Send any video, audio file, voice note, or video note to transcribe locally with
                  Whisper ONNX + FFmpeg.
                </p>
                <div className="space-y-1 border-t border-[#F1F5F9] pt-2 text-[11px] dark:border-[#1E293B]">
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Model:</span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {modelLabel}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Language:
                    </span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {langLabel}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Outputs:
                    </span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {formatList}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Style:</span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {stylePresetName(activeStyle)} · {activeStyle.fontSize}px ·{' '}
                      {getAlignmentLabel(activeStyle.alignment)}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Privacy:
                    </span>{' '}
                    <span className="text-[#475569] dark:text-[#94A3B8]">
                      {autoDeleteSourceMedia
                        ? 'Auto-delete raw media enabled'
                        : 'Source retention enabled'}
                    </span>
                  </p>
                </div>
                <p className="text-[11px] italic text-[#64748B] dark:text-[#94A3B8]">
                  Pick a one-tap preset or configure options below.
                </p>
              </div>
            )}

            {mode === 'format' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Subtitle Output Formats
                </p>
                <p className="text-[11px]">
                  <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Active:</span>{' '}
                  <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">{formatList}</span>
                </p>
                <p className="text-[#475569] dark:text-[#94A3B8]">
                  Tap any format below to toggle it. ASS, WebVTT, and Burned MP4 carry your custom
                  subtitle style.
                </p>
                <p className="text-[11px] italic text-[#64748B] dark:text-[#94A3B8]">
                  Quick bundles below update formats without changing your Whisper model.
                </p>
              </div>
            )}

            {mode === 'model' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Whisper Engine &amp; Language
                </p>
                <div className="space-y-1 text-[11px]">
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Model:</span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {modelLabel}
                    </span>{' '}
                    {currentModelDef && (
                      <span className="text-[#64748B] dark:text-[#94A3B8]">
                        ({currentModelDef.paramsLabel} · {currentModelDef.dtype.toUpperCase()} · ≥
                        {currentModelDef.minRamGb} GB RAM)
                      </span>
                    )}
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Language:
                    </span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {langLabel}
                    </span>
                  </p>
                </div>
                <p className="text-[11px] italic text-[#64748B] dark:text-[#94A3B8]">
                  {modelTab === 'models'
                    ? 'Tiny/Base prioritize speed · Small, Medium & Large v3 Turbo (★) deliver high-scale accuracy.'
                    : 'Select Auto-detect or lock a specific spoken language (all 15 supported).'}
                </p>
              </div>
            )}

            {mode === 'style' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Subtitle Design &amp; Placement
                </p>
                <div className="space-y-1 text-[11px]">
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Preset:
                    </span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {stylePresetName(activeStyle)}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Type:</span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {activeStyle.fontFamily} · {activeStyle.fontSize}px
                      {activeStyle.bold ? ' Bold' : ''}
                      {activeStyle.italic ? ' Italic' : ''}
                      {activeStyle.uppercase ? ' CAPS' : ''}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Wrap:</span>{' '}
                    <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                      {activeStyle.maxCharsPerLine} chars × {activeStyle.maxLines}L
                    </span>{' '}
                    ·{' '}
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Margin:
                    </span>{' '}
                    <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                      {activeStyle.marginV}px
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Color:</span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {activeStyle.textColor}
                    </span>{' '}
                    ·{' '}
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Backdrop:
                    </span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {activeStyle.backgroundMode === 'box'
                        ? `Box (${activeStyle.backgroundOpacity}%)`
                        : `Outline ${activeStyle.outlineWidth}px`}
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Position:
                    </span>{' '}
                    <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                      {getAlignmentLabel(activeStyle.alignment)}
                    </span>
                  </p>
                </div>
                <p className="text-[11px] italic text-[#64748B] dark:text-[#94A3B8]">
                  Applies to styled ASS, WebVTT, and burned-in MP4 exports.
                </p>
              </div>
            )}

            {mode === 'progress' && (
              <div className="space-y-2">
                {previewCanceled ? (
                  <>
                    <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Job Canceled</p>
                    <p className="font-mono text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                      interview_clip_1080p.mp4
                    </p>
                    <p className="text-[11px] italic text-[#64748B] dark:text-[#94A3B8]">
                      Processing was stopped and temporary audio buffers cleared.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                      Processing Locally · Slot 1
                      {previewAttempt > 1 ? ` · Attempt ${previewAttempt}/3` : ''}
                    </p>
                    <p className="font-mono text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                      interview_clip_1080p.mp4
                    </p>
                    <p className="pt-0.5 font-mono text-xs font-medium text-[#2563EB] tabular-nums dark:text-[#60A5FA]">
                      {buildProgressBar(68)}
                    </p>
                    <p className="text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                      <span className="font-semibold">Stage:</span> Transcribing speech window 3/4
                      (28.4s)...
                    </p>
                    <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                      <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                        Model:
                      </span>{' '}
                      {modelLabel} ·{' '}
                      <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                        Outputs:
                      </span>{' '}
                      {formatList}
                    </p>
                  </>
                )}
              </div>
            )}

            {mode === 'completed' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">Subtitles Ready</p>
                <p className="font-mono text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                  interview_clip_1080p.mp4
                </p>
                <p className="pt-0.5 font-mono text-xs font-medium text-[#16A34A] tabular-nums dark:text-[#4ADE80]">
                  {buildProgressBar(100)}
                </p>
                <p className="text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                  <span className="font-semibold">Result:</span> 42 cues in 6.4s · {modelLabel}
                </p>
                <p className="text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Style:</span>{' '}
                  {stylePresetName(shownCompletedStyle)} ({shownCompletedStyle.fontSize}px) ·{' '}
                  <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                    Delivered:
                  </span>{' '}
                  {formatList}
                </p>
                <p className="text-[11px] italic text-[#64748B] dark:text-[#94A3B8]">
                  Processed 100% locally on-device.
                </p>
              </div>
            )}

            {mode === 'restyle' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Quick Restyle Completed Job
                </p>
                <p className="font-mono text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                  interview_clip_1080p.mp4
                </p>
                <p className="text-[11px]">
                  <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                    Current style:
                  </span>{' '}
                  <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                    {stylePresetName(shownCompletedStyle)} · {shownCompletedStyle.fontSize}px
                  </span>
                </p>
                <p className="text-[#475569] dark:text-[#94A3B8]">
                  Pick a design preset below to re-export styled SRT, WebVTT &amp; ASS instantly
                  without re-running Whisper.
                </p>
                <p className="text-[11px] italic text-[#64748B] dark:text-[#94A3B8]">
                  {autoDeleteSourceMedia
                    ? 'Source video was purged for privacy — text subtitle formats (SRT, VTT, ASS) will be refreshed and re-sent.'
                    : 'Source video is still available — you can also re-burn a fresh MP4 below.'}
                </p>
              </div>
            )}

            {mode === 'failed' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#DC2626] dark:text-[#F87171]">
                  Transcription Failed
                </p>
                <p className="font-mono text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                  podcast_recording_long.mkv
                </p>
                <p className="text-[11px] text-[#334155] dark:text-[#CBD5E1]">
                  <span className="font-semibold">Reason:</span> FFmpeg timed out decoding malformed
                  packet (checkpoint preserved).
                </p>
                <p className="text-[11px] italic text-[#64748B] dark:text-[#94A3B8]">
                  {autoDeleteSourceMedia
                    ? 'Source media is no longer stored locally. Resend the file or adjust settings below.'
                    : 'Tap Retry Job below to run again, or switch Whisper model first.'}
                </p>
              </div>
            )}

            {mode === 'status' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Queue &amp; Job Status
                </p>
                <p className="text-[11px]">
                  <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                    Global pending queue:
                  </span>{' '}
                  <span className="font-mono text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                    1
                  </span>
                </p>
                <div className="space-y-1.5 border-t border-[#F1F5F9] pt-2 text-[11px] dark:border-[#1E293B]">
                  <div>
                    <p className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      • interview_clip_1080p.mp4
                    </p>
                    <p className="pl-2.5 font-mono text-[#475569] dark:text-[#94A3B8]">
                      transcribing · 68% · {modelLabel}
                    </p>
                  </div>
                  <div>
                    <p className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                      • keynote_intro.mp4
                    </p>
                    <p className="pl-2.5 font-mono text-[#475569] dark:text-[#94A3B8]">
                      Done (42 cues) · {modelLabel}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {mode === 'help' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  SubNest Help &amp; Media Limits
                </p>
                <div className="space-y-1 text-[11px] text-[#475569] dark:text-[#94A3B8]">
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Supported media:
                    </span>{' '}
                    MP4, MOV, MKV, WebM, TS, FLV, MP3, WAV, FLAC, M4A, OGG voice notes, video notes.
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">Limits:</span>{' '}
                    Up to <span className="font-mono">20 MB</span> via Bot API · Max{' '}
                    <span className="font-mono tabular-nums">{maxDurationMinutes} min</span>.
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155] dark:text-[#CBD5E1]">
                      Privacy:
                    </span>{' '}
                    100% local Whisper ONNX + FFmpeg.{' '}
                    {autoDeleteSourceMedia
                      ? 'Raw uploads purged right after processing.'
                      : 'Admins manage source retention.'}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Interactive Inline Keyboard Rows */}
          {mode === 'start' && (
            <div className="mt-1.5 space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                {HOME_PRESETS.map((preset) => {
                  const active = model === preset.model && isSameFormatSet(formats, preset.formats);
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setSimNotice(null);
                        onApplyPreset({
                          model: preset.model,
                          formats: preset.formats,
                          label: preset.label,
                        });
                      }}
                      className={`${BTN_BASE} ${active ? BTN_ACTIVE : BTN_DEFAULT}`}
                    >
                      {active ? '✓ ' : ''}
                      {preset.shortLabel}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSimNotice(null);
                    setMode('format');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Formats
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSimNotice(null);
                    setModelTab('models');
                    setMode('model');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Models &amp; Lang
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSimNotice(null);
                    setStyleTab('presets');
                    setMode('style');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Subtitle Style
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSimNotice(null);
                    setMode('status');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Queue Status
                </button>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSimNotice(null);
                  setMode('help');
                }}
                className={`w-full ${BTN_BASE} ${BTN_NAV}`}
              >
                Help &amp; Limits
              </button>
            </div>
          )}

          {mode === 'format' && (
            <div className="mt-1.5 space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                {ALL_FORMATS.map((fmt) => {
                  const active = formats.includes(fmt);
                  return (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => handleToggleFormatClick(fmt)}
                      className={`${BTN_BASE} ${active ? BTN_ACTIVE : BTN_NAV}`}
                    >
                      {active ? '✓ ' : '○ '}
                      {FORMAT_META[fmt].shortLabel}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {FORMAT_BUNDLES.map((bundle) => {
                  const active = isSameFormatSet(formats, bundle.formats);
                  return (
                    <button
                      key={bundle.label}
                      type="button"
                      onClick={() => {
                        setSimNotice(null);
                        onSetFormats(bundle.formats, bundle.label);
                      }}
                      className={`${BTN_BASE} ${active ? BTN_ACTIVE : BTN_DEFAULT}`}
                    >
                      {bundle.label}
                    </button>
                  );
                })}
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStyleTab('presets');
                    setMode('style');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Subtitle Style
                </button>
                <button
                  type="button"
                  onClick={() => setMode('start')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  ← Home
                </button>
              </div>
            </div>
          )}

          {mode === 'model' && (
            <div className="mt-1.5 space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setModelTab('models')}
                  className={`${BTN_BASE} ${modelTab === 'models' ? BTN_ACTIVE : BTN_NAV}`}
                >
                  {modelTab === 'models' ? '● ' : ''}Whisper Models ({allModels.length})
                </button>
                <button
                  type="button"
                  onClick={() => setModelTab('languages')}
                  className={`${BTN_BASE} ${modelTab === 'languages' ? BTN_ACTIVE : BTN_NAV}`}
                >
                  {modelTab === 'languages' ? '● ' : ''}Languages ({SUPPORTED_LANGUAGES.length})
                </button>
              </div>

              {modelTab === 'models' ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {allModels.map((m) => {
                    const active = model === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          setSimNotice(null);
                          onSelectModel(m.id);
                        }}
                        className={`${BTN_BASE} ${active ? BTN_ACTIVE : BTN_DEFAULT}`}
                      >
                        {active ? '✓ ' : ''}
                        {m.shortLabel}
                        {m.tier === 'high-scale' ? ' ★' : m.tier === 'custom' ? ' ✦' : ''}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1.5">
                  {SUPPORTED_LANGUAGES.map((lang) => {
                    const active = language === lang.code;
                    const shortName = lang.code === 'auto' ? 'Auto' : lang.label;
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        onClick={() => {
                          setSimNotice(null);
                          onSelectLanguage(lang.code);
                        }}
                        className={`${BTN_BASE} ${active ? BTN_ACTIVE : BTN_DEFAULT}`}
                      >
                        {active ? '✓ ' : ''}
                        {shortName}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('format')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Formats
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStyleTab('presets');
                    setMode('style');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Subtitle Style
                </button>
                <button
                  type="button"
                  onClick={() => setMode('start')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  ← Home
                </button>
              </div>
            </div>
          )}

          {mode === 'style' && (
            <div className="mt-1.5 space-y-1.5">
              <div className="grid grid-cols-4 gap-1">
                {(
                  [
                    ['presets', 'Presets'],
                    ['type', 'Type'],
                    ['position', 'Position'],
                    ['colors', 'Colors'],
                  ] as const
                ).map(([tabId, label]) => (
                  <button
                    key={tabId}
                    type="button"
                    onClick={() => setStyleTab(tabId)}
                    className={`${BTN_BASE} ${styleTab === tabId ? BTN_ACTIVE : BTN_NAV}`}
                  >
                    {styleTab === tabId ? '● ' : ''}
                    {label}
                  </button>
                ))}
              </div>

              {styleTab === 'presets' && (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    {SUBTITLE_STYLE_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          onUpdateStyle(getPresetStyle(p.id), `Loaded "${p.name}" style into draft.`)
                        }
                        className={`${BTN_BASE} ${
                          activeStyle.presetId === p.id ? BTN_ACTIVE : BTN_DEFAULT
                        }`}
                      >
                        {activeStyle.presetId === p.id ? '✓ ' : ''}
                        {p.name}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateStyle({ ...DEFAULT_SUBTITLE_STYLE }, 'Reset draft style to Classic.')
                    }
                    className={`w-full ${BTN_BASE} ${BTN_NAV}`}
                  >
                    Reset to Default Style
                  </button>
                </>
              )}

              {styleTab === 'type' && (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const fonts = SUBTITLE_FONTS.map((f) => f.id);
                        const nextFont = nextInCycle(fonts, activeStyle.fontFamily);
                        onUpdateStyle({ ...activeStyle, presetId: 'custom', fontFamily: nextFont });
                      }}
                      className={`${BTN_BASE} ${BTN_DEFAULT}`}
                    >
                      Font:{' '}
                      {activeStyle.fontFamily
                        .replace('Liberation ', 'Lib ')
                        .replace(' Narrow', ' Cond')}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextSize = nextInCycle(FONT_SIZES, activeStyle.fontSize);
                        onUpdateStyle({ ...activeStyle, presetId: 'custom', fontSize: nextSize });
                      }}
                      className={`${BTN_BASE} font-mono tabular-nums ${BTN_DEFAULT}`}
                    >
                      Size: {activeStyle.fontSize}px
                    </button>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateStyle({
                          ...activeStyle,
                          presetId: 'custom',
                          bold: !activeStyle.bold,
                        })
                      }
                      className={`${BTN_BASE} ${activeStyle.bold ? BTN_ACTIVE : BTN_DEFAULT}`}
                    >
                      {activeStyle.bold ? '✓ ' : ''}Bold
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateStyle({
                          ...activeStyle,
                          presetId: 'custom',
                          italic: !activeStyle.italic,
                        })
                      }
                      className={`${BTN_BASE} ${activeStyle.italic ? BTN_ACTIVE : BTN_DEFAULT}`}
                    >
                      {activeStyle.italic ? '✓ ' : ''}Italic
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateStyle({
                          ...activeStyle,
                          presetId: 'custom',
                          uppercase: !activeStyle.uppercase,
                        })
                      }
                      className={`${BTN_BASE} ${activeStyle.uppercase ? BTN_ACTIVE : BTN_DEFAULT}`}
                    >
                      {activeStyle.uppercase ? '✓ ' : ''}CAPS
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const nextChars = nextInCycle(
                          MAX_CHARS_OPTIONS,
                          activeStyle.maxCharsPerLine,
                        );
                        onUpdateStyle({
                          ...activeStyle,
                          presetId: 'custom',
                          maxCharsPerLine: nextChars,
                        });
                      }}
                      className={`${BTN_BASE} font-mono tabular-nums ${BTN_DEFAULT}`}
                    >
                      Max Chars: {activeStyle.maxCharsPerLine}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextLines = nextInCycle(MAX_LINES_OPTIONS, activeStyle.maxLines);
                        onUpdateStyle({
                          ...activeStyle,
                          presetId: 'custom',
                          maxLines: nextLines,
                        });
                      }}
                      className={`${BTN_BASE} font-mono tabular-nums ${BTN_DEFAULT}`}
                    >
                      Max Lines: {activeStyle.maxLines}
                    </button>
                  </div>
                </>
              )}

              {styleTab === 'position' && (
                <>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        [7, '↖ Top-L'],
                        [8, '↑ Top'],
                        [9, '↗ Top-R'],
                        [4, '← Mid-L'],
                        [5, '• Center'],
                        [6, '→ Mid-R'],
                        [1, '↙ Bot-L'],
                        [2, '↓ Bottom'],
                        [3, '↘ Bot-R'],
                      ] as Array<[SubtitleAlignment, string]>
                    ).map(([align, label]) => (
                      <button
                        key={align}
                        type="button"
                        onClick={() =>
                          onUpdateStyle({ ...activeStyle, presetId: 'custom', alignment: align })
                        }
                        className={`${BTN_BASE} ${
                          activeStyle.alignment === align ? BTN_ACTIVE : BTN_DEFAULT
                        }`}
                      >
                        {activeStyle.alignment === align ? '✓ ' : ''}
                        {label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nextMargin = nextInCycle(MARGIN_OPTIONS, activeStyle.marginV);
                      onUpdateStyle({ ...activeStyle, presetId: 'custom', marginV: nextMargin });
                    }}
                    className={`w-full ${BTN_BASE} font-mono tabular-nums ${BTN_DEFAULT}`}
                  >
                    Vertical Margin: {activeStyle.marginV}px
                  </button>
                </>
              )}

              {styleTab === 'colors' && (
                <>
                  <div className="grid grid-cols-3 gap-1.5">
                    {STYLE_COLORS.map((c) => {
                      const active = activeStyle.textColor.toUpperCase() === c.hex;
                      return (
                        <button
                          key={c.hex}
                          type="button"
                          onClick={() =>
                            onUpdateStyle({
                              ...activeStyle,
                              presetId: 'custom',
                              textColor: c.hex,
                            })
                          }
                          className={`${BTN_BASE} ${active ? BTN_ACTIVE : BTN_DEFAULT}`}
                        >
                          {active ? '✓ ' : ''}
                          {c.label}
                        </button>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        const nextMode = activeStyle.backgroundMode === 'box' ? 'outline' : 'box';
                        onUpdateStyle({
                          ...activeStyle,
                          presetId: 'custom',
                          backgroundMode: nextMode,
                          backgroundOpacity:
                            nextMode === 'box' ? Math.max(activeStyle.backgroundOpacity, 65) : 0,
                        });
                      }}
                      className={`${BTN_BASE} ${BTN_DEFAULT}`}
                    >
                      Backdrop: {activeStyle.backgroundMode === 'box' ? 'Box' : 'Outline'}
                    </button>
                    {activeStyle.backgroundMode === 'box' ? (
                      <button
                        type="button"
                        onClick={() => {
                          const nextOpacity = nextInCycle(
                            OPACITY_OPTIONS,
                            activeStyle.backgroundOpacity,
                          );
                          onUpdateStyle({
                            ...activeStyle,
                            presetId: 'custom',
                            backgroundOpacity: nextOpacity,
                          });
                        }}
                        className={`${BTN_BASE} font-mono tabular-nums ${BTN_DEFAULT}`}
                      >
                        Opacity: {activeStyle.backgroundOpacity}%
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const nextWidth = nextInCycle(OUTLINE_OPTIONS, activeStyle.outlineWidth);
                          onUpdateStyle({
                            ...activeStyle,
                            presetId: 'custom',
                            outlineWidth: nextWidth,
                          });
                        }}
                        className={`${BTN_BASE} font-mono tabular-nums ${BTN_DEFAULT}`}
                      >
                        Outline: {activeStyle.outlineWidth}px
                      </button>
                    )}
                  </div>
                </>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('format')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Formats
                </button>
                <button
                  type="button"
                  onClick={() => setMode('start')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  ← Home
                </button>
              </div>
            </div>
          )}

          {mode === 'progress' && (
            <div className="mt-1.5 space-y-1.5">
              {previewCanceled ? (
                <>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => openFromJobCard('status', 'Queue Status')}
                      className={`${BTN_BASE} ${BTN_NAV}`}
                    >
                      Queue Status
                    </button>
                    <button
                      type="button"
                      onClick={() => openFromJobCard('start', 'Home')}
                      className={`${BTN_BASE} ${BTN_NAV}`}
                    >
                      Home
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewCanceled(false);
                      setSimNotice(null);
                    }}
                    className={`inline-flex w-full items-center justify-center gap-1.5 ${BTN_BASE} ${BTN_NAV}`}
                  >
                    <RotateCcw className="h-3 w-3" />
                    Reset Active Preview
                  </button>
                </>
              ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewCanceled(true);
                      setSimNotice('Cancellation sent to local worker.');
                    }}
                    className={`${BTN_BASE} ${BTN_DANGER}`}
                  >
                    Cancel Job
                  </button>
                  <button
                    type="button"
                    onClick={() => openFromJobCard('status', 'Queue Status')}
                    className={`${BTN_BASE} ${BTN_NAV}`}
                  >
                    Queue Status
                  </button>
                </div>
              )}
            </div>
          )}

          {mode === 'completed' && (
            <div className="mt-1.5 space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => openFromJobCard('restyle', 'Quick Restyle')}
                  className={`${BTN_BASE} ${BTN_ACTIVE}`}
                >
                  Quick Restyle
                </button>
                <button
                  type="button"
                  onClick={() => openFromJobCard('status', 'Queue Status')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Queue Status
                </button>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => openFromJobCard('format', 'Formats')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Formats
                </button>
                <button
                  type="button"
                  onClick={() => openFromJobCard('model', 'Models & Lang')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Models &amp; Lang
                </button>
                <button
                  type="button"
                  onClick={() => openFromJobCard('start', 'Home')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Home
                </button>
              </div>
            </div>
          )}

          {mode === 'restyle' && (
            <div className="mt-1.5 space-y-1.5">
              <button
                type="button"
                onClick={() =>
                  handleApplyRestyle(activeStyle, stylePresetName(activeStyle), false)
                }
                className={`w-full ${BTN_BASE} ${BTN_ACTIVE}`}
              >
                Apply My Latest Chat Style
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                {SUBTITLE_STYLE_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleApplyRestyle(getPresetStyle(p.id), p.name, false)}
                    className={`${BTN_BASE} ${BTN_DEFAULT}`}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              {!autoDeleteSourceMedia && (
                <button
                  type="button"
                  onClick={() =>
                    handleApplyRestyle(activeStyle, stylePresetName(activeStyle), true)
                  }
                  className={`w-full ${BTN_BASE} ${BTN_DEFAULT}`}
                >
                  Apply Latest Style + Re-burn MP4
                </button>
              )}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setStyleTab('presets');
                    setMode('style');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Edit Chat Style
                </button>
                <button
                  type="button"
                  onClick={() => setMode('start')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  ← Home
                </button>
              </div>
            </div>
          )}

          {mode === 'failed' && (
            <div className="mt-1.5 space-y-1.5">
              {!autoDeleteSourceMedia && (
                <button
                  type="button"
                  onClick={() => {
                    setPreviewCanceled(false);
                    setPreviewAttempt(2);
                    setMode('progress');
                    setSimNotice('Re-queued failed job onto local worker slot (Attempt 2/3).');
                  }}
                  className={`w-full ${BTN_BASE} ${BTN_ACTIVE}`}
                >
                  Retry Job Now
                </button>
              )}
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => openFromJobCard('model', 'Models & Lang')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Change Model
                </button>
                <button
                  type="button"
                  onClick={() => openFromJobCard('start', 'Home')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Home
                </button>
              </div>
            </div>
          )}

          {mode === 'status' && (
            <div className="mt-1.5 space-y-1.5">
              <button
                type="button"
                onClick={() => {
                  setPreviewCanceled(true);
                  setMode('progress');
                  setSimNotice('Canceled active job from Queue Status.');
                }}
                className={`w-full ${BTN_BASE} ${BTN_DANGER}`}
              >
                Cancel interview_clip_1080p.mp4
              </button>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setSimNotice('Queue status refreshed.')}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSimNotice(null);
                    setMode('start');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  ← Home
                </button>
              </div>
            </div>
          )}

          {mode === 'help' && (
            <div className="mt-1.5 space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setModelTab('models');
                    setMode('model');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Models &amp; Lang
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setStyleTab('presets');
                    setMode('style');
                  }}
                  className={`${BTN_BASE} ${BTN_NAV}`}
                >
                  Subtitle Style
                </button>
              </div>
              <button
                type="button"
                onClick={() => setMode('start')}
                className={`w-full ${BTN_BASE} ${BTN_NAV}`}
              >
                ← Home
              </button>
            </div>
          )}
        </div>

        <p className="mt-3 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
          Tip: Clicking presets, models, languages, formats, or style buttons updates your live
          draft settings below.
        </p>
      </div>
    </section>
  );
}
