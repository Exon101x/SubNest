import { useEffect, useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut } from 'lucide-react';
import { formatDuration } from '../lib/formatters.ts';

export interface TimelineCueItem {
  uid: string;
  index: number;
  start: number;
  end: number;
  text: string;
  overlapsPrev?: boolean;
}

interface WaveformTimelineProps {
  mediaUrl: string | null;
  cues: TimelineCueItem[];
  durationSec: number | null;
  currentTime: number;
  editable: boolean;
  onSeek: (timeSec: number) => void;
  onResizeCue: (uid: string, start: number, end: number, commit: boolean) => void;
}

const MAX_PEAK_BARS = 180;

function generateFallbackPeaks(cues: TimelineCueItem[], totalDur: number): number[] {
  const safeDur = Math.max(1, totalDur);
  const bars: number[] = [];
  for (let i = 0; i < MAX_PEAK_BARS; i += 1) {
    const t = ((i + 0.5) / MAX_PEAK_BARS) * safeDur;
    const inCue = cues.some((c) => t >= c.start && t <= c.end);
    const wave =
      Math.abs(Math.sin(i * 0.42)) * 0.45 +
      Math.abs(Math.cos(i * 0.91)) * 0.35 +
      0.2;
    bars.push(inCue ? Math.min(0.95, wave * 0.95) : 0.1 + wave * 0.12);
  }
  return bars;
}

function extractPeaksFromBuffer(buffer: AudioBuffer, barsCount: number): number[] {
  const data = buffer.getChannelData(0);
  const step = Math.max(1, Math.floor(data.length / barsCount));
  const peaks: number[] = [];
  let maxVal = 0.01;
  for (let i = 0; i < barsCount; i += 1) {
    let peak = 0;
    const offset = i * step;
    const end = Math.min(data.length, offset + step);
    const stride = Math.max(1, Math.floor((end - offset) / 256));
    for (let j = offset; j < end; j += stride) {
      const v = Math.abs(data[j]);
      if (v > peak) peak = v;
    }
    peaks.push(peak);
    if (peak > maxVal) maxVal = peak;
  }
  return peaks.map((p) => Math.max(0.08, p / maxVal));
}

export function WaveformTimeline({
  mediaUrl,
  cues,
  durationSec,
  currentTime,
  editable,
  onSeek,
  onResizeCue,
}: WaveformTimelineProps) {
  const [zoom, setZoom] = useState(1);
  const [peaks, setPeaks] = useState<number[]>([]);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    uid: string;
    edge: 'left' | 'right';
    originStart: number;
    originEnd: number;
    lastStart: number;
    lastEnd: number;
    trackWidth: number;
    originX: number;
  } | null>(null);

  const totalDuration = useMemo(() => {
    const maxCueEnd = cues.reduce((m, c) => Math.max(m, c.end), 0);
    return Math.max(durationSec ?? 0, maxCueEnd, currentTime, 4);
  }, [durationSec, cues, currentTime]);

  useEffect(() => {
    const fallback = generateFallbackPeaks(cues, totalDuration);
    if (!mediaUrl) {
      setPeaks(fallback);
      return;
    }

    // Attempt lightweight Web Audio peak decoding; gracefully keep fallback on large files/errors
    let cancelled = false;
    const controller = new AbortController();
    setPeaks(fallback);

    (async () => {
      try {
        const res = await fetch(mediaUrl, { signal: controller.signal });
        if (!res.ok) return;
        const contentLen = Number(res.headers.get('content-length') ?? '0');
        // Skip decoding very large videos (>45 MB) to keep browser memory snappy
        if (contentLen > 45 * 1024 * 1024) return;
        const arr = await res.arrayBuffer();
        if (cancelled || arr.byteLength > 45 * 1024 * 1024) return;
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        try {
          const decoded = await ctx.decodeAudioData(arr);
          if (!cancelled) {
            setPeaks(extractPeaksFromBuffer(decoded, MAX_PEAK_BARS));
          }
        } finally {
          void ctx.close().catch(() => {});
        }
      } catch {
        // Fallback bars remain rendered
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
    // Only re-decode when mediaUrl changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaUrl]);

  const toPct = (sec: number) =>
    Math.min(100, Math.max(0, (sec / totalDuration) * 100));

  const rulerTicks = useMemo(() => {
    const desired = zoom >= 4 ? 12 : zoom >= 2 ? 8 : 5;
    const rawStep = totalDuration / desired;
    const niceSteps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = niceSteps.find((s) => s >= rawStep) ?? 600;
    const out: number[] = [];
    for (let t = 0; t <= totalDuration; t += step) {
      out.push(t);
    }
    return out;
  }, [totalDuration, zoom]);

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (dragRef.current) return;
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeek(ratio * totalDuration);
  };

  const beginEdgeDrag = (
    e: React.PointerEvent<HTMLButtonElement>,
    cue: TimelineCueItem,
    edge: 'left' | 'right',
  ) => {
    e.stopPropagation();
    const el = trackRef.current;
    if (!el || !editable) return;
    const rect = el.getBoundingClientRect();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      uid: cue.uid,
      edge,
      originStart: cue.start,
      originEnd: cue.end,
      lastStart: cue.start,
      lastEnd: cue.end,
      trackWidth: Math.max(1, rect.width),
      originX: e.clientX,
    };
  };

  const moveEdgeDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    e.stopPropagation();
    const deltaSec = ((e.clientX - d.originX) / d.trackWidth) * totalDuration;
    let nextStart = d.originStart;
    let nextEnd = d.originEnd;
    if (d.edge === 'left') {
      nextStart = Math.max(0, Math.min(d.originEnd - 0.15, d.originStart + deltaSec));
    } else {
      nextEnd = Math.min(totalDuration + 2, Math.max(d.originStart + 0.15, d.originEnd + deltaSec));
    }
    nextStart = Math.round(nextStart * 1000) / 1000;
    nextEnd = Math.round(nextEnd * 1000) / 1000;
    d.lastStart = nextStart;
    d.lastEnd = nextEnd;
    onResizeCue(d.uid, nextStart, nextEnd, false);
  };

  const endEdgeDrag = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d) return;
    e.stopPropagation();
    dragRef.current = null;
    if (d.lastStart !== d.originStart || d.lastEnd !== d.originEnd) {
      onResizeCue(d.uid, d.lastStart, d.lastEnd, true);
    }
  };

  if (cues.length === 0) return null;

  return (
    <div className="mb-3 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] p-2.5 dark:border-[#1E293B] dark:bg-[#0B1120]">
      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
        <span className="font-medium text-[#334155] dark:text-[#CBD5E1]">
          Subtitle Timeline
          {editable && (
            <span className="ml-1.5 font-normal text-[#64748B] dark:text-[#94A3B8]">
              · Drag cue edges to trim, click to seek
            </span>
          )}
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(1, z === 1 ? 1 : z / 2))}
            disabled={zoom <= 1}
            aria-label="Zoom out timeline"
            className="flex h-6 w-6 items-center justify-center rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[#475569] hover:bg-[#F1F5F9] disabled:opacity-35 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1]"
          >
            <ZoomOut className="h-3 w-3" />
          </button>
          <span className="min-w-[28px] text-center font-mono text-[10px] text-[#64748B] tabular-nums dark:text-[#94A3B8]">
            {zoom}x
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(8, z * 2))}
            disabled={zoom >= 8}
            aria-label="Zoom in timeline"
            className="flex h-6 w-6 items-center justify-center rounded border border-[#CBD5E1] bg-[#FFFFFF] text-[#475569] hover:bg-[#F1F5F9] disabled:opacity-35 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#CBD5E1]"
          >
            <ZoomIn className="h-3 w-3" />
          </button>
        </div>
      </div>

      <div className="no-scrollbar overflow-x-auto pb-0.5">
        <div
          ref={trackRef}
          onClick={handleTrackClick}
          className="relative h-16 cursor-pointer select-none rounded border border-[#E2E8F0] bg-[#FFFFFF] dark:border-[#1E293B] dark:bg-[#0F172A]"
          style={{ width: `${zoom * 100}%`, minWidth: '100%' }}
        >
          {/* Time ruler ticks */}
          <div className="pointer-events-none absolute inset-x-0 top-0 flex h-4 border-b border-[#E2E8F0] dark:border-[#1E293B]">
            {rulerTicks.map((t) => (
              <span
                key={t}
                style={{ left: `${toPct(t)}%` }}
                className="absolute top-0.5 -translate-x-1/2 whitespace-nowrap font-mono text-[9px] leading-none text-[#94A3B8] tabular-nums first:translate-x-1"
              >
                {formatDuration(t)}
              </span>
            ))}
          </div>

          {/* Waveform bars */}
          <div className="pointer-events-none absolute inset-x-0 bottom-0 top-4 flex items-center gap-[1px] px-0.5">
            {peaks.map((amp, i) => (
              <span
                key={i}
                className="flex-1 rounded-full bg-[#CBD5E1]/70 dark:bg-[#334155]/80"
                style={{ height: `${Math.round(amp * 78)}%` }}
              />
            ))}
          </div>

          {/* Interactive Cue Blocks */}
          {cues.map((cue) => {
            const left = toPct(cue.start);
            const width = Math.max(0.8, toPct(cue.end) - left);
            const isActive = currentTime >= cue.start && currentTime <= cue.end;
            return (
              <div
                key={cue.uid}
                onClick={(e) => {
                  e.stopPropagation();
                  onSeek(cue.start);
                }}
                title={`#${cue.index} ${formatDuration(cue.start)}–${formatDuration(cue.end)}: ${cue.text}`}
                style={{ left: `${left}%`, width: `${width}%` }}
                className={`group absolute bottom-1.5 top-5 flex items-center overflow-hidden rounded border px-1 text-[9px] font-medium transition-colors ${
                  cue.overlapsPrev
                    ? 'border-[#F59E0B] bg-[#FEF3C7]/85 text-[#92400E] dark:border-[#D97706] dark:bg-[#78350F]/60 dark:text-[#FDE68A]'
                    : isActive
                      ? 'border-[#2563EB] bg-[#2563EB]/20 text-[#1D4ED8] dark:border-[#60A5FA] dark:bg-[#3B82F6]/25 dark:text-[#DBEAFE]'
                      : 'border-[#93C5FD] bg-[#EFF6FF]/85 text-[#1E3A8A] hover:bg-[#DBEAFE]/90 dark:border-[#1E40AF] dark:bg-[#1E3A5F]/65 dark:text-[#BFDBFE]'
                }`}
              >
                {editable && (
                  <button
                    type="button"
                    aria-label={`Adjust start time for cue ${cue.index}`}
                    onPointerDown={(e) => beginEdgeDrag(e, cue, 'left')}
                    onPointerMove={moveEdgeDrag}
                    onPointerUp={endEdgeDrag}
                    onPointerCancel={endEdgeDrag}
                    className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize bg-[#2563EB]/0 transition-colors hover:bg-[#2563EB]/55 group-hover:bg-[#2563EB]/25"
                  />
                )}
                <span className="truncate px-0.5 pointer-events-none">{cue.text}</span>
                {editable && (
                  <button
                    type="button"
                    aria-label={`Adjust end time for cue ${cue.index}`}
                    onPointerDown={(e) => beginEdgeDrag(e, cue, 'right')}
                    onPointerMove={moveEdgeDrag}
                    onPointerUp={endEdgeDrag}
                    onPointerCancel={endEdgeDrag}
                    className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize bg-[#2563EB]/0 transition-colors hover:bg-[#2563EB]/55 group-hover:bg-[#2563EB]/25"
                  />
                )}
              </div>
            );
          })}

          {/* Playhead cursor */}
          <div
            className="pointer-events-none absolute inset-y-0 z-10 w-[1.5px] bg-[#DC2626] dark:bg-[#F87171]"
            style={{ left: `${toPct(currentTime)}%` }}
          />
        </div>
      </div>
    </div>
  );
}
