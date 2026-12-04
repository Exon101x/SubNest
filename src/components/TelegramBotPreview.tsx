import { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import {
  FORMAT_META,
  SUPPORTED_LANGUAGES,
  type CustomWhisperModelConfig,
  type SubtitleFormat,
  type SubtitleStyle,
  type WhisperModelId,
} from '../shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getAlignmentLabel,
  SUBTITLE_STYLE_PRESETS,
} from '../shared/subtitleStyles.ts';
import { getModelLabel } from '../shared/whisperModels.ts';

type PreviewMode = 'start' | 'format' | 'style' | 'progress';

interface TelegramBotPreviewProps {
  botUsername: string | null;
  model: WhisperModelId;
  customModels?: CustomWhisperModelConfig[];
  language: string;
  formats: SubtitleFormat[];
  subtitleStyle?: SubtitleStyle;
  autoDeleteSourceMedia: boolean;
  onToggleFormat: (fmt: SubtitleFormat) => void;
  onApplyPreset: (preset: { model: WhisperModelId; formats: SubtitleFormat[]; label: string }) => void;
}

const ALL_FORMATS: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];

function buildProgressBar(pct: number): string {
  const filled = Math.round((pct / 100) * 10);
  return `${'▓'.repeat(filled)}${'░'.repeat(10 - filled)} ${pct}%`;
}

export function TelegramBotPreview({
  botUsername,
  model,
  customModels,
  language,
  formats,
  subtitleStyle,
  autoDeleteSourceMedia,
  onToggleFormat,
  onApplyPreset,
}: TelegramBotPreviewProps) {
  const [mode, setMode] = useState<PreviewMode>('start');
  const [previewCanceled, setPreviewCanceled] = useState(false);

  const activeStyle = subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
  const stylePresetName =
    SUBTITLE_STYLE_PRESETS.find((p) => p.id === activeStyle.presetId)?.name ??
    `Custom (${activeStyle.fontFamily})`;
  const modelLabel = getModelLabel(model, customModels);
  const langLabel =
    SUPPORTED_LANGUAGES.find((l) => l.code === language)?.label ?? language.toUpperCase();
  const formatList = formats.map((f) => FORMAT_META[f].shortLabel).join(', ');
  const handleDisplay = botUsername ? `@${botUsername}` : '@subnest_bot';

  return (
    <section
      aria-label="Live Telegram card preview"
      className="flex h-full flex-col rounded-lg border border-[#E2E8F0] bg-[#FFFFFF]"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-[#0F172A]">Live Telegram UI Preview</h2>
          <p className="mt-0.5 text-xs text-[#64748B]">
            Mirrors exact cards and inline buttons sent to Telegram chats
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-md bg-[#F1F5F9] p-1">
          {(
            [
              ['start', '/start'],
              ['format', '/format'],
              ['style', '/style'],
              ['progress', 'Live Job'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                if (id === 'progress') setPreviewCanceled(false);
              }}
              className={`whitespace-nowrap rounded px-2.5 py-1 text-xs font-medium transition-colors ${
                mode === id
                  ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:text-[#0F172A]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Simulated Telegram Chat Canvas */}
      <div className="flex flex-1 flex-col justify-between bg-[#F1F5F9] p-4">
        <div>
          <div className="mb-2.5 flex items-center justify-between text-[11px] text-[#64748B]">
            <span className="font-mono font-medium text-[#334155]">{handleDisplay}</span>
            <span className="font-mono tabular-nums">HTML · Inline Keyboard</span>
          </div>

          {/* Bot Message Bubble */}
          <div className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] px-4 py-3.5 text-xs leading-relaxed text-[#0F172A]">
            {mode === 'start' && (
              <div className="space-y-2.5">
                <p className="font-semibold text-[#0F172A]">
                  SubNest · On-Device Whisper Subtitles
                </p>
                <p className="text-[#475569]">
                  Send any video, audio file, voice note, or video note to transcribe locally with Whisper + FFmpeg.
                </p>
                <div className="space-y-1 border-t border-[#F1F5F9] pt-2 text-[11px]">
                  <p>
                    <span className="font-semibold text-[#334155]">Model:</span>{' '}
                    <span className="font-mono text-[#0F172A]">{modelLabel}</span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155]">Language:</span>{' '}
                    <span className="font-mono text-[#0F172A]">{langLabel}</span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155]">Outputs:</span>{' '}
                    <span className="font-mono text-[#0F172A]">{formatList}</span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155]">Style:</span>{' '}
                    <span className="font-mono text-[#0F172A]">
                      {stylePresetName} · {activeStyle.fontSize}px
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155]">Privacy:</span>{' '}
                    <span className="text-[#475569]">
                      {autoDeleteSourceMedia
                        ? 'Auto-delete raw media enabled'
                        : 'Source retention enabled'}
                    </span>
                  </p>
                </div>
                <p className="text-[11px] italic text-[#64748B]">
                  Pick a one-tap preset or configure options below.
                </p>
              </div>
            )}

            {mode === 'format' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A]">Subtitle Output Formats</p>
                <p className="text-[11px]">
                  <span className="font-semibold text-[#334155]">Active:</span>{' '}
                  <span className="font-mono text-[#0F172A]">{formatList}</span>
                </p>
                <p className="text-[#475569]">
                  Tap any format below to toggle it live in your default settings draft.
                </p>
              </div>
            )}

            {mode === 'style' && (
              <div className="space-y-2">
                <p className="font-semibold text-[#0F172A]">Subtitle Design &amp; Placement</p>
                <div className="space-y-1 text-[11px]">
                  <p>
                    <span className="font-semibold text-[#334155]">Preset:</span>{' '}
                    <span className="font-mono text-[#0F172A]">{stylePresetName}</span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155]">Font:</span>{' '}
                    <span className="font-mono text-[#0F172A]">
                      {activeStyle.fontFamily} · {activeStyle.fontSize}px
                    </span>
                  </p>
                  <p>
                    <span className="font-semibold text-[#334155]">Placement:</span>{' '}
                    <span className="font-mono text-[#0F172A]">
                      {getAlignmentLabel(activeStyle.alignment)} ·{' '}
                      {activeStyle.backgroundMode === 'box'
                        ? `Box ${activeStyle.backgroundOpacity}%`
                        : `Outline ${activeStyle.outlineWidth}px`}
                    </span>
                  </p>
                </div>
                <p className="text-[11px] italic text-[#64748B]">
                  Applies to ASS, WebVTT, and burned-in MP4 exports.
                </p>
              </div>
            )}

            {mode === 'progress' && (
              <div className="space-y-2">
                {previewCanceled ? (
                  <>
                    <p className="font-semibold text-[#0F172A]">Job Canceled</p>
                    <p className="font-mono text-[11px] text-[#334155]">interview_clip_1080p.mp4</p>
                    <p className="text-[11px] italic text-[#64748B]">
                      Processing was stopped and temporary audio buffers cleared.
                    </p>
                  </>
                ) : (
                  <>
                    <p className="font-semibold text-[#0F172A]">Processing Locally · Slot 1</p>
                    <p className="font-mono text-[11px] text-[#334155]">interview_clip_1080p.mp4</p>
                    <p className="pt-0.5 font-mono text-xs font-medium text-[#2563EB] tabular-nums">
                      {buildProgressBar(68)}
                    </p>
                    <p className="text-[11px] text-[#334155]">
                      <span className="font-semibold">Stage:</span> Transcribing window 3 of 4...
                    </p>
                    <p className="text-[11px] text-[#475569]">
                      <span className="font-semibold text-[#334155]">Model:</span> {modelLabel} ·{' '}
                      <span className="font-semibold text-[#334155]">Outputs:</span> {formatList}
                    </p>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Interactive Inline Keyboard Rows */}
          {mode === 'start' && (
            <div className="mt-1.5 space-y-1.5">
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    onApplyPreset({
                      model: 'whisper-tiny',
                      formats: ['srt', 'txt'],
                      label: 'Fast Voice',
                    })
                  }
                  className="truncate rounded-md border border-[#CBD5E1] bg-[#FFFFFF]/90 px-2 py-1.5 text-[11px] font-medium text-[#1E293B] transition-colors hover:border-[#2563EB] hover:text-[#1D4ED8]"
                >
                  Fast Voice
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onApplyPreset({
                      model: 'whisper-base',
                      formats: ['srt', 'vtt'],
                      label: 'Accurate Video',
                    })
                  }
                  className="truncate rounded-md border border-[#CBD5E1] bg-[#FFFFFF]/90 px-2 py-1.5 text-[11px] font-medium text-[#1E293B] transition-colors hover:border-[#2563EB] hover:text-[#1D4ED8]"
                >
                  Accurate Video
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onApplyPreset({
                      model: 'whisper-base',
                      formats: ['srt', 'burned_mp4'],
                      label: 'Burned MP4',
                    })
                  }
                  className="truncate rounded-md border border-[#CBD5E1] bg-[#FFFFFF]/90 px-2 py-1.5 text-[11px] font-medium text-[#1E293B] transition-colors hover:border-[#2563EB] hover:text-[#1D4ED8]"
                >
                  Burned MP4
                </button>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => setMode('format')}
                  className="truncate rounded-md border border-[#CBD5E1] bg-[#FFFFFF]/90 px-2.5 py-1.5 text-[11px] font-medium text-[#1E293B] transition-colors hover:bg-[#FFFFFF]"
                >
                  Configure Formats
                </button>
                <button
                  type="button"
                  onClick={() => setMode('style')}
                  className="truncate rounded-md border border-[#CBD5E1] bg-[#FFFFFF]/90 px-2.5 py-1.5 text-[11px] font-medium text-[#1E293B] transition-colors hover:bg-[#FFFFFF]"
                >
                  Subtitle Style
                </button>
              </div>
            </div>
          )}

          {mode === 'style' && (
            <div className="mt-1.5 space-y-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                {SUBTITLE_STYLE_PRESETS.map((p) => (
                  <div
                    key={p.id}
                    className={`truncate rounded-md border px-2 py-1.5 text-center text-[11px] font-medium ${
                      activeStyle.presetId === p.id
                        ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#CBD5E1] bg-[#FFFFFF]/90 text-[#334155]'
                    }`}
                  >
                    {activeStyle.presetId === p.id ? '✓ ' : ''}
                    {p.name}
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setMode('start')}
                className="flex w-full items-center justify-center rounded-md border border-[#CBD5E1] bg-[#FFFFFF]/90 px-2.5 py-1.5 text-[11px] font-medium text-[#475569] transition-colors hover:bg-[#FFFFFF] hover:text-[#0F172A]"
              >
                Back to Home
              </button>
            </div>
          )}

          {mode === 'format' && (
            <div className="mt-1.5 space-y-1.5">
              {ALL_FORMATS.map((fmt) => {
                const active = formats.includes(fmt);
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => onToggleFormat(fmt)}
                    className={`flex w-full items-center justify-center rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                      active
                        ? 'border-[#93C5FD] bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'border-[#CBD5E1] bg-[#FFFFFF]/90 text-[#334155] hover:bg-[#FFFFFF]'
                    }`}
                  >
                    {active ? '✓ ' : '○ '}
                    {FORMAT_META[fmt].label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setMode('start')}
                className="flex w-full items-center justify-center rounded-md border border-[#CBD5E1] bg-[#FFFFFF]/90 px-2.5 py-1.5 text-[11px] font-medium text-[#475569] transition-colors hover:bg-[#FFFFFF] hover:text-[#0F172A]"
              >
                Back to Home
              </button>
            </div>
          )}

          {mode === 'progress' && (
            <div className="mt-1.5">
              {previewCanceled ? (
                <button
                  type="button"
                  onClick={() => setPreviewCanceled(false)}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-[#CBD5E1] bg-[#FFFFFF]/90 px-2.5 py-1.5 text-[11px] font-medium text-[#334155] transition-colors hover:bg-[#FFFFFF]"
                >
                  <RotateCcw className="h-3 w-3" />
                  Reset Active Preview
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPreviewCanceled(true)}
                  className="flex w-full items-center justify-center rounded-md border border-[#FECACA] bg-[#FFFFFF] px-2.5 py-1.5 text-[11px] font-medium text-[#DC2626] transition-colors hover:bg-[#FEF2F2]"
                >
                  Cancel Job
                </button>
              )}
            </div>
          )}
        </div>

        <p className="mt-3 text-[11px] text-[#64748B]">
          Tip: Clicking presets or format buttons above updates your draft settings below.
        </p>
      </div>
    </section>
  );
}
