'use client';

/**
 * Side column — recessed ink-wash wells (library stats + data pack counts,
 * FSRS scheduling, learner-model 6-state ladder) and tactile ivory
 * quick-action cards.
 */
import * as React from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { dataPackStats } from '@/lib/data/ingest';
import { dueCount } from '@/lib/fsrs/fsrs';
import { dimensionStateCounts } from '@/lib/learner/model';
import { useSettings } from '@/lib/settings/store';
import { LEARNER_STATES, LEARNER_STATE_LABELS, type LearnerState } from '@/lib/domain/types';
import { BookOpenText, Languages, NotebookText } from 'lucide-react';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Library stats
// ---------------------------------------------------------------------------

export function LibraryStats() {
  const tracked = useLiveQuery(() => db.learnerItems.count(), []);
  const packs = useLiveQuery(() => dataPackStats(), []);

  return (
    <section aria-label="Library stats" className="rounded-card border border-hairline bg-subtle p-5">
      <header className="flex items-center justify-between gap-2 border-b border-hairline pb-2">
        <h2 className="seal-label text-ink-3">Library</h2>
        <span className="font-mono text-[12px] text-ink-3">LOCAL INDEXEDDB</span>
      </header>
      <div className="mt-3 flex items-baseline gap-2">
        <span className="font-mono text-[22px] font-medium leading-none text-ink tabular-nums">
          {tracked === undefined ? '…' : tracked.toLocaleString()}
        </span>
        <span className="text-sm text-ink-2">tracked items</span>
      </div>
      <ul className="mt-3 flex flex-col gap-1 border-t border-hairline pt-3 font-mono text-[12px] text-ink-2">
        {packs === undefined ? (
          <li className="text-ink-3" aria-label="Loading pack stats">
            loading data packs…
          </li>
        ) : packs === null ? (
          <li className="text-ochre">data packs still indexing…</li>
        ) : (
          <>
            <li className="flex justify-between gap-2">
              <span className="text-ink-3">CEDICT words</span>
              <span className="tabular-nums">{packs.dictionaryWords.toLocaleString()}</span>
            </li>
            <li className="flex justify-between gap-2">
              <span className="text-ink-3">characters</span>
              <span className="tabular-nums">{packs.characters.toLocaleString()}</span>
            </li>
            <li className="flex justify-between gap-2">
              <span className="text-ink-3">examples</span>
              <span className="tabular-nums">{packs.examples.toLocaleString()}</span>
            </li>
            {packs.builtAt && (
              <li className="flex justify-between gap-2">
                <span className="text-ink-3">built</span>
                <span className="truncate">{packs.builtAt}</span>
              </li>
            )}
          </>
        )}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// FSRS scheduling card
// ---------------------------------------------------------------------------

export function FsrsStats() {
  const due = useLiveQuery(() => dueCount(), []);
  const total = useLiveQuery(() => db.reviewCards.count(), []);
  const { settings } = useSettings();
  const retention = settings?.fspDesiredRetention ?? 0.9;

  return (
    <section aria-label="FSRS stats" className="rounded-card border border-hairline bg-subtle p-5">
      <header className="flex items-center justify-between gap-2 border-b border-hairline pb-2">
        <h2 className="seal-label text-ink-3">FSRS scheduling</h2>
        <span className="font-mono text-[12px] text-ink-3">TS-FSRS</span>
      </header>
      <dl className="mt-3 flex flex-col gap-2 font-mono text-[12px]">
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-ink-3">due now</dt>
          <dd className={cn('tabular-nums', (due ?? 0) > 0 ? 'text-cinnabar' : 'text-ink')}>
            {due === undefined ? '…' : due.toLocaleString()}
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-ink-3">total cards</dt>
          <dd className="text-ink tabular-nums">{total === undefined ? '…' : total.toLocaleString()}</dd>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <dt className="text-ink-3">desired retention</dt>
          <dd className="text-ink tabular-nums">{Math.round(retention * 100)}%</dd>
        </div>
      </dl>
      <p className="mt-3 border-t border-hairline pt-2 font-mono text-[11px] leading-relaxed text-ink-3">
        One track per word per day — sibling burying.
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Learner model ladder (6 states, overall dimension)
// ---------------------------------------------------------------------------

const STATE_TONE: Record<LearnerState, string> = {
  unseen: 'bg-indigo',
  encountered: 'bg-ochre',
  learning: 'bg-ochre',
  familiar: 'bg-jade',
  mastered: 'bg-jade',
  dormant: 'bg-ink-3',
};

export function LearnerModelCard() {
  const counts = useLiveQuery(() => dimensionStateCounts(), []);
  const ladder = React.useMemo(
    () =>
      LEARNER_STATES.map((s) => ({
        state: s,
        count: counts?.['overall']?.[s] ?? 0,
      })),
    [counts],
  );
  const total = ladder.reduce((a, b) => a + b.count, 0);
  const max = Math.max(1, ...ladder.map((l) => l.count));

  return (
    <section aria-label="Learner model" className="rounded-card border border-hairline bg-subtle p-5">
      <header className="flex items-center justify-between gap-2 border-b border-hairline pb-2">
        <h2 className="seal-label text-ink-3">Learner model</h2>
        <span className="font-mono text-[12px] text-ink-3">OVERALL</span>
      </header>
      {total === 0 ? (
        <p className="mt-3 font-mono text-[12px] text-ink-3">
          No evidence yet — the ladder fills as items are encountered and graded.
        </p>
      ) : (
        <ol className="mt-3 flex flex-col gap-1.5">
          {ladder.map((l) => (
            <li key={l.state} className="flex items-center gap-2">
              <span className="w-[86px] shrink-0 font-mono text-[11px] uppercase tracking-wide text-ink-2">
                {LEARNER_STATE_LABELS[l.state]}
              </span>
              <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-chip bg-subtle">
                <span
                  className={cn('block h-full rounded-chip', STATE_TONE[l.state])}
                  style={{ width: `${(l.count / max) * 100}%` }}
                />
              </span>
              <span className="shrink-0 font-mono text-[12px] text-ink-3 tabular-nums">
                {l.count.toLocaleString()}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Quick links
// ---------------------------------------------------------------------------

const LINKS = [
  { href: '/reader', label: 'Reader', icon: BookOpenText, note: 'paste & read passages', tone: 'text-jade' },
  { href: '/dictionary', label: 'Dictionary', icon: Languages, note: 'offline CC-CEDICT search', tone: 'text-indigo' },
  { href: '/notes', label: 'Notes', icon: NotebookText, note: 'knowledge ingestion', tone: 'text-ochre' },
];

export function QuickLinks() {
  return (
    <nav aria-label="Quick links" className="flex flex-col gap-2">
      {LINKS.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          className="sheet-tactile sheet-tactile-hover flex items-center gap-2.5 rounded-card border border-hairline bg-surface px-3 py-2.5 text-[13px] font-medium text-ink-2 state-change hover:border-strong hover:text-ink"
        >
          <l.icon size={15} className={cn('shrink-0', l.tone)} />
          <span className="min-w-0 flex-1 truncate">{l.label}</span>
          <span className="shrink-0 font-mono text-[11px] text-ink-3">{l.note}</span>
        </Link>
      ))}
    </nav>
  );
}
