import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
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
  getPresetStyle,
  SUBTITLE_FONTS,
  type SubtitleStylePresetId,
} from '../src/shared/subtitleStyles.ts';
import { getModelLabel } from '../src/shared/whisperModels.ts';
import { assertPathInside, sanitizeFileName, UPLOADS_DIR } from './storage.ts';
import { isRegisteredWhisperModel } from './whisperEngine.ts';
import {
  buildFormatCard,
  buildHelpCard,
  buildJobCanceledCard,
  buildJobQueuedCard,
  buildModelCard,
  buildStartCard,
  buildStatusCard,
  buildStyleCard,
  escapeHtml,
  TELEGRAM_PRESETS,
  type TelegramPresetId,
} from './telegramUi.ts';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const MAX_BOT_API_BYTES = 20 * 1024 * 1024; // Standard Telegram Bot API 20 MB download limit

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
  getQueueDepth: () => number;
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
    requestedFormats: SubtitleFormat[];
    subtitleStyle?: SubtitleStyle;
    statusMessageId?: number;
  }) => JobRecord;
  cancelLatestChatJob: (chatId: string) => JobRecord | null;
  cancelChatJobById: (chatId: string, jobId: string) => JobRecord | null;
  onStatusChanged: (status: BotStatus) => void;
  onLog: (level: 'info' | 'warn' | 'error', message: string, jobId?: string) => void;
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

  public getStatus(): BotStatus {
    return {
      ...this.status,
      tokenConfigured: Boolean(this.getToken()),
      activeChatsCount: this.seenChats.size,
    };
  }

  private emitStatus(): void {
    this.hooks.onStatusChanged(this.getStatus());
  }

  private async apiCall<T>(method: string, body?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    const token = this.getToken();
    if (!token) {
      throw new Error('TELEGRAM_BOT_TOKEN is not configured');
    }

    const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal,
    });

    const data = (await res.json()) as { ok: boolean; result?: T; description?: string };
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

    const buffer = await fs.readFile(filePath);
    const method = kind === 'video' ? 'sendVideo' : 'sendDocument';

    let lastErr: Error | null = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const form = new FormData();
        form.append('chat_id', String(chatId));
        if (caption) {
          form.append('caption', caption);
        }

        const blob = new Blob([buffer]);
        form.append(kind === 'video' ? 'video' : 'document', blob, fileName);

        const res = await fetch(`${TELEGRAM_API_BASE}/bot${token}/${method}`, {
          method: 'POST',
          body: form,
        });
        const data = (await res.json()) as { ok: boolean; description?: string };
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
          { command: 'start', description: 'Welcome & current local Whisper settings' },
          { command: 'format', description: 'Choose subtitle formats (SRT, VTT, ASS, TXT, JSON, MP4)' },
          { command: 'style', description: 'Customize subtitle font, color, box & placement' },
          { command: 'model', description: 'Select Whisper model (Tiny to Large v3 Turbo) & language' },
          { command: 'status', description: 'Check your active transcription jobs & queue' },
          { command: 'cancel', description: 'Cancel your latest queued or active job' },
          { command: 'help', description: 'Supported media types & privacy details' },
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
        );

        if (!this.running || generation !== this.pollGeneration) break;

        this.status.lastPollAt = new Date().toISOString();
        this.status.lastError = null;

        for (const update of updates) {
          if (!this.running || generation !== this.pollGeneration) break;
          this.offset = Math.max(this.offset, update.update_id + 1);
          if (update.message) {
            await this.handleMessage(update.message);
          } else if (update.callback_query) {
            await this.handleCallback(update.callback_query);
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

  private async handleCallback(query: TelegramCallbackQuery): Promise<void> {
    const chatId = query.message ? String(query.message.chat.id) : null;
    const messageId = query.message?.message_id;
    const data = query.data ?? '';

    const answerCallback = async (toast?: string) => {
      await this.apiCall('answerCallbackQuery', {
        callback_query_id: query.id,
        ...(toast ? { text: toast } : {}),
      }).catch(() => {});
    };

    if (!chatId || !messageId || !this.isChatAuthorized(chatId)) {
      await answerCallback();
      return;
    }

    const settings = this.hooks.getSettings();

    if (data.startsWith('preset:')) {
      const presetId = data.slice(7) as TelegramPresetId;
      const preset = TELEGRAM_PRESETS[presetId];
      if (!preset) {
        await answerCallback();
        return;
      }

      const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
        ...prev,
        model: preset.model,
        formats: [...preset.formats],
      }));

      await answerCallback(`Applied ${preset.shortLabel}`);
      const card = buildStartCard(updated, settings.autoDeleteSourceMedia);
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    if (data.startsWith('nav:')) {
      const target = data.slice(4);
      const prefs = this.hooks.getChatPreferences(chatId);
      await answerCallback();

      if (target === 'start') {
        const card = buildStartCard(prefs, settings.autoDeleteSourceMedia);
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }
      if (target === 'format') {
        const card = buildFormatCard(prefs);
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }
      if (target === 'model') {
        const card = buildModelCard(prefs, settings.customModels);
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }
      if (target === 'style') {
        const card = buildStyleCard(prefs);
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }
      if (target === 'status') {
        const card = buildStatusCard(
          this.hooks.getJobsForChat(chatId),
          this.hooks.getQueueDepth(),
        );
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }
      if (target === 'help') {
        const card = buildHelpCard(settings.autoDeleteSourceMedia);
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }
      return;
    }

    if (data.startsWith('style:')) {
      const rest = data.slice(6);
      const sizeSteps = [18, 22, 26, 30, 36];

      if (rest.startsWith('preset:')) {
        const presetId = rest.slice(7) as Exclude<SubtitleStylePresetId, 'custom'>;
        if (['classic', 'cinema', 'creator_box', 'minimal'].includes(presetId)) {
          const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
            ...prev,
            subtitleStyle: getPresetStyle(presetId),
          }));
          await answerCallback(`Applied ${presetId.replace('_', ' ')} style`);
          const card = buildStyleCard(updated);
          await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
          return;
        }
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
        const card = buildStyleCard(updated);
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
        const card = buildStyleCard(updated);
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      if (rest.startsWith('align:')) {
        const alignNum = Number(rest.slice(6)) as SubtitleAlignment;
        if ([2, 5, 8].includes(alignNum)) {
          const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
            const cur = prev.subtitleStyle ?? DEFAULT_SUBTITLE_STYLE;
            return {
              ...prev,
              subtitleStyle: { ...cur, presetId: 'custom', alignment: alignNum },
            };
          });
          await answerCallback(`Placement updated`);
          const card = buildStyleCard(updated);
          await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
          return;
        }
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
          await answerCallback(`Color set to ${hex}`);
          const card = buildStyleCard(updated);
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
              backgroundOpacity: enableBox ? Math.max(60, cur.backgroundOpacity || 75) : 0,
            },
          };
        });
        await answerCallback(
          updated.subtitleStyle?.backgroundMode === 'box'
            ? 'Background box enabled'
            : 'Outline mode enabled',
        );
        const card = buildStyleCard(updated);
        await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
        return;
      }

      await answerCallback();
      return;
    }

    if (data.startsWith('job:cancel:')) {
      const jobId = data.slice(11).trim();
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

    if (data.startsWith('fmt:')) {
      const fmt = data.slice(4) as SubtitleFormat;
      const valid: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];
      if (!valid.includes(fmt)) {
        await answerCallback();
        return;
      }

      const updated = this.hooks.updateChatPreferences(chatId, (prev) => {
        const has = prev.formats.includes(fmt);
        let nextFormats = has
          ? prev.formats.filter((f) => f !== fmt)
          : [...prev.formats, fmt];
        if (nextFormats.length === 0) {
          nextFormats = ['srt'];
        }
        return { ...prev, formats: nextFormats };
      });

      await answerCallback(`Updated ${FORMAT_META[fmt].shortLabel}`);
      const card = buildFormatCard(updated);
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    if (data.startsWith('model:')) {
      const model = data.slice(6).trim();
      if (!isRegisteredWhisperModel(model)) {
        await answerCallback('Model is no longer available');
        return;
      }
      const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
        ...prev,
        model,
      }));
      await answerCallback(`Model set to ${getModelLabel(updated.model, settings.customModels)}`);
      const card = buildModelCard(updated, settings.customModels);
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
      return;
    }

    if (data.startsWith('lang:')) {
      const code = data.slice(5);
      if (!SUPPORTED_LANGUAGES.some((l) => l.code === code)) {
        await answerCallback();
        return;
      }
      const updated = this.hooks.updateChatPreferences(chatId, (prev) => ({
        ...prev,
        language: code,
      }));
      await answerCallback(`Language set to ${code === 'auto' ? 'Auto' : code.toUpperCase()}`);
      const card = buildModelCard(updated, settings.customModels);
      await this.editMessage(chatId, messageId, card.text, card.replyMarkup);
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
    const prefs = this.hooks.getChatPreferences(chatId);
    const settings = this.hooks.getSettings();

    if (text.startsWith('/start')) {
      const card = buildStartCard(prefs, settings.autoDeleteSourceMedia);
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (text.startsWith('/help')) {
      const card = buildHelpCard(settings.autoDeleteSourceMedia);
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (text.startsWith('/format')) {
      const card = buildFormatCard(prefs);
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (text.startsWith('/style')) {
      const card = buildStyleCard(prefs);
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (text.startsWith('/model') || text.startsWith('/settings')) {
      const card = buildModelCard(prefs, settings.customModels);
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (text.startsWith('/status')) {
      const card = buildStatusCard(
        this.hooks.getJobsForChat(chatId),
        this.hooks.getQueueDepth(),
      );
      await this.sendMessage(chatId, card.text, card.replyMarkup);
      return;
    }

    if (text.startsWith('/cancel')) {
      const canceled = this.hooks.cancelLatestChatJob(chatId);
      if (canceled) {
        const card = buildJobCanceledCard(canceled.fileName);
        await this.sendMessage(chatId, card.text, card.replyMarkup);
      } else {
        await this.sendMessage(chatId, 'No active or queued job found to cancel.');
      }
      return;
    }

    // Check incoming media payloads
    const media = this.extractMediaAttachment(msg);
    if (!media) {
      if (text && !text.startsWith('/')) {
        await this.sendMessage(
          chatId,
          'Send a video, audio file, or voice note to generate subtitles locally. Use <code>/format</code> or <code>/model</code> to configure options.',
        );
      }
      return;
    }

    if (media.fileSizeBytes > MAX_BOT_API_BYTES) {
      await this.sendMessage(
        chatId,
        '<b>File Too Large</b>\nThis file exceeds Telegram Bot API\'s <code>20 MB</code> download limit. Please compress the video or send the audio track.',
      );
      return;
    }

    const senderName =
      msg.from?.username
        ? `@${msg.from.username}`
        : [msg.from?.first_name, msg.from?.last_name].filter(Boolean).join(' ') || `Chat ${chatId}`;

    const statusMsgId = await this.sendMessage(
      chatId,
      `<b>Downloading Media</b>\n<code>${escapeHtml(media.fileName)}</code>\n<i>Fetching file from Telegram for local Whisper processing...</i>`,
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
      const dlRes = await fetch(`${TELEGRAM_API_BASE}/file/bot${token}/${rawFilePath}`);
      if (!dlRes.ok) {
        throw new Error(`Failed to download media from Telegram (${dlRes.status})`);
      }

      const contentLength = Number(dlRes.headers.get('content-length') ?? '0');
      if (Number.isFinite(contentLength) && contentLength > MAX_BOT_API_BYTES) {
        throw new Error('Media file exceeds Telegram Bot API 20 MB limit');
      }

      const buf = Buffer.from(await dlRes.arrayBuffer());
      if (buf.byteLength > MAX_BOT_API_BYTES) {
        throw new Error('Media file exceeds Telegram Bot API 20 MB limit');
      }
      const safeName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${sanitizeFileName(media.fileName)}`;
      const localPath = assertPathInside(UPLOADS_DIR, path.join(UPLOADS_DIR, safeName));
      await fs.writeFile(localPath, buf);
      savedLocalPath = localPath;

      const job = this.hooks.enqueueTelegramJob({
        chatId,
        senderName,
        fileName: media.fileName,
        mediaType: media.mediaType,
        fileSizeBytes: buf.byteLength,
        durationSec: media.durationSec,
        localFilePath: localPath,
        model: prefs.model,
        language: prefs.language,
        requestedFormats: prefs.formats,
        subtitleStyle: prefs.subtitleStyle,
        statusMessageId: statusMsgId,
      });

      if (statusMsgId) {
        const queuedCard = buildJobQueuedCard(job, this.hooks.getQueueDepth());
        await this.editMessage(chatId, statusMsgId, queuedCard.text, queuedCard.replyMarkup);
      }
    } catch (err) {
      if (savedLocalPath) {
        await fs.unlink(savedLocalPath).catch(() => {});
      }
      const errorMsg = this.redactToken(err instanceof Error ? err.message : 'Download failed');
      this.hooks.onLog('error', `Failed to ingest Telegram media from ${senderName}: ${errorMsg}`);
      const failureText = `<b>Could Not Enqueue Media</b>\n${escapeHtml(errorMsg)}`;
      if (statusMsgId) {
        await this.editMessage(chatId, statusMsgId, failureText);
      } else {
        await this.sendMessage(chatId, failureText);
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
        mime.startsWith('video/') || /\.(mp4|mov|mkv|webm|avi|m4v)$/i.test(name);
      const isAudio =
        mime.startsWith('audio/') || /\.(mp3|wav|m4a|ogg|oga|flac|aac|opus)$/i.test(name);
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
