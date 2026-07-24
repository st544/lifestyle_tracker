/**
 * Circular score gauge — web equivalent of the phone's WellnessRing.
 * Renders a track + progress arc with the score (/100) and band label center.
 */
export function Ring({
  score, color, band, size = 118, stroke = 10,
}: {
  score: number | null;
  color: string;
  band: string;
  size?: number;
  stroke?: number;
}) {
  const r = (size - stroke) / 2 - 1;
  const c = 2 * Math.PI * r;
  const frac = score != null ? Math.max(0, Math.min(1, score / 100)) : 0;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle
          cx={size / 2} cy={size / 2} r={r}
          stroke="var(--color-surfaceAlt, #1B232E)" strokeWidth={stroke} fill="none"
        />
        <circle
          cx={size / 2} cy={size / 2} r={r}
          stroke={color} strokeWidth={stroke} fill="none" strokeLinecap="round"
          strokeDasharray={`${c * frac} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dasharray 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
        />
      </svg>
      <div className="ring__center">
        <div className="ring__value" style={{ color }}>
          {score != null ? Math.round(score) : '—'}
          {score != null && <span className="ring__max">/100</span>}
        </div>
        <div className="ring__band">{band.toUpperCase()}</div>
      </div>
    </div>
  );
}
