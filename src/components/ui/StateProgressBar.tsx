'use client';

/**
 * StateProgressBar — thin proportional stacked bar
 * (Jade Known / Ochre Learning / Indigo New).
 */
import { cn } from '@/lib/utils';

export function StateProgressBar({
  known,
  learning,
  total,
  className,
  height = 6,
  showLegend = false,
}: {
  known: number;
  learning: number;
  total: number;
  className?: string;
  height?: number;
  showLegend?: boolean;
}) {
  const denom = Math.max(total, 1);
  const newPct = Math.max(0, denom - known - learning) / denom;
  const knownPct = known / denom;
  const learningPct = learning / denom;
  return (
    <div className={cn('w-full', className)}>
      <div className="flex w-full overflow-hidden rounded-chip border border-hairline bg-subtle" style={{ height }} aria-hidden>
        <div className="bg-jade" style={{ width: `${knownPct * 100}%` }} />
        <div className="bg-ochre" style={{ width: `${learningPct * 100}%` }} />
        <div className="bg-indigo" style={{ width: `${newPct * 100}%` }} />
      </div>
      {showLegend && (
        <div className="mt-1.5 flex gap-3 text-[11px] text-ink-3">
          <span className="inline-flex items-center gap-1">
            <i className="inline-block h-2 w-2 rounded-chip bg-jade" /> Known {known}
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="inline-block h-2 w-2 rounded-chip bg-ochre" /> Learning {learning}
          </span>
          <span className="inline-flex items-center gap-1">
            <i className="inline-block h-2 w-2 rounded-chip bg-indigo" /> New {Math.max(0, total - known - learning)}
          </span>
          <span className="ml-auto font-mono">total {total}</span>
        </div>
      )}
    </div>
  );
}
