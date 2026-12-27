'use client';

/**
 * Live due-review badge for the rail (liveQuery over FSRS cards).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';

export function useDueBadge(): number {
  const count = useLiveQuery(() => {
    const now = new Date();
    return db.reviewCards.filter((r) => !r.suspended && new Date(r.card.due) <= now).count();
  }, []);
  return count ?? 0;
}
