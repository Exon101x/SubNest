import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { MediaType } from '../src/shared/types.ts';

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  durationSec: number | null;
  mediaType: MediaType;
  hasVideo: boolean;
  hasAudio: boolean;
  width: number | null;
  height: number | null;
  audioCodec: string | null;
  sizeBytes: number;
}

export async function checkMediaTools(): Promise<{
  ffmpegAvailable: boolean;
  ffmpegVersion: string | null;
  ffprobeAvailable: boolean;
}> {
  let ffmpegAvailable = false;
  let ffmpegVersion: string | null = null;
  let ffprobeAvailable = false;

  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-version'], { timeout: 4000 });
    const firstLine = stdout.split('\n')[0]?.trim() ?? '';
    const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
    ffmpegAvailable = true;
    ffmpegVersion = match ? match[1] : firstLine.slice(0, 40);
  } catch {
    ffmpegAvailable = false;
  }

  try {
    await execFileAsync('ffprobe', ['-version'], { timeout: 4000 });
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
      'ffprobe',
      [
        '-v',
        'quiet',
        '-print_format',
        'json',
        '-show_format',
        '-show_streams',
        filePath,
      ],
      { timeout: 15000, maxBuffer: 2 * 1024 * 1024 },
    );

    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
      }>;
    };

    const streams = parsed.streams ?? [];
    const videoStream = streams.find((s) => s.codec_type === 'video');
    const audioStream = streams.find((s) => s.codec_type === 'audio');
    const hasVideo = Boolean(videoStream);
    const hasAudio = Boolean(audioStream);
    const rawDuration = parsed.format?.duration ? Number(parsed.format.duration) : NaN;
    const durationSec = Number.isFinite(rawDuration) && rawDuration > 0 ? Number(rawDuration.toFixed(2)) : null;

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
      audioCodec: audioStream?.codec_name?.toLowerCase() ?? null,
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
      audioCodec: null,
      sizeBytes: stat.size,
    };
  }
}

/**
 * Extracts 16kHz mono 32-bit float PCM directly from any audio or video input
 * using local FFmpeg without spawning a shell.
 */
export function extractAudioPcm16k(
  inputPath: string,
  signal?: AbortSignal,
  timeoutMs = 120_000,
  maxOutputBytes = 185 * 60 * 16_000 * 4,
): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Job canceled'));
      return;
    }

    const child = spawn(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-i',
        inputPath,
        '-vn',
        '-ac',
        '1',
        '-ar',
        '16000',
        '-f',
        'f32le',
        '-acodec',
        'pcm_f32le',
        'pipe:1',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], shell: false },
    );

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let stderrText = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      child.kill('SIGKILL');
      fail(new Error('Job canceled'));
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`FFmpeg audio extraction timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxOutputBytes) {
        child.kill('SIGKILL');
        fail(new Error('Decoded audio exceeds configured limit'));
        return;
      }
      chunks.push(chunk);
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrText += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      fail(new Error(`FFmpeg failed to start: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      cleanup();
      if (signal?.aborted) return;

      if (code !== 0) {
        settled = true;
        reject(
          new Error(
            stderrText.trim() || `FFmpeg exited with code ${code ?? 'unknown'} while extracting audio`,
          ),
        );
        return;
      }

      const fullBuffer = Buffer.concat(chunks);
      const sampleCount = Math.floor(fullBuffer.byteLength / 4);
      if (sampleCount === 0) {
        settled = true;
        reject(new Error('No audio track detected in media file'));
        return;
      }

      const aligned = new ArrayBuffer(sampleCount * 4);
      new Uint8Array(aligned).set(fullBuffer.subarray(0, sampleCount * 4));
      settled = true;
      resolve(new Float32Array(aligned));
    });
  });
}

function escapeFfmpegSubtitlePath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

/**
 * Burns a styled ASS (or fallback SRT) subtitle file directly into a video locally using FFmpeg.
 * Uses multi-threaded x264 encoding and copies AAC audio directly when compatible.
 */
export function burnSubtitlesIntoVideo(
  videoPath: string,
  subtitlePath: string,
  outputPath: string,
  durationSec: number | null,
  onProgress: (pct: number) => void,
  signal?: AbortSignal,
  timeoutMs = 300_000,
  options?: { audioCodec?: string | null },
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Job canceled'));
      return;
    }

    const resolvedSub = path.resolve(subtitlePath);
    const escapedSub = escapeFfmpegSubtitlePath(resolvedSub);
    const isAss = resolvedSub.toLowerCase().endsWith('.ass');
    const filter = isAss
      ? `ass='${escapedSub}'`
      : `subtitles='${escapedSub}':force_style='FontName=DejaVu Sans,FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2,Shadow=1,MarginV=24'`;

    const audioArgs =
      options?.audioCodec === 'aac'
        ? ['-c:a', 'copy']
        : ['-c:a', 'aac', '-b:a', '128k'];

    const child = spawn(
      'ffmpeg',
      [
        '-nostdin',
        '-y',
        '-v',
        'error',
        '-i',
        videoPath,
        '-vf',
        filter,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '23',
        '-threads',
        '0',
        ...audioArgs,
        '-movflags',
        '+faststart',
        '-progress',
        'pipe:1',
        outputPath,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'], shell: false },
    );

    let stderrText = '';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      child.kill('SIGKILL');
      fail(new Error('Job canceled'));
    };

    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      fail(new Error(`FFmpeg subtitle burn-in timed out after ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);

    signal?.addEventListener('abort', onAbort, { once: true });

    child.stdout.on('data', (chunk: Buffer) => {
      const lines = chunk.toString('utf8').split('\n');
      for (const line of lines) {
        if (line.startsWith('out_time_us=')) {
          const us = Number(line.slice('out_time_us='.length).trim());
          if (Number.isFinite(us) && durationSec && durationSec > 0) {
            const pct = Math.min(99, Math.max(1, Math.round((us / 1_000_000 / durationSec) * 100)));
            onProgress(pct);
          }
        }
      }
    });

    child.stderr.on('data', (chunk: Buffer) => {
      stderrText += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      fail(new Error(`FFmpeg burn-in failed to start: ${err.message}`));
    });

    child.on('close', (code) => {
      if (settled) return;
      cleanup();
      if (signal?.aborted) return;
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
}
