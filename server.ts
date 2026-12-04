import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { WebSocket, WebSocketServer } from 'ws';
import type { SubtitleFormat, SubtitleStyle, WhisperModelId } from './src/shared/types.ts';
import { QueueCapacityError } from './server/enginePrimitives.ts';
import { JobManager } from './server/jobManager.ts';
import { formatAss, formatJson, formatSrt, formatTxt, formatVtt } from './server/subtitleFormatters.ts';
import { safeRemoveFile, sanitizeFileName, UPLOADS_DIR } from './server/storage.ts';

dotenv.config();

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST?.trim() || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

const jobManager = new JobManager();

// In-memory Bearer token registry and per-IP login rate limiter
const activeSessions = new Map<string, number>();
const authedClients = new Map<WebSocket, string | null>();
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 500;

const loginFailures = new Map<string, number[]>();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;

function isTrustedProxyIp(rawIp: string | undefined): boolean {
  if (!rawIp) return false;
  const ip = rawIp.startsWith('::ffff:') ? rawIp.slice(7) : rawIp;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  if (ip.startsWith('10.') || ip.startsWith('192.168.')) return true;
  const m172 = /^172\.(\d+)\./.exec(ip);
  if (m172) {
    const second = Number(m172[1]);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

function getClientIp(req: Request): string {
  const remote = req.socket.remoteAddress || 'unknown';
  const forwarded = req.headers['x-forwarded-for'];
  if (isTrustedProxyIp(remote) && typeof forwarded === 'string' && forwarded.trim()) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return remote;
}

function isLoginRateLimited(ip: string): boolean {
  const now = Date.now();
  const recent = (loginFailures.get(ip) ?? []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  if (recent.length === 0) {
    loginFailures.delete(ip);
    return false;
  }
  loginFailures.set(ip, recent);
  return recent.length >= MAX_LOGIN_FAILURES;
}

function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const recent = (loginFailures.get(ip) ?? []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  recent.push(now);
  loginFailures.set(ip, recent);
  if (loginFailures.size > 1000) {
    const oldestKey = loginFailures.keys().next().value;
    if (oldestKey) loginFailures.delete(oldestKey);
  }
}

function clearLoginFailures(ip: string): void {
  loginFailures.delete(ip);
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [token, expiresAt] of activeSessions.entries()) {
    if (now > expiresAt) {
      activeSessions.delete(token);
    }
  }
  while (activeSessions.size >= MAX_ACTIVE_SESSIONS) {
    const oldest = activeSessions.keys().next().value;
    if (!oldest) break;
    activeSessions.delete(oldest);
  }
}

function revokeAllSessionsAndSockets(exceptToken: string | null = null): void {
  for (const token of Array.from(activeSessions.keys())) {
    if (token !== exceptToken) {
      activeSessions.delete(token);
    }
  }
  for (const [client, clientToken] of authedClients.entries()) {
    if (exceptToken === null || clientToken !== exceptToken) {
      authedClients.delete(client);
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
        client.close(4003, 'Session revoked');
      }
    }
  }
}

function revokeTokenSockets(token: string): void {
  for (const [client, clientToken] of authedClients.entries()) {
    if (clientToken === token) {
      authedClients.delete(client);
      if (client.readyState === WebSocket.OPEN || client.readyState === WebSocket.CONNECTING) {
        client.close(4003, 'Logged out');
      }
    }
  }
}

function issueSessionToken(): string {
  pruneExpiredSessions();
  const token = crypto.randomBytes(32).toString('hex');
  activeSessions.set(token, Date.now() + SESSION_TTL_MS);
  return token;
}

function isTokenValid(token: string | null | undefined): boolean {
  if (!token) return false;
  const expiresAt = activeSessions.get(token);
  if (!expiresAt) return false;
  if (Date.now() > expiresAt) {
    activeSessions.delete(token);
    return false;
  }
  return true;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

function requireAdminAuth(req: Request, res: Response, next: NextFunction): void {
  if (!jobManager.isPasscodeRequired()) {
    next();
    return;
  }
  const token = extractBearerToken(req);
  if (isTokenValid(token)) {
    next();
    return;
  }
  res.status(401).json({ error: 'Administrator passcode required' });
}

// Configure confined multipart uploads for local media testing & heavy tasks
const ALLOWED_MEDIA_EXTS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.webm',
  '.avi',
  '.m4v',
  '.ts',
  '.mts',
  '.m2ts',
  '.flv',
  '.wmv',
  '.3gp',
  '.mp3',
  '.wav',
  '.m4a',
  '.ogg',
  '.oga',
  '.flac',
  '.aac',
  '.opus',
  '.wma',
]);

const MAX_UPLOAD_MB = Math.min(
  2048,
  Math.max(50, Number(process.env.MAX_UPLOAD_MB ?? 512) || 512),
);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
      const safe = sanitizeFileName(file.originalname || 'upload.webm');
      cb(null, `${Date.now()}_${crypto.randomBytes(4).toString('hex')}_${safe}`);
    },
  }),
  limits: {
    fileSize: MAX_UPLOAD_MB * 1024 * 1024,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (
      mime.startsWith('video/') ||
      mime.startsWith('audio/') ||
      ALLOWED_MEDIA_EXTS.has(ext)
    ) {
      cb(null, true);
    } else {
      cb(new Error('Unsupported file type. Upload an audio or video file.'));
    }
  },
});

// Public health probe for Docker HEALTHCHECK, notebooks, and reverse proxies
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'subnest',
    version: '1.0.0',
    uptimeSec: Math.round(process.uptime()),
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
  });
});

// Auth endpoints
app.get('/api/auth/status', (req, res) => {
  const required = jobManager.isPasscodeRequired();
  const token = extractBearerToken(req);
  res.json({
    passcodeRequired: required,
    passcodeFromEnv: jobManager.isPasscodeFromEnv(),
    authenticated: !required || isTokenValid(token),
  });
});

app.post('/api/auth/login', (req, res) => {
  const clientIp = getClientIp(req);
  if (isLoginRateLimited(clientIp)) {
    res.status(429).json({ error: 'Too many failed passcode attempts. Try again in 15 minutes.' });
    return;
  }

  const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode : '';
  if (!jobManager.isPasscodeRequired()) {
    clearLoginFailures(clientIp);
    res.json({ token: issueSessionToken(), authenticated: true });
    return;
  }
  if (!jobManager.verifyAdminPasscode(passcode)) {
    recordLoginFailure(clientIp);
    res.status(401).json({ error: 'Invalid administrator passcode' });
    return;
  }
  clearLoginFailures(clientIp);
  res.json({ token: issueSessionToken(), authenticated: true });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractBearerToken(req);
  if (token) {
    activeSessions.delete(token);
    revokeTokenSockets(token);
  }
  res.json({ ok: true });
});

app.post('/api/auth/passcode', requireAdminAuth, (req, res) => {
  try {
    const raw = typeof req.body?.passcode === 'string' ? req.body.passcode : null;
    jobManager.setLocalAdminPasscode(raw);
    const token = raw && raw.trim() ? issueSessionToken() : null;
    revokeAllSessionsAndSockets(token);
    res.json({
      passcodeRequired: jobManager.isPasscodeRequired(),
      token,
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update passcode' });
  }
});

// Core Console APIs
app.get('/api/state', requireAdminAuth, (_req, res) => {
  res.json(jobManager.getSnapshot());
});

app.get('/api/jobs/:id', requireAdminAuth, (req, res) => {
  const job = jobManager.getJobDetail(String(req.params.id));
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  const segments = job.segments ?? [];
  res.json({
    job,
    previews: {
      srt: formatSrt(segments, job.subtitleStyle),
      vtt: formatVtt(segments, job.subtitleStyle),
      ass: formatAss(segments, job.subtitleStyle, {
        width: job.videoWidth,
        height: job.videoHeight,
      }),
      txt: formatTxt(segments),
      json: formatJson(segments, {
        fileName: job.fileName,
        model: job.model,
        language: job.language,
        durationSec: job.durationSec,
        subtitleStyle: job.subtitleStyle,
      }),
    },
  });
});

app.get('/api/jobs/:id/download/:format', requireAdminAuth, (req, res) => {
  const format = String(req.params.format) as SubtitleFormat;
  const validFormats: SubtitleFormat[] = ['srt', 'vtt', 'ass', 'txt', 'json', 'burned_mp4'];
  if (!validFormats.includes(format)) {
    res.status(400).json({ error: 'Invalid subtitle format' });
    return;
  }
  try {
    const file = jobManager.getJobOutputFilePath(String(req.params.id), format);
    if (!file) {
      res.status(404).json({ error: 'Output file not found for this job' });
      return;
    }
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFileName(file.fileName)}"`);
    const stream = fs.createReadStream(file.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(404).json({ error: 'Output file could not be read from disk' });
      } else {
        res.end();
      }
    });
    res.on('close', () => {
      stream.destroy();
    });
    stream.pipe(res);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Download failed' });
  }
});

app.post('/api/jobs/upload', requireAdminAuth, (req, res) => {
  upload.single('media')(req, res, (uploadErr) => {
    if (uploadErr) {
      res.status(400).json({
        error: uploadErr instanceof Error ? uploadErr.message : 'Media upload failed',
      });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'No audio or video file provided' });
      return;
    }

    const rawModel = typeof req.body?.model === 'string' ? req.body.model.trim() : undefined;
    const model: WhisperModelId | undefined =
      rawModel && jobManager.isValidModelId(rawModel) ? rawModel : undefined;
    const language = typeof req.body?.language === 'string' ? req.body.language.trim() : undefined;

    let requestedFormats: SubtitleFormat[] | undefined;
    if (typeof req.body?.formats === 'string') {
      try {
        const parsed = JSON.parse(req.body.formats);
        if (Array.isArray(parsed)) {
          requestedFormats = parsed;
        }
      } catch {
        requestedFormats = req.body.formats.split(',').map((s: string) => s.trim()) as SubtitleFormat[];
      }
    }

    let subtitleStyle: Partial<SubtitleStyle> | undefined;
    if (typeof req.body?.subtitleStyle === 'string' && req.body.subtitleStyle.trim()) {
      try {
        const parsed = JSON.parse(req.body.subtitleStyle);
        if (parsed && typeof parsed === 'object') {
          subtitleStyle = parsed as Partial<SubtitleStyle>;
        }
      } catch {
        // Ignore malformed optional style override
      }
    }

    const mime = (file.mimetype || '').toLowerCase();
    const ext = path.extname(file.originalname || '').toLowerCase();
    const isVideo =
      mime.startsWith('video/') ||
      ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.ts', '.mts', '.m2ts', '.flv', '.wmv', '.3gp'].includes(ext);

    try {
      const job = jobManager.enqueueJob({
        source: 'local_upload',
        senderName: 'Admin Console',
        fileName: file.originalname || file.filename,
        mediaType: isVideo ? 'video' : 'audio',
        fileSizeBytes: file.size,
        localFilePath: file.path,
        model,
        language,
        requestedFormats,
        subtitleStyle,
      });

      res.status(201).json({ job });
    } catch (err) {
      void safeRemoveFile(file.path, UPLOADS_DIR);
      const status = err instanceof QueueCapacityError ? err.statusCode : 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Unable to enqueue uploaded media',
      });
    }
  });
});

app.post('/api/jobs/:id/prioritize', requireAdminAuth, (req, res) => {
  const job = jobManager.prioritizeJob(String(req.params.id));
  if (!job) {
    res.status(404).json({ error: 'Queued job not found' });
    return;
  }
  res.json({ job });
});

app.post('/api/jobs/:id/cancel', requireAdminAuth, (req, res) => {
  const job = jobManager.cancelJob(String(req.params.id));
  if (!job) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  res.json({ job });
});

app.post('/api/jobs/:id/retry', requireAdminAuth, (req, res) => {
  const { job, error } = jobManager.retryJob(String(req.params.id), {
    model: req.body?.model,
    language: req.body?.language,
    requestedFormats: req.body?.requestedFormats,
  });
  if (!job) {
    res.status(409).json({ error: error || 'Unable to retry job' });
    return;
  }
  res.json({ job });
});

app.post('/api/jobs/:id/restyle', requireAdminAuth, async (req, res) => {
  try {
    const rawStyle =
      req.body?.subtitleStyle && typeof req.body.subtitleStyle === 'object'
        ? (req.body.subtitleStyle as Partial<SubtitleStyle>)
        : {};
    const reburnMp4 = Boolean(req.body?.reburnMp4);
    const { job, error } = await jobManager.restyleJob(
      String(req.params.id),
      rawStyle,
      reburnMp4,
    );
    if (!job) {
      res.status(409).json({ error: error || 'Unable to restyle job' });
      return;
    }
    const segments = job.segments ?? [];
    res.json({
      job,
      previews: {
        srt: formatSrt(segments, job.subtitleStyle),
        vtt: formatVtt(segments, job.subtitleStyle),
        ass: formatAss(segments, job.subtitleStyle, {
          width: job.videoWidth,
          height: job.videoHeight,
        }),
        txt: formatTxt(segments),
        json: formatJson(segments, {
          fileName: job.fileName,
          model: job.model,
          language: job.language,
          durationSec: job.durationSec,
          subtitleStyle: job.subtitleStyle,
        }),
      },
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to restyle job outputs',
    });
  }
});

app.delete('/api/jobs/:id', requireAdminAuth, async (req, res) => {
  const ok = await jobManager.deleteJob(String(req.params.id));
  if (!ok) {
    res.status(404).json({ error: 'Job not found' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/jobs/clear-history', requireAdminAuth, async (_req, res) => {
  const removed = await jobManager.clearHistory();
  res.json({ removed });
});

app.post('/api/queue/pause', requireAdminAuth, (_req, res) => {
  res.json({ settings: jobManager.pauseQueue() });
});

app.post('/api/queue/resume', requireAdminAuth, (_req, res) => {
  res.json({ settings: jobManager.resumeQueue() });
});

app.patch('/api/settings', requireAdminAuth, (req, res) => {
  const settings = jobManager.updateSettings(req.body ?? {});
  res.json({ settings });
});

app.post('/api/bot/toggle', requireAdminAuth, async (req, res) => {
  const enable = Boolean(req.body?.enabled);
  const botStatus = await jobManager.toggleBot(enable);
  res.json({ botStatus });
});

app.post('/api/models/preload', requireAdminAuth, async (req, res) => {
  const modelId = typeof req.body?.modelId === 'string' ? req.body.modelId.trim() : '';
  if (!modelId || !jobManager.isValidModelId(modelId)) {
    res.status(400).json({ error: 'Invalid or unregistered Whisper model identifier' });
    return;
  }
  try {
    const diagnostics = await jobManager.preloadModel(modelId);
    res.json({ diagnostics });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to preload Whisper model',
    });
  }
});

app.post('/api/models/custom', requireAdminAuth, (req, res) => {
  const result = jobManager.addCustomModel({
    id: typeof req.body?.id === 'string' ? req.body.id : undefined,
    label: typeof req.body?.label === 'string' ? req.body.label : undefined,
    repoId: typeof req.body?.repoId === 'string' ? req.body.repoId : undefined,
    approxSizeMb: req.body?.approxSizeMb,
    minRamGb: req.body?.minRamGb,
    dtype: req.body?.dtype,
  });
  if (!result.model) {
    res.status(400).json({ error: result.error || 'Could not register custom Whisper model' });
    return;
  }
  res.status(201).json(result);
});

app.delete('/api/models/custom/:id', requireAdminAuth, (req, res) => {
  const result = jobManager.removeCustomModel(String(req.params.id));
  if (!result.ok) {
    res.status(404).json({ error: result.error || 'Custom model not found' });
    return;
  }
  res.json(result);
});

// Clean JSON error handler for malformed API payloads and unexpected route errors
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (
    err instanceof SyntaxError &&
    typeof (err as { status?: number }).status === 'number' &&
    (err as { status?: number }).status === 400
  ) {
    res.status(400).json({ error: 'Invalid JSON request body' });
    return;
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  res.status(500).json({ error: message });
});

// HTTP + WebSocket Server Bootstrap
async function startServer(): Promise<void> {
  const httpServer = http.createServer(app);
  // Generous timeouts for large 512MB+ uploads, heavy model preloads, and long MP4 restyle requests
  httpServer.requestTimeout = 30 * 60_000;
  httpServer.headersTimeout = 65_000;
  httpServer.keepAliveTimeout = 60_000;

  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 });
  const aliveSockets = new WeakMap<WebSocket, boolean>();

  httpServer.on('upgrade', (request, socket, head) => {
    let pathname = '/';
    try {
      const hostHeader =
        typeof request.headers.host === 'string' && request.headers.host.trim()
          ? request.headers.host.trim()
          : 'localhost';
      const urlObj = new URL(request.url ?? '/', `http://${hostHeader}`);
      pathname = urlObj.pathname;
    } catch {
      socket.destroy();
      return;
    }

    if (pathname !== '/ws') {
      if (IS_PROD) {
        socket.destroy();
      }
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws) => {
    aliveSockets.set(ws, true);
    ws.on('pong', () => {
      aliveSockets.set(ws, true);
    });

    const sendInit = (token: string | null) => {
      authedClients.set(ws, token);
      ws.send(
        JSON.stringify({
          type: 'state:init',
          payload: jobManager.getSnapshot(),
        }),
      );
    };

    ws.on('close', () => {
      authedClients.delete(ws);
    });

    if (!jobManager.isPasscodeRequired()) {
      sendInit(null);
      return;
    }

    const authTimeout = setTimeout(() => {
      if (!authedClients.has(ws)) {
        ws.close(4001, 'Authentication timeout');
      }
    }, 5000);

    ws.once('message', (raw) => {
      clearTimeout(authTimeout);
      try {
        const msg = JSON.parse(String(raw)) as { type?: string; token?: string };
        if (msg.type === 'auth' && typeof msg.token === 'string' && isTokenValid(msg.token)) {
          sendInit(msg.token);
          return;
        }
      } catch {
        // Invalid frame
      }
      ws.close(4003, 'Unauthorized');
    });
  });

  // 30s WebSocket heartbeat cleans up stalled/zombie clients during multi-hour jobs
  const wsHeartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (aliveSockets.get(client) === false) {
        authedClients.delete(client);
        client.terminate();
        continue;
      }
      aliveSockets.set(client, false);
      try {
        client.ping();
      } catch {
        // Ignore broken pipe
      }
    }
  }, 30_000);
  wsHeartbeatTimer.unref();

  const MAX_WS_BUFFERED_BYTES = 4 * 1024 * 1024;
  jobManager.subscribe((event) => {
    const serialized = JSON.stringify(event);
    for (const client of authedClients.keys()) {
      if (client.readyState === WebSocket.OPEN && client.bufferedAmount < MAX_WS_BUFFERED_BYTES) {
        client.send(serialized);
      }
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API endpoint not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  await jobManager.init();

  const handleShutdown = (signalName: string) => {
    console.log(`Received ${signalName}, shutting down SubNest engine gracefully...`);
    clearInterval(wsHeartbeatTimer);
    jobManager.shutdown();
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 2500).unref();
  };

  process.once('SIGTERM', () => handleShutdown('SIGTERM'));
  process.once('SIGINT', () => handleShutdown('SIGINT'));
  process.on('unhandledRejection', (reason) => {
    const msg = reason instanceof Error ? reason.message : String(reason);
    console.error('[SubNest] Unhandled promise rejection:', msg);
    jobManager.addLog('error', 'system', `Recovered from unhandled async error: ${msg.slice(0, 240)}`);
  });

  httpServer.listen(PORT, HOST, () => {
    console.log(
      `SubNest server running on http://${HOST}:${PORT} (${process.platform}/${process.arch}, max upload ${MAX_UPLOAD_MB} MB)`,
    );
  });
}

void startServer();
