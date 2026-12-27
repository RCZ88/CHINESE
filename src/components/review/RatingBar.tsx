'use client';

/**
 * FSRS rating dock — Again / Hard / Good / Easy with live interval previews
 * (computed with the same makeFsrs() instance rateCard uses). Rendered in a
 * fixed bottom dock so it always fits the viewport without scrolling.
 */
import * as React from 'react';
import { Rating, type Grade } from 'ts-fsrs';
import { formatInterval, makeFsrs, RATING_LABELS } from '@/lib/fsrs/fsrs';
import type { ReviewCardRow } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

const RATINGS: { grade: Grade; key: string; tone: string }[] = [
  { grade: Rating.Again, key: '1', tone: 'border-cinnabar/50 bg-cinnabar-soft text-cinnabar' },
  { grade: Rating.Hard, key: '2', tone: 'border-ochre/50 bg-ochre-soft text-ink' },
  { grade: Rating.Good, key: '3', tone: 'border-jade/50 bg-jade-soft text-jade' },
  { grade: Rating.Easy, key: '4', tone: 'border-strong bg-surface text-ink' },
];

export function RatingBar({
  card,
  onRate,
  busy,
}: {
  card: ReviewCardRow;
  onRate: (g: Grade) => void;
  busy?: boolean;
}) {
  const previews = React.useMemo(() => {
    const f = makeFsrs();
    const now = new Date();
    return RATINGS.map((r) => {
      const res = f.next(card.card, now, r.grade);
      return formatInterval(res.card);
    });
  }, [card]);

  return (
    <div
      className="grid grid-cols-2 gap-2 sm:grid-cols-4"
      role="group"
      aria-label="FSRS rating — Again, Hard, Good, Easy"
    >
      {RATINGS.map((r, i) => (
        <button
          key={r.key}
          type="button"
          disabled={busy}
          onClick={() => onRate(r.grade)}
          className={cn(
            'flex min-h-[64px] flex-col items-start justify-between gap-1 rounded-card border p-2.5 text-left state-change',
            'hover:border-strong disabled:pointer-events-none disabled:opacity-50',
            r.tone,
          )}
          aria-label={`Rate ${RATING_LABELS[r.grade]} — next interval ${previews[i]}`}
        >
          <span className="flex w-full items-center justify-between gap-2">
            <span className="text-sm font-semibold">{RATING_LABELS[r.grade]}</span>
            <kbd className="keycap">{r.key}</kbd>
          </span>
          <span className="font-mono text-[13px] tabular-nums opacity-90">+{previews[i]}</span>
        </button>
      ))}
    </div>
  );
}
