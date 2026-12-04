import {
  FORMAT_META,
  SUPPORTED_LANGUAGES,
  type ChatPreferences,
  type JobRecord,
  type SubtitleFormat,
  type SubtitleStyle,
  type WhisperModelId,
} from '../src/shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getAlignmentLabel,
  SUBTITLE_STYLE_PRESETS,
} from '../src/shared/subtitleStyles.ts';
import {
  getAllModelDefinitions,
  getModelLabel,
  type CustomWhisperModelConfig,
} from '../src/shared/whisperModels.ts';

export type TelegramPresetId = 'fast_voice' | 'accurate_video' | 'burned_mp4';

export interface TelegramPresetDefinition {
  id: TelegramPresetId;
  label: string;
  shortLabel: string;
  model: WhisperModelId;
  formats: SubtitleFormat[];
}

export const TELEGRAM_PRESETS: Record<TelegramPresetId, TelegramPresetDefinition> = {
  fast_voice: {
    id: 'fast_voice',
    label: 'Fast Voice (Tiny · SRT + TXT)',
    shortLabel: 'Fast Voice',
    model: 'whisper-tiny',
    formats: ['srt', 'txt'],
  },
  accurate_video: {
    id: 'accurate_video',
    label: 'Accurate Video (Base · SRT + VTT)',
    shortLabel: 'Accurate Video',
    model: 'whisper-base',
    formats: ['srt', 'vtt'],
  },
  burned_mp4: {
    id: 'burned_mp4',
    label: 'Burned MP4 (Base · SRT + MP4)',
    shortLabel: 'Burned MP4',
    model: 'whisper-base',
    formats: ['srt', 'burned_mp4'],
  },
};

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function renderProgressBar(progress: number, width = 10): string {
  const clamped = Math.min(100, Math.max(0, Math.round(progress)));
  const filled = Math.round((clamped / 100) * width);
  return `${'▓'.repeat(filled)}${'░'.repeat(Math.max(0, width - filled))} ${clamped}%`;
}

function modelDisplayName(
  model: WhisperModelId,
  customModels?: ReadonlyArray<CustomWhisperModelConfig>,
): string {
  return getModelLabel(model, customModels);
}

function languageDisplayName(code: string): string {
  return SUPPORTED_LANGUAGES.find((l) => l.code === code)?.label ?? code.toUpperCase();
}

function formatSummary(formats: SubtitleFormat[]): string {
  return formats.map((f) => FORMAT_META[f].shortLabel).join(', ');
}

function stylePresetDisplayName(style?: SubtitleStyle): string {
  const s = style ?? DEFAULT_SUBTITLE_STYLE;
  const preset = SUBTITLE_STYLE_PRESETS.find((p) => p.id === s.presetId);
  return preset ? preset.name : `Custom (${s.fontFamily})`;
}

export function buildStartCard(
  prefs: ChatPreferences,
  autoDeleteSourceMedia: boolean,
): { text: string; replyMarkup: Record<string, unknown> } {
  const style = prefs.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
  const text = [
    '<b>SubNest · On-Device Whisper Subtitles</b>',
    '',
    'Send any video, audio file, voice note, or video note to transcribe locally with Whisper + FFmpeg.',
    '',
    `<b>Model:</b> <code>${escapeHtml(modelDisplayName(prefs.model))}</code>`,
    `<b>Language:</b> <code>${escapeHtml(languageDisplayName(prefs.language))}</code>`,
    `<b>Outputs:</b> <code>${escapeHtml(formatSummary(prefs.formats))}</code>`,
    `<b>Style:</b> <code>${escapeHtml(stylePresetDisplayName(style))} · ${style.fontSize}px</code>`,
    `<b>Privacy:</b> ${autoDeleteSourceMedia ? 'Auto-delete raw media enabled' : 'Source retention enabled'}`,
    '',
    '<i>Pick a one-tap preset or configure options below.</i>',
  ].join('\n');

  const replyMarkup = {
    inline_keyboard: [
      [
        { text: 'Fast Voice', callback_data: 'preset:fast_voice' },
        { text: 'Accurate Video', callback_data: 'preset:accurate_video' },
        { text: 'Burned MP4', callback_data: 'preset:burned_mp4' },
      ],
      [
        { text: 'Configure Formats', callback_data: 'nav:format' },
        { text: 'Model & Language', callback_data: 'nav:model' },
      ],
      [
        { text: 'Subtitle Style', callback_data: 'nav:style' },
        { text: 'Queue Status', callback_data: 'nav:status' },
      ],
      [{ text: 'Help & Limits', callback_data: 'nav:help' }],
    ],
  };

  return { text, replyMarkup };
}

export function buildFormatCard(prefs: ChatPreferences): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const allFormats: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];
  const text = [
    '<b>Subtitle Output Formats</b>',
    '',
    `<b>Active:</b> <code>${escapeHtml(formatSummary(prefs.formats))}</code>`,
    'Tap any format to toggle. ASS, VTT, and Burned MP4 carry your custom subtitle style.',
  ].join('\n');

  const formatRows = allFormats.map((fmt) => {
    const enabled = prefs.formats.includes(fmt);
    return [
      {
        text: `${enabled ? '✓ ' : '○ '}${FORMAT_META[fmt].label}`,
        callback_data: `fmt:${fmt}`,
      },
    ];
  });

  const replyMarkup = {
    inline_keyboard: [
      ...formatRows,
      [
        { text: 'Preset: Fast Voice', callback_data: 'preset:fast_voice' },
        { text: 'Preset: Burned MP4', callback_data: 'preset:burned_mp4' },
      ],
      [
        { text: 'Subtitle Style', callback_data: 'nav:style' },
        { text: 'Back to Home', callback_data: 'nav:start' },
      ],
    ],
  };

  return { text, replyMarkup };
}

export function buildStyleCard(prefs: ChatPreferences): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const s = prefs.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
  const placementLabel = getAlignmentLabel(s.alignment);
  const backdropLabel =
    s.backgroundMode === 'box'
      ? `Box (${s.backgroundOpacity}% opacity)`
      : `Outline (${s.outlineWidth}px · shadow ${s.shadowDepth})`;

  const text = [
    '<b>Subtitle Design &amp; Placement</b>',
    '',
    `<b>Preset:</b> <code>${escapeHtml(stylePresetDisplayName(s))}</code>`,
    `<b>Font:</b> <code>${escapeHtml(s.fontFamily)} · ${s.fontSize}px${s.bold ? ' Bold' : ''}${s.uppercase ? ' CAPS' : ''}</code>`,
    `<b>Color:</b> <code>${escapeHtml(s.textColor)}</code> · <b>Backdrop:</b> <code>${escapeHtml(backdropLabel)}</code>`,
    `<b>Placement:</b> <code>${escapeHtml(placementLabel)}</code> · <b>Wrap:</b> <code>${s.maxCharsPerLine} chars × ${s.maxLines}L</code>`,
    '',
    '<i>Applies to styled ASS, WebVTT, and burned-in MP4 exports.</i>',
  ].join('\n');

  const shortFont = s.fontFamily.replace('Liberation ', 'Lib ').replace(' Narrow', ' Cond');

  const replyMarkup = {
    inline_keyboard: [
      [
        {
          text: `${s.presetId === 'classic' ? '✓ ' : ''}Classic`,
          callback_data: 'style:preset:classic',
        },
        {
          text: `${s.presetId === 'cinema' ? '✓ ' : ''}Cinema Gold`,
          callback_data: 'style:preset:cinema',
        },
      ],
      [
        {
          text: `${s.presetId === 'creator_box' ? '✓ ' : ''}Creator Box`,
          callback_data: 'style:preset:creator_box',
        },
        {
          text: `${s.presetId === 'minimal' ? '✓ ' : ''}Minimal Clean`,
          callback_data: 'style:preset:minimal',
        },
      ],
      [
        { text: `Font: ${shortFont}`, callback_data: 'style:font' },
        { text: `Size: ${s.fontSize}px`, callback_data: 'style:size' },
      ],
      [
        { text: `${s.alignment === 2 ? '✓ ' : ''}Bottom`, callback_data: 'style:align:2' },
        { text: `${s.alignment === 5 ? '✓ ' : ''}Middle`, callback_data: 'style:align:5' },
        { text: `${s.alignment === 8 ? '✓ ' : ''}Top`, callback_data: 'style:align:8' },
      ],
      [
        { text: `${s.textColor === '#FFFFFF' ? '✓ ' : ''}White`, callback_data: 'style:color:FFFFFF' },
        { text: `${s.textColor === '#FDE047' ? '✓ ' : ''}Gold`, callback_data: 'style:color:FDE047' },
        { text: `${s.textColor === '#38BDF8' ? '✓ ' : ''}Cyan`, callback_data: 'style:color:38BDF8' },
        {
          text: s.backgroundMode === 'box' ? 'Box: On' : 'Box: Off',
          callback_data: 'style:box',
        },
      ],
      [
        { text: 'Configure Formats', callback_data: 'nav:format' },
        { text: 'Back to Home', callback_data: 'nav:start' },
      ],
    ],
  };

  return { text, replyMarkup };
}

export function buildModelCard(
  prefs: ChatPreferences,
  customModels?: ReadonlyArray<CustomWhisperModelConfig>,
): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const quickLangs = ['auto', 'en', 'es', 'fr', 'de', 'hi', 'ar', 'zh', 'ja'];
  const langButtons = quickLangs.map((code) => {
    const label = code === 'auto' ? 'Auto' : code.toUpperCase();
    return {
      text: prefs.language === code ? `✓ ${label}` : label,
      callback_data: `lang:${code}`,
    };
  });

  const langRows: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < langButtons.length; i += 3) {
    langRows.push(langButtons.slice(i, i + 3));
  }

  const allModels = getAllModelDefinitions(customModels);
  const modelButtons = allModels.map((m) => ({
    text: `${prefs.model === m.id ? '✓ ' : ''}${m.shortLabel}${m.tier === 'high-scale' ? ' ★' : ''}`,
    callback_data: `model:${m.id}`,
  }));
  const modelRows: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < modelButtons.length; i += 2) {
    modelRows.push(modelButtons.slice(i, i + 2));
  }

  const text = [
    '<b>Local Whisper Engine Settings</b>',
    '',
    `<b>Model:</b> <code>${escapeHtml(modelDisplayName(prefs.model, customModels))}</code>`,
    `<b>Language:</b> <code>${escapeHtml(languageDisplayName(prefs.language))}</code>`,
    '<i>Tiny/Base prioritize speed; Small, Medium &amp; Large v3 Turbo (★) deliver high-scale accuracy.</i>',
  ].join('\n');

  const replyMarkup = {
    inline_keyboard: [
      ...modelRows,
      ...langRows,
      [
        { text: 'Configure Formats', callback_data: 'nav:format' },
        { text: 'Back to Home', callback_data: 'nav:start' },
      ],
    ],
  };

  return { text, replyMarkup };
}

export function buildStatusCard(
  chatJobs: JobRecord[],
  queueDepth: number,
): { text: string; replyMarkup: Record<string, unknown> } {
  if (chatJobs.length === 0) {
    return {
      text: [
        '<b>Queue &amp; Job Status</b>',
        '',
        'No recent transcription jobs for this chat.',
        `<b>Global pending queue:</b> <code>${queueDepth}</code>`,
      ].join('\n'),
      replyMarkup: {
        inline_keyboard: [
          [
            { text: 'Refresh', callback_data: 'nav:status' },
            { text: 'Back to Home', callback_data: 'nav:start' },
          ],
        ],
      },
    };
  }

  const lines = chatJobs.slice(0, 5).map((j) => {
    const bar =
      j.status === 'completed'
        ? 'Completed'
        : j.status === 'failed'
          ? 'Failed'
          : j.status === 'canceled'
            ? 'Canceled'
            : `${j.status} · ${j.progress}%`;
    return `• <b>${escapeHtml(j.fileName)}</b>\n  <code>${escapeHtml(bar)}</code> · ${escapeHtml(j.model)}`;
  });

  const activeJob = chatJobs.find(
    (j) =>
      j.status === 'queued' ||
      j.status === 'downloading' ||
      j.status === 'extracting' ||
      j.status === 'loading_model' ||
      j.status === 'transcribing' ||
      j.status === 'rendering' ||
      j.status === 'sending',
  );

  const buttons: Array<Array<{ text: string; callback_data: string }>> = [];
  if (activeJob) {
    buttons.push([{ text: `Cancel ${activeJob.fileName.slice(0, 22)}`, callback_data: `job:cancel:${activeJob.id}` }]);
  }
  buttons.push([
    { text: 'Refresh', callback_data: 'nav:status' },
    { text: 'Back to Home', callback_data: 'nav:start' },
  ]);

  return {
    text: [
      '<b>Queue &amp; Job Status</b>',
      `<b>Global pending queue:</b> <code>${queueDepth}</code>`,
      '',
      ...lines,
    ].join('\n'),
    replyMarkup: { inline_keyboard: buttons },
  };
}

export function buildHelpCard(autoDeleteSourceMedia: boolean): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const text = [
    '<b>SubNest Help &amp; Media Limits</b>',
    '',
    '<b>Supported media:</b> MP4, MOV, MKV, WebM, MP3, WAV, M4A, OGG voice notes, and Telegram video notes.',
    '<b>File size limit:</b> Up to <code>20 MB</code> via Telegram Bot API.',
    `<b>Privacy:</b> 100% local on-device Whisper + FFmpeg. ${autoDeleteSourceMedia ? 'Raw uploads are deleted right after processing.' : 'Admins manage source retention.'}`,
    '',
    '<b>Commands:</b>',
    '<code>/start</code> · Home menu &amp; quick presets',
    '<code>/format</code> · Toggle SRT, VTT, ASS, TXT, JSON, Burned MP4',
    '<code>/style</code> · Customize subtitle font, color, box &amp; placement',
    '<code>/model</code> · Switch Whisper Tiny/Base &amp; language',
    '<code>/status</code> · View live jobs &amp; queue depth',
    '<code>/cancel</code> · Cancel your latest active job',
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Subtitle Style', callback_data: 'nav:style' },
          { text: 'Back to Home', callback_data: 'nav:start' },
        ],
      ],
    },
  };
}

export function buildJobQueuedCard(job: JobRecord, queueDepth: number): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const text = [
    `<b>Queued Locally (#${queueDepth})</b>`,
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<code>${renderProgressBar(0)}</code>`,
    `<b>Model:</b> ${escapeHtml(modelDisplayName(job.model))} · <b>Outputs:</b> ${escapeHtml(formatSummary(job.requestedFormats))}`,
    '<i>Waiting for next available local worker slot...</i>',
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Cancel Job', callback_data: `job:cancel:${job.id}` },
          { text: 'Queue Status', callback_data: 'nav:status' },
        ],
      ],
    },
  };
}

export function buildJobProgressCard(params: {
  job: JobRecord;
  slotIndex: number;
  stageDetail: string;
}): { text: string; replyMarkup: Record<string, unknown> } {
  const { job, slotIndex, stageDetail } = params;
  const attemptNote =
    job.attemptCount > 1 ? ` · Attempt ${job.attemptCount}/${job.maxAttempts}` : '';

  const text = [
    `<b>Processing Locally · Slot ${slotIndex + 1}${escapeHtml(attemptNote)}</b>`,
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<code>${renderProgressBar(job.progress)}</code>`,
    `<b>Stage:</b> ${escapeHtml(stageDetail)}`,
    `<b>Model:</b> ${escapeHtml(modelDisplayName(job.model))} · <b>Outputs:</b> ${escapeHtml(formatSummary(job.requestedFormats))}`,
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [[{ text: 'Cancel Job', callback_data: `job:cancel:${job.id}` }]],
    },
  };
}

export function buildJobCompletedCard(job: JobRecord, segmentCount: number): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const elapsed = job.processingMs ? `${(job.processingMs / 1000).toFixed(1)}s` : '—';
  const text = [
    '<b>Subtitles Ready</b>',
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<code>${renderProgressBar(100)}</code>`,
    `<b>Result:</b> ${segmentCount} cues in ${elapsed} · ${escapeHtml(modelDisplayName(job.model))}`,
    `<b>Delivered:</b> ${escapeHtml(formatSummary(job.requestedFormats))}`,
    '<i>Processed 100% locally on-device.</i>',
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Configure Formats', callback_data: 'nav:format' },
          { text: 'Model & Language', callback_data: 'nav:model' },
        ],
      ],
    },
  };
}

export function buildJobRetryCard(job: JobRecord, delaySec: number): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const text = [
    `<b>Temporary Issue · Retrying in ${delaySec}s</b>`,
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `Scheduled attempt <code>${job.attemptCount + 1}/${job.maxAttempts}</code> automatically.`,
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [[{ text: 'Cancel Job', callback_data: `job:cancel:${job.id}` }]],
    },
  };
}

export function buildJobFailedCard(job: JobRecord, errorMsg: string): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const text = [
    '<b>Transcription Failed</b>',
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<b>Reason:</b> ${escapeHtml(errorMsg)}`,
    '<i>You can resend the media or adjust model/format settings below.</i>',
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [[{ text: 'Model & Language', callback_data: 'nav:model' }]],
    },
  };
}

export function buildJobCanceledCard(fileName: string): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  return {
    text: [
      '<b>Job Canceled</b>',
      `<code>${escapeHtml(fileName)}</code>`,
      '',
      '<i>Processing was stopped and temporary audio buffers cleared.</i>',
    ].join('\n'),
    replyMarkup: { inline_keyboard: [] },
  };
}
