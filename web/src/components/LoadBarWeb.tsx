/**
 * Dual-fill weekly load bar — web equivalent of the phone's LoadBar.
 * Solid fill = completed %, translucent extension = projected %, with a
 * marker at the 100%-of-target position. Scale caps at max(120, projected+10)
 * so overreaching weeks still fit.
 */
export function LoadBarWeb({
  completedPercent, projectedPercent, color, compact = false,
}: {
  completedPercent: number;
  projectedPercent: number;
  color: string;
  compact?: boolean;
}) {
  const cap = Math.max(120, projectedPercent + 10);
  const completedW = Math.min(100, (completedPercent / cap) * 100);
  const projectedExtraW = Math.min(
    100 - completedW,
    Math.max(0, ((projectedPercent - completedPercent) / cap) * 100),
  );
  const markerLeft = Math.min(100, (100 / cap) * 100);

  return (
    <div className={`loadbar ${compact ? 'loadbar--compact' : ''}`}>
      <div className="loadbar__track">
        <div className="loadbar__fill" style={{ width: `${completedW}%`, background: color }} />
        <div className="loadbar__proj" style={{ width: `${projectedExtraW}%`, background: color + '66' }} />
        <div className="loadbar__marker" style={{ left: `${markerLeft}%` }} />
      </div>
      {!compact && (
        <div className="loadbar__row">
          <span>
            <strong>{Math.round(completedPercent)}%</strong> completed
          </span>
          <span className="loadbar__dim">
            <strong>{Math.round(projectedPercent)}%</strong> projected
          </span>
        </div>
      )}
    </div>
  );
}
