import { useEffect, useState } from 'react';

interface ConfettiBurstProps {
  burstKey: number;
  reducedMotion: boolean;
}

const PIECE_COUNT = 22;

const PIECE_COLOR_CLASSES = [
  'bg-[#2563EB] dark:bg-[#60A5FA]',
  'bg-[#16A34A] dark:bg-[#4ADE80]',
  'bg-[#F59E0B] dark:bg-[#FBBF24]',
  'bg-[#38BDF8] dark:bg-[#7DD3FC]',
  'bg-[#0F172A] dark:bg-[#F1F5F9]',
  'bg-[#10B981] dark:bg-[#34D399]',
];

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
    }, 2400);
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
        {Array.from({ length: PIECE_COUNT }, (_, idx) => {
          const isDot = idx % 4 === 0;
          const isStrip = idx % 4 === 1;
          const shapeClass = isDot
            ? 'h-2.5 w-2.5 rounded-full'
            : isStrip
              ? 'h-3 w-1.5 rounded-[2px]'
              : 'h-2 w-2.5 rounded-[1px]';
          const colorClass = PIECE_COLOR_CLASSES[idx % PIECE_COLOR_CLASSES.length];
          return (
            <span
              key={idx}
              className={`sn-confetti-piece sn-cf-${idx} absolute left-0 top-0 ${shapeClass} ${colorClass}`}
            />
          );
        })}
      </div>
    </div>
  );
}
