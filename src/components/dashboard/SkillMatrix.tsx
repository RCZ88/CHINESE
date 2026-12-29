'use client';

/**
 * SkillMatrix — the 11-dimension proficiency matrix (v5.5 dashboard).
 *
 * Same live evidence as the Progress page (dimensionStateCounts() — the
 * learnerItems ledger), aggregated into an honest weighted proficiency % per
 * dimension: mastered 100 · familiar 75 · dormant 50 · learning 40 ·
 * encountered 20 · unseen 0, averaged over the items that carry evidence in
 * that dimension. Bars keep the jade/ochre/indigo composition; dimensions
 * with zero evidence show a muted 0%.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { dimensionStateCounts } from '@/lib/learner/model';
import { DIMENSIONS, DIMENSION_LABELS, type LearnerState } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

type DimRow = {
  dim: string;
  label: string;
  known: number;
  learning: number;
  total: number;
  /** weighted proficiency percent over the dimension's items (0 when none) */
  pct: number;
};

const STATE_WEIGHT: Record<LearnerState, number> = {
  mastered: 100,
  familiar: 75,
  dormant: 50,
  learning: 40,
  encountered: 20,
  unseen: 0,
};

function rowsFrom(counts: Record<string, Record<string, number>> | undefined): DimRow[] {
  const out: DimRow[] = [];
  for (const dim of DIMENSIONS) {
    const states = counts?.[dim];
    if (!states) {
      out.push({ dim, label: DIMENSION_LABELS[dim], known: 0, learning: 0, total: 0, pct: 0 });
      continue;
    }
    const pick = (s: LearnerState) => states[s] ?? 0;
    const known = pick('mastered') + pick('familiar') + pick('dormant');
    const learning = pick('learning') + pick('encountered');
    const total = known + learning + pick('unseen');
    const weighted = (Object.keys(STATE_WEIGHT) as LearnerState[]).reduce(
      (sum, s) => sum + pick(s) * STATE_WEIGHT[s],
      0,
    );
    out.push({
      dim,
      label: DIMENSION_LABELS[dim],
      known,
      learning,
      total,
      pct: total > 0 ? Math.round(weighted / total) : 0,
    });
  }
  return out;
}

export function SkillMatrix() {
  const counts = useLiveQuery(() => dimensionStateCounts(), []);
  const rows = React.useMemo(() => rowsFrom(counts), [counts]);
  const hasEvidence = rows.some((r) => r.total > 0);

  return (
    <section aria-label="Proficiency matrix" className="sheet rounded-card p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline pb-2">
        <h2 className="seal-label text-ink-3">Proficiency matrix</h2>
        <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">
          11 dimensions · weighted by evidence
        </span>
      </header>
      {!hasEvidence ? (
        <p className="mt-3 font-mono text-[12px] leading-relaxed text-ink-3">
          No graded evidence yet — bars fill from review sessions and lesson exercises. Imports and
          sightings never count as mastery.
        </p>
      ) : (
        <div className="mt-3 grid grid-cols-1 gap-x-8 gap-y-2.5 lg:grid-cols-2">
          {rows.map((r) => {
            const denom = Math.max(r.total, 1);
            const muted = r.total === 0;
            return (
              <div
                key={r.dim}
                className={cn('flex items-center gap-2.5', r.dim === 'overall' && 'col-span-full pb-1')}
                aria-label={`${r.label}: ${r.pct}% weighted proficiency, ${r.total} items`}
              >
                <span
                  className={cn(
                    'w-[82px] shrink-0 truncate font-mono text-[10.5px] uppercase tracking-wide',
                    r.dim === 'overall' ? 'font-semibold text-ink' : muted ? 'text-ink-3' : 'text-ink-2',
                  )}
                  title={r.label}
                >
                  {r.label}
                </span>
                <span
                  className="flex h-1.5 min-w-0 flex-1 overflow-hidden rounded-chip border border-hairline bg-subtle"
                  aria-hidden
                >
                  <span className="bg-jade" style={{ width: `${(r.known / denom) * 100}%` }} />
                  <span className="bg-ochre" style={{ width: `${(r.learning / denom) * 100}%` }} />
                  <span className="bg-indigo/50" style={{ width: `${(Math.max(0, denom - r.known - r.learning) / denom) * 100}%` }} />
                </span>
                <span
                  className={cn(
                    'w-10 shrink-0 text-right font-mono text-[11px] tabular-nums',
                    muted ? 'text-ink-3' : r.pct >= 60 ? 'text-jade' : r.pct > 0 ? 'text-ochre' : 'text-ink-3',
                  )}
                  title={muted ? 'No evidence in this dimension yet' : `${r.total} items`}
                >
                  {r.pct}%
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
