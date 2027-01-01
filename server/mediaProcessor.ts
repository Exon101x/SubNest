import { type ChildProcess, execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  sanitizeVideoExportQuality,
  type MediaType,
  type VideoExportAspect,
  type VideoExportQuality,
} from '../src/shared/types.ts';

const execFileAsync = promisify(execFile);
const FFMPEG_BIN = process.env.FFMPEG_PATH?.trim() || 'ffmpeg';
const FFPROBE_BIN = process.env.FFPROBE_PATH?.trim() || 'ffprobe';

function forceStopChild(child: ChildProcess): void {
  try {
    if (process.platform === 'win32') {
      child.kill();
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    // Ignore already exited child process
  }
}

export interface MediaProbeResult {
  durationSec: number | null;
  mediaType: MediaType;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
  pixFmt: string | null;
  colorPrimaries: string | null;
  colorTransfer: string | null;
  colorSpace: string | null;
  colorRange: string | null;
  audioCodec: string | null;
  audioSampleRate: number | null;
  audioChannels: number | null;
  sizeBytes: number;
}

export interface PcmExtractionResult {
  pcmPath: string;
  sampleCount: number;
  durationSec: number;
  enhanced: boolean;
}

export interface ExtractPcmFileOptions {
  durationSec?: number | null;
  signal?: AbortSignal;
  maxOutputBytes?: number;
  threads?: number;
  enhanceSpeech?: boolean;
  onProgress?: (pct: number) => void;
}

export interface BurnVideoOptions {
  audioCodec?: string | null;
  audioSampleRate?: number | null;
  audioChannels?: number | null;
  width?: number | null;
  height?: number | null;
  pixFmt?: string | null;
  colorPrimaries?: string | null;
  colorTransfer?: string | null;
  colorSpace?: string | null;
  colorRange?: string | null;
  threads?: number;
  aspectRatio?: VideoExportAspect;
  quality?: VideoExportQuality;
}

function toEven(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded + 1;
}

const LANCZOS_FLAGS = 'flags=lanczos+accurate_rnd+full_chroma_int';

export function resolveExportDimensions(
  aspectRatio: VideoExportAspect | undefined,
  sourceWidth: number | null | undefined,
  sourceHeight: number | null | undefined,
): { width: number | null; height: number | null; filterPrefix: string } {
  const sw = typeof sourceWidth === 'number' && sourceWidth > 0 ? sourceWidth : 0;
  const sh = typeof sourceHeight === 'number' && sourceHeight > 0 ? sourceHeight : 0;

  if (aspectRatio === '16:9') {
    const heightTarget = Math.max(1080, sh, sw > 0 ? Math.min(2160, Math.round((sw * 9) / 16)) : 0);
    const width = toEven(Math.max(1920, sw, Math.round((heightTarget * 16) / 9)));
    const height = toEven((width * 9) / 16);
    return {
      width,
      height,
      filterPrefix: `scale=${width}:${height}:force_original_aspect_ratio=decrease:${LANCZOS_FLAGS},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0F172A,setsar=1,`,
    };
  }
  if (aspectRatio === '9:16') {
    const maxDim = Math.max(sw, sh);
    const height = toEven(Math.max(1920, sh, Math.min(3840, maxDim)));
    const width = toEven((height * 9) / 16);
    return {
      width,
      height,
      filterPrefix: `scale=${width}:${height}:force_original_aspect_ratio=decrease:${LANCZOS_FLAGS},pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#0F172A,setsar=1,`,
    };
  }
  if (aspectRatio === '1:1') {
    const side = toEven(Math.max(1080, sw, sh));
    return {
      width: side,
      height: side,
      filterPrefix: `scale=${side}:${side}:force_original_aspect_ratio=decrease:${LANCZOS_FLAGS},pad=${side}:${side}:(ow-iw)/2:(oh-ih)/2:color=#0F172A,setsar=1,`,
    };
  }
  return {
    width: sourceWidth ?? null,
    height: sourceHeight ?? null,
    filterPrefix: '',
  };
}

function sanitizeColorTag(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'unknown' || trimmed === 'reserved' || trimmed === 'unspecified') {
    return null;
  }
  return trimmed;
}

const VALID_X264_COLOR_PRIMARIES = new Set([
  'bt709',
  'bt470m',
  'bt470bg',
  'smpte170m',
  'smpte240m',
  'film',
  'bt2020',
  'smpte428',
  'smpte431',
  'smpte432',
]);
const VALID_X264_COLOR_TRANSFER = new Set([
  'bt709',
  'bt470m',
  'bt470bg',
  'smpte170m',
  'smpte240m',
  'linear',
  'log100',
  'log316',
  'iec61966-2-4',
  'bt1361e',
  'iec61966-2-1',
  'bt2020-10',
  'bt2020-12',
  'smpte2084',
  'arib-std-b67',
]);
const VALID_X264_COLOR_SPACE = new Set([
  'gbr',
  'bt709',
  'fcc',
  'bt470bg',
  'smpte170m',
  'smpte240m',
  'ycgco',
  'bt2020nc',
  'bt2020c',
  'smpte2085',
  'chroma-derived-nc',
  'chroma-derived-c',
  'ictcp',
]);

function resolveOutputPixelFormat(sourcePixFmt: string | null | undefined): {
  pixFmt: string;
  profile: string | null;
} {
  const fmt = (sourcePixFmt ?? '').trim().toLowerCase();
  const isHighDepth =
    fmt.includes('10') || fmt.includes('p010') || fmt.includes('p210') || fmt.includes('12') || fmt.includes('16');
  const is444 = fmt.includes('444');
  const is422 = !is444 && (fmt.includes('422') || fmt.includes('p210'));

  if (isHighDepth) {
    if (is444) return { pixFmt: 'yuv444p10le', profile: 'high444' };
    if (is422) return { pixFmt: 'yuv422p10le', profile: 'high422' };
    return { pixFmt: 'yuv420p10le', profile: 'high10' };
  }
  if (is444) return { pixFmt: 'yuv444p', profile: 'high444' };
  if (is422) return { pixFmt: 'yuv422p', profile: 'high422' };
  return { pixFmt: 'yuv420p', profile: null };
}

function buildColorMetadataArgs(options?: BurnVideoOptions): {
  ffmpegArgs: string[];
  x264Params: string[];
} {
  const ffmpegArgs: string[] = [];
  const x264Params: string[] = [];

  const primaries = sanitizeColorTag(options?.colorPrimaries);
  if (primaries && VALID_X264_COLOR_PRIMARIES.has(primaries)) {
    ffmpegArgs.push('-color_primaries', primaries);
    x264Params.push(`colorprim=${primaries}`);
  }

  const transfer = sanitizeColorTag(options?.colorTransfer);
  if (transfer && VALID_X264_COLOR_TRANSFER.has(transfer)) {
    ffmpegArgs.push('-color_trc', transfer);
    x264Params.push(`transfer=${transfer}`);
  }

  const space = sanitizeColorTag(options?.colorSpace);
  if (space && VALID_X264_COLOR_SPACE.has(space)) {
    ffmpegArgs.push('-colorspace', space);
    x264Params.push(`colormatrix=${space}`);
  }

  const range = sanitizeColorTag(options?.colorRange);
  if (range === 'pc' || range === 'jpeg' || range === 'full') {
    ffmpegArgs.push('-color_range', 'pc');
    x264Params.push('fullrange=on');
  } else if (range === 'tv' || range === 'mpeg' || range === 'limited') {
    ffmpegArgs.push('-color_range', 'tv');
    x264Params.push('fullrange=off');
  }

  return { ffmpegArgs, x264Params };
}

const MP4_COPY_AUDIO_CODECS = new Set(['aac', 'alac', 'mp3', 'ac3', 'eac3']);

const QUALITY_ENCODING_CONFIG: Record<
  VideoExportQuality,
  { crf: string; preset: string; timeoutScale: number }
> = {
  master: { crf: '16', preset: 'slow', timeoutScale: 3.0 },
  high: { crf: '18', preset: 'medium', timeoutScale: 2.0 },
  balanced: { crf: '23', preset: 'fast', timeoutScale: 1.3 },
  compact: { crf: '28', preset: 'veryfast', timeoutScale: 1.0 },
};

export async function checkMediaTools(): Promise<{
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  ffprobeAvailable: boolean;
}> {
  let ffmpegAvailable = false;
  let ffmpegVersion: string | null = null;
  let ffprobeAvailable = false;

  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version'], { timeout: 4000 });
    const firstLine = stdout.split('\n')[0]?.trim() ?? '';
    const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
    ffmpegAvailable = true;
    ffmpegVersion = match ? match[1] : firstLine.slice(0, 40);
  } catch {
    ffmpegAvailable = false;
  }

  try {
    await execFileAsync(FFPROBE_BIN, ['-version'], { timeout: 4000 });
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }

  return { ffmpegAvailable, ffmpegVersion, ffprobeAvailable };
}

export async function probeMedia(filePath: string, fallbackMediaType: MediaType = 'audio'): Promise<MediaProbeResult> {
  const stat = await fs.stat(filePath);
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeout: 20_000, maxBuffer: 4 * 1024 * 1024 },
    );

    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        pix_fmt?: string;
        color_primaries?: string;
        color_transfer?: string;
        color_space?: string;
        color_range?: string;
        sample_rate?: string;
        channels?: number;
        disposition?: { attached_pic?: number };
      }>;
    };

    const streams = parsed.streams ?? [];
    // Ignore album-art cover images attached to MP3/FLAC/M4A files when detecting video tracks
    const videoStream = streams.find(
      (s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1,
    );
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    const hasVideo = Boolean(videoStream);
    const hasAudio = Boolean(audioStream);
    const rawDuration = parsed.format?.duration ? Number(parsed.format.duration) : NaN;
    const durationSec = Number.isFinite(rawDuration) && rawDuration > 0 ? Number(rawDuration.toFixed(2)) : null;
    const rawSampleRate = audioStream?.sample_rate ? Number(audioStream.sample_rate) : NaN;
    const audioSampleRate =
      Number.isFinite(rawSampleRate) && rawSampleRate > 0 ? Math.round(rawSampleRate) : null;
    const audioChannels =
      typeof audioStream?.channels === 'number' && audioStream.channels > 0
        ? Math.round(audioStream.channels)
        : null;

    let mediaType: MediaType = fallbackMediaType;
    if (hasVideo) {
      mediaType = 'video';
    } else if (fallbackMediaType !== 'voice') {
      mediaType = 'audio';
    }

    return {
      durationSec,
      mediaType,
      hasVideo,
      hasAudio,
      width: typeof videoStream?.width === 'number' && videoStream.width > 0 ? videoStream.width : null,
      height: typeof videoStream?.height === 'number' && videoStream.height > 0 ? videoStream.height : null,
      pixFmt: videoStream?.pix_fmt?.toLowerCase() ?? null,
      colorPrimaries: sanitizeColorTag(videoStream?.color_primaries),
      colorTransfer: sanitizeColorTag(videoStream?.color_transfer),
      colorSpace: sanitizeColorTag(videoStream?.color_space),
      colorRange: sanitizeColorTag(videoStream?.color_range),
      audioCodec: audioStream?.codec_name?.toLowerCase() ?? null,
      audioSampleRate,
      audioChannels,
      sizeBytes: stat.size,
    };
  } catch {
    return {
      durationSec: null,
      mediaType: fallbackMediaType,
      hasVideo: fallbackMediaType === 'video',
      hasAudio: true,
      width: null,
      height: null,
      pixFmt: null,
      colorPrimaries: null,
      colorTransfer: null,
      colorSpace: null,
      colorRange: null,
      audioCodec: null,
      audioSampleRate: null,
      audioChannels: null,
      sizeBytes: stat.size,
    };
  }
}

function appendBoundedStderr(current: string, chunk: Buffer, maxChars = 4000): string {
  const combined = current + chunk.toString('utf8');
  return combined.length > maxChars ? combined.slice(-maxChars) : combined;
}

function runFfmpegPcmExtraction(
  inputPath: string,
  outputPcmPath: string,
  opts: {
    audioFilter?: string;
    durationSec?: number | null;
    maxOutputBytes: number;
    threads: number;
    signal?: AbortSignal;
    onProgress?: (pct: number) => void;
  },
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new Error('Job canceled'));
      return;
    }

    const args: string[] = [
      '-nostdin',
      '-y',
      '-v',
      'error',
      '-threads',
      String(Math.max(1, opts.threads)),
      '-i',
      inputPath,
      '-map',
      '0:a:0',
      '-vn',
      '-sn',
      '-dn',
    ];

    if (opts.audioFilter) {
      args.push('-af', opts.audioFilter);
    }

    args.push(
      '-ac',
      '1',
      '-ar',
      '16000',
      '-f',
      'f32le',
      '-acodec',
      'pcm_f32le',
      '-progress',
      'pipe:1',
      outputPcmPath,
    );

    const child = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false });

    const maxDurationSec = opts.maxOutputBytes / (16_000 * 4);
    const stallTimeoutMs = 120_000;
    const hardTimeoutMs = Math.max(
      300_000,
      Math.min(45 * 60_000, Math.round((opts.durationSec ?? 300) * 3000) + 180_000),
    );

    let stderrText = '';
    let settled = false;
    let stallTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      clearTimeout(hardTimer);
      if (stallTimer) clearTimeout(stallTimer);
      opts.signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const resetStallWatchdog = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        forceStopChild(child);
        fail(new Error('FFmpeg audio extraction stalled with no progress for 120s'));
      }, stallTimeoutMs);
    };

    const onAbort = () => {
      forceStopChild(child);
      fail(new Error('Job canceled'));
    };

    const hardTimer = setTimeout(() => {
      forceStopChild(child);
      fail(
        new Error(
          `FFmpeg audio extraction exceeded maximum wall time (${Math.round(hardTimeoutMs / 1000)}s)`,
        ),
      );
    }, hardTimeoutMs);

    resetStallWatchdog();
    opts.signal?.addEventListener('abort', onAbort, { once: true });

    let progressBuf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      resetStallWatchdog();
      progressBuf += chunk.toString('utf8');
      const lines = progressBuf.split('\n');
      progressBuf = lines.pop() ?? '';

      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const us = Number(line.slice('out_time_us='.length).trim());
          if (Number.isFinite(us) && us >= 0) {
            const outSec = us / 1_000_000;
            if (outSec > maxDurationSec + 5) {
              forceStopChild(child);
              fail(new Error('Decoded audio exceeds configured limit'));
              return;
            }
            if (opts.durationSec && opts.durationSec > 0) {
              const pct = Math.min(99, Math.max(1, Math.round((outSec / opts.durationSec) * 100)));
              opts.onProgress?.(pct);
            }
          }
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrText = appendBoundedStderr(stderrText, chunk);
    });

    child.on('error', (err) => {
      fail(new Error(`FFmpeg failed to start: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      cleanup();
      if (opts.signal?.aborted) {
        fail(new Error('Job canceled'));
        return;
      }

      if (code !== 0) {
        settled = true;
        reject(
          new Error(
            stderrText.trim() || `FFmpeg exited with code ${code ?? 'unknown'} while extracting audio`,
          ),
        );
        return;
      }

      settled = true;
      opts.onProgress?.(100);
      resolve();
    });
  });
}

/**
 * Streams 16kHz mono 32-bit float PCM directly to a disk temp file (constant O(1) Node heap)
 * with speech-conditioning filters (highpass rumble removal + lowpass hiss cut + dynamic
 * loudness normalization) to dramatically improve Whisper accuracy on noisy, quiet, or
 * multi-hour recordings. Automatically falls back to raw PCM extraction if filters fail.
 */
export async function extractAudioToPcmFile(
  inputPath: string,
  outputPcmPath: string,
  options?: ExtractPcmFileOptions,
): Promise<PcmExtractionResult> {
  const maxOutputBytes = options?.maxOutputBytes ?? 245 * 60 * 16_000 * 4;
  const threads = options?.threads ?? 2;
  const wantEnhance = options?.enhanceSpeech !== false;

  // Speech-band conditioning: removes <75Hz wind/hum & >7.6kHz hiss, lifts quiet voices gently
  const speechFilter = 'highpass=f=75,lowpass=f=7600,dynaudnorm=f=150:g=15:p=0.92:m=10';
  let enhanced = false;

  if (wantEnhance) {
    try {
      await runFfmpegPcmExtraction(inputPath, outputPcmPath, {
        audioFilter: speechFilter,
        durationSec: options?.durationSec,
        maxOutputBytes,
        threads,
        signal: options?.signal,
        onProgress: options?.onProgress,
      });
      enhanced = true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (
        options?.signal?.aborted ||
        msg === 'Job canceled' ||
        msg.includes('exceeds configured limit')
      ) {
        throw err;
      }
      // Graceful fallback to raw un-filtered PCM extraction (e.g. minimal FFmpeg build)
      await fs.unlink(outputPcmPath).catch(() => {});
      await runFfmpegPcmExtraction(inputPath, outputPcmPath, {
        durationSec: options?.durationSec,
        maxOutputBytes,
        threads,
        signal: options?.signal,
        onProgress: options?.onProgress,
      });
      enhanced = false;
    }
  } else {
    await runFfmpegPcmExtraction(inputPath, outputPcmPath, {
      durationSec: options?.durationSec,
      maxOutputBytes,
      threads,
      signal: options?.signal,
      onProgress: options?.onProgress,
    });
  }

  const stat = await fs.stat(outputPcmPath);
  if (stat.size > maxOutputBytes) {
    await fs.unlink(outputPcmPath).catch(() => {});
    throw new Error('Decoded audio exceeds configured limit');
  }

  const sampleCount = Math.floor(stat.size / 4);
  if (sampleCount === 0) {
    await fs.unlink(outputPcmPath).catch(() => {});
    throw new Error('No audio track detected in media file');
  }

  return {
    pcmPath: outputPcmPath,
    sampleCount,
    durationSec: Number((sampleCount / 16_000).toFixed(2)),
    enhanced,
  };
}

/**
 * Legacy in-memory PCM helper retained for lightweight callers.
 */
export async function extractAudioPcm16k(
  inputPath: string,
  signal?: AbortSignal,
  _timeoutMs = 120_000,
  maxOutputBytes = 185 * 60 * 16_000 * 4,
): Promise<Float32Array> {
  const tmpPath = `${inputPath}.tmp_${Date.now()}.pcm`;
  try {
    const res = await extractAudioToPcmFile(inputPath, tmpPath, {
      signal,
      maxOutputBytes,
      enhanceSpeech: true,
    });
    const raw = await fs.readFile(tmpPath);
    const aligned = new ArrayBuffer(res.sampleCount * 4);
    new Uint8Array(aligned).set(raw.subarray(0, res.sampleCount * 4));
    return new Float32Array(aligned);
  } finally {
    await fs.unlink(tmpPath).catch(() => {});
  }
}

/**
 * Burns a styled ASS (or fallback SRT) subtitle file directly into a video locally using FFmpeg.
 * Optimized for heavy/long videos with adaptive x264 presets, thread budgeting, universal yuv420p
 * output, stall-aware watchdogs, and atomic output finalization.
 */
export async function burnSubtitlesIntoVideo(
  videoPath: string,
  subtitlePath: string,
  outputPath: string,
  durationSec: number | null,
  onProgress: (pct: number) => void,
  signal?: AbortSignal,
  timeoutMs?: number,
  options?: BurnVideoOptions,
): Promise<void> {
  const tmpOutPath = `${outputPath}.${process.pid}.part.mp4`;
  const resolvedSub = path.resolve(subtitlePath);
  const resolvedVideo = path.resolve(videoPath);
  const resolvedOut = path.resolve(outputPath);
  const resolvedTmpOut = path.resolve(tmpOutPath);
  const isAss = resolvedSub.toLowerCase().endsWith('.ass');
  const stageDir = path.dirname(resolvedTmpOut);
  const stagedSubName = `.subnest_burn_${process.pid}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}${isAss ? '.ass' : '.srt'}`;
  const stagedSubPath = path.join(stageDir, stagedSubName);

  try {
    await fs.copyFile(resolvedSub, stagedSubPath);

    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Job canceled'));
        return;
      }

      const subFilter = isAss
        ? `ass='${stagedSubName}'`
        : `subtitles='${stagedSubName}':force_style='FontName=Noto Sans,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=24'`;

      const { filterPrefix } = resolveExportDimensions(
        options?.aspectRatio,
        options?.width,
        options?.height,
      );
      const filter = `${filterPrefix}${subFilter}`;

      const sourceAudioCodec = (options?.audioCodec ?? '').toLowerCase();
      const audioArgs = MP4_COPY_AUDIO_CODECS.has(sourceAudioCodec)
        ? ['-c:a', 'copy']
        : [
            '-c:a',
            'aac',
            '-b:a',
            '256k',
            ...(typeof options?.audioSampleRate === 'number' && options.audioSampleRate > 0
              ? ['-ar', String(options.audioSampleRate)]
              : []),
            ...(typeof options?.audioChannels === 'number' && options.audioChannels > 0
              ? ['-ac', String(options.audioChannels)]
              : []),
          ];

      const qualityKey = sanitizeVideoExportQuality(options?.quality);
      const { crf, preset: x264Preset, timeoutScale } = QUALITY_ENCODING_CONFIG[qualityKey];
      const { pixFmt, profile } = resolveOutputPixelFormat(options?.pixFmt);
      const { ffmpegArgs: colorArgs, x264Params } = buildColorMetadataArgs(options);
      const threads = Math.max(1, options?.threads ?? 2);
      const isUltraHd = (options?.width ?? 0) > 1920 || (options?.height ?? 0) > 1080;
      const resFactor = isUltraHd ? 1.8 : 1.0;

      // Duration-scaled ceiling (up to 4 hours for master/4K encodes) + 180s stall watchdog
      const effectiveHardTimeoutMs =
        typeof timeoutMs === 'number' && timeoutMs > 0
          ? timeoutMs
          : Math.max(
              300_000,
              Math.min(
                4 * 60 * 60_000,
                Math.round((durationSec ?? 120) * 8000 * timeoutScale * resFactor) + 240_000,
              ),
            );
      const stallTimeoutMs = 180_000;

      const ffmpegArgs: string[] = [
        '-nostdin',
        '-y',
        '-v',
        'error',
        '-i',
        resolvedVideo,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        filter,
        '-c:v',
        'libx264',
        '-preset',
        x264Preset,
        '-crf',
        crf,
        '-pix_fmt',
        pixFmt,
      ];

      if (profile) {
        ffmpegArgs.push('-profile:v', profile);
      }
      if (colorArgs.length > 0) {
        ffmpegArgs.push(...colorArgs);
      }
      if (x264Params.length > 0) {
        ffmpegArgs.push('-x264-params', x264Params.join(':'));
      }

      ffmpegArgs.push(
        '-threads',
        String(threads),
        '-max_muxing_queue_size',
        '2048',
        ...audioArgs,
        '-movflags',
        '+faststart',
        '-progress',
        'pipe:1',
        resolvedTmpOut,
      );

      const child = spawn(FFMPEG_BIN, ffmpegArgs, {
        cwd: stageDir,
        stdio: ['ignore', 'pipe', 'pipe'],
        shell: false,
      });

      let stderrText = '';
      let settled = false;
      let stallTimer: ReturnType<typeof setTimeout> | null = null;
      let lastPctEmitted = -1;

      const cleanup = () => {
        clearTimeout(hardTimer);
        if (stallTimer) clearTimeout(stallTimer);
        signal?.removeEventListener('abort', onAbort);
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const resetStallWatchdog = () => {
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          forceStopChild(child);
          fail(new Error('FFmpeg subtitle burn-in stalled with no progress for 180s'));
        }, stallTimeoutMs);
      };

      const onAbort = () => {
        forceStopChild(child);
        fail(new Error('Job canceled'));
      };

      const hardTimer = setTimeout(() => {
        forceStopChild(child);
        fail(
          new Error(
            `FFmpeg subtitle burn-in timed out after ${Math.round(effectiveHardTimeoutMs / 1000)}s`,
          ),
        );
      }, effectiveHardTimeoutMs);

      resetStallWatchdog();
      signal?.addEventListener('abort', onAbort, { once: true });

      let progressBuf = '';
      child.stdout.on('data', (chunk: Buffer) => {
        if (settled) return;
        resetStallWatchdog();
        progressBuf += chunk.toString('utf8');
        const lines = progressBuf.split('\n');
        progressBuf = lines.pop() ?? '';

        for (const line of lines) {
          if (line.startsWith('out_time_us=')) {
            const us = Number(line.slice('out_time_us='.length).trim());
            if (Number.isFinite(us) && durationSec && durationSec > 0) {
              const pct = Math.min(99, Math.max(1, Math.round((us / 1_000_000 / durationSec) * 100)));
              if (pct !== lastPctEmitted) {
                lastPctEmitted = pct;
                onProgress(pct);
              }
            }
          }
        }
      });

      child.stderr.on('data', (chunk: Buffer) => {
        stderrText = appendBoundedStderr(stderrText, chunk);
      });

      child.on('error', (err) => {
        fail(new Error(`FFmpeg burn-in failed to start: ${err.message}`));
      });

      child.on('close', (code) => {
        if (settled) return;
        cleanup();
        if (signal?.aborted) {
          fail(new Error('Job canceled'));
          return;
        }
        if (code !== 0) {
          settled = true;
          reject(new Error(stderrText.trim() || `FFmpeg burn-in exited with code ${code}`));
          return;
        }
        settled = true;
        onProgress(100);
        resolve();
      });
    });

    await fs.rename(resolvedTmpOut, resolvedOut);
  } catch (err) {
    await fs.unlink(resolvedTmpOut).catch(() => {});
    throw err;
  } finally {
    await fs.unlink(stagedSubPath).catch(() => {});
  }
}
