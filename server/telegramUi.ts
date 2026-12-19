import {
  FORMAT_META,
  SUPPORTED_LANGUAGES,
  type ChatPreferences,
  type JobRecord,
  type SubtitleAlignment,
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

export type TelegramPresetId =
  | 'fast_voice'
  | 'accurate_video'
  | 'high_scale'
  | 'burned_mp4';

export type FormatBundleId = 'subs_only' | 'creator_pack' | 'burned_video';
export type ModelTabId = 'models' | 'languages';
export type StyleTabId = 'presets' | 'type' | 'position' | 'colors';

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
  high_scale: {
    id: 'high_scale',
    label: 'High-Scale Studio (Small ★ · SRT + VTT + ASS)',
    shortLabel: 'High-Scale ★',
    model: 'whisper-small',
    formats: ['srt', 'vtt', 'ass'],
  },
  burned_mp4: {
    id: 'burned_mp4',
    label: 'Burned MP4 (Base · SRT + ASS + MP4)',
    shortLabel: 'Burned MP4',
    model: 'whisper-base',
    formats: ['srt', 'ass', 'burned_mp4'],
  },
};

export const FORMAT_BUNDLES: Record<
  FormatBundleId,
  { id: FormatBundleId; label: string; formats: SubtitleFormat[] }
> = {
  subs_only: {
    id: 'subs_only',
    label: 'SRT + VTT',
    formats: ['srt', 'vtt'],
  },
  creator_pack: {
    id: 'creator_pack',
    label: 'Creator Pack',
    formats: ['srt', 'vtt', 'ass', 'txt'],
  },
  burned_video: {
    id: 'burned_video',
    label: 'SRT + Burned MP4',
    formats: ['srt', 'ass', 'burned_mp4'],
  },
};

export const TELEGRAM_STYLE_COLORS: ReadonlyArray<{ label: string; hex: string }> = [
  { label: 'White', hex: '#FFFFFF' },
  { label: 'Gold', hex: '#FDE047' },
  { label: 'Cyan', hex: '#38BDF8' },
  { label: 'Mint', hex: '#4ADE80' },
  { label: 'Coral', hex: '#FB7185' },
  { label: 'Lime', hex: '#BEF264' },
];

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

function isPresetActive(prefs: ChatPreferences, preset: TelegramPresetDefinition): boolean {
  if (prefs.model !== preset.model) return false;
  if (prefs.formats.length !== preset.formats.length) return false;
  const set = new Set(prefs.formats);
  return preset.formats.every((f) => set.has(f));
}

export function buildStartCard(
  prefs: ChatPreferences,
  autoDeleteSourceMedia: boolean,
  customModels?: ReadonlyArray<CustomWhisperModelConfig>,
): { text: string; replyMarkup: Record<string, unknown> } {
  const style = prefs.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
  const text = [
    '<b>SubNest · On-Device Whisper Subtitles</b>',
    '',
    'Send any video, audio file, voice note, or video note to transcribe locally with Whisper ONNX + FFmpeg.',
    '',
    `<b>Model:</b> <code>${escapeHtml(modelDisplayName(prefs.model, customModels))}</code>`,
    `<b>Language:</b> <code>${escapeHtml(languageDisplayName(prefs.language))}</code> · <b>Task:</b> <code>${prefs.task === 'translate' ? 'Translate → EN' : 'Transcribe'}</code>`,
    `<b>Outputs:</b> <code>${escapeHtml(formatSummary(prefs.formats))}</code>`,
    `<b>Style:</b> <code>${escapeHtml(stylePresetDisplayName(style))} · ${style.fontSize}px · ${escapeHtml(getAlignmentLabel(style.alignment))}</code>`,
    `<b>Privacy:</b> ${autoDeleteSourceMedia ? 'Auto-delete raw media enabled' : 'Source retention enabled'}`,
    '',
    '<i>Pick a one-tap preset or configure options below.</i>',
  ].join('\n');

  const presetButton = (id: TelegramPresetId) => {
    const preset = TELEGRAM_PRESETS[id];
    const active = isPresetActive(prefs, preset);
    return {
      text: `${active ? '✓ ' : ''}${preset.shortLabel}`,
      callback_data: `preset:${id}`,
    };
  };

  const replyMarkup = {
    inline_keyboard: [
      [presetButton('fast_voice'), presetButton('accurate_video')],
      [presetButton('high_scale'), presetButton('burned_mp4')],
      [
        { text: 'Formats', callback_data: 'nav:format' },
        { text: 'Models & Lang', callback_data: 'nav:model:m' },
      ],
      [
        { text: 'Subtitle Style', callback_data: 'nav:style:p' },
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
    'Tap any format below to toggle it. ASS, WebVTT, and Burned MP4 carry your custom subtitle style.',
    '',
    '<i>Quick bundles below update formats without changing your Whisper model.</i>',
  ].join('\n');

  const formatRows: Array<Array<{ text: string; callback_data: string }>> = [];
  for (let i = 0; i < allFormats.length; i += 2) {
    const row = allFormats.slice(i, i + 2).map((fmt) => {
      const enabled = prefs.formats.includes(fmt);
      return {
        text: `${enabled ? '✓ ' : '○ '}${FORMAT_META[fmt].shortLabel}`,
        callback_data: `fmt:${fmt}`,
      };
    });
    formatRows.push(row);
  }

  const replyMarkup = {
    inline_keyboard: [
      ...formatRows,
      [
        { text: FORMAT_BUNDLES.subs_only.label, callback_data: 'fbundle:subs_only' },
        { text: FORMAT_BUNDLES.creator_pack.label, callback_data: 'fbundle:creator_pack' },
        { text: FORMAT_BUNDLES.burned_video.label, callback_data: 'fbundle:burned_video' },
      ],
      [
        { text: 'Subtitle Style', callback_data: 'nav:style:p' },
        { text: '← Home', callback_data: 'nav:start' },
      ],
    ],
  };

  return { text, replyMarkup };
}

export function buildModelCard(
  prefs: ChatPreferences,
  customModels?: ReadonlyArray<CustomWhisperModelConfig>,
  tab: ModelTabId = 'models',
): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const allModels = getAllModelDefinitions(customModels);
  const currentDef = allModels.find((m) => m.id === prefs.model);
  const tierHint = currentDef
    ? `${currentDef.paramsLabel} · ${currentDef.dtype.toUpperCase()} · ≥${currentDef.minRamGb} GB RAM`
    : 'Registered ONNX model';

  const text = [
    '<b>Whisper Engine &amp; Language</b>',
    '',
    `<b>Model:</b> <code>${escapeHtml(modelDisplayName(prefs.model, customModels))}</code> (${escapeHtml(tierHint)})`,
    `<b>Language:</b> <code>${escapeHtml(languageDisplayName(prefs.language))}</code> · <b>Task:</b> <code>${prefs.task === 'translate' ? 'Translate → EN' : 'Transcribe'}</code>`,
    '',
    tab === 'models'
      ? '<i>Tiny/Base prioritize speed · Small, Medium &amp; Large v3 Turbo (★) deliver high-scale accuracy.</i>'
      : '<i>Select Auto-detect or lock a specific spoken language (all 15 supported).</i>',
  ].join('\n');

  const tabRow = [
    {
      text: `${tab === 'models' ? '● ' : ''}Whisper Models (${allModels.length})`,
      callback_data: 'nav:model:m',
    },
    {
      text: `${tab === 'languages' ? '● ' : ''}Languages (${SUPPORTED_LANGUAGES.length})`,
      callback_data: 'nav:model:l',
    },
  ];

  const bodyRows: Array<Array<{ text: string; callback_data: string }>> = [];

  if (tab === 'models') {
    const modelButtons = allModels.map((m, idx) => ({
      text: `${prefs.model === m.id ? '✓ ' : ''}${m.shortLabel}${m.tier === 'high-scale' ? ' ★' : m.tier === 'custom' ? ' ✦' : ''}`,
      // Index-based callback stays tiny (<= 6 bytes) regardless of custom model slug length
      callback_data: `m:${idx}`,
    }));
    for (let i = 0; i < modelButtons.length; i += 2) {
      bodyRows.push(modelButtons.slice(i, i + 2));
    }
  } else {
    const langButtons = SUPPORTED_LANGUAGES.map((lang) => {
      const shortName = lang.code === 'auto' ? 'Auto' : lang.label;
      return {
        text: `${prefs.language === lang.code ? '✓ ' : ''}${shortName}`,
        callback_data: `lang:${lang.code}`,
      };
    });
    for (let i = 0; i < langButtons.length; i += 3) {
      bodyRows.push(langButtons.slice(i, i + 3));
    }
  }

  const replyMarkup = {
    inline_keyboard: [
      tabRow,
      ...bodyRows,
      [
        {
          text: prefs.task === 'translate' ? 'Task: Translate → EN ✓' : 'Task: Transcribe (tap to → EN)',
          callback_data: 'task:toggle',
        },
      ],
      [
        { text: 'Formats', callback_data: 'nav:format' },
        { text: 'Subtitle Style', callback_data: 'nav:style:p' },
        { text: '← Home', callback_data: 'nav:start' },
      ],
    ],
  };

  return { text, replyMarkup };
}

export function buildStyleCard(
  prefs: ChatPreferences,
  tab: StyleTabId = 'presets',
): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const s = prefs.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
  const placementLabel = getAlignmentLabel(s.alignment);
  const backdropLabel =
    s.backgroundMode === 'box'
      ? `Box (${s.backgroundOpacity}% opacity)`
      : `Outline ${s.outlineWidth}px · Shadow ${s.shadowDepth}`;

  const text = [
    '<b>Subtitle Design &amp; Placement</b>',
    '',
    `<b>Preset:</b> <code>${escapeHtml(stylePresetDisplayName(s))}</code>`,
    `<b>Type:</b> <code>${escapeHtml(s.fontFamily)} · ${s.fontSize}px${s.bold ? ' Bold' : ''}${s.italic ? ' Italic' : ''}${s.uppercase ? ' CAPS' : ''}</code>`,
    `<b>Wrap:</b> <code>${s.maxCharsPerLine} chars × ${s.maxLines}L</code> · <b>Margin:</b> <code>${s.marginV}px</code>`,
    `<b>Color:</b> <code>${escapeHtml(s.textColor)}</code> · <b>Backdrop:</b> <code>${escapeHtml(backdropLabel)}</code>`,
    `<b>Position:</b> <code>${escapeHtml(placementLabel)}</code>`,
    '',
    '<i>Applies to styled ASS, WebVTT, and burned-in MP4 exports.</i>',
  ].join('\n');

  const tabRow = [
    { text: `${tab === 'presets' ? '● ' : ''}Presets`, callback_data: 'nav:style:p' },
    { text: `${tab === 'type' ? '● ' : ''}Type`, callback_data: 'nav:style:t' },
    { text: `${tab === 'position' ? '● ' : ''}Position`, callback_data: 'nav:style:a' },
    { text: `${tab === 'colors' ? '● ' : ''}Colors`, callback_data: 'nav:style:c' },
  ];

  const bodyRows: Array<Array<{ text: string; callback_data: string }>> = [];

  if (tab === 'presets') {
    bodyRows.push(
      [
        {
          text: `${s.presetId === 'classic' ? '✓ ' : ''}Classic`,
          callback_data: 'st:preset:classic',
        },
        {
          text: `${s.presetId === 'cinema' ? '✓ ' : ''}Cinema Gold`,
          callback_data: 'st:preset:cinema',
        },
      ],
      [
        {
          text: `${s.presetId === 'creator_box' ? '✓ ' : ''}Creator Box`,
          callback_data: 'st:preset:creator_box',
        },
        {
          text: `${s.presetId === 'minimal' ? '✓ ' : ''}Minimal Clean`,
          callback_data: 'st:preset:minimal',
        },
      ],
      [{ text: 'Reset to Default Style', callback_data: 'st:reset' }],
    );
  } else if (tab === 'type') {
    const shortFont = s.fontFamily.replace('Liberation ', 'Lib ').replace(' Narrow', ' Cond');
    bodyRows.push(
      [
        { text: `Font: ${shortFont}`, callback_data: 'st:font' },
        { text: `Size: ${s.fontSize}px`, callback_data: 'st:size' },
      ],
      [
        { text: `${s.bold ? '✓ ' : ''}Bold`, callback_data: 'st:bold' },
        { text: `${s.italic ? '✓ ' : ''}Italic`, callback_data: 'st:italic' },
        { text: `${s.uppercase ? '✓ ' : ''}CAPS`, callback_data: 'st:caps' },
      ],
      [
        { text: `Max Chars: ${s.maxCharsPerLine}`, callback_data: 'st:chars' },
        { text: `Max Lines: ${s.maxLines}`, callback_data: 'st:lines' },
      ],
    );
  } else if (tab === 'position') {
    const alignCell = (align: SubtitleAlignment, label: string) => ({
      text: `${s.alignment === align ? '✓ ' : ''}${label}`,
      callback_data: `st:align:${align}`,
    });
    // Full 9-point ASS numpad alignment grid (top row = 7,8,9; mid = 4,5,6; bottom = 1,2,3)
    bodyRows.push(
      [alignCell(7, '↖ Top-L'), alignCell(8, '↑ Top'), alignCell(9, '↗ Top-R')],
      [alignCell(4, '← Mid-L'), alignCell(5, '• Center'), alignCell(6, '→ Mid-R')],
      [alignCell(1, '↙ Bot-L'), alignCell(2, '↓ Bottom'), alignCell(3, '↘ Bot-R')],
      [{ text: `Vertical Margin: ${s.marginV}px`, callback_data: 'st:margin' }],
    );
  } else {
    const colorButtons = TELEGRAM_STYLE_COLORS.map((c) => ({
      text: `${s.textColor.toUpperCase() === c.hex ? '✓ ' : ''}${c.label}`,
      callback_data: `st:color:${c.hex.slice(1)}`,
    }));
    bodyRows.push(
      colorButtons.slice(0, 3),
      colorButtons.slice(3, 6),
      [
        {
          text: s.backgroundMode === 'box' ? 'Backdrop: Box' : 'Backdrop: Outline',
          callback_data: 'st:box',
        },
        s.backgroundMode === 'box'
          ? { text: `Opacity: ${s.backgroundOpacity}%`, callback_data: 'st:opacity' }
          : { text: `Outline: ${s.outlineWidth}px`, callback_data: 'st:outline' },
      ],
    );
  }

  const replyMarkup = {
    inline_keyboard: [
      tabRow,
      ...bodyRows,
      [
        { text: 'Formats', callback_data: 'nav:format' },
        { text: '← Home', callback_data: 'nav:start' },
      ],
    ],
  };

  return { text, replyMarkup };
}

export function buildStatusCard(
  chatJobs: JobRecord[],
  queueDepth: number,
  customModels?: ReadonlyArray<CustomWhisperModelConfig>,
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
            { text: '← Home', callback_data: 'nav:start' },
          ],
        ],
      },
    };
  }

  const lines = chatJobs.slice(0, 5).map((j) => {
    const badge =
      j.status === 'completed'
        ? `Done (${j.segmentCount} cues)`
        : j.status === 'failed'
          ? 'Failed'
          : j.status === 'canceled'
            ? 'Canceled'
            : `${j.status} · ${j.progress}%`;
    return `• <b>${escapeHtml(j.fileName)}</b>\n  <code>${escapeHtml(badge)}</code> · ${escapeHtml(modelDisplayName(j.model, customModels))}`;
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
  const latestFailed = !activeJob ? chatJobs.find((j) => j.status === 'failed') : undefined;

  const buttons: Array<Array<{ text: string; callback_data: string }>> = [];
  if (activeJob) {
    buttons.push([
      {
        text: `Cancel ${activeJob.fileName.slice(0, 22)}`,
        callback_data: `jc:${activeJob.id}`,
      },
    ]);
  } else if (latestFailed && !latestFailed.sourceDeleted) {
    buttons.push([
      {
        text: `Retry ${latestFailed.fileName.slice(0, 22)}`,
        callback_data: `jr:${latestFailed.id}`,
      },
    ]);
  }

  buttons.push([
    { text: 'Refresh', callback_data: 'nav:status' },
    { text: '← Home', callback_data: 'nav:start' },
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

export function buildHelpCard(
  autoDeleteSourceMedia: boolean,
  maxDurationMinutes = 60,
  maxFileMb = 20,
  dailyLimitPerChat = 0,
): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const limitLabel =
    maxFileMb >= 1000 ? `${Math.round(maxFileMb / 1000)} GB (Local Bot API)` : `${maxFileMb} MB`;
  const quotaNote =
    dailyLimitPerChat > 0 ? ` · Daily quota <code>${dailyLimitPerChat}/chat</code>` : '';
  const text = [
    '<b>SubNest Help &amp; Media Limits</b>',
    '',
    '<b>Supported media:</b> MP4, MOV, MKV, WebM, TS, FLV, MP3, WAV, FLAC, M4A, OGG voice notes, and Telegram video notes.',
    `<b>Limits:</b> Up to <code>${limitLabel}</code> via Telegram Bot API · Max duration <code>${maxDurationMinutes} min</code>${quotaNote}.`,
    `<b>Privacy:</b> 100% local on-device Whisper ONNX + FFmpeg. ${autoDeleteSourceMedia ? 'Raw uploads are purged right after processing.' : 'Admins manage source retention.'}`,
    '',
    '<b>Commands:</b>',
    '<code>/start</code> · Home menu &amp; 4 one-tap presets',
    '<code>/format</code> · Toggle SRT, VTT, ASS, TXT, JSON, Burned MP4',
    '<code>/style</code> · Full 4-tab subtitle design &amp; 9-point placement',
    '<code>/model</code> · Standard, High-Scale (★), custom models &amp; all 15 languages',
    '<code>/status</code> · Live jobs, queue depth, retry &amp; cancel',
    '<code>/cancel</code> · Stop your latest active or queued job',
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Models & Lang', callback_data: 'nav:model:m' },
          { text: 'Subtitle Style', callback_data: 'nav:style:p' },
        ],
        [{ text: '← Home', callback_data: 'nav:start' }],
      ],
    },
  };
}

export function buildJobQueuedCard(
  job: JobRecord,
  queueDepth: number,
  customModels?: ReadonlyArray<CustomWhisperModelConfig>,
): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const text = [
    `<b>Queued Locally (#${queueDepth})</b>`,
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<code>${renderProgressBar(0)}</code>`,
    `<b>Model:</b> ${escapeHtml(modelDisplayName(job.model, customModels))} · <b>Outputs:</b> ${escapeHtml(formatSummary(job.requestedFormats))}`,
    '<i>Waiting for next available local worker slot...</i>',
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Cancel Job', callback_data: `jc:${job.id}` },
          // Opens Queue Status in a separate message so live job progress edits never collide
          { text: 'Queue Status', callback_data: 'open:status' },
        ],
      ],
    },
  };
}

export function buildJobProgressCard(params: {
  job: JobRecord;
  slotIndex: number;
  stageDetail: string;
  customModels?: ReadonlyArray<CustomWhisperModelConfig>;
}): { text: string; replyMarkup: Record<string, unknown> } {
  const { job, slotIndex, stageDetail, customModels } = params;
  const attemptNote =
    job.attemptCount > 1 ? ` · Attempt ${job.attemptCount}/${job.maxAttempts}` : '';

  const text = [
    `<b>Processing Locally · Slot ${slotIndex + 1}${escapeHtml(attemptNote)}</b>`,
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<code>${renderProgressBar(job.progress)}</code>`,
    `<b>Stage:</b> ${escapeHtml(stageDetail)}`,
    `<b>Model:</b> ${escapeHtml(modelDisplayName(job.model, customModels))} · <b>Outputs:</b> ${escapeHtml(formatSummary(job.requestedFormats))}`,
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Cancel Job', callback_data: `jc:${job.id}` },
          { text: 'Queue Status', callback_data: 'open:status' },
        ],
      ],
    },
  };
}

export function buildJobCompletedCard(
  job: JobRecord,
  segmentCount: number,
  customModels?: ReadonlyArray<CustomWhisperModelConfig>,
): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const elapsed = job.processingMs ? `${(job.processingMs / 1000).toFixed(1)}s` : '—';
  const style = job.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
  const text = [
    '<b>Subtitles Ready</b>',
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<code>${renderProgressBar(100)}</code>`,
    `<b>Result:</b> ${segmentCount} cues in ${elapsed} · ${escapeHtml(modelDisplayName(job.model, customModels))}`,
    `<b>Style:</b> ${escapeHtml(stylePresetDisplayName(style))} (${style.fontSize}px) · <b>Delivered:</b> ${escapeHtml(formatSummary(job.requestedFormats))}`,
    '<i>Processed 100% locally on-device.</i>',
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Quick Restyle', callback_data: `jrs:${job.id}` },
          { text: 'Queue Status', callback_data: 'open:status' },
        ],
        [
          { text: 'Formats', callback_data: 'open:format' },
          { text: 'Models & Lang', callback_data: 'open:model' },
          { text: 'Home', callback_data: 'open:start' },
        ],
      ],
    },
  };
}

export function buildJobRestylePickerCard(
  job: JobRecord,
  canReburnMp4: boolean,
): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const curStyle = job.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
  const text = [
    '<b>Quick Restyle Completed Job</b>',
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<b>Current style:</b> <code>${escapeHtml(stylePresetDisplayName(curStyle))} · ${curStyle.fontSize}px</code>`,
    'Pick a design preset below to re-export styled SRT, WebVTT &amp; ASS instantly without re-running Whisper.',
    canReburnMp4
      ? '<i>Source video is still available — you can also re-burn a fresh MP4 below.</i>'
      : '<i>Source video was purged for privacy — text subtitle formats (SRT, VTT, ASS) will be refreshed and re-sent.</i>',
  ].join('\n');

  const rows: Array<Array<{ text: string; callback_data: string }>> = [
    [{ text: 'Apply My Latest Chat Style', callback_data: `jra:${job.id}:cur:0` }],
    [
      { text: 'Classic', callback_data: `jra:${job.id}:cla:0` },
      { text: 'Cinema Gold', callback_data: `jra:${job.id}:cin:0` },
    ],
    [
      { text: 'Creator Box', callback_data: `jra:${job.id}:box:0` },
      { text: 'Minimal Clean', callback_data: `jra:${job.id}:min:0` },
    ],
  ];

  if (canReburnMp4) {
    rows.push([
      { text: 'Apply Latest Style + Re-burn MP4', callback_data: `jra:${job.id}:cur:1` },
    ]);
  }

  rows.push([
    { text: 'Edit Chat Style', callback_data: 'nav:style:p' },
    { text: '← Home', callback_data: 'nav:start' },
  ]);

  return {
    text,
    replyMarkup: { inline_keyboard: rows },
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
    `Scheduled attempt <code>${job.attemptCount + 1}/${job.maxAttempts}</code> automatically with checkpoint preserved.`,
  ].join('\n');

  return {
    text,
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Cancel Job', callback_data: `jc:${job.id}` },
          { text: 'Queue Status', callback_data: 'open:status' },
        ],
      ],
    },
  };
}

export function buildJobFailedCard(
  job: JobRecord,
  errorMsg: string,
  canRetry = true,
): {
  text: string;
  replyMarkup: Record<string, unknown>;
} {
  const text = [
    '<b>Transcription Failed</b>',
    `<code>${escapeHtml(job.fileName)}</code>`,
    '',
    `<b>Reason:</b> ${escapeHtml(errorMsg)}`,
    canRetry
      ? '<i>Tap Retry Job below to run again, or switch Whisper model first.</i>'
      : '<i>Source media is no longer stored locally. Resend the file or adjust settings below.</i>',
  ].join('\n');

  const rows: Array<Array<{ text: string; callback_data: string }>> = [];
  if (canRetry) {
    rows.push([{ text: 'Retry Job Now', callback_data: `jr:${job.id}` }]);
  }
  rows.push([
    { text: 'Change Model', callback_data: 'open:model' },
    { text: 'Home', callback_data: 'open:start' },
  ]);

  return {
    text,
    replyMarkup: { inline_keyboard: rows },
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
    replyMarkup: {
      inline_keyboard: [
        [
          { text: 'Queue Status', callback_data: 'open:status' },
          { text: 'Home', callback_data: 'open:start' },
        ],
      ],
    },
  };
}
