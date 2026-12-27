'use client';

/**
 * Skill matrix — the 11 learner dimensions as horizontal stacked bars
 * (jade known / ochre learning+encountered / indigo unseen) driven by real
 * dimensionStateCounts() evidence. Honest empty state until grading exists.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { dimensionStateCounts } from '@/lib/learner/model';
import { DIMENSIONS, DIMENSION_LABELS, type LearnerState } from '@/lib/domain/types';
import { StateProgressBar } from '@/components/ui/StateProgressBar';
import { cn } from '@/lib/utils';

type DimRow = { dim: string; label: string; known: number; learning: number; total: number };

function rowsFrom(counts: Record<string, Record<string, number>> | undefined): DimRow[] {
  const out: DimRow[] = [];
  for (const dim of DIMENSIONS) {
    const states = counts?.[dim];
    if (!states) {
      out.push({ dim, label: DIMENSION_LABELS[dim], known: 0, learning: 0, total: 0 });
      continue;
    }
    const pick = (s: LearnerState) => states[s] ?? 0;
    const known = pick('mastered') + pick('familiar') + pick('dormant');
    const learning = pick('learning') + pick('encountered');
    const total = known + learning + pick('unseen');
    out.push({ dim, label: DIMENSION_LABELS[dim], known, learning, total });
  }
  return out;
}

export function SkillMatrix() {
  const counts = useLiveQuery(() => dimensionStateCounts(), []);
  const rows = React.useMemo(() => rowsFrom(counts), [counts]);
  const hasEvidence = rows.some((r) => r.total > 0);

  return (
    <section aria-label="Skill matrix" className="rounded-card border border-hairline bg-surface p-6">
      <header className="flex items-center justify-between gap-2 border-b border-hairline pb-2">
        <h2 className="seal-label text-ink-3">Skill matrix</h2>
        <span className="font-mono text-[12px] text-ink-3">11 DIMENSIONS · FSRS-6</span>
      </header>
      {!hasEvidence ? (
        <p className="mt-3 font-mono text-[12px] leading-relaxed text-ink-3">
          No graded evidence yet — bars fill from review sessions and lesson exercises. Imports and
          sightings never count as mastery.
        </p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2.5">
          {rows.map((r) => (
            <li key={r.dim} className={cn('flex flex-col gap-1', r.dim === 'overall' && 'pb-2')}>
              <div className="flex items-baseline justify-between gap-2">
                <span
                  className={cn(
                    'font-mono text-[12px] uppercase tracking-wide',
                    r.dim === 'overall' ? 'font-semibold text-ink' : 'text-ink-2',
                  )}
                >
                  {r.label}
                </span>
                <span className="font-mono text-[12px] text-ink-3 tabular-nums">
                  {r.known}/{r.learning}/{Math.max(0, r.total - r.known - r.learning)}
                </span>
              </div>
              <StateProgressBar known={r.known} learning={r.learning} total={r.total} height={5} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
