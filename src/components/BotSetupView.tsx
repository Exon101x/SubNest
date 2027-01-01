import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  DownloadCloud,
  Lock,
  Plus,
  Power,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  FORMAT_META,
  SUPPORTED_LANGUAGES,
  VIDEO_QUALITY_OPTIONS,
  type BotSettings,
  type BotStatus,
  type SubtitleFormat,
  type SubtitleStyle,
  type SystemDiagnostics,
  type VideoExportQuality,
  type WebhookEventType,
  type WhisperModelId,
  type WhisperTask,
} from '../shared/types.ts';
import { DEFAULT_SUBTITLE_STYLE } from '../shared/subtitleStyles.ts';
import {
  getAllModelDefinitions,
  isTinyAsrModelId,
  RECOMMENDED_CUSTOM_MODEL_TEMPLATES,
  type WhisperQuantization,
} from '../shared/whisperModels.ts';
import { api } from '../lib/api.ts';
import { formatBytes, formatClockTime } from '../lib/formatters.ts';
import { getModelStatusDisplay } from '../lib/modelStatus.ts';
import { TelegramBotPreview } from './TelegramBotPreview.tsx';

interface BotSetupViewProps {
  settings: BotSettings | null;
  botStatus: BotStatus | null;
  diagnostics: SystemDiagnostics | null;
  authToken: string | null;
  onTokenUpdated: (token: string | null) => void;
  onToast: (tone: 'info' | 'success' | 'error', msg: string) => void;
}

const ALL_FORMATS: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];

const BOT_COMMANDS = [
  { cmd: '/start', desc: 'Home card with 4 one-tap presets (incl. High-Scale ★) & live config' },
  { cmd: '/format', desc: 'Toggle SRT, VTT, ASS, TXT, JSON, Burned MP4 & quick format bundles' },
  { cmd: '/style', desc: '4-tab style studio: presets, typography, 9-point placement & colors' },
  { cmd: '/model', desc: 'Pick Whisper models, all 15 languages, or toggle Translate → EN' },
  { cmd: '/status', desc: 'Live jobs, queue depth, one-tap cancel, and one-tap failed job retry' },
  { cmd: '/cancel', desc: 'Stop your latest active or queued transcription job' },
  { cmd: '/help', desc: 'Supported media formats, file limits, daily quota & navigation' },
];

function parseChatIds(text: string): string[] {
  return text
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter((s) => /^-?\d+$/.test(s));
}

export function BotSetupView({
  settings,
  botStatus,
  diagnostics,
  authToken,
  onTokenUpdated,
  onToast,
}: BotSetupViewProps) {
  const [defaultModel, setDefaultModel] = useState<WhisperModelId>('whisper-tiny');
  const [defaultLanguage, setDefaultLanguage] = useState<string>('auto');
  const [defaultTask, setDefaultTask] = useState<WhisperTask>('transcribe');
  const [defaultVideoQuality, setDefaultVideoQuality] = useState<VideoExportQuality>('master');
  const [defaultFormats, setDefaultFormats] = useState<SubtitleFormat[]>(['srt', 'vtt', 'txt']);
  const [defaultSubtitleStyle, setDefaultSubtitleStyle] = useState<SubtitleStyle>({
    ...DEFAULT_SUBTITLE_STYLE,
  });
  const [allowedChatsText, setAllowedChatsText] = useState('');
  const [maxDurationMinutes, setMaxDurationMinutes] = useState(30);
  const [autoDeleteSourceMedia, setAutoDeleteSourceMedia] = useState(true);
  const [defaultEnhanceSpeech, setDefaultEnhanceSpeech] = useState(true);
  const [telegramApiBaseUrl, setTelegramApiBaseUrl] = useState('');
  const [retentionDays, setRetentionDays] = useState(0);
  const [telegramDailyLimitPerChat, setTelegramDailyLimitPerChat] = useState(0);
  const [maxConcurrentJobs, setMaxConcurrentJobs] = useState(2);
  const [maxRetries, setMaxRetries] = useState(2);
  const [maxQueueDepth, setMaxQueueDepth] = useState(50);
  const [maxQueuedPerChat, setMaxQueuedPerChat] = useState(5);
  const [memoryGuardThresholdPct, setMemoryGuardThresholdPct] = useState(85);
  const [initialPrompt, setInitialPrompt] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const [webhookEvents, setWebhookEvents] = useState<WebhookEventType[]>(['completed', 'failed']);
  const [watchFolderEnabled, setWatchFolderEnabled] = useState(false);
  const [syncTelegramChats, setSyncTelegramChats] = useState(true);

  const [saving, setSaving] = useState(false);
  const [testingWebhook, setTestingWebhook] = useState(false);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [togglingBot, setTogglingBot] = useState(false);
  const [preloadingModels, setPreloadingModels] = useState<Set<string>>(() => new Set());
  const [switchingDefaultId, setSwitchingDefaultId] = useState<string | null>(null);
  const [removingModelId, setRemovingModelId] = useState<string | null>(null);

  const [addModelOpen, setAddModelOpen] = useState(false);
  const [customRepoId, setCustomRepoId] = useState('');
  const [customLabel, setCustomLabel] = useState('');
  const [customDtype, setCustomDtype] = useState<WhisperQuantization>('q8');
  const [customSizeMb, setCustomSizeMb] = useState(760);
  const [customMinRamGb, setCustomMinRamGb] = useState(3.5);
  const [addingCustomModel, setAddingCustomModel] = useState(false);

  const [newPasscode, setNewPasscode] = useState('');
  const [savingPasscode, setSavingPasscode] = useState(false);

  const allModels = useMemo(
    () => getAllModelDefinitions(settings?.customModels),
    [settings?.customModels],
  );
  const standardModels = useMemo(
    () => allModels.filter((m) => m.tier === 'standard'),
    [allModels],
  );
  const highScaleModels = useMemo(
    () => allModels.filter((m) => m.tier !== 'standard'),
    [allModels],
  );
  const modelStatusById = useMemo(
    () => new Map((diagnostics?.models ?? []).map((m) => [m.id, m])),
    [diagnostics?.models],
  );

  const hydratedRef = useRef(false);
  const isDirtyRef = useRef(false);

  const syncFromSettings = (s: BotSettings) => {
    setDefaultModel(s.defaultModel);
    setDefaultLanguage(s.defaultLanguage);
    setDefaultTask(s.defaultTask ?? 'transcribe');
    setDefaultVideoQuality(s.defaultVideoQuality ?? 'master');
    setDefaultFormats(s.defaultFormats);
    setDefaultSubtitleStyle(s.defaultSubtitleStyle ?? { ...DEFAULT_SUBTITLE_STYLE });
    setAllowedChatsText(s.allowedChatIds.join(', '));
    setMaxDurationMinutes(s.maxDurationMinutes);
    setAutoDeleteSourceMedia(s.autoDeleteSourceMedia);
    setDefaultEnhanceSpeech(s.defaultEnhanceSpeech ?? true);
    setTelegramApiBaseUrl(s.telegramApiBaseUrl ?? '');
    setRetentionDays(s.retentionDays ?? 0);
    setTelegramDailyLimitPerChat(s.telegramDailyLimitPerChat ?? 0);
    setMaxConcurrentJobs(s.maxConcurrentJobs);
    setMaxRetries(s.maxRetries);
    setMaxQueueDepth(s.maxQueueDepth);
    setMaxQueuedPerChat(s.maxQueuedPerChat);
    setMemoryGuardThresholdPct(s.memoryGuardThresholdPct);
    setInitialPrompt(s.initialPrompt ?? '');
    setWebhookUrl(s.webhookUrl ?? '');
    setWebhookEvents(s.webhookEvents ?? ['completed', 'failed']);
    setWatchFolderEnabled(Boolean(s.watchFolderEnabled));
  };

  useEffect(() => {
    if (!settings) return;
    if (!hydratedRef.current || !isDirtyRef.current) {
      hydratedRef.current = true;
      syncFromSettings(settings);
      return;
    }
    const validIds = new Set(getAllModelDefinitions(settings.customModels).map((m) => m.id));
    setDefaultModel((cur) => (validIds.has(cur) ? cur : settings.defaultModel));
  }, [settings]);

  const isDirty = useMemo(() => {
    if (!settings) return false;
    const savedFormats = [...settings.defaultFormats].sort().join(',');
    const draftFormats = [...defaultFormats].sort().join(',');
    const savedChats = settings.allowedChatIds.join(',');
    const draftChats = parseChatIds(allowedChatsText).join(',');
    const savedStyleJson = JSON.stringify(settings.defaultSubtitleStyle ?? DEFAULT_SUBTITLE_STYLE);
    const draftStyleJson = JSON.stringify(defaultSubtitleStyle);

    return (
      defaultModel !== settings.defaultModel ||
      defaultLanguage !== settings.defaultLanguage ||
      defaultTask !== (settings.defaultTask ?? 'transcribe') ||
      defaultVideoQuality !== (settings.defaultVideoQuality ?? 'master') ||
      draftFormats !== savedFormats ||
      draftStyleJson !== savedStyleJson ||
      draftChats !== savedChats ||
      maxDurationMinutes !== settings.maxDurationMinutes ||
      autoDeleteSourceMedia !== settings.autoDeleteSourceMedia ||
      defaultEnhanceSpeech !== (settings.defaultEnhanceSpeech ?? true) ||
      telegramApiBaseUrl.trim() !== (settings.telegramApiBaseUrl ?? '') ||
      retentionDays !== (settings.retentionDays ?? 0) ||
      telegramDailyLimitPerChat !== (settings.telegramDailyLimitPerChat ?? 0) ||
      maxConcurrentJobs !== settings.maxConcurrentJobs ||
      maxRetries !== settings.maxRetries ||
      maxQueueDepth !== settings.maxQueueDepth ||
      maxQueuedPerChat !== settings.maxQueuedPerChat ||
      memoryGuardThresholdPct !== settings.memoryGuardThresholdPct ||
      initialPrompt.trim() !== (settings.initialPrompt ?? '').trim() ||
      webhookUrl.trim() !== (settings.webhookUrl ?? '').trim() ||
      [...webhookEvents].sort().join(',') !== [...(settings.webhookEvents ?? ['completed', 'failed'])].sort().join(',') ||
      watchFolderEnabled !== Boolean(settings.watchFolderEnabled)
    );
  }, [
    settings,
    defaultModel,
    defaultLanguage,
    defaultTask,
    defaultVideoQuality,
    defaultFormats,
    defaultSubtitleStyle,
    allowedChatsText,
    maxDurationMinutes,
    autoDeleteSourceMedia,
    defaultEnhanceSpeech,
    telegramApiBaseUrl,
    retentionDays,
    telegramDailyLimitPerChat,
    maxConcurrentJobs,
    maxRetries,
    maxQueueDepth,
    maxQueuedPerChat,
    memoryGuardThresholdPct,
    initialPrompt,
    webhookUrl,
    webhookEvents,
    watchFolderEnabled,
  ]);

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const toggleFormat = (fmt: SubtitleFormat) => {
    setDefaultFormats((prev) => {
      if (prev.includes(fmt)) {
        const next = prev.filter((f) => f !== fmt);
        return next.length > 0 ? next : ['srt'];
      }
      return [...prev, fmt];
    });
  };

  const handleSetFormats = (nextFormats: SubtitleFormat[], label: string) => {
    setDefaultFormats(nextFormats);
    onToast('info', `Loaded "${label}" formats into draft. Click Save Settings to persist.`);
  };

  const handleSelectPreviewModel = (modelId: WhisperModelId) => {
    setDefaultModel(modelId);
    const match = allModels.find((m) => m.id === modelId);
    onToast(
      'info',
      `Selected ${match?.shortLabel ?? modelId} in draft. Click Save Settings to persist.`,
    );
  };

  const handleSelectPreviewLanguage = (langCode: string) => {
    setDefaultLanguage(langCode);
    const match = SUPPORTED_LANGUAGES.find((l) => l.code === langCode);
    onToast(
      'info',
      `Selected ${match?.label ?? langCode} in draft. Click Save Settings to persist.`,
    );
  };

  const handleUpdatePreviewStyle = (style: SubtitleStyle, feedback?: string) => {
    setDefaultSubtitleStyle(style);
    if (feedback) {
      onToast('info', `${feedback} Click Save Settings to persist.`);
    }
  };

  const handleApplyPreviewPreset = (preset: {
    model: WhisperModelId;
    formats: SubtitleFormat[];
    label: string;
  }) => {
    setDefaultModel(preset.model);
    setDefaultFormats(preset.formats);
    onToast('info', `Loaded "${preset.label}" preset into draft. Click Save Settings to persist.`);
  };

  const handleResetDraft = () => {
    if (!settings) return;
    syncFromSettings(settings);
    isDirtyRef.current = false;
    onToast('info', 'Reverted unsaved settings changes.');
  };

  const handleToggleBot = async () => {
    if (!botStatus || togglingBot) return;
    setTogglingBot(true);
    try {
      const next = !botStatus.running;
      const res = await api.toggleBot(authToken, next);
      if (res.botStatus.running) {
        onToast('success', `Telegram bot @${res.botStatus.username ?? 'bot'} is now polling.`);
      } else if (res.botStatus.lastError) {
        onToast('error', res.botStatus.lastError);
      } else {
        onToast('info', 'Telegram bot polling stopped.');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to toggle Telegram bot');
    } finally {
      setTogglingBot(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!allModels.some((m) => m.id === defaultModel)) {
      onToast(
        'error',
        `Selected Whisper model "${defaultModel}" is not registered. Choose a valid model and try again.`,
      );
      return;
    }
    setSaving(true);
    try {
      const allowedChatIds = parseChatIds(allowedChatsText);

      const res = await api.updateSettings(authToken, {
        defaultModel,
        defaultLanguage,
        defaultTask,
        defaultVideoQuality,
        defaultFormats,
        defaultSubtitleStyle,
        allowedChatIds,
        maxDurationMinutes,
        autoDeleteSourceMedia,
        defaultEnhanceSpeech,
        telegramApiBaseUrl: telegramApiBaseUrl.trim(),
        retentionDays,
        telegramDailyLimitPerChat,
        maxConcurrentJobs,
        maxRetries,
        maxQueueDepth,
        maxQueuedPerChat,
        memoryGuardThresholdPct,
        initialPrompt: initialPrompt.trim(),
        webhookUrl: webhookUrl.trim(),
        webhookEvents,
        watchFolderEnabled,
        syncTelegramChats,
      });
      if (res.settings.defaultModel !== defaultModel) {
        onToast(
          'error',
          `Server returned "${res.settings.defaultModel}" instead of "${defaultModel}".`,
        );
      }
      syncFromSettings(res.settings);
      isDirtyRef.current = false;
      const savedModelDef = allModels.find((m) => m.id === res.settings.defaultModel);
      const syncNote =
        res.syncedChats && res.syncedChats > 0
          ? ` · synced ${res.syncedChats} Telegram chat${res.syncedChats === 1 ? '' : 's'}`
          : '';
      onToast(
        'success',
        `Saved settings (default model: ${savedModelDef?.shortLabel ?? res.settings.defaultModel}${syncNote}).`,
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  const handleSetDefaultModel = async (modelId: WhisperModelId) => {
    if (switchingDefaultId || !allModels.some((m) => m.id === modelId)) return;
    setSwitchingDefaultId(modelId);
    try {
      const res = await api.updateSettings(authToken, {
        defaultModel: modelId,
        syncTelegramChats,
      });
      if (res.settings.defaultModel !== modelId) {
        onToast(
          'error',
          `Could not switch default model to "${modelId}" (server kept "${res.settings.defaultModel}").`,
        );
        return;
      }
      setDefaultModel(res.settings.defaultModel);
      const modelLabel =
        allModels.find((m) => m.id === res.settings.defaultModel)?.shortLabel ??
        res.settings.defaultModel;
      const syncNote =
        res.syncedChats && res.syncedChats > 0
          ? ` and synced ${res.syncedChats} Telegram chat${res.syncedChats === 1 ? '' : 's'}`
          : '';
      onToast('success', `Active default Whisper model switched to ${modelLabel}${syncNote}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to switch default model');
    } finally {
      setSwitchingDefaultId(null);
    }
  };

  const toggleWebhookEvent = (evt: WebhookEventType) => {
    setWebhookEvents((prev) =>
      prev.includes(evt) ? prev.filter((e) => e !== evt) : [...prev, evt],
    );
  };

  const handleTestWebhook = async () => {
    const trimmed = webhookUrl.trim();
    if (!trimmed || testingWebhook) return;
    setTestingWebhook(true);
    try {
      const res = await api.testWebhook(authToken, trimmed);
      if (res.ok) {
        onToast('success', `Test webhook delivered (HTTP ${res.status ?? 200}).`);
      } else {
        onToast('error', res.error || 'Webhook test failed.');
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Webhook test failed.');
    } finally {
      setTestingWebhook(false);
    }
  };

  const handleRunCleanup = async () => {
    if (cleaningUp) return;
    if (retentionDays <= 0) {
      onToast('info', 'Set Job Retention to at least 1 day before running cleanup.');
      return;
    }
    setCleaningUp(true);
    try {
      const res = await api.cleanupExpiredJobs(authToken, retentionDays);
      if (res.removed === 0) {
        onToast('info', `No completed jobs older than ${retentionDays} day(s) found.`);
      } else {
        onToast(
          'success',
          `Cleaned up ${res.removed} expired job(s) and freed ${formatBytes(res.freedBytes)}.`,
        );
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to clean up expired jobs');
    } finally {
      setCleaningUp(false);
    }
  };

  const handlePreloadModel = async (modelId: WhisperModelId) => {
    setPreloadingModels((prev) => {
      const next = new Set(prev);
      next.add(modelId);
      return next;
    });
    const modelLabel = allModels.find((m) => m.id === modelId)?.shortLabel ?? modelId;
    try {
      await api.preloadModel(authToken, modelId);
      onToast('success', `${modelLabel} is loaded in RAM and ready.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : `Failed to load ${modelLabel}`);
    } finally {
      setPreloadingModels((prev) => {
        const next = new Set(prev);
        next.delete(modelId);
        return next;
      });
    }
  };

  const handleApplyModelTemplate = (
    tpl: (typeof RECOMMENDED_CUSTOM_MODEL_TEMPLATES)[number],
  ) => {
    setCustomRepoId(tpl.repoId);
    setCustomLabel(tpl.label);
    setCustomDtype(tpl.dtype);
    setCustomSizeMb(tpl.approxSizeMb);
    setCustomMinRamGb(tpl.minRamGb);
  };

  const handleAddCustomModel = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addingCustomModel) return;
    setAddingCustomModel(true);
    try {
      const res = await api.addCustomModel(authToken, {
        repoId: customRepoId.trim(),
        label: customLabel.trim(),
        dtype: customDtype,
        approxSizeMb: customSizeMb,
        minRamGb: customMinRamGb,
      });
      setCustomRepoId('');
      setCustomLabel('');
      setCustomDtype('q8');
      setCustomSizeMb(760);
      setCustomMinRamGb(3.5);
      setAddModelOpen(false);
      onToast(
        'success',
        `Added custom Whisper model "${res.model.label}". Click Preload or select it in Telegram /model.`,
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not add custom Whisper model');
    } finally {
      setAddingCustomModel(false);
    }
  };

  const handleRemoveCustomModel = async (id: string, label: string) => {
    if (removingModelId) return;
    setRemovingModelId(id);
    try {
      const res = await api.removeCustomModel(authToken, id);
      const reassignedNote =
        res.reassignedJobs && res.reassignedJobs > 0
          ? ` Reassigned ${res.reassignedJobs} queued job${res.reassignedJobs === 1 ? '' : 's'} to ${res.settings.defaultModel}.`
          : '';
      onToast('info', `Removed custom model "${label}".${reassignedNote}`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Could not remove custom model');
    } finally {
      setRemovingModelId(null);
    }
  };

  const handleSetPasscode = async (passcodeValue: string | null) => {
    setSavingPasscode(true);
    try {
      const res = await api.updatePasscode(authToken, passcodeValue);
      onTokenUpdated(res.token ?? null);
      setNewPasscode('');
      onToast(
        'success',
        res.passcodeRequired
          ? 'Console passcode enabled on server.'
          : 'Console passcode removed.',
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to update passcode');
    } finally {
      setSavingPasscode(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* 1. Balanced 2-Column Top Band: Bot Connection + Interactive Live Telegram UI Preview */}
      <div className="grid grid-cols-1 items-stretch gap-6 xl:grid-cols-[minmax(0,1fr)_430px]">
        <section className="flex h-full flex-col rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#1E293B]">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Telegram Bot Connection
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Direct HTTPS long-polling with server-side{' '}
                <span className="font-mono text-[#334155] dark:text-[#CBD5E1]">
                  TELEGRAM_BOT_TOKEN
                </span>
              </p>
            </div>

            <button
              type="button"
              onClick={handleToggleBot}
              disabled={!botStatus?.tokenConfigured || togglingBot}
              className={`sn-btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 py-2 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-40 ${
                botStatus?.running
                  ? 'border border-[#FECACA] bg-[#FFFFFF] text-[#DC2626] hover:bg-[#FEF2F2] dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]'
                  : 'bg-[#0F172A] text-white hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]'
              }`}
            >
              <Power className="h-3.5 w-3.5" />
              {togglingBot
                ? 'Updating...'
                : botStatus?.running
                  ? 'Stop Polling'
                  : 'Start Polling'}
            </button>
          </div>

          {/* Connection Diagnostics Strip */}
          <div className="grid grid-cols-2 border-b border-[#E2E8F0] sm:grid-cols-4 dark:border-[#1E293B]">
            <div className="border-b border-r border-[#E2E8F0] px-4 py-3.5 sm:border-b-0 sm:px-5 dark:border-[#1E293B]">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                Server Secret
              </p>
              <p
                className={`mt-1 text-xs font-semibold ${
                  botStatus?.tokenConfigured
                    ? 'text-[#16A34A] dark:text-[#4ADE80]'
                    : 'text-[#D97706] dark:text-[#FBBF24]'
                }`}
              >
                {botStatus?.tokenConfigured ? 'Detected' : 'Not set'}
              </p>
            </div>
            <div className="border-b border-[#E2E8F0] px-4 py-3.5 sm:border-b-0 sm:border-r sm:px-5 dark:border-[#1E293B]">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                Polling State
              </p>
              <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                {botStatus?.running && (
                  <span
                    className="sn-live-ping inline-block h-1.5 w-1.5 rounded-full bg-current text-[#16A34A] dark:text-[#4ADE80]"
                    aria-hidden="true"
                  />
                )}
                <span>{botStatus?.running ? 'Active' : 'Stopped'}</span>
              </p>
              <p
                className={`mt-0.5 text-[10px] font-medium ${
                  botStatus?.botApiMode === 'local'
                    ? 'text-[#2563EB] dark:text-[#60A5FA]'
                    : 'text-[#64748B] dark:text-[#94A3B8]'
                }`}
              >
                {botStatus?.botApiMode === 'local'
                  ? `Local API · ${botStatus.botMaxFileMb ?? 2000} MB max`
                  : `Official API · ${botStatus?.botMaxFileMb ?? 20} MB max`}
              </p>
            </div>
            <div className="border-r border-[#E2E8F0] px-4 py-3.5 sm:px-5 dark:border-[#1E293B]">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                Bot Handle
              </p>
              <p className="mt-1 truncate font-mono text-xs text-[#0F172A] dark:text-[#F8FAFC]">
                {botStatus?.username ? `@${botStatus.username}` : '—'}
              </p>
            </div>
            <div className="px-4 py-3.5 sm:px-5">
              <p className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
                Last Heartbeat
              </p>
              <p className="mt-1 font-mono text-xs text-[#0F172A] tabular-nums dark:text-[#F8FAFC]">
                {formatClockTime(botStatus?.lastPollAt)}
              </p>
            </div>
          </div>

          {botStatus?.lastError && (
            <div className="border-b border-[#FECACA] bg-[#FEF2F2] px-5 py-2.5 text-xs text-[#991B1B] dark:border-[#7F1D1D] dark:bg-[#450A0A]/60 dark:text-[#FCA5A5]">
              {botStatus.lastError}
            </div>
          )}

          {/* Setup Instructions & Registered Commands */}
          <div className="flex flex-1 flex-col justify-between divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
            <div className="px-5 py-4">
              <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Connecting Your Telegram Bot
              </p>
              <ol className="mt-2 space-y-1.5 text-xs text-[#475569] dark:text-[#94A3B8]">
                <li>
                  1. Message{' '}
                  <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">@BotFather</span>{' '}
                  on Telegram and run{' '}
                  <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">/newbot</span> to
                  create a bot token.
                </li>
                <li>
                  2. Set{' '}
                  <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                    TELEGRAM_BOT_TOKEN
                  </span>{' '}
                  in your server environment secrets (never entered in browser forms).
                </li>
                <li>
                  3. Click{' '}
                  <span className="font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                    Start Polling
                  </span>
                  , then send any video, audio file, or voice note to receive live progress cards
                  and subtitles.
                </li>
              </ol>
            </div>

            <div className="px-5 py-4">
              <p className="mb-2.5 text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Registered Bot Commands
              </p>
              <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                {BOT_COMMANDS.map((item) => (
                  <div key={item.cmd} className="flex items-baseline gap-2.5 text-xs">
                    <span className="w-16 shrink-0 font-mono font-medium text-[#2563EB] dark:text-[#60A5FA]">
                      {item.cmd}
                    </span>
                    <span className="text-[#475569] dark:text-[#94A3B8]">{item.desc}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        <TelegramBotPreview
          botUsername={botStatus?.username ?? null}
          model={defaultModel}
          customModels={settings?.customModels}
          language={defaultLanguage}
          formats={defaultFormats}
          subtitleStyle={defaultSubtitleStyle}
          autoDeleteSourceMedia={autoDeleteSourceMedia}
          maxDurationMinutes={maxDurationMinutes}
          onToggleFormat={toggleFormat}
          onSetFormats={handleSetFormats}
          onSelectModel={handleSelectPreviewModel}
          onSelectLanguage={handleSelectPreviewLanguage}
          onUpdateStyle={handleUpdatePreviewStyle}
          onApplyPreset={handleApplyPreviewPreset}
        />
      </div>

      {/* 2. Engine Defaults, Multi-Task Pool & Privacy Rules */}
      <form
        onSubmit={handleSaveSettings}
        className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#1E293B]">
          <div>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Engine Defaults &amp; Privacy Rules
              </h2>
              {isDirty && (
                <span className="text-xs font-medium text-[#D97706] dark:text-[#FBBF24]">
                  Unsaved changes
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Applied to new Telegram chats unless overridden via /format or /model
            </p>
          </div>

          <div className="flex items-center gap-2">
            {isDirty && (
              <button
                type="button"
                onClick={handleResetDraft}
                disabled={saving}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#475569] transition-colors hover:bg-[#F8FAFC] hover:text-[#0F172A] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155] dark:hover:text-[#F8FAFC]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset
              </button>
            )}
            <button
              type="submit"
              disabled={saving || !isDirty}
              className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3.5 py-2 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isDirty
                  ? 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                  : 'bg-[#0F172A] text-white hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]'
              }`}
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>

        <div className="space-y-5 px-5 py-5">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <div>
              <label
                htmlFor="cfg-model"
                className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
              >
                Default Whisper Model
              </label>
              <select
                id="cfg-model"
                value={defaultModel}
                onChange={(e) => setDefaultModel(e.target.value as WhisperModelId)}
                className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
              >
                <optgroup label="Standard (Fast & Balanced)">
                  {standardModels.map((m) => {
                    const disp = getModelStatusDisplay(
                      modelStatusById.get(m.id),
                      preloadingModels.has(m.id),
                    );
                    return (
                      <option key={m.id} value={m.id}>
                        {m.shortLabel} (~{m.approxSizeMb} MB{disp.compactSuffix})
                      </option>
                    );
                  })}
                </optgroup>
                <optgroup label="High-Scale & Custom ONNX">
                  {highScaleModels.map((m) => {
                    const disp = getModelStatusDisplay(
                      modelStatusById.get(m.id),
                      preloadingModels.has(m.id),
                    );
                    return (
                      <option key={m.id} value={m.id}>
                        {m.shortLabel} (~{m.approxSizeMb} MB · {m.minRamGb} GB RAM{disp.compactSuffix})
                      </option>
                    );
                  })}
                </optgroup>
              </select>
              {(() => {
                const selectedStatus = modelStatusById.get(defaultModel);
                const disp = getModelStatusDisplay(
                  selectedStatus,
                  preloadingModels.has(defaultModel),
                );
                const unsavedModel = Boolean(settings && defaultModel !== settings.defaultModel);
                return (
                  <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${disp.dotClass}`} />
                    <span className={`font-medium ${disp.textClass}`}>{disp.label}</span>
                    {unsavedModel && (
                      <span className="text-[#D97706] dark:text-[#FBBF24]">· Save to apply</span>
                    )}
                  </p>
                );
              })()}
              <label
                htmlFor="cfg-sync-chats"
                className="mt-1.5 flex cursor-pointer items-center gap-2 text-[11px] text-[#475569] select-none dark:text-[#94A3B8]"
              >
                <input
                  id="cfg-sync-chats"
                  type="checkbox"
                  checked={syncTelegramChats}
                  onChange={(e) => setSyncTelegramChats(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB] dark:border-[#334155] dark:bg-[#1E293B]"
                />
                <span>Sync existing Telegram chats on save</span>
              </label>
            </div>

            <div>
              <label
                htmlFor="cfg-lang"
                className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
              >
                Default Language
              </label>
              <select
                id="cfg-lang"
                value={defaultLanguage}
                onChange={(e) => setDefaultLanguage(e.target.value)}
                className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="cfg-task"
                className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
              >
                Default Whisper Task
              </label>
              <select
                id="cfg-task"
                value={defaultTask}
                onChange={(e) => setDefaultTask(e.target.value as WhisperTask)}
                className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
              >
                <option value="transcribe">Transcribe (Original Language)</option>
                <option value="translate">Translate to English</option>
              </select>
              {defaultTask === 'translate' && isTinyAsrModelId(defaultModel) && (
                <p className="mt-1 text-[11px] text-[#D97706] dark:text-[#FBBF24]">
                  TinyASR transcribes in the spoken language; use a Whisper model for English translation.
                </p>
              )}
            </div>

            <div>
              <label
                htmlFor="cfg-video-quality"
                className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
              >
                Default Video Quality (H.264)
              </label>
              <select
                id="cfg-video-quality"
                value={defaultVideoQuality}
                onChange={(e) => setDefaultVideoQuality(e.target.value as VideoExportQuality)}
                className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-sm text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
              >
                {VIDEO_QUALITY_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                Preserves native resolution, 10-bit depth, color tags &amp; original audio when possible.
              </p>
            </div>

            <div>
              <label
                htmlFor="cfg-duration"
                className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
              >
                Max Media Duration (Minutes)
              </label>
              <input
                id="cfg-duration"
                type="number"
                min={1}
                max={240}
                value={maxDurationMinutes}
                onChange={(e) => setMaxDurationMinutes(Number(e.target.value) || 30)}
                className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
              />
            </div>
          </div>

          <div>
            <span className="mb-2 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
              Default Subtitle Output Formats
            </span>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
              {ALL_FORMATS.map((fmt) => {
                const active = defaultFormats.includes(fmt);
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => toggleFormat(fmt)}
                    className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] dark:border-[#3B82F6] dark:bg-[#1E3A5F]/60 dark:text-[#93C5FD]'
                        : 'border-[#CBD5E1] bg-[#FFFFFF] text-[#475569] hover:bg-[#F8FAFC] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]'
                    }`}
                  >
                    <span className="whitespace-nowrap">{FORMAT_META[fmt].shortLabel}</span>
                    {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="cfg-chats"
              className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
            >
              Allowed Telegram Chat IDs (Optional Allowlist)
            </label>
            <input
              id="cfg-chats"
              type="text"
              value={allowedChatsText}
              onChange={(e) => setAllowedChatsText(e.target.value)}
              placeholder="Leave empty to allow all chats, or enter comma-separated IDs (e.g. 123456789, -100987654)"
              className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
            />
          </div>

          <div>
            <label
              htmlFor="cfg-bot-api-url"
              className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
            >
              Custom Local Bot API URL (Optional — up to 2 GB files)
            </label>
            <input
              id="cfg-bot-api-url"
              type="url"
              value={telegramApiBaseUrl}
              onChange={(e) => setTelegramApiBaseUrl(e.target.value)}
              placeholder="http://127.0.0.1:8081"
              className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 font-mono text-xs text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
            />
            <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
              Leave empty to use the official Telegram Bot API (20 MB limit). Point to a self-hosted{' '}
              <span className="font-mono text-[#334155] dark:text-[#CBD5E1]">telegram-bot-api</span>{' '}
              server to stream uploads and downloads up to 2 GB.
            </p>
          </div>

          {/* Multi-Task Engine Concurrency, Retries & Backpressure */}
          <div className="border-t border-[#E2E8F0] pt-5 dark:border-[#1E293B]">
            <div className="mb-3">
              <h3 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Multi-Task Pool, Retries &amp; Backpressure
              </h3>
              <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Controls live worker slot count, exponential-backoff retries, fair queue limits, and host memory throttling
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]">
                  Worker Slots
                </span>
                <div className="flex items-center gap-1 rounded-md bg-[#F1F5F9] p-1 dark:bg-[#1E293B]">
                  {[1, 2, 3, 4].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setMaxConcurrentJobs(n)}
                      className={`flex-1 rounded py-1 font-mono text-xs font-medium tabular-nums transition-colors ${
                        maxConcurrentJobs === n
                          ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                          : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                      }`}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label
                  htmlFor="cfg-retries"
                  className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Auto-Retries (0–5)
                </label>
                <input
                  id="cfg-retries"
                  type="number"
                  min={0}
                  max={5}
                  value={maxRetries}
                  onChange={(e) =>
                    setMaxRetries(Math.min(5, Math.max(0, Number(e.target.value) || 0)))
                  }
                  className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                />
              </div>

              <div>
                <label
                  htmlFor="cfg-qdepth"
                  className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Max Queue Depth
                </label>
                <input
                  id="cfg-qdepth"
                  type="number"
                  min={5}
                  max={200}
                  value={maxQueueDepth}
                  onChange={(e) => setMaxQueueDepth(Number(e.target.value) || 50)}
                  className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                />
              </div>

              <div>
                <label
                  htmlFor="cfg-perchat"
                  className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Max Pending / Chat
                </label>
                <input
                  id="cfg-perchat"
                  type="number"
                  min={1}
                  max={20}
                  value={maxQueuedPerChat}
                  onChange={(e) => setMaxQueuedPerChat(Number(e.target.value) || 5)}
                  className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                />
              </div>

              <div>
                <label
                  htmlFor="cfg-memguard"
                  className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Memory Guard (%)
                </label>
                <input
                  id="cfg-memguard"
                  type="number"
                  min={60}
                  max={95}
                  value={memoryGuardThresholdPct}
                  onChange={(e) => setMemoryGuardThresholdPct(Number(e.target.value) || 85)}
                  className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 border-t border-[#E2E8F0] pt-4 sm:grid-cols-2 dark:border-[#1E293B]">
              <div>
                <label
                  htmlFor="cfg-retention"
                  className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Job Retention (Days · 0 = keep forever)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="cfg-retention"
                    type="number"
                    min={0}
                    max={365}
                    value={retentionDays}
                    onChange={(e) =>
                      setRetentionDays(Math.min(365, Math.max(0, Number(e.target.value) || 0)))
                    }
                    className="w-28 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                  />
                  <button
                    type="button"
                    onClick={handleRunCleanup}
                    disabled={cleaningUp || retentionDays <= 0}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    {cleaningUp ? 'Cleaning...' : 'Run Cleanup Now'}
                  </button>
                </div>
                <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Automatically removes completed, failed, and cancelled jobs older than this each hour.
                </p>
              </div>

              <div>
                <label
                  htmlFor="cfg-daily-quota"
                  className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Telegram Daily Quota / Chat (0 = unlimited)
                </label>
                <input
                  id="cfg-daily-quota"
                  type="number"
                  min={0}
                  max={500}
                  value={telegramDailyLimitPerChat}
                  onChange={(e) =>
                    setTelegramDailyLimitPerChat(
                      Math.min(500, Math.max(0, Number(e.target.value) || 0)),
                    )
                  }
                  className="w-32 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 font-mono text-sm text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                />
                <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Maximum Telegram jobs each chat can enqueue per UTC day.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  Default speech audio conditioning
                </p>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Runs FFmpeg highpass, lowpass, and loudness normalization before Whisper to improve noisy speech accuracy. Can be overridden per local upload.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={defaultEnhanceSpeech}
                aria-label="Toggle default speech audio conditioning"
                onClick={() => setDefaultEnhanceSpeech((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  defaultEnhanceSpeech ? 'bg-[#2563EB]' : 'bg-[#CBD5E1] dark:bg-[#334155]'
                }`}
              >
                <span
                  className={`sn-switch-knob block h-5 w-5 translate-y-0.5 rounded-full bg-white shadow-xs ${
                    defaultEnhanceSpeech ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
              <div>
                <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  Auto-delete raw source media after processing
                </p>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Immediately purges uploaded/downloaded audio and video files once subtitles are rendered. Disable only if you want to re-run jobs with different models.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoDeleteSourceMedia}
                aria-label="Toggle auto-delete raw source media"
                onClick={() => setAutoDeleteSourceMedia((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  autoDeleteSourceMedia ? 'bg-[#2563EB]' : 'bg-[#CBD5E1] dark:bg-[#334155]'
                }`}
              >
                <span
                  className={`sn-switch-knob block h-5 w-5 translate-y-0.5 rounded-full bg-white shadow-xs ${
                    autoDeleteSourceMedia ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>

            <div className="border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <label
                  htmlFor="cfg-initial-prompt"
                  className="text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                >
                  Default Whisper Vocabulary Prompt (Optional)
                </label>
                <span className="font-mono text-[10px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                  {initialPrompt.length}/400
                </span>
              </div>
              <textarea
                id="cfg-initial-prompt"
                rows={2}
                maxLength={400}
                value={initialPrompt}
                onChange={(e) => setInitialPrompt(e.target.value)}
                placeholder="Proper nouns, acronyms, or domain terms applied to new Whisper jobs unless overridden"
                className="w-full resize-none rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
              />
            </div>

            <div className="space-y-3 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
              <div>
                <h3 className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Webhook Alerts
                </h3>
                <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Sends a JSON POST to an external public HTTPS/HTTP endpoint when jobs finish (private/localhost addresses are blocked).
                </p>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id="cfg-webhook-url"
                  type="url"
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.example.com/subnest"
                  className="min-h-[38px] flex-1 rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 font-mono text-xs text-[#0F172A] placeholder:font-sans placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
                />
                <button
                  type="button"
                  onClick={() => void handleTestWebhook()}
                  disabled={testingWebhook || !webhookUrl.trim()}
                  className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#334155] transition-colors hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-40 sm:min-h-0 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]"
                >
                  <Send className="h-3.5 w-3.5" />
                  {testingWebhook ? 'Sending...' : 'Send Test'}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#334155] dark:text-[#CBD5E1]">
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={webhookEvents.includes('completed')}
                    onChange={() => toggleWebhookEvent('completed')}
                    className="h-4 w-4 rounded border-[#CBD5E1] accent-[#2563EB]"
                  />
                  Notify on completed
                </label>
                <label className="inline-flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={webhookEvents.includes('failed')}
                    onChange={() => toggleWebhookEvent('failed')}
                    className="h-4 w-4 rounded border-[#CBD5E1] accent-[#2563EB]"
                  />
                  Notify on failed
                </label>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 border-t border-[#E2E8F0] pt-4 dark:border-[#1E293B]">
              <div>
                <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                  Local watch folder auto-ingest
                </p>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Scans <span className="font-mono text-[#334155] dark:text-[#CBD5E1]">.sublocal-data/watch</span> every 15 seconds and queues new audio or video files automatically.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={watchFolderEnabled}
                aria-label="Toggle local watch folder auto-ingest"
                onClick={() => setWatchFolderEnabled((v) => !v)}
                className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                  watchFolderEnabled ? 'bg-[#2563EB]' : 'bg-[#CBD5E1] dark:bg-[#334155]'
                }`}
              >
                <span
                  className={`sn-switch-knob block h-5 w-5 translate-y-0.5 rounded-full bg-white shadow-xs ${
                    watchFolderEnabled ? 'translate-x-5.5' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* 3. Local Whisper Models Cache + Console Protection */}
      <div className="grid grid-cols-1 items-stretch gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section className="flex h-full flex-col rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#1E293B]">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Local Whisper ONNX Models
              </h2>
              <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Standard, high-scale, and custom ONNX models cached locally · FFmpeg{' '}
                {diagnostics?.ffmpegVersion ?? 'unavailable'} · {diagnostics?.cpuCount ?? 0} cores
              </p>
            </div>
            <button
              type="button"
              onClick={() => setAddModelOpen((v) => !v)}
              className={`sn-btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium ${
                addModelOpen
                  ? 'border border-[#CBD5E1] bg-[#F8FAFC] text-[#334155] hover:bg-[#F1F5F9] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:bg-[#334155]'
                  : 'bg-[#0F172A] text-white hover:bg-[#1E293B] dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]'
              }`}
            >
              {addModelOpen ? (
                <>
                  <X className="h-3.5 w-3.5" />
                  Close Form
                </>
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />
                  Add High-Scale Model
                </>
              )}
            </button>
          </div>

          {addModelOpen && (
            <form
              onSubmit={handleAddCustomModel}
              className="sn-banner-in space-y-3.5 border-b border-[#E2E8F0] bg-[#F8FAFC] px-5 py-4 dark:border-[#1E293B] dark:bg-[#0B1120]"
            >
              <div>
                <p className="text-xs font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                  Register Custom High-Scale Hugging Face ONNX Whisper Model
                </p>
                <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Pick a verified high-scale template below or enter any compatible ONNX Whisper repository slug (Transformers.js format).
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {RECOMMENDED_CUSTOM_MODEL_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.suggestedId}
                      type="button"
                      onClick={() => handleApplyModelTemplate(tpl)}
                      title={tpl.note}
                      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-medium text-[#334155] transition-colors hover:border-[#2563EB] hover:text-[#1D4ED8] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:border-[#60A5FA] dark:hover:text-[#93C5FD]"
                    >
                      <span>{tpl.label}</span>
                      <span className="font-mono text-[10px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
                        {tpl.dtype.toUpperCase()} · ~{tpl.approxSizeMb} MB
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="custom-repo-id"
                    className="mb-1 block text-[11px] font-medium text-[#334155] dark:text-[#CBD5E1]"
                  >
                    Hugging Face ONNX Repo ID
                  </label>
                  <input
                    id="custom-repo-id"
                    type="text"
                    required
                    value={customRepoId}
                    onChange={(e) => setCustomRepoId(e.target.value)}
                    placeholder="onnx-community/whisper-large-v3-ONNX"
                    className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="custom-model-label"
                    className="mb-1 block text-[11px] font-medium text-[#334155] dark:text-[#CBD5E1]"
                  >
                    Display Name
                  </label>
                  <input
                    id="custom-model-label"
                    type="text"
                    required
                    value={customLabel}
                    onChange={(e) => setCustomLabel(e.target.value)}
                    placeholder="Whisper Large v3 (Full Flagship)"
                    className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label
                    htmlFor="custom-dtype"
                    className="mb-1 block text-[11px] font-medium text-[#334155] dark:text-[#CBD5E1]"
                  >
                    Quantization
                  </label>
                  <select
                    id="custom-dtype"
                    value={customDtype}
                    onChange={(e) => setCustomDtype(e.target.value as WhisperQuantization)}
                    className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                  >
                    <option value="q8">q8 (Balanced 8-bit)</option>
                    <option value="q4">q4 (Compact 4-bit · Large)</option>
                    <option value="fp32">fp32 (Full Precision)</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="custom-size-mb"
                    className="mb-1 block text-[11px] font-medium text-[#334155] dark:text-[#CBD5E1]"
                  >
                    Est. Disk Size (MB)
                  </label>
                  <input
                    id="custom-size-mb"
                    type="number"
                    min={20}
                    max={12000}
                    value={customSizeMb}
                    onChange={(e) => setCustomSizeMb(Number(e.target.value) || 750)}
                    className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="custom-ram-gb"
                    className="mb-1 block text-[11px] font-medium text-[#334155] dark:text-[#CBD5E1]"
                  >
                    Min RAM (GB)
                  </label>
                  <input
                    id="custom-ram-gb"
                    type="number"
                    step="0.5"
                    min={0.5}
                    max={64}
                    value={customMinRamGb}
                    onChange={(e) => setCustomMinRamGb(Number(e.target.value) || 3)}
                    className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 font-mono text-xs text-[#0F172A] tabular-nums focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:focus:border-[#60A5FA]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  High-scale models appear immediately in Bot Setup, Upload Drawer, and Telegram /model.
                </span>
                <button
                  type="submit"
                  disabled={addingCustomModel || !customRepoId.trim() || !customLabel.trim()}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#2563EB] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#1D4ED8] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {addingCustomModel ? 'Adding...' : 'Register Model'}
                </button>
              </div>
            </form>
          )}

          <div className="flex-1 divide-y divide-[#E2E8F0] dark:divide-[#1E293B]">
            {(diagnostics?.models?.length ? diagnostics.models : allModels.map((def) => ({
              ...def,
              cached: false,
              loaded: false,
              inUse: false,
              inUseCount: 0,
              loading: false,
              status: 'not_downloaded' as const,
              statusDetail: null,
              effectiveDtype: null,
              diskSizeMb: null,
              lastLoadedAt: null,
              downloadProgress: null,
              lastError: null,
            }))).map((model) => {
              const localPreloading = preloadingModels.has(model.id);
              const hasLiveStatus = Boolean(diagnostics?.models?.length);
              const disp = getModelStatusDisplay(
                hasLiveStatus ? model : undefined,
                localPreloading,
              );
              const isWorking = disp.isBusy;
              const isRemoving = removingModelId === model.id;
              const isSwitching = switchingDefaultId === model.id;
              const isSavedDefault = settings?.defaultModel === model.id;
              const isDraftDefault = defaultModel === model.id && !isSavedDefault;

              const progressButtonLabel = model.inUse
                ? 'Active'
                : isWorking
                  ? disp.state === 'downloading'
                    ? `Downloading ${model.downloadProgress ?? 0}%`
                    : 'Loading...'
                  : model.loaded
                    ? 'Loaded'
                    : model.cached
                      ? 'Load in RAM'
                      : 'Download & Load';

              return (
                <div
                  key={model.id}
                  className={`flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 transition-colors ${
                    isSavedDefault
                      ? 'bg-[#F8FAFC] dark:bg-[#0B1120]/70'
                      : ''
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <p className="text-sm font-medium text-[#0F172A] dark:text-[#F8FAFC]">
                        {model.label}
                      </p>
                      {isSavedDefault && (
                        <>
                          <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] font-semibold text-[#16A34A] dark:text-[#4ADE80]">
                            Default
                          </span>
                        </>
                      )}
                      {isDraftDefault && (
                        <>
                          <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] font-medium text-[#D97706] dark:text-[#FBBF24]">
                            Selected (unsaved)
                          </span>
                        </>
                      )}
                      {model.engine === 'tinyasr' && (
                        <>
                          <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] font-medium text-[#0891B2] dark:text-[#22D3EE]">
                            TinyASR
                          </span>
                        </>
                      )}
                      {model.tier === 'high-scale' && (
                        <>
                          <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] font-medium text-[#2563EB] dark:text-[#60A5FA]">
                            High-Scale
                          </span>
                        </>
                      )}
                      {model.tier === 'custom' && (
                        <>
                          <span className="text-[#CBD5E1] dark:text-[#334155]" aria-hidden="true">
                            ·
                          </span>
                          <span className="text-[11px] font-medium text-[#7C3AED] dark:text-[#A78BFA]">
                            Custom ONNX
                          </span>
                        </>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      <span className="break-all font-mono">{model.repoId}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono uppercase tabular-nums">
                        {model.effectiveDtype ?? model.dtype}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">~{model.approxSizeMb} MB</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{model.minRamGb} GB RAM</span>
                      <span aria-hidden="true">·</span>
                      <span className={`inline-flex items-center gap-1.5 font-medium ${disp.textClass}`}>
                        <span
                          className={`${isWorking || model.status === 'in_use' ? 'sn-live-ping ' : ''}inline-block h-1.5 w-1.5 shrink-0 rounded-full ${disp.dotClass}`}
                        />
                        <span>{disp.label}</span>
                      </span>
                    </div>
                    {isWorking && model.statusDetail && (
                      <p className="sn-banner-in mt-1 truncate font-mono text-[11px] text-[#475569] dark:text-[#94A3B8]">
                        {model.statusDetail}
                      </p>
                    )}
                    {!isWorking && model.status === 'in_use' && model.statusDetail && (
                      <p className="sn-banner-in mt-1 font-mono text-[11px] text-[#2563EB] dark:text-[#60A5FA]">
                        {model.statusDetail}
                      </p>
                    )}
                    {model.lastError && !isWorking && (
                      <p className="sn-banner-in mt-1 text-[11px] text-[#DC2626] dark:text-[#F87171]">
                        {model.lastError}
                      </p>
                    )}
                    {isWorking && (
                      <div className="mt-2 h-1.5 w-60 max-w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1E293B]">
                        {disp.progress !== null ? (
                          <div
                            className="sn-progress-bar h-full rounded-full bg-[#2563EB] transition-[width] duration-300 ease-out dark:bg-[#3B82F6]"
                            style={{ width: `${Math.min(100, Math.max(4, disp.progress))}%` }}
                          />
                        ) : (
                          <div className="sn-indeterminate-bar h-full w-full rounded-full text-[#D97706] dark:text-[#FBBF24]" />
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {!isSavedDefault && (
                      <button
                        type="button"
                        onClick={() => void handleSetDefaultModel(model.id)}
                        disabled={isSwitching || isRemoving}
                        className="sn-btn-press inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#334155] hover:border-[#2563EB] hover:text-[#1D4ED8] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:hover:border-[#60A5FA] dark:hover:text-[#93C5FD]"
                      >
                        <Check className="h-3.5 w-3.5" />
                        {isSwitching ? 'Switching...' : 'Set Default'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handlePreloadModel(model.id)}
                      disabled={isWorking || isRemoving || model.loaded || model.inUse}
                      className="sn-btn-press inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F1F5F9] dark:hover:bg-[#334155]"
                    >
                      <DownloadCloud className="h-3.5 w-3.5 text-[#475569] dark:text-[#94A3B8]" />
                      {progressButtonLabel}
                    </button>
                    {!model.builtIn && (
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomModel(model.id, model.label)}
                        disabled={isWorking || isRemoving || model.inUse}
                        aria-label={`Remove ${model.label}`}
                        className="sn-btn-press inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[#FECACA] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] disabled:opacity-40 dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="flex h-full flex-col rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="border-b border-[#E2E8F0] px-5 py-3.5 dark:border-[#1E293B]">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#0F172A] dark:text-[#F8FAFC]" />
              <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                Administrator Console Protection
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
              Protect queue controls and subtitle history with a server-verified passcode
            </p>
          </div>

          <div className="flex flex-1 flex-col justify-center px-5 py-4">
            {diagnostics?.passcodeFromEnv ? (
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-[#16A34A] dark:text-[#4ADE80]">
                  Server Environment Protection Active
                </p>
                <p className="text-xs text-[#475569] dark:text-[#94A3B8]">
                  Console access is enforced by the{' '}
                  <span className="font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                    ADMIN_PASSCODE
                  </span>{' '}
                  server secret with per-IP login rate limiting.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div>
                  <label
                    htmlFor="console-passcode"
                    className="mb-1.5 block text-xs font-medium text-[#334155] dark:text-[#CBD5E1]"
                  >
                    {diagnostics?.passcodeEnabled
                      ? 'Rotate Local Admin Passcode'
                      : 'Enable Local Admin Passcode (Optional)'}
                  </label>
                  <input
                    id="console-passcode"
                    type="password"
                    value={newPasscode}
                    onChange={(e) => setNewPasscode(e.target.value)}
                    placeholder="Minimum 4 characters (stored salted hash)"
                    className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-2 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingPasscode || newPasscode.trim().length < 4}
                    onClick={() => handleSetPasscode(newPasscode)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-[#0F172A] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#1E293B] disabled:opacity-40 dark:bg-[#F8FAFC] dark:text-[#0F172A] dark:hover:bg-[#E2E8F0]"
                  >
                    <Lock className="h-3.5 w-3.5" />
                    {diagnostics?.passcodeEnabled ? 'Update Passcode' : 'Enable Lock'}
                  </button>
                  {diagnostics?.passcodeEnabled && (
                    <button
                      type="button"
                      disabled={savingPasscode}
                      onClick={() => handleSetPasscode(null)}
                      className="whitespace-nowrap rounded-md border border-[#FECACA] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#DC2626] transition-colors hover:bg-[#FEF2F2] disabled:opacity-40 dark:border-[#7F1D1D] dark:bg-[#0F172A] dark:text-[#F87171] dark:hover:bg-[#450A0A]"
                    >
                      Disable Lock
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
