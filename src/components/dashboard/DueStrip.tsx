'use client';

/**
 * Due reviews strip — hero due count, per-track breakdown chips and the
 * session CTA. When nothing is due it turns into a quiet jade card with the
 * next-up estimate from the earliest scheduled card.
 */
import * as React from 'react';
import Link from 'next/link';
import { BookMarked, Clock3 } from 'lucide-react';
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
        aria-label="Due reviews"
        className="sheet-tactile rounded-card border border-hairline bg-surface p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="seal-label text-ink-3">Due reviews</div>
            <div className="mt-1 flex items-baseline gap-3">
              <span className="font-mono text-[28px] font-medium leading-none text-cinnabar tabular-nums">
                {due}
              </span>
              <span className="text-sm text-ink-2">cards ready across tracks</span>
            </div>
          </div>
          <Link
            href="/review"
            className="sheet-tactile inline-flex h-9 items-center justify-center gap-1.5 rounded-card border border-cinnabar bg-cinnabar px-3.5 text-sm font-medium text-white state-change hover:bg-cinnabar/90"
          >
            <BookMarked size={14} />
            Start review session
          </Link>
        </div>
        <div className="mt-4 flex flex-wrap gap-2 border-t border-hairline pt-4">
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
      className="rounded-card border border-jade/30 bg-jade-soft p-6"
    >
      <div className="flex items-start gap-3">
        <Clock3 size={16} className="mt-0.5 shrink-0 text-jade" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-jade">
            Nothing due — FSRS stability has your schedule covered
          </p>
          <p className="mt-1 font-mono text-[12px] text-ink-2">
            {nextUp === undefined
              ? '…'
              : nextUp
                ? `Next card due in ${nextUp.interval}`
                : 'No cards scheduled yet — add words from the Reader or Dictionary'}
          </p>
        </div>
      </div>
    </section>
  );
}
