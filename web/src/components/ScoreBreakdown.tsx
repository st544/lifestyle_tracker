import type { TrendDirection } from '@app/readiness';

/**
 * One component-rating row shared by the Readiness and Wellness cards:
 * label + actual reading on the left, optional trend arrow + score/100 right.
 * Mirrors the phone's TrainingReadinessCard / DailyLogScreen breakdown rows.
 */
export function BreakdownRow({
  label, actual, value, trend,
}: {
  label: string;
  actual: string;
  value: number | null;
  trend?: TrendDirection;
}) {
  return (
    <div className="brk-row">
      <div className="brk-row__left">
        <div className="brk-row__label">{label}</div>
        <div className="brk-row__actual">{actual}</div>
      </div>
      <div className="brk-row__right">
        {trend !== undefined && <TrendArrow direction={trend} />}
        <span className={`brk-row__value ${value == null ? 'brk-row__value--none' : ''}`}>
          {value == null ? '—' : Math.round(value)}
        </span>
        <span className="brk-row__max">/100</span>
      </div>
    </div>
  );
}

export function TrendArrow({ direction }: { direction: TrendDirection }) {
  if (direction === 'up') return <span className="trend trend--up">↑</span>;
  if (direction === 'down') return <span className="trend trend--down">↓</span>;
  if (direction === 'flat') return <span className="trend trend--flat">→</span>;
  return <span className="trend trend--flat">–</span>;
}
