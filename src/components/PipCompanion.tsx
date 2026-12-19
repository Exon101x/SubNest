import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Sparkles, X } from 'lucide-react';
import type { BotSettings, JobRecord } from '../shared/types.ts';
import { isActiveJobStatus } from '../lib/formatters.ts';
import { PipMascot, type PipMood } from './PipMascot.tsx';
import { PipRoamingStage, type RoamAdventure } from './PipRoamingStage.tsx';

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
  overlayOpen?: boolean;
  toasts: CompanionToast[];
  reducedMotion: boolean;
  onToggleMotion: () => void;
  onCelebrate: () => void;
}

const STORAGE_KEY = 'subnest_pip_collapsed';
const ALL_ADVENTURES: readonly RoamAdventure[] = ['swoop', 'peek', 'parachute', 'chase', 'hop'];

function readInitialCollapsed(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function hasFinePointer(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true;
  return !window.matchMedia('(pointer: coarse)').matches;
}

function shuffle<T>(list: readonly T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function PipCompanion({
  jobs,
  settings,
  loading,
  highLoadActive,
  uploadOpen,
  overlayOpen = false,
  toasts,
  reducedMotion,
  onToggleMotion,
  onCelebrate,
}: PipCompanionProps) {
  const [collapsed, setCollapsed] = useState<boolean>(() => readInitialCollapsed());
  const [burstMood, setBurstMood] = useState<PipMood | null>(null);
  const [burstNonce, setBurstNonce] = useState(0);
  const [whisper, setWhisper] = useState<string | null>(null);
  const [activeAdventure, setActiveAdventure] = useState<RoamAdventure | null>(null);
  const [adventureNonce, setAdventureNonce] = useState(0);
  const [forceReturnKey, setForceReturnKey] = useState(0);
  const [justLanded, setJustLanded] = useState(false);
  const [tabVisible, setTabVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : document.visibilityState === 'visible',
  );

  const homeButtonRef = useRef<HTMLButtonElement | null>(null);
  const bagRef = useRef<RoamAdventure[]>([]);
  const lastAdventureRef = useRef<RoamAdventure | null>(null);
  const isRoamingRef = useRef(false);
  const roamLaunchMsRef = useRef(0);
  const clickIndexRef = useRef(0);
  const clickComboRef = useRef<{ count: number; lastMs: number }>({ count: 0, lastMs: 0 });
  const lastCelebrateMsRef = useRef(0);
  const burstTimerRef = useRef<number | null>(null);
  const roamTimerRef = useRef<number | null>(null);
  const landTimerRef = useRef<number | null>(null);
  const prevJobStatsRef = useRef<{ completed: number; failed: number } | null>(null);
  const lastToastIdRef = useRef<string | null>(null);
  isRoamingRef.current = activeAdventure !== null;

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

  const fireCelebrate = useCallback(() => {
    const now = Date.now();
    if (now - lastCelebrateMsRef.current < 2500) return;
    lastCelebrateMsRef.current = now;
    onCelebrate();
  }, [onCelebrate]);

  const pickNextAdventure = useCallback((): RoamAdventure => {
    const allowed = hasFinePointer()
      ? ALL_ADVENTURES
      : ALL_ADVENTURES.filter((a) => a !== 'chase');
    if (bagRef.current.length === 0) {
      bagRef.current = shuffle(allowed);
      // Avoid repeating the previous adventure right away when refilling
      if (bagRef.current.length > 1 && bagRef.current[0] === lastAdventureRef.current) {
        const swap = bagRef.current.shift()!;
        bagRef.current.push(swap);
      }
    }
    let next = bagRef.current.shift()!;
    if (!allowed.includes(next)) {
      next = allowed[0];
    }
    lastAdventureRef.current = next;
    return next;
  }, []);

  const launchAdventure = useCallback(() => {
    if (collapsed || reducedMotion || overlayOpen || !tabVisible) return;
    const next = pickNextAdventure();
    roamLaunchMsRef.current = Date.now();
    setWhisper(null);
    setBurstMood(null);
    setActiveAdventure(next);
    setAdventureNonce((n) => n + 1);
  }, [collapsed, reducedMotion, overlayOpen, tabVisible, pickNextAdventure]);

  const recallHome = useCallback(() => {
    setForceReturnKey((k) => k + 1);
  }, []);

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
      if (roamTimerRef.current !== null) {
        window.clearTimeout(roamTimerRef.current);
      }
      if (landTimerRef.current !== null) {
        window.clearTimeout(landTimerRef.current);
      }
    };
  }, []);

  // Track browser tab visibility so hidden tabs pause roaming cleanly
  useEffect(() => {
    const onVisibility = () => {
      setTabVisible(document.visibilityState === 'visible');
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // Clear immediately when collapsed, reduced motion, or tab is hidden (rAF pauses in hidden tabs)
  useEffect(() => {
    if (collapsed || reducedMotion || !tabVisible) {
      if (activeAdventure !== null) setActiveAdventure(null);
      return;
    }
    if (overlayOpen && activeAdventure !== null) {
      recallHome();
    }
  }, [collapsed, reducedMotion, overlayOpen, tabVisible, activeAdventure, recallHome]);

  // Randomized 20-40 second roaming scheduler when perched quietly at home
  useEffect(() => {
    if (roamTimerRef.current !== null) {
      window.clearTimeout(roamTimerRef.current);
      roamTimerRef.current = null;
    }
    if (collapsed || reducedMotion || overlayOpen || !tabVisible || activeAdventure !== null) {
      return;
    }
    const delayMs = 20000 + Math.floor(Math.random() * 20000);
    roamTimerRef.current = window.setTimeout(() => {
      roamTimerRef.current = null;
      launchAdventure();
    }, delayMs);
    return () => {
      if (roamTimerRef.current !== null) {
        window.clearTimeout(roamTimerRef.current);
        roamTimerRef.current = null;
      }
    };
  }, [collapsed, reducedMotion, overlayOpen, tabVisible, activeAdventure, launchAdventure]);

  // React to newly completed or failed jobs (and hurry home if away)
  useEffect(() => {
    const prev = prevJobStatsRef.current;
    prevJobStatsRef.current = { completed: completedCount, failed: failedCount };
    if (!prev) return;

    if (failedCount > prev.failed) {
      if (isRoamingRef.current) recallHome();
      triggerBurst('error', 'A job ran into an error', 3600);
    } else if (completedCount > prev.completed) {
      if (isRoamingRef.current) recallHome();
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

  const handleMascotClick = (e: MouseEvent<HTMLButtonElement>) => {
    // Shift-click sends Pip off immediately on a roaming trip
    if (e.shiftKey && !reducedMotion && !overlayOpen && activeAdventure === null) {
      launchAdventure();
      return;
    }

    // Clicking the empty nest recalls Pip home (unless it's the rapid 3rd click after double-click launch)
    if (activeAdventure !== null) {
      if (Date.now() - roamLaunchMsRef.current < 420) {
        fireCelebrate();
        return;
      }
      recallHome();
      return;
    }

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

  const handleMascotDoubleClick = () => {
    if (reducedMotion || overlayOpen || activeAdventure !== null) return;
    clickComboRef.current.count = 0;
    launchAdventure();
  };

  const handleRoamCheer = useCallback(
    (_quip: string) => {
      fireCelebrate();
    },
    [fireCelebrate],
  );

  const handleRoamComplete = useCallback(() => {
    setActiveAdventure(null);
    setJustLanded(true);
    if (landTimerRef.current !== null) {
      window.clearTimeout(landTimerRef.current);
    }
    landTimerRef.current = window.setTimeout(() => {
      setJustLanded(false);
      landTimerRef.current = null;
    }, 380);
  }, []);

  const toggleCollapsed = (next: boolean) => {
    setCollapsed(next);
    if (next) {
      setWhisper(null);
      setBurstMood(null);
      setActiveAdventure(null);
    }
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? '1' : '0');
    } catch {
      // Ignore storage errors in private contexts
    }
  };

  const isRoaming = activeAdventure !== null;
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
    <>
      <PipRoamingStage
        adventure={activeAdventure}
        adventureNonce={adventureNonce}
        homeRef={homeButtonRef}
        reducedMotion={reducedMotion}
        forceReturnKey={forceReturnKey}
        onCheer={handleRoamCheer}
        onComplete={handleRoamComplete}
      />

      <div
        className={`pointer-events-none fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-3.5 z-20 flex flex-col items-end gap-1.5 transition-transform duration-200 sm:bottom-5 sm:right-5 ${verticalLiftClass}`}
      >
        {whisper && !isRoaming && (
          <div
            role="status"
            aria-live="polite"
            className="pip-whisper pointer-events-auto max-w-[210px] rounded-md border border-[#E2E8F0] bg-[#FFFFFF] px-2.5 py-1.5 text-right text-[11px] font-medium leading-snug text-[#0F172A] shadow-sm tabular-nums dark:border-[#334155] dark:bg-[#0F172A] dark:text-[#F1F5F9]"
          >
            {whisper}
          </div>
        )}

        <div className="group pointer-events-auto relative">
          {!isRoaming &&
            (effectiveMood === 'working' ||
              effectiveMood === 'uploading' ||
              effectiveMood === 'happy' ||
              effectiveMood === 'cheer') && (
              <span
                aria-hidden="true"
                className={`sn-pip-halo pointer-events-none absolute -inset-1 rounded-2xl border-2 ${
                  effectiveMood === 'cheer' || effectiveMood === 'happy'
                    ? 'border-[#22C55E] dark:border-[#4ADE80]'
                    : 'border-[#3B82F6] dark:border-[#60A5FA]'
                }`}
              />
            )}

          <button
            type="button"
            onClick={onToggleMotion}
            aria-label={reducedMotion ? 'Turn on animations' : 'Reduce animations'}
            title={reducedMotion ? 'Animations reduced — click to enable' : 'Animations on — click to reduce'}
            className={`sn-btn-press absolute -left-1 -top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full border shadow-xs focus-visible:opacity-100 group-hover:opacity-100 ${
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
            className="sn-btn-press absolute -right-1 -top-1 z-10 flex h-5 w-5 items-center justify-center rounded-full border border-[#E2E8F0] bg-[#FFFFFF] text-[#64748B] opacity-0 shadow-xs hover:text-[#0F172A] focus-visible:opacity-100 group-hover:opacity-100 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
          >
            <X className="h-3 w-3" />
          </button>

          <button
            ref={homeButtonRef}
            type="button"
            onClick={handleMascotClick}
            onDoubleClick={handleMascotDoubleClick}
            aria-label={
              isRoaming
                ? 'Pip is out exploring. Click to call back to the nest'
                : `Pip mascot — ${effectiveMood}. Click for status or double-click to send roaming`
            }
            title={
              isRoaming
                ? 'Pip is out roaming — click to call home'
                : 'Click for status · Double-click (or Shift-click) to roam!'
            }
            className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-sm transition-transform duration-200 hover:-translate-y-1.5 hover:scale-110 active:scale-90 sm:h-[62px] sm:w-[62px] dark:border-[#334155] dark:bg-[#0F172A]"
          >
            <PipMascot
              key={burstMood === 'cheer' ? `cheer-${burstNonce}` : 'pip'}
              mood={effectiveMood}
              size="sm"
              nestEmpty={isRoaming}
              className={`h-10 w-10 sm:h-12 sm:w-12 ${!isRoaming && justLanded ? 'pip-nest-land' : ''}`}
            />
          </button>
        </div>
      </div>
    </>
  );
}
