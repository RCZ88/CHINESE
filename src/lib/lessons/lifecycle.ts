/**
 * HANZI LAB v5 — Lesson lifecycle primitives (WS-1 · Stream 2).
 *
 * The Lesson Explorer needs full lifecycle control over every lesson: where a
 * resume lands, how lessons connect in the network, replay vs reset vs delete
 * vs archive, and honest completion percentages. Everything evidence-adjacent
 * is preserved: replay/reset NEVER touch historical attempts, events or FSRS
 * scheduler state — they only reshape the progress row for a fresh attempt.
 * Delete is USER-ONLY (never AI): the AI bridge has no delete op, and the
 * audit trail records the actor explicitly.
 *
 * Pure helpers (no Dexie) live at the top so /learn views and tests can use
 * them without touching storage; async db-backed functions build on them.
 */
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import type { LessonBlock, LessonProgressRow, LessonRelationRow, LessonRelationType, LessonRow } from '../domain/types';
import { relType } from '@/lib/curriculum/compat';

/** db.meta key holding the soft-archive list (string[] of lesson ids). */
export const ARCHIVED_LESSON_IDS_KEY = 'archivedLessonIds';
/** db.meta key holding the last time the learner left /learn (NEW-chip cutoff). */
export const LEARN_LAST_VISIT_KEY = 'learn:lastVisitTs';
/** db.meta key the Dashboard/Network recommended-next highlight ring reads. */
export const RECOMMENDED_NEXT_KEY = 'recommendedNextLessonIds';

/**
 * Block types that demand learner interaction — the completion denominator.
 * Content blocks (core-intuition, examples, recap, …) are never counted;
 * `exercise` and the `word-order-transformer` stepper are.
 */
export const INTERACTIVE_BLOCK_TYPES: readonly (LessonBlock['type'])[] = ['exercise', 'word-order-transformer'];

export function isInteractiveBlock(block: LessonBlock): boolean {
  return (INTERACTIVE_BLOCK_TYPES as readonly string[]).includes(block.type);
}

/** Ordered ids of the interactive blocks of a lesson (the honest denominator). */
export function interactiveBlockIds(lesson: Pick<LessonRow, 'blocks'>): string[] {
  return (lesson.blocks ?? []).filter(isInteractiveBlock).map((b) => b.id);
}

// ---------------------------------------------------------------------------
// Pure: resume anchor + completion math
// ---------------------------------------------------------------------------

/**
 * The block id a resume should land on: the first INTERACTIVE block after the
 * learner's anchor (lastBlockId, else the deepest completed block) that is not
 * yet completed. A fresh lesson anchors before the first block → first block.
 * Falls back to the next uncompleted block of any type, else the anchor block
 * itself — resume never lands past real progress.
 */
export function firstIncompleteBlockId(
  lesson: Pick<LessonRow, 'blocks'>,
  progress?: Pick<LessonProgressRow, 'lastBlockId' | 'completedBlockIds'> | null,
): string | undefined {
  const blocks = lesson.blocks ?? [];
  if (!blocks.length) return undefined;
  const completed = new Set(progress?.completedBlockIds ?? []);

  let anchor = -1;
  if (progress?.lastBlockId) {
    const i = blocks.findIndex((b) => b.id === progress.lastBlockId);
    if (i >= 0) anchor = i;
  }
  if (anchor < 0) {
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (completed.has(blocks[i].id)) {
        anchor = i;
        break;
      }
    }
  }
  if (anchor < 0) return blocks[0].id; // fresh lesson → the first block

  for (let i = anchor + 1; i < blocks.length; i++) {
    if (isInteractiveBlock(blocks[i]) && !completed.has(blocks[i].id)) return blocks[i].id;
  }
  for (let i = anchor + 1; i < blocks.length; i++) {
    if (!completed.has(blocks[i].id)) return blocks[i].id;
  }
  return blocks[anchor].id;
}

/** db-backed version of firstIncompleteBlockId — the ?resume=1 anchor. */
export async function getFirstIncompleteBlockId(lessonId: string): Promise<string | undefined> {
  const lesson = await db.lessons.get(lessonId);
  if (!lesson) return undefined;
  const progress = await db.lessonProgress.get(lessonId);
  return firstIncompleteBlockId(lesson, progress);
}

/**
 * Honest completion percent: completed interactive blocks / total interactive
 * blocks × 100. A lesson with no interactive blocks is 100 when flagged
 * complete, 0 otherwise — never a fake fraction.
 */
export function completionPercent(
  lesson: Pick<LessonRow, 'blocks'>,
  progress?: Pick<LessonProgressRow, 'completedBlockIds' | 'completed'> | null,
): number {
  const interactive = interactiveBlockIds(lesson);
  if (!interactive.length) return progress?.completed ? 100 : 0;
  const completed = new Set(progress?.completedBlockIds ?? []);
  const done = interactive.filter((id) => completed.has(id)).length;
  return (done / interactive.length) * 100;
}

/** lessonCompletionPercent(lessonId) reads live db state; (lesson, progress) is pure. */
export function lessonCompletionPercent(lessonId: string): Promise<number>;
export function lessonCompletionPercent(lesson: LessonRow, progress?: LessonProgressRow | null): number;
export function lessonCompletionPercent(
  target: string | LessonRow,
  progress?: LessonProgressRow | null,
): number | Promise<number> {
  if (typeof target === 'string') {
    return (async () => {
      const lesson = await db.lessons.get(target);
      if (!lesson) return 0;
      const row = await db.lessonProgress.get(target);
      return completionPercent(lesson, row);
    })();
  }
  return completionPercent(target, progress);
}

// ---------------------------------------------------------------------------
// Connections (the lesson network)
// ---------------------------------------------------------------------------

export type LessonConnection = { lessonId: string; relationType: LessonRelationType };
export type LessonConnections = { upstream: LessonConnection[]; downstream: LessonConnection[] };

/** Upstream (lessons this one requires) + downstream (lessons it leads to). */
export async function lessonConnections(lessonId: string): Promise<LessonConnections> {
  const rows = await db.lessonRelations.toArray();
  return connectionsFromRows(lessonId, rows);
}

/** Pure core of lessonConnections over pre-fetched relation rows. */
export function connectionsFromRows(lessonId: string, rows: LessonRelationRow[]): LessonConnections {
  const upstream: LessonConnection[] = [];
  const downstream: LessonConnection[] = [];
  for (const r of rows) {
    const rt = relType(r);
    if (r.toLessonId === lessonId) upstream.push({ lessonId: r.fromLessonId, relationType: rt });
    else if (r.fromLessonId === lessonId) downstream.push({ lessonId: r.toLessonId, relationType: rt });
  }
  upstream.sort((a, b) => a.lessonId.localeCompare(b.lessonId));
  downstream.sort((a, b) => a.lessonId.localeCompare(b.lessonId));
  return { upstream, downstream };
}

// ---------------------------------------------------------------------------
// Replay / reset — fresh attempts WITHOUT wiping evidence
// ---------------------------------------------------------------------------

/**
 * Replay: start a fresh practice attempt. Clears the progress row (a NEW
 * attempt) but never deletes historical attempts, events or FSRS state — the
 * evidence ledger keeps every prior run. Audited as `lesson-replayed`.
 */
export async function replayLesson(lessonId: string): Promise<boolean> {
  const lesson = await db.lessons.get(lessonId);
  if (!lesson) return false;
  const now = Date.now();
  await db.lessonProgress.put({
    lessonId,
    startedAt: now,
    updatedAt: now,
    completedBlockIds: [],
    exerciseResults: {},
    completed: false,
  });
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'lesson-replayed',
    subject: `lesson:${lessonId}`,
    detail: 'Replay started — progress cleared for a fresh attempt; historical attempts, events and FSRS state untouched.',
    payload: { lessonId },
  });
  return true;
}

/**
 * Reset progress to 0% (fresh progress row). Audit detail notes explicitly
 * that the FSRS scheduler state and global attempt history are untouched.
 */
export async function resetLessonProgress(lessonId: string): Promise<boolean> {
  const lesson = await db.lessons.get(lessonId);
  if (!lesson) return false;
  const now = Date.now();
  await db.lessonProgress.put({
    lessonId,
    startedAt: now,
    updatedAt: now,
    completedBlockIds: [],
    exerciseResults: {},
    completed: false,
  });
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'lesson-progress-reset',
    subject: `lesson:${lessonId}`,
    detail: 'Progress reset to 0% — FSRS scheduler state and global attempt history untouched.',
    payload: { lessonId },
  });
  return true;
}

// ---------------------------------------------------------------------------
// Archive — soft flag in db.meta (LessonRow has no archived field)
// ---------------------------------------------------------------------------

/** The archived lesson id list from db.meta (defensive: always a string[]). */
export async function readArchivedLessonIds(): Promise<string[]> {
  try {
    const row = await db.meta.get(ARCHIVED_LESSON_IDS_KEY);
    const v = row?.value;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

async function writeArchivedLessonIds(ids: string[]): Promise<void> {
  await db.meta.put({ key: ARCHIVED_LESSON_IDS_KEY, value: ids });
}

/** Soft-archive: hides the lesson from views; undo = unarchiveLesson. */
export async function archiveLesson(lessonId: string): Promise<boolean> {
  if (!(await db.lessons.get(lessonId))) return false;
  const ids = await readArchivedLessonIds();
  if (ids.includes(lessonId)) return true; // already archived — a no-op, no duplicate audit
  await writeArchivedLessonIds([...ids, lessonId]);
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'lesson-archived',
    subject: `lesson:${lessonId}`,
    detail: 'Lesson archived (soft) — hidden from views; restore from the database view filter.',
    payload: { lessonId },
  });
  return true;
}

/** Undo for archiveLesson — removes the id from the db.meta list. */
export async function unarchiveLesson(lessonId: string): Promise<boolean> {
  const ids = await readArchivedLessonIds();
  if (!ids.includes(lessonId)) return true;
  await writeArchivedLessonIds(ids.filter((x) => x !== lessonId));
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'lesson-unarchived',
    subject: `lesson:${lessonId}`,
    detail: 'Lesson restored from the archive.',
    payload: { lessonId },
  });
  return true;
}

// ---------------------------------------------------------------------------
// Delete — USER-ONLY, removes row + progress + edges (evidence survives)
// ---------------------------------------------------------------------------

export async function deleteLesson(lessonId: string): Promise<boolean> {
  const lesson = await db.lessons.get(lessonId);
  if (!lesson) return false;
  const edges = await db.lessonRelations
    .filter((r) => r.fromLessonId === lessonId || r.toLessonId === lessonId)
    .toArray();

  await db.transaction('rw', [db.lessons, db.lessonProgress, db.lessonRelations], async () => {
    await db.lessons.delete(lessonId);
    await db.lessonProgress.delete(lessonId);
    for (const e of edges) await db.lessonRelations.delete(e.id);
  });

  // meta hygiene: drop from the archive list + the recommended-next ring
  const archived = await readArchivedLessonIds();
  if (archived.includes(lessonId)) await writeArchivedLessonIds(archived.filter((x) => x !== lessonId));
  try {
    const recRow = await db.meta.get(RECOMMENDED_NEXT_KEY);
    const rec = Array.isArray(recRow?.value) ? (recRow.value as string[]) : [];
    if (rec.includes(lessonId)) {
      await db.meta.put({ key: RECOMMENDED_NEXT_KEY, value: rec.filter((x) => x !== lessonId) });
    }
  } catch {
    // meta cleanup is best-effort — the row deletion above is the contract
  }

  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'lesson-deleted',
    subject: `lesson:${lessonId}`,
    detail: `Lesson deleted with its progress row and ${edges.length} connection(s). Historical attempts and audit history preserved.`,
    payload: { lessonId, removedEdges: edges.length },
  });
  return true;
}

// ---------------------------------------------------------------------------
// Newly-saved highlights
// ---------------------------------------------------------------------------

/** Lesson ids created strictly after `sinceTs`, oldest-first (arrival order). */
export async function newlySavedLessonIds(sinceTs: number): Promise<string[]> {
  if (!Number.isFinite(sinceTs)) return [];
  const rows = await db.lessons.where('createdAt').above(sinceTs).toArray();
  rows.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return rows.map((r) => r.id);
}
