'use client';

/**
 * FsrsPanel — due-by-track chips, card inventory (total / suspended) and the
 * anti-burnout note: 4 schedulable tracks, sibling burying max 1 per word/day.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { dueByTrack } from '@/lib/fsrs/fsrs';
import { TRACKS, TRACK_LABELS } from '@/lib/domain/types';
import { SectionLabel } from '@/components/ui/controls';
import { cn } from '@/lib/utils';

export function FsrsPanel() {
  const due = useLiveQuery(() => dueByTrack(), [], {} as Record<string, number>);
  const totalCards = useLiveQuery(() => db.reviewCards.count(), [], 0);
  const suspended = useLiveQuery(
    async () => {
      const rows = await db.reviewCards.toArray();
      return rows.filter((r) => r.suspended).length;
    },
    [],
    0,
  );

  const dueTotal = TRACKS.reduce((sum, t) => sum + (due?.[t] ?? 0), 0);

  return (
    <section aria-label="FSRS review tracks" className="rounded-card border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <SectionLabel>FSRS review tracks</SectionLabel>
          <h3 className="text-[14px] font-semibold text-ink">
            Due today <span className="font-mono text-ink-2">{dueTotal}</span> of{' '}
            <span className="font-mono text-ink-2">{totalCards ?? 0}</span> cards
          </h3>
        </div>
        <span className="font-mono text-[11px] text-ink-3">
          {suspended ?? 0} suspended · 4 schedulable tracks · sibling burying: max 1 per word per day
        </span>
      </div>
      <ul className="mt-3 flex flex-wrap gap-1.5">
        {TRACKS.map((track) => {
          const n = due?.[track] ?? 0;
          return (
            <li
              key={track}
              title={`${TRACK_LABELS[track]} — ${n} due now`}
              className={cn(
                'flex items-center gap-1.5 rounded-chip border px-2 py-1 font-mono text-[11px]',
                n > 0 ? 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar' : 'border-hairline bg-subtle text-ink-3',
              )}
            >
              <span className="tabular-nums">{n}</span>
              <span className="tracking-wide">{TRACK_LABELS[track]}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
        The 11 learner dimensions stay independent; FSRS cards exist per (item, track). When several tracks of one item are due,
        only the most overdue is served today.
      </p>
    </section>
  );
}
