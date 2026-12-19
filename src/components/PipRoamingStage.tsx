import { useEffect, useRef, useState, type RefObject } from 'react';
import { PipMascot, type PipMood } from './PipMascot.tsx';

export type RoamAdventure = 'swoop' | 'peek' | 'parachute' | 'chase' | 'hop';

interface PipRoamingStageProps {
  adventure: RoamAdventure | null;
  adventureNonce: number;
  homeRef: RefObject<HTMLButtonElement | null>;
  reducedMotion: boolean;
  forceReturnKey: number;
  onCheer: (quip: string) => void;
  onComplete: () => void;
}

const ADVENTURE_QUIPS: Record<RoamAdventure, readonly string[]> = {
  swoop: [
    'On a quick soundcheck.',
    'Riding the audio wave!',
    'Humming a caption beat.',
    'Clear skies above the queue.',
  ],
  peek: [
    'Just checking in.',
    'Psst — captions look crisp!',
    'Peek-a-boo!',
    'Keeping an ear out.',
  ],
  parachute: [
    'Soft landing ahead.',
    'Incoming from above!',
    'Floating past the nest.',
    'Air drop of good vibes.',
  ],
  chase: [
    "Tag, you're it!",
    'Where are we clicking?',
    'Wait up!',
    'Right behind you!',
  ],
  hop: [
    'Stretching my wings.',
    'Boing, boing, boing!',
    'Quick lap before work.',
    'Caption cardio!',
  ],
};

const CHEER_QUIPS = [
  'Woohoo!',
  'Nice catch!',
  'High-wing!',
  'Beep boop, yay!',
] as const;

const NOTE_POOL_SIZE = 10;

function pickRandom<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

function clamp(value: number, min: number, max: number): number {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  return Math.max(lo, Math.min(hi, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Frame-rate-independent exponential smoothing (60Hz / 120Hz / 144Hz identical). */
function damp(current: number, target: number, lambda: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-lambda * dt));
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function easeInCubic(t: number): number {
  return t * t * t;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - ((-2 * t + 2) ** 3) / 2;
}

function easeOutBack(t: number): number {
  const c1 = 1.45;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
}

function cubicBezier(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const u = 1 - t;
  return u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
}

function getHomeCenter(homeRef: RefObject<HTMLButtonElement | null>): { x: number; y: number } {
  const rect = homeRef.current?.getBoundingClientRect();
  if (rect && rect.width > 0 && rect.height > 0) {
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    };
  }
  return {
    x: window.innerWidth - 52,
    y: window.innerHeight - 52,
  };
}

type PeekEdge = 'left' | 'top' | 'corner';

export function PipRoamingStage({
  adventure,
  adventureNonce,
  homeRef,
  reducedMotion,
  forceReturnKey,
  onCheer,
  onComplete,
}: PipRoamingStageProps) {
  const [mood, setMood] = useState<PipMood>('happy');
  const [showParachute, setShowParachute] = useState(false);
  const [isFlying, setIsFlying] = useState(true);
  const [cheering, setCheering] = useState(false);
  const [quip, setQuip] = useState<string | null>(null);
  const [bubbleFlipX, setBubbleFlipX] = useState<'left' | 'right'>('left');
  const [bubbleFlipY, setBubbleFlipY] = useState<'above' | 'below'>('above');
  const [bubbleInsetLeft, setBubbleInsetLeft] = useState(false);

  const actorRef = useRef<HTMLDivElement | null>(null);
  const spriteWrapRef = useRef<HTMLDivElement | null>(null);
  const shadowRef = useRef<HTMLDivElement | null>(null);
  const noteRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });

  const phaseRef = useRef<'active' | 'cheer' | 'return'>('active');
  const phaseStartRef = useRef<number>(0);
  const currentPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const currentVelRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const cheerStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const returnStartRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const returnCtrlRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const returnDurRef = useRef<number>(620);
  const forceReturnSeenRef = useRef<number>(forceReturnKey);
  const onCheerRef = useRef(onCheer);
  const onCompleteRef = useRef(onComplete);
  onCheerRef.current = onCheer;
  onCompleteRef.current = onComplete;

  // Track latest pointer globally (only used by cursor-chase adventure)
  useEffect(() => {
    const handleMove = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' || e.pointerType === 'pen') {
        pointerRef.current = { x: e.clientX, y: e.clientY, active: true };
      }
    };
    const handleLeave = () => {
      pointerRef.current.active = false;
    };
    window.addEventListener('pointermove', handleMove, { passive: true });
    document.addEventListener('mouseleave', handleLeave);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      document.removeEventListener('mouseleave', handleLeave);
    };
  }, []);

  // Interrupt current trip gracefully with momentum-preserving return curve
  useEffect(() => {
    if (forceReturnKey === forceReturnSeenRef.current) return;
    forceReturnSeenRef.current = forceReturnKey;
    if (!adventure) return;
    if (phaseRef.current !== 'return') {
      const pos = currentPosRef.current;
      const vel = currentVelRef.current;
      const home = getHomeCenter(homeRef);
      const dist = Math.hypot(home.x - pos.x, home.y - pos.y);
      phaseRef.current = 'return';
      phaseStartRef.current = performance.now();
      returnStartRef.current = { ...pos };
      returnCtrlRef.current = {
        x: pos.x + clamp(vel.x * 0.22, -160, 160),
        y: pos.y + clamp(vel.y * 0.22, -160, 80) - Math.min(90, dist * 0.2),
      };
      returnDurRef.current = clamp(420 + dist * 0.42, 460, 820);
      setShowParachute(false);
      setIsFlying(true);
      setCheering(false);
      setQuip(null);
      setBubbleInsetLeft(false);
    }
  }, [forceReturnKey, adventure, homeRef]);

  // Main 60-120fps smoothed roaming choreography loop
  useEffect(() => {
    if (!adventure) return;
    if (reducedMotion) {
      onCompleteRef.current();
      return;
    }

    const actor = actorRef.current;
    const spriteWrap = spriteWrapRef.current;
    const shadow = shadowRef.current;
    if (!actor || !spriteWrap) return;

    const getMetrics = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isNarrow = vw < 640;
      const birdSize = isNarrow ? 50 : 62;
      const half = birdSize / 2;
      const floorY = vh - half - (isNarrow ? 22 : 28);
      return { vw, vh, isNarrow, birdSize, half, floorY };
    };

    const initialMetrics = getMetrics();
    const home = getHomeCenter(homeRef);

    // Initialize state for this adventure
    phaseRef.current = 'active';
    const startMs = performance.now();
    phaseStartRef.current = startMs;
    setCheering(false);
    setQuip(pickRandom(ADVENTURE_QUIPS[adventure]));

    // Randomize per-adventure parameters
    const peekEdge: PeekEdge = pickRandom(['left', 'top', 'corner'] as const);
    const parachuteStartXRatio = lerp(0.24, 0.72, Math.random());
    const swoopPeakYRatio = 0.23 + Math.random() * 0.14;

    // Seed initial position synchronously so actor never flashes at (0, 0)
    const initX =
      adventure === 'parachute'
        ? initialMetrics.vw * parachuteStartXRatio
        : adventure === 'peek'
          ? -initialMetrics.half - 24
          : home.x;
    const initY =
      adventure === 'parachute'
        ? -72
        : adventure === 'peek'
          ? peekEdge === 'top'
            ? -initialMetrics.half - 24
            : initialMetrics.vh * 0.44
          : home.y;

    currentPosRef.current = { x: initX, y: initY };
    currentVelRef.current = { x: 0, y: 0 };
    actor.style.transform = `translate3d(${(initX - initialMetrics.half).toFixed(2)}px, ${(initY - initialMetrics.half).toFixed(2)}px, 0)`;
    actor.style.opacity = '1';
    actor.dataset.showQuip = '0';
    spriteWrap.style.transform = 'scale(1, 1) rotate(0deg)';
    setBubbleInsetLeft(adventure === 'peek' && (peekEdge === 'left' || peekEdge === 'corner'));

    // Continuous smoothed kinematics (prevents every single-frame flip, tilt, or scale snap)
    let smoothFacing = adventure === 'peek' ? 1 : -1;
    let smoothRotate = 0;
    let smoothScaleX = 1;
    let smoothScaleY = 1;
    let prevX = initX;
    let prevY = initY;

    // Cursor-chase critically damped spring state (frame-rate independent)
    let chaseX = home.x;
    let chaseY = home.y;
    let chaseVelX = 0;
    let chaseVelY = 0;
    let chaseFacingTarget = -1;

    // Musical note trail emitter pool
    let noteCursor = 0;
    let lastNoteMs = 0;
    const clearNotes = () => {
      for (const el of noteRefs.current) {
        if (!el) continue;
        el.classList.remove('pip-roam-note');
        el.style.opacity = '0';
      }
    };
    const spawnNote = (x: number, y: number) => {
      const el = noteRefs.current[noteCursor % NOTE_POOL_SIZE];
      noteCursor += 1;
      if (!el) return;
      el.classList.remove('pip-roam-note');
      el.textContent = noteCursor % 3 === 0 ? '♫' : '♪';
      el.style.transform = '';
      el.style.left = `${x.toFixed(1)}px`;
      el.style.top = `${y.toFixed(1)}px`;
      void el.offsetWidth;
      el.classList.add('pip-roam-note');
    };
    const setShadow = (visible: boolean, x: number, floorY: number, half: number, scale: number, opacity: number) => {
      if (!shadow) return;
      if (!visible) {
        shadow.style.opacity = '0';
        return;
      }
      shadow.style.opacity = opacity.toFixed(3);
      shadow.style.transform = `translate3d(${(x - 18).toFixed(2)}px, ${(floorY + half - 4).toFixed(2)}px, 0) scale(${scale.toFixed(3)}, 1)`;
    };

    clearNotes();
    setShadow(false, 0, 0, initialMetrics.half, 1, 0);

    if (adventure === 'swoop') {
      setMood('happy');
      setShowParachute(false);
      setIsFlying(true);
    } else if (adventure === 'peek') {
      setMood('listening');
      setShowParachute(false);
      setIsFlying(false);
    } else if (adventure === 'parachute') {
      setMood('happy');
      setShowParachute(true);
      setIsFlying(false);
    } else if (adventure === 'chase') {
      setMood('working');
      setShowParachute(false);
      setIsFlying(true);
    } else if (adventure === 'hop') {
      setMood('happy');
      setShowParachute(false);
      setIsFlying(false);
    }

    let lastBubbleFlipX: 'left' | 'right' = 'left';
    let lastBubbleFlipY: 'above' | 'below' = 'above';
    const updateBubblePlacement = (x: number, y: number, vw: number) => {
      const nextX: 'left' | 'right' =
        adventure === 'parachute'
          ? x > vw * 0.55
            ? 'left'
            : 'right'
          : x < 210
            ? 'right'
            : 'left';
      const nextY: 'above' | 'below' = y < 120 ? 'below' : 'above';
      if (nextX !== lastBubbleFlipX) {
        lastBubbleFlipX = nextX;
        setBubbleFlipX(nextX);
      }
      if (nextY !== lastBubbleFlipY) {
        lastBubbleFlipY = nextY;
        setBubbleFlipY(nextY);
      }
    };

    const startReturn = (now: number, curHome: { x: number; y: number }) => {
      const pos = currentPosRef.current;
      const vel = currentVelRef.current;
      const dist = Math.hypot(curHome.x - pos.x, curHome.y - pos.y);
      phaseRef.current = 'return';
      phaseStartRef.current = now;
      returnStartRef.current = { ...pos };
      // Inherit a soft fraction of exit momentum so the arc never bends sharply
      returnCtrlRef.current = {
        x: pos.x + clamp(vel.x * 0.24, -180, 180),
        y: pos.y + clamp(vel.y * 0.24, -180, 90) - Math.min(96, dist * 0.22),
      };
      returnDurRef.current = clamp(460 + dist * 0.45, 520, 880);
      setShowParachute(false);
      setIsFlying(true);
      setCheering(false);
      setBubbleInsetLeft(false);
      setQuip(null);
    };

    let rafId = 0;
    let prevNow = startMs;
    let parachuteDetached = false;

    const frame = (now: number) => {
      // Clamp dt defensively against frame drops / tab throttling spikes
      const dt = Math.min(0.034, Math.max(0.001, (now - prevNow) / 1000));
      prevNow = now;
      const { vw: curVw, vh: curVh, half, floorY: curFloorY, isNarrow } = getMetrics();
      const curHome = getHomeCenter(homeRef);
      const elapsed = now - phaseStartRef.current;

      let x = currentPosRef.current.x;
      let y = currentPosRef.current.y;
      let targetFacing = smoothFacing >= 0 ? 1 : -1;
      let targetRotate = 0;
      let targetScaleX = 1;
      let targetScaleY = 1;
      let showQuipWindow = true;
      let shadowOn = false;
      let shadowScale = 1;
      let shadowOpacity = 0;
      let rotLambda = 11;
      let facingLambda = 14;
      let scaleLambda = 15;

      if (phaseRef.current === 'cheer') {
        const p = Math.min(1, elapsed / 920);
        // Bounded smooth celebratory bounce right in place
        x = cheerStartRef.current.x;
        y = clamp(
          cheerStartRef.current.y - Math.sin(p * Math.PI) * 26,
          half + 16,
          curVh - half - 16,
        );
        targetFacing = 1;
        targetRotate = 0;
        targetScaleX = 1;
        targetScaleY = 1;
        showQuipWindow = true;
        if (p >= 1) {
          startReturn(now, curHome);
        }
      } else if (phaseRef.current === 'return') {
        const dur = returnDurRef.current;
        const p = Math.min(1, elapsed / dur);
        const e = easeInOutCubic(p);
        // Momentum-preserving cubic Bézier landing into the nest
        const ctrl2X = curHome.x;
        const ctrl2Y = curHome.y - 46;
        x = cubicBezier(returnStartRef.current.x, returnCtrlRef.current.x, ctrl2X, curHome.x, e);
        y = cubicBezier(returnStartRef.current.y, returnCtrlRef.current.y, ctrl2Y, curHome.y, e);

        const vx = (x - prevX) / dt;
        const vy = (y - prevY) / dt;
        const dxHome = curHome.x - x;
        if (Math.abs(vx) > 28) targetFacing = vx >= 0 ? 1 : -1;
        else if (Math.abs(dxHome) > 10) targetFacing = dxHome >= 0 ? 1 : -1;

        targetRotate = clamp(vx * 0.028 + vy * 0.012, -20, 20) * (1 - easeInCubic(p));
        // Softly settle down to match home-perch mascot size on touchdown
        const landScale = lerp(1, 0.88, easeInCubic(Math.max(0, (p - 0.65) / 0.35)));
        targetScaleX = landScale;
        targetScaleY = landScale;
        showQuipWindow = false;

        if (p >= 1) {
          clearNotes();
          setShadow(false, 0, 0, half, 1, 0);
          onCompleteRef.current();
          return;
        }
      } else if (adventure === 'swoop') {
        const dur = 6400;
        const p = elapsed / dur;
        if (p >= 1) {
          startReturn(now, curHome);
        } else {
          // Smooth C¹-continuous figure-S sky ribbon anchored smoothly at home
          const swoopPeakY = clamp(curVh * swoopPeakYRatio, 84, curVh * 0.44);
          const spanX = clamp(curVw * 0.38, 120, curVw * 0.42);
          const centerX = curVw * 0.5;
          const ampY = clamp(curVh * 0.11, 34, 86);
          const env = Math.sin(p * Math.PI); // 0 at takeoff & landing, 1 across flight
          const smoothEnv = env * env * (3 - 2 * env);

          // Single smooth horizontal sweep from home -> left -> right -> smooth bank toward home
          const pathT = easeInOutCubic(p);
          const ribbonX = centerX - Math.sin(pathT * Math.PI * 2) * spanX;
          const ribbonY = swoopPeakY + Math.sin(pathT * Math.PI * 3) * ampY;

          x = lerp(curHome.x, ribbonX, smoothEnv);
          y = lerp(curHome.y, ribbonY, smoothEnv) - Math.sin(p * Math.PI) * 28;

          const vx = (x - prevX) / dt;
          const vy = (y - prevY) / dt;
          if (Math.abs(vx) > 20) targetFacing = vx >= 0 ? 1 : -1;
          // Velocity-driven banking (nose tilts gently up when rising, forward when diving)
          targetRotate = clamp(vx * 0.022 + vy * 0.018 * targetFacing, -18, 18);
          targetScaleX = 1 + Math.min(0.06, Math.abs(vx) * 0.00012);
          targetScaleY = 1 - Math.min(0.04, Math.abs(vx) * 0.00008);
          rotLambda = 9;
          facingLambda = 13;
          showQuipWindow = p > 0.09 && p < 0.87;

          if (now - lastNoteMs > 270 && p > 0.05 && p < 0.92) {
            lastNoteMs = now;
            spawnNote(x - targetFacing * 20, y - 4);
          }
        }
      } else if (adventure === 'peek') {
        const dur = 4600;
        const p = elapsed / dur;
        if (p >= 1) {
          onCompleteRef.current();
          return;
        }
        // Playful overshoot peek-in, gentle living figure-8 float, smooth duck-out
        const slideT =
          p < 0.24
            ? easeOutBack(p / 0.24)
            : p < 0.78
              ? 1
              : 1 - easeInCubic((p - 0.78) / 0.22);
        const holdEnv = p >= 0.2 && p < 0.8 ? Math.sin(((p - 0.2) / 0.6) * Math.PI) : 0;
        const bobX = Math.sin(elapsed * 0.0034) * 3.5 * holdEnv;
        const bobY = Math.sin(elapsed * 0.0061) * 5.2 * holdEnv;

        if (peekEdge === 'left') {
          const maxPeekY = Math.max(96, curVh - 120);
          const targetY = clamp(curVh * 0.44, Math.min(140, maxPeekY), maxPeekY);
          x = lerp(-half - 18, half - 14, slideT) + bobX;
          y = targetY + bobY;
          targetRotate = 32 * clamp(slideT, 0, 1.1) + Math.sin(elapsed * 0.0042) * 4 * holdEnv;
        } else if (peekEdge === 'top') {
          const maxPeekX = Math.max(100, curVw - 140);
          const targetX = clamp(curVw * 0.42, Math.min(140, maxPeekX), maxPeekX);
          x = targetX + bobX;
          y = lerp(-half - 18, half + 8, slideT) + bobY * 0.7;
          targetRotate = 165 * clamp(slideT, 0, 1.05) + Math.sin(elapsed * 0.0042) * 4 * holdEnv;
        } else {
          x = lerp(-half - 12, half - 6, slideT) + bobX * 0.6;
          y = lerp(-half - 12, half + 12, slideT) + bobY * 0.6;
          targetRotate = 132 * clamp(slideT, 0, 1.06) + Math.sin(elapsed * 0.0042) * 4 * holdEnv;
        }
        targetFacing = 1;
        rotLambda = 16;
        showQuipWindow = p > 0.22 && p < 0.78;
      } else if (adventure === 'parachute') {
        const dur = 7200;
        const p = elapsed / dur;
        if (p >= 1) {
          startReturn(now, curHome);
        } else {
          const startX = curVw * parachuteStartXRatio;
          const startY = -72;
          const endY = curVh - half - (isNarrow ? 26 : 34);
          if (p < 0.85) {
            const descentT = p / 0.85;
            // Smooth parachute flare deceleration near ground touchdown
            const easedY = 1 - (1 - descentT) ** 1.38;
            const swayFade = (1 - descentT) ** 0.75;
            const swayPhase = descentT * Math.PI * 4.2;
            const sway = Math.sin(swayPhase) * 48 * swayFade;
            x = clamp(startX + sway, half + 20, curVw - half - 20);
            y = lerp(startY, endY, easedY);
            targetFacing = 1;
            // Smooth pendulum tilt trailing slightly behind sway
            targetRotate = Math.cos(swayPhase) * 15 * swayFade;
            rotLambda = 8;

            if (descentT > 0.56) {
              shadowOn = true;
              const prox = (descentT - 0.56) / 0.44;
              shadowScale = lerp(0.32, 1, easeOutCubic(prox));
              shadowOpacity = lerp(0.04, 0.22, prox);
            }
            showQuipWindow = descentT > 0.14 && descentT < 0.94;
          } else {
            if (!parachuteDetached) {
              parachuteDetached = true;
              setShowParachute(false);
              setIsFlying(true);
              // Hand straight off to the smooth Bézier return arc with zero snap!
              startReturn(now, curHome);
            }
          }
        }
      } else if (adventure === 'chase') {
        const dur = 5400;
        const p = elapsed / dur;
        if (p >= 1) {
          startReturn(now, curHome);
        } else {
          const targetSide = pointerRef.current.x > curVw * 0.65 ? -60 : 60;
          const hoverBob = Math.sin(elapsed * 0.0052) * 8;
          const targetX = pointerRef.current.active
            ? clamp(pointerRef.current.x + targetSide, half + 18, curVw - half - 18)
            : curVw * 0.5 + Math.cos(elapsed * 0.0021) * Math.min(180, curVw * 0.26);
          const targetY = pointerRef.current.active
            ? clamp(pointerRef.current.y - 44 + hoverBob, half + 68, curVh - half - 22)
            : curVh * 0.42 + Math.sin(elapsed * 0.003) * 64;

          // True frame-rate-independent critically damped spring (ζ = 1)
          const omega = 5.4;
          const exp = Math.exp(-omega * dt);
          const dx = chaseX - targetX;
          const dy = chaseY - targetY;
          const tempX = (chaseVelX + omega * dx) * dt;
          const tempY = (chaseVelY + omega * dy) * dt;
          chaseVelX = (chaseVelX - omega * tempX) * exp;
          chaseVelY = (chaseVelY - omega * tempY) * exp;
          chaseX = targetX + (dx + tempX) * exp;
          chaseY = targetY + (dy + tempY) * exp;

          x = clamp(chaseX, half + 14, curVw - half - 14);
          y = clamp(chaseY, half + 54, curVh - half - 18);

          if (Math.abs(chaseVelX) > 22) chaseFacingTarget = chaseVelX >= 0 ? 1 : -1;
          targetFacing = chaseFacingTarget;
          targetRotate = clamp(chaseVelX * 0.032 + chaseVelY * 0.012 * targetFacing, -22, 22);
          targetScaleX = 1 + Math.min(0.06, Math.hypot(chaseVelX, chaseVelY) * 0.00012);
          targetScaleY = 1 - Math.min(0.04, Math.hypot(chaseVelX, chaseVelY) * 0.00008);
          rotLambda = 11;
          facingLambda = 14;
          showQuipWindow = p > 0.12 && p < 0.9;
        }
      } else if (adventure === 'hop') {
        const dur = 6000;
        const p = elapsed / dur;
        if (p >= 1) {
          startReturn(now, curHome);
        } else {
          const hopLeftX = clamp(curVw * 0.18, 48, Math.max(48, curHome.x - 160));
          const hopCount = 8;
          const rawPhase = p * hopCount;
          const stepIndex = Math.floor(rawPhase);
          const local = rawPhase - stepIndex;
          const goingLeft = stepIndex < 4;

          // Subtle step easing so horizontal velocity eases cleanly through each bounce
          const stepProgress = stepIndex < 4 ? stepIndex : stepIndex - 4;
          const easedLocalX = local < 0.08 ? 0 : local > 0.92 ? 1 : easeInOutCubic((local - 0.08) / 0.84);
          const legT = (stepProgress + easedLocalX) / 4;
          x = goingLeft
            ? lerp(curHome.x - 8, hopLeftX, legT)
            : lerp(hopLeftX, curHome.x, legT);

          // Soft ground crouch right at contact (no hard step pops!)
          const jumpSin = Math.sin(local * Math.PI);
          const arcY = jumpSin ** 0.92 * 44;
          y = curFloorY - arcY;

          // Continuous raised-cosine squash-and-stretch envelope
          const contactSquash = Math.max(0, 1 - jumpSin * 2.6);
          const takeoffStretch = Math.sin(local * Math.PI * 2);
          targetFacing = goingLeft ? -1 : 1;
          targetScaleX = 1 + contactSquash * 0.13 - Math.abs(takeoffStretch) * 0.05 * (1 - contactSquash);
          targetScaleY = 1 - contactSquash * 0.13 + Math.abs(takeoffStretch) * 0.08 * (1 - contactSquash);
          targetRotate = (goingLeft ? -1 : 1) * Math.cos(local * Math.PI) * 9 * (1 - contactSquash * 0.5);
          rotLambda = 16;
          facingLambda = 14;
          scaleLambda = 20;

          shadowOn = true;
          shadowScale = lerp(1.04, 0.52, jumpSin);
          shadowOpacity = lerp(0.24, 0.07, jumpSin);
          showQuipWindow = p > 0.08 && p < 0.9;
        }
      }

      // Compute live velocity for momentum-preserving interrupts & smooth banking
      const vx = (x - prevX) / dt;
      const vy = (y - prevY) / dt;
      currentVelRef.current = { x: vx, y: vy };
      prevX = x;
      prevY = y;

      // Apply exponential smoothing to all orientation & squash properties
      smoothFacing = damp(smoothFacing, targetFacing, facingLambda, dt);
      smoothRotate = damp(smoothRotate, targetRotate, rotLambda, dt);
      smoothScaleX = damp(smoothScaleX, targetScaleX, scaleLambda, dt);
      smoothScaleY = damp(smoothScaleY, targetScaleY, scaleLambda, dt);

      // Avoid zero-thickness frame during quick turnaround flip
      const flipMagnitude = Math.abs(smoothFacing);
      const renderedFlip =
        (smoothFacing >= 0 ? 1 : -1) * Math.max(0.18, flipMagnitude);

      currentPosRef.current = { x, y };
      actor.style.transform = `translate3d(${(x - half).toFixed(2)}px, ${(y - half).toFixed(2)}px, 0)`;
      spriteWrap.style.transform = `scale(${(renderedFlip * smoothScaleX).toFixed(3)}, ${smoothScaleY.toFixed(3)}) rotate(${smoothRotate.toFixed(2)}deg)`;
      setShadow(shadowOn, x, curFloorY, half, shadowScale, shadowOpacity);

      updateBubblePlacement(x, y, curVw);
      actor.dataset.showQuip = showQuipWindow ? '1' : '0';

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      clearNotes();
      setShadow(false, 0, 0, initialMetrics.half, 1, 0);
    };
  }, [adventure, adventureNonce, homeRef, reducedMotion]);

  if (!adventure || reducedMotion) return null;

  const handleCheerClick = () => {
    if (phaseRef.current === 'return') {
      onCompleteRef.current();
      return;
    }
    phaseRef.current = 'cheer';
    phaseStartRef.current = performance.now();
    cheerStartRef.current = { ...currentPosRef.current };
    const line = pickRandom(CHEER_QUIPS);
    setMood('cheer');
    setShowParachute(false);
    setIsFlying(true);
    setCheering(true);
    setBubbleInsetLeft(false);
    setQuip(line);
    onCheerRef.current(line);
  };

  // Position parachute quip bubble to the side so it never overlaps the canopy above Pip
  const bubblePositionClass = showParachute
    ? bubbleFlipX === 'left'
      ? 'right-full top-1/2 mr-3 -translate-y-1/2'
      : 'left-full top-1/2 ml-3 -translate-y-1/2'
    : `${bubbleFlipY === 'above' ? 'bottom-full mb-2' : 'top-full mt-2'} ${
        bubbleInsetLeft
          ? 'left-7'
          : bubbleFlipX === 'left'
            ? 'right-0'
            : 'left-0'
      }`;

  return (
    <div className="pointer-events-none fixed inset-0 z-30 overflow-hidden">
      {/* Musical note particle trail pool (used during Swoop & Fly) */}
      {Array.from({ length: NOTE_POOL_SIZE }).map((_, idx) => (
        <span
          key={idx}
          ref={(el) => {
            noteRefs.current[idx] = el;
          }}
          aria-hidden="true"
          className={`pointer-events-none fixed left-0 top-0 select-none text-base font-bold opacity-0 will-change-transform ${
            idx % 2 === 0
              ? 'text-[#2563EB] dark:text-[#60A5FA]'
              : 'text-[#06B6D4] dark:text-[#38BDF8]'
          }`}
        >
          ♪
        </span>
      ))}

      {/* Soft ground contact shadow for bottom-edge hop & parachute landing */}
      <div
        ref={shadowRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 h-2.5 w-9 rounded-full bg-[#0F172A]/35 opacity-0 will-change-transform dark:bg-[#020617]/55"
      />

      {/* Roaming character anchor — promoted to GPU layer & hidden until synchronously positioned */}
      <div
        ref={actorRef}
        className="group pointer-events-none fixed left-0 top-0 flex flex-col items-center opacity-0 will-change-transform data-[show-quip=0]:[&_.pip-roam-bubble]:translate-y-1 data-[show-quip=0]:[&_.pip-roam-bubble]:opacity-0"
        data-show-quip="0"
      >
        {/* Edge-aware mini speech quip bubble */}
        {quip && (
          <div
            role="status"
            aria-live="polite"
            className={`pip-roam-bubble pointer-events-none absolute whitespace-nowrap rounded-md border border-[#E2E8F0] bg-[#FFFFFF]/95 px-2.5 py-1 text-[11px] font-medium leading-tight text-[#0F172A] shadow-sm transition-[opacity,transform] duration-250 ease-out dark:border-[#334155] dark:bg-[#0F172A]/95 dark:text-[#F1F5F9] ${bubblePositionClass}`}
          >
            {quip}
          </div>
        )}

        {/* Only Pip's small button captures pointer clicks */}
        <button
          type="button"
          onClick={handleCheerClick}
          aria-label={`Pip is roaming (${adventure}). Click to cheer!`}
          title="Click Pip to cheer!"
          className="pointer-events-auto relative flex h-[50px] w-[50px] cursor-pointer items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-[#2563EB] sm:h-[62px] sm:w-[62px]"
        >
          {/* Outer wrapper carries rAF positional scale/tilt */}
          <div ref={spriteWrapRef} className="flex items-center justify-center will-change-transform">
            {/* Inner wrapper carries CSS cheer spin so it is never overwritten by rAF */}
            <div className={cheering ? 'pip-roam-cheer' : ''}>
              <PipMascot
                mood={mood}
                size="sm"
                variant="free"
                flying={isFlying}
                showParachute={showParachute}
                className="h-[46px] w-[46px] drop-shadow-sm sm:h-[58px] sm:w-[58px]"
              />
            </div>
          </div>
        </button>
      </div>
    </div>
  );
}
