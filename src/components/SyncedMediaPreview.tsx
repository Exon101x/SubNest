import { useEffect, useMemo, useRef, useState } from 'react';
import { Headphones, Pause, Play, Video } from 'lucide-react';
import type { MediaType, SubtitleSegment, SubtitleStyle } from '../shared/types.ts';
import {
  hexToRgba,
  SUBTITLE_FONTS,
  wrapSubtitleLines,
} from '../shared/subtitleStyles.ts';
import { formatCueTimestamp } from '../lib/formatters.ts';

interface SyncedMediaPreviewProps {
  mediaUrl: string | null;
  mediaType: MediaType;
  loading: boolean;
  error: string | null;
  segments: SubtitleSegment[];
  style: SubtitleStyle;
  currentTime: number;
  seekRequest: { time: number; seq: number } | null;
  onTimeUpdate: (timeSec: number) => void;
}

export function SyncedMediaPreview({
  mediaUrl,
  mediaType,
  loading,
  error,
  segments,
  style,
  currentTime,
  seekRequest,
  onTimeUpdate,
}: SyncedMediaPreviewProps) {
  const mediaRef = useRef<HTMLMediaElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const activeCue = useMemo(
    () => segments.find((s) => currentTime >= s.start && currentTime <= s.end) ?? null,
    [segments, currentTime],
  );

  const fontMeta = useMemo(
    () => SUBTITLE_FONTS.find((f) => f.id === style.fontFamily) ?? SUBTITLE_FONTS[0],
    [style.fontFamily],
  );

  const wrappedLines = useMemo(() => {
    if (!activeCue) return [];
    return wrapSubtitleLines(
      activeCue.text,
      style.maxCharsPerLine,
      style.maxLines,
      style.uppercase,
    );
  }, [activeCue, style.maxCharsPerLine, style.maxLines, style.uppercase]);

  // Honor external seek requests from clicking cue rows
  useEffect(() => {
    const el = mediaRef.current;
    if (!el || !seekRequest) return;
    el.currentTime = Math.max(0, seekRequest.time);
    onTimeUpdate(el.currentTime);
    void el.play().catch(() => {
      // Autoplay might be blocked before user interaction
    });
  }, [seekRequest, onTimeUpdate]);

  // Spacebar toggles play/pause and J/L seek -5s/+5s when focus is not inside form controls
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (!mediaUrl || e.metaKey || e.ctrlKey || e.altKey) return;
      const tag = (e.target as HTMLElement | null)?.tagName ?? '';
      if (['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag)) return;
      const el = mediaRef.current;
      if (!el) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (el.paused) {
          void el.play().catch(() => {});
        } else {
          el.pause();
        }
      } else if (e.code === 'KeyJ') {
        e.preventDefault();
        el.currentTime = Math.max(0, el.currentTime - 5);
        onTimeUpdate(el.currentTime);
      } else if (e.code === 'KeyL') {
        e.preventDefault();
        const maxT = Number.isFinite(el.duration) ? el.duration : el.currentTime + 5;
        el.currentTime = Math.min(maxT, el.currentTime + 5);
        onTimeUpdate(el.currentTime);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [mediaUrl, onTimeUpdate]);

  if (loading) {
    return (
      <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 sm:px-6 dark:border-[#1E293B] dark:bg-[#0B1120]">
        <div className="h-14 w-full animate-pulse rounded-md bg-[#E2E8F0] dark:bg-[#1E293B]" />
      </div>
    );
  }

  if (error || !mediaUrl) {
    return null;
  }

  const row = Math.floor((style.alignment - 1) / 3); // 0=bottom, 1=middle, 2=top
  const col = (style.alignment - 1) % 3; // 0=left, 1=center, 2=right
  const justifyClass =
    row === 2 ? 'justify-start' : row === 1 ? 'justify-center' : 'justify-end';
  const alignClass =
    col === 0 ? 'items-start text-left' : col === 2 ? 'items-end text-right' : 'items-center text-center';
  const isBox = style.backgroundMode === 'box';
  const isVideo = mediaType === 'video';

  return (
    <div className="border-b border-[#E2E8F0] bg-[#F8FAFC] px-4 py-3 sm:px-6 dark:border-[#1E293B] dark:bg-[#0B1120]">
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
        <span className="inline-flex items-center gap-1.5 font-medium text-[#334155] dark:text-[#CBD5E1]">
          {isVideo ? (
            <Video className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
          ) : (
            <Headphones className="h-3.5 w-3.5 text-[#2563EB] dark:text-[#60A5FA]" />
          )}
          Synced Media Preview
        </span>
        <span className="font-mono tabular-nums">
          {formatCueTimestamp(currentTime)}
          {isPlaying ? ' · Playing' : ' · Space play · J/L ±5s'}
        </span>
      </div>

      {isVideo ? (
        <div className="relative overflow-hidden rounded-md border border-[#334155] bg-[#0F172A]">
          <video
            ref={(node) => {
              mediaRef.current = node;
            }}
            src={mediaUrl}
            controls
            playsInline
            preload="metadata"
            onPlay={() => setIsPlaying(true)}
            onPause={() => setIsPlaying(false)}
            onEnded={() => setIsPlaying(false)}
            onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
            onSeeked={(e) => onTimeUpdate(e.currentTarget.currentTime)}
            className="max-h-56 w-full bg-black object-contain"
          />

          {activeCue && wrappedLines.length > 0 && (
            <div
              className={`pointer-events-none absolute inset-x-3 inset-y-10 flex flex-col ${justifyClass} ${alignClass}`}
            >
              <div
                className="max-w-[92%] leading-snug"
                style={{
                  fontFamily: fontMeta.cssFallback,
                  fontSize: `${Math.max(12, Math.min(20, Math.round(style.fontSize * 0.42)))}px`,
                  fontWeight: style.bold ? 700 : 400,
                  fontStyle: style.italic ? 'italic' : 'normal',
                  color: style.textColor,
                  textShadow: isBox
                    ? 'none'
                    : `0 1px 3px ${style.outlineColor}, 0 0 6px rgba(0,0,0,0.85)`,
                  ...(isBox
                    ? {
                        backgroundColor: hexToRgba(style.backgroundColor, style.backgroundOpacity),
                        padding: '3px 9px',
                        borderRadius: '3px',
                      }
                    : {}),
                }}
              >
                {wrappedLines.map((line, i) => (
                  <div key={i} className="whitespace-pre-wrap break-words">
                    {line}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2 rounded-md border border-[#E2E8F0] bg-[#FFFFFF] p-2.5 dark:border-[#1E293B] dark:bg-[#0F172A]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const el = mediaRef.current;
                if (!el) return;
                if (el.paused) {
                  void el.play().catch(() => {});
                } else {
                  el.pause();
                }
              }}
              aria-label={isPlaying ? 'Pause audio preview' : 'Play audio preview'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[#CBD5E1] bg-[#F8FAFC] text-[#0F172A] transition-colors hover:bg-[#EFF6FF] hover:text-[#2563EB] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:hover:bg-[#334155]"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <audio
              ref={(node) => {
                mediaRef.current = node;
              }}
              src={mediaUrl}
              controls
              preload="metadata"
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
              onTimeUpdate={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              onSeeked={(e) => onTimeUpdate(e.currentTarget.currentTime)}
              className="h-8 w-full"
            />
          </div>

          <div className="min-h-[34px] rounded bg-[#0F172A] px-3 py-1.5 text-center text-xs leading-relaxed text-[#F8FAFC]">
            {activeCue ? (
              <span>{activeCue.text}</span>
            ) : (
              <span className="text-[#94A3B8]">Live caption appears here during playback</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
