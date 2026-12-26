/**
 * Precision technical anatomical line-art SVGs for the interactive home preview stage.
 * Clean geometric medical diagrams without decorative/cartoon icon styling.
 */
export function KoraLogoMark({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" stroke="currentColor" strokeWidth="1.5" opacity="0.28" />
      <path
        d="M8.5 6.5v11M8.5 12l6.2-5.5M10.8 10l4.7 7.5"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="14.7" cy="6.5" r="1.35" fill="currentColor" />
    </svg>
  );
}

export function AnatomicalSchematic({ moduleId }: { moduleId: string }) {
  const strokeMain = "currentColor";
  const strokeAccent = "hsl(var(--primary))";

  switch (moduleId) {
    case "skeletal":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <circle cx="110" cy="40" r="18" stroke={strokeMain} strokeWidth="1.4" />
          <path d="M102 56h16v10h-16z" stroke={strokeMain} strokeWidth="1.2" opacity="0.65" />
          <line x1="110" y1="66" x2="110" y2="136" stroke={strokeAccent} strokeWidth="1.6" strokeDasharray="3 3" />
          <path d="M76 74h68M82 86h56M84 98h52M88 110h44" stroke={strokeMain} strokeWidth="1.3" strokeLinecap="round" />
          <path d="M88 134c0 14 44 14 44 0 0-8-44-8-44 0z" stroke={strokeMain} strokeWidth="1.4" />
          <path d="M76 74L60 118l-4 32M144 74l16 44 4 32" stroke={strokeMain} strokeWidth="1.3" strokeLinecap="round" />
          <path d="M94 142l-8 46-2 20M126 142l8 46 2 20" stroke={strokeMain} strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="110" cy="136" r="3" fill={strokeAccent} />
        </svg>
      );

    case "landmarks":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <path
            d="M84 34c-12 2-18 14-12 24 4 6 12 8 16 14l4 80c-10 6-14 20-4 28 8 6 20 3 22-5 3 8 14 11 22 5 10-8 6-22-4-28l4-80c4-6 12-8 16-14 6-10 0-22-12-24-10-2-18 6-26 6s-16-8-26-6z"
            stroke={strokeMain}
            strokeWidth="1.4"
          />
          <circle cx="74" cy="48" r="3.5" fill={strokeAccent} />
          <line x1="74" y1="48" x2="36" y2="48" stroke={strokeAccent} strokeWidth="1.2" />
          <circle cx="136" cy="64" r="3.5" fill={strokeAccent} />
          <line x1="136" y1="64" x2="178" y2="64" stroke={strokeAccent} strokeWidth="1.2" />
          <circle cx="96" cy="166" r="3.5" fill={strokeAccent} />
          <line x1="96" y1="166" x2="48" y2="166" stroke={strokeAccent} strokeWidth="1.2" />
        </svg>
      );

    case "muscular":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <path
            d="M110 26c18 28 34 54 34 84s-16 56-34 84c-18-28-34-54-34-84s16-56 34-84z"
            stroke={strokeMain}
            strokeWidth="1.5"
          />
          <path d="M110 38c10 24 18 46 18 72s-8 48-18 72" stroke={strokeAccent} strokeWidth="1.2" opacity="0.85" />
          <path d="M110 38c-10 24-18 46-18 72s8 48 18 72" stroke={strokeAccent} strokeWidth="1.2" opacity="0.85" />
          <line x1="110" y1="26" x2="110" y2="194" stroke={strokeMain} strokeWidth="1.2" strokeDasharray="4 4" opacity="0.5" />
          <path d="M76 110h68" stroke={strokeMain} strokeWidth="1" opacity="0.35" />
        </svg>
      );

    case "joints":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <path d="M84 30v48c0 18 52 18 52 0V30" stroke={strokeMain} strokeWidth="1.4" />
          <path d="M84 190v-48c0-18 52-18 52 0v48" stroke={strokeMain} strokeWidth="1.4" />
          <ellipse cx="110" cy="110" rx="34" ry="10" stroke={strokeAccent} strokeWidth="1.6" />
          <path d="M70 74c-12 22-12 50 0 72M150 74c12 22 12 50 0 72" stroke={strokeMain} strokeWidth="1.3" strokeDasharray="3 3" />
          <path d="M96 96l28 28M124 96l-28 28" stroke={strokeAccent} strokeWidth="1.3" opacity="0.85" />
        </svg>
      );

    case "brain":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <path
            d="M110 42c-34 0-58 22-58 54 0 18 8 34 22 44 4 3 10 12 10 22v16h18v-24c28 0 66-14 66-58 0-32-24-54-58-54z"
            stroke={strokeMain}
            strokeWidth="1.5"
          />
          <path d="M72 86c14-10 34-6 42 6 8 10 26 12 38 2" stroke={strokeAccent} strokeWidth="1.4" strokeLinecap="round" />
          <path d="M70 112c16-4 28 8 44 4 12-3 24-12 36-4" stroke={strokeMain} strokeWidth="1.2" opacity="0.65" strokeLinecap="round" />
          <path d="M110 42c0 22-6 42 4 62" stroke={strokeMain} strokeWidth="1.2" opacity="0.55" strokeLinecap="round" />
        </svg>
      );

    case "heart":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <path
            d="M96 76V46c0-10 28-10 28 0v22M110 38v-12M124 44l10-12"
            stroke={strokeAccent}
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path
            d="M110 184c-38-20-58-52-58-82 0-22 18-36 38-36 10 0 16 4 20 10 4-6 10-10 20-10 20 0 38 14 38 36 0 30-20 62-58 82z"
            stroke={strokeMain}
            strokeWidth="1.5"
          />
          <path d="M110 76v96M76 112h68" stroke={strokeAccent} strokeWidth="1.2" strokeDasharray="3 3" opacity="0.8" />
        </svg>
      );

    case "organs":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <line x1="110" y1="28" x2="110" y2="66" stroke={strokeAccent} strokeWidth="1.6" />
          <path d="M110 64l-18 14M110 64l18 14" stroke={strokeAccent} strokeWidth="1.4" strokeLinecap="round" />
          <path d="M92 60c-22 6-34 32-30 58 2 14 14 18 30 14V60z" stroke={strokeMain} strokeWidth="1.4" />
          <path d="M128 60c22 6 34 32 30 58-2 14-14 18-30 14V60z" stroke={strokeMain} strokeWidth="1.4" />
          <path d="M72 152c22-14 54-14 76 0" stroke={strokeAccent} strokeWidth="1.4" strokeLinecap="round" />
          <path d="M84 166c8 22 44 22 52 0" stroke={strokeMain} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );

    case "nerves":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <line x1="110" y1="30" x2="110" y2="190" stroke={strokeAccent} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M110 56c-22 4-40 16-54 34M110 56c22 4 40 16 54 34" stroke={strokeMain} strokeWidth="1.35" strokeLinecap="round" />
          <path d="M110 88c-26 4-46 18-62 38M110 88c26 4 46 18 62 38" stroke={strokeMain} strokeWidth="1.35" strokeLinecap="round" />
          <path d="M110 132c-20 8-34 26-44 50M110 132c20 8 34 26 44 50" stroke={strokeMain} strokeWidth="1.35" strokeLinecap="round" />
          <circle cx="110" cy="56" r="2.8" fill={strokeAccent} />
          <circle cx="110" cy="88" r="2.8" fill={strokeAccent} />
          <circle cx="110" cy="132" r="2.8" fill={strokeAccent} />
        </svg>
      );

    case "lymphatic":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <path d="M110 38v144M110 82L68 62M110 82l42-20M110 138l-34 28M110 138l34 28" stroke={strokeMain} strokeWidth="1.35" strokeLinecap="round" />
          {[
            [110, 56], [84, 70], [136, 70], [110, 108], [92, 152], [128, 152], [110, 180],
          ].map(([cx, cy], i) => (
            <circle key={i} cx={cx} cy={cy} r="4.5" fill="hsl(var(--background))" stroke={strokeAccent} strokeWidth="1.5" />
          ))}
        </svg>
      );

    case "dental":
      return (
        <svg viewBox="0 0 220 220" fill="none" className="w-full h-full max-w-[230px]" aria-hidden="true">
          <path d="M62 140c0-54 22-86 48-86s48 32 48 86" stroke={strokeMain} strokeWidth="1.4" strokeDasharray="3 4" opacity="0.55" />
          {[
            [98, 60], [122, 60], [80, 72], [140, 72],
            [68, 94], [152, 94], [62, 118], [158, 118],
          ].map(([cx, cy], i) => (
            <rect
              key={i}
              x={cx - 6}
              y={cy - 6}
              width="12"
              height="12"
              rx="3.5"
              fill="hsl(var(--background))"
              stroke={i < 4 ? strokeAccent : strokeMain}
              strokeWidth="1.4"
            />
          ))}
        </svg>
      );

    default:
      return null;
  }
}

