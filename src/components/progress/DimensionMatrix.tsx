'use client';

/**
 * DimensionMatrix — the 11-dimension x 6-state proficiency matrix.
 * Counts come from dimensionStateCounts() (live). Zero cells render a muted
 * dot; clicking a row selects that dimension for the override drawer.
 */
import { DIMENSIONS, DIMENSION_LABELS, LEARNER_STATES, LEARNER_STATE_LABELS } from '@/lib/domain/types';
import type { Dimension, LearnerState } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

export type MatrixCounts = Partial<Record<Dimension, Partial<Record<LearnerState, number>>>>;

const STATE_TEXT: Record<LearnerState, string> = {
  unseen: 'text-indigo',
  encountered: 'text-ochre',
  learning: 'text-ochre',
  familiar: 'text-jade',
  mastered: 'text-jade',
  dormant: 'text-jade',
};

export function DimensionMatrix({
  counts,
  selected,
  onSelect,
}: {
  counts: MatrixCounts;
  selected: Dimension | null;
  onSelect: (dim: Dimension) => void;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse text-left">
        <caption className="seal-label mb-2 text-left text-ink-3">
          11 dimensions × 6 learner states — click a row to inspect and correct its records
        </caption>
        <thead>
          <tr className="border-b border-hairline bg-subtle">
            <th scope="col" className="px-3 py-2 seal-label text-ink-3">
              Dimension
            </th>
            {LEARNER_STATES.map((s) => (
              <th key={s} scope="col" className="px-3 py-2 text-right seal-label text-ink-3">
                {LEARNER_STATE_LABELS[s]}
              </th>
            ))}
            <th scope="col" className="px-3 py-2 text-right seal-label text-ink-3">
              Total
            </th>
          </tr>
        </thead>
        <tbody>
          {DIMENSIONS.map((dim) => {
            const row = counts[dim] ?? {};
            const total = LEARNER_STATES.reduce((sum, s) => sum + (row[s] ?? 0), 0);
            const isSel = selected === dim;
            return (
              <tr
                key={dim}
                tabIndex={0}
                aria-label={`Inspect learner records for ${DIMENSION_LABELS[dim]}`}
                onClick={() => onSelect(dim)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') onSelect(dim);
                }}
                className={cn(
                  'cursor-pointer border-b border-hairline state-change hover:bg-inspector',
                  isSel && 'bg-inspector border-l-2 border-l-cinnabar font-medium',
                )}
              >
                <th scope="row" className="px-3 py-2 text-left font-mono text-[12px] font-medium text-ink">
                  {DIMENSION_LABELS[dim]}
                </th>
                {LEARNER_STATES.map((s) => {
                  const n = row[s] ?? 0;
                  return (
                    <td key={s} className="px-3 py-2 text-right font-mono text-[12px] tabular-nums">
                      {n > 0 ? <span className={STATE_TEXT[s]}>{n}</span> : <span className="text-ink-3">·</span>}
                    </td>
                  );
                })}
                <td className="px-3 py-2 text-right font-mono text-[12px] font-semibold tabular-nums text-ink">
                  {total}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
