'use client';

/**
 * reader/learnerCompat — duplicate-safe learner-model shims for the Reader
 * (mirrors notes/learnerCompat from Stream D).
 *
 * WORKAROUND for a lib-level bug (src/lib/learner/model.ts — read-only for
 * this stream): `db.learnerItems` is keyed by ULID `id` with a UNIQUE `key`
 * index, but `ensureItem()/getItem()` look rows up with the composite natural
 * key ("word:<key>") via a primary-key `get()` — which never matches. The
 * creation path is correct, but re-ensuring an EXISTING item attempts a
 * duplicate insert and throws a ConstraintError on the unique `key` index
 * (e.g. analyzePassage({recordSightings:true}) on a passage that shares any
 * word with a previously read one). These shims find items by the indexed
 * raw key first and only delegate to the lib's creation paths.
 */
import { db } from '@/lib/db/db';
import { recordSighting, setDimensionState } from '@/lib/learner/model';
import { logEvents } from '@/lib/events/events';
import type { ItemSource, LearnerItem } from '@/lib/domain/types';

/** Find an existing word item by its raw key (indexed) — primary key is ULID. */
export async function findWordItem(word: string): Promise<LearnerItem | undefined> {
  const rows = await db.learnerItems.where('key').equals(word).toArray();
  return rows.find((it) => it.type === 'word') ?? rows[0];
}

/**
 * Duplicate-safe word sighting: new words delegate to the lib's
 * recordSighting (creation + overall→encountered + event are correct there);
 * already-tracked words get the same transition and event without the
 * broken re-ensure.
 */
export async function recordWordSightingSafe(word: string, source: ItemSource): Promise<void> {
  const existing = await findWordItem(word);
  if (!existing) {
    await recordSighting('word', word, source);
    return;
  }
  const overall = existing.dimensions.overall;
  if (!overall || overall.state === 'unseen') {
    await setDimensionState(existing.id, 'overall', 'encountered', 'sighting', source.ref);
    await logEvents({ type: 'SightingRecorded', itemKey: `word:${word}`, source: source.kind });
  } else {
    const now = Date.now();
    const sources = [...existing.sources, source].slice(-40);
    await db.learnerItems.update(existing.id, { sources, updatedAt: now });
  }
}
