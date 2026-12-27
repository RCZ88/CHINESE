/**
 * HANZI LAB — FSRS-6 scheduling service (ts-fsrs), anti-burnout track model.
 *
 * The 11 learner dimensions stay independent in the learner model, but FSRS
 * cards exist per (item, TRACK) — 4 schedulable tracks (patch §2.4):
 *   recognition-listening / recall-pinyin-tones / production-cloze / handwriting
 * Sibling burying guarantees at most ONE track of an item is served per day.
 * Evidence propagation grants conservative soft credit to softer dimensions
 * when a harder track passes. Full review logs are kept so the scheduling
 * algorithm can change without losing history.
 */
import { fsrs, generatorParameters, createEmptyCard, Rating, State, type Card, type Grade } from 'ts-fsrs';
import { ulid } from 'ulid';
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import { applyAttemptEvidence, ensureItem } from '../learner/model';
import { logEvents } from '../events/events';
import {
  EVIDENCE_PROPAGATION,
  TRACK_DIMENSION,
  TRACKS,
  type Dimension,
  type LearnerEntityType,
  type Track,
} from '../domain/types';
import type { ReviewCardRow, ReviewExerciseKind, ReviewLogRow, AttemptRow } from '../domain/types';

export const RATING_LABELS: Record<Grade, string> = {
  [Rating.Again]: 'Again',
  [Rating.Hard]: 'Hard',
  [Rating.Good]: 'Good',
  [Rating.Easy]: 'Easy',
};

/** Order tracks are served when several are due (easiest first). */
export const TRACK_PRIORITY: Record<Track, number> = {
  'recognition-listening': 0,
  'recall-pinyin-tones': 1,
  'production-cloze': 2,
  handwriting: 3,
};

export function makeFsrs(desiredRetention = 0.9) {
  return fsrs(generatorParameters({ request_retention: desiredRetention, enable_fuzz: true }));
}

export function cardIdOf(itemId: string, track: Track): string {
  return `${itemId}:${track}`;
}

/** Ensure a review card exists for (item, track) — created on "add to review". */
export async function ensureReviewCard(
  itemId: string,
  track: Track,
  opts: { exerciseKind?: ReviewExerciseKind; source?: string } = {},
): Promise<ReviewCardRow> {
  const id = cardIdOf(itemId, track);
  const existing = await db.reviewCards.get(id);
  if (existing) return existing;
  const row: ReviewCardRow = {
    id,
    itemId,
    track,
    dimension: TRACK_DIMENSION[track],
    card: createEmptyCard(new Date()),
    suspended: false,
    createdAt: Date.now(),
    exerciseKind: opts.exerciseKind ?? defaultExerciseKindFor(track),
    dueReason: 'New card — first review',
  };
  await db.reviewCards.put(row);
  await recordAudit({
    actor: 'user',
    category: 'review',
    action: 'card-created',
    subject: `card:${id}`,
    detail: `FSRS review card created (${track})`,
  });
  return row;
}

export function defaultExerciseKindFor(track: Track): ReviewExerciseKind {
  switch (track) {
    case 'recognition-listening':
      return 'recognition-mc';
    case 'recall-pinyin-tones':
      return 'pinyin-recall';
    case 'production-cloze':
      return 'contextual-cloze';
    case 'handwriting':
      return 'writing';
    default:
      return 'recognition-mc';
  }
}

/** Next local midnight — end of "today" for sibling burying. */
function endOfToday(): number {
  const d = new Date();
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}

/** Bury the sibling tracks of an item (max 1 track per item per day). */
async function burySiblings(itemId: string, exceptCardId: string): Promise<void> {
  const now = Date.now();
  const siblings = await db.reviewCards.where('itemId').equals(itemId).toArray();
  const updates = siblings
    .filter((s) => s.id !== exceptCardId && !s.suspended && (s.buriedUntil ?? 0) < now)
    .map((s) => db.reviewCards.update(s.id, { buriedUntil: endOfToday() }));
  if (updates.length) await Promise.all(updates);
}

/**
 * Rate a card: advance FSRS state, log everything (event + attempt + review
 * log + audit), apply evidence to the learner model with soft-credit
 * propagation to softer dimensions, and bury sibling tracks for today.
 */
export async function rateCard(
  cardRow: ReviewCardRow,
  rating: Grade,
  opts: { exerciseKind?: ReviewExerciseKind; response?: string } = {},
): Promise<{ next: Card; log: ReviewLogRow }> {
  const f = makeFsrs();
  const now = new Date();
  const { card: nextCard, log } = f.next(cardRow.card, now, rating);
  const updated: ReviewCardRow = {
    ...cardRow,
    card: nextCard,
    lastResult: RATING_LABELS[rating].toLowerCase() as 'again' | 'hard' | 'good' | 'easy',
    dueReason: dueReasonText(nextCard, rating),
    exerciseKind: opts.exerciseKind ?? cardRow.exerciseKind,
  };
  await db.reviewCards.put(updated);
  const correct = rating >= Rating.Good;
  const logRow: ReviewLogRow = {
    id: ulid(),
    cardId: updated.id,
    itemId: updated.itemId,
    track: updated.track,
    dimension: updated.dimension,
    log,
    ts: now.getTime(),
    exerciseKind: opts.exerciseKind ?? updated.exerciseKind ?? 'recognition-mc',
  };
  await db.reviewLogs.put(logRow);

  // evidence ledger: attempt row (never written before — the projection source)
  const item = await db.learnerItems.get(updated.itemId);
  const attempt: AttemptRow = {
    id: ulid(),
    ts: now.getTime(),
    itemId: updated.itemId,
    dimension: updated.dimension,
    kind: 'review',
    correct,
    response: opts.response ?? '',
    expected: item?.key ?? '',
  };
  await db.attempts.put(attempt);

  // learner-model evidence: primary dimension + conservative soft credit
  await applyAttemptEvidence(updated.itemId, updated.dimension, correct);
  if (correct) {
    for (const dim of EVIDENCE_PROPAGATION[updated.track] ?? []) {
      await applySoftCredit(updated.itemId, dim);
    }
  }

  // append-only event + human-readable audit
  await logEvents({
    type: 'ReviewAttemptLogged',
    itemId: updated.itemId,
    track: updated.track,
    dimension: updated.dimension,
    rating: (['again', 'hard', 'good', 'easy'] as const)[rating - 1],
    correct,
    exerciseKind: logRow.exerciseKind,
  });
  await recordAudit({
    actor: 'user',
    category: 'review',
    action: 'card-rated',
    subject: `card:${updated.id}`,
    detail: `${RATING_LABELS[rating]} — next in ${formatInterval(nextCard, now)}`,
    payload: { rating, stability: nextCard.stability, difficulty: nextCard.difficulty },
  });

  // sibling burying (patch §2.4): one track per item per day
  await burySiblings(updated.itemId, updated.id);

  return { next: nextCard, log: logRow };
}

/** Conservative soft credit: climb only up to "learning", never higher. */
export async function applySoftCredit(itemId: string, dim: Dimension): Promise<void> {
  const item = await db.learnerItems.get(itemId);
  if (!item) return;
  const rec = item.dimensions[dim];
  const cur = rec?.state ?? 'unseen';
  if (cur === 'dormant' || cur === 'learning' || cur === 'familiar' || cur === 'mastered') return;
  if (cur === 'unseen' || cur === 'encountered') {
    const { setDimensionState } = await import('../learner/model');
    await setDimensionState(itemId, dim, 'learning', 'fsrs', 'soft-credit');
  }
  // at 'learning' or above: soft credit changes nothing (conservative)
}

export function dueReasonText(card: Card, lastRating?: Grade): string {
  const now = Date.now();
  const due = new Date(card.due).getTime();
  if (card.state === State.New) return 'New card — first review';
  const days = Math.max(0, (due - now) / 86400000);
  const stability = card.stability.toFixed(2);
  const last = lastRating !== undefined ? `last rated ${RATING_LABELS[lastRating].toLowerCase()}` : 'history-based';
  if (due <= now) {
    return `Due now — FSRS stability ${stability}d (${last})`;
  }
  return `Scheduled in ${days.toFixed(1)}d — stability ${stability}d (${last})`;
}

export function formatInterval(card: Card, now = new Date()): string {
  const due = new Date(card.due);
  const diffMs = due.getTime() - now.getTime();
  const mins = diffMs / 60000;
  if (mins < 60) return `${Math.max(1, Math.round(mins))}m`;
  const hours = mins / 60;
  if (hours < 24) return `${Math.round(hours)}h`;
  const days = hours / 24;
  if (days < 30) return `${Math.round(days)}d`;
  return `${(days / 30).toFixed(1)}mo`;
}

export type DueCard = ReviewCardRow & { itemKey: string; itemType: string; traditional?: string };

/**
 * All due cards with sibling burying: at most ONE track per item per day.
 * When several tracks of an item are due, the most overdue one wins; the rest
 * stay buried until tomorrow even though they are technically "due".
 */
export async function dueCards(track?: Track, limit = 200): Promise<DueCard[]> {
  const now = Date.now();
  const coll = track ? db.reviewCards.where('track').equals(track) : db.reviewCards;
  const rows = await coll.toArray();
  const due = rows.filter((r) => !r.suspended && (r.buriedUntil ?? 0) <= now && new Date(r.card.due).getTime() <= now);
  // one card per item: keep the most overdue (tie-break: track priority)
  const byItem = new Map<string, typeof due[number]>();
  for (const r of due) {
    const prev = byItem.get(r.itemId);
    if (!prev) {
      byItem.set(r.itemId, r);
      continue;
    }
    const rDue = new Date(r.card.due).getTime();
    const pDue = new Date(prev.card.due).getTime();
    if (rDue < pDue || (rDue === pDue && TRACK_PRIORITY[r.track] < TRACK_PRIORITY[prev.track])) {
      byItem.set(r.itemId, r);
    }
  }
  const items = await db.learnerItems.bulkGet([...byItem.keys()]);
  return [...byItem.values()]
    .map((r, i) => ({
      ...r,
      itemKey: items[i]?.key ?? '?',
      itemType: items[i]?.type ?? 'word',
      traditional: items[i]?.traditional,
    }))
    .sort((a, b) => new Date(a.card.due).getTime() - new Date(b.card.due).getTime())
    .slice(0, limit);
}

export async function dueCount(): Promise<number> {
  const now = Date.now();
  const rows = await db.reviewCards.toArray();
  // one per item under burying — approximate the true session size honestly
  const seenItems = new Set<string>();
  let count = 0;
  for (const r of rows) {
    if (r.suspended || (r.buriedUntil ?? 0) > now) continue;
    if (new Date(r.card.due).getTime() <= now && !seenItems.has(r.itemId)) {
      seenItems.add(r.itemId);
      count++;
    }
  }
  return count;
}

/** Breakdown of due cards by schedulable track (Dashboard "by track"). */
export async function dueByTrack(): Promise<Record<string, number>> {
  const now = Date.now();
  const rows = await db.reviewCards.toArray();
  const out: Record<string, number> = {};
  for (const r of rows) {
    if (!r.suspended && (r.buriedUntil ?? 0) <= now && new Date(r.card.due).getTime() <= now) {
      out[r.track] = (out[r.track] ?? 0) + 1;
    }
  }
  return out;
}

/** All tracks that exist for an item (for the Inspector "add track" menu). */
export async function tracksOfItem(itemId: string): Promise<Track[]> {
  const rows = await db.reviewCards.where('itemId').equals(itemId).toArray();
  return rows.map((r) => r.track);
}

/** Add a word/character to FSRS review under a track, creating the item if needed. */
export async function addWordToReview(
  key: string,
  opts: {
    type?: LearnerEntityType;
    track?: Track;
    traditional?: string;
    hsk?: number;
    exerciseKind?: ReviewExerciseKind;
  } = {},
): Promise<ReviewCardRow> {
  const type = opts.type ?? (key.length === 1 ? 'character' : 'word');
  const item = await ensureItem(type, key, {
    traditional: opts.traditional,
    hsk: opts.hsk,
    source: { kind: 'review', at: Date.now() },
  });
  const track = opts.track ?? 'recognition-listening';
  return ensureReviewCard(item.id, track, { exerciseKind: opts.exerciseKind });
}

export { TRACKS };
