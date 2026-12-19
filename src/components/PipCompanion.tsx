import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { BotSettings, JobRecord } from '../shared/types.ts';
import { isActiveJobStatus } from '../lib/formatters.ts';
import { PipMascot, type PipMood } from './PipMascot.tsx';

export interface CompanionToast {
  id: string;
  tone: 'info' | 'success' | 'error';
  message: string;
}

interface PipCompanionProps {
  jobs: JobRecord[];
  settings: BotSettings | null;
  loading: boolean;
  highLoadActive: boolean;
  uploadOpen: boolean;
  toasts: CompanionToast[];
  reducedMotion: boolean;
  onToggleMotion: () => void;
  onCelebrate: () => void;
}

const STORAGE_KEY = 'subnest_pip_collapsed';

function readInitialCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function PipCompanion({
  jobs,
  settings,
  loading,
  highLoadActive,
  uploadOpen,
  toasts,
  reducedMotion,
  onToggleMotion,
  onCelebrate,
}: PipCompanionProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => readInitialCollapsed());
  const [burstMood, setBurstMood] = useState<PipMood | null>(null);
  const [burstNonce, setBurstNonce] = useState(0);
  const [whisper, setWhisper] = useState<string | null>(null);
  const clickIndexRef = useRef(0);
  const clickComboRef = useRef<{ count: number; lastMs: number }>({ count: 0, lastMs: 0 });
  const lastCelebrateMsRef = useRef(0);
  const burstTimerRef = useRef<number | null>(null);
  const prevJobStatsRef = useRef<{ completed: number; failed: number } | null>(null);
  const lastToastIdRef = useRef<string | null>(null);

  const activeCount = useMemo(
    () => jobs.filter((j) => isActiveJobStatus(j.status)).length,
    [jobs],
  );
  const queuedCount = useMemo(
    () => jobs.filter((j) => j.status === 'queued').length,
    [jobs],
  );
  const completedCount = useMemo(
    () => jobs.filter((j) => j.status === 'completed').length,
    [jobs],
  );
  const failedCount = useMemo(
    () => jobs.filter((j) => j.status === 'failed').length,
    [jobs],
  );

  const fireCelebrate = () => {
    const now = Date.now();
    if (now - lastCelebrateMsRef.current < 2500) return;
    lastCelebrateMsRef.current = now;
    onCelebrate();
  };

  const triggerBurst = (mood: PipMood, line: string, durationMs = 3000) => {
    setBurstMood(mood);
    setBurstNonce((n) => n + 1);
    setWhisper(line);
    if (burstTimerRef.current !== null) {
      window.clearTimeout(burstTimerRef.current);
    }
    burstTimerRef.current = window.setTimeout(() => {
      setBurstMood(null);
      setWhisper(null);
      burstTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    return () => {
      if (burstTimerRef.current !== null) {
        window.clearTimeout(burstTimerRef.current);
      }
    };
  }, []);

  // React to newly completed or failed jobs
  useEffect(() => {
    const prev = prevJobStatsRef.current;
    prevJobStatsRef.current = { completed: completedCount, failed: failedCount };
    if (!prev) return;

    if (failedCount > prev.failed) {
      triggerBurst('error', 'A job ran into an error', 3600);
    } else if (completedCount > prev.completed) {
      triggerBurst('cheer', 'Subtitles ready!', 3400);
      fireCelebrate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [completedCount, failedCount]);

  // React to new toast notifications
  useEffect(() => {
    const latest = toasts[toasts.length - 1];
    if (!latest || latest.id === lastToastIdRef.current) return;
    lastToastIdRef.current = latest.id;

    if (latest.tone === 'error') {
      triggerBurst('error', 'Heads up — check that alert', 3200);
    } else if (latest.tone === 'success') {
      triggerBurst('happy', 'All done!', 2600);
    }
  }, [toasts]);

  const queuePaused = Boolean(settings?.queuePaused);

  const derivedMood: PipMood = useMemo(() => {
    if (highLoadActive) return 'error';
    if (uploadOpen) return 'uploading';
    if (activeCount > 0) return 'working';
    if (loading || queuedCount > 0) return 'listening';
    if (queuePaused) return 'sleepy';
    return 'idle';
  }, [highLoadActive, uploadOpen, activeCount, loading, queuedCount, queuePaused]);

  const effectiveMood: PipMood = burstMood ?? derivedMood;

  const getContextLine = (): string => {
    if (highLoadActive) return 'Load is high — consider pausing';
    if (uploadOpen) return 'Ready for your media!';
    if (activeCount > 0) {
      return activeCount === 1
        ? 'Transcribing 1 job...'
        : `Transcribing ${activeCount} jobs...`;
    }
    if (queuedCount > 0) {
      return queuedCount === 1
        ? '1 job waiting in the nest'
        : `${queuedCount} jobs waiting in the nest`;
    }
    if (queuePaused) return 'Queue paused — resting';
    const playful = [
      'All quiet in the nest',
      'Headphones on and ready',
      'Drop media to start!',
      'Local Whisper standing by',
    ];
    const msg = playful[clickIndexRef.current % playful.length];
    clickIndexRef.current += 1;
    return msg;
  };

  const handleMascotClick = () => {
    const now = Date.now();
    if (now - clickComboRef.current.lastMs < 1400) {
      clickComboRef.current.count += 1;
    } else {
      clickComboRef.current.count = 1;
    }
    clickComboRef.current.lastMs = now;

    if (clickComboRef.current.count >= 3) {
      clickComboRef.current.count = 0;
      triggerBurst('cheer', 'Woohoo! Ready to transcribe!', 3000);
      fireCelebrate();
      return;
    }

    const line = getContextLine();
    const reaction: PipMood =
      highLoadActive ? 'error' : queuePaused ? 'listening' : 'happy';
    triggerBurst(reaction, line, 2800);
  };

  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next);
    if (next) {
      setWhisper(null);
      setBurstMood(null);
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage errors in private contexts
    }
  };

  const hasToasts = toasts.length > 0;
  // Lift smoothly above active toasts so nothing ever overlaps
  const verticalLiftClass = hasToasts
    ? '-translate-y-20 sm:-translate-y-24'
    : 'translate-y-0';

  if (collapsed) {
    return (
      <div
        className={`fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3.5 z-20 transition-transform duration-200 sm:bottom-5 sm:right-5 ${verticalLiftClass}`}
      >
        <button
          type="button"
          onClick={() => toggleCollapsed(false)}
          aria-label="Show Pip mascot companion"
          title="Show Pip"
          className="flex h-10 w-10 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] shadow-sm transition-transform duration-150 hover:scale-105 dark:border-[#334155] dark:bg-[#0F172A]"
        >
          <PipMascot mood={effectiveMood} size="xs" />
        </button>
      </div>
    );
  }

  return (
    <div
      className={`pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3.5 z-20 flex flex-col items-end gap-1.5 transition-transform duration-200 sm:bottom-5 sm:right-5 ${verticalLiftClass}`}
    >
      {whisper && (
        <div
          role="status"
          aria-live="polite"
          className="pip-whisper pointer-events-auto max-w-[210px] rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-right text-[11px] font-medium leading-snug text-[#0F172A] shadow-sm tabular-nums dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
        >
          {whisper}
        </div>
      )}

      <div className="group pointer-events-auto relative">
        <button
          type="button"
          onClick={onToggleMotion}
          aria-label={reducedMotion ? 'Turn on animations' : 'Reduce animations'}
          title={reducedMotion ? 'Animations reduced — click to enable' : 'Animations on — click to reduce'}
          className={`absolute -left-1 -top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full border shadow-xs transition-all duration-150 focus-visible:opacity-100 group-hover:opacity-100 ${
            reducedMotion
              ? 'border-[#CBD5E1] bg-[#F1F5F9] text-[#64748B] opacity-100 dark:border-[#475569] dark:bg-[#1E293B] dark:text-[#94A3B8]'
              : 'border-[#E2E8F0] bg-[#FFFFFF] text-[#2563EB] opacity-0 hover:text-[#1D4ED8] dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#60A5FA]'
          }`}
        >
          <Sparkles className="h-2.5 w-2.5" />
        </button>

        <button
          type="button"
          onClick={() => toggleCollapsed(true)}
          aria-label="Minimize Pip mascot companion"
          title="Hide Pip"
          className="absolute -right-1 -top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B] opacity-0 shadow-xs transition-opacity duration-150 hover:text-[#0F172A] focus-visible:opacity-100 group-hover:opacity-100 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
        >
          <X className="h-3 w-3" />
        </button>

        <button
          type="button"
          onClick={handleMascotClick}
          aria-label={`Pip mascot — ${effectiveMood}. Click for status`}
          title="Click Pip (tap 3× to cheer!)"
          className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-sm transition-transform duration-150 hover:-translate-y-1 hover:scale-105 active:scale-95 sm:h-[62px] sm:w-[62px] dark:border-[#334155] dark:bg-[#0F172A]"
        >
          <PipMascot
            key={burstMood === 'cheer' ? `cheer-${burstNonce}` : 'pip'}
            mood={effectiveMood}
            size="sm"
            className="h-10 w-10 sm:h-12 sm:w-12"
          />
        </button>
      </div>
    </div>
  );
}
