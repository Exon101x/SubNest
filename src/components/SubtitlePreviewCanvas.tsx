import { useEffect, useMemo, useState } from 'react';
import { Grid3X3, Monitor, Smartphone } from 'lucide-react';
import {
  getAlignmentLabel,
  hexToRgba,
  SUBTITLE_FONTS,
  wrapSubtitleLines,
  type SubtitleStyle,
} from '../shared/subtitleStyles.ts';

type SafeZoneMode = 'none' | 'grid' | 'reels_tiktok' | 'youtube_shorts';

interface SubtitlePreviewCanvasProps {
  style: SubtitleStyle;
  sampleText?: string;
  onSampleTextChange?: (next: string) => void;
  compact?: boolean;
}

const DEFAULT_SAMPLE =
  'Local Whisper transcribes speech on-device, then renders crisp styled captions without cloud uploads.';

function buildOutlineTextShadow(
  outlineWidth: number,
  outlineColor: string,
  shadowDepth: number,
): string {
  const shadows: string[] = [];
  if (outlineWidth > 0) {
    const r = Math.min(4, Math.max(1, outlineWidth));
    const offsets: Array<[number, number]> = [
      [-r, -r],
      [0, -r],
      [r, -r],
      [-r, 0],
      [r, 0],
      [-r, r],
      [0, r],
      [r, r],
    ];
    for (const [dx, dy] of offsets) {
      shadows.push(`${dx}px ${dy}px 0 ${outlineColor}`);
    }
  }
  if (shadowDepth > 0) {
    const d = Math.min(6, shadowDepth * 1.5);
    shadows.push(`0 ${d}px ${Math.max(2, d * 1.5)}px rgba(0, 0, 0, 0.72)`);
  }
  return shadows.length > 0 ? shadows.join(', ') : 'none';
}

export function SubtitlePreviewCanvas({
  style,
  sampleText = DEFAULT_SAMPLE,
  onSampleTextChange,
  compact = false,
}: SubtitlePreviewCanvasProps) {
  const [aspect, setAspect] = useState<'16:9' | '9:16'>('16:9');
  const [safeZoneMode, setSafeZoneMode] = useState<SafeZoneMode>('none');
  const [karaokeWordIdx, setKaraokeWordIdx] = useState(0);

  const fontMeta = useMemo(
    () => SUBTITLE_FONTS.find((f) => f.id === style.fontFamily) ?? SUBTITLE_FONTS[0],
    [style.fontFamily],
  );

  const wrappedLines = useMemo(
    () =>
      wrapSubtitleLines(
        sampleText || DEFAULT_SAMPLE,
        style.maxCharsPerLine,
        style.maxLines,
        style.uppercase,
      ),
    [sampleText, style.maxCharsPerLine, style.maxLines, style.uppercase],
  );

  const totalWords = useMemo(
    () =>
      wrappedLines.reduce(
        (sum, line) => sum + line.split(/\s+/).filter(Boolean).length,
        0,
      ),
    [wrappedLines],
  );

  const isKaraoke = style.highlightMode === 'karaoke' && totalWords > 0;
  const highlightColor = style.highlightColor || '#FDE047';

  useEffect(() => {
    if (!isKaraoke) {
      setKaraokeWordIdx(0);
      return;
    }
    const reduced =
      window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
      document.documentElement.dataset.motion === 'reduced';
    if (reduced) {
      setKaraokeWordIdx(Math.min(1, totalWords - 1));
      return;
    }
    const timer = window.setInterval(() => {
      setKaraokeWordIdx((prev) => (prev + 1) % totalWords);
    }, 420);
    return () => window.clearInterval(timer);
  }, [isKaraoke, totalWords]);

  const handleSafeZoneChange = (next: SafeZoneMode) => {
    setSafeZoneMode(next);
    if (next === 'reels_tiktok' || next === 'youtube_shorts') {
      setAspect('9:16');
    }
  };

  // Map 9-point ASS numpad alignment (1-3 bottom, 4-6 middle, 7-9 top)
  const col = (style.alignment - 1) % 3; // 0=left, 1=center, 2=right
  const row = Math.floor((style.alignment - 1) / 3); // 0=bottom, 1=middle, 2=top

  const justifyClass =
    row === 2 ? 'justify-start' : row === 1 ? 'justify-center' : 'justify-end';
  const alignClass =
    col === 0 ? 'items-start text-left' : col === 2 ? 'items-end text-right' : 'items-center text-center';

  // Scale studio font size (calibrated to 1080p) proportionally for the preview frame
  const previewScale = compact ? 0.56 : aspect === '9:16' ? 0.62 : 0.74;
  const previewFontPx = Math.max(11, Math.round(style.fontSize * previewScale));
  const previewMarginV = Math.round(style.marginV * (compact ? 0.25 : 0.34));
  const previewMarginH = Math.round(style.marginH * (compact ? 0.22 : 0.32));

  const isBox = style.backgroundMode === 'box';
  const textShadow = isBox
    ? 'none'
    : buildOutlineTextShadow(
        Math.max(0, Math.round(style.outlineWidth * 0.85)),
        style.outlineColor,
        style.shadowDepth,
      );

  const longestLine = wrappedLines.reduce((max, line) => Math.max(max, line.length), 0);

  const watermarkText = (style.watermarkText ?? '').trim();
  const watermarkPos = style.watermarkPosition ?? 'tr';
  const watermarkOpacity = Math.min(100, Math.max(10, style.watermarkOpacity ?? 65)) / 100;
  const watermarkPosClass =
    watermarkPos === 'tl'
      ? 'left-3 top-7'
      : watermarkPos === 'bl'
        ? 'left-3 bottom-3'
        : watermarkPos === 'br'
          ? 'right-3 bottom-3'
          : 'right-3 top-3';

  let runningWordIdx = 0;

  return (
    <div className="rounded-lg border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]">
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] px-4 py-3 dark:border-[#1E293B]">
          <div>
            <h2 className="text-sm font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
              Live Subtitle Stage
            </h2>
            <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
              1:1 host-font preview for burned-in MP4, ASS, and WebVTT
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-md bg-[#F1F5F9] p-0.5 dark:bg-[#1E293B]">
              <button
                type="button"
                onClick={() => setAspect('16:9')}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs font-medium transition-colors ${
                  aspect === '16:9'
                    ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                    : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                }`}
              >
                <Monitor className="h-3 w-3" />
                16:9
              </button>
              <button
                type="button"
                onClick={() => setAspect('9:16')}
                className={`inline-flex items-center gap-1 whitespace-nowrap rounded px-2 py-1 text-xs font-medium transition-colors ${
                  aspect === '9:16'
                    ? 'bg-[#FFFFFF] text-[#0F172A] shadow-xs dark:bg-[#0F172A] dark:text-[#F8FAFC]'
                    : 'text-[#475569] hover:text-[#0F172A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                }`}
              >
                <Smartphone className="h-3 w-3" />
                9:16
              </button>
            </div>

            <div className="inline-flex items-center gap-1">
              <Grid3X3 className="h-3 w-3 text-[#64748B] dark:text-[#94A3B8]" aria-hidden="true" />
              <select
                aria-label="Safe zone guide overlay"
                value={safeZoneMode}
                onChange={(e) => handleSafeZoneChange(e.target.value as SafeZoneMode)}
                className="rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-2 py-1 text-xs font-medium text-[#334155] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1] dark:focus:border-[#60A5FA]"
              >
                <option value="none">No Guide</option>
                <option value="grid">Safe Grid</option>
                <option value="reels_tiktok">Reels / TikTok</option>
                <option value="youtube_shorts">YouTube Shorts</option>
              </select>
            </div>
          </div>
        </div>
      )}

      {/* Video Stage Viewport */}
      <div className={`flex justify-center bg-[#F1F5F9] dark:bg-[#0B1120] ${compact ? 'p-3' : 'p-4'}`}>
        <div
          className={`relative overflow-hidden rounded-md border border-[#334155] bg-[#0F172A] select-none ${
            aspect === '9:16' && !compact
              ? 'aspect-[9/16] w-full max-w-[260px]'
              : 'aspect-video w-full'
          }`}
        >
          {/* Subtle architectural studio backdrop to test contrast across dark & midtone video frames */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 30% 24%, rgba(71, 85, 105, 0.45) 0%, rgba(15, 23, 42, 0.92) 68%), linear-gradient(180deg, rgba(30, 41, 59, 0.4) 0%, rgba(15, 23, 42, 0.85) 100%)',
            }}
          />

          {/* Subtle horizon & timecode reference */}
          <div className="pointer-events-none absolute left-3 top-2.5 flex items-center gap-2 font-mono text-[10px] text-[#94A3B8]/80 tabular-nums">
            <span>{aspect === '9:16' && !compact ? '1080×1920' : '1920×1080'}</span>
            <span aria-hidden="true">·</span>
            <span>00:00:14.20</span>
          </div>

          {/* Optional Safe-Zone & Social Chrome Overlay */}
          {safeZoneMode === 'grid' && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
              <div className="absolute inset-x-[5%] inset-y-[5%] border border-dashed border-[#60A5FA]/40" />
              <div className="absolute inset-x-[10%] inset-y-[10%] border border-dashed border-[#93C5FD]/55" />
              <div className="absolute inset-y-0 left-1/2 border-l border-[#60A5FA]/25" />
              <div className="absolute inset-x-0 top-1/2 border-t border-[#60A5FA]/25" />
            </div>
          )}

          {(safeZoneMode === 'reels_tiktok' || safeZoneMode === 'youtube_shorts') && (
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20">
              {/* Top status bar chrome */}
              <div className="absolute inset-x-0 top-0 h-[10%] border-b border-dashed border-[#F59E0B]/45 bg-[#0F172A]/30">
                <span className="absolute bottom-1 right-2 font-mono text-[8px] uppercase tracking-wider text-[#FCD34D]/80">
                  {safeZoneMode === 'reels_tiktok' ? 'Reels / TikTok' : 'Shorts'} Top UI
                </span>
              </div>
              {/* Right vertical action rail */}
              <div
                className={`absolute right-2 flex flex-col items-center gap-2.5 rounded border border-dashed border-[#F59E0B]/40 bg-[#0F172A]/45 px-1.5 py-2 ${
                  safeZoneMode === 'reels_tiktok' ? 'bottom-[18%]' : 'bottom-[16%]'
                }`}
              >
                <div className="h-5 w-5 rounded-full border border-white/30 bg-white/15" />
                <div className="h-4 w-4 rounded-sm border border-white/30 bg-white/15" />
                <div className="h-4 w-4 rounded-sm border border-white/30 bg-white/15" />
                <div className="h-4 w-4 rounded-sm border border-white/30 bg-white/15" />
              </div>
              {/* Bottom caption / audio bar chrome */}
              <div
                className={`absolute inset-x-0 bottom-0 border-t border-dashed border-[#F59E0B]/55 bg-[#0F172A]/50 px-2.5 py-2 ${
                  safeZoneMode === 'reels_tiktok' ? 'h-[20%]' : 'h-[16%]'
                }`}
              >
                <div className="h-2 w-24 rounded-xs bg-white/25" />
                <div className="mt-1.5 h-1.5 w-36 rounded-xs bg-white/15" />
                <div className="mt-1.5 h-1.5 w-28 rounded-xs bg-white/15" />
                <span className="absolute right-2 top-1 font-mono text-[8px] uppercase tracking-wider text-[#FCD34D]/80">
                  Blocked Zone
                </span>
              </div>
            </div>
          )}

          {/* Optional Corner Watermark Overlay */}
          {watermarkText && (
            <div
              className={`pointer-events-none absolute z-10 font-sans text-[11px] font-semibold tracking-wide text-white ${watermarkPosClass}`}
              style={{
                opacity: watermarkOpacity,
                textShadow: '0 1px 3px rgba(0,0,0,0.85)',
              }}
            >
              {watermarkText}
            </div>
          )}

          {/* Positioned Subtitle Layer */}
          <div
            className={`relative z-10 flex h-full w-full flex-col ${justifyClass} ${alignClass}`}
            style={{
              paddingTop: `${previewMarginV}px`,
              paddingBottom: `${previewMarginV}px`,
              paddingLeft: `${previewMarginH}px`,
              paddingRight: `${previewMarginH}px`,
            }}
          >
            <div
              className="max-w-full leading-snug"
              style={{
                fontFamily: fontMeta.cssFallback,
                fontSize: `${previewFontPx}px`,
                fontWeight: style.bold ? 700 : 400,
                fontStyle: style.italic ? 'italic' : 'normal',
                color: style.textColor,
                textShadow,
                ...(isBox
                  ? {
                      backgroundColor: hexToRgba(style.backgroundColor, style.backgroundOpacity),
                      padding: `${Math.max(3, Math.round(previewFontPx * 0.22))}px ${Math.max(8, Math.round(previewFontPx * 0.5))}px`,
                      borderRadius: '3px',
                    }
                  : {}),
              }}
            >
              {wrappedLines.map((line, i) => {
                if (!isKaraoke) {
                  return (
                    <div key={i} className="whitespace-pre-wrap break-words">
                      {line}
                    </div>
                  );
                }
                const tokens = line.split(/(\s+)/);
                return (
                  <div key={i} className="whitespace-pre-wrap break-words">
                    {tokens.map((tok, ti) => {
                      if (!tok.trim()) {
                        return <span key={ti}>{tok}</span>;
                      }
                      const idx = runningWordIdx++;
                      const active = idx <= karaokeWordIdx;
                      return (
                        <span
                          key={ti}
                          className="transition-colors duration-150"
                          style={{ color: active ? highlightColor : style.textColor }}
                        >
                          {tok}
                        </span>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Live Metrics & Editable Sample Line */}
      {!compact && (
        <div className="space-y-3 border-t border-[#E2E8F0] px-4 py-3 dark:border-[#1E293B]">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
            <span className="font-mono tabular-nums">
              {style.fontFamily} · {style.fontSize}px · {getAlignmentLabel(style.alignment)}
            </span>
            <span className="font-mono tabular-nums">
              {wrappedLines.length}/{style.maxLines} lines · max {longestLine}/{style.maxCharsPerLine} chars
            </span>
          </div>

          {onSampleTextChange && (
            <div>
              <label
                htmlFor="studio-sample-caption"
                className="mb-1 block text-[11px] font-medium text-[#475569] dark:text-[#CBD5E1]"
              >
                Preview Sample Caption
              </label>
              <input
                id="studio-sample-caption"
                type="text"
                value={sampleText}
                onChange={(e) => onSampleTextChange(e.target.value)}
                placeholder="Type sample speech to test wrapping and alignment..."
                className="w-full rounded-md border border-[#CBD5E1] bg-[#FFFFFF] px-3 py-1.5 text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:border-[#2563EB] focus:outline-none dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:placeholder:text-[#64748B] dark:focus:border-[#60A5FA]"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
