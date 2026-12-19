import type { SubtitleSegment } from '../src/shared/types.ts';

const TIMECODE_LINE_RE =
  /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3})(?:\s+.*)?$/;

function parseTimecodeSeconds(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  const parts = normalized.split(':');
  if (parts.length !== 2 && parts.length !== 3) return null;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return Math.round((m * 60 + s) * 1000) / 1000;
  }
  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return Math.round((h * 3600 + m * 60 + s) * 1000) / 1000;
}

function cleanCueText(lines: string[]): string {
  return lines
    .join('\n')
    // Strip basic WebVTT / HTML inline tags and ASS override tags
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Parses an existing SubRip (.srt) or WebVTT (.vtt) file into normalized,
 * chronologically sorted subtitle segments without running Whisper inference.
 */
export function parseSrtOrVtt(rawContent: string): SubtitleSegment[] {
  const sanitized = rawContent
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

  if (!sanitized.trim()) {
    throw new Error('Subtitle file is empty.');
  }

  const blocks = sanitized.split(/\n{2,}/);
  const segments: SubtitleSegment[] = [];

  for (const rawBlock of blocks) {
    const lines = rawBlock.split('\n').map((l) => l.trimEnd());
    const nonEmpty = lines.filter((l) => l.trim().length > 0);
    if (nonEmpty.length === 0) continue;

    const firstTrimmed = nonEmpty[0].trim();
    if (
      firstTrimmed.startsWith('WEBVTT') ||
      firstTrimmed.startsWith('NOTE') ||
      firstTrimmed.startsWith('STYLE') ||
      firstTrimmed.startsWith('REGION')
    ) {
      continue;
    }

    let timeIdx = -1;
    let match: RegExpExecArray | null = null;
    for (let i = 0; i < Math.min(2, nonEmpty.length); i += 1) {
      const m = TIMECODE_LINE_RE.exec(nonEmpty[i]);
      if (m) {
        timeIdx = i;
        match = m;
        break;
      }
    }
    if (timeIdx === -1 || !match) continue;

    const start = parseTimecodeSeconds(match[1]);
    const end = parseTimecodeSeconds(match[2]);
    if (start === null || end === null || end <= start) continue;

    const text = cleanCueText(nonEmpty.slice(timeIdx + 1));
    if (!text) continue;

    segments.push({
      index: segments.length + 1,
      start,
      end,
      text: text.slice(0, 600),
    });

    if (segments.length > 20_000) {
      throw new Error('Subtitle file exceeds maximum supported limit of 20,000 cues.');
    }
  }

  if (segments.length === 0) {
    throw new Error('No valid SRT or WebVTT subtitle cues found in file.');
  }

  segments.sort((a, b) => a.start - b.start || a.end - b.end);
  segments.forEach((seg, idx) => {
    seg.index = idx + 1;
  });

  return segments;
}
