import { useCallback, useEffect, useState } from 'react';

export type MotionPreference = 'full' | 'reduced';

const STORAGE_KEY = 'subnest_motion_pref';

function readStoredPreference(): MotionPreference | null {
  try {
    const val = window.localStorage.getItem(STORAGE_KEY);
    if (val === 'full' || val === 'reduced') return val;
    return null;
  } catch {
    return null;
  }
}

function readOsPrefersReduced(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function useMotionPreference() {
  const [userOverride, setUserOverride] = useState<MotionPreference | null>(() =>
    typeof window === 'undefined' ? null : readStoredPreference(),
  );
  const [osReduced, setOsReduced] = useState<boolean>(() => readOsPrefersReduced());

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setOsReduced(event.matches);
    setOsReduced(mq.matches);
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    }
    return undefined;
  }, []);

  const effectiveMotion: MotionPreference = userOverride ?? (osReduced ? 'reduced' : 'full');
  const reducedMotion = effectiveMotion === 'reduced';

  useEffect(() => {
    document.documentElement.dataset.motion = effectiveMotion;
  }, [effectiveMotion]);

  const setMotionPreference = useCallback((next: MotionPreference) => {
    setUserOverride(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors in private browsing contexts
    }
  }, []);

  const toggleMotion = useCallback(() => {
    setMotionPreference(reducedMotion ? 'full' : 'reduced');
  }, [reducedMotion, setMotionPreference]);

  return {
    effectiveMotion,
    reducedMotion,
    userOverride,
    osReduced,
    setMotionPreference,
    toggleMotion,
  };
}
