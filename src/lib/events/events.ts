/**
 * HANZI LAB — append-only event sourcing for learning records (patch §2.3).
 *
 * Every learning mutation is appended as an immutable, ULID-keyed event to the
 * `events` table (and mirrored to the human-readable audit log). Learner-item
 * state and FSRS card state are *projections* that can be rebuilt from the
 * merged event stream, which is what makes offline Dexie <-> Supabase sync
 * conflict-free: two devices that both append events never overwrite each other.
 */
import { ulid } from 'ulid';
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import type { EventRow, NewLearningEvent, Dimension, LearnerState } from '../domain/types';

export type { LearningEvent } from '../domain/types';

/** Append one or more events (immutable, never updated in place). */
export async function logEvents(...events: NewLearningEvent[]): Promise<EventRow[]> {
  const rows: EventRow[] = events.map((e) => ({
    ...e,
    id: ulid(),
    ts: Date.now(),
  })) as EventRow[];
  await db.events.bulkPut(rows);
  return rows;
}

/** Mirror an event into the human-readable audit log (kept in sync by writers). */
export async function logEventAudited(
  audit: Parameters<typeof recordAudit>[0],
  event: NewLearningEvent,
): Promise<EventRow> {
  const [row] = await logEvents(event);
  await recordAudit(audit);
  return row;
}

export async function listEvents(opts: { limit?: number; since?: number } = {}): Promise<EventRow[]> {
  const { limit = 200, since } = opts;
  const rows = since ? await db.events.where('ts').above(since).toArray() : await db.events.orderBy('id').reverse().limit(limit).toArray();
  return rows.slice(0, limit);
}

export async function eventsBySubject(itemKey: string, limit = 100): Promise<EventRow[]> {
  // events reference itemId or itemKey depending on kind; scan in reverse
  const rows = await db.events.orderBy('id').reverse().limit(2000).toArray();
  return rows.filter((r) => {
    if ('itemId' in r) return r.itemId === itemKey;
    if ('itemKey' in r) return r.itemKey === itemKey;
    return false;
  }).slice(0, limit);
}

// ---------------------------------------------------------------------------
// Deterministic projection: rebuild learner dimension states from the log
// ---------------------------------------------------------------------------

const LADDER: LearnerState[] = ['unseen', 'encountered', 'learning', 'familiar', 'mastered'];

/**
 * Rebuild the *learner model* view of an item from the append-only events.
 * `events` must be sorted by ts ascending (or ULID ascending — same thing).
 * Returns the dimension states the log implies; it never mutates the DB.
 *
 * Projection rules (mirroring learner/model.ts):
 * - BaselineImported / SightingRecorded  -> overall = encountered (cap)
 * - ReviewAttemptLogged (correct)        -> primary dimension climbs one step
 * - ManualStateOverridden                -> hard set (last wins)
 */
export function projectLearnerState(events: EventRow[]): Partial<Record<Dimension, { state: LearnerState; updatedAt: number; updatedBy: string }>> {
  const out: Partial<Record<Dimension, { state: LearnerState; updatedAt: number; updatedBy: string }>> = {};
  const climb = (dim: Dimension, ts: number) => {
    const cur = out[dim]?.state ?? 'unseen';
    const idx = LADDER.indexOf(cur === 'dormant' ? 'familiar' : cur);
    out[dim] = { state: LADDER[Math.min(idx + 1, LADDER.length - 1)], updatedAt: ts, updatedBy: 'attempt' };
  };
  const drop = (dim: Dimension, ts: number) => {
    const cur = out[dim]?.state ?? 'unseen';
    const idx = LADDER.indexOf(cur);
    const next = idx > 1 ? LADDER[idx - 1] : 'encountered';
    out[dim] = { state: next, updatedAt: ts, updatedBy: 'attempt' };
  };
  for (const e of events) {
    switch (e.type) {
      case 'BaselineImported':
      case 'SightingRecorded':
        out.overall = { state: 'encountered', updatedAt: e.ts, updatedBy: 'import' };
        break;
      case 'ReviewAttemptLogged':
        e.correct ? climb(e.dimension, e.ts) : drop(e.dimension, e.ts);
        break;
      case 'ManualStateOverridden':
        out[e.dimension] = { state: e.to, updatedAt: e.ts, updatedBy: 'manual-override' };
        break;
      default:
        break;
    }
  }
  return out;
}

/** Projection integrity check used by Settings → Diagnostics. */
export async function eventLogStats(): Promise<{ events: number; oldest?: number; newest?: number }> {
  const count = await db.events.count();
  if (!count) return { events: 0 };
  const first = await db.events.orderBy('id').first();
  const last = await db.events.orderBy('id').last();
  return { events: count, oldest: first?.ts, newest: last?.ts };
}
