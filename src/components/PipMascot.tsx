export type PipMood =
  | 'idle'
  | 'listening'
  | 'working'
  | 'uploading'
  | 'happy'
  | 'cheer'
  | 'error'
  | 'sleepy';

export type PipSize = 'xs' | 'sm' | 'md' | 'lg';

interface PipMascotProps {
  mood?: PipMood;
  size?: PipSize;
  variant?: 'nested' | 'free';
  flying?: boolean;
  showParachute?: boolean;
  nestEmpty?: boolean;
  className?: string;
  decorative?: boolean;
  label?: string;
}

const SIZE_PX: Record<PipSize, number> = {
  xs: 32,
  sm: 48,
  md: 72,
  lg: 96,
};

function getAccentRingClass(mood: PipMood): string {
  switch (mood) {
    case 'happy':
    case 'cheer':
      return 'fill-[#16A34A] dark:fill-[#4ADE80]';
    case 'error':
      return 'fill-[#DC2626] dark:fill-[#F87171]';
    case 'sleepy':
      return 'fill-[#D97706] dark:fill-[#FBBF24]';
    default:
      return 'fill-[#2563EB] dark:fill-[#60A5FA]';
  }
}

export function PipMascot({
  mood = 'idle',
  size = 'md',
  variant = 'nested',
  flying = false,
  showParachute = false,
  nestEmpty = false,
  className = '',
  decorative = true,
  label = 'Pip, the SubNest bird mascot',
}: PipMascotProps) {
  const px = SIZE_PX[size];
  const isFree = variant === 'free';
  const bodyAnimClass = isFree && flying ? 'pip-body-flying' : `pip-body-${mood}`;
  const showWaves = !nestEmpty && !isFree && (mood === 'listening' || mood === 'working' || mood === 'uploading');
  const showSparks = !nestEmpty && (mood === 'happy' || mood === 'cheer');
  const showNotes = !nestEmpty && !isFree && (mood === 'listening' || mood === 'working' || mood === 'cheer');
  const showZzz = !nestEmpty && !isFree && mood === 'sleepy';
  const showAlert = !nestEmpty && mood === 'error';
  const isJoyful = mood === 'happy' || mood === 'cheer';
  const pulseEarcups = mood === 'listening' || mood === 'working' || mood === 'uploading' || mood === 'cheer';

  const leftWingAnim = flying
    ? 'pip-wing-l-fly'
    : mood === 'cheer'
      ? 'pip-wing-l-cheer'
      : mood === 'uploading' || mood === 'happy'
        ? 'pip-wing-l-fast'
        : mood === 'working'
          ? 'pip-wing-l-beat'
          : '';
  const rightWingAnim = flying
    ? 'pip-wing-r-fly'
    : mood === 'cheer'
      ? 'pip-wing-r-cheer'
      : mood === 'uploading' || mood === 'happy'
        ? 'pip-wing-r-fast'
        : mood === 'working'
          ? 'pip-wing-r-beat'
          : '';

  const accentRing = getAccentRingClass(mood);
  const crestAnim =
    flying || mood === 'working' || mood === 'happy' || mood === 'cheer' || mood === 'uploading'
      ? 'pip-crest-bounce'
      : '';

  return (
    <svg
      width={px}
      height={px}
      viewBox="0 0 96 96"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`shrink-0 select-none overflow-visible ${className}`}
      role={decorative ? undefined : 'img'}
      aria-hidden={decorative ? true : undefined}
      aria-label={decorative ? undefined : label}
    >
      {/* Optional mini parachute canopy for idle drift adventure */}
      {showParachute && !nestEmpty && (
        <g className="pip-parachute-canopy" aria-hidden="true">
          {/* Suspension cords */}
          <path
            d="M19 -14L33 28M34 -18L40 26M62 -18L56 26M77 -14L63 28"
            className="stroke-[#64748B] dark:stroke-[#94A3B8]"
            strokeWidth="1.25"
            strokeLinecap="round"
            strokeOpacity="0.82"
          />
          {/* Dome base rim */}
          <path
            d="M15 -14C15 -34 30 -47 48 -47C66 -47 81 -34 81 -14C73 -18 65 -14 59 -14C54 -18 42 -18 37 -14C31 -14 23 -18 15 -14Z"
            className="fill-[#2563EB] dark:fill-[#3B82F6]"
          />
          {/* Center crisp panel stripe */}
          <path
            d="M36 -14.5C37 -32 41.5 -46.5 48 -47C54.5 -46.5 59 -32 60 -14.5C54.5 -17.5 41.5 -17.5 36 -14.5Z"
            className="fill-[#F8FAFC] dark:fill-[#E2E8F0]"
          />
          {/* Soft highlight stripe */}
          <path
            d="M24 -15.5C25.5 -29 31.5 -42 39 -45.2C33 -37.5 30 -26.5 29.5 -15C27.5 -15.5 25.5 -15.8 24 -15.5Z"
            className="fill-[#60A5FA] dark:fill-[#93C5FD]"
          />
          {/* Top crown cap */}
          <circle cx="48" cy="-47.5" r="2.2" className="fill-[#0F172A] dark:fill-[#F1F5F9]" />
        </g>
      )}

      {/* Subtle sound-wave arcs (listening / working / uploading) */}
      {showWaves && (
        <g aria-hidden="true">
          <path
            d="M15 39C12 43 12 49 15 53"
            className="pip-wave-1 stroke-[#2563EB] dark:stroke-[#60A5FA]"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M10 35C5.5 41 5.5 51 10 57"
            className="pip-wave-2 stroke-[#60A5FA] dark:stroke-[#93C5FD]"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M81 39C84 43 84 49 81 53"
            className="pip-wave-1 stroke-[#2563EB] dark:stroke-[#60A5FA]"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
          <path
            d="M86 35C90.5 41 90.5 51 86 57"
            className="pip-wave-2 stroke-[#60A5FA] dark:stroke-[#93C5FD]"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Happy celebration ticks */}
      {showSparks && (
        <g aria-hidden="true">
          <path
            d="M23 22L27 17M22 17L28 22"
            className="pip-spark-1 stroke-[#16A34A] dark:stroke-[#4ADE80]"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
          <circle
            cx="73"
            cy="20"
            r="2.4"
            className="pip-spark-2 fill-[#F59E0B] dark:fill-[#FBBF24]"
          />
          <path
            d="M68 12V16M66 14H70"
            className="pip-spark-1 stroke-[#2563EB] dark:stroke-[#60A5FA]"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Floating musical notes (listening / working / cheer) */}
      {showNotes && (
        <g aria-hidden="true">
          <g className="pip-note-1">
            <circle cx="19" cy="30" r="2.2" className="fill-[#2563EB] dark:fill-[#60A5FA]" />
            <path
              d="M21 30V21L26 19.5V22.5L21 24"
              className="fill-[#2563EB] dark:fill-[#60A5FA]"
            />
          </g>
          <g className="pip-note-2">
            <circle cx="77" cy="29" r="2.1" className="fill-[#16A34A] dark:fill-[#4ADE80]" />
            <path
              d="M79 29V20.5L83.5 19.5V22L79 23"
              className="fill-[#16A34A] dark:fill-[#4ADE80]"
            />
          </g>
        </g>
      )}

      {/* Sleepy drifting Zs */}
      {showZzz && (
        <g aria-hidden="true">
          <path
            d="M67 27H73L67 33H73"
            className="pip-zzz-1 stroke-[#64748B] dark:stroke-[#94A3B8]"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M75 18H80L75 23H80"
            className="pip-zzz-2 stroke-[#94A3B8] dark:stroke-[#64748B]"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {/* Error alert tick */}
      {showAlert && (
        <g aria-hidden="true">
          <rect
            x="72"
            y="14"
            width="4"
            height="10"
            rx="2"
            className="fill-[#DC2626] dark:fill-[#F87171]"
          />
          <circle
            cx="74"
            cy="28.5"
            r="2.2"
            className="fill-[#DC2626] dark:fill-[#F87171]"
          />
        </g>
      )}

      {/* Nest back rim (hidden in free-flight mode) */}
      {!isFree && (
        <>
          <ellipse
            cx="48"
            cy="67"
            rx="30"
            ry="9"
            className="fill-[#CBD5E1] dark:fill-[#334155]"
          />
          <ellipse
            cx="48"
            cy="66.5"
            rx="24"
            ry="6.5"
            className="fill-[#94A3B8] dark:fill-[#1E293B]"
          />
          {nestEmpty && (
            <g className="pip-nest-wait" aria-hidden="true">
              <ellipse
                cx="48"
                cy="66.5"
                rx="14"
                ry="3.6"
                className="fill-[#64748B] dark:fill-[#0F172A]"
                opacity="0.35"
              />
              {/* Tiny stray blue feather waiting for Pip */}
              <path
                d="M42 64.5C45 61 50.5 60 54 62.5C50 64.8 45.5 65.8 42 64.5Z"
                className="fill-[#60A5FA] dark:fill-[#3B82F6]"
                opacity="0.85"
              />
            </g>
          )}
        </>
      )}

      {/* Animated Bird Group (omitted when nest is empty while roaming) */}
      {!nestEmpty && (
      <g className={bodyAnimClass}>
        {/* Crest tuft */}
        <g className={crestAnim}>
          <path
            d="M44 26C44.5 21 48 19 49.5 21C50.5 22.3 49.5 25 48.5 26.5"
            className="fill-[#1D4ED8] dark:fill-[#2563EB]"
          />
          <path
            d="M49 26.5C51 22.5 54 22.5 54.5 24.5C54.8 25.8 53 27.5 51.5 28"
            className="fill-[#2563EB] dark:fill-[#3B82F6]"
          />
        </g>

        {/* Body silhouette */}
        <ellipse
          cx="48"
          cy="51"
          rx="20.5"
          ry="21.5"
          className="fill-[#2563EB] dark:fill-[#3B82F6]"
        />

        {/* Soft belly patch */}
        <ellipse
          cx="48"
          cy="58.5"
          rx="13.5"
          ry="11.5"
          className="fill-[#EFF6FF] dark:fill-[#E2E8F0]"
        />

        {/* Headphone headband */}
        <path
          d="M27.5 45C27.5 31.2 36.7 23.5 48 23.5C59.3 23.5 68.5 31.2 68.5 45"
          className="stroke-[#0F172A] dark:stroke-[#F1F5F9]"
          strokeWidth="4.2"
          strokeLinecap="round"
        />

        {/* Subtle inner headband highlight */}
        <path
          d="M36 27.2C40 25.2 56 25.2 60 27.2"
          className="stroke-[#334155] dark:stroke-[#CBD5E1]"
          strokeWidth="1.5"
          strokeLinecap="round"
        />

        {/* Left & Right Wings perched on nest */}
        <g className={leftWingAnim}>
          <path
            d="M29 53C24.5 55.5 24 61 28.5 63.5C32 65.5 34.5 62.5 34.5 59.5C34.5 56 32 52.5 29 53Z"
            className="fill-[#1D4ED8] dark:fill-[#2563EB]"
          />
        </g>
        <g className={rightWingAnim}>
          <path
            d="M67 53C71.5 55.5 72 61 67.5 63.5C64 65.5 61.5 62.5 61.5 59.5C61.5 56 64 52.5 67 53Z"
            className="fill-[#1D4ED8] dark:fill-[#2563EB]"
          />
        </g>

        {/* Eyes */}
        {isJoyful ? (
          <g aria-hidden="true">
            <path
              d="M37 44.5C38.5 41.2 42.5 41.2 44 44.5"
              stroke="#FFFFFF"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
            <path
              d="M52 44.5C53.5 41.2 57.5 41.2 59 44.5"
              stroke="#FFFFFF"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          </g>
        ) : mood === 'sleepy' ? (
          <g aria-hidden="true">
            <path
              d="M37.5 43.8C39 46.2 42.5 46.2 44 43.8"
              stroke="#EFF6FF"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path
              d="M52 43.8C53.5 46.2 57 46.2 58.5 43.8"
              stroke="#EFF6FF"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
          </g>
        ) : (
          <g className={mood === 'error' ? '' : 'pip-eye-blink'} aria-hidden="true">
            {/* Eye whites */}
            <circle cx="40.5" cy="43.5" r={mood === 'error' ? '4.8' : '4.3'} fill="#FFFFFF" />
            <circle cx="55.5" cy="43.5" r={mood === 'error' ? '4.8' : '4.3'} fill="#FFFFFF" />
            {/* Pupils */}
            <circle
              cx={mood === 'uploading' ? '41.5' : '40.5'}
              cy={mood === 'uploading' ? '42.5' : '43.5'}
              r={mood === 'error' ? '2.1' : '2.4'}
              fill="#0F172A"
            />
            <circle
              cx={mood === 'uploading' ? '56.5' : '55.5'}
              cy={mood === 'uploading' ? '42.5' : '43.5'}
              r={mood === 'error' ? '2.1' : '2.4'}
              fill="#0F172A"
            />
            {/* Tiny glint */}
            <circle cx="41.8" cy="42.1" r="0.95" fill="#FFFFFF" />
            <circle cx="56.8" cy="42.1" r="0.95" fill="#FFFFFF" />
            {mood === 'error' && (
              <>
                <path
                  d="M36.5 37.5L43.5 39.2"
                  stroke="#FFFFFF"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <path
                  d="M59.5 37.5L52.5 39.2"
                  stroke="#FFFFFF"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
              </>
            )}
          </g>
        )}

        {/* Warm Amber Beak */}
        <path
          d="M44.2 48.2C44.2 47 45.6 46.2 48 46.2C50.4 46.2 51.8 47 51.8 48.2C51.8 49.8 49.4 52.8 48 52.8C46.6 52.8 44.2 49.8 44.2 48.2Z"
          className="fill-[#D97706] dark:fill-[#F59E0B]"
        />
        <path
          d="M45.8 48.4H50.2"
          stroke="#92400E"
          strokeWidth="1"
          strokeLinecap="round"
          strokeOpacity="0.45"
        />

        {/* Subtle cheek accents when joyful */}
        {isJoyful && (
          <g aria-hidden="true" opacity="0.5">
            <ellipse cx="35.5" cy="48.5" rx="2.8" ry="1.6" fill="#93C5FD" />
            <ellipse cx="60.5" cy="48.5" rx="2.8" ry="1.6" fill="#93C5FD" />
          </g>
        )}

        {/* Left Earcup */}
        <rect
          x="21.5"
          y="39.5"
          width="9"
          height="14.5"
          rx="4.2"
          className="fill-[#0F172A] dark:fill-[#F1F5F9]"
        />
        <rect
          x="23.4"
          y="42.5"
          width="3.2"
          height="8.5"
          rx="1.6"
          className={`${accentRing} ${pulseEarcups ? 'pip-earcup-pulse' : ''}`}
        />

        {/* Right Earcup */}
        <rect
          x="65.5"
          y="39.5"
          width="9"
          height="14.5"
          rx="4.2"
          className="fill-[#0F172A] dark:fill-[#F1F5F9]"
        />
        <rect
          x="69.4"
          y="42.5"
          width="3.2"
          height="8.5"
          rx="1.6"
          className={`${accentRing} ${pulseEarcups ? 'pip-earcup-pulse' : ''}`}
        />
      </g>
      )}

      {/* Cute amber feet visible only in free-flight / hopping mode */}
      {isFree && !nestEmpty && (
        <g aria-hidden="true">
          <path
            d="M40.5 71.5L39 76.2M40.5 71.5L43 75.8M55.5 71.5L53 75.8M55.5 71.5L57 76.2"
            className="stroke-[#D97706] dark:stroke-[#F59E0B]"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </g>
      )}

      {/* Nest front woven bowl (hidden in free-flight mode) */}
      {!isFree && (
        <>
          <path
            d="M17.5 66C19 77 31 84.5 48 84.5C65 84.5 77 77 78.5 66C70 71 59.5 73 48 73C36.5 73 26 71 17.5 66Z"
            className="fill-[#475569] dark:fill-[#475569]"
          />
          {/* Woven twig lines */}
          <path
            d="M24 72.5C32 76.5 40 77.5 52 76.8"
            className="stroke-[#94A3B8] dark:stroke-[#94A3B8]"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <path
            d="M42 79.2C52 80.2 63 78.2 71.5 73.2"
            className="stroke-[#CBD5E1] dark:stroke-[#64748B]"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M29 79.5C37 82 47 82.8 57 81.2"
            className="stroke-[#334155] dark:stroke-[#334155]"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Crisp rim lip */}
          <path
            d="M17.5 66C26 71 36.5 73 48 73C59.5 73 70 71 78.5 66"
            className="stroke-[#334155] dark:stroke-[#94A3B8]"
            strokeWidth="2.2"
            strokeLinecap="round"
          />
        </>
      )}
    </svg>
  );
}
