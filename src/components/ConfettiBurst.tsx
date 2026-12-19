import { useEffect, useState } from 'react';

interface ConfettiBurstProps {
  burstKey: number;
  reducedMotion: boolean;
}

const RIGHT_PIECE_COUNT = 22;
const LEFT_PIECE_COUNT = 16;

const PIECE_COLOR_CLASSES = [
  'bg-[#2563EB] dark:bg-[#60A5FA]',
  'bg-[#16A34A] dark:bg-[#4ADE80]',
  'bg-[#F59E0B] dark:bg-[#FBBF24]',
  'bg-[#38BDF8] dark:bg-[#7DD3FC]',
  'bg-[#EC4899] dark:bg-[#F472B6]',
  'bg-[#10B981] dark:bg-[#34D399]',
  'bg-[#8B5CF6] dark:bg-[#A78BFA]',
];

function pieceShapeClass(idx: number): string {
  const mod = idx % 4;
  if (mod === 0) return 'h-2.5 w-2.5 rounded-full';
  if (mod === 1) return 'h-3.5 w-1.5 rounded-[2px]';
  if (mod === 2) return 'h-2.5 w-2.5 rotate-45 rounded-[1px]';
  return 'h-2 w-3 rounded-[1px]';
}

export function ConfettiBurst({ burstKey, reducedMotion }: ConfettiBurstProps) {
  const [activeKey, setActiveKey] = useState<number | null>(null);

  useEffect(() => {
    if (burstKey === 0 || reducedMotion) {
      setActiveKey(null);
      return;
    }
    setActiveKey(burstKey);
    const timer = window.setTimeout(() => {
      setActiveKey((cur) => (cur === burstKey ? null : cur));
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [burstKey, reducedMotion]);

  if (activeKey === null || reducedMotion) return null;

  return (
    <div
      key={activeKey}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[60] overflow-hidden"
    >
      <div className="absolute bottom-20 right-12 h-2 w-2 sm:bottom-24 sm:right-16">
        {Array.from({ length: RIGHT_PIECE_COUNT }, (_, idx) => (
          <span
            key={`r-${idx}`}
            className={`sn-confetti-piece sn-cf-${idx} absolute left-0 top-0 ${pieceShapeClass(idx)} ${PIECE_COLOR_CLASSES[idx % PIECE_COLOR_CLASSES.length]}`}
          />
        ))}
      </div>
      <div className="absolute bottom-20 left-12 h-2 w-2 sm:bottom-24 sm:left-20">
        {Array.from({ length: LEFT_PIECE_COUNT }, (_, idx) => (
          <span
            key={`l-${idx}`}
            className={`sn-confetti-piece sn-cf-l-${idx} absolute left-0 top-0 ${pieceShapeClass(idx + 1)} ${PIECE_COLOR_CLASSES[(idx + 3) % PIECE_COLOR_CLASSES.length]}`}
          />
        ))}
      </div>
    </div>
  );
}
