import crypto from 'node:crypto';
import { createWriteStream, openAsBlob } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import {
  FORMAT_META,
  SUPPORTED_LANGUAGES,
  type BotSettings,
  type BotStatus,
  type ChatPreferences,
  type JobRecord,
  type MediaType,
  type SubtitleAlignment,
  type SubtitleFormat,
  type SubtitleStyle,
  type WhisperModelId,
} from '../src/shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  getAlignmentLabel,
  getPresetStyle,
  SUBTITLE_FONTS,
  type SubtitleStylePresetId,
} from '../src/shared/subtitleStyles.ts';
import { getAllModelDefinitions, getModelLabel } from '../src/shared/whisperModels.ts';
import {
  assertPathInside,
  normalizeTelegramApiBaseUrl,
  sanitizeFileName,
  UPLOADS_DIR,
} from './storage.ts';
import { isRegisteredWhisperModel } from './whisperEngine.ts';
import {
  buildFormatCard,
  buildHelpCard,
  buildJobCanceledCard,
  buildJobQueuedCard,
  buildJobRestylePickerCard,
  buildModelCard,
  buildStartCard,
  buildStatusCard,
  buildStyleCard,
  escapeHtml,
  FORMAT_BUNDLES,
  TELEGRAM_PRESETS,
  type FormatBundleId,
  type ModelTabId,
  type StyleTabId,
  type TelegramPresetId,
} from './telegramUi.ts';

const OFFICIAL_TELEGRAM_API_BASE = 'https://api.telegram.org';
const OFFICIAL_MAX_BOT_API_BYTES = 20 * 1024 * 1024; // Standard Telegram Bot API 20 MB limit
const LOCAL_MAX_BOT_API_BYTES = 2000 * 1024 * 1024; // Self-hosted Local Bot API ~2 GB limit

interface TelegramUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
}

interface TelegramMessage {
  message_id: number;
  chat: { id: number; type: string; title?: string; username?: string; first_name?: string };
  from?: TelegramUser;
  text?: string;
  caption?: string;
  video?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number; duration?: number };
  audio?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number; duration?: number };
  voice?: { file_id: string; mime_type?: string; file_size?: number; duration?: number };
  video_note?: { file_id: string; file_size?: number; duration?: number };
  document?: { file_id: string; file_name?: string; mime_type?: string; file_size?: number };
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

export interface TelegramBotHooks {
  getSettings: () => BotSettings;
  getChatPreferences: (chatId: string) => ChatPreferences;
  updateChatPreferences: (chatId: string, updater: (prev: ChatPreferences) => ChatPreferences) => ChatPreferences;
  getJobsForChat: (chatId: string) => JobRecord[];
  getChatJobById: (chatId: string, jobId: string) => JobRecord | null;
  getQueueDepth: () => number;
  canRetryChatJob: (chatId: string, jobId: string) => boolean;
  canReburnChatJob: (chatId: string, jobId: string) => boolean;
  enqueueTelegramJob: (params: {
    chatId: string;
    senderName: string;
    fileName: string;
    mediaType: MediaType;
    fileSizeBytes: number;
    durationSec: number | null;
    localFilePath: string;
    model: WhisperModelId;
    language: string;
    task?: 'transcribe' | 'translate';
    requestedFormats: SubtitleFormat[];
    subtitleStyle?: SubtitleStyle;
    statusMessageId?: number;
  }) => JobRecord;
  cancelLatestChatJob: (chatId: string) => JobRecord | null;
  cancelChatJobById: (chatId: string, jobId: string) => JobRecord | null;
  retryChatJobById: (
    chatId: string,
    jobId: string,
    statusMessageId?: number,
  ) => { job: JobRecord | null; error?: string };
  restyleChatJobById: (
    chatId: string,
    jobId: string,
    styleOverride: Partial<SubtitleStyle>,
    reburnMp4: boolean,
  ) => Promise<{ job: JobRecord | null; error?: string }>;
  onStatusChanged: (status: BotStatus) => void;
  onLog: (level: 'info' | 'warn' | 'error', message: string, jobId?: string) => void;
}

function parseBotCommand(rawText: string): string | null {
  const match = rawText.trim().match(/^\/([a-z0-9_]+)(?:@[a-z0-9_]+)?(?:\s|$)/i);
  return match ? match[1].toLowerCase() : null;
}

export class TelegramBotService {
  private hooks: TelegramBotHooks;
  private pollAbort: AbortController | null = null;
  private pollGeneration = 0;
  private running = false;
  private offset = 0;
  private seenChats = new Set<string>();
  private status: BotStatus = {
    tokenConfigured: false,
    running: false,
    username: null,
    displayName: null,
    lastError: null,
    lastPollAt: null,
    activeChatsCount: 0,
  };

  constructor(hooks: TelegramBotHooks) {
    this.hooks = hooks;
    this.status.tokenConfigured = Boolean(this.getToken());
  }

  private getToken(): string {
    return (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
  }

  private redactToken(message: string): string {
    let safe = message.replace(/bot\d+:[A-Za-z0-9_-]+/g, 'bot[REDACTED]');
    const token = this.getToken();
    if (token) {
      safe = safe.split(token).join('[REDACTED]');
    }
    return safe;
  }

  private getApiBaseUrl(): string {
    const envRaw = process.env.TELEGRAM_API_BASE_URL;
    if (typeof envRaw === 'string' && envRaw.trim()) {
      try {
        const normalized = normalizeTelegramApiBaseUrl(envRaw);
        if (normalized) return normalized;
      } catch {
        // Fall through to saved settings or official endpoint
      }
    }
    const configured = this.hooks.getSettings().telegramApiBaseUrl;
    if (configured) {
      try {
        const normalized = normalizeTelegramApiBaseUrl(configured);
        if (normalized) return normalized;
      } catch {
        // Fall through to official endpoint
      }
    }
    return OFFICIAL_TELEGRAM_API_BASE;
  }

  private isLocalBotApi(): boolean {
    return this.getApiBaseUrl() !== OFFICIAL_TELEGRAM_API_BASE;
  }

  private getMaxFileBytes(): number {
    return this.isLocalBotApi() ? LOCAL_MAX_BOT_API_BYTES : OFFICIAL_MAX_BOT_API_BYTES;
  }

  private getMaxFileMb(): number {
    return this.isLocalBotApi() ? 2000 : 20;
  }

  public getStatus(): BotStatus {
    const local = this.isLocalBotApi();
    return {
      ...this.status,
      tokenConfigured: Boolean(this.getToken()),
      activeChatsCount: this.seenChats.size,
      botApiMode: local ? 'local' : 'official',
      botMaxFileMb: local ? 2000 : 20,
    };
  }

  private emitStatus(): void {
    this.hooks.onStatusChanged(this.getStatus());
  }

  private async parseTelegramJson<T>(
    res: Response,
    context: string,
  ): Promise<{ ok: boolean; result?: T; description?: string }> {
    const raw = await res.text();
    try {
      return JSON.parse(raw) as { ok: boolean; result?: T; description?: string };
    } catch {
      throw new Error(`Telegram ${context} returned non-JSON response (HTTP ${res.status})`);
    }
  }

  private async apiCall<T>(
    method: string,
    body?: Record<string, unknown>,
    signal?: AbortSignal,
    timeoutMs = 30_000,
  ): Promise<T> {
    const token = this.getToken();
    if (!token) {
      throw new Error('TELEGRAM_BOT_TOKEN is not configured');
    }

    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    const baseUrl = this.getApiBaseUrl();
    const res = await fetch(`${baseUrl}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: combinedSignal,
      redirect: 'error',
    });

    const data = await this.parseTelegramJson<T>(res, method);
    if (!res.ok || !data.ok) {
      throw new Error(data.description || `Telegram API error (${res.status})`);
    }
    return data.result as T;
  }

  public async sendMessage(
    chatId: string | number,
    text: string,
    replyMarkup?: Record<string, unknown>,
    parseMode: 'HTML' | undefined = 'HTML',
  ): Promise<number | undefined> {
    try {
      const result = await this.apiCall<{ message_id: number }>('sendMessage', {
        chat_id: chatId,
        text,
        ...(parseMode ? { parse_mode: parseMode } : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
      return result.message_id;
    } catch (err) {
      const msg = this.redactToken(err instanceof Error ? err.message : 'Unknown error');
      this.hooks.onLog('warn', `Telegram sendMessage failed: ${msg}`);
      return undefined;
    }
  }

  public async editMessage(
    chatId: string | number,
    messageId: number,
    text: string,
    replyMarkup?: Record<string, unknown>,
    parseMode: 'HTML' | undefined = 'HTML',
  ): Promise<void> {
    try {
      await this.apiCall('editMessageText', {
        chat_id: chatId,
        message_id: messageId,
        text,
        ...(parseMode ? { parse_mode: parseMode } : {}),
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
    } catch {
      // Ignore "message is not modified" and minor rate-limit edits
    }
  }

  public async sendLocalFile(
    chatId: string | number,
    filePath: string,
    fileName: string,
    kind: 'document' | 'video',
    caption?: string,
  ): Promise<void> {
    const token = this.getToken();
    if (!token) throw new Error('TELEGRAM_BOT_TOKEN is not configured');

    const stat = await fs.stat(filePath);
    const maxBytes = this.getMaxFileBytes();
    if (stat.size > maxBytes) {
      throw new Error(
        `Output file (${Math.round(stat.size / (1024 * 1024))} MB) exceeds Telegram Bot API ${this.getMaxFileMb()} MB upload limit`,
      );
    }

    const method = kind === 'video' ? 'sendVideo' : 'sendDocument';
    const baseUrl = this.getApiBaseUrl();
    const uploadTimeoutMs = this.isLocalBotApi() ? 300_000 : 120_000;

    let lastErr: Error | null = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const form = new FormData();
        form.append('chat_id', String(chatId));
        if (caption) {
          form.append('caption', caption);
        }

        // Stream file from disk without buffering multi-hundred-MB videos into RAM
        const blob = await openAsBlob(filePath);
        form.append(kind === 'video' ? 'video' : 'document', blob, fileName);

        const res = await fetch(`${baseUrl}/bot${token}/${method}`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(uploadTimeoutMs),
          redirect: 'error',
        });
        const data = await this.parseTelegramJson<unknown>(res, method);
        if (!res.ok || !data.ok) {
          throw new Error(data.description || `Telegram ${method} failed (${res.status})`);
        }
        return;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : `Telegram ${method} failed`;
        lastErr = new Error(this.redactToken(rawMsg));
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
    }

    throw lastErr ?? new Error(`Telegram ${method} failed`);
  }

  public async start(): Promise<BotStatus> {
    const token = this.getToken();
    this.status.tokenConfigured = Boolean(token);

    if (!token) {
      this.status.running = false;
      this.status.lastError = null;
      this.emitStatus();
      return this.getStatus();
    }

    if (this.running) {
      return this.getStatus();
    }

    try {
      const me = await this.apiCall<TelegramUser>('getMe');
      this.status.username = me.username ?? null;
      this.status.displayName = [me.first_name, me.last_name].filter(Boolean).join(' ') || me.username || 'Telegram Bot';
      this.status.lastError = null;
      this.running = true;
      this.status.running = true;

      // Register bot commands in Telegram UI
      await this.apiCall('setMyCommands', {
        commands: [
          { command: 'start', description: 'Home menu, 4 presets & active Whisper settings' },
          { command: 'format', description: 'Toggle subtitle outputs (SRT, VTT, ASS, TXT, JSON, MP4)' },
          { command: 'style', description: '4-tab subtitle design studio & 9-point placement' },
          { command: 'model', description: 'Choose Standard/High-Scale/Custom models & 15 languages' },
          { command: 'status', description: 'Live job queue, progress, retry & cancel' },
          { command: 'cancel', description: 'Cancel your latest queued or active job' },
          { command: 'help', description: 'Supported media types, limits & privacy info' },
        ],
      }).catch(() => {});

      this.hooks.onLog('info', `Telegram bot @${this.status.username ?? 'bot'} connected and polling locally.`);
      this.emitStatus();
      const generation = ++this.pollGeneration;
      void this.pollLoop(generation);
    } catch (err) {
      this.running = false;
      this.status.running = false;
      this.status.lastError = this.redactToken(
        err instanceof Error ? err.message : 'Failed to connect to Telegram API',
      );
      this.hooks.onLog('error', `Telegram bot failed to start: ${this.status.lastError}`);
      this.emitStatus();
    }

    return this.getStatus();
  }

  public stop(): BotStatus {
    this.pollGeneration += 1;
    if (this.pollAbort) {
      this.pollAbort.abort();
      this.pollAbort = null;
    }
    if (this.running) {
      this.hooks.onLog('info', 'Telegram bot polling stopped by administrator.');
    }
    this.running = false;
    this.status.running = false;
    this.emitStatus();
    return this.getStatus();
  }

  private async pollLoop(generation: number): Promise<void> {
    while (this.running && generation === this.pollGeneration) {
      const controller = new AbortController();
      this.pollAbort = controller;
      try {
        const updates = await this.apiCall<TelegramUpdate[]>(
          'getUpdates',
          {
            offset: this.offset,
            timeout: 25,
            allowed_updates: ['message', 'callback_query'],
          },
          controller.signal,
          60_000,
        );

        if (!this.running || generation !== this.pollGeneration) break;

        this.status.lastPollAt = new Date().toISOString();
        this.status.lastError = null;

        for (const update of updates) {
          if (!this.running || generation !== this.pollGeneration) break;
          this.offset = Math.max(this.offset, update.update_id + 1);
          const task = update.message
            ? this.handleMessage(update.message)
            : update.callback_query
              ? this.handleCallback(update.callback_query)
              : null;
          if (task) {
            void task.catch((err) => {
              const msg = this.redactToken(err instanceof Error ? err.message : 'Update handler error');
              this.hooks.onLog('warn', `Telegram update error: ${msg}`);
            });
          }
        }
      } catch (err) {
        if (!this.running || generation !== this.pollGeneration) break;
        const msg = this.redactToken(err instanceof Error ? err.message : 'Polling error');
        if (!msg.toLowerCase().includes('abort')) {
          this.status.lastError = msg;
          this.hooks.onLog('warn', `Telegram polling transient error: ${msg}`);
          this.emitStatus();
          await new Promise((r) => setTimeout(r, 3500));
        }
      }
    }
  }

  private isChatAuthorized(chatId: string): boolean {
    const allowed = this.hooks.getSettings().allowedChatIds;
    if (allowed.length === 0) return true;
    return allowed.includes(chatId);
  }

  private buildMenuCard(
    target: string,
    chatId: string,
    prefs: ChatPreferences,
    settings: BotSettings,
  ): { text: string; replyMarkup: Record<string, unknown> } | null {
    if (target === 'start') {
      return buildStartCard(prefs, settings.autoDeleteSourceMedia, settings.customModels);
    }
    if (target === 'format') {
      return buildFormatCard(prefs);
    }
    if (target === 'model' || target === 'model:m' || target === 'model:l') {
      const tab: ModelTabId = target === 'model:l' ? 'languages' : 'models';
      return buildModelCard(prefs, settings.customModels, tab);
    }
    if (
      target === 'style' ||
      target === 'style:p' ||
      target === 'style:t' ||
      target === 'style:a' ||
      target === 'style:c'
    ) {
      const tabMap: Record<string, StyleTabId> = {
        style: 'presets',
        'style:p': 'presets',
        'style:t': 'type',
        'style:a': 'position',
        'style:c': 'colors',
      };
      return buildStyleCard(prefs, tabMap[target] ?? 'presets');
    }
    if (target === 'status') {
      return buildStatusCard(
        this.hooks.getJobsForChat(chatId),
        this.hooks.getQueueDepth(),
        settings.customModels,
      );
    }
    if (target === 'help') {
      return buildHelpCard(
        settings.autoDeleteSourceMedia,
        settings.maxDurationMinutes,
        this.getMaxFileMb(),
        settings.telegramDailyLimitPerChat,
      );
    }
    return null;
  }

  private async handleCallback(query: TelegramCallbackQuery): Promise<void> {
    const chatId = query.message ? String(query.message.chat.id) : null;
    const messageId = query.message?.message_id;
    const data = query.data ?? '';

    const answerCallback = async (toast?: string, showAlert = false) => {
      await this.apiCall('answerCallbackQuery', {
        callback_query_id: query.id,
        ...(toast ? { text: toast.slice(0, 190) } : {}),
        ...(showAlert ? { show_alert: true } : {}),
      }).catch(() => {});
    };

    if (!chatId || !messageId || !this.isChatAuthorized(chatId)) {
      await answerCallback();
      return;
    }

    const settings = this.hooks.getSettings();

    // 1. Receipt-preserving spawn (sends a NEW menu message instead of overwriting a job card)
    if (data.startsWith('open:')) {
      const target = data.slice(5);
      const prefs = this.hooks.getChatPreferences(chatId);
      const card = this.buildMenuCard(target, chatId, prefs, settings);
      await answerCallback();
      if (card) {
        await this.sendMessage(chatId, card.text, card.replyMarkup);
      }
      return;
    }

    // 2. In-place menu navigation (edits current menu card cleanly)
    if (data.startsWith('nav:')) {
      const target = data.slice(4);
      const prefs = this.hooks.getChatPreferences(chatId);
      const card = this.buildMenuCard(target, chatId, prefs, settings);
      await answerCallback(target === 'status' ? 'Queue refreshed' : undefined);
      if (card) {
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      }
      return;
    }

    // 3. Home 2x2 one-tap presets (including High-Scale Studio)
    if (data.startsWith('preset:')) {
      const presetId = data.slice(7) as TelegramPresetId;
      const preset = TELEGRAM_PRESETS[presetId];
      if (!preset) {
        await answerCallback();
        return;
      }

      const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
        ...prev,
        model: isRegisteredWhisperModel(preset.model) ? preset.model : prev.model,
        formats: [...preset.formats],
      }));

      await answerCallback(`Applied ${preset.shortLabel}`);
      const card = buildStartCard(updated, settings.autoDeleteSourceMedia, settings.customModels);
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    // 4. Format-only quick bundles (stays inside Format card without changing Whisper model!)
    if (data.startsWith('fbundle:')) {
      const bundleId = data.slice(8) as FormatBundleId;
      const bundle = FORMAT_BUNDLES[bundleId];
      if (!bundle) {
        await answerCallback();
        return;
      }

      const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
        ...prev,
        formats: [...bundle.formats],
      }));

      await answerCallback(`Formats set to ${bundle.label}`);
      const card = buildFormatCard(updated);
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    // 5. Individual format toggles
    if (data.startsWith('fmt:')) {
      const fmt = data.slice(4) as SubtitleFormat;
      const valid: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];
      if (!valid.includes(fmt)) {
        await answerCallback();
        return;
      }

      const currentPrefs = this.hooks.getChatPreferences(chatId);
      if (currentPrefs.formats.length === 1 && currentPrefs.formats[0] === fmt) {
        await answerCallback('At least one subtitle output format must stay enabled.', true);
        return;
      }

      const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
        const has = prev.formats.includes(fmt);
        const nextFormats = has
          ? prev.formats.filter((f) => f !== fmt)
          : [...prev.formats, fmt];
        return { ...prev, formats: nextFormats.length > 0 ? nextFormats : ['srt'] };
      });

      const isNowOn = updated.formats.includes(fmt);
      await answerCallback(`${FORMAT_META[fmt].shortLabel} ${isNowOn ? 'enabled' : 'disabled'}`);
      const card = buildFormatCard(updated);
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    // 6. Whisper model selection (compact index `m:<idx>` + legacy `model:<id>`)
    if (data.startsWith('m:') || data.startsWith('model:')) {
      const allModels = getAllModelDefinitions(settings.customModels);
      let targetModelId: string | null = null;

      if (data.startsWith('m:')) {
        const idx = Number(data.slice(2));
        if (Number.isInteger(idx) && idx >= 0 && idx < allModels.length) {
          targetModelId = allModels[idx].id;
        }
      } else {
        targetModelId = data.slice(6).trim();
      }

      if (!targetModelId || !isRegisteredWhisperModel(targetModelId)) {
        await answerCallback('Model is no longer registered', true);
        const prefs = this.hooks.getChatPreferences(chatId);
        const card = buildModelCard(prefs, settings.customModels, 'models');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
        ...prev,
        model: targetModelId!,
      }));
      await answerCallback(`Model: ${getModelLabel(updated.model, settings.customModels)}`);
      const card = buildModelCard(updated, settings.customModels, 'models');
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    // 7. Language selection (all 15 supported languages, stays on Languages tab)
    if (data.startsWith('lang:')) {
      const code = data.slice(5);
      const match = SUPPORTED_LANGUAGES.find((l) => l.code === code);
      if (!match) {
        await answerCallback();
        return;
      }
      const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
        ...prev,
        language: code,
      }));
      await answerCallback(`Language: ${match.label}`);
      const card = buildModelCard(updated, settings.customModels, 'languages');
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    // 7b. Toggle Whisper task (Transcribe <-> Translate to English)
    if (data === 'task:toggle') {
      const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
        ...prev,
        task: prev.task === 'translate' ? 'transcribe' : 'translate',
      }));
      await answerCallback(
        updated.task === 'translate' ? 'Task: Translate to English' : 'Task: Transcribe original language',
      );
      const card = buildModelCard(updated, settings.customModels, 'models');
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    // 8. Full 4-tab Subtitle Style controls (`st:*` + legacy `style:*`)
    if (data.startsWith('st:') || data.startsWith('style:')) {
      const rest = data.startsWith('st:') ? data.slice(3) : data.slice(6);
      const sizeSteps = [18, 22, 26, 30, 36];
      const charSteps = [28, 36, 42, 48];
      const lineSteps: Array<1 | 2 | 3> = [1, 2, 3];
      const marginSteps = [24, 48, 72, 96];
      const opacitySteps = [45, 70, 85];
      const outlineSteps = [0, 2, 3, 4];

      if (rest.startsWith('preset:')) {
        const presetId = rest.slice(7) as Exclude<SubtitleStylePresetId, 'custom'>;
        if (['classic', 'cinema', 'creator_box', 'minimal'].includes(presetId)) {
          const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
            ...prev,
            subtitleStyle: getPresetStyle(presetId),
          }));
          await answerCallback(`Applied ${presetId.replace('_', ' ')} style`);
          const card = buildStyleCard(updated, 'presets');
          await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
          return;
        }
      }

      if (rest === 'reset') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
          ...prev,
          subtitleStyle: { ...settings.defaultSubtitleStyle },
        }));
        await answerCallback('Reset to default subtitle style');
        const card = buildStyleCard(updated, 'presets');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest === 'font') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          const idx = SUBTITLE_FONTS.findIndex((f) => f.id === cur.fontFamily);
          const nextFont = SUBTITLE_FONTS[(idx + 1) % SUBTITLE_FONTS.length].id;
          return {
            ...prev,
            subtitleStyle: { ...cur, presetId: 'custom', fontFamily: nextFont },
          };
        });
        await answerCallback(`Font: ${updated.subtitleStyle?.fontFamily}`);
        const card = buildStyleCard(updated, 'type');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest === 'size') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          const nextSize = sizeSteps.find((n) => n > cur.fontSize) ?? sizeSteps[0];
          return {
            ...prev,
            subtitleStyle: { ...cur, presetId: 'custom', fontSize: nextSize },
          };
        });
        await answerCallback(`Size: ${updated.subtitleStyle?.fontSize}px`);
        const card = buildStyleCard(updated, 'type');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest === 'bold' || rest === 'italic' || rest === 'caps') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          return {
            ...prev,
            subtitleStyle: {
              ...cur,
              presetId: 'custom',
              ...(rest === 'bold' ? { bold: !cur.bold } : {}),
              ...(rest === 'italic' ? { italic: !cur.italic } : {}),
              ...(rest === 'caps' ? { uppercase: !cur.uppercase } : {}),
            },
          };
        });
        const s = updated.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
        const label =
          rest === 'bold'
            ? `Bold ${s.bold ? 'ON' : 'OFF'}`
            : rest === 'italic'
              ? `Italic ${s.italic ? 'ON' : 'OFF'}`
              : `ALL CAPS ${s.uppercase ? 'ON' : 'OFF'}`;
        await answerCallback(label);
        const card = buildStyleCard(updated, 'type');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest === 'chars') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          const nextChars = charSteps.find((n) => n > cur.maxCharsPerLine) ?? charSteps[0];
          return {
            ...prev,
            subtitleStyle: { ...cur, presetId: 'custom', maxCharsPerLine: nextChars },
          };
        });
        await answerCallback(`Max chars/line: ${updated.subtitleStyle?.maxCharsPerLine}`);
        const card = buildStyleCard(updated, 'type');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest === 'lines') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          const nextLines = lineSteps.find((n) => n > cur.maxLines) ?? lineSteps[0];
          return {
            ...prev,
            subtitleStyle: { ...cur, presetId: 'custom', maxLines: nextLines },
          };
        });
        await answerCallback(`Max lines/cue: ${updated.subtitleStyle?.maxLines}`);
        const card = buildStyleCard(updated, 'type');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest.startsWith('align:')) {
        const alignNum = Number(rest.slice(6)) as SubtitleAlignment;
        if (alignNum >= 1 && alignNum <= 9 && Number.isInteger(alignNum)) {
          const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
            const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
            return {
              ...prev,
              subtitleStyle: { ...cur, presetId: 'custom', alignment: alignNum },
            };
          });
          await answerCallback(`Position: ${getAlignmentLabel(alignNum)}`);
          const card = buildStyleCard(updated, 'position');
          await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
          return;
        }
      }

      if (rest === 'margin') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          const nextMargin = marginSteps.find((n) => n > cur.marginV) ?? marginSteps[0];
          return {
            ...prev,
            subtitleStyle: { ...cur, presetId: 'custom', marginV: nextMargin },
          };
        });
        await answerCallback(`Vertical margin: ${updated.subtitleStyle?.marginV}px`);
        const card = buildStyleCard(updated, 'position');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest.startsWith('color:')) {
        const hex = `#${rest.slice(6).toUpperCase()}`;
        if (/^#[0-9A-F]{6}$/.test(hex)) {
          const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
            const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
            return {
              ...prev,
              subtitleStyle: { ...cur, presetId: 'custom', textColor: hex },
            };
          });
          await answerCallback(`Text color: ${hex}`);
          const card = buildStyleCard(updated, 'colors');
          await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
          return;
        }
      }

      if (rest === 'box') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          const enableBox = cur.backgroundMode !== 'box';
          return {
            ...prev,
            subtitleStyle: {
              ...cur,
              presetId: 'custom',
              backgroundMode: enableBox ? 'box' : 'outline',
              backgroundOpacity: enableBox ? Math.max(60, cur.backgroundOpacity || 70) : 0,
            },
          };
        });
        await answerCallback(
          updated.subtitleStyle?.backgroundMode === 'box'
            ? 'Backdrop: Semi-transparent Box'
            : 'Backdrop: Crisp Outline',
        );
        const card = buildStyleCard(updated, 'colors');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest === 'opacity') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          const nextOpacity = opacitySteps.find((n) => n > cur.backgroundOpacity) ?? opacitySteps[0];
          return {
            ...prev,
            subtitleStyle: {
              ...cur,
              presetId: 'custom',
              backgroundMode: 'box',
              backgroundOpacity: nextOpacity,
            },
          };
        });
        await answerCallback(`Box opacity: ${updated.subtitleStyle?.backgroundOpacity}%`);
        const card = buildStyleCard(updated, 'colors');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest === 'outline') {
        const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
          const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
          const nextOutline = outlineSteps.find((n) => n > cur.outlineWidth) ?? outlineSteps[0];
          return {
            ...prev,
            subtitleStyle: {
              ...cur,
              presetId: 'custom',
              backgroundMode: 'outline',
              outlineWidth: nextOutline,
            },
          };
        });
        await answerCallback(`Outline width: ${updated.subtitleStyle?.outlineWidth}px`);
        const card = buildStyleCard(updated, 'colors');
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      await answerCallback();
      return;
    }

    // 9. Cancel active or queued job (`jc:<jobId>` + legacy `job:cancel:<jobId>`)
    if (data.startsWith('jc:') || data.startsWith('job:cancel:')) {
      const jobId = data.startsWith('jc:') ? data.slice(3).trim() : data.slice(11).trim();
      const canceled = this.hooks.cancelChatJobById(chatId, jobId);
      if (canceled) {
        await answerCallback(`Canceled ${canceled.fileName}`);
        const card = buildJobCanceledCard(canceled.fileName);
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      } else {
        await answerCallback('Job is already finished or unavailable');
      }
      return;
    }

    // 10. One-tap Retry on failed job (`jr:<jobId>`) — spawns fresh tracking card!
    if (data.startsWith('jr:')) {
      const jobId = data.slice(3).trim();
      const trackingMsgId = await this.sendMessage(
        chatId,
        '<b>Retrying Job...</b>\n<i>Re-queuing media into local Whisper worker pool...</i>',
      );
      const res = this.hooks.retryChatJobById(chatId, jobId, trackingMsgId);
      if (!res.job) {
        await answerCallback(res.error || 'Unable to retry this job', true);
        if (trackingMsgId) {
          await this.editMessage(
            chatId,
            trackingMsgId,
            `<b>Retry Unavailable</b>\n${escapeHtml(res.error || 'Source media is no longer available locally.')}`,
            { inline_keyboard: [[{ text: '← Home', callback_data: 'nav:start' }]] },
          );
        }
        return;
      }

      await answerCallback(`Re-queued ${res.job.fileName}`);
      if (trackingMsgId && res.job.status === 'queued') {
        const queuedCard = buildJobQueuedCard(
          res.job,
          this.hooks.getQueueDepth(),
          settings.customModels,
        );
        await this.editMessage(chatId, trackingMsgId, queuedCard.text, queuedCard.replyMarkup);
      }
      return;
    }

    // 11. Open Quick Restyle picker for a completed job (`jrs:<jobId>`) in a NEW message
    if (data.startsWith('jrs:')) {
      const jobId = data.slice(4).trim();
      const job = this.hooks.getChatJobById(chatId, jobId);
      if (!job || job.status !== 'completed') {
        await answerCallback('Completed job record is no longer available.', true);
        return;
      }
      await answerCallback();
      const canReburn = this.hooks.canReburnChatJob(chatId, jobId);
      const pickerCard = buildJobRestylePickerCard(job, canReburn);
      await this.sendMessage(chatId, pickerCard.text, pickerCard.replyMarkup);
      return;
    }

    // 12. Apply Quick Restyle preset or latest chat style (`jra:<jobId>:<presetCode>:<0|1>`)
    if (data.startsWith('jra:')) {
      const parts = data.slice(4).split(':');
      const jobId = parts[0]?.trim() ?? '';
      const presetCode = parts[1] ?? 'cur';
      const reburn = parts[2] === '1';

      const prefs = this.hooks.getChatPreferences(chatId);
      const presetMap: Record<string, Partial<SubtitleStyle>> = {
        cur: prefs.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE,
        cla: getPresetStyle('classic'),
        cin: getPresetStyle('cinema'),
        box: getPresetStyle('creator_box'),
        min: getPresetStyle('minimal'),
      };
      const styleOverride = presetMap[presetCode];
      if (!jobId || !styleOverride) {
        await answerCallback('Invalid restyle action');
        return;
      }

      await answerCallback(reburn ? 'Restyling & re-burning MP4...' : 'Restyling subtitles...');
      await this.editMessage(
        chatId,
        messageId,
        `<b>Restyling Subtitles...</b>\n<i>${reburn ? 'Updating ASS/VTT/SRT & re-burning MP4 locally with FFmpeg...' : 'Refreshing styled SRT, WebVTT & ASS without re-running Whisper...'}</i>`,
      );

      const res = await this.hooks.restyleChatJobById(chatId, jobId, styleOverride, reburn);
      if (!res.job) {
        await this.editMessage(
          chatId,
          messageId,
          `<b>Restyle Failed</b>\n${escapeHtml(res.error || 'Could not restyle this job.')}`,
          { inline_keyboard: [[{ text: '← Home', callback_data: 'nav:start' }]] },
        );
        return;
      }

      const appliedStyle = res.job.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
      await this.editMessage(
        chatId,
        messageId,
        [
          '<b>Restyled Files Sent</b>',
          `<code>${escapeHtml(res.job.fileName)}</code>`,
          '',
          `<b>Applied:</b> <code>${escapeHtml(appliedStyle.fontFamily)} · ${appliedStyle.fontSize}px · ${escapeHtml(getAlignmentLabel(appliedStyle.alignment))}</code>`,
          reburn
            ? '<i>Delivered updated SRT, VTT, ASS &amp; re-burned MP4 video.</i>'
            : '<i>Delivered updated styled SRT, VTT &amp; ASS files.</i>',
        ].join('\n'),
        {
          inline_keyboard: [
            [
              { text: 'Restyle Again', callback_data: `jrs:${res.job.id}` },
              { text: '← Home', callback_data: 'nav:start' },
            ],
          ],
        },
      );
      return;
    }

    await answerCallback();
  }

  private async handleMessage(msg: TelegramMessage): Promise<void> {
    const chatId = String(msg.chat.id);
    this.seenChats.add(chatId);

    if (!this.isChatAuthorized(chatId)) {
      this.hooks.onLog('warn', `Ignored unauthorized Telegram chat ${chatId}.`);
      await this.sendMessage(
        chatId,
        `<b>Access Restricted</b>\nAsk the administrator to add your Chat ID (<code>${escapeHtml(chatId)}</code>) to the allowlist.`,
      );
      return;
    }

    const text = (msg.text ?? '').trim();
    const command = parseBotCommand(text);
    const prefs = this.hooks.getChatPreferences(chatId);
    const settings = this.hooks.getSettings();

    if (command === 'start') {
      const card = buildStartCard(prefs, settings.autoDeleteSourceMedia, settings.customModels);
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (command === 'help') {
      const card = buildHelpCard(
        settings.autoDeleteSourceMedia,
        settings.maxDurationMinutes,
        this.getMaxFileMb(),
        settings.telegramDailyLimitPerChat,
      );
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (command === 'format') {
      const card = buildFormatCard(prefs);
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (command === 'style') {
      const card = buildStyleCard(prefs, 'presets');
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (command === 'model' || command === 'settings') {
      const card = buildModelCard(prefs, settings.customModels, 'models');
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (command === 'status') {
      const card = buildStatusCard(
        this.hooks.getJobsForChat(chatId),
        this.hooks.getQueueDepth(),
        settings.customModels,
      );
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (command === 'cancel') {
      const canceled = this.hooks.cancelLatestChatJob(chatId);
      if (canceled) {
        const card = buildJobCanceledCard(canceled.fileName);
        await this.sendMessage(chatId, card.text, card.replyMarkup);
      } else {
        await this.sendMessage(chatId, 'No active or queued job found to cancel.', {
          inline_keyboard: [[{ text: '← Home', callback_data: 'nav:start' }]],
        });
      }
      return;
    }

    // Check incoming media payloads
    const media = this.extractMediaAttachment(msg);
    if (!media) {
      if (text) {
        await this.sendMessage(
          chatId,
          command
            ? `Unknown command <code>/${escapeHtml(command)}</code>. Tap below to open the home menu or send any audio/video file.`
            : 'Send a video, audio file, or voice note to generate subtitles locally. Use <code>/format</code>, <code>/style</code>, or <code>/model</code> to configure options.',
          {
            inline_keyboard: [
              [
                { text: 'Open Home Menu', callback_data: 'nav:start' },
                { text: 'Help & Limits', callback_data: 'nav:help' },
              ],
            ],
          },
        );
      }
      return;
    }

    const maxBytes = this.getMaxFileBytes();
    const maxMb = this.getMaxFileMb();
    const isLocal = this.isLocalBotApi();

    if (media.fileSizeBytes > maxBytes) {
      await this.sendMessage(
        chatId,
        isLocal
          ? `<b>File Too Large</b>\nThis file exceeds the Local Bot API <code>${maxMb} MB</code> limit. Please compress the video or upload via the SubNest web console.`
          : '<b>File Too Large</b>\nThis file exceeds Telegram Bot API\'s <code>20 MB</code> download limit. Configure a self-hosted <b>Local Bot API URL</b> in Bot Setup for up to <code>2 GB</code> files, send just the audio track, or upload via the SubNest web console.',
        { inline_keyboard: [[{ text: 'Help & Limits', callback_data: 'open:help' }]] },
      );
      return;
    }

    const senderName =
      msg.from?.username
        ? `@${msg.from.username}`
        : [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || `Chat ${chatId}`;

    const statusMsgId = await this.sendMessage(
      chatId,
      `<b>Downloading Media</b>\n<code>${escapeHtml(media.fileName)}</code>\n<i>Fetching file from ${isLocal ? 'Local Bot API' : 'Telegram'} for local Whisper processing...</i>`,
    );

    let savedLocalPath: string | null = null;
    try {
      const fileInfo = await this.apiCall<{ file_path?: string }>('getFile', {
        file_id: media.fileId,
      });
      const rawFilePath = fileInfo.file_path?.replace(/^\/+/, '') ?? '';
      if (!rawFilePath || rawFilePath.includes('..') || !/^[a-zA-Z0-9._/-]+$/.test(rawFilePath)) {
        throw new Error('Telegram returned an invalid downloadable file path');
      }

      const token = this.getToken();
      const baseUrl = this.getApiBaseUrl();
      const dlRes = await fetch(`${baseUrl}/file/bot${token}/${rawFilePath}`, {
        signal: AbortSignal.timeout(isLocal ? 300_000 : 120_000),
        redirect: 'error',
      });
      if (!dlRes.ok) {
        throw new Error(`Failed to download media from Telegram (${dlRes.status})`);
      }

      const contentLength = Number(dlRes.headers.get('content-length') ?? '0');
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        throw new Error(`Media file exceeds Telegram Bot API ${maxMb} MB limit`);
      }

      if (!dlRes.body) {
        throw new Error('Telegram download response returned an empty body');
      }

      const safeName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${sanitizeFileName(media.fileName)}`;
      const localPath = assertPathInside(UPLOADS_DIR, path.join(UPLOADS_DIR, safeName));
      savedLocalPath = localPath;

      // Stream response directly to disk to keep RAM flat even on 2 GB Local Bot API videos
      let receivedBytes = 0;
      const limitGuard = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          receivedBytes += chunk.byteLength;
          if (receivedBytes > maxBytes) {
            cb(new Error(`Media file exceeds Telegram Bot API ${maxMb} MB limit`));
            return;
          }
          cb(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(dlRes.body as unknown as NodeWebReadableStream<Uint8Array>),
        limitGuard,
        createWriteStream(localPath),
      );

      const job = this.hooks.enqueueTelegramJob({
        chatId,
        senderName,
        fileName: media.fileName,
        mediaType: media.mediaType,
        fileSizeBytes: receivedBytes,
        durationSec: media.durationSec,
        localFilePath: localPath,
        model: prefs.model,
        language: prefs.language,
        task: prefs.task ?? settings.defaultTask,
        requestedFormats: prefs.formats,
        subtitleStyle: prefs.subtitleStyle,
        statusMessageId: statusMsgId,
      });

      if (statusMsgId && job.status === 'queued') {
        const queuedCard = buildJobQueuedCard(
          job,
          this.hooks.getQueueDepth(),
          settings.customModels,
        );
        await this.editMessage(chatId, statusMsgId, queuedCard.text, queuedCard.replyMarkup);
      }
    } catch (err) {
      if (savedLocalPath) {
        await fs.unlink(savedLocalPath).catch(() => {});
      }
      const errorMsg = this.redactToken(err instanceof Error ? err.message : 'Download failed');
      this.hooks.onLog('error', `Failed to ingest Telegram media from ${senderName}: ${errorMsg}`);
      const failureText = `<b>Could Not Enqueue Media</b>\n${escapeHtml(errorMsg)}`;
      const failureMarkup = {
        inline_keyboard: [[{ text: 'Open Home Menu', callback_data: 'open:start' }]],
      };
      if (statusMsgId) {
        await this.editMessage(chatId, statusMsgId, failureText, failureMarkup);
      } else {
        await this.sendMessage(chatId, failureText, failureMarkup);
      }
    }
  }

  private extractMediaAttachment(msg: TelegramMessage): {
    fileId: string;
    fileName: string;
    mediaType: MediaType;
    fileSizeBytes: number;
    durationSec: number | null;
  } | null {
    if (msg.video) {
      return {
        fileId: msg.video.file_id,
        fileName: msg.video.file_name || `video_${msg.message_id}.mp4`,
        mediaType: 'video',
        fileSizeBytes: msg.video.file_size ?? 0,
        durationSec: msg.video.duration ?? null,
      };
    }
    if (msg.video_note) {
      return {
        fileId: msg.video_note.file_id,
        fileName: `video_note_${msg.message_id}.mp4`,
        mediaType: 'video',
        fileSizeBytes: msg.video_note.file_size ?? 0,
        durationSec: msg.video_note.duration ?? null,
      };
    }
    if (msg.audio) {
      return {
        fileId: msg.audio.file_id,
        fileName: msg.audio.file_name || `audio_${msg.message_id}.mp3`,
        mediaType: 'audio',
        fileSizeBytes: msg.audio.file_size ?? 0,
        durationSec: msg.audio.duration ?? null,
      };
    }
    if (msg.voice) {
      return {
        fileId: msg.voice.file_id,
        fileName: `voice_${msg.message_id}.ogg`,
        mediaType: 'voice',
        fileSizeBytes: msg.voice.file_size ?? 0,
        durationSec: msg.voice.duration ?? null,
      };
    }
    if (msg.document) {
      const mime = (msg.document.mime_type ?? '').toLowerCase();
      const name = msg.document.file_name ?? `file_${msg.message_id}`;
      const isVideo =
        mime.startsWith('video/') ||
        /\.(mp4|mov|mkv|webm|avi|m4v|ts|mts|m2ts|flv|wmv|3gp)$/i.test(name);
      const isAudio =
        mime.startsWith('audio/') ||
        /\.(mp3|wav|m4a|ogg|oga|flac|aac|opus|wma)$/i.test(name);
      if (isVideo || isAudio) {
        return {
          fileId: msg.document.file_id,
          fileName: name,
          mediaType: isVideo ? 'video' : 'audio',
          fileSizeBytes: msg.document.file_size ?? 0,
          durationSec: null,
        };
      }
    }
    return null;
  }
}
