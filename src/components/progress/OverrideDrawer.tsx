'use client';

/**
 * OverrideDrawer — the mandatory "Inspect & correct" right-side drawer:
 * dimension selector, state/type filter chips, paginated (25/page) item table
 * with sticky entity column and per-row audited state overrides.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight, Loader2, X } from 'lucide-react';
import { db } from '@/lib/db/db';
import { overrideDimension } from '@/lib/learner/model';
import { DIMENSIONS, DIMENSION_LABELS, LEARNER_STATES, LEARNER_STATE_LABELS } from '@/lib/domain/types';
import type { Dimension, LearnerItem, LearnerState } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { HskBadge, LearnerStateBadge } from '@/components/ui/SealBadge';
import { cn, fmtDate } from '@/lib/utils';
import { toast } from '@/components/notes/toast';

const PAGE_SIZE = 25;

type StateFilter = LearnerState | 'any';
type TypeFilter = 'any' | 'word' | 'character';

export function OverrideDrawer({
  dimension,
  onDimensionChange,
  onClose,
}: {
  dimension: Dimension;
  onDimensionChange: (d: Dimension) => void;
  onClose: () => void;
}) {
  const [entered, setEntered] = React.useState(false);
  const [stateFilter, setStateFilter] = React.useState<StateFilter>('any');
  const [typeFilter, setTypeFilter] = React.useState<TypeFilter>('any');
  const [page, setPage] = React.useState(0);
  const [busyKey, setBusyKey] = React.useState<string | null>(null);

  React.useEffect(() => {
    const raf = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(raf);
  }, []);

  // reset filters/pagination when the dimension prop changes (render-time adjust)
  const [lastDim, setLastDim] = React.useState<Dimension>(dimension);
  if (lastDim !== dimension) {
    setLastDim(dimension);
    setPage(0);
    setStateFilter('any');
    setTypeFilter('any');
  }

  // Esc closes (unless typing inside a control)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (e.key === 'Escape' && !(target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const items = useLiveQuery(
    async () => {
      const all = await db.learnerItems.toArray();
      return all.filter((it) => it.dimensions[dimension] !== undefined);
    },
    [dimension],
    [] as LearnerItem[],
  );

  const filtered = React.useMemo(() => {
    let list = items ?? [];
    if (stateFilter !== 'any') list = list.filter((it) => it.dimensions[dimension]?.state === stateFilter);
    if (typeFilter !== 'any') list = list.filter((it) => it.type === typeFilter);
    return [...list].sort((a, b) => (b.dimensions[dimension]?.updatedAt ?? 0) - (a.dimensions[dimension]?.updatedAt ?? 0));
  }, [items, dimension, stateFilter, typeFilter]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const rows = filtered.slice(safePage * PAGE_SIZE, safePage * PAGE_SIZE + PAGE_SIZE);

  async function onOverride(item: LearnerItem, next: LearnerState) {
    setBusyKey(item.id);
    try {
      await overrideDimension(item.type, item.key, dimension, next);
      toast(
        `${item.type}:${item.key} — ${DIMENSION_LABELS[dimension]} set to ${LEARNER_STATE_LABELS[next]} · recorded in audit log.`,
        'success',
      );
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Override failed.', 'error');
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="fixed inset-0 z-40" role="dialog" aria-label={`Inspect and correct learner records for ${DIMENSION_LABELS[dimension]}`}>
      <div className="absolute inset-0 bg-black/20" onClick={onClose} />
      <aside
        style={{ transform: entered ? 'translateX(0)' : 'translateX(100%)' }}
        className="drawer-enter absolute inset-y-0 right-0 flex w-[min(420px,100vw)] flex-col border-l border-hairline bg-surface"
      >
        <header className="flex items-start justify-between gap-2 border-b border-hairline px-4 py-3">
          <div>
            <SectionLabel>Inspect &amp; correct</SectionLabel>
            <h2 className="text-[15px] font-semibold text-ink">
              Learner records · <span className="font-mono text-xs text-ink-2">{DIMENSION_LABELS[dimension]}</span>
            </h2>
            <p className="mt-0.5 text-[11px] text-ink-3">Overrides are manual-override events — audited and reversible.</p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close drawer">
            <X size={16} />
          </Button>
        </header>

        {/* dimension selector — 11 dims */}
        <div className="border-b border-hairline px-4 py-3">
          <SectionLabel className="mb-1.5">Dimension</SectionLabel>
          <div className="flex flex-wrap gap-1">
            {DIMENSIONS.map((d) => (
              <button
                key={d}
                onClick={() => onDimensionChange(d)}
                aria-pressed={d === dimension}
                className={cn(
                  'rounded-chip border px-1.5 py-0.5 font-mono text-[10px] state-change',
                  d === dimension ? 'border-strong bg-subtle text-ink' : 'border-hairline text-ink-3 hover:border-strong hover:text-ink-2',
                )}
              >
                {DIMENSION_LABELS[d]}
              </button>
            ))}
          </div>
        </div>

        {/* filters */}
        <div className="flex flex-col gap-1.5 border-b border-hairline px-4 py-3">
          <div className="flex flex-wrap items-center gap-1">
            <span className="seal-label mr-1 text-ink-3">State</span>
            <FilterChip label="any" active={stateFilter === 'any'} onClick={() => setStateFilter('any')} />
            {LEARNER_STATES.map((s) => (
              <FilterChip
                key={s}
                label={LEARNER_STATE_LABELS[s]}
                active={stateFilter === s}
                onClick={() => {
                  setStateFilter(s);
                  setPage(0);
                }}
              />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <span className="seal-label mr-1 text-ink-3">Type</span>
            {(['any', 'word', 'character'] as TypeFilter[]).map((t) => (
              <FilterChip
                key={t}
                label={t}
                active={typeFilter === t}
                onClick={() => {
                  setTypeFilter(t);
                  setPage(0);
                }}
              />
            ))}
          </div>
        </div>

        {/* item table */}
        <div className="min-h-0 flex-1 overflow-auto">
          {rows.length === 0 ? (
            <p className="p-4 text-xs text-ink-3">
              No items have evidence for this dimension yet under the current filters. Only graded attempts, imports and overrides
              create dimension records.
            </p>
          ) : (
            <table className="w-full min-w-[560px] border-collapse text-left">
              <thead className="sticky top-0 z-20 bg-subtle">
                <tr className="border-b border-hairline">
                  <th scope="col" className="sticky left-0 z-30 bg-subtle px-3 py-2 seal-label text-ink-3">
                    Entity
                  </th>
                  <th scope="col" className="px-3 py-2 seal-label text-ink-3">
                    State
                  </th>
                  <th scope="col" className="px-3 py-2 seal-label text-ink-3">
                    Updated
                  </th>
                  <th scope="col" className="px-3 py-2 seal-label text-ink-3">
                    Override
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => {
                  const rec = item.dimensions[dimension];
                  return (
                    <tr key={item.id} className="border-b border-hairline state-change hover:bg-inspector">
                      <td className="sticky left-0 z-10 bg-surface px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-chip border border-hairline bg-inspector px-1 py-px font-mono text-[9px] uppercase tracking-wide text-ink-3">
                            {item.type === 'word' ? 'word' : item.type === 'character' ? 'char' : 'gram'}
                          </span>
                          <span className="font-hanzi text-[15px] text-ink">{item.key}</span>
                          <HskBadge level={item.hsk} />
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <LearnerStateBadge state={rec?.state} />
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-ink-3">{fmtDate(rec?.updatedAt)}</td>
                      <td className="px-3 py-2">
                        {busyKey === item.id ? (
                          <Loader2 size={12} className="animate-spin text-ink-3" />
                        ) : (
                          <select
                            aria-label={`Override ${DIMENSION_LABELS[dimension]} state for ${item.key}`}
                            value={rec?.state ?? 'unseen'}
                            onChange={(e) => onOverride(item, e.target.value as LearnerState)}
                            className="rounded-card border border-strong bg-surface px-1.5 py-1 font-mono text-[11px] text-ink focus:border-strong focus:outline-none"
                          >
                            {LEARNER_STATES.map((s) => (
                              <option key={s} value={s}>
                                {LEARNER_STATE_LABELS[s]}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        {/* pagination */}
        <footer className="flex items-center justify-between gap-2 border-t border-hairline px-4 py-2">
          <span className="font-mono text-[11px] text-ink-3">
            {filtered.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of{' '}
            {filtered.length}
          </span>
          <div className="flex gap-1">
            <Button variant="outline" size="sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
              <ChevronLeft size={13} /> Prev
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={safePage >= pageCount - 1}
              onClick={() => setPage(safePage + 1)}
            >
              Next <ChevronRight size={13} />
            </Button>
          </div>
        </footer>
      </aside>
    </div>
  );
}

function FilterChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'rounded-chip border px-1.5 py-0.5 font-mono text-[10px] state-change',
        active ? 'border-strong bg-subtle text-ink' : 'border-hairline text-ink-3 hover:border-strong hover:text-ink-2',
      )}
    >
      {label}
    </button>
  );
}
