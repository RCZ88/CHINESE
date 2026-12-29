'use client';

/**
 * DueStrip — the per-track due breakdown + the nothing-due next-up estimate
 * (v5.5). The hero card above carries the headline due count and the review
 * CTA, so this strip keeps only what is NOT duplicated: the honest track
 * chips (sibling-burying aware) and, when nothing is due, the earliest
 * scheduled card's countdown. Purely live data.
 */
import * as React from 'react';
import Link from 'next/link';
import { Clock3 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { formatInterval } from '@/lib/fsrs/fsrs';
import { TRACK_LABELS, TRACKS, type Track } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

export function DueStrip({ due, byTrack }: { due: number; byTrack: Record<string, number> }) {
  const nextUp = useLiveQuery(async () => {
    if (due > 0) return null;
    const rows = await db.reviewCards.toArray();
    const now = Date.now();
    let best: { dueAt: number; interval: string } | null = null;
    for (const r of rows) {
      if (r.suspended) continue;
      const dueAt = new Date(r.card.due).getTime();
      if (dueAt <= now) continue;
      if (!best || dueAt < best.dueAt) best = { dueAt, interval: formatInterval(r.card) };
    }
    return best;
  }, [due]);

  if (due > 0) {
    return (
      <section
        aria-label="Due reviews by track"
        className="sheet rounded-card border border-hairline p-5"
      >
        <div className="seal-label text-ink-3">Due by track</div>
        <div className="mt-3 flex flex-wrap gap-2">
          {TRACKS.map((track: Track) => {
            const count = byTrack[track] ?? 0;
            return (
              <span
                key={track}
                className={cn(
                  'seal-carved inline-flex items-center gap-1.5 rounded-chip border px-2 py-1 font-mono text-[11px] whitespace-nowrap',
                  count > 0
                    ? 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar'
                    : 'border-hairline bg-subtle text-ink-3',
                )}
                title={TRACK_LABELS[track]}
              >
                {TRACK_LABELS[track]}
                <span className="tabular-nums">{count}</span>
              </span>
            );
          })}
        </div>
      </section>
    );
  }

  return (
    <section
      aria-label="Nothing due"
      className="rounded-card border border-jade/30 bg-jade-soft p-5"
    >
      <div className="flex items-start gap-3">
        <Clock3 size={16} className="mt-0.5 shrink-0 text-jade" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-jade">Nothing due — FSRS stability has your schedule covered</p>
          <p className="mt-1 font-mono text-[12px] text-ink-2">
            {nextUp === undefined
              ? '…'
              : nextUp
                ? `Next card due in ${nextUp.interval}`
                : 'No cards scheduled yet — add words from the Reader or Dictionary'}
          </p>
          {!nextUp ? (
            <Link
              href="/reader"
              className="mt-1 inline-block text-[12px] font-medium text-jade underline underline-offset-2 state-change hover:text-ink"
            >
              Add words in the Reader
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}
