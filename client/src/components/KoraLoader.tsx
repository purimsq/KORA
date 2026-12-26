interface KoraLoaderProps {
  size?: number;
  phase?: "spinning" | "forming" | "fading";
}

const BRAIN_HEMISPHERES = [
  "M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z",
  "M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z",
];

const BRAIN_FOLDS = [
  "M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4",
  "M17.599 6.5a3 3 0 0 0 .399-1.375",
  "M6.003 5.125A3 3 0 0 0 6.401 6.5",
  "M3.477 10.896a4 4 0 0 1 .585-.396",
  "M19.938 10.5a4 4 0 0 1 .585.396",
  "M6 18a4 4 0 0 1-1.967-.516",
  "M19.967 17.484A4 4 0 0 1 18 18",
];

export function KoraLoader({ size = 124, phase = "spinning" }: KoraLoaderProps) {
  const isForming = phase === "forming" || phase === "fading";
  const spinnerSize = Math.round(size * 0.62);

  return (
    <div
      className={`kora-loader-wrap ${phase === "fading" ? "is-fading" : ""}`}
      data-phase={phase}
      role="status"
      aria-live="polite"
      aria-label="Loading KORA"
    >
      <div className="kora-loader-stage" style={{ width: size + 16, height: size + 16 }}>
        {/* Outer wrapper keeps continuous smooth rotation; inner shell fades/expands smoothly without angle snap */}
        <div
          className={`kora-spinner-shell ${isForming ? "is-settling" : ""}`}
          style={{ width: spinnerSize, height: spinnerSize }}
          aria-hidden="true"
        >
          <svg
            width={spinnerSize}
            height={spinnerSize}
            viewBox="0 0 24 24"
            fill="none"
            strokeLinecap="round"
            className="kora-spin-orbit"
          >
            <circle
              cx="12"
              cy="12"
              r="9.4"
              pathLength={100}
              stroke="#0f766e"
              strokeWidth="1.65"
              className={`kora-spinner-arc ${isForming ? "is-settling" : ""}`}
            />
          </svg>
        </div>

        {/* Phase 2: Clean normal-green KORA Brain logo forming seamlessly */}
        {isForming && (
          <svg
            width={size}
            height={size}
            viewBox="0 0 24 24"
            fill="none"
            stroke="#0f766e"
            strokeWidth="1.65"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="kora-loader-logo"
            aria-hidden="true"
          >
            {BRAIN_HEMISPHERES.map((d, i) => (
              <path
                key={`draw-h-${i}`}
                d={d}
                pathLength={100}
                className="kora-form-hemisphere"
                style={{ animationDelay: `${0.16 + i * 0.1}s` }}
              />
            ))}
            {BRAIN_FOLDS.map((d, i) => (
              <path
                key={`draw-f-${i}`}
                d={d}
                pathLength={100}
                className="kora-form-fold"
                style={{ animationDelay: `${0.60 + i * 0.08}s` }}
              />
            ))}
          </svg>
        )}
      </div>
    </div>
  );
}
