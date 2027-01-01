import type { SubtitleAlignment, SubtitleSegment, SubtitleStyle } from '../src/shared/types.ts';
import {
  DEFAULT_SUBTITLE_STYLE,
  hexToAssColor,
  hexToRgba,
  sanitizeSubtitleStyle,
  visualCharLength,
  wrapSubtitleLines,
} from '../src/shared/subtitleStyles.ts';

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

function pad3(n: number): string {
  return String(Math.floor(n)).padStart(3, '0');
}

export function formatTimestamp(seconds: number, separator: ',' | '.'): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const hours = Math.floor(totalMs / 3_600_000);
  const minutes = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}${separator}${pad3(ms)}`;
}

export function formatAssTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(safe * 100);
  const hours = Math.floor(totalCs / 360_000);
  const minutes = Math.floor((totalCs % 360_000) / 6_000);
  const secs = Math.floor((totalCs % 6_000) / 100);
  const cs = totalCs % 100;
  return `${hours}:${pad2(minutes)}:${pad2(secs)}.${pad2(cs)}`;
}

const KNOWN_HALLUCINATION_PATTERNS: ReadonlyArray<RegExp> = [
  /^\[?(blank[_\s-]?audio|silence|music|applause|laughter|inaudible|no speech|crosstalk)\]?$/i,
  /^\(?thank you( very much)? for watching\.?!?\)?$/i,
  /^thanks for watching\.?!?$/i,
  /^please subscribe( to (my|our|the) channel)?\.?!?$/i,
  /^subtitles by\b.*$/i,
  /^transcribed by\b.*$/i,
  /^caption(s|ed|ing) by\b.*$/i,
  /amara\.org/i,
  /^[.\s,!?…\-–—♪♫★☆]+$/,
];

function normalizeForComparison(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Removes duplicated leading words when two consecutive Whisper windows overlap
 * across continuous speech (e.g. prev ends with "and then we went", cur starts with "then we went home").
 */
function stripBoundaryWordOverlap(prevText: string, curText: string): string {
  const prevWords = prevText.split(/\s+/).filter(Boolean);
  const curWords = curText.split(/\s+/).filter(Boolean);
  if (prevWords.length === 0 || curWords.length === 0) return curText;

  const maxCheck = Math.min(8, prevWords.length, curWords.length);
  for (let len = maxCheck; len >= 2; len--) {
    let matched = true;
    for (let i = 0; i < len; i++) {
      const a = normalizeForComparison(prevWords[prevWords.length - len + i]);
      const b = normalizeForComparison(curWords[i]);
      if (!a || a !== b) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return curWords.slice(len).join(' ').trim();
    }
  }
  return curText;
}

const PURE_FILLER_RE = /^(?:um+|uh+|er+|ah+|hmm+|eh+|mm+|hm+)$/i;

function isLikelyHallucination(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (KNOWN_HALLUCINATION_PATTERNS.some((rx) => rx.test(trimmed))) {
    return true;
  }

  // Detect single-character / elongated token loops (e.g. "Mmmmm...", "Eeeeee", "あああああ...")
  if (/(.)\1{5,}/u.test(trimmed)) {
    return true;
  }
  const compact = trimmed.replace(/[\s\p{P}\p{S}]+/gu, '');
  if (compact.length >= 12) {
    const uniqueChars = new Set(compact.toLowerCase());
    if (uniqueChars.size <= 2) return true;
  }

  // Detect single-character / short-token stuttering loops (e.g. "you you you you you")
  const tokens = normalizeForComparison(trimmed).split(/\s+/).filter(Boolean);
  if (tokens.length >= 4) {
    const unique = new Set(tokens);
    if (unique.size === 1) return true;
    if (tokens.length >= 6 && unique.size <= 2) return true;
  }

  // Detect repeated non-speech hum/filler loops (e.g. "mm mm", "um um")
  if (tokens.length >= 2 && tokens.every((t) => PURE_FILLER_RE.test(t))) {
    return true;
  }

  return false;
}

function collapseDegenerateRepetitions(text: string): string {
  const bounded = text.length > 2000 ? text.slice(0, 2000) : text;
  let out = bounded
    // Collapse extreme character elongation (e.g. "Mmmmmmmm" -> "M")
    .replace(/([\p{L}\p{N}])\1{5,}/gu, '$1')
    // Collapse 3+ consecutive repeats of the same 1-5 word phrase, preserving Unicode combining marks
    .replace(
      /([\p{L}\p{M}\p{N}']+(?:\s+[\p{L}\p{M}\p{N}']+){0,4}[.,!?;:।॥؟]*)(?:\s+\1){2,}/giu,
      '$1',
    )
    .replace(/\s+/g, ' ')
    .trim();

  // Secondary check: if a short sentence repeats back-to-back 3+ times across the cue, keep it once
  const sentences = out
    .split(/(?<=[.!?।॥。！？؟])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length >= 3) {
    const deduped: string[] = [];
    for (const s of sentences) {
      const norm = normalizeForComparison(s);
      const prevNorm = deduped.length > 0 ? normalizeForComparison(deduped[deduped.length - 1]) : '';
      if (norm && norm === prevNorm) continue;
      deduped.push(s);
    }
    out = deduped.join(' ').trim();
  }

  return out;
}

function splitLongCueText(text: string, maxCueChars: number): string[] {
  if (visualCharLength(text) <= maxCueChars) return [text];

  const words = text.split(' ');
  if (words.length <= 2) return [text];

  const parts: string[] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const wordLen = visualCharLength(word);
    const nextLen = currentLen === 0 ? wordLen : currentLen + 1 + wordLen;

    const strongBreak =
      current.length >= 3 &&
      currentLen >= Math.round(maxCueChars * 0.55) &&
      /[.!?।॥。！？؟]$/.test(current[current.length - 1]);

    const clauseBreak =
      current.length >= 4 &&
      currentLen >= Math.round(maxCueChars * 0.68) &&
      /[,;:،؛、]$/.test(current[current.length - 1]);

    if (current.length > 0 && (nextLen > maxCueChars || strongBreak || clauseBreak)) {
      parts.push(current.join(' '));
      current = [word];
      currentLen = wordLen;
    } else {
      current.push(word);
      currentLen = nextLen;
    }
  }

  if (current.length > 0) {
    // Avoid tiny 1-2 word trailing cue fragments by merging if short
    const lastText = current.join(' ');
    if (
      parts.length > 0 &&
      current.length <= 2 &&
      visualCharLength(parts[parts.length - 1]) + 1 + visualCharLength(lastText) <= maxCueChars + 10
    ) {
      parts[parts.length - 1] = `${parts[parts.length - 1]} ${lastText}`;
    } else {
      parts.push(lastText);
    }
  }

  return parts;
}

export interface CueOptimizationOptions {
  maxCharsPerLine?: number;
  maxLines?: 1 | 2 | 3;
  maxCueDurationSec?: number;
  minCueDurationSec?: number;
  targetMaxCps?: number;
}

/**
 * Cleans raw Whisper chunks: filters silence hallucinations and repeated token loops,
 * deduplicates and stitches overlapping window-edge cues (Unicode-safe), splits overly long
 * cues across natural clause boundaries, enforces comfortable reading speed (CPS), and closes
 * sub-120ms flicker gaps.
 */
export function normalizeSegments(
  rawChunks: Array<{ text?: string; timestamp?: [number | null, number | null] }>,
  fallbackDurationSec: number | null,
  options?: CueOptimizationOptions,
): SubtitleSegment[] {
  const maxCharsPerLine = options?.maxCharsPerLine ?? DEFAULT_SUBTITLE_STYLE.maxCharsPerLine;
  const maxLines = options?.maxLines ?? DEFAULT_SUBTITLE_STYLE.maxLines;
  const maxCueChars = Math.max(36, maxCharsPerLine * maxLines);
  const maxCueDuration = options?.maxCueDurationSec ?? 6.5;
  const minCueDuration = options?.minCueDurationSec ?? 0.8;
  const targetMaxCps = options?.targetMaxCps ?? 22;

  const cleanedRaw: Array<{ start: number; end: number; text: string }> = [];
  let cursor = 0;

  for (const chunk of rawChunks) {
    const rawTrimmed = (chunk.text ?? '').replace(/\s+/g, ' ').trim();
    if (!rawTrimmed || isLikelyHallucination(rawTrimmed)) continue;

    let collapsed = collapseDegenerateRepetitions(rawTrimmed);
    if (!collapsed || isLikelyHallucination(collapsed)) continue;

    const rawStart = chunk.timestamp?.[0];
    const rawEnd = chunk.timestamp?.[1];

    const start =
      typeof rawStart === 'number' && Number.isFinite(rawStart)
        ? Math.max(0, rawStart)
        : cursor;

    let end: number;
    if (typeof rawEnd === 'number' && Number.isFinite(rawEnd) && rawEnd > start) {
      end = rawEnd;
    } else if (fallbackDurationSec && fallbackDurationSec > start) {
      end = Math.min(fallbackDurationSec, start + Math.max(1.6, visualCharLength(collapsed) / 15));
    } else {
      end = start + Math.max(1.5, Math.min(maxCueDuration, collapsed.split(' ').length * 0.42));
    }

    // Suppress exact or overlapping boundary duplicate cues on word boundaries (avoid substring bugs like "know".endsWith("no"))
    const prev = cleanedRaw[cleanedRaw.length - 1];
    if (prev && start - prev.end < 1.5) {
      const prevNorm = normalizeForComparison(prev.text);
      const curNorm = normalizeForComparison(collapsed);
      if (prevNorm && curNorm) {
        if (prevNorm === curNorm || (start < prev.end + 0.5 && prevNorm.endsWith(` ${curNorm}`))) {
          prev.end = Math.max(prev.end, end);
          cursor = prev.end;
          continue;
        }
        if (
          start < prev.end + 0.5 &&
          curNorm.startsWith(`${prevNorm} `) &&
          curNorm.length > prevNorm.length
        ) {
          prev.text = collapsed;
          prev.end = Math.max(prev.end, end);
          cursor = prev.end;
          continue;
        }
        if (start < prev.end + 0.35) {
          const trimmed = stripBoundaryWordOverlap(prev.text, collapsed);
          if (!trimmed || isLikelyHallucination(trimmed)) {
            prev.end = Math.max(prev.end, end);
            cursor = prev.end;
            continue;
          }
          collapsed = trimmed;
        }
      }
    }

    cursor = Math.max(cursor, end);
    cleanedRaw.push({ start, end, text: collapsed });
  }

  // Split overly long or overly slow/dense cues proportionally across clause boundaries
  const splitList: Array<{ start: number; end: number; text: string }> = [];
  for (const item of cleanedRaw) {
    const duration = Math.max(0.2, item.end - item.start);
    const visualLen = visualCharLength(item.text);
    const needsSplit = visualLen > maxCueChars || duration > maxCueDuration + 0.75;
    if (!needsSplit) {
      splitList.push(item);
      continue;
    }

    const effectiveCap =
      visualLen > maxCueChars
        ? maxCueChars
        : Math.max(28, Math.ceil(visualLen / Math.ceil(duration / maxCueDuration)));

    const pieces = splitLongCueText(item.text, effectiveCap);
    if (pieces.length <= 1) {
      splitList.push(item);
      continue;
    }

    const totalWeight = pieces.reduce((acc, p) => acc + Math.max(1, visualCharLength(p)), 0);
    let pieceCursor = item.start;

    for (let i = 0; i < pieces.length; i++) {
      const p = pieces[i];
      const frac = Math.max(1, visualCharLength(p)) / totalWeight;
      const pieceEnd =
        i === pieces.length - 1 ? item.end : Math.min(item.end, pieceCursor + duration * frac);
      splitList.push({
        start: pieceCursor,
        end: Math.max(pieceCursor + 0.35, pieceEnd),
        text: p,
      });
      pieceCursor = pieceEnd;
    }
  }

  // Pace reading speed (CPS), enforce min duration, smooth <120ms micro-gaps, prevent overlaps
  const finalSegments: SubtitleSegment[] = [];
  const ceiling = fallbackDurationSec && fallbackDurationSec > 0 ? fallbackDurationSec : null;

  for (let i = 0; i < splitList.length; i++) {
    const cur = splitList[i];
    const next = splitList[i + 1];

    let start = cur.start;
    let end = cur.end;

    if (finalSegments.length > 0) {
      const prev = finalSegments[finalSegments.length - 1];
      if (start < prev.end) {
        start = prev.end;
      } else if (start - prev.end > 0 && start - prev.end <= 0.12) {
        // Snap tiny inter-cue flicker gaps seamlessly
        prev.end = Number(start.toFixed(3));
      }
    }

    const idealMin = Math.max(minCueDuration, visualCharLength(cur.text) / targetMaxCps);
    const nextBound = next ? Math.max(start + 0.15, next.start - 0.04) : null;
    let maxAllowedEnd =
      nextBound !== null ? nextBound : ceiling !== null ? ceiling : end + 1.5;
    if (ceiling !== null) {
      maxAllowedEnd = Math.min(maxAllowedEnd, ceiling);
    }

    if (end - start < idealMin) {
      end = Math.min(Math.max(end, maxAllowedEnd), start + idealMin);
    }
    if (end - start > maxCueDuration) {
      end = start + maxCueDuration;
    }
    if (nextBound !== null && end > nextBound) {
      end = nextBound;
    }
    if (ceiling !== null) {
      if (start >= ceiling) {
        start = Math.max(finalSegments[finalSegments.length - 1]?.end ?? 0, ceiling - 0.5);
      }
      end = Math.min(ceiling, end);
    }
    if (end <= start + 0.15) {
      const fallbackEnd = start + 0.5;
      end =
        ceiling !== null
          ? Math.min(ceiling, nextBound !== null ? Math.min(nextBound, fallbackEnd) : fallbackEnd)
          : nextBound !== null
            ? Math.min(nextBound, fallbackEnd)
            : fallbackEnd;
      if (end <= start) {
        // Skip impossible zero-length cue past ceiling
        continue;
      }
    }

    finalSegments.push({
      index: finalSegments.length + 1,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text: cur.text,
    });
  }

  return finalSegments;
}

function getWrappedLines(text: string, style: SubtitleStyle): string[] {
  const lines = wrapSubtitleLines(text, style.maxCharsPerLine, style.maxLines, style.uppercase);
  return lines.length > 0 ? lines : [text];
}

export function formatSrt(segments: SubtitleSegment[], style?: SubtitleStyle): string {
  const safeStyle = sanitizeSubtitleStyle(style);
  if (segments.length === 0) {
    return '1\n00:00:00,000 --> 00:00:02,000\n[No speech detected]\n';
  }
  return (
    segments
      .map((seg, idx) => {
        const wrapped = getWrappedLines(seg.text, safeStyle).join('\n');
        return `${idx + 1}\n${formatTimestamp(seg.start, ',')} --> ${formatTimestamp(seg.end, ',')}\n${wrapped}`;
      })
      .join('\n\n') + '\n'
  );
}

function alignmentToVttCueSettings(alignment: SubtitleAlignment, marginV: number): string {
  const col = ((alignment - 1) % 3) as 0 | 1 | 2; // 0=left, 1=center, 2=right
  const row = Math.floor((alignment - 1) / 3) as 0 | 1 | 2; // 0=bottom, 1=middle, 2=top

  const align = col === 0 ? 'start' : col === 2 ? 'end' : 'center';
  const position = col === 0 ? '10%' : col === 2 ? '90%' : '50%';

  const vPct = Math.min(25, Math.max(4, Math.round((marginV / 1080) * 100) + 4));
  const line =
    row === 2 ? `${vPct}%` : row === 1 ? '50%' : `${Math.max(70, 100 - vPct)}%`;

  return `align:${align} position:${position} line:${line}`;
}

export function formatVtt(segments: SubtitleSegment[], style?: SubtitleStyle): string {
  const s = sanitizeSubtitleStyle(style);
  const bgCss =
    s.backgroundMode === 'box'
      ? hexToRgba(s.backgroundColor, s.backgroundOpacity)
      : 'transparent';
  const shadowCss =
    s.outlineWidth > 0 || s.shadowDepth > 0
      ? `0 ${Math.max(1, s.shadowDepth)}px ${Math.max(2, s.outlineWidth * 2)}px ${s.outlineColor}`
      : 'none';

  const styleBlock = [
    'STYLE',
    '::cue {',
    `  font-family: "${s.fontFamily}", sans-serif;`,
    `  font-size: ${s.fontSize}px;`,
    `  font-weight: ${s.bold ? '700' : '400'};`,
    `  font-style: ${s.italic ? 'italic' : 'normal'};`,
    `  color: ${s.textColor};`,
    `  background-color: ${bgCss};`,
    `  text-shadow: ${shadowCss};`,
    '}',
  ].join('\n');

  if (segments.length === 0) {
    return `WEBVTT\n\n${styleBlock}\n\n00:00:00.000 --> 00:00:02.000\n[No speech detected]\n`;
  }

  const cueSettings = alignmentToVttCueSettings(s.alignment, s.marginV);
  const body = segments
    .map((seg) => {
      const wrapped = getWrappedLines(seg.text, s).join('\n');
      return `${formatTimestamp(seg.start, '.')} --> ${formatTimestamp(seg.end, '.')} ${cueSettings}\n${wrapped}`;
    })
    .join('\n\n');

  return `WEBVTT\n\n${styleBlock}\n\n${body}\n`;
}

function escapeAssDialogueText(text: string): string {
  return text
    .replace(/\r?\n/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}');
}

function buildKaraokeDialogueLines(
  wrappedLines: string[],
  durationSec: number,
): string {
  const totalCs = Math.max(10, Math.round(Math.max(0.1, durationSec) * 100));
  const tokenizedLines = wrappedLines.map((line) => line.split(/\s+/).filter(Boolean));
  const allWords = tokenizedLines.flat();
  if (allWords.length === 0) return '';

  const totalWeight = allWords.reduce((sum, w) => sum + Math.max(2, visualCharLength(w)), 0);
  let remainingCs = totalCs;
  let globalIdx = 0;

  return tokenizedLines
    .map((words) =>
      words
        .map((word) => {
          globalIdx += 1;
          const isLast = globalIdx === allWords.length;
          const share = isLast
            ? Math.max(1, remainingCs)
            : Math.max(1, Math.round((Math.max(2, visualCharLength(word)) / totalWeight) * totalCs));
          const cs = isLast ? share : Math.min(Math.max(1, remainingCs - (allWords.length - globalIdx)), share);
          remainingCs -= cs;
          return `{\\kf${cs}}${escapeAssDialogueText(word)}`;
        })
        .join(' '),
    )
    .join('\\N');
}

function watermarkPositionToAlignment(pos: SubtitleStyle['watermarkPosition']): number {
  switch (pos) {
    case 'tl':
      return 7;
    case 'bl':
      return 1;
    case 'br':
      return 3;
    case 'tr':
    default:
      return 9;
  }
}

type AssScriptSpec = {
  styleName: string;
  fontFamily: string;
  rtl: boolean;
  regex: RegExp;
};

// Order checked per cue; font families match Noto Sans / Unifont packages installed for libass
const ASS_SCRIPT_SPECS: ReadonlyArray<AssScriptSpec> = [
  { styleName: 'Script_Deva', fontFamily: 'Noto Sans Devanagari', rtl: false, regex: /[\u0900-\u097F]/g },
  { styleName: 'Script_Arab', fontFamily: 'Noto Sans Arabic', rtl: true, regex: /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g },
  { styleName: 'Script_Beng', fontFamily: 'Noto Sans Bengali', rtl: false, regex: /[\u0980-\u09FF]/g },
  { styleName: 'Script_Guru', fontFamily: 'Noto Sans Gurmukhi', rtl: false, regex: /[\u0A00-\u0A7F]/g },
  { styleName: 'Script_Gujr', fontFamily: 'Noto Sans Gujarati', rtl: false, regex: /[\u0A80-\u0AFF]/g },
  { styleName: 'Script_Taml', fontFamily: 'Noto Sans Tamil', rtl: false, regex: /[\u0B80-\u0BFF]/g },
  { styleName: 'Script_Telu', fontFamily: 'Noto Sans Telugu', rtl: false, regex: /[\u0C00-\u0C7F]/g },
  { styleName: 'Script_Knda', fontFamily: 'Noto Sans Kannada', rtl: false, regex: /[\u0C80-\u0CFF]/g },
  { styleName: 'Script_Mlym', fontFamily: 'Noto Sans Malayalam', rtl: false, regex: /[\u0D00-\u0D7F]/g },
  { styleName: 'Script_Thai', fontFamily: 'Noto Sans Thai', rtl: false, regex: /[\u0E00-\u0E7F]/g },
  { styleName: 'Script_Hebr', fontFamily: 'Noto Sans Hebrew', rtl: true, regex: /[\u0590-\u05FF]/g },
  { styleName: 'Script_Cjk', fontFamily: 'Unifont', rtl: false, regex: /[\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF]/g },
];

function detectCueAssScript(text: string): AssScriptSpec | null {
  let bestSpec: AssScriptSpec | null = null;
  let bestCount = 0;
  for (const spec of ASS_SCRIPT_SPECS) {
    spec.regex.lastIndex = 0;
    const matches = text.match(spec.regex);
    const count = matches ? matches.length : 0;
    if (count > bestCount) {
      bestCount = count;
      bestSpec = spec;
    }
  }
  return bestCount > 0 ? bestSpec : null;
}

function wrapRtlIfNeeded(line: string, rtl: boolean): string {
  if (!rtl) return line;
  // RLE ... PDF ensures trailing punctuation stays on the left side in FriBidi/libass
  return `\u202B${line}\u202C`;
}

export function formatAss(
  segments: SubtitleSegment[],
  style?: SubtitleStyle,
  resolution?: { width?: number | null; height?: number | null },
): string {
  const s = sanitizeSubtitleStyle(style);
  const playResX =
    resolution?.width && resolution.width >= 320 ? Math.round(resolution.width) : 1920;
  const playResY =
    resolution?.height && resolution.height >= 240 ? Math.round(resolution.height) : 1080;

  // Scale studio font size (designed around 1080p reference height) cleanly to actual PlayResY
  const scaleFactor = Math.min(2.2, Math.max(0.45, playResY / 540));
  const assFontSize = Math.max(16, Math.round(s.fontSize * scaleFactor));
  const assOutline =
    s.backgroundMode === 'box'
      ? Math.max(6, Math.round(8 * (playResY / 1080)))
      : Number((s.outlineWidth * (playResY / 720)).toFixed(1));
  const assShadow =
    s.backgroundMode === 'box'
      ? 0
      : Number((s.shadowDepth * (playResY / 720)).toFixed(1));

  const isKaraoke = s.highlightMode === 'karaoke';
  // In ASS karaoke (\kf), SecondaryColour renders before sweep and PrimaryColour fills as highlighted
  const primaryColour = isKaraoke
    ? hexToAssColor(s.highlightColor ?? '#FDE047', 100)
    : hexToAssColor(s.textColor, 100);
  const secondaryColour = isKaraoke ? hexToAssColor(s.textColor, 100) : primaryColour;
  // In ASS BorderStyle=3 (opaque box), OutlineColour paints the box fill and BackColour is shadow
  const outlineColour =
    s.backgroundMode === 'box'
      ? hexToAssColor(s.backgroundColor, s.backgroundOpacity)
      : hexToAssColor(s.outlineColor, 100);
  const backColour =
    s.backgroundMode === 'box'
      ? hexToAssColor(s.backgroundColor, s.backgroundOpacity)
      : hexToAssColor(s.outlineColor, 72);

  const borderStyle = s.backgroundMode === 'box' ? 3 : 1;
  const boldFlag = s.bold ? -1 : 0;
  const italicFlag = s.italic ? -1 : 0;
  const marginV = Math.round(s.marginV * (playResY / 1080));
  const marginH = Math.round(s.marginH * (playResX / 1920));

  const staticTextColour = hexToAssColor(s.textColor, 100);
  const makeStyleLine = (styleName: string, fontFamily: string, forceStaticColor = false) =>
    `Style: ${styleName},${fontFamily},${assFontSize},${forceStaticColor ? staticTextColour : primaryColour},${forceStaticColor ? staticTextColour : secondaryColour},${outlineColour},${backColour},${boldFlag},${italicFlag},0,0,100,100,0,0,${borderStyle},${assOutline},${assShadow},${s.alignment},${marginH},${marginH},${marginV},1`;

  const styles = [makeStyleLine('Default', s.fontFamily)];
  const addedScriptStyles = new Map<string, AssScriptSpec>();

  for (const seg of segments) {
    const spec = detectCueAssScript(seg.text);
    if (spec && !addedScriptStyles.has(spec.styleName)) {
      addedScriptStyles.set(spec.styleName, spec);
      // RTL cues skip \kf tags to keep ligatures intact, so keep their base textColor
      styles.push(makeStyleLine(spec.styleName, spec.fontFamily, isKaraoke && spec.rtl));
    }
  }

  const watermarkText = (s.watermarkText ?? '').trim();
  if (watermarkText) {
    const wmSize = Math.max(14, Math.round(assFontSize * 0.56));
    const wmOpacity = s.watermarkOpacity ?? 65;
    const wmPrimary = hexToAssColor('#FFFFFF', wmOpacity);
    const wmOutline = hexToAssColor('#000000', Math.round(wmOpacity * 0.72));
    const wmAlign = watermarkPositionToAlignment(s.watermarkPosition);
    const wmMarginV = Math.max(16, Math.round(28 * (playResY / 1080)));
    const wmMarginH = Math.max(18, Math.round(32 * (playResX / 1920)));
    const wmSpec = detectCueAssScript(watermarkText);
    const wmFont = wmSpec ? wmSpec.fontFamily : s.fontFamily;
    styles.push(
      `Style: Watermark,${wmFont},${wmSize},${wmPrimary},${wmPrimary},${wmOutline},${wmOutline},-1,0,0,0,100,100,0,0,1,1.5,1,${wmAlign},${wmMarginH},${wmMarginH},${wmMarginV},1`,
    );
  }

  const header = [
    '[Script Info]',
    'Title: SubNest Generated Subtitles',
    'ScriptType: v4.00+',
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    ...styles,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events =
    segments.length === 0
      ? ['Dialogue: 0,0:00:00.00,0:00:02.00,Default,,0,0,0,,[No speech detected]']
      : segments.map((seg) => {
          const spec = detectCueAssScript(seg.text);
          const styleName = spec ? spec.styleName : 'Default';
          const isRtl = Boolean(spec?.rtl);
          const wrapped = getWrappedLines(seg.text, s).map((line) => wrapRtlIfNeeded(line, isRtl));
          const payload =
            isKaraoke && !isRtl
              ? buildKaraokeDialogueLines(wrapped, Math.max(0.1, seg.end - seg.start))
              : wrapped.map(escapeAssDialogueText).join('\\N');
          return `Dialogue: 0,${formatAssTimestamp(seg.start)},${formatAssTimestamp(seg.end)},${styleName},,0,0,0,,${payload}`;
        });

  if (watermarkText) {
    const endSec = segments.length > 0 ? Math.max(2, segments[segments.length - 1].end) : 10;
    const wmSpec = detectCueAssScript(watermarkText);
    events.push(
      `Dialogue: 1,0:00:00.00,${formatAssTimestamp(endSec)},Watermark,,0,0,0,,${escapeAssDialogueText(wrapRtlIfNeeded(watermarkText, Boolean(wmSpec?.rtl)))}`,
    );
  }

  return [...header, ...events].join('\n') + '\n';
}

export function formatTxt(segments: SubtitleSegment[]): string {
  if (segments.length === 0) {
    return '[No speech detected]\n';
  }
  return segments.map((s) => s.text).join('\n') + '\n';
}

export function formatJson(
  segments: SubtitleSegment[],
  metadata: {
    fileName: string;
    model: string;
    language: string;
    durationSec: number | null;
    subtitleStyle?: SubtitleStyle;
  },
): string {
  return JSON.stringify(
    {
      fileName: metadata.fileName,
      model: metadata.model,
      language: metadata.language,
      durationSec: metadata.durationSec,
      subtitleStyle: metadata.subtitleStyle ? sanitizeSubtitleStyle(metadata.subtitleStyle) : undefined,
      generatedAt: new Date().toISOString(),
      segmentCount: segments.length,
      text: segments.map((s) => s.text).join(' '),
      segments,
    },
    null,
    2,
  );
}
