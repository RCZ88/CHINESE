/**
 * HANZI LAB — Learner model service.
 *
 * Rules (Master Directive §3 / §8):
 * - Seeing a word in the reader, importing from a note, or completing a lesson
 *   NEVER automatically counts as mastery — at most it marks "encountered".
 * - Only graded attempts produce evidence that advances state.
 * - Every state change is audited, and the user can inspect/correct records.
 */
import { ulid } from 'ulid';
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import { logEvents } from '../events/events';
import type {
  Dimension,
  ItemSource,
  LearnerEntityType,
  LearnerItem,
  LearnerState,
} from '../domain/types';

const ITEM_KEY = (type: LearnerEntityType, key: string) => `${type}:${key}`;

/** Unique per (type, key) lookup — the table primary key is a ULID, so we
 *  always resolve through the compound index instead of get(). */
async function findItem(type: LearnerEntityType, key: string): Promise<LearnerItem | undefined> {
  return db.learnerItems.where('[type+key]').equals([type, key]).first();
}

export function learnerItemKey(type: LearnerEntityType, key: string) {
  return ITEM_KEY(type, key);
}

/** Get an item by natural key ("word:注意力"), creating it if absent. */
export async function ensureItem(
  type: LearnerEntityType,
  key: string,
  opts: { traditional?: string; hsk?: number; source?: ItemSource } = {},
): Promise<LearnerItem> {
  const existing = await findItem(type, key);
  const now = Date.now();
  if (existing) {
    if (opts.source) {
      const sources = [...existing.sources, opts.source].slice(-40);
      await db.learnerItems.update(existing.id, { sources, updatedAt: now });
      return { ...existing, sources, updatedAt: now };
    }
    return existing;
  }
  const item: LearnerItem = {
    id: ulid(),
    type,
    key,
    traditional: opts.traditional,
    hsk: opts.hsk,
    createdAt: now,
    updatedAt: now,
    sources: opts.source ? [opts.source] : [],
    dimensions: {},
  };
  await db.learnerItems.put(item);
  await recordAudit({
    actor: opts.source?.kind === 'baseline' || opts.source?.kind === 'reader' ? 'import' : 'system',
    category: 'item-create',
    action: 'item-created',
    subject: ITEM_KEY(type, key),
    detail: `Tracked ${type} "${key}" created${opts.source ? ` via ${opts.source.kind}` : ''}`,
  });
  return item;
}

export async function getItem(type: LearnerEntityType, key: string): Promise<LearnerItem | undefined> {
  return findItem(type, key);
}

/**
 * Record a sighting (reader / note / OCR / dictionary lookup).
 * Sightings never advance past "encountered".
 */
export async function recordSighting(
  type: LearnerEntityType,
  key: string,
  source: ItemSource,
  opts: { traditional?: string; hsk?: number } = {},
): Promise<LearnerItem> {
  const item = await ensureItem(type, key, { ...opts, source });
  const rec = item.dimensions.overall;
  if (!rec || rec.state === 'unseen') {
    await setDimensionState(item.id, 'overall', 'encountered', 'sighting', source.ref);
    await logEvents({ type: 'SightingRecorded', itemKey: `${type}:${key}`, source: source.kind });
  }
  return item;
}

/** Set one dimension's state (single source of truth for transitions + audit). */
export async function setDimensionState(
  itemId: string,
  dimension: Dimension,
  state: LearnerState,
  updatedBy: 'attempt' | 'import' | 'sighting' | 'manual-override' | 'fsrs',
  sourceRef?: string,
  opts: { audit?: boolean } = { audit: true },
): Promise<void> {
  const item = await db.learnerItems.get(itemId);
  if (!item) return;
  const prev = item.dimensions[dimension]?.state ?? 'unseen';
  const now = Date.now();
  const dimensions = {
    ...item.dimensions,
    [dimension]: { state, updatedAt: now, updatedBy, sourceRef },
  };
  await db.learnerItems.update(itemId, { dimensions, updatedAt: now });
  if (opts.audit !== false && prev !== state) {
    if (updatedBy === 'manual-override') {
      await logEvents({
        type: 'ManualStateOverridden',
        itemKey: `${item.type}:${item.key}`,
        dimension,
        from: prev,
        to: state,
      });
    }
    await recordAudit({
      actor: updatedBy === 'manual-override' ? 'user' : updatedBy === 'import' ? 'import' : 'system',
      category: 'learner-state',
      action: 'state-change',
      subject: `${item.type}:${item.key}#${dimension}`,
      detail: `${dimension}: ${prev} -> ${state} (${updatedBy}${sourceRef ? `, ${sourceRef}` : ''})`,
      payload: { from: prev, to: state, by: updatedBy },
    });
  }
}

/**
 * Evidence-based transition from a graded attempt (review or exercise).
 * Correct answers climb encountered -> learning -> familiar -> mastered;
 * wrong answers drop one level (min "learning") so the item gets re-tested.
 */
export async function applyAttemptEvidence(
  itemId: string,
  dimension: Dimension,
  correct: boolean,
  opts: { streakForMastered?: number } = {},
): Promise<void> {
  const item = await db.learnerItems.get(itemId);
  if (!item) return;
  const rec = item.dimensions[dimension];
  const current = rec?.state ?? 'unseen';
  let next: LearnerState;
  if (correct) {
    const ladder: LearnerState[] = ['unseen', 'encountered', 'learning', 'familiar', 'mastered'];
    const idx = ladder.indexOf(current);
    next = ladder[Math.min(idx + 1, ladder.length - 1)];
    // first correct evidence from unseen -> learning (skips "encountered"? no: unseen->encountered->learning)
    // one step per attempt is conservative and honest.
  } else {
    const ladder: LearnerState[] = ['unseen', 'encountered', 'learning', 'familiar', 'mastered'];
    const idx = ladder.indexOf(current);
    next = idx > 0 ? ladder[Math.max(idx - 1, 1)] : 'encountered'; // never fall below encountered once seen
    if (current === 'unseen') next = 'encountered';
  }
  await setDimensionState(itemId, dimension, next, 'attempt', 'graded-attempt');
}

/** Manual override (Progress view). Audited as user action. */
export async function overrideDimension(
  type: LearnerEntityType,
  key: string,
  dimension: Dimension,
  state: LearnerState,
): Promise<void> {
  const item = await ensureItem(type, key);
  await setDimensionState(item.id, dimension, state, 'manual-override', 'user-override');
}

/**
 * Baseline import: mark every word as ENCOUNTERED — never mastered.
 */
export async function importBaseline(
  words: { type: LearnerEntityType; key: string; hsk?: number; traditional?: string }[],
  label = 'baseline-hsk',
): Promise<number> {
  let imported = 0;
  for (const w of words) {
    const item = await ensureItem(w.type, w.key, {
      hsk: w.hsk,
      traditional: w.traditional,
      source: { kind: 'baseline', ref: label, at: Date.now() },
    });
    const rec = item.dimensions.overall;
    if (!rec || rec.state === 'unseen') {
      await setDimensionState(item.id, 'overall', 'encountered', 'import', label, { audit: false });
      imported++;
    }
  }
  await recordAudit({
    actor: 'import',
    category: 'import',
    action: 'baseline-import',
    subject: label,
    detail: `Imported ${imported} items as Encountered (never auto-marked Mastered)`,
  });
  await logEvents({ type: 'BaselineImported', label, count: imported });
  return imported;
}

/**
 * Dormancy decay: mastered/familiar dimensions untouched for `days` become
 * dormant (knowledge slipping). Explicit review or override revives them.
 */
export async function decayStaleDimensions(days = 90): Promise<number> {
  const cutoff = Date.now() - days * 86400000;
  const items = await db.learnerItems.toArray();
  let decayed = 0;
  for (const it of items) {
    for (const [dim, rec] of Object.entries(it.dimensions)) {
      if ((rec.state === 'mastered' || rec.state === 'familiar') && rec.updatedAt < cutoff) {
        await setDimensionState(it.id, dim as Dimension, 'dormant', 'fsrs', 'decay-90d');
        decayed++;
      }
    }
  }
  if (decayed) {
    await recordAudit({
      actor: 'system',
      category: 'learner-state',
      action: 'dormancy-decay',
      subject: `stale>${days}d`,
      detail: `${decayed} dimensions went dormant (no evidence in ${days} days).`,
    });
  }
  return decayed;
}

export async function countTrackedItems(): Promise<number> {
  return db.learnerItems.count();
}

/** Aggregated state distribution for the proficiency matrix. */
export async function dimensionStateCounts(): Promise<Record<string, Record<string, number>>> {
  const items = await db.learnerItems.toArray();
  const out: Record<string, Record<string, number>> = {};
  for (const it of items) {
    for (const [dim, rec] of Object.entries(it.dimensions)) {
      out[dim] ??= {};
      out[dim][rec.state] = (out[dim][rec.state] ?? 0) + 1;
    }
  }
  return out;
}
