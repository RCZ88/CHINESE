'use client';

/**
 * KNOWLEDGE tab — live inspector of db.learnerItems: search, type / dimension /
 * state filters (incl. "needs practice" = learning + dormant), per-row pinyin +
 * meaning resolved live from the dictionary, and the honest distinction banner:
 * tracked vs encountered vs demonstrated mastery vs estimates vs verified
 * evidence. Every number comes from live queries — nothing is faked.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { lookupWord } from '@/lib/dictionary/dictionary';
import { DIMENSIONS, DIMENSION_LABELS, LEARNER_STATE_LABELS } from '@/lib/domain/types';
import type { AttemptRow, Dimension, LearnerItem, LearnerState } from '@/lib/domain/types';
import { Input, SectionLabel, Segmented } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { HskBadge } from '@/components/ui/SealBadge';
import { StatChip } from '@/components/learn/toast';
import { Button } from '@/components/ui/button';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fmtDate } from '@/lib/utils';
import { EvidenceChip, LearnerStateChip, ProvenanceChip, TokenSelect, TypeChip } from './bits';

const PAGE_SIZE = 50;

type TypeFilter = 'any' | 'word' | 'character' | 'grammar';
type StateFilter = 'any' | 'needs-practice' | LearnerState;

type Enrichment = Record<string, { pinyin?: string; meaning?: string }>;

export function KnowledgeTab() {
  const [search, setSearch] = React.useState('');
  const [typeFilter, setTypeFilter] = React.useState<TypeFilter>('any');
  const [dimFilter, setDimFilter] = React.useState<Dimension | 'any'>('any');
  const [stateFilter, setStateFilter] = React.useState<StateFilter>('any');
  const [page, setPage] = React.useState(0);

  const items = useLiveQuery(() => db.learnerItems.toArray(), [], undefined as LearnerItem[] | undefined);
  const attempts = useLiveQuery(() => db.attempts.toArray(), [], [] as AttemptRow[]);

  // dictionary enrichment (pinyin + first definition) for every tracked item —
  // the same live lookup the knowledge report performs; cached per key.
  const [enriched, setEnriched] = React.useState<Enrichment>({});
  const [enriching, setEnriching] = React.useState(false);
  const itemKeys = React.useMemo(() => items?.map((i) => i.key).join('\u0001') ?? '', [items]);
  React.useEffect(() => {
    if (itemKeys === '') return;
    let cancelled = false;
    (async () => {
      setEnriching(true);
      const keys = itemKeys.split('\u0001').filter((k) => k);
      const out: Enrichment = {};
      for (const k of keys) {
        try {
          const dict = await lookupWord(k);
          if (dict?.r.length) out[k] = { pinyin: (dict.r[0].p ?? '').trim(), meaning: dict.r[0].d[0]?.trim() };
        } catch {
          // no dictionary entry — enrichment stays absent
        }
      }
      if (!cancelled) {
        setEnriched(out);
        setEnriching(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [itemKeys]);

  const evidence = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const a of attempts ?? []) {
      if (!a.itemId) continue;
      m.set(a.itemId, (m.get(a.itemId) ?? 0) + 1);
    }
    return m;
  }, [attempts]);

  const isWeak = (i: LearnerItem) => Object.values(i.dimensions).some((d) => d.state === 'learning' || d.state === 'dormant');

  const filtered = React.useMemo(() => {
    const list = items ?? [];
    const q = search.trim().toLowerCase();
    return list.filter((i) => {
      if (typeFilter !== 'any' && i.type !== typeFilter) return false;
      const dimState = dimFilter !== 'any' ? i.dimensions[dimFilter]?.state : undefined;
      if (stateFilter !== 'any' || dimFilter !== 'any') {
        if (dimFilter !== 'any') {
          // dimension-scoped: only items with a record for that dimension
          if (dimState === undefined) return false;
          if (stateFilter === 'needs-practice') return dimState === 'learning' || dimState === 'dormant';
          if (stateFilter !== 'any') return dimState === stateFilter;
        } else if (stateFilter === 'needs-practice') {
          if (!isWeak(i)) return false;
        } else if (stateFilter !== 'any') {
          if ((i.dimensions.overall?.state ?? 'unseen') !== stateFilter) return false;
        }
      }
      if (!q) return true;
      const e = enriched[i.key];
      return (
        i.key.toLowerCase().includes(q) ||
        (e?.pinyin ?? '').toLowerCase().includes(q) ||
        (e?.meaning ?? '').toLowerCase().includes(q)
      );
    })
    // most recently touched first
    .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [items, search, typeFilter, dimFilter, stateFilter, enriched]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount - 1);
  const rows = filtered.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  // ---- distinction banner (live counts only) ----
  const tracked = items?.length ?? 0;
  const encounteredOnly = (items ?? []).filter((i) => (i.dimensions.overall?.state ?? 'unseen') === 'encountered').length;
  const demonstrated = (items ?? []).filter(
    (i) => i.dimensions.overall?.state === 'mastered' && i.dimensions.overall?.updatedBy === 'attempt',
  ).length;
  const estimated = (items ?? []).filter((i) => {
    const r = i.dimensions.overall;
    return r !== undefined && (r.updatedBy === 'import' || r.updatedBy === 'manual-override');
  }).length;
  const evidenced = [...evidence.values()].filter((n) => n > 0).length;
  const needsPractice = (items ?? []).filter(isWeak).length;

  if (items === undefined) {
    // live query still resolving — honest hairline skeleton, never a fake empty state
    return (
      <div className="space-y-4">
        <div className="skeleton h-16 rounded-card" aria-label="Loading knowledge counts" />
        <div className="skeleton h-24 rounded-card" aria-label="Loading filters" />
        <div className="skeleton h-48 rounded-card" aria-label="Loading tracked items" />
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <EmptyStateCard title="No tracked items yet">
        The knowledge inspector lists every word, character and grammar pattern you track, with live dictionary
        enrichment and honest evidence counts. Track items from the Reader, notes, a baseline import or an AI
        tutoring report — nothing here is ever faked.
      </EmptyStateCard>
    );
  }

  return (
    <div className="space-y-4">
      {/* distinction banner */}
      <section className="rounded-card border border-hairline bg-surface p-4">
        <SectionLabel>Knowledge distinctions · live</SectionLabel>
        <div className="mt-2 flex flex-wrap gap-2">
          <StatChip label="tracked" value={tracked} />
          <StatChip label="encountered-only" value={encounteredOnly} tone="ochre" />
          <StatChip label="needs practice" value={needsPractice} tone="ochre" />
          <StatChip label="demonstrated mastery" value={demonstrated} tone="jade" />
          <StatChip label="estimated states" value={estimated} tone="indigo" />
          <StatChip label="evidenced items" value={evidenced} tone="jade" />
        </div>
        <p className="mt-2 text-xs leading-relaxed text-ink-3">
          demonstrated mastery = overall mastered backed by graded attempts · estimated = states set by an import or a
          manual override · evidenced = at least one attempt row · encountered-only = seen but never studied.
        </p>
      </section>

      {/* filters */}
      <section className="rounded-card border border-hairline bg-surface p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(0);
            }}
            placeholder="search key, pinyin or meaning…"
            aria-label="Search tracked items"
            className="w-56"
          />
          <Segmented
            size="sm"
            value={typeFilter}
            onChange={(v) => {
              setTypeFilter(v as TypeFilter);
              setPage(0);
            }}
            options={[
              { value: 'any', label: 'All' },
              { value: 'word', label: 'Words' },
              { value: 'character', label: 'Chars' },
              { value: 'grammar', label: 'Grammar' },
            ]}
          />
          <TokenSelect
            ariaLabel="Filter by dimension"
            value={dimFilter}
            onChange={(v) => {
              setDimFilter(v as Dimension | 'any');
              setPage(0);
            }}
            options={[
              { value: 'any', label: 'any dimension' },
              ...DIMENSIONS.map((d) => ({ value: d, label: DIMENSION_LABELS[d] })),
            ]}
          />
          <TokenSelect
            ariaLabel="Filter by state"
            value={stateFilter}
            onChange={(v) => {
              setStateFilter(v as StateFilter);
              setPage(0);
            }}
            options={[
              { value: 'any', label: 'any state' },
              { value: 'needs-practice', label: 'needs practice' },
              ...Object.entries(LEARNER_STATE_LABELS).map(([s, l]) => ({ value: s, label: l.toLowerCase() })),
            ]}
          />
        </div>
        <p className="mt-2 font-mono text-[11px] text-ink-3">
          {filtered.length} of {tracked} items{enriching ? ' · enriching dictionary fields…' : ''}
        </p>
      </section>

      {/* rows */}
      <section className="rounded-card border border-hairline bg-surface">
        {rows.length === 0 ? (
          <p className="px-4 py-6 text-xs leading-relaxed text-ink-3">
            No items match these filters. &quot;Needs practice&quot; selects learning + dormant dimensions — the items
            review sessions and AI generation should prioritize.
          </p>
        ) : (
          <table className="w-full min-w-[640px] border-collapse text-left">
            <thead className="sticky top-0 z-10 bg-subtle">
              <tr className="border-b border-hairline">
                <th scope="col" className="px-3 py-2 seal-label text-ink-3">Entity</th>
                <th scope="col" className="px-3 py-2 seal-label text-ink-3">Pinyin / meaning (live dictionary)</th>
                <th scope="col" className="px-3 py-2 seal-label text-ink-3">Overall</th>
                <th scope="col" className="px-3 py-2 seal-label text-ink-3">{dimFilter !== 'any' ? DIMENSION_LABELS[dimFilter] : 'Provenance'}</th>
                <th scope="col" className="px-3 py-2 seal-label text-ink-3">Evidence</th>
                <th scope="col" className="px-3 py-2 seal-label text-ink-3">Updated</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((item) => {
                const e = enriched[item.key];
                const overall = item.dimensions.overall?.state;
                const scoped = dimFilter !== 'any' ? item.dimensions[dimFilter]?.state : undefined;
                return (
                  <tr key={item.id} className="border-b border-hairline state-change hover:bg-inspector">
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <TypeChip type={item.type} />
                        <span className="font-hanzi text-[15px] text-ink">{item.key}</span>
                        <HskBadge level={item.hsk} />
                      </div>
                    </td>
                    <td className="px-3 py-2 text-xs text-ink-2">
                      {e ? (
                        <span>
                          {e.pinyin ? <span className="font-mono text-[11px] text-ink-2">{e.pinyin}</span> : null}
                          {e.meaning ? <span className="ml-1.5 text-ink-2">{e.meaning.slice(0, 48)}</span> : null}
                          {!e.pinyin && !e.meaning ? <span className="text-ink-3">—</span> : null}
                        </span>
                      ) : (
                        <span className="text-ink-3">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2"><LearnerStateChip state={overall} /></td>
                    <td className="px-3 py-2">
                      {dimFilter !== 'any' ? <LearnerStateChip state={scoped} /> : <ProvenanceChip updatedBy={item.dimensions.overall?.updatedBy} />}
                    </td>
                    <td className="px-3 py-2"><EvidenceChip count={evidence.get(item.id) ?? 0} /></td>
                    <td className="px-3 py-2 font-mono text-[11px] text-ink-3">{fmtDate(item.updatedAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <footer className="flex items-center justify-between gap-2 border-t border-hairline px-4 py-2">
          <span className="font-mono text-[11px] text-ink-3">
            {filtered.length === 0 ? 0 : safePage * PAGE_SIZE + 1}–{Math.min((safePage + 1) * PAGE_SIZE, filtered.length)} of {filtered.length}
          </span>
          <div className="flex gap-1">
            <Button variant="outline" size="sm" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>
              <ChevronLeft size={13} /> Prev
            </Button>
            <Button variant="outline" size="sm" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>
              Next <ChevronRight size={13} />
            </Button>
          </div>
        </footer>
      </section>
    </div>
  );
}
