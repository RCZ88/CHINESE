'use client';

/**
 * DrillSummary — post-drill ledger view.
 *
 * Attempted / correct / percentage, then a scrollable per-item list with
 * correct/wrong marks (the same items DrillRunner persisted to db.attempts).
 * "Done" returns to the drill cards; "Repeat wrong items" re-runs exactly
 * the graded-wrong subset (disabled when nothing was wrong — never fake).
 */
import { Check, ListChecks, Repeat2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { DIMENSION_LABELS } from '@/lib/domain/types';
import type { GradedItem, DrillMeta } from './drill-data';

export function DrillSummary({
  meta,
  results,
  onDone,
  onRepeatWrong,
}: {
  meta: DrillMeta;
  results: GradedItem[];
  onDone: () => void;
  onRepeatWrong: (items: GradedItem[]) => void;
}) {
  const attempted = results.length;
  const correct = results.filter((r) => r.correct).length;
  const pct = attempted > 0 ? Math.round((correct / attempted) * 100) : 0;
  const wrong = results.filter((r) => !r.correct);

  return (
    <section aria-label="Drill summary" className="seal-press sheet flex flex-col gap-5 p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <div className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3">
            Summary · {meta.num} {meta.en}
          </div>
          <h2 className="mt-1 text-[18px] font-semibold text-ink">
            {meta.hanzi} drill complete
          </h2>
        </div>
        <div className="flex items-end gap-5 font-mono tabular-nums">
          <div>
            <div className="seal-label text-ink-3">Attempted</div>
            <div className="text-[22px] font-semibold leading-tight text-ink">{attempted}</div>
          </div>
          <div>
            <div className="seal-label text-ink-3">Correct</div>
            <div className="text-[22px] font-semibold leading-tight text-jade">{correct}</div>
          </div>
          <div>
            <div className="seal-label text-ink-3">Rate</div>
            <div className={`text-[22px] font-semibold leading-tight ${pct >= 70 ? 'text-jade' : pct >= 40 ? 'text-ochre' : 'text-cinnabar'}`}>
              {pct}%
            </div>
          </div>
        </div>
      </div>

      <p className="text-xs leading-relaxed text-ink-3">
        Every graded item above was written to the local attempt ledger (db.attempts) and mirrored into the audit
        log before advancing.
      </p>

      <div className="rounded-card border border-hairline">
        <div className="flex items-center gap-2 border-b border-hairline px-3 py-2">
          <ListChecks size={13} className="text-ink-3" />
          <span className="seal-label text-ink-3">Per-item results</span>
          <span className="ml-auto font-mono text-[10px] text-ink-3">
            {attempted} graded · {wrong.length} wrong
          </span>
        </div>
        <ol className="max-h-96 overflow-y-auto">
          {results.map((r, i) => (
            <li
              key={r.item.uid}
              className="flex items-center gap-3 border-b border-hairline px-3 py-2 last:border-b-0"
            >
              <span className="w-6 shrink-0 font-mono text-[10px] text-ink-3">{String(i + 1).padStart(2, '0')}</span>
              {r.correct ? (
                <Check size={14} className="shrink-0 text-jade" aria-label="correct" />
              ) : (
                <X size={14} className="shrink-0 text-cinnabar" aria-label="wrong" />
              )}
              <span className="min-w-0 flex-1 truncate font-hanzi text-[15px] text-ink">
                {r.item.promptHanzi || r.item.expected}
              </span>
              <span className="shrink-0 font-mono text-[10px] uppercase tracking-wide text-ink-3">
                {DIMENSION_LABELS[r.item.dimension]}
                {meta.key === 'mixed' ? ` · ${r.item.source}` : ''}
              </span>
            </li>
          ))}
        </ol>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button variant="primary" size="sm" onClick={onDone}>
          Done
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={wrong.length === 0}
          onClick={() => onRepeatWrong(wrong)}
          title={wrong.length === 0 ? 'Nothing was graded wrong in this run' : `Re-run the ${wrong.length} wrong item${wrong.length === 1 ? '' : 's'}`}
        >
          <Repeat2 size={13} />
          Repeat wrong items ({wrong.length})
        </Button>
      </div>
    </section>
  );
}
