export type SubtitleFontFamily =
  | 'DejaVu Sans'
  | 'Noto Sans'
  | 'Liberation Sans'
  | 'Liberation Sans Narrow'
  | 'Liberation Serif'
  | 'JetBrains Mono';

export type SubtitleStylePresetId =
  | 'classic'
  | 'cinema'
  | 'creator_box'
  | 'minimal'
  | 'custom';

export type SubtitleAlignment = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type SubtitleHighlightMode = 'none' | 'karaoke';

export type WatermarkPosition = 'tl' | 'tr' | 'bl' | 'br';

export interface SubtitleStyle {
  presetId: SubtitleStylePresetId;
  fontFamily: SubtitleFontFamily;
  fontSize: number;
  bold: boolean;
  italic: boolean;
  uppercase: boolean;
  textColor: string;
  outlineColor: string;
  outlineWidth: number;
  shadowDepth: number;
  backgroundMode: 'outline' | 'box';
  backgroundColor: string;
  backgroundOpacity: number;
  alignment: SubtitleAlignment;
  marginV: number;
  marginH: number;
  maxCharsPerLine: number;
  maxLines: 1 | 2 | 3;
  highlightMode?: SubtitleHighlightMode;
  highlightColor?: string;
  watermarkText?: string;
  watermarkPosition?: WatermarkPosition;
  watermarkOpacity?: number;
}

export interface CustomStylePreset {
  id: string;
  name: string;
  style: SubtitleStyle;
}

export const SUBTITLE_FONTS: ReadonlyArray<{
  id: SubtitleFontFamily;
  label: string;
  category: string;
  cssFallback: string;
}> = [
  { id: 'DejaVu Sans', label: 'DejaVu Sans', category: 'Clean Sans', cssFallback: '"DejaVu Sans", "Public Sans", sans-serif' },
  { id: 'Noto Sans', label: 'Noto Sans', category: 'Multilingual Sans', cssFallback: '"Noto Sans", "Public Sans", sans-serif' },
  { id: 'Liberation Sans', label: 'Liberation Sans', category: 'Broadcast Sans', cssFallback: '"Liberation Sans", Arial, sans-serif' },
  { id: 'Liberation Sans Narrow', label: 'Liberation Narrow', category: 'Condensed Creator', cssFallback: '"Liberation Sans Narrow", "Arial Narrow", sans-serif' },
  { id: 'Liberation Serif', label: 'Liberation Serif', category: 'Editorial Serif', cssFallback: '"Liberation Serif", Georgia, serif' },
  { id: 'JetBrains Mono', label: 'JetBrains Mono', category: 'Technical Mono', cssFallback: '"JetBrains Mono", monospace' },
];

export interface SubtitleStylePreset {
  id: Exclude<SubtitleStylePresetId, 'custom'>;
  name: string;
  description: string;
  style: SubtitleStyle;
}

export const SUBTITLE_STYLE_PRESETS: ReadonlyArray<SubtitleStylePreset> = [
  {
    id: 'classic',
    name: 'Classic Broadcast',
    description: 'Crisp white sans with dark outline and subtle drop shadow',
    style: {
      presetId: 'classic',
      fontFamily: 'DejaVu Sans',
      fontSize: 22,
      bold: false,
      italic: false,
      uppercase: false,
      textColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 2,
      shadowDepth: 1,
      backgroundMode: 'outline',
      backgroundColor: '#000000',
      backgroundOpacity: 0,
      alignment: 2,
      marginV: 36,
      marginH: 48,
      maxCharsPerLine: 42,
      maxLines: 2,
    },
  },
  {
    id: 'cinema',
    name: 'Cinema Gold',
    description: 'Warm yellow theatrical captions with balanced serif clarity',
    style: {
      presetId: 'cinema',
      fontFamily: 'Liberation Serif',
      fontSize: 24,
      bold: false,
      italic: false,
      uppercase: false,
      textColor: '#FDE047',
      outlineColor: '#0F172A',
      outlineWidth: 2,
      shadowDepth: 2,
      backgroundMode: 'outline',
      backgroundColor: '#000000',
      backgroundOpacity: 0,
      alignment: 2,
      marginV: 44,
      marginH: 56,
      maxCharsPerLine: 44,
      maxLines: 2,
    },
  },
  {
    id: 'creator_box',
    name: 'Creator Box',
    description: 'High-impact bold captions inside a translucent dark pill-free bar',
    style: {
      presetId: 'creator_box',
      fontFamily: 'Liberation Sans Narrow',
      fontSize: 26,
      bold: true,
      italic: false,
      uppercase: true,
      textColor: '#FFFFFF',
      outlineColor: '#000000',
      outlineWidth: 1,
      shadowDepth: 0,
      backgroundMode: 'box',
      backgroundColor: '#0F172A',
      backgroundOpacity: 78,
      alignment: 2,
      marginV: 64,
      marginH: 40,
      maxCharsPerLine: 32,
      maxLines: 2,
    },
  },
  {
    id: 'minimal',
    name: 'Minimal Clean',
    description: 'Understated multilingual captions with soft shadow and light margin',
    style: {
      presetId: 'minimal',
      fontFamily: 'Noto Sans',
      fontSize: 20,
      bold: false,
      italic: false,
      uppercase: false,
      textColor: '#F8FAFC',
      outlineColor: '#0F172A',
      outlineWidth: 1,
      shadowDepth: 1,
      backgroundMode: 'box',
      backgroundColor: '#0F172A',
      backgroundOpacity: 48,
      alignment: 2,
      marginV: 28,
      marginH: 48,
      maxCharsPerLine: 46,
      maxLines: 2,
    },
  },
];

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyle = {
  ...SUBTITLE_STYLE_PRESETS[0].style,
};

export function getPresetStyle(id: Exclude<SubtitleStylePresetId, 'custom'>): SubtitleStyle {
  const found = SUBTITLE_STYLE_PRESETS.find((p) => p.id === id);
  return { ...(found ? found.style : DEFAULT_SUBTITLE_STYLE) };
}

function sanitizeHexColor(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().toUpperCase();
  if (/^#[0-9A-F]{6}$/.test(trimmed)) return trimmed;
  return fallback;
}

function clampNum(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

const VALID_FONT_SET = new Set<string>(SUBTITLE_FONTS.map((f) => f.id));
const VALID_PRESETS = new Set<string>(['classic', 'cinema', 'creator_box', 'minimal', 'custom']);

const VALID_HIGHLIGHT_MODES = new Set<string>(['none', 'karaoke']);
const VALID_WATERMARK_POSITIONS = new Set<string>(['tl', 'tr', 'bl', 'br']);

function sanitizeWatermarkText(raw: unknown, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  return raw.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 60);
}

export function sanitizeSubtitleStyle(
  input: Partial<SubtitleStyle> | null | undefined,
  base: SubtitleStyle = DEFAULT_SUBTITLE_STYLE,
): SubtitleStyle {
  if (!input || typeof input !== 'object') {
    return {
      ...base,
      highlightMode: base.highlightMode === 'karaoke' ? 'karaoke' : 'none',
      highlightColor: sanitizeHexColor(base.highlightColor, '#FDE047'),
      watermarkText: sanitizeWatermarkText(base.watermarkText, ''),
      watermarkPosition:
        base.watermarkPosition && VALID_WATERMARK_POSITIONS.has(base.watermarkPosition)
          ? base.watermarkPosition
          : 'tr',
      watermarkOpacity: clampNum(base.watermarkOpacity, 10, 100, 65),
    };
  }

  const fontFamily =
    typeof input.fontFamily === 'string' && VALID_FONT_SET.has(input.fontFamily)
      ? (input.fontFamily as SubtitleFontFamily)
      : base.fontFamily;

  const presetId =
    typeof input.presetId === 'string' && VALID_PRESETS.has(input.presetId)
      ? (input.presetId as SubtitleStylePresetId)
      : base.presetId;

  const rawAlign = clampNum(input.alignment, 1, 9, base.alignment) as SubtitleAlignment;
  const rawMaxLines = clampNum(input.maxLines, 1, 3, base.maxLines) as 1 | 2 | 3;

  const baseHighlightMode: SubtitleHighlightMode =
    base.highlightMode === 'karaoke' ? 'karaoke' : 'none';
  const highlightMode: SubtitleHighlightMode =
    typeof input.highlightMode === 'string' && VALID_HIGHLIGHT_MODES.has(input.highlightMode)
      ? (input.highlightMode as SubtitleHighlightMode)
      : baseHighlightMode;

  const baseWatermarkPos: WatermarkPosition =
    base.watermarkPosition && VALID_WATERMARK_POSITIONS.has(base.watermarkPosition)
      ? base.watermarkPosition
      : 'tr';
  const watermarkPosition: WatermarkPosition =
    typeof input.watermarkPosition === 'string' && VALID_WATERMARK_POSITIONS.has(input.watermarkPosition)
      ? (input.watermarkPosition as WatermarkPosition)
      : baseWatermarkPos;

  return {
    presetId,
    fontFamily,
    fontSize: clampNum(input.fontSize, 14, 48, base.fontSize),
    bold: typeof input.bold === 'boolean' ? input.bold : base.bold,
    italic: typeof input.italic === 'boolean' ? input.italic : base.italic,
    uppercase: typeof input.uppercase === 'boolean' ? input.uppercase : base.uppercase,
    textColor: sanitizeHexColor(input.textColor, base.textColor),
    outlineColor: sanitizeHexColor(input.outlineColor, base.outlineColor),
    outlineWidth: clampNum(input.outlineWidth, 0, 4, base.outlineWidth),
    shadowDepth: clampNum(input.shadowDepth, 0, 4, base.shadowDepth),
    backgroundMode:
      input.backgroundMode === 'box' || input.backgroundMode === 'outline'
        ? input.backgroundMode
        : base.backgroundMode,
    backgroundColor: sanitizeHexColor(input.backgroundColor, base.backgroundColor),
    backgroundOpacity: clampNum(input.backgroundOpacity, 0, 100, base.backgroundOpacity),
    alignment: rawAlign,
    marginV: clampNum(input.marginV, 8, 180, base.marginV),
    marginH: clampNum(input.marginH, 12, 160, base.marginH),
    maxCharsPerLine: clampNum(input.maxCharsPerLine, 24, 64, base.maxCharsPerLine),
    maxLines: rawMaxLines,
    highlightMode,
    highlightColor: sanitizeHexColor(input.highlightColor, base.highlightColor ?? '#FDE047'),
    watermarkText:
      typeof input.watermarkText === 'string'
        ? sanitizeWatermarkText(input.watermarkText, '')
        : sanitizeWatermarkText(base.watermarkText, ''),
    watermarkPosition,
    watermarkOpacity: clampNum(input.watermarkOpacity, 10, 100, base.watermarkOpacity ?? 65),
  };
}

export function sanitizeCustomStylePresets(raw: unknown): CustomStylePreset[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomStylePreset[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<CustomStylePreset>;
    const rawId = typeof obj.id === 'string' ? obj.id.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : '';
    const rawName = typeof obj.name === 'string' ? obj.name.replace(/[\x00-\x1F\x7F]/g, '').trim().slice(0, 40) : '';
    if (!rawId || !rawName || seen.has(rawId)) continue;
    seen.add(rawId);
    out.push({
      id: rawId,
      name: rawName,
      style: { ...sanitizeSubtitleStyle(obj.style, DEFAULT_SUBTITLE_STYLE), presetId: 'custom' },
    });
    if (out.length >= 24) break;
  }
  return out;
}

/**
 * Converts #RRGGBB + opacity (0..100, where 100 is fully opaque) to ASS &HAABBGGRR format
 * (in ASS, 00 = fully opaque and FF = fully transparent).
 */
export function hexToAssColor(hex: string, opacityPct = 100): string {
  const safe = sanitizeHexColor(hex, '#FFFFFF').slice(1);
  const r = safe.slice(0, 2);
  const g = safe.slice(2, 4);
  const b = safe.slice(4, 6);
  const clampedOpacity = Math.min(100, Math.max(0, opacityPct));
  const alphaByte = Math.round(((100 - clampedOpacity) / 100) * 255)
    .toString(16)
    .padStart(2, '0')
    .toUpperCase();
  return `&H${alphaByte}${b}${g}${r}`;
}

export function hexToRgba(hex: string, opacityPct = 100): string {
  const safe = sanitizeHexColor(hex, '#000000').slice(1);
  const r = parseInt(safe.slice(0, 2), 16);
  const g = parseInt(safe.slice(2, 4), 16);
  const b = parseInt(safe.slice(4, 6), 16);
  const alpha = Number((Math.min(100, Math.max(0, opacityPct)) / 100).toFixed(2));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Measures approximate visual character count by ignoring zero-width combining
 * marks (e.g. Devanagari vowel matras, Arabic diacritics) so wrapped lines stay
 * balanced on Indic, Arabic, and mixed-script captions.
 */
export function visualCharLength(text: string): number {
  return text.replace(/\p{M}+/gu, '').length;
}

/**
 * Wraps caption text into visually balanced lines respecting maxCharsPerLine and maxLines,
 * preventing awkward single-word orphan bottom lines.
 */
export function wrapSubtitleLines(
  rawText: string,
  maxCharsPerLine: number,
  maxLines: 1 | 2 | 3,
  uppercase = false,
): string[] {
  const normalized = rawText.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  const text = uppercase ? normalized.toUpperCase() : normalized;
  const totalLen = visualCharLength(text);

  if (totalLen <= maxCharsPerLine || maxLines === 1) {
    return [text];
  }

  const words = text.split(' ');
  if (words.length <= 1) return [text];

  // For 2-line captions that fit within 2 * maxCharsPerLine, pick the most visually balanced split
  if (maxLines === 2 && totalLen <= maxCharsPerLine * 2 + 2) {
    let bestSplit = -1;
    let bestScore = Infinity;

    for (let i = 1; i < words.length; i++) {
      const line1 = words.slice(0, i).join(' ');
      const line2 = words.slice(i).join(' ');
      const len1 = visualCharLength(line1);
      const len2 = visualCharLength(line2);
      if (len1 > maxCharsPerLine && len2 > maxCharsPerLine) continue;

      const overflowPenalty =
        Math.max(0, len1 - maxCharsPerLine) * 8 +
        Math.max(0, len2 - maxCharsPerLine) * 8;
      // Slightly prefer splitting right after punctuation (including Indic danda & Arabic/CJK)
      const punctBonus = /[,.;:!?।॥。！？،؛؟]$/.test(words[i - 1]) ? -6 : 0;
      const diff = Math.abs(len1 - len2);
      const score = diff + overflowPenalty + punctBonus;
      if (score < bestScore) {
        bestScore = score;
        bestSplit = i;
      }
    }

    if (bestSplit > 0) {
      return [words.slice(0, bestSplit).join(' '), words.slice(bestSplit).join(' ')];
    }
  }

  // Greedy balanced packing up to maxLines
  const targetWidth = Math.min(
    maxCharsPerLine,
    Math.ceil(totalLen / Math.min(maxLines, Math.ceil(totalLen / maxCharsPerLine))),
  );

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      current = word;
      continue;
    }
    const candidate = `${current} ${word}`;
    if (visualCharLength(candidate) <= targetWidth || lines.length >= maxLines - 1) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);

  return lines.slice(0, maxLines);
}

export function getAlignmentLabel(alignment: SubtitleAlignment): string {
  const labels: Record<SubtitleAlignment, string> = {
    7: 'Top Left',
    8: 'Top Center',
    9: 'Top Right',
    4: 'Middle Left',
    5: 'Middle Center',
    6: 'Middle Right',
    1: 'Bottom Left',
    2: 'Bottom Center',
    3: 'Bottom Right',
  };
  return labels[alignment];
}
