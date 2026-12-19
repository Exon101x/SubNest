interface AudioEqualizerProps {
  bars?: 3 | 4 | 5 | 7;
  size?: 'xs' | 'sm' | 'md';
  tone?: 'accent' | 'danger' | 'success' | 'neutral';
  className?: string;
}

const TONE_CLASS: Record<NonNullable<AudioEqualizerProps['tone']>, string> = {
  accent: 'bg-[#2563EB] dark:bg-[#60A5FA]',
  danger: 'bg-[#DC2626] dark:bg-[#F87171]',
  success: 'bg-[#16A34A] dark:bg-[#4ADE80]',
  neutral: 'bg-[#475569] dark:bg-[#94A3B8]',
};

const SIZE_WRAPPER: Record<NonNullable<AudioEqualizerProps['size']>, string> = {
  xs: 'h-3 gap-[2px]',
  sm: 'h-4 gap-[2.5px]',
  md: 'h-7 gap-[3.5px]',
};

const SIZE_BAR: Record<NonNullable<AudioEqualizerProps['size']>, string> = {
  xs: 'w-[2px]',
  sm: 'w-[2.5px]',
  md: 'w-[3.5px]',
};

export function AudioEqualizer({
  bars = 4,
  size = 'xs',
  tone = 'accent',
  className = '',
}: AudioEqualizerProps) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-end ${SIZE_WRAPPER[size]} ${className}`}
    >
      {Array.from({ length: bars }, (_, idx) => (
        <span
          key={idx}
          className={`sn-eq-bar sn-eq-bar-${idx % 5} h-full rounded-full ${SIZE_BAR[size]} ${TONE_CLASS[tone]}`}
        />
      ))}
    </span>
  );
}
