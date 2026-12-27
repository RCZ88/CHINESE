/**
 * WS4 — AI-surface persistence (Reader passage analyses, Dictionary word/char
 * enrichments, the HSK assignment recommendation) + the HSK "Accept & Start"
 * lesson write. Every write is a REPLACE of the single row keyed by the
 * surface's natural key (passageId / [targetType+targetKey] / meta key), so
 * re-runs refresh `updatedAt` instead of accumulating duplicates.
 *
 * These are thin, testable Dexie wrappers — the UI components stay presentational.
 */
import { db } from '@/lib/db/db';
import { hskAssignmentSchema } from '@/lib/aibridge/tasks';
import { validateLessonArtifact } from '@/lib/lessons/schema';
import type {
  AiEnrichmentRow,
  AiEnrichmentPayload,
  HskTrack,
  LessonRow,
  PassageAnalysisRow,
  PassageAnalysisPayload,
} from '@/lib/domain/types';
import type { z } from 'zod';

/** 'passage-analysis' artifact as produced by passageAnalysisSchema. */
export type PassageAnalysisArtifact = z.infer<typeof import('@/lib/aibridge/tasks').passageAnalysisSchema>;
/** 'word-enrichment' artifact as produced by wordEnrichmentSchema. */
export type WordEnrichmentArtifact = z.infer<typeof import('@/lib/aibridge/tasks').wordEnrichmentSchema>;
/** 'hsk-assignment' artifact as produced by hskAssignmentSchema. */
export type HskAssignmentArtifact = z.infer<typeof hskAssignmentSchema>;

// ---------------------------------------------------------------------------
// Reader — passage analyses (db.passageAnalyses, keyed by passageId)
// ---------------------------------------------------------------------------

/** Persist an analysis for a passage — replaces any existing row for it. */
export async function savePassageAnalysis(passageId: string, payload: PassageAnalysisPayload): Promise<PassageAnalysisRow> {
  const existing = await db.passageAnalyses.where('passageId').equals(passageId).first();
  const now = Date.now();
  const row: PassageAnalysisRow = existing
    ? { ...existing, payload, updatedAt: now }
    : { id: crypto.randomUUID(), passageId, payload, createdAt: now, updatedAt: now };
  await db.passageAnalyses.put(row);
  return row;
}

/** The persisted analysis for a passage (undefined = none yet). */
export async function getPassageAnalysis(passageId: string): Promise<PassageAnalysisRow | undefined> {
  return db.passageAnalyses.where('passageId').equals(passageId).first();
}

// ---------------------------------------------------------------------------
// Dictionary — word/character enrichments (db.aiEnrichments, [targetType+targetKey])
// ---------------------------------------------------------------------------

/** Persist an enrichment for a word/character — replaces any existing row. */
export async function saveAiEnrichment(
  targetType: 'word' | 'character',
  targetKey: string,
  payload: AiEnrichmentPayload,
): Promise<AiEnrichmentRow> {
  const existing = await db.aiEnrichments.where('[targetType+targetKey]').equals([targetType, targetKey]).first();
  const now = Date.now();
  const row: AiEnrichmentRow = existing
    ? { ...existing, payload, updatedAt: now }
    : { id: crypto.randomUUID(), targetType, targetKey, payload, createdAt: now, updatedAt: now };
  await db.aiEnrichments.put(row);
  return row;
}

/** The persisted enrichment for a word/character (undefined = none yet). */
export async function getAiEnrichment(
  targetType: 'word' | 'character',
  targetKey: string,
): Promise<AiEnrichmentRow | undefined> {
  return db.aiEnrichments.where('[targetType+targetKey]').equals([targetType, targetKey]).first();
}

// ---------------------------------------------------------------------------
// HSK assignment advisor — current recommendation (db.meta, single key)
// ---------------------------------------------------------------------------

export const HSK_ASSIGNMENT_META_KEY = 'hsk-assignment:current';

export type StoredHskAssignment = {
  /** the Zod-validated 'hsk-assignment' artifact */
  artifact: HskAssignmentArtifact;
  track: HskTrack;
  /** how the current recommendation arrived (recorded into lesson provenance on accept) */
  transport: 'api' | 'manual-paste';
  createdAt: number;
};

/** Persist the current HSK recommendation so it survives reloads (re-run replaces). */
export async function saveHskAssignment(
  artifact: HskAssignmentArtifact,
  track: HskTrack,
  transport: 'api' | 'manual-paste' = 'manual-paste',
): Promise<StoredHskAssignment> {
  const value: StoredHskAssignment = { artifact, track, transport, createdAt: Date.now() };
  await db.meta.put({ key: HSK_ASSIGNMENT_META_KEY, value });
  return value;
}

/** The persisted recommendation (undefined = none yet). */
export async function getHskAssignment(): Promise<StoredHskAssignment | undefined> {
  const row = await db.meta.get(HSK_ASSIGNMENT_META_KEY);
  return row?.value as StoredHskAssignment | undefined;
}

// ---------------------------------------------------------------------------
// HSK "Accept & Start Assigned Lesson" — full-lesson write to db.lessons
// ---------------------------------------------------------------------------

/**
 * Build the db.lessons row from an assignment that carries a FULL lesson.
 * The lesson is validated by lessonSchema FIRST (validateLessonArtifact);
 * nothing is written when validation fails.
 *
 * NOTE on `source`: the mission asked for `source: 'hsk-assignment'`, but the
 * frozen LessonSourceKind union ('offline-curriculum' | 'ai-generated' |
 * 'manual-import') and lessonSchema's enum do not include that literal — writing
 * it would break every later schema round-trip of the row. The assignment origin
 * is recorded instead via `kind: 'standalone'` + `provenance.provider:
 * 'hsk-assignment'` (+ importedBy transport), which round-trips cleanly.
 */
export function lessonRowFromAssignment(
  artifact: HskAssignmentArtifact,
  opts: { transport: 'api' | 'manual-paste' } = { transport: 'manual-paste' },
): { ok: true; row: LessonRow } | { ok: false; issues: string[] } {
  if (!artifact.lesson) {
    return {
      ok: false,
      issues: ['This recommendation carries a lessonPlan only (no full lesson object) — use the /learn prefill path instead.'],
    };
  }
  const check = validateLessonArtifact(artifact.lesson);
  if (!check.ok) {
    return { ok: false, issues: check.issues };
  }
  const now = Date.now();
  // lessonSchema (the authoritative validation contract) is a structural SUPERSET
  // of the domain LessonRow block types (e.g. extended contrast-table rows) —
  // the same artifact→row bridge the /api/ai/generate path uses. The row keeps
  // its schema-valid fields; only the compile-time widen needs a cast.
  const row = {
    ...check.lesson,
    // identity stays schema-valid; timestamps refreshed on accept
    createdAt: check.lesson.createdAt || now,
    updatedAt: now,
    kind: 'standalone',
    provenance: {
      ...(check.lesson.provenance ?? {}),
      provider: 'hsk-assignment',
      importedBy: opts.transport,
    },
  } as unknown as LessonRow;
  return { ok: true, row };
}

/** Validate + store the assignment's full lesson; returns the lesson id for navigation. */
export async function acceptHskAssignmentLesson(
  artifact: HskAssignmentArtifact,
  opts: { transport: 'api' | 'manual-paste' } = { transport: 'manual-paste' },
): Promise<{ ok: true; lessonId: string } | { ok: false; issues: string[] }> {
  const built = lessonRowFromAssignment(artifact, opts);
  if (!built.ok) return built;
  // The AI payload's id is a PLACEHOLDER (the output contract tells the model
  // "the app rewrites it") — mint a fresh uuid so repeated accepts never
  // collide or overwrite a previous row (same discipline as saveLessonArtifact).
  const freshId =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `hsk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  const row = { ...built.row, id: freshId } as LessonRow;
  await db.lessons.put(row);
  return { ok: true, lessonId: freshId };
}
