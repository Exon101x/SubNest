import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  FORMAT_META,
  sanitizeVideoExportQuality,
  type ActivityLogEntry,
  type BotSettings,
  type BotStatus,
  type ChatPreferences,
  type JobOutputFile,
  type JobRecord,
  type LogLevel,
  type MediaType,
  type QueueSnapshot,
  type SubtitleFormat,
  type SubtitleSegment,
  type SubtitleStyle,
  type SystemDiagnostics,
  type VideoExportAspect,
  type VideoExportQuality,
  type WhisperModelId,
  type WhisperTask,
  type WorkerSlotSnapshot,
  type WsServerEvent,
} from '../src/shared/types.ts';
import {
  sanitizeCustomStylePresets,
  sanitizeSubtitleStyle,
} from '../src/shared/subtitleStyles.ts';
import {
  validateCustomModelInput,
  type CustomWhisperModelConfig,
} from '../src/shared/whisperModels.ts';
import {
  AsyncSemaphore,
  computeFfmpegThreadBudget,
  computeRetryBackoffMs,
  isTransientError,
  QueueCapacityError,
  ResourceMonitor,
  type HostResourceSample,
} from './enginePrimitives.ts';
import {
  burnSubtitlesIntoVideo,
  checkMediaTools,
  extractAudioToPcmFile,
  probeMedia,
  resolveExportDimensions,
  type MediaProbeResult,
} from './mediaProcessor.ts';
import {
  assertPathInside,
  assertWebhookTargetIsPublic,
  cleanupJobTempFiles,
  cleanupStaleTempFiles,
  flushPersistedStateSync,
  getJobOutputDir,
  getJobTempPath,
  hashPasscode,
  loadJobSegmentsSync,
  loadPersistedState,
  normalizeTelegramApiBaseUrl,
  normalizeWebhookUrl,
  OUTPUTS_DIR,
  safeRemoveFile,
  safeRemoveJobOutputs,
  sanitizeFileName,
  sanitizeInitialPrompt,
  saveJobSegments,
  savePersistedState,
  TMP_DIR,
  UPLOADS_DIR,
  WATCH_DIR,
  verifyPasscodeHash,
  verifyPlainPasscodeTimingSafe,
  type PersistedState,
} from './storage.ts';
import { formatAss, formatJson, formatSrt, formatTxt, formatVtt } from './subtitleFormatters.ts';
import { parseSrtOrVtt } from './subtitleParsers.ts';
import { TelegramBotService } from './telegramBot.ts';
import {
  buildJobCanceledCard,
  buildJobCompletedCard,
  buildJobFailedCard,
  buildJobProgressCard,
  buildJobRetryCard,
} from './telegramUi.ts';
import {
  ensureWhisperModel,
  evictIdleWhisperModels,
  getModelStatuses,
  getWhisperModelDefinition,
  isRegisteredWhisperModel,
  setModelStatusListener,
  syncCustomWhisperModels,
  transcribePcmFile,
} from './whisperEngine.ts';

const VALID_FORMATS: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];

interface ActiveSlotRuntime {
  slotIndex: number;
  jobId: string;
  abort: AbortController;
}

export class JobManager {
  private state: PersistedState;
  private recoveredOnBoot = 0;
  private activeSlots = new Map<number, ActiveSlotRuntime>();
  private senderLastServed = new Map<string, number>();
  private retryWakeTimer: ReturnType<typeof setTimeout> | null = null;
  private telemetryTimer: ReturnType<typeof setInterval> | null = null;
  private retentionTimer: ReturnType<typeof setInterval> | null = null;
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private modelBroadcastTimer: ReturnType<typeof setTimeout> | null = null;
  private lastModelBroadcastAt = 0;
  private mutatingJobIds = new Set<string>();
  private watchScanning = false;
  private shuttingDown = false;

  // Decoupled stage semaphores allow FFmpeg I/O, Whisper ONNX, and Telegram delivery to pipeline
  private readonly ffmpegGate: AsyncSemaphore;
  private readonly whisperGate: AsyncSemaphore;
  private readonly deliveryGate: AsyncSemaphore;

  private readonly resourceMonitor = new ResourceMonitor();
  private lastSample: HostResourceSample;
  private memoryGuardActive = false;

  private listeners = new Set<(event: WsServerEvent) => void>();
  private mediaTools = {
    ffmpegAvailable: false,
    ffmpegVersion: null as string | null,
    ffprobeAvailable: false,
  };
  public readonly telegramBot: TelegramBotService;

  constructor() {
    const loaded = loadPersistedState();
    this.state = loaded.state;
    syncCustomWhisperModels(this.state.settings.customModels ?? []);
    if (!isRegisteredWhisperModel(this.state.settings.defaultModel)) {
      this.state.settings.defaultModel = 'whisper-tiny';
    }
    setModelStatusListener(() => {
      this.scheduleModelDiagnosticsBroadcast();
    });
    this.recoveredOnBoot = loaded.recoveredCount;
    this.lastSample = this.resourceMonitor.sample();

    const cpuCount = Math.max(1, os.cpus().length);
    this.ffmpegGate = new AsyncSemaphore(Math.min(2, cpuCount));
    this.whisperGate = new AsyncSemaphore(1);
    this.deliveryGate = new AsyncSemaphore(3);

    this.telegramBot = new TelegramBotService({
      getSettings: () => this.state.settings,
      getChatPreferences: (chatId) => this.getChatPreferences(chatId),
      updateChatPreferences: (chatId, updater) => this.updateChatPreferences(chatId, updater),
      getJobsForChat: (chatId) => this.state.jobs.filter((j) => j.chatId === chatId),
      getChatJobById: (chatId, jobId) =>
        this.state.jobs.find((j) => j.id === jobId && j.chatId === chatId) ?? null,
      getQueueDepth: () => this.state.jobs.filter((j) => j.status === 'queued').length,
      canRetryChatJob: (chatId, jobId) => {
        const target = this.state.jobs.find((j) => j.id === jobId && j.chatId === chatId);
        if (!target || this.isPendingOrActive(target.status)) return false;
        const src = this.state.sourcePaths[jobId];
        return Boolean(src && fs.existsSync(src));
      },
      canReburnChatJob: (chatId, jobId) => {
        const target = this.state.jobs.find((j) => j.id === jobId && j.chatId === chatId);
        if (!target || target.status !== 'completed' || target.mediaType !== 'video') return false;
        if (!this.mediaTools.ffmpegAvailable) return false;
        const src = this.state.sourcePaths[jobId];
        return Boolean(src && fs.existsSync(src));
      },
      enqueueTelegramJob: (params) =>
        this.enqueueJob({
          source: 'telegram',
          chatId: params.chatId,
          senderName: params.senderName,
          fileName: params.fileName,
          mediaType: params.mediaType,
          fileSizeBytes: params.fileSizeBytes,
          durationSec: params.durationSec,
          localFilePath: params.localFilePath,
          model: params.model,
          language: params.language,
          task: params.task,
          requestedFormats: params.requestedFormats,
          subtitleStyle: params.subtitleStyle,
          telegramMessageId: params.statusMessageId,
        }),
      cancelLatestChatJob: (chatId) => {
        const target = this.state.jobs.find(
          (j) => j.chatId === chatId && this.isPendingOrActive(j.status),
        );
        if (!target) return null;
        return this.cancelJob(target.id);
      },
      cancelChatJobById: (chatId, jobId) => {
        const target = this.state.jobs.find(
          (j) => j.id === jobId && j.chatId === chatId && this.isPendingOrActive(j.status),
        );
        if (!target) return null;
        return this.cancelJob(target.id);
      },
      retryChatJobById: (chatId, jobId, statusMessageId) => {
        const target = this.state.jobs.find((j) => j.id === jobId && j.chatId === chatId);
        if (!target) return { job: null, error: 'Job record not found for this chat.' };
        const chatPrefs = this.getChatPreferences(chatId);
        return this.retryJob(jobId, {
          model: chatPrefs.model,
          language: chatPrefs.language,
          task: chatPrefs.task ?? this.state.settings.defaultTask,
          requestedFormats: chatPrefs.formats,
          telegramMessageId: statusMessageId,
        });
      },
      restyleChatJobById: async (chatId, jobId, styleOverride, reburnMp4) => {
        const target = this.state.jobs.find((j) => j.id === jobId && j.chatId === chatId);
        if (!target) return { job: null, error: 'Job record not found for this chat.' };
        const res = await this.restyleJob(jobId, styleOverride, reburnMp4);
        if (!res.job) return res;

        const outDir = getJobOutputDir(jobId);
        const formatsToDeliver: SubtitleFormat[] = reburnMp4
          ? ['srt', 'vtt', 'ass', 'burned_mp4']
          : ['srt', 'vtt', 'ass'];

        await this.deliveryGate.run(async () => {
          for (const fmt of formatsToDeliver) {
            const out = res.job!.outputs.find((o) => o.format === fmt);
            if (!out) continue;
            const fullPath = assertPathInside(OUTPUTS_DIR, path.join(outDir, out.fileName));
            await this.telegramBot.sendLocalFile(
              chatId,
              fullPath,
              out.fileName,
              fmt === 'burned_mp4' ? 'video' : 'document',
              `Restyled ${FORMAT_META[fmt].label} · ${res.job!.segmentCount} cues`,
            );
          }
        });

        return res;
      },
      onStatusChanged: (status) => {
        this.broadcast({ type: 'bot:status', payload: status });
      },
      onLog: (level, message, jobId) => {
        this.addLog(level, 'bot', message, jobId);
      },
    });
  }

  public async init(): Promise<void> {
    this.mediaTools = await checkMediaTools();
    const pendingIds = new Set(
      this.state.jobs.filter((j) => this.isPendingOrActive(j.status)).map((j) => j.id),
    );
    const prunedTmp = await cleanupStaleTempFiles(pendingIds);

    this.addLog(
      'info',
      'system',
      this.mediaTools.ffmpegAvailable
        ? `Multi-task engine ready (${this.state.settings.maxConcurrentJobs} worker slots · FFmpeg ${this.mediaTools.ffmpegVersion ?? 'detected'}${prunedTmp > 0 ? ` · cleaned ${prunedTmp} stale temp files` : ''}).`
        : 'FFmpeg binary not detected on host. Audio extraction requires FFmpeg.',
    );

    if (this.recoveredOnBoot > 0) {
      this.addLog(
        'warn',
        'worker',
        `Recovered ${this.recoveredOnBoot} interrupted job${this.recoveredOnBoot === 1 ? '' : 's'} into queue after server restart.`,
      );
      savePersistedState(this.state);
    }

    if (this.state.settings.botEnabled && this.telegramBot.getStatus().tokenConfigured) {
      await this.telegramBot.start();
    } else if (!this.telegramBot.getStatus().tokenConfigured) {
      this.addLog(
        'info',
        'bot',
        'TELEGRAM_BOT_TOKEN not set in server environment. Local media upload mode is ready.',
      );
    }

    // 2-second real host CPU/RAM telemetry loop & memory-guard monitor
    this.telemetryTimer = setInterval(() => {
      this.sampleResourcesAndEvaluateGuard();
      if (this.listeners.size > 0) {
        this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
      }
    }, 2000);
    this.telemetryTimer.unref();

    // Hourly retention cleanup sweep for expired completed/failed/canceled jobs
    if (this.state.settings.retentionDays > 0) {
      void this.cleanupExpiredJobs();
    }
    this.retentionTimer = setInterval(() => {
      if (this.state.settings.retentionDays > 0) {
        void this.cleanupExpiredJobs();
      }
    }, 60 * 60 * 1000);
    this.retentionTimer.unref();

    // Periodic 15s watch-folder scanner (only active when enabled; confined strictly to DATA_ROOT/watch)
    this.watchTimer = setInterval(() => {
      if (this.state.settings.watchFolderEnabled) {
        void this.scanWatchFolder();
      }
    }, 15_000);
    this.watchTimer.unref();

    this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
    this.dispatchAvailableSlots();
  }

  public shutdown(): void {
    if (this.shuttingDown) return;
    this.shuttingDown = true;

    if (this.telemetryTimer) {
      clearInterval(this.telemetryTimer);
      this.telemetryTimer = null;
    }
    if (this.retentionTimer) {
      clearInterval(this.retentionTimer);
      this.retentionTimer = null;
    }
    if (this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
    if (this.retryWakeTimer) {
      clearTimeout(this.retryWakeTimer);
      this.retryWakeTimer = null;
    }
    if (this.modelBroadcastTimer) {
      clearTimeout(this.modelBroadcastTimer);
      this.modelBroadcastTimer = null;
    }
    setModelStatusListener(null);

    this.telegramBot.stop();

    // Abort active child processes while preserving source files and re-queuing for restart recovery
    for (const slot of this.activeSlots.values()) {
      const job = this.state.jobs.find((j) => j.id === slot.jobId);
      if (job) {
        job.status = 'queued';
        job.progress = 0;
        job.workerSlot = null;
        job.nextRetryAt = null;
        job.stageDetail = 'Interrupted by graceful shutdown — queued for restart recovery';
      }
      slot.abort.abort();
    }
    this.activeSlots.clear();
    flushPersistedStateSync(this.state);
  }

  private sampleResourcesAndEvaluateGuard(): void {
    this.lastSample = this.resourceMonitor.sample();
    const threshold = this.state.settings.memoryGuardThresholdPct;
    const wasGuarded = this.memoryGuardActive;

    // 3% hysteresis prevents flapping around threshold
    if (!wasGuarded && this.lastSample.hostMemoryUsedPct >= threshold) {
      this.memoryGuardActive = true;
      this.addLog(
        'warn',
        'system',
        `Memory Guard engaged (${this.lastSample.hostMemoryUsedPct}% host RAM >= ${threshold}%). Evicting idle models & throttling parallel dispatch.`,
      );
      void evictIdleWhisperModels().then((evicted) => {
        if (evicted.length > 0) {
          this.addLog(
            'info',
            'whisper',
            `Memory Guard evicted ${evicted.length} idle Whisper model${evicted.length > 1 ? 's' : ''} (${evicted.join(', ')}) to reclaim RAM.`,
          );
          this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
        }
      });
    } else if (wasGuarded && this.lastSample.hostMemoryUsedPct <= Math.max(50, threshold - 3)) {
      this.memoryGuardActive = false;
      this.addLog(
        'info',
        'system',
        `Memory Guard cleared (${this.lastSample.hostMemoryUsedPct}% host RAM). Resuming full worker pool.`,
      );
      this.dispatchAvailableSlots();
    }
  }

  public subscribe(listener: (event: WsServerEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private broadcast(event: WsServerEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // Ignore individual listener errors
      }
    }
  }

  private scheduleModelDiagnosticsBroadcast(): void {
    if (this.shuttingDown || this.listeners.size === 0) return;
    const now = Date.now();
    const minIntervalMs = 200;
    const elapsed = now - this.lastModelBroadcastAt;
    if (elapsed >= minIntervalMs && !this.modelBroadcastTimer) {
      this.lastModelBroadcastAt = now;
      this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
      return;
    }
    if (!this.modelBroadcastTimer) {
      this.modelBroadcastTimer = setTimeout(() => {
        this.modelBroadcastTimer = null;
        if (this.shuttingDown || this.listeners.size === 0) return;
        this.lastModelBroadcastAt = Date.now();
        this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
      }, Math.max(40, minIntervalMs - elapsed));
      this.modelBroadcastTimer.unref();
    }
  }

  public addLog(
    level: LogLevel,
    category: ActivityLogEntry['category'],
    message: string,
    jobId?: string,
  ): void {
    const entry: ActivityLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      category,
      message,
      ...(jobId ? { jobId } : {}),
    };
    this.state.logs = [entry, ...this.state.logs].slice(0, 200);
    savePersistedState(this.state);
    this.broadcast({ type: 'log:entry', payload: entry });
  }

  public clearLogs(): void {
    this.state.logs = [];
    savePersistedState(this.state);
    this.broadcast({ type: 'logs:cleared' });
  }

  public isPasscodeRequired(): boolean {
    const envPass = (process.env.ADMIN_PASSCODE ?? '').trim();
    return envPass.length > 0 || Boolean(this.state.adminPasscodeHash);
  }

  public isPasscodeFromEnv(): boolean {
    return (process.env.ADMIN_PASSCODE ?? '').trim().length > 0;
  }

  public verifyAdminPasscode(input: string): boolean {
    const envPass = (process.env.ADMIN_PASSCODE ?? '').trim();
    if (envPass.length > 0) {
      return verifyPlainPasscodeTimingSafe(input, envPass);
    }
    if (this.state.adminPasscodeHash) {
      return verifyPasscodeHash(input, this.state.adminPasscodeHash);
    }
    return true;
  }

  public setLocalAdminPasscode(passcode: string | null): void {
    if (this.isPasscodeFromEnv()) {
      throw new Error('Passcode is managed by ADMIN_PASSCODE environment variable');
    }
    if (!passcode || passcode.trim().length === 0) {
      this.state.adminPasscodeHash = null;
      this.addLog('info', 'system', 'Local console passcode protection disabled.');
    } else {
      if (passcode.trim().length < 4) {
        throw new Error('Passcode must be at least 4 characters');
      }
      this.state.adminPasscodeHash = hashPasscode(passcode.trim());
      this.addLog('info', 'system', 'Local console passcode protection enabled.');
    }
    savePersistedState(this.state);
    this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
  }

  private buildWorkerSlotSnapshots(): WorkerSlotSnapshot[] {
    const configured = this.state.settings.maxConcurrentJobs;
    const maxSlotIndex = Math.max(
      configured - 1,
      ...Array.from(this.activeSlots.keys()),
    );
    const totalSlots = Math.max(configured, maxSlotIndex + 1);
    const snapshots: WorkerSlotSnapshot[] = [];

    for (let i = 0; i < totalSlots; i++) {
      const runtime = this.activeSlots.get(i);
      const job = runtime ? this.state.jobs.find((j) => j.id === runtime.jobId) : null;
      if (job) {
        snapshots.push({
          slotIndex: i,
          jobId: job.id,
          fileName: job.fileName,
          senderName: job.senderName,
          model: job.model,
          status: job.status,
          stageDetail: job.stageDetail,
          progress: job.progress,
          startedAt: job.startedAt,
          attemptCount: job.attemptCount,
          maxAttempts: job.maxAttempts,
        });
      } else if (i < configured) {
        snapshots.push({
          slotIndex: i,
          jobId: null,
          fileName: null,
          senderName: null,
          model: null,
          status: 'idle',
          stageDetail: this.state.settings.queuePaused
            ? 'Paused'
            : this.memoryGuardActive && i > 0
              ? 'Throttled by Memory Guard'
              : 'Idle — ready for next task',
          progress: 0,
          startedAt: null,
          attemptCount: 0,
          maxAttempts: 0,
        });
      }
    }

    return snapshots;
  }

  public getDiagnostics(): SystemDiagnostics {
    return {
      ffmpegAvailable: this.mediaTools.ffmpegAvailable,
      ffmpegVersion: this.mediaTools.ffmpegVersion,
      ffprobeAvailable: this.mediaTools.ffprobeAvailable,
      nodeVersion: process.version,
      platform: os.platform(),
      arch: os.arch(),
      cpuCount: os.cpus().length,
      cpuUsagePct: this.lastSample.cpuUsagePct,
      memoryUsageMb: this.lastSample.memoryUsageMb,
      hostMemoryUsedPct: this.lastSample.hostMemoryUsedPct,
      hostMemoryTotalMb: this.lastSample.hostMemoryTotalMb,
      hostMemoryFreeMb: this.lastSample.hostMemoryFreeMb,
      activeWorkers: this.activeSlots.size,
      maxWorkers: this.state.settings.maxConcurrentJobs,
      memoryGuardActive: this.memoryGuardActive,
      stageCounts: {
        ffmpegActive: this.ffmpegGate.activeCount,
        ffmpegLimit: this.ffmpegGate.limit,
        whisperActive: this.whisperGate.activeCount,
        whisperLimit: this.whisperGate.limit,
        deliveryActive: this.deliveryGate.activeCount,
        deliveryLimit: this.deliveryGate.limit,
      },
      workerSlots: this.buildWorkerSlotSnapshots(),
      models: getModelStatuses(),
      passcodeEnabled: this.isPasscodeRequired(),
      passcodeFromEnv: this.isPasscodeFromEnv(),
    };
  }

  private stripSegments(job: JobRecord): JobRecord {
    const { segments: _omitted, ...rest } = job;
    return rest;
  }

  public getSnapshot(): QueueSnapshot {
    return {
      jobs: this.state.jobs.map((j) => this.stripSegments(j)),
      settings: { ...this.state.settings },
      botStatus: this.telegramBot.getStatus(),
      diagnostics: this.getDiagnostics(),
      logs: this.state.logs.slice(0, 120),
    };
  }

  public getJobDetail(id: string): JobRecord | null {
    const job = this.state.jobs.find((j) => j.id === id);
    if (!job) return null;
    if (job.segments && job.segments.length > 0) {
      return job;
    }
    const diskSegments = loadJobSegmentsSync(id);
    return diskSegments ? { ...job, segments: diskSegments } : job;
  }

  public getJobOutputFilePath(
    jobId: string,
    format: SubtitleFormat,
  ): { filePath: string; fileName: string; mime: string } | null {
    const job = this.state.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    const output = job.outputs.find((o) => o.format === format);
    if (!output) return null;
    const dir = getJobOutputDir(jobId);
    const fullPath = assertPathInside(dir, path.join(dir, output.fileName));
    if (!fs.existsSync(fullPath)) return null;
    return {
      filePath: fullPath,
      fileName: output.fileName,
      mime: FORMAT_META[format].mime,
    };
  }

  public getJobSourceFilePath(
    jobId: string,
  ): { filePath: string; fileName: string; mime: string; mediaType: MediaType } | null {
    const job = this.state.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    const rawPath = this.state.sourcePaths[jobId];
    if (!rawPath) return null;
    let safePath: string;
    try {
      safePath = assertPathInside(UPLOADS_DIR, rawPath);
    } catch {
      return null;
    }
    if (!fs.existsSync(safePath)) return null;

    const ext = path.extname(safePath).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.mp4': 'video/mp4',
      '.m4v': 'video/mp4',
      '.mov': 'video/quicktime',
      '.webm': job.mediaType === 'video' ? 'video/webm' : 'audio/webm',
      '.mkv': 'video/x-matroska',
      '.avi': 'video/x-msvideo',
      '.mp3': 'audio/mpeg',
      '.wav': 'audio/wav',
      '.m4a': 'audio/mp4',
      '.aac': 'audio/aac',
      '.ogg': 'audio/ogg',
      '.oga': 'audio/ogg',
      '.opus': 'audio/opus',
      '.flac': 'audio/flac',
    };
    return {
      filePath: safePath,
      fileName: job.fileName,
      mime: mimeMap[ext] ?? (job.mediaType === 'video' ? 'video/mp4' : 'audio/mpeg'),
      mediaType: job.mediaType,
    };
  }

  public getChatPreferences(chatId: string): ChatPreferences {
    const existing = this.state.chatPreferences[chatId];
    if (existing) {
      const validFormats = Array.isArray(existing.formats)
        ? existing.formats.filter((f): f is SubtitleFormat => VALID_FORMATS.includes(f))
        : [];
      return {
        formats: validFormats.length > 0 ? validFormats : [...this.state.settings.defaultFormats],
        model: isRegisteredWhisperModel(existing.model)
          ? existing.model
          : this.state.settings.defaultModel,
        language: existing.language,
        task: existing.task === 'translate' ? 'translate' : 'transcribe',
        subtitleStyle: sanitizeSubtitleStyle(
          existing.subtitleStyle,
          this.state.settings.defaultSubtitleStyle,
        ),
      };
    }
    return {
      formats: [...this.state.settings.defaultFormats],
      model: this.state.settings.defaultModel,
      language: this.state.settings.defaultLanguage,
      task: this.state.settings.defaultTask ?? 'transcribe',
      subtitleStyle: sanitizeSubtitleStyle(this.state.settings.defaultSubtitleStyle),
    };
  }

  public updateChatPreferences(
    chatId: string,
    updater: (prev: ChatPreferences) => ChatPreferences,
  ): ChatPreferences {
    const next = updater(this.getChatPreferences(chatId));
    this.state.chatPreferences[chatId] = next;
    savePersistedState(this.state);
    return next;
  }

  public syncTelegramChatsToDefaultModel(): number {
    const targetModel = this.state.settings.defaultModel;
    if (!isRegisteredWhisperModel(targetModel)) return 0;

    let syncedCount = 0;
    for (const chatId of Object.keys(this.state.chatPreferences)) {
      const pref = this.state.chatPreferences[chatId];
      if (!pref) continue;
      if (pref.model !== targetModel) {
        pref.model = targetModel;
        syncedCount += 1;
      }
    }

    if (syncedCount > 0) {
      savePersistedState(this.state);
      const modelDef = getWhisperModelDefinition(targetModel);
      this.addLog(
        'info',
        'bot',
        `Synced ${syncedCount} Telegram chat${syncedCount === 1 ? '' : 's'} to default model ${modelDef?.shortLabel ?? targetModel}.`,
      );
    }

    return syncedCount;
  }

  public updateSettings(partial: Partial<BotSettings>): BotSettings {
    syncCustomWhisperModels(this.state.settings.customModels ?? []);
    const next: BotSettings = { ...this.state.settings };
    const prevDefaultModel = next.defaultModel;

    if (typeof partial.botEnabled === 'boolean') {
      next.botEnabled = partial.botEnabled;
    }
    if (partial.defaultModel !== undefined) {
      const requestedModel = typeof partial.defaultModel === 'string' ? partial.defaultModel.trim() : '';
      if (!requestedModel || !isRegisteredWhisperModel(requestedModel)) {
        throw new Error(
          `Whisper model "${String(partial.defaultModel)}" is not registered or unavailable.`,
        );
      }
      next.defaultModel = requestedModel;
    } else if (!isRegisteredWhisperModel(next.defaultModel)) {
      next.defaultModel = 'whisper-tiny';
    }
    if (typeof partial.defaultLanguage === 'string' && partial.defaultLanguage.trim()) {
      next.defaultLanguage = partial.defaultLanguage.trim().slice(0, 12);
    }
    if (Array.isArray(partial.defaultFormats)) {
      const filtered = partial.defaultFormats.filter((f): f is SubtitleFormat =>
        VALID_FORMATS.includes(f),
      );
      if (filtered.length > 0) {
        next.defaultFormats = Array.from(new Set(filtered));
      }
    }
    if (Array.isArray(partial.allowedChatIds)) {
      next.allowedChatIds = partial.allowedChatIds
        .map((id) => String(id).trim())
        .filter((id) => /^-?\d+$/.test(id));
    }
    if (typeof partial.autoDeleteSourceMedia === 'boolean') {
      next.autoDeleteSourceMedia = partial.autoDeleteSourceMedia;
    }
    if (
      typeof partial.maxDurationMinutes === 'number' &&
      Number.isFinite(partial.maxDurationMinutes)
    ) {
      next.maxDurationMinutes = Math.min(240, Math.max(1, Math.round(partial.maxDurationMinutes)));
    }
    if (typeof partial.queuePaused === 'boolean') {
      next.queuePaused = partial.queuePaused;
    }
    if (
      typeof partial.maxConcurrentJobs === 'number' &&
      Number.isFinite(partial.maxConcurrentJobs)
    ) {
      next.maxConcurrentJobs = Math.min(4, Math.max(1, Math.round(partial.maxConcurrentJobs)));
    }
    if (typeof partial.maxRetries === 'number' && Number.isFinite(partial.maxRetries)) {
      next.maxRetries = Math.min(5, Math.max(0, Math.round(partial.maxRetries)));
    }
    if (typeof partial.maxQueueDepth === 'number' && Number.isFinite(partial.maxQueueDepth)) {
      next.maxQueueDepth = Math.min(200, Math.max(5, Math.round(partial.maxQueueDepth)));
    }
    if (typeof partial.maxQueuedPerChat === 'number' && Number.isFinite(partial.maxQueuedPerChat)) {
      next.maxQueuedPerChat = Math.min(20, Math.max(1, Math.round(partial.maxQueuedPerChat)));
    }
    if (
      typeof partial.memoryGuardThresholdPct === 'number' &&
      Number.isFinite(partial.memoryGuardThresholdPct)
    ) {
      next.memoryGuardThresholdPct = Math.min(
        95,
        Math.max(60, Math.round(partial.memoryGuardThresholdPct)),
      );
    }
    if (partial.defaultSubtitleStyle && typeof partial.defaultSubtitleStyle === 'object') {
      next.defaultSubtitleStyle = sanitizeSubtitleStyle(
        partial.defaultSubtitleStyle,
        this.state.settings.defaultSubtitleStyle,
      );
    }
    if (partial.customStylePresets !== undefined) {
      next.customStylePresets = sanitizeCustomStylePresets(partial.customStylePresets);
    }
    if (typeof partial.defaultEnhanceSpeech === 'boolean') {
      next.defaultEnhanceSpeech = partial.defaultEnhanceSpeech;
    }
    if (partial.defaultTask === 'transcribe' || partial.defaultTask === 'translate') {
      next.defaultTask = partial.defaultTask;
    }
    if (partial.defaultVideoQuality !== undefined) {
      next.defaultVideoQuality = sanitizeVideoExportQuality(partial.defaultVideoQuality);
    }
    if (typeof partial.initialPrompt === 'string') {
      next.initialPrompt = sanitizeInitialPrompt(partial.initialPrompt);
    }
    if (typeof partial.retentionDays === 'number' && Number.isFinite(partial.retentionDays)) {
      next.retentionDays = Math.min(365, Math.max(0, Math.round(partial.retentionDays)));
    }
    if (
      typeof partial.telegramDailyLimitPerChat === 'number' &&
      Number.isFinite(partial.telegramDailyLimitPerChat)
    ) {
      next.telegramDailyLimitPerChat = Math.min(
        500,
        Math.max(0, Math.round(partial.telegramDailyLimitPerChat)),
      );
    }
    if (typeof partial.webhookUrl === 'string') {
      next.webhookUrl = normalizeWebhookUrl(partial.webhookUrl);
    }
    if (Array.isArray(partial.webhookEvents)) {
      next.webhookEvents = Array.from(
        new Set(
          partial.webhookEvents.filter(
            (e): e is 'completed' | 'failed' => e === 'completed' || e === 'failed',
          ),
        ),
      );
    }
    const prevWatchEnabled = this.state.settings.watchFolderEnabled;
    if (typeof partial.watchFolderEnabled === 'boolean') {
      next.watchFolderEnabled = partial.watchFolderEnabled;
    }
    const prevBotApiBase = this.state.settings.telegramApiBaseUrl;
    if (typeof partial.telegramApiBaseUrl === 'string') {
      next.telegramApiBaseUrl = normalizeTelegramApiBaseUrl(partial.telegramApiBaseUrl);
    }

    const botApiChanged = next.telegramApiBaseUrl !== prevBotApiBase;
    const modelChanged = next.defaultModel !== prevDefaultModel;
    this.state.settings = next;
    if (!prevWatchEnabled && next.watchFolderEnabled) {
      void this.scanWatchFolder();
    }
    this.ffmpegGate.setLimit(Math.min(next.maxConcurrentJobs, Math.max(1, os.cpus().length)));
    savePersistedState(this.state);
    this.sampleResourcesAndEvaluateGuard();
    this.broadcast({ type: 'settings:updated', payload: next });
    this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
    this.broadcast({ type: 'bot:status', payload: this.telegramBot.getStatus() });
    const nextModelDef = getWhisperModelDefinition(next.defaultModel);
    const modelChangeNote = modelChanged
      ? ` · default model: ${nextModelDef?.shortLabel ?? next.defaultModel}`
      : '';
    this.addLog(
      'info',
      'system',
      `Updated engine settings (${next.maxConcurrentJobs} slots · ${next.maxRetries} retries · queue cap ${next.maxQueueDepth}${modelChangeNote}${botApiChanged ? ` · Bot API: ${next.telegramApiBaseUrl ? 'Local (2 GB)' : 'Official (20 MB)'}` : ''}).`,
    );

    if (botApiChanged && this.telegramBot.getStatus().running) {
      this.telegramBot.stop();
      void this.telegramBot.start().catch((err) => {
        this.addLog(
          'error',
          'bot',
          `Failed to restart Telegram bot after API URL change: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    }

    if (!next.queuePaused) {
      this.dispatchAvailableSlots();
    }
    return next;
  }

  public async toggleBot(enable: boolean): Promise<BotStatus> {
    this.state.settings.botEnabled = enable;
    savePersistedState(this.state);
    this.broadcast({ type: 'settings:updated', payload: this.state.settings });
    if (enable) {
      return this.telegramBot.start();
    }
    return this.telegramBot.stop();
  }

  public isValidModelId(modelId: string): boolean {
    return isRegisteredWhisperModel(modelId);
  }

  public addCustomModel(input: Partial<CustomWhisperModelConfig>): {
    model?: CustomWhisperModelConfig;
    settings?: BotSettings;
    diagnostics?: SystemDiagnostics;
    error?: string;
  } {
    const existing = this.state.settings.customModels ?? [];
    if (existing.length >= 12) {
      return { error: 'Maximum of 12 custom Whisper models reached. Remove one before adding another.' };
    }

    const validated = validateCustomModelInput(input);
    if (!validated.model) {
      return { error: validated.error || 'Invalid custom model configuration' };
    }
    const model = validated.model;

    if (existing.some((m) => m.id === model.id)) {
      return { error: `A custom model with ID "${model.id}" already exists.` };
    }
    if (existing.some((m) => m.repoId.toLowerCase() === model.repoId.toLowerCase())) {
      return { error: `Repository "${model.repoId}" is already registered.` };
    }

    this.state.settings = {
      ...this.state.settings,
      customModels: [...existing, model],
    };
    syncCustomWhisperModels(this.state.settings.customModels);
    savePersistedState(this.state);

    const diagnostics = this.getDiagnostics();
    this.broadcast({ type: 'settings:updated', payload: this.state.settings });
    this.broadcast({ type: 'diagnostics:updated', payload: diagnostics });
    this.addLog(
      'info',
      'whisper',
      `Registered custom Whisper ONNX model "${model.label}" (${model.repoId}, ${model.dtype}).`,
    );

    return { model, settings: this.state.settings, diagnostics };
  }

  public removeCustomModel(id: string): {
    ok: boolean;
    settings?: BotSettings;
    diagnostics?: SystemDiagnostics;
    reassignedJobs?: number;
    error?: string;
  } {
    const existing = this.state.settings.customModels ?? [];
    const target = existing.find((m) => m.id === id);
    if (!target) {
      return { ok: false, error: 'Custom model not found' };
    }

    const nextCustom = existing.filter((m) => m.id !== id);
    const nextDefault =
      this.state.settings.defaultModel === id ? 'whisper-tiny' : this.state.settings.defaultModel;

    this.state.settings = {
      ...this.state.settings,
      customModels: nextCustom,
      defaultModel: nextDefault,
    };

    for (const chatId of Object.keys(this.state.chatPreferences)) {
      if (this.state.chatPreferences[chatId].model === id) {
        this.state.chatPreferences[chatId] = {
          ...this.state.chatPreferences[chatId],
          model: nextDefault,
        };
      }
    }

    syncCustomWhisperModels(nextCustom);

    let reassignedJobs = 0;
    const fallbackDef = getWhisperModelDefinition(nextDefault);
    for (const job of this.state.jobs) {
      if (job.status === 'queued' && job.model === id) {
        job.model = nextDefault;
        job.stageDetail = `Model removed — reassigned to ${fallbackDef?.shortLabel ?? nextDefault}`;
        reassignedJobs += 1;
        this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
      }
    }

    savePersistedState(this.state);

    const diagnostics = this.getDiagnostics();
    this.broadcast({ type: 'settings:updated', payload: this.state.settings });
    this.broadcast({ type: 'diagnostics:updated', payload: diagnostics });
    this.addLog(
      'info',
      'whisper',
      `Removed custom Whisper model "${target.label}" (${target.repoId})${reassignedJobs > 0 ? ` · reassigned ${reassignedJobs} queued job${reassignedJobs === 1 ? '' : 's'} to ${fallbackDef?.shortLabel ?? nextDefault}` : ''}.`,
    );

    return { ok: true, settings: this.state.settings, diagnostics, reassignedJobs };
  }

  public async preloadModel(modelId: WhisperModelId): Promise<SystemDiagnostics> {
    syncCustomWhisperModels(this.state.settings.customModels ?? []);
    if (!isRegisteredWhisperModel(modelId)) {
      throw new Error(`Whisper model "${modelId}" is not registered.`);
    }
    const def = getWhisperModelDefinition(modelId);
    const label = def?.shortLabel ?? modelId;
    this.addLog('info', 'whisper', `Preloading local model ${label} (${modelId})...`);
    try {
      await ensureWhisperModel(modelId, (pct, detail) => {
        if (pct === 100) {
          this.addLog('info', 'whisper', detail);
        }
      });
      const diag = this.getDiagnostics();
      this.broadcast({ type: 'diagnostics:updated', payload: diag });
      return diag;
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to preload ${label}`;
      this.addLog('error', 'whisper', `Preload failed for ${label}: ${msg}`);
      throw err;
    } finally {
      this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
    }
  }

  private getSenderKey(job: Pick<JobRecord, 'source' | 'chatId' | 'senderName'>): string {
    return job.chatId ? `tg:${job.chatId}` : `local:${job.senderName}`;
  }

  private isPendingOrActive(status: JobRecord['status']): boolean {
    return (
      status === 'queued' ||
      status === 'downloading' ||
      status === 'extracting' ||
      status === 'loading_model' ||
      status === 'transcribing' ||
      status === 'rendering' ||
      status === 'sending'
    );
  }

  public enqueueJob(params: {
    source: 'telegram' | 'local_upload';
    senderName: string;
    chatId?: string;
    telegramMessageId?: number;
    fileName: string;
    mediaType: MediaType;
    fileSizeBytes: number;
    durationSec?: number | null;
    localFilePath: string;
    model?: WhisperModelId;
    language?: string;
    task?: WhisperTask;
    requestedFormats?: SubtitleFormat[];
    subtitleStyle?: Partial<SubtitleStyle>;
    enhanceSpeech?: boolean;
    initialPrompt?: string;
  }): JobRecord {
    const safeLocalPath = assertPathInside(UPLOADS_DIR, params.localFilePath);

    // Admission backpressure: enforce global queue depth, per-chat pending, & daily Telegram quota
    const activeAndQueued = this.state.jobs.filter((j) => this.isPendingOrActive(j.status));
    if (activeAndQueued.length >= this.state.settings.maxQueueDepth) {
      throw new QueueCapacityError(
        `Queue is at capacity (${this.state.settings.maxQueueDepth} active/pending jobs). Try again shortly.`,
      );
    }

    const senderKey = this.getSenderKey({
      source: params.source,
      chatId: params.chatId,
      senderName: params.senderName,
    });
    const senderPending = activeAndQueued.filter((j) => this.getSenderKey(j) === senderKey).length;
    if (senderPending >= this.state.settings.maxQueuedPerChat) {
      throw new QueueCapacityError(
        `Per-chat queue limit reached (${this.state.settings.maxQueuedPerChat} concurrent/pending jobs). Wait for a job to finish.`,
      );
    }

    if (
      params.source === 'telegram' &&
      params.chatId &&
      this.state.settings.telegramDailyLimitPerChat > 0
    ) {
      const todayPrefix = new Date().toISOString().slice(0, 10);
      const usedToday = this.state.jobs.filter(
        (j) =>
          j.source === 'telegram' &&
          j.chatId === params.chatId &&
          j.status !== 'canceled' &&
          j.createdAt.startsWith(todayPrefix),
      ).length;
      if (usedToday >= this.state.settings.telegramDailyLimitPerChat) {
        throw new QueueCapacityError(
          `Daily Telegram quota reached (${this.state.settings.telegramDailyLimitPerChat} jobs/day). Quota resets at 00:00 UTC.`,
        );
      }
    }

    const id = `job_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;

    const filteredFormats =
      params.requestedFormats && params.requestedFormats.length > 0
        ? Array.from(new Set(params.requestedFormats.filter((f) => VALID_FORMATS.includes(f))))
        : [];
    const requestedFormats: SubtitleFormat[] =
      filteredFormats.length > 0
        ? filteredFormats
        : [...this.state.settings.defaultFormats];

    if (requestedFormats.includes('burned_mp4') && !requestedFormats.includes('srt')) {
      requestedFormats.unshift('srt');
    }

    const resolvedStyle = sanitizeSubtitleStyle(
      params.subtitleStyle,
      this.state.settings.defaultSubtitleStyle,
    );

    syncCustomWhisperModels(this.state.settings.customModels ?? []);
    if (params.model !== undefined && params.model !== '') {
      if (typeof params.model !== 'string' || !isRegisteredWhisperModel(params.model)) {
        throw new Error(`Whisper model "${String(params.model)}" is not registered.`);
      }
    }
    const resolvedModel =
      params.model && isRegisteredWhisperModel(params.model)
        ? params.model
        : this.state.settings.defaultModel;

    const job: JobRecord = {
      id,
      source: params.source,
      senderName: params.senderName,
      chatId: params.chatId,
      telegramMessageId: params.telegramMessageId,
      fileName: sanitizeFileName(params.fileName),
      mediaType: params.mediaType,
      fileSizeBytes: params.fileSizeBytes,
      durationSec: params.durationSec ?? null,
      videoWidth: null,
      videoHeight: null,
      model: resolvedModel,
      language: params.language ?? this.state.settings.defaultLanguage,
      requestedFormats,
      subtitleStyle: resolvedStyle,
      enhanceSpeech:
        typeof params.enhanceSpeech === 'boolean'
          ? params.enhanceSpeech
          : this.state.settings.defaultEnhanceSpeech,
      task:
        params.task === 'translate' || params.task === 'transcribe'
          ? params.task
          : this.state.settings.defaultTask ?? 'transcribe',
      initialPrompt:
        typeof params.initialPrompt === 'string'
          ? sanitizeInitialPrompt(params.initialPrompt)
          : sanitizeInitialPrompt(this.state.settings.initialPrompt),
      status: 'queued',
      progress: 0,
      stageDetail: this.state.settings.queuePaused
        ? 'Queue paused by administrator'
        : 'Waiting in fair queue',
      priority: 0,
      workerSlot: null,
      attemptCount: 0,
      maxAttempts: this.state.settings.maxRetries + 1,
      nextRetryAt: null,
      lastRetryReason: null,
      createdAt: new Date().toISOString(),
      startedAt: null,
      completedAt: null,
      processingMs: null,
      errorMessage: null,
      segmentCount: 0,
      outputs: [],
      sourceDeleted: false,
    };

    this.state.sourcePaths[id] = safeLocalPath;
    this.state.jobs.unshift(job);
    savePersistedState(this.state);
    this.broadcast({ type: 'job:created', payload: this.stripSegments(job) });
    this.addLog(
      'info',
      'worker',
      `Enqueued ${job.fileName} (${job.model}, ${job.source === 'telegram' ? `Telegram ${job.senderName}` : 'Local Upload'}).`,
      job.id,
    );

    this.dispatchAvailableSlots();
    return job;
  }

  public pauseQueue(): BotSettings {
    return this.updateSettings({ queuePaused: true });
  }

  public resumeQueue(): BotSettings {
    const updated = this.updateSettings({ queuePaused: false });
    this.dispatchAvailableSlots();
    return updated;
  }

  public prioritizeJob(id: string): JobRecord | null {
    const job = this.state.jobs.find((j) => j.id === id);
    if (!job || job.status !== 'queued') return null;

    const maxPriority = this.state.jobs.reduce((max, j) => Math.max(max, j.priority), 0);
    job.priority = maxPriority + 1;
    job.nextRetryAt = null;
    job.stageDetail = 'Prioritized next in queue';
    savePersistedState(this.state);
    this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
    this.addLog('info', 'worker', `Prioritized ${job.fileName} to top of queue.`, job.id);
    this.dispatchAvailableSlots();
    return this.stripSegments(job);
  }

  public reorderQueuedJob(
    id: string,
    action: 'up' | 'down' | 'top' | 'bottom' | 'toggle_priority',
  ): JobRecord | null {
    const queued = this.state.jobs
      .filter((j) => j.status === 'queued')
      .sort((a, b) => {
        if (b.priority !== a.priority) return b.priority - a.priority;
        return a.createdAt.localeCompare(b.createdAt);
      });
    const idx = queued.findIndex((j) => j.id === id);
    if (idx === -1) return null;
    const target = queued[idx];

    if (action === 'top') {
      return this.prioritizeJob(id);
    }

    if (action === 'toggle_priority') {
      if (target.priority > 0) {
        target.priority = 0;
        target.stageDetail = 'Waiting in fair queue';
        this.addLog('info', 'worker', `Reset ${target.fileName} to normal priority.`, target.id);
      } else {
        const maxPriority = queued.reduce((max, j) => Math.max(max, j.priority), 0);
        target.priority = maxPriority + 1;
        target.nextRetryAt = null;
        target.stageDetail = 'High priority in queue';
        this.addLog('info', 'worker', `Marked ${target.fileName} as high priority.`, target.id);
      }
      savePersistedState(this.state);
      this.broadcast({ type: 'job:updated', payload: this.stripSegments(target) });
      this.dispatchAvailableSlots();
      return this.stripSegments(target);
    }

    const reordered = [...queued];
    if (action === 'up' && idx > 0) {
      [reordered[idx - 1], reordered[idx]] = [reordered[idx], reordered[idx - 1]];
    } else if (action === 'down' && idx < reordered.length - 1) {
      [reordered[idx], reordered[idx + 1]] = [reordered[idx + 1], reordered[idx]];
    } else if (action === 'bottom' && idx < reordered.length - 1) {
      reordered.splice(idx, 1);
      reordered.push(target);
    } else {
      return this.stripSegments(target);
    }

    // Assign descending integer priorities matching the exact new visual order
    const topPriority = reordered.length;
    reordered.forEach((job, i) => {
      const nextPrio = topPriority - i;
      if (job.priority !== nextPrio) {
        job.priority = nextPrio;
        this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
      }
    });
    if (action === 'up') {
      target.stageDetail = 'Moved earlier in queue';
    } else if (action === 'down' || action === 'bottom') {
      target.stageDetail = 'Moved later in queue';
    }

    savePersistedState(this.state);
    this.broadcast({ type: 'job:updated', payload: this.stripSegments(target) });
    this.addLog('info', 'worker', `Reordered ${target.fileName} (${action}).`, target.id);
    this.dispatchAvailableSlots();
    return this.stripSegments(target);
  }

  private findActiveSlotByJobId(jobId: string): ActiveSlotRuntime | null {
    for (const slot of this.activeSlots.values()) {
      if (slot.jobId === jobId) return slot;
    }
    return null;
  }

  public cancelJob(id: string): JobRecord | null {
    const job = this.state.jobs.find((j) => j.id === id);
    if (!job) return null;

    if (job.status === 'completed' || job.status === 'failed' || job.status === 'canceled') {
      return this.stripSegments(job);
    }

    const activeSlot = this.findActiveSlotByJobId(id);
    if (activeSlot) {
      activeSlot.abort.abort();
    }

    job.status = 'canceled';
    job.workerSlot = null;
    job.nextRetryAt = null;
    job.stageDetail = 'Canceled by administrator';
    job.completedAt = new Date().toISOString();
    job.errorMessage = null;

    void cleanupJobTempFiles(id, false);
    const src = this.state.sourcePaths[id];
    if (src && this.state.settings.autoDeleteSourceMedia) {
      void safeRemoveFile(src, UPLOADS_DIR).then((removed) => {
        if (removed) {
          delete this.state.sourcePaths[id];
          job.sourceDeleted = true;
          savePersistedState(this.state);
          this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
        }
      });
    }

    savePersistedState(this.state);
    this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
    this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
    this.addLog('warn', 'worker', `Canceled job ${job.fileName}.`, job.id);

    if (job.source === 'telegram' && job.chatId && job.telegramMessageId) {
      const card = buildJobCanceledCard(job.fileName);
      void this.telegramBot.editMessage(
        job.chatId,
        job.telegramMessageId,
        card.text,
        card.replyMarkup,
      );
    }

    return this.stripSegments(job);
  }

  public retryJob(
    id: string,
    overrides?: {
      model?: WhisperModelId;
      language?: string;
      task?: WhisperTask;
      enhanceSpeech?: boolean;
      requestedFormats?: SubtitleFormat[];
      telegramMessageId?: number;
    },
  ): { job: JobRecord | null; error?: string } {
    const job = this.state.jobs.find((j) => j.id === id);
    if (!job) return { job: null, error: 'Job not found' };
    if (this.isPendingOrActive(job.status)) {
      return { job: null, error: 'Job is already queued or currently running' };
    }

    const sourcePath = this.state.sourcePaths[id];
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      return {
        job: null,
        error:
          'Source media was automatically purged after processing for privacy. Upload or resend the file to run again.',
      };
    }

    syncCustomWhisperModels(this.state.settings.customModels ?? []);
    if (overrides?.model !== undefined) {
      const requestedModel = typeof overrides.model === 'string' ? overrides.model.trim() : '';
      if (!requestedModel || !isRegisteredWhisperModel(requestedModel)) {
        return {
          job: null,
          error: `Invalid or unregistered Whisper model "${String(overrides.model)}".`,
        };
      }
      job.model = requestedModel;
    } else if (!isRegisteredWhisperModel(job.model)) {
      job.model = this.state.settings.defaultModel;
    }
    if (overrides?.language) {
      job.language = overrides.language;
    }
    if (overrides?.task === 'transcribe' || overrides?.task === 'translate') {
      job.task = overrides.task;
    }
    if (typeof overrides?.enhanceSpeech === 'boolean') {
      job.enhanceSpeech = overrides.enhanceSpeech;
    }
    if (overrides?.requestedFormats && overrides.requestedFormats.length > 0) {
      const filteredRetryFormats = Array.from(
        new Set(overrides.requestedFormats.filter((f) => VALID_FORMATS.includes(f))),
      );
      if (filteredRetryFormats.length > 0) {
        if (filteredRetryFormats.includes('burned_mp4') && !filteredRetryFormats.includes('srt')) {
          filteredRetryFormats.unshift('srt');
        }
        job.requestedFormats = filteredRetryFormats;
      }
    }
    if (typeof overrides?.telegramMessageId === 'number') {
      job.telegramMessageId = overrides.telegramMessageId;
    }

    job.status = 'queued';
    job.progress = 0;
    job.workerSlot = null;
    job.attemptCount = 0;
    job.maxAttempts = this.state.settings.maxRetries + 1;
    job.nextRetryAt = null;
    job.lastRetryReason = null;
    job.detectedLanguage = null;
    job.stageDetail = 'Re-queued for local Whisper processing';
    job.errorMessage = null;
    job.startedAt = null;
    job.completedAt = null;
    job.processingMs = null;

    savePersistedState(this.state);
    this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
    const retryModelDef = getWhisperModelDefinition(job.model);
    this.addLog(
      'info',
      'worker',
      `Re-queued ${job.fileName} with ${retryModelDef?.shortLabel ?? job.model} (${job.task ?? 'transcribe'}).`,
      job.id,
    );
    this.dispatchAvailableSlots();
    return { job: this.stripSegments(job) };
  }

  public async restyleJob(
    id: string,
    styleOverride: Partial<SubtitleStyle>,
    reburnMp4 = false,
    exportOptions?: { aspectRatio?: VideoExportAspect; quality?: VideoExportQuality },
  ): Promise<{ job: JobRecord | null; error?: string }> {
    const job = this.state.jobs.find((j) => j.id === id);
    if (!job) return { job: null, error: 'Job not found' };
    if (this.isPendingOrActive(job.status)) {
      return { job: null, error: 'Cannot restyle while job is queued or actively running.' };
    }
    if (job.status !== 'completed') {
      return { job: null, error: 'Only completed jobs can be restyled.' };
    }
    if (this.mutatingJobIds.has(id)) {
      return { job: null, error: 'Another restyle or cue edit is already in progress for this job.' };
    }
    this.mutatingJobIds.add(id);
    try {

    const sourcePath = this.state.sourcePaths[id];
    if (reburnMp4) {
      if (job.mediaType !== 'video') {
        return { job: null, error: 'MP4 burn-in is only supported for video jobs.' };
      }
      if (!this.mediaTools.ffmpegAvailable) {
        return { job: null, error: 'Local FFmpeg binary is unavailable on host.' };
      }
      if (!sourcePath || !fs.existsSync(sourcePath)) {
        return {
          job: null,
          error:
            'Source video was deleted after processing for privacy. Uncheck "Re-burn MP4 video" to update SRT, VTT, and ASS subtitle files.',
        };
      }
    }

    const nextStyle = sanitizeSubtitleStyle(
      styleOverride,
      job.subtitleStyle ?? this.state.settings.defaultSubtitleStyle,
    );
    const segments = job.segments ?? loadJobSegmentsSync(job.id) ?? [];
    const outDir = getJobOutputDir(job.id);
    await fsp.mkdir(outDir, { recursive: true });
    const baseStem = sanitizeFileName(path.parse(job.fileName).name);

    let videoWidth = job.videoWidth ?? null;
    let videoHeight = job.videoHeight ?? null;
    let probeMeta: MediaProbeResult | null = null;

    if (reburnMp4 && sourcePath && fs.existsSync(sourcePath)) {
      probeMeta = await probeMedia(sourcePath, job.mediaType);
      videoWidth = probeMeta.width ?? videoWidth;
      videoHeight = probeMeta.height ?? videoHeight;
      job.videoWidth = videoWidth;
      job.videoHeight = videoHeight;
    }

    const targetDims = reburnMp4
      ? resolveExportDimensions(exportOptions?.aspectRatio, videoWidth, videoHeight)
      : { width: videoWidth, height: videoHeight, filterPrefix: '' };

    const srtText = formatSrt(segments, nextStyle);
    const vttText = formatVtt(segments, nextStyle);
    const assText = formatAss(segments, nextStyle, {
      width: targetDims.width,
      height: targetDims.height,
    });
    const txtText = formatTxt(segments);
    const jsonText = formatJson(segments, {
      fileName: job.fileName,
      model: job.model,
      language: job.detectedLanguage && job.language === 'auto' ? job.detectedLanguage : job.language,
      durationSec: job.durationSec,
      subtitleStyle: nextStyle,
    });

    const refreshedOutputs: JobOutputFile[] = [];
    const writeTextOutput = async (fmt: SubtitleFormat, content: string): Promise<string> => {
      const fileName = `${baseStem}${FORMAT_META[fmt].ext}`;
      const filePath = assertPathInside(outDir, path.join(outDir, fileName));
      await fsp.writeFile(filePath, content, 'utf8');
      const st = await fsp.stat(filePath);
      refreshedOutputs.push({ format: fmt, fileName, sizeBytes: st.size });
      return filePath;
    };

    await writeTextOutput('srt', srtText);
    await writeTextOutput('vtt', vttText);
    const assPath = await writeTextOutput('ass', assText);
    await writeTextOutput('txt', txtText);
    await writeTextOutput('json', jsonText);

    const existingBurned = job.outputs.find((o) => o.format === 'burned_mp4');

    if (reburnMp4 && sourcePath) {
      const burnedName = `${baseStem}_subtitled.mp4`;
      const burnedPath = assertPathInside(outDir, path.join(outDir, burnedName));
      await this.ffmpegGate.run(async () => {
        await burnSubtitlesIntoVideo(
          sourcePath,
          assPath,
          burnedPath,
          job.durationSec,
          () => {},
          undefined,
          undefined,
          {
            audioCodec: probeMeta?.audioCodec ?? null,
            audioSampleRate: probeMeta?.audioSampleRate ?? null,
            audioChannels: probeMeta?.audioChannels ?? null,
            width: videoWidth,
            height: videoHeight,
            pixFmt: probeMeta?.pixFmt ?? null,
            colorPrimaries: probeMeta?.colorPrimaries ?? null,
            colorTransfer: probeMeta?.colorTransfer ?? null,
            colorSpace: probeMeta?.colorSpace ?? null,
            colorRange: probeMeta?.colorRange ?? null,
            threads: computeFfmpegThreadBudget(Math.max(1, this.activeSlots.size)),
            aspectRatio: exportOptions?.aspectRatio,
            quality:
              exportOptions?.quality ??
              this.state.settings.defaultVideoQuality ??
              'master',
          },
        );
      });
      const st = await fsp.stat(burnedPath);
      refreshedOutputs.push({ format: 'burned_mp4', fileName: burnedName, sizeBytes: st.size });
    } else if (existingBurned) {
      refreshedOutputs.push(existingBurned);
    }

    job.subtitleStyle = nextStyle;
    job.outputs = refreshedOutputs;
    job.stageDetail = reburnMp4
      ? `Restyled subtitles & re-burned MP4 (${nextStyle.fontFamily}, ${nextStyle.fontSize}px)`
      : `Restyled SRT, VTT & ASS (${nextStyle.fontFamily}, ${nextStyle.fontSize}px)`;

    savePersistedState(this.state);
    this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
    this.addLog(
      'info',
      'worker',
      `Restyled ${job.fileName} (${nextStyle.presetId} · ${nextStyle.fontFamily} ${nextStyle.fontSize}px${reburnMp4 ? ' · MP4 re-burned' : ''}).`,
      job.id,
    );

    return { job: { ...job, segments } };
    } finally {
      this.mutatingJobIds.delete(id);
    }
  }

  public async updateJobSegments(
    id: string,
    rawSegments: unknown,
    reburnMp4 = false,
  ): Promise<{ job: JobRecord | null; error?: string }> {
    const job = this.state.jobs.find((j) => j.id === id);
    if (!job) return { job: null, error: 'Job not found' };
    if (this.isPendingOrActive(job.status)) {
      return { job: null, error: 'Cannot edit cues while job is queued or actively running.' };
    }
    if (job.status !== 'completed') {
      return { job: null, error: 'Only completed jobs can be edited.' };
    }
    if (this.mutatingJobIds.has(id)) {
      return { job: null, error: 'Another restyle or cue edit is already in progress for this job.' };
    }
    if (!Array.isArray(rawSegments) || rawSegments.length === 0) {
      return { job: null, error: 'At least one subtitle cue is required.' };
    }
    if (rawSegments.length > 20_000) {
      return { job: null, error: 'Too many subtitle cues (max 20,000).' };
    }

    const sanitized: SubtitleSegment[] = [];
    for (let i = 0; i < rawSegments.length; i += 1) {
      const entry = rawSegments[i] as Record<string, unknown> | null;
      if (!entry || typeof entry !== 'object') {
        return { job: null, error: `Cue #${i + 1} is invalid.` };
      }
      const start = Number(entry.start);
      const end = Number(entry.end);
      const text = typeof entry.text === 'string' ? entry.text.trim() : '';
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) {
        return {
          job: null,
          error: `Cue #${i + 1} has invalid timestamps (end must be greater than start).`,
        };
      }
      if (!text) {
        return { job: null, error: `Cue #${i + 1} text cannot be empty.` };
      }
      sanitized.push({
        index: i + 1,
        start: Math.round(start * 1000) / 1000,
        end: Math.round(end * 1000) / 1000,
        text: text.slice(0, 600),
      });
    }

    sanitized.sort((a, b) => a.start - b.start || a.end - b.end);
    sanitized.forEach((seg, idx) => {
      seg.index = idx + 1;
    });

    const sourcePath = this.state.sourcePaths[id];
    if (reburnMp4) {
      if (job.mediaType !== 'video') {
        return { job: null, error: 'MP4 burn-in is only supported for video jobs.' };
      }
      if (!this.mediaTools.ffmpegAvailable) {
        return { job: null, error: 'Local FFmpeg binary is unavailable on host.' };
      }
      if (!sourcePath || !fs.existsSync(sourcePath)) {
        return {
          job: null,
          error: 'Source video was deleted after processing. Uncheck MP4 re-burn to save text subtitles.',
        };
      }
    }

    const activeStyle = sanitizeSubtitleStyle(
      job.subtitleStyle,
      this.state.settings.defaultSubtitleStyle,
    );
    this.mutatingJobIds.add(id);
    try {
    const outDir = getJobOutputDir(job.id);
    await fsp.mkdir(outDir, { recursive: true });
    await saveJobSegments(job.id, sanitized);
    const baseStem = sanitizeFileName(path.parse(job.fileName).name);

    let videoWidth = job.videoWidth ?? null;
    let videoHeight = job.videoHeight ?? null;
    let probeMeta: MediaProbeResult | null = null;
    if (reburnMp4 && sourcePath && fs.existsSync(sourcePath)) {
      probeMeta = await probeMedia(sourcePath, job.mediaType);
      videoWidth = probeMeta.width ?? videoWidth;
      videoHeight = probeMeta.height ?? videoHeight;
      job.videoWidth = videoWidth;
      job.videoHeight = videoHeight;
    }

    const refreshedOutputs: JobOutputFile[] = [];
    const writeTextOutput = async (fmt: SubtitleFormat, content: string): Promise<string> => {
      const fileName = `${baseStem}${FORMAT_META[fmt].ext}`;
      const filePath = assertPathInside(outDir, path.join(outDir, fileName));
      await fsp.writeFile(filePath, content, 'utf8');
      const st = await fsp.stat(filePath);
      refreshedOutputs.push({ format: fmt, fileName, sizeBytes: st.size });
      return filePath;
    };

    await writeTextOutput('srt', formatSrt(sanitized, activeStyle));
    await writeTextOutput('vtt', formatVtt(sanitized, activeStyle));
    const assPath = await writeTextOutput(
      'ass',
      formatAss(sanitized, activeStyle, { width: videoWidth, height: videoHeight }),
    );
    await writeTextOutput('txt', formatTxt(sanitized));
    await writeTextOutput(
      'json',
      formatJson(sanitized, {
        fileName: job.fileName,
        model: job.model,
        language: job.detectedLanguage && job.language === 'auto' ? job.detectedLanguage : job.language,
        durationSec: job.durationSec,
        subtitleStyle: activeStyle,
      }),
    );

    const existingBurned = job.outputs.find((o) => o.format === 'burned_mp4');
    if (reburnMp4 && sourcePath) {
      const burnedName = `${baseStem}_subtitled.mp4`;
      const burnedPath = assertPathInside(outDir, path.join(outDir, burnedName));
      await this.ffmpegGate.run(async () => {
        await burnSubtitlesIntoVideo(
          sourcePath,
          assPath,
          burnedPath,
          job.durationSec,
          () => {},
          undefined,
          undefined,
          {
            audioCodec: probeMeta?.audioCodec ?? null,
            audioSampleRate: probeMeta?.audioSampleRate ?? null,
            audioChannels: probeMeta?.audioChannels ?? null,
            width: videoWidth,
            height: videoHeight,
            pixFmt: probeMeta?.pixFmt ?? null,
            colorPrimaries: probeMeta?.colorPrimaries ?? null,
            colorTransfer: probeMeta?.colorTransfer ?? null,
            colorSpace: probeMeta?.colorSpace ?? null,
            colorRange: probeMeta?.colorRange ?? null,
            threads: computeFfmpegThreadBudget(Math.max(1, this.activeSlots.size)),
            quality: this.state.settings.defaultVideoQuality ?? 'master',
          },
        );
      });
      const st = await fsp.stat(burnedPath);
      refreshedOutputs.push({ format: 'burned_mp4', fileName: burnedName, sizeBytes: st.size });
    } else if (existingBurned) {
      refreshedOutputs.push(existingBurned);
    }

    job.segmentCount = sanitized.length;
    job.outputs = refreshedOutputs;
    job.stageDetail = reburnMp4
      ? `Saved ${sanitized.length} edited cues & re-burned MP4`
      : `Saved ${sanitized.length} edited subtitle cues`;

    savePersistedState(this.state);
    this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
    this.addLog(
      'info',
      'worker',
      `Saved ${sanitized.length} edited cues for ${job.fileName}${reburnMp4 ? ' (MP4 re-burned)' : ''}.`,
      job.id,
    );

    return { job: { ...job, segments: sanitized } };
    } finally {
      this.mutatingJobIds.delete(id);
    }
  }

  public async deleteJob(id: string): Promise<boolean> {
    const idx = this.state.jobs.findIndex((j) => j.id === id);
    if (idx === -1) return false;

    const job = this.state.jobs[idx];
    const activeSlot = this.findActiveSlotByJobId(id);
    if (activeSlot) {
      activeSlot.abort.abort();
    }

    const src = this.state.sourcePaths[id];
    if (src) {
      await safeRemoveFile(src, UPLOADS_DIR);
      delete this.state.sourcePaths[id];
    }
    await cleanupJobTempFiles(id, false);
    await safeRemoveJobOutputs(id);

    this.state.jobs.splice(idx, 1);
    savePersistedState(this.state);
    this.broadcast({ type: 'job:deleted', payload: { id } });
    this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
    this.addLog('info', 'worker', `Deleted job record and outputs for ${job.fileName}.`, id);
    return true;
  }

  public async clearHistory(): Promise<number> {
    const toRemove = this.state.jobs.filter(
      (j) => j.status === 'completed' || j.status === 'failed' || j.status === 'canceled',
    );
    for (const job of toRemove) {
      const src = this.state.sourcePaths[job.id];
      if (src) {
        await safeRemoveFile(src, UPLOADS_DIR);
        delete this.state.sourcePaths[job.id];
      }
      await cleanupJobTempFiles(job.id, false);
      await safeRemoveJobOutputs(job.id);
      this.broadcast({ type: 'job:deleted', payload: { id: job.id } });
    }
    this.state.jobs = this.state.jobs.filter(
      (j) => j.status !== 'completed' && j.status !== 'failed' && j.status !== 'canceled',
    );
    savePersistedState(this.state);
    this.addLog('info', 'worker', `Cleared ${toRemove.length} completed/historical job records.`);
    return toRemove.length;
  }

  public getJobBundleFiles(
    jobId: string,
  ): { zipFileName: string; files: Array<{ entryName: string; filePath: string }> } | null {
    const job = this.state.jobs.find((j) => j.id === jobId);
    if (!job || job.outputs.length === 0) return null;
    const outDir = getJobOutputDir(jobId);
    const files: Array<{ entryName: string; filePath: string }> = [];
    for (const out of job.outputs) {
      try {
        const fullPath = assertPathInside(outDir, path.join(outDir, out.fileName));
        if (fs.existsSync(fullPath)) {
          files.push({ entryName: sanitizeFileName(out.fileName), filePath: fullPath });
        }
      } catch {
        // Skip invalid entries
      }
    }
    if (files.length === 0) return null;
    const baseStem = sanitizeFileName(path.parse(job.fileName).name);
    return {
      zipFileName: `${baseStem}_subnest.zip`,
      files,
    };
  }

  public async bulkDeleteJobs(ids: string[]): Promise<{ removed: number }> {
    const unique = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.trim()))).slice(0, 50);
    let removed = 0;
    for (const id of unique) {
      if (await this.deleteJob(id)) {
        removed += 1;
      }
    }
    return { removed };
  }

  public bulkRetryJobs(ids: string[]): { retried: number; skipped: number } {
    const unique = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.trim()))).slice(0, 50);
    let retried = 0;
    let skipped = 0;
    for (const id of unique) {
      const res = this.retryJob(id);
      if (res.job) {
        retried += 1;
      } else {
        skipped += 1;
      }
    }
    return { retried, skipped };
  }

  public getBulkBundleFiles(
    ids: string[],
  ): { zipFileName: string; files: Array<{ entryName: string; filePath: string }> } | null {
    const unique = Array.from(new Set(ids.filter((id) => typeof id === 'string' && id.trim()))).slice(0, 50);
    const files: Array<{ entryName: string; filePath: string }> = [];
    for (const id of unique) {
      const bundle = this.getJobBundleFiles(id);
      if (!bundle) continue;
      const job = this.state.jobs.find((j) => j.id === id);
      const folder = sanitizeFileName(
        job ? `${path.parse(job.fileName).name}_${id.slice(-4)}` : id,
      );
      for (const item of bundle.files) {
        files.push({ entryName: `${folder}/${item.entryName}`, filePath: item.filePath });
      }
    }
    if (files.length === 0) return null;
    const stamp = new Date().toISOString().slice(0, 10);
    return {
      zipFileName: `subnest_batch_${stamp}.zip`,
      files,
    };
  }

  private async dispatchWebhook(
    event: 'completed' | 'failed',
    job: JobRecord,
    overrideUrl?: string,
    isTest = false,
  ): Promise<{ ok: boolean; status?: number; error?: string }> {
    const rawUrl = overrideUrl !== undefined ? overrideUrl : this.state.settings.webhookUrl;
    if (!rawUrl || !rawUrl.trim()) {
      return { ok: false, error: 'No webhook URL configured' };
    }
    if (!isTest && !this.state.settings.webhookEvents.includes(event)) {
      return { ok: false, error: 'Event disabled' };
    }

    let safeUrl: string;
    try {
      safeUrl = await assertWebhookTargetIsPublic(rawUrl);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Invalid webhook URL' };
    }

    const payload = {
      event: isTest ? 'test' : `job.${event}`,
      timestamp: new Date().toISOString(),
      service: 'SubNest',
      job: {
        id: job.id,
        fileName: job.fileName,
        status: job.status,
        model: job.model,
        language: job.language,
        segmentCount: job.segmentCount,
        durationSec: job.durationSec,
        processingMs: job.processingMs,
        errorMessage: job.errorMessage,
        outputs: job.outputs.map((o) => o.fileName),
      },
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(safeUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'SubNest-Webhook/1.0' },
        body: JSON.stringify(payload),
        signal: controller.signal,
        redirect: 'manual',
      });
      if (res.status >= 300 && res.status < 400) {
        return {
          ok: false,
          status: res.status,
          error: `Webhook endpoint returned a redirect (HTTP ${res.status}), which is not followed for security`,
        };
      }
      if (!res.ok) {
        return { ok: false, status: res.status, error: `Webhook returned HTTP ${res.status}` };
      }
      return { ok: true, status: res.status };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Webhook delivery failed',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public async sendTestWebhook(
    urlOverride?: string,
  ): Promise<{ ok: boolean; status?: number; error?: string }> {
    const sampleJob: JobRecord = {
      id: 'job_webhook_test',
      source: 'local_upload',
      senderName: 'Admin Console',
      fileName: 'sample_clip.mp4',
      mediaType: 'video',
      fileSizeBytes: 1_234_567,
      durationSec: 42.5,
      model: this.state.settings.defaultModel,
      language: this.state.settings.defaultLanguage,
      requestedFormats: this.state.settings.defaultFormats,
      status: 'completed',
      progress: 100,
      stageDetail: 'Test webhook delivery from SubNest',
      priority: 0,
      workerSlot: null,
      attemptCount: 1,
      maxAttempts: 1,
      nextRetryAt: null,
      lastRetryReason: null,
      createdAt: new Date().toISOString(),
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      processingMs: 1850,
      errorMessage: null,
      segmentCount: 12,
      outputs: [{ format: 'srt', fileName: 'sample_clip.srt', sizeBytes: 1024 }],
      sourceDeleted: false,
    };
    const result = await this.dispatchWebhook('completed', sampleJob, urlOverride, true);
    if (result.ok) {
      this.addLog('info', 'system', `Test webhook delivered successfully (HTTP ${result.status ?? 200}).`);
    } else {
      this.addLog('warn', 'system', `Test webhook failed: ${result.error ?? 'Unknown error'}`);
    }
    return result;
  }

  private static readonly WATCH_MEDIA_EXTS = new Set([
    '.mp4',
    '.mov',
    '.mkv',
    '.webm',
    '.avi',
    '.m4v',
    '.mp3',
    '.wav',
    '.m4a',
    '.ogg',
    '.oga',
    '.flac',
    '.aac',
    '.opus',
  ]);

  private static readonly WATCH_VIDEO_EXTS = new Set([
    '.mp4',
    '.mov',
    '.mkv',
    '.webm',
    '.avi',
    '.m4v',
  ]);

  private async scanWatchFolder(): Promise<void> {
    if (this.watchScanning || this.shuttingDown || !this.state.settings.watchFolderEnabled) return;
    this.watchScanning = true;
    try {
      const entries = await fsp.readdir(WATCH_DIR, { withFileTypes: true });
      const now = Date.now();
      for (const entry of entries) {
        if (!entry.isFile()) continue;
        const name = entry.name;
        if (name.startsWith('.') || name.endsWith('.part') || name.endsWith('.tmp')) continue;
        const ext = path.extname(name).toLowerCase();
        if (!JobManager.WATCH_MEDIA_EXTS.has(ext)) continue;

        let fullWatchPath: string;
        try {
          fullWatchPath = assertPathInside(WATCH_DIR, path.join(WATCH_DIR, name));
        } catch {
          continue;
        }

        let stat: fs.Stats;
        try {
          stat = await fsp.stat(fullWatchPath);
        } catch {
          continue;
        }
        // Skip files still actively being written/copied (modified within last 2.5s)
        if (now - stat.mtimeMs < 2500 || stat.size === 0) continue;

        const safeName = sanitizeFileName(name);
        const destName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safeName}`;
        const destPath = assertPathInside(UPLOADS_DIR, path.join(UPLOADS_DIR, destName));

        try {
          await fsp.rename(fullWatchPath, destPath);
        } catch {
          // Cross-device move fallback
          try {
            await fsp.copyFile(fullWatchPath, destPath);
            await fsp.unlink(fullWatchPath);
          } catch {
            continue;
          }
        }

        try {
          this.enqueueJob({
            source: 'local_upload',
            senderName: 'Watch Folder',
            fileName: name,
            mediaType: JobManager.WATCH_VIDEO_EXTS.has(ext) ? 'video' : 'audio',
            fileSizeBytes: stat.size,
            localFilePath: destPath,
          });
        } catch (err) {
          // Move back into watch folder if queue is temporarily full, or remove duplicate copy
          await fsp.rename(destPath, fullWatchPath).catch(() => safeRemoveFile(destPath, UPLOADS_DIR));
          this.addLog(
            'warn',
            'system',
            `Watch folder skipped ${name}: ${err instanceof Error ? err.message : 'Queue unavailable'}`,
          );
          break;
        }
      }
    } catch {
      // Ignore missing watch folder / transient FS error
    } finally {
      this.watchScanning = false;
    }
  }

  public async cleanupExpiredJobs(overrideDays?: number): Promise<{ removed: number; freedBytes: number }> {
    const days =
      typeof overrideDays === 'number' && Number.isFinite(overrideDays)
        ? Math.min(365, Math.max(0, Math.round(overrideDays)))
        : this.state.settings.retentionDays;
    if (days <= 0) return { removed: 0, freedBytes: 0 };

    const cutoffMs = Date.now() - days * 24 * 60 * 60 * 1000;
    const expired = this.state.jobs.filter((j) => {
      if (this.isPendingOrActive(j.status)) return false;
      const stamp = Date.parse(j.completedAt ?? j.createdAt);
      return Number.isFinite(stamp) && stamp < cutoffMs;
    });

    if (expired.length === 0) return { removed: 0, freedBytes: 0 };

    let freedBytes = 0;
    const expiredIds = new Set<string>();
    for (const job of expired) {
      expiredIds.add(job.id);
      const src = this.state.sourcePaths[job.id];
      if (src) {
        try {
          const st = await fsp.stat(src);
          freedBytes += st.size;
        } catch {
          // Ignore missing source
        }
        await safeRemoveFile(src, UPLOADS_DIR);
        delete this.state.sourcePaths[job.id];
      }
      for (const out of job.outputs) {
        freedBytes += out.sizeBytes || 0;
      }
      await cleanupJobTempFiles(job.id, false);
      await safeRemoveJobOutputs(job.id);
      this.broadcast({ type: 'job:deleted', payload: { id: job.id } });
    }

    this.state.jobs = this.state.jobs.filter((j) => !expiredIds.has(j.id));
    savePersistedState(this.state);
    this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
    this.addLog(
      'info',
      'system',
      `Retention cleanup removed ${expired.length} job${expired.length === 1 ? '' : 's'} older than ${days} day${days === 1 ? '' : 's'} (~${(freedBytes / (1024 * 1024)).toFixed(1)} MB freed).`,
    );
    return { removed: expired.length, freedBytes };
  }

  public async importSubtitlesJob(params: {
    subtitleFileName: string;
    subtitleContent: string;
    videoFilePath?: string;
    videoFileName?: string;
    videoSizeBytes?: number;
    requestedFormats?: SubtitleFormat[];
    subtitleStyle?: Partial<SubtitleStyle>;
  }): Promise<JobRecord> {
    const segments = parseSrtOrVtt(params.subtitleContent);
    const id = `job_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
    const hasVideo = Boolean(params.videoFilePath && fs.existsSync(params.videoFilePath));
    const displayName = sanitizeFileName(
      params.videoFileName || params.subtitleFileName || 'imported_subtitles.srt',
    );
    const baseStem = sanitizeFileName(path.parse(displayName).name);
    const resolvedStyle = sanitizeSubtitleStyle(
      params.subtitleStyle,
      this.state.settings.defaultSubtitleStyle,
    );

    const filteredFormats =
      params.requestedFormats && params.requestedFormats.length > 0
        ? Array.from(new Set(params.requestedFormats.filter((f) => VALID_FORMATS.includes(f))))
        : [...this.state.settings.defaultFormats];
    if (!filteredFormats.includes('srt')) {
      filteredFormats.unshift('srt');
    }

    let durationSec: number | null =
      segments.length > 0 ? Math.round(segments[segments.length - 1].end * 100) / 100 : null;
    let videoWidth: number | null = null;
    let videoHeight: number | null = null;
    let probeMeta: MediaProbeResult | null = null;

    if (hasVideo && params.videoFilePath) {
      const safeVideo = assertPathInside(UPLOADS_DIR, params.videoFilePath);
      probeMeta = await probeMedia(safeVideo, 'video');
      durationSec = probeMeta.durationSec ?? durationSec;
      videoWidth = probeMeta.width;
      videoHeight = probeMeta.height;
    }

    const outDir = getJobOutputDir(id);
    await fsp.mkdir(outDir, { recursive: true });
    await saveJobSegments(id, segments);

    const outputs: JobOutputFile[] = [];
    const writeTextOutput = async (fmt: SubtitleFormat, content: string): Promise<string> => {
      const fileName = `${baseStem}${FORMAT_META[fmt].ext}`;
      const filePath = assertPathInside(outDir, path.join(outDir, fileName));
      await fsp.writeFile(filePath, content, 'utf8');
      const st = await fsp.stat(filePath);
      outputs.push({ format: fmt, fileName, sizeBytes: st.size });
      return filePath;
    };

    await writeTextOutput('srt', formatSrt(segments, resolvedStyle));
    await writeTextOutput('vtt', formatVtt(segments, resolvedStyle));
    const assPath = await writeTextOutput(
      'ass',
      formatAss(segments, resolvedStyle, { width: videoWidth, height: videoHeight }),
    );
    await writeTextOutput('txt', formatTxt(segments));
    await writeTextOutput(
      'json',
      formatJson(segments, {
        fileName: displayName,
        model: 'imported',
        language: 'auto',
        durationSec,
        subtitleStyle: resolvedStyle,
      }),
    );

    if (
      hasVideo &&
      params.videoFilePath &&
      filteredFormats.includes('burned_mp4') &&
      this.mediaTools.ffmpegAvailable
    ) {
      const burnedName = `${baseStem}_subtitled.mp4`;
      const burnedPath = assertPathInside(outDir, path.join(outDir, burnedName));
      await this.ffmpegGate.run(async () => {
        await burnSubtitlesIntoVideo(
          assertPathInside(UPLOADS_DIR, params.videoFilePath!),
          assPath,
          burnedPath,
          durationSec,
          () => {},
          undefined,
          undefined,
          {
            audioCodec: probeMeta?.audioCodec ?? null,
            audioSampleRate: probeMeta?.audioSampleRate ?? null,
            audioChannels: probeMeta?.audioChannels ?? null,
            width: videoWidth,
            height: videoHeight,
            pixFmt: probeMeta?.pixFmt ?? null,
            colorPrimaries: probeMeta?.colorPrimaries ?? null,
            colorTransfer: probeMeta?.colorTransfer ?? null,
            colorSpace: probeMeta?.colorSpace ?? null,
            colorRange: probeMeta?.colorRange ?? null,
            threads: computeFfmpegThreadBudget(Math.max(1, this.activeSlots.size)),
            quality: this.state.settings.defaultVideoQuality ?? 'master',
          },
        );
      });
      const st = await fsp.stat(burnedPath);
      outputs.push({ format: 'burned_mp4', fileName: burnedName, sizeBytes: st.size });
    }

    const nowIso = new Date().toISOString();
    let sourceDeleted = !hasVideo;
    if (hasVideo && params.videoFilePath) {
      const safeVideo = assertPathInside(UPLOADS_DIR, params.videoFilePath);
      if (this.state.settings.autoDeleteSourceMedia) {
        const removed = await safeRemoveFile(safeVideo, UPLOADS_DIR);
        sourceDeleted = removed;
      } else {
        this.state.sourcePaths[id] = safeVideo;
      }
    }

    const job: JobRecord = {
      id,
      source: 'local_upload',
      senderName: 'Subtitle Import',
      fileName: displayName,
      mediaType: hasVideo ? 'video' : 'audio',
      fileSizeBytes: params.videoSizeBytes ?? Buffer.byteLength(params.subtitleContent, 'utf8'),
      durationSec,
      videoWidth,
      videoHeight,
      model: 'imported',
      language: 'auto',
      task: 'transcribe',
      requestedFormats: filteredFormats,
      subtitleStyle: resolvedStyle,
      status: 'completed',
      progress: 100,
      stageDetail: `Imported ${segments.length} cues${outputs.some((o) => o.format === 'burned_mp4') ? ' & burned MP4' : ' (no Whisper run)'}`,
      priority: 0,
      workerSlot: null,
      attemptCount: 1,
      maxAttempts: 1,
      nextRetryAt: null,
      lastRetryReason: null,
      createdAt: nowIso,
      startedAt: nowIso,
      completedAt: nowIso,
      processingMs: 0,
      errorMessage: null,
      segmentCount: segments.length,
      outputs,
      sourceDeleted,
    };

    this.state.jobs.unshift(job);
    savePersistedState(this.state);
    this.broadcast({ type: 'job:created', payload: this.stripSegments(job) });
    this.addLog(
      'info',
      'worker',
      `Imported ${segments.length} cues from ${params.subtitleFileName}${hasVideo ? ` with video ${displayName}` : ''}.`,
      job.id,
    );
    return { ...job, segments };
  }

  private getEffectiveConcurrencyCap(): number {
    const configured = this.state.settings.maxConcurrentJobs;
    if (!this.memoryGuardActive) return configured;
    // Severe RAM pressure (>= 93%) halts new concurrent spawns completely until memory clears
    if (this.lastSample.hostMemoryUsedPct >= 93) return 0;
    return 1;
  }

  private scheduleRetryWake(): void {
    if (this.retryWakeTimer) {
      clearTimeout(this.retryWakeTimer);
      this.retryWakeTimer = null;
    }

    const now = Date.now();
    let earliestMs = Infinity;
    for (const job of this.state.jobs) {
      if (job.status === 'queued' && job.nextRetryAt) {
        const ts = Date.parse(job.nextRetryAt);
        if (Number.isFinite(ts) && ts > now && ts < earliestMs) {
          earliestMs = ts;
        }
      }
    }

    if (Number.isFinite(earliestMs)) {
      const delay = Math.max(200, earliestMs - now + 50);
      this.retryWakeTimer = setTimeout(() => {
        this.retryWakeTimer = null;
        this.dispatchAvailableSlots();
      }, delay);
    }
  }

  /**
   * Per-chat round-robin fair scheduler:
   * 1. Manual admin priority always wins first.
   * 2. Prefers chats with fewer currently-running slots.
   * 3. Among ties, picks the least-recently-served chat (round-robin fairness).
   * 4. Breaks remaining ties by FIFO createdAt.
   */
  private pickNextFairJob(): JobRecord | null {
    const now = Date.now();
    const eligible = this.state.jobs.filter((j) => {
      if (j.status !== 'queued') return false;
      if (j.nextRetryAt) {
        const readyAt = Date.parse(j.nextRetryAt);
        if (Number.isFinite(readyAt) && readyAt > now) return false;
      }
      return true;
    });

    if (eligible.length === 0) return null;

    // Count active slots per sender so one chat cannot occupy multiple slots while another chat waits
    const activePerSender = new Map<string, number>();
    for (const slot of this.activeSlots.values()) {
      const activeJob = this.state.jobs.find((j) => j.id === slot.jobId);
      if (activeJob) {
        const key = this.getSenderKey(activeJob);
        activePerSender.set(key, (activePerSender.get(key) ?? 0) + 1);
      }
    }

    eligible.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;

      const keyA = this.getSenderKey(a);
      const keyB = this.getSenderKey(b);

      const activeA = activePerSender.get(keyA) ?? 0;
      const activeB = activePerSender.get(keyB) ?? 0;
      if (activeA !== activeB) return activeA - activeB;

      const servedA = this.senderLastServed.get(keyA) ?? 0;
      const servedB = this.senderLastServed.get(keyB) ?? 0;
      if (servedA !== servedB) return servedA - servedB;

      return a.createdAt.localeCompare(b.createdAt);
    });

    return eligible[0] ?? null;
  }

  private findFreeSlotIndex(cap: number): number | null {
    for (let i = 0; i < cap; i++) {
      if (!this.activeSlots.has(i)) return i;
    }
    return null;
  }

  private dispatchAvailableSlots(): void {
    if (this.shuttingDown || this.state.settings.queuePaused) {
      return;
    }

    const effectiveCap = this.getEffectiveConcurrencyCap();
    while (this.activeSlots.size < effectiveCap) {
      const slotIndex = this.findFreeSlotIndex(effectiveCap);
      if (slotIndex === null) break;

      const nextJob = this.pickNextFairJob();
      if (!nextJob) break;

      const abort = new AbortController();
      this.activeSlots.set(slotIndex, { slotIndex, jobId: nextJob.id, abort });
      this.senderLastServed.set(this.getSenderKey(nextJob), Date.now());

      nextJob.workerSlot = slotIndex;
      nextJob.nextRetryAt = null;
      nextJob.attemptCount = (nextJob.attemptCount ?? 0) + 1;
      nextJob.status = 'extracting';
      nextJob.progress = 2;
      nextJob.stageDetail = `Assigned to Worker Slot ${slotIndex + 1}...`;
      if (!nextJob.startedAt) {
        nextJob.startedAt = new Date().toISOString();
      }

      savePersistedState(this.state);
      this.broadcast({ type: 'job:updated', payload: this.stripSegments(nextJob) });
      this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });

      void this.runJobInSlot(nextJob, slotIndex, abort);
    }

    this.scheduleRetryWake();
  }

  private async runJobInSlot(
    job: JobRecord,
    slotIndex: number,
    abort: AbortController,
  ): Promise<void> {
    const sourcePath = this.state.sourcePaths[job.id];
    const startMs = Date.now();
    const signal = abort.signal;
    let lastTgEdit = 0;
    let lastDiagEmit = 0;

    const pcmTempPath = getJobTempPath(job.id, 'audio.pcm');
    const checkpointPath = getJobTempPath(job.id, 'whisper.ckpt.jsonl');

    const isJobPresent = () => this.state.jobs.some((j) => j.id === job.id);

    const updateProgress = (
      status: JobRecord['status'],
      progress: number,
      stageDetail: string,
      forceTgUpdate = false,
    ) => {
      if (job.status === 'canceled' || this.shuttingDown || !isJobPresent()) return;
      const statusChanged = job.status !== status;
      job.status = status;
      job.progress = Math.min(100, Math.max(0, Math.round(progress)));
      job.stageDetail = stageDetail;
      this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });

      const now = Date.now();
      if (statusChanged || now - lastDiagEmit >= 500) {
        lastDiagEmit = now;
        this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
      }

      if (job.source === 'telegram' && job.chatId && job.telegramMessageId) {
        if (forceTgUpdate || now - lastTgEdit > 2200) {
          lastTgEdit = now;
          const card = buildJobProgressCard({
            job,
            slotIndex,
            stageDetail,
            customModels: this.state.settings.customModels,
          });
          void this.telegramBot.editMessage(
            job.chatId,
            job.telegramMessageId,
            card.text,
            card.replyMarkup,
          );
        }
      }
    };

    try {
      if (!sourcePath || !fs.existsSync(sourcePath)) {
        throw new Error('Source media file is missing from local workspace');
      }
      if (!this.mediaTools.ffmpegAvailable) {
        throw new Error('Local FFmpeg binary is unavailable on host');
      }

      // STAGE 1: Bounded Streaming FFmpeg Probe & Speech-Conditioned Disk PCM Extraction
      updateProgress('extracting', 6, 'Waiting for FFmpeg audio extraction pool...');
      const { probe, pcmResult } = await this.ffmpegGate.run(async () => {
        updateProgress(
          'extracting',
          10,
          'Probing media & streaming speech-conditioned 16kHz PCM audio...',
          true,
        );
        const probeRes = await probeMedia(sourcePath, job.mediaType);
        job.durationSec = probeRes.durationSec ?? job.durationSec;
        job.mediaType = probeRes.mediaType;
        job.videoWidth = probeRes.width;
        job.videoHeight = probeRes.height;

        if (!probeRes.hasAudio) {
          throw new Error('No audio track detected in media file');
        }

        if (job.durationSec && job.durationSec > this.state.settings.maxDurationMinutes * 60) {
          throw new Error(
            `Media duration (${Math.round(job.durationSec / 60)}m) exceeds configured limit (${this.state.settings.maxDurationMinutes}m).`,
          );
        }

        const useSpeechEnhance = job.enhanceSpeech !== false;
        const maxPcmBytes = (this.state.settings.maxDurationMinutes * 60 + 30) * 16_000 * 4;
        const extracted = await extractAudioToPcmFile(sourcePath, pcmTempPath, {
          durationSec: job.durationSec,
          signal,
          maxOutputBytes: maxPcmBytes,
          threads: computeFfmpegThreadBudget(this.activeSlots.size),
          enhanceSpeech: useSpeechEnhance,
          onProgress: (extPct) => {
            const mapped = 10 + Math.round((extPct / 100) * 10);
            updateProgress(
              'extracting',
              mapped,
              useSpeechEnhance
                ? `Extracting & conditioning 16kHz speech audio (${extPct}%)...`
                : `Extracting raw 16kHz audio (${extPct}%)...`,
            );
          },
        });
        return { probe: probeRes, pcmResult: extracted };
      }, signal, job.priority);

      if (signal.aborted) throw new Error('Job canceled');

      const jobStyle = sanitizeSubtitleStyle(
        job.subtitleStyle,
        this.state.settings.defaultSubtitleStyle,
      );
      job.subtitleStyle = jobStyle;

      // STAGE 2: Bounded Streaming Local Whisper ONNX Inference with Window Checkpointing
      syncCustomWhisperModels(this.state.settings.customModels ?? []);
      if (!isRegisteredWhisperModel(job.model)) {
        throw new Error(
          `Whisper model "${job.model}" is no longer registered. Select a valid model and retry.`,
        );
      }
      const modelDef = getWhisperModelDefinition(job.model);
      const modelLabel = modelDef?.shortLabel ?? job.model;
      updateProgress(
        'loading_model',
        21,
        `Waiting for local ${modelLabel} engine${modelDef && modelDef.minRamGb >= 2.5 ? ' (high-scale)' : ''}...`,
      );
      const { segments, durationSec, detectedLanguage } = await this.whisperGate.run(async () => {
        updateProgress('loading_model', 24, `Initializing ${modelLabel} ONNX weights...`, true);

        try {
          return await transcribePcmFile(pcmResult.pcmPath, pcmResult.sampleCount, {
            modelId: job.model,
            language: job.language,
            task: job.task ?? 'transcribe',
            initialPrompt: job.initialPrompt || undefined,
            durationSec: job.durationSec ?? pcmResult.durationSec,
            maxCharsPerLine: jobStyle.maxCharsPerLine,
            maxLines: jobStyle.maxLines,
            checkpointPath,
            signal,
            onModelProgress: (pct, detail) => {
              const mapped = pct !== null ? 24 + Math.round((pct / 100) * 12) : 26;
              updateProgress('loading_model', mapped, detail);
            },
            onTranscribeProgress: (pct, detail) => {
              const mapped = 36 + Math.round((pct / 100) * 44);
              updateProgress('transcribing', mapped, detail);
            },
          });
        } finally {
          // Immediately free potentially large temporary PCM disk buffer after Whisper finishes
          await safeRemoveFile(pcmTempPath, TMP_DIR);
          this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
        }
      }, signal, job.priority);

      if (signal.aborted) throw new Error('Job canceled');
      job.durationSec = durationSec;
      job.segmentCount = segments.length;
      if (detectedLanguage) {
        job.detectedLanguage = detectedLanguage;
      }

      // Externalize segments to per-job JSON file so state.json stays tiny on heavy workloads
      await saveJobSegments(job.id, segments);

      // STAGE 3: Format Subtitles & Optional Bounded FFmpeg Burn-in
      updateProgress('rendering', 82, 'Formatting styled SRT, VTT, ASS, TXT, and JSON...', true);
      const outDir = getJobOutputDir(job.id);
      await fsp.mkdir(outDir, { recursive: true });
      const baseStem = sanitizeFileName(path.parse(job.fileName).name);

      const srtText = formatSrt(segments, jobStyle);
      const vttText = formatVtt(segments, jobStyle);
      const assText = formatAss(segments, jobStyle, {
        width: job.videoWidth,
        height: job.videoHeight,
      });
      const txtText = formatTxt(segments);
      const jsonText = formatJson(segments, {
        fileName: job.fileName,
        model: job.model,
        language: detectedLanguage && job.language === 'auto' ? detectedLanguage : job.language,
        durationSec: job.durationSec,
        subtitleStyle: jobStyle,
      });

      const outputs: JobOutputFile[] = [];

      const writeTextOutput = async (fmt: SubtitleFormat, content: string): Promise<string> => {
        const fileName = `${baseStem}${FORMAT_META[fmt].ext}`;
        const filePath = assertPathInside(outDir, path.join(outDir, fileName));
        await fsp.writeFile(filePath, content, 'utf8');
        const st = await fsp.stat(filePath);
        outputs.push({ format: fmt, fileName, sizeBytes: st.size });
        return filePath;
      };

      await writeTextOutput('srt', srtText);
      await writeTextOutput('vtt', vttText);
      const assPath = await writeTextOutput('ass', assText);
      await writeTextOutput('txt', txtText);
      await writeTextOutput('json', jsonText);

      if (job.requestedFormats.includes('burned_mp4')) {
        if (probe.hasVideo) {
          updateProgress('rendering', 84, 'Waiting for FFmpeg subtitle burn-in pool...');
          await this.ffmpegGate.run(async () => {
            updateProgress(
              'rendering',
              86,
              `Burning styled ASS subtitles (${jobStyle.fontFamily}, ${jobStyle.fontSize}px) via FFmpeg...`,
              true,
            );
            const burnedName = `${baseStem}_subtitled.mp4`;
            const burnedPath = assertPathInside(outDir, path.join(outDir, burnedName));
            await burnSubtitlesIntoVideo(
              sourcePath,
              assPath,
              burnedPath,
              job.durationSec,
              (burnPct) => {
                updateProgress(
                  'rendering',
                  86 + Math.round((burnPct / 100) * 8),
                  `Burning styled subtitles into MP4 (${burnPct}%)...`,
                );
              },
              signal,
              undefined,
              {
                audioCodec: probe.audioCodec,
                audioSampleRate: probe.audioSampleRate,
                audioChannels: probe.audioChannels,
                width: job.videoWidth,
                height: job.videoHeight,
                pixFmt: probe.pixFmt,
                colorPrimaries: probe.colorPrimaries,
                colorTransfer: probe.colorTransfer,
                colorSpace: probe.colorSpace,
                colorRange: probe.colorRange,
                threads: computeFfmpegThreadBudget(this.activeSlots.size),
                quality: this.state.settings.defaultVideoQuality ?? 'master',
              },
            );
            const st = await fsp.stat(burnedPath);
            outputs.push({ format: 'burned_mp4', fileName: burnedName, sizeBytes: st.size });
          }, signal, job.priority);
        } else {
          this.addLog(
            'warn',
            'ffmpeg',
            `Skipped burned-in MP4 for ${job.fileName} because input has no video track.`,
            job.id,
          );
        }
      }

      if (signal.aborted) throw new Error('Job canceled');
      job.outputs = outputs;

      // STAGE 4: Bounded Concurrent Telegram Delivery
      if (job.source === 'telegram' && job.chatId) {
        const targetChatId = job.chatId;
        await this.deliveryGate.run(async () => {
          updateProgress('sending', 95, 'Sending generated subtitle files to Telegram...', true);
          for (const fmt of job.requestedFormats) {
            if (signal.aborted) throw new Error('Job canceled');
            const out = outputs.find((o) => o.format === fmt);
            if (!out) continue;
            const fullPath = assertPathInside(OUTPUTS_DIR, path.join(outDir, out.fileName));
            await this.telegramBot.sendLocalFile(
              targetChatId,
              fullPath,
              out.fileName,
              fmt === 'burned_mp4' ? 'video' : 'document',
              `${FORMAT_META[fmt].label} · ${job.model} · ${segments.length} cues`,
            );
          }
        }, signal, job.priority);
      }

      // STAGE 5: Complete & Privacy Cleanup
      if (!isJobPresent()) {
        await cleanupJobTempFiles(job.id, false);
        return;
      }
      await cleanupJobTempFiles(job.id, false);

      job.status = 'completed';
      job.progress = 100;
      job.workerSlot = null;
      job.nextRetryAt = null;
      job.lastRetryReason = null;
      job.completedAt = new Date().toISOString();
      job.processingMs = Date.now() - startMs;
      job.stageDetail = `Completed ${segments.length} subtitle cues in ${(job.processingMs / 1000).toFixed(1)}s`;
      job.errorMessage = null;

      if (this.state.settings.autoDeleteSourceMedia) {
        const removed = await safeRemoveFile(sourcePath, UPLOADS_DIR);
        if (removed) {
          delete this.state.sourcePaths[job.id];
          job.sourceDeleted = true;
        }
      }

      savePersistedState(this.state);
      this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
      this.addLog(
        'info',
        'worker',
        `Slot ${slotIndex + 1} completed ${job.fileName} (${segments.length} cues in ${(job.processingMs / 1000).toFixed(1)}s${pcmResult.enhanced ? ' · speech-conditioned' : ''})${job.sourceDeleted ? ' · raw source deleted' : ''}.`,
        job.id,
      );

      if (job.source === 'telegram' && job.chatId && job.telegramMessageId) {
        const card = buildJobCompletedCard(
          job,
          segments.length,
          this.state.settings.customModels,
        );
        await this.telegramBot.editMessage(
          job.chatId,
          job.telegramMessageId,
          card.text,
          card.replyMarkup,
        );
      }

      if (this.state.settings.webhookUrl && this.state.settings.webhookEvents.includes('completed')) {
        void this.dispatchWebhook('completed', job);
      }
    } catch (err) {
      await safeRemoveFile(pcmTempPath, TMP_DIR);

      if (this.shuttingDown || !isJobPresent()) {
        return;
      }

      const isCanceled =
        job.status === 'canceled' ||
        signal.aborted ||
        (err instanceof Error && err.message === 'Job canceled');

      if (isCanceled) {
        await cleanupJobTempFiles(job.id, false);
        const alreadyCanceled = job.status === 'canceled';
        job.status = 'canceled';
        job.workerSlot = null;
        job.nextRetryAt = null;
        if (!alreadyCanceled) {
          job.stageDetail = 'Canceled';
          job.completedAt = new Date().toISOString();
        }
        job.processingMs = Date.now() - startMs;
      } else {
        const msg = err instanceof Error ? err.message : 'Unexpected transcription error';
        const canRetry =
          job.attemptCount < job.maxAttempts &&
          isTransientError(msg) &&
          Boolean(sourcePath && fs.existsSync(sourcePath));

        if (canRetry) {
          // Keep whisper.ckpt.jsonl intact so the retry resumes from the last finished speech window
          await cleanupJobTempFiles(job.id, true);
          const delayMs = computeRetryBackoffMs(job.attemptCount);
          const delaySec = Math.round(delayMs / 1000);
          const nextAt = new Date(Date.now() + delayMs).toISOString();
          job.status = 'queued';
          job.progress = 0;
          job.workerSlot = null;
          job.nextRetryAt = nextAt;
          job.lastRetryReason = msg;
          job.errorMessage = null;
          job.stageDetail = `Retry ${job.attemptCount + 1}/${job.maxAttempts} scheduled in ${delaySec}s (checkpoint saved)`;

          this.addLog(
            'warn',
            'worker',
            `Transient error on ${job.fileName} (attempt ${job.attemptCount}/${job.maxAttempts}): ${msg}. Backing off ${delaySec}s with checkpoint preserved.`,
            job.id,
          );

          if (job.source === 'telegram' && job.chatId && job.telegramMessageId) {
            const card = buildJobRetryCard(job, delaySec);
            await this.telegramBot.editMessage(
              job.chatId,
              job.telegramMessageId,
              card.text,
              card.replyMarkup,
            );
          }
        } else {
          await cleanupJobTempFiles(job.id, false);
          job.status = 'failed';
          job.workerSlot = null;
          job.nextRetryAt = null;
          job.stageDetail = 'Failed during local processing';
          job.errorMessage = msg;
          job.completedAt = new Date().toISOString();
          job.processingMs = Date.now() - startMs;
          this.addLog('error', 'worker', `Job ${job.fileName} failed: ${msg}`, job.id);

          if (job.source === 'telegram' && job.chatId && job.telegramMessageId) {
            const hasRetainedSource = Boolean(sourcePath && fs.existsSync(sourcePath));
            const card = buildJobFailedCard(job, msg, hasRetainedSource);
            await this.telegramBot.editMessage(
              job.chatId,
              job.telegramMessageId,
              card.text,
              card.replyMarkup,
            );
          }

          if (this.state.settings.webhookUrl && this.state.settings.webhookEvents.includes('failed')) {
            void this.dispatchWebhook('failed', job);
          }
        }
      }

      savePersistedState(this.state);
      this.broadcast({ type: 'job:updated', payload: this.stripSegments(job) });
    } finally {
      this.activeSlots.delete(slotIndex);
      if (!this.shuttingDown) {
        this.broadcast({ type: 'diagnostics:updated', payload: this.getDiagnostics() });
        this.dispatchAvailableSlots();
      }
    }
  }
}
