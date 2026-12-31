/**
 * Lesson lifecycle tests (WS-1 · Stream 2).
 *
 * Covers the full lifecycle lib behind the Lesson Explorer:
 *  - getFirstIncompleteBlockId / firstIncompleteBlockId — resume anchors for
 *    fresh + mid-progress lessons (interactive-block logic).
 *  - lessonCompletionPercent — honest interactive-block math (both overloads).
 *  - lessonConnections — upstream/downstream degree from lessonRelations.
 *  - replayLesson — progress cleared for a NEW attempt while attempts/events
 *    (the evidence ledger) survive untouched.
 *  - resetLessonProgress — 0% reset + audit row, evidence untouched.
 *  - deleteLesson — row + progress + incident edges gone, unrelated edges and
 *    attempts survive, archived-list hygiene.
 *  - archiveLesson/unarchiveLesson — the db.meta soft-archive list + undo.
 *  - newlySavedLessonIds — the NEW-chip cutoff.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  ARCHIVED_LESSON_IDS_KEY,
  archiveLesson,
  completionPercent,
  connectionsFromRows,
  deleteLesson,
  firstIncompleteBlockId,
  getFirstIncompleteBlockId,
  interactiveBlockIds,
  lessonCompletionPercent,
  lessonConnections,
  newlySavedLessonIds,
  readArchivedLessonIds,
  replayLesson,
  resetLessonProgress,
  unarchiveLesson,
} from '@/lib/lessons/lifecycle';
import type { AttemptRow, LessonProgressRow, LessonRelationRow, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let seq = 0;
function makeLesson(id: string, overrides: Partial<LessonRow> = {}): LessonRow {
  seq += 1;
  const base: LessonRow = {
    id,
    schemaVersion: 1,
    title: `Lesson ${id}`,
    level: 'HSK 3',
    source: 'ai-generated',
    objectives: [],
    prerequisites: [],
    targetVocab: [],
    grammarRefs: [],
    blocks: [
      { type: 'core-intuition', id: `${id}_b1`, title: 'Intuition', body: 'Body text.' },
      {
        type: 'exercise',
        id: `${id}_b2`,
        exercise: {
          kind: 'mcq',
          id: `${id}_e1`,
          prompt: 'Pick one',
          options: ['a', 'b'],
          answerIndex: 0,
          explanation: '',
          dimension: 'reading',
        },
      },
      {
        type: 'word-order-transformer',
        id: `${id}_b3`,
        title: 'Transformer',
        steps: [{ en: 'I eat.', zh: '我吃。' }],
        explanation: '',
      },
      { type: 'examples', id: `${id}_b4`, title: 'Examples', items: [] },
      {
        type: 'exercise',
        id: `${id}_b5`,
        exercise: {
          kind: 'cloze',
          id: `${id}_e2`,
          sentence: '我_饭。',
          accepted: ['吃'],
          explanation: '',
          dimension: 'reading',
        },
      },
    ],
    createdAt: 1_000 + seq,
    updatedAt: 1_000 + seq,
  };
  return { ...base, ...overrides };
}

function makeProgress(lessonId: string, p: Partial<LessonProgressRow> = {}): LessonProgressRow {
  return {
    lessonId,
    startedAt: 100,
    updatedAt: 200,
    completedBlockIds: [],
    exerciseResults: {},
    completed: false,
    ...p,
  };
}

function makeAttempt(lessonId: string): AttemptRow {
  return {
    id: `att_${lessonId}`,
    ts: 500,
    lessonId,
    dimension: 'reading',
    kind: 'lesson-exercise',
    correct: true,
    response: 'a',
    expected: 'a',
  };
}

function rel(id: string, from: string, to: string, relationType: NonNullable<LessonRelationRow['relationType']>): LessonRelationRow {
  return { id, fromLessonId: from, toLessonId: to, relation: relationType, relationType, createdAt: 1 };
}

beforeEach(async () => {
  await Promise.all([
    db.lessons.clear(),
    db.lessonProgress.clear(),
    db.lessonRelations.clear(),
    db.attempts.clear(),
    db.auditEvents.clear(),
    db.events.clear(),
    db.meta.clear(),
  ]);
});

// ---------------------------------------------------------------------------
// interactive blocks + resume anchors
// ---------------------------------------------------------------------------

describe('interactive block identification', () => {
  it('exercise + word-order-transformer are interactive; content blocks are not', () => {
    const l = makeLesson('L');
    expect(interactiveBlockIds(l)).toEqual([`${l.id}_b2`, `${l.id}_b3`, `${l.id}_b5`]);
  });
});

describe('firstIncompleteBlockId (pure)', () => {
  it('fresh lesson (no progress) → the first block id', () => {
    const l = makeLesson('L');
    expect(firstIncompleteBlockId(l, undefined)).toBe(`${l.id}_b1`);
    expect(firstIncompleteBlockId(l, null)).toBe(`${l.id}_b1`);
  });

  it('mid-progress → the first interactive block after lastBlockId', () => {
    const l = makeLesson('L');
    const p = makeProgress(l.id, { lastBlockId: `${l.id}_b2`, completedBlockIds: [`${l.id}_b1`, `${l.id}_b2`] });
    expect(firstIncompleteBlockId(l, p)).toBe(`${l.id}_b3`);
  });

  it('anchor on a content block skips to the next interactive block', () => {
    const l = makeLesson('L');
    const p = makeProgress(l.id, {
      lastBlockId: `${l.id}_b4`,
      completedBlockIds: [`${l.id}_b1`, `${l.id}_b2`, `${l.id}_b3`],
    });
    expect(firstIncompleteBlockId(l, p)).toBe(`${l.id}_b5`);
  });

  it('no lastBlockId → falls back to the deepest completed block as anchor', () => {
    const l = makeLesson('L');
    const p = makeProgress(l.id, { completedBlockIds: [`${l.id}_b1`, `${l.id}_b2`] });
    expect(firstIncompleteBlockId(l, p)).toBe(`${l.id}_b3`);
  });

  it('everything after the anchor completed → returns the anchor block itself', () => {
    const l = makeLesson('L');
    const p = makeProgress(l.id, {
      lastBlockId: `${l.id}_b5`,
      completedBlockIds: [`${l.id}_b1`, `${l.id}_b2`, `${l.id}_b3`, `${l.id}_b4`, `${l.id}_b5`],
    });
    expect(firstIncompleteBlockId(l, p)).toBe(`${l.id}_b5`);
  });

  it('lesson with no blocks → undefined', () => {
    const l = makeLesson('L', { blocks: [] });
    expect(firstIncompleteBlockId(l, undefined)).toBeUndefined();
  });
});

describe('getFirstIncompleteBlockId (db)', () => {
  it('reads lesson + progress from the database', async () => {
    const l = makeLesson('L');
    await db.lessons.put(l);
    await db.lessonProgress.put(
      makeProgress(l.id, { lastBlockId: `${l.id}_b2`, completedBlockIds: [`${l.id}_b1`, `${l.id}_b2`] }),
    );
    expect(await getFirstIncompleteBlockId(l.id)).toBe(`${l.id}_b3`);
  });

  it('missing lesson → undefined', async () => {
    expect(await getFirstIncompleteBlockId('nope')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// completion percent
// ---------------------------------------------------------------------------

describe('lessonCompletionPercent', () => {
  it('pure overload: honest fraction of interactive blocks', () => {
    const l = makeLesson('L'); // 3 interactive
    expect(completionPercent(l, makeProgress(l.id, { completedBlockIds: [`${l.id}_b2`] }))).toBeCloseTo(100 / 3, 5);
    expect(
      completionPercent(l, makeProgress(l.id, { completedBlockIds: [`${l.id}_b2`, `${l.id}_b3`] })),
    ).toBeCloseTo(200 / 3, 5);
    expect(
      completionPercent(l, makeProgress(l.id, { completedBlockIds: [`${l.id}_b1`, `${l.id}_b4`] })),
    ).toBe(0);
  });

  it('pure overload: completed content blocks never count', () => {
    const l = makeLesson('L');
    expect(completionPercent(l, makeProgress(l.id, { completed: true }))).toBe(0); // 0 interactive done, 3 exist
  });

  it('no interactive blocks → 100 only when flagged complete', () => {
    const l = makeLesson('L', { blocks: [{ type: 'recap', id: 'r', title: 'R', body: 'b' }] });
    expect(completionPercent(l, makeProgress(l.id, { completed: true }))).toBe(100);
    expect(completionPercent(l, makeProgress(l.id))).toBe(0);
    expect(completionPercent(l, undefined)).toBe(0);
  });

  it('id overload reads live db state', async () => {
    const l = makeLesson('L');
    await db.lessons.put(l);
    await db.lessonProgress.put(
      makeProgress(l.id, { completedBlockIds: [`${l.id}_b2`, `${l.id}_b3`, `${l.id}_b5`] }),
    );
    expect(await lessonCompletionPercent(l.id)).toBe(100);
  });

  it('id overload: missing lesson → 0', async () => {
    expect(await lessonCompletionPercent('ghost')).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// connections
// ---------------------------------------------------------------------------

describe('lessonConnections', () => {
  it('upstream + downstream with relation types, deterministic order', async () => {
    const a = makeLesson('A');
    const b = makeLesson('B');
    const c = makeLesson('C');
    const d = makeLesson('D');
    await db.lessons.bulkPut([a, b, c, d]);
    await db.lessonRelations.bulkPut([
      rel('r1', 'A', 'B', 'prerequisite'),
      rel('r2', 'A', 'C', 'continuation'),
      rel('r3', 'D', 'A', 'branch'),
    ]);

    const conns = await lessonConnections('A');
    expect(conns.upstream).toEqual([{ lessonId: 'D', relationType: 'branch' }]);
    expect(conns.downstream).toEqual([
      { lessonId: 'B', relationType: 'prerequisite' },
      { lessonId: 'C', relationType: 'continuation' },
    ]);

    // degree counts
    expect(conns.upstream.length + conns.downstream.length).toBe(3);
    expect(connectionsFromRows('B', await db.lessonRelations.toArray())).toEqual({
      upstream: [{ lessonId: 'A', relationType: 'prerequisite' }],
      downstream: [],
    });
  });
});

// ---------------------------------------------------------------------------
// replay — fresh attempt, evidence kept
// ---------------------------------------------------------------------------

describe('replayLesson', () => {
  it('clears the progress row for a fresh attempt but keeps attempts + events', async () => {
    const l = makeLesson('L');
    await db.lessons.put(l);
    await db.lessonProgress.put(
      makeProgress(l.id, {
        completed: true,
        lastBlockId: `${l.id}_b5`,
        completedBlockIds: [`${l.id}_b1`, `${l.id}_b2`, `${l.id}_b3`, `${l.id}_b4`, `${l.id}_b5`],
        exerciseResults: { [`${l.id}_e1`]: { correct: true, response: 'a', at: 300 } },
      }),
    );
    const attempt = makeAttempt(l.id);
    await db.attempts.put(attempt);
    await db.events.put({ type: 'LessonCompleted', id: 'ev1', ts: 400, lessonId: l.id, score: 3, of: 3 });

    const before = Date.now();
    expect(await replayLesson(l.id)).toBe(true);

    const p = await db.lessonProgress.get(l.id);
    expect(p).toBeTruthy();
    expect(p?.completed).toBe(false);
    expect(p?.completedBlockIds).toEqual([]);
    expect(p?.exerciseResults).toEqual({});
    expect(p?.lastBlockId).toBeUndefined();
    expect(p?.startedAt).toBeGreaterThanOrEqual(before);

    // evidence survives
    expect(await db.attempts.get(attempt.id)).toEqual(attempt);
    expect(await db.events.get('ev1')).toBeTruthy();

    // audited
    const audit = await db.auditEvents.where('subject').equals(`lesson:${l.id}`).toArray();
    expect(audit.some((e) => e.action === 'lesson-replayed' && e.actor === 'user')).toBe(true);
  });

  it('missing lesson → false, no progress row created', async () => {
    expect(await replayLesson('ghost')).toBe(false);
    expect(await db.lessonProgress.get('ghost')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// reset
// ---------------------------------------------------------------------------

describe('resetLessonProgress', () => {
  it('resets to 0% with an audit row; attempts + FSRS-adjacent evidence untouched', async () => {
    const l = makeLesson('L');
    await db.lessons.put(l);
    await db.lessonProgress.put(
      makeProgress(l.id, {
        completed: true,
        lastBlockId: `${l.id}_b5`,
        completedBlockIds: [`${l.id}_b2`, `${l.id}_b3`],
        exerciseResults: { [`${l.id}_e1`]: { correct: false, response: 'x', at: 300 } },
      }),
    );
    const attempt = makeAttempt(l.id);
    await db.attempts.put(attempt);

    const before = Date.now();
    expect(await resetLessonProgress(l.id)).toBe(true);

    const p = await db.lessonProgress.get(l.id);
    expect(p?.completed).toBe(false);
    expect(p?.completedBlockIds).toEqual([]);
    expect(p?.exerciseResults).toEqual({});
    expect(p?.lastBlockId).toBeUndefined();
    expect(p?.startedAt).toBeGreaterThanOrEqual(before);
    expect(p?.updatedAt).toBeGreaterThanOrEqual(before);

    expect(await db.attempts.get(attempt.id)).toEqual(attempt);

    const audit = await db.auditEvents
      .where('subject')
      .equals(`lesson:${l.id}`)
      .filter((e) => e.action === 'lesson-progress-reset')
      .toArray();
    expect(audit).toHaveLength(1);
    expect(audit[0].detail).toContain('FSRS');
  });

  it('missing lesson → false', async () => {
    expect(await resetLessonProgress('ghost')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// delete — user-only, evidence survives
// ---------------------------------------------------------------------------

describe('deleteLesson', () => {
  it('removes row + progress + incident edges; unrelated edges, attempts and audit survive', async () => {
    const a = makeLesson('A');
    const b = makeLesson('B');
    const c = makeLesson('C');
    await db.lessons.bulkPut([a, b, c]);
    await db.lessonProgress.put(makeProgress(b.id, { completedBlockIds: [`${b.id}_b2`] }));
    await db.lessonRelations.bulkPut([
      rel('r_ab', 'A', 'B', 'prerequisite'),
      rel('r_bc', 'B', 'C', 'continuation'),
      rel('r_ac', 'A', 'C', 'related'), // must survive
    ]);
    const attempt = makeAttempt(b.id);
    await db.attempts.put(attempt);

    expect(await deleteLesson(b.id)).toBe(true);

    expect(await db.lessons.get(b.id)).toBeUndefined();
    expect(await db.lessonProgress.get(b.id)).toBeUndefined();
    expect(await db.lessonRelations.get('r_ab')).toBeUndefined();
    expect(await db.lessonRelations.get('r_bc')).toBeUndefined();
    expect(await db.lessonRelations.get('r_ac')).toBeTruthy();
    expect(await db.lessons.get('A')).toBeTruthy();
    expect(await db.lessons.get('C')).toBeTruthy();
    expect(await db.attempts.get(attempt.id)).toEqual(attempt);

    const audit = await db.auditEvents.where('subject').equals(`lesson:${b.id}`).toArray();
    expect(audit.some((e) => e.action === 'lesson-deleted' && e.actor === 'user')).toBe(true);
  });

  it('drops the lesson from the archive list + recommended-next ring (meta hygiene)', async () => {
    const a = makeLesson('A');
    const b = makeLesson('B');
    await db.lessons.bulkPut([a, b]);
    await db.meta.put({ key: ARCHIVED_LESSON_IDS_KEY, value: [b.id, a.id] });
    await db.meta.put({ key: 'recommendedNextLessonIds', value: [b.id, a.id] });

    expect(await deleteLesson(b.id)).toBe(true);
    expect(await readArchivedLessonIds()).toEqual([a.id]);
    const rec = await db.meta.get('recommendedNextLessonIds');
    expect(rec?.value).toEqual([a.id]);
  });

  it('missing lesson → false', async () => {
    expect(await deleteLesson('ghost')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// archive / unarchive (db.meta soft flag)
// ---------------------------------------------------------------------------

describe('archiveLesson / unarchiveLesson', () => {
  it('archives via the db.meta list, idempotently, with an audit row', async () => {
    const a = makeLesson('A');
    const b = makeLesson('B');
    await db.lessons.bulkPut([a, b]);

    expect(await readArchivedLessonIds()).toEqual([]);
    expect(await archiveLesson(a.id)).toBe(true);
    expect(await archiveLesson(a.id)).toBe(true); // idempotent
    expect(await archiveLesson(b.id)).toBe(true);
    expect(await readArchivedLessonIds()).toEqual([a.id, b.id]);

    const audit = await db.auditEvents.where('subject').equals(`lesson:${a.id}`).toArray();
    expect(audit.filter((e) => e.action === 'lesson-archived')).toHaveLength(1);
  });

  it('archive of a missing lesson → false', async () => {
    expect(await archiveLesson('ghost')).toBe(false);
    expect(await readArchivedLessonIds()).toEqual([]);
  });

  it('unarchive removes from the list (undo) and is a safe no-op when absent', async () => {
    const a = makeLesson('A');
    await db.lessons.put(a);
    await archiveLesson(a.id);

    expect(await unarchiveLesson(a.id)).toBe(true);
    expect(await readArchivedLessonIds()).toEqual([]);
    expect(await unarchiveLesson(a.id)).toBe(true); // no-op

    const audit = await db.auditEvents.where('subject').equals(`lesson:${a.id}`).toArray();
    expect(audit.some((e) => e.action === 'lesson-unarchived')).toBe(true);
  });

  it('readArchivedLessonIds tolerates malformed meta values', async () => {
    await db.meta.put({ key: ARCHIVED_LESSON_IDS_KEY, value: 'not-a-list' });
    expect(await readArchivedLessonIds()).toEqual([]);
    await db.meta.put({ key: ARCHIVED_LESSON_IDS_KEY, value: ['ok', 42, null] });
    expect(await readArchivedLessonIds()).toEqual(['ok']);
  });
});

// ---------------------------------------------------------------------------
// newly-saved highlights
// ---------------------------------------------------------------------------

describe('newlySavedLessonIds', () => {
  it('lessons created strictly after the cutoff, oldest first', async () => {
    await db.lessons.bulkPut([
      makeLesson('old1', { createdAt: 100, updatedAt: 100 }),
      makeLesson('old2', { createdAt: 200, updatedAt: 200 }),
      makeLesson('new1', { createdAt: 300, updatedAt: 300 }),
      makeLesson('new2', { createdAt: 250, updatedAt: 250 }),
    ]);
    expect(await newlySavedLessonIds(150)).toEqual(['old2', 'new2', 'new1']);
    expect(await newlySavedLessonIds(300)).toEqual([]);
    expect(await newlySavedLessonIds(Number.NaN)).toEqual([]);
  });
});
