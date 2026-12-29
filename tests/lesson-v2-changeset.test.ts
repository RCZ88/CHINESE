/**
 * V5 relay legacy fix — `case 'lesson-v2'` in applyChangeset (spec §4.2).
 *
 * Before the fix, a staged changeset with task 'lesson-v2' fell through the
 * applyChangeset switch, got marked applied with EMPTY undoOps — a silent
 * no-op that reported success while persisting NOTHING. These tests pin the
 * fixed contract:
 *   1. stageValidated accepts 'lesson-v2' and validates through the ONE
 *      unified lesson contract (the version-2 payload's optional `version`
 *      field is honored),
 *   2. applyChangeset persists a real db.lessons row (not a no-op),
 *   3. the recorded batch carries a REAL undo op (delete-row lessons),
 *   4. undoBatch rolls the lesson back out cleanly and the batch is marked
 *      undone, and a second undo is rejected (idempotent guard).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import { stageValidated, applyChangeset, undoBatch } from '@/lib/aibridge/bridge';

const V2_LESSON = {
  id: 'lesson_v2_relay_1',
  schemaVersion: 1,
  version: 2, // V2 payload — accepted by the unified lessonSchema
  title: '持续状态 · 着 — ongoing state',
  level: 'HSK 3',
  source: 'ai-generated',
  objectives: ['Describe an ongoing state with 着'],
  prerequisites: [],
  targetVocab: [{ word: '着', pinyin: 'zhe', meaning: 'aspect particle (ongoing state)' }],
  grammarRefs: ['着 frame'],
  blocks: [
    { type: 'core-intuition', id: 'b1', title: 'Intuition', body: 'Marks a state that continues.' },
    {
      type: 'examples',
      id: 'b2',
      title: 'Real usage',
      items: [
        {
          hanzi: '门开着。',
          pinyin: 'mén kāi zhe.',
          translation: 'The door is open (stays open).',
          spans: [
            { start: 0, end: 1, role: 'slotA', label: '门' },
            { start: 2, end: 3, role: 'frame', label: '着' },
          ],
        },
      ],
    },
    {
      type: 'exercise',
      id: 'b3',
      exercise: {
        kind: 'cloze',
        id: 'e1',
        sentence: '窗户开_。',
        accepted: ['着'],
        explanation: 'The frame marks the ongoing state.',
        dimension: 'reading',
      },
    },
  ],
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(async () => {
  await db.lessons.clear();
  await db.stagedChangesets.clear();
  await db.aiActions.clear();
});

describe('lesson-v2 staged changeset (v5 relay legacy fix)', () => {
  it('stages a version-2 lesson payload through the unified contract', async () => {
    const staged = await stageValidated('lesson-v2', V2_LESSON, 'manual');
    expect(staged.ok).toBe(true);
    expect(staged.changeset?.task).toBe('lesson-v2');
    expect(staged.changeset?.status).toBe('pending');
    // the version field survives the zod normalization
    expect((staged.changeset?.artifact as { version?: number }).version).toBe(2);
  });

  it('applyChangeset PERSISTS a real lessons row (never a silent no-op)', async () => {
    const staged = await stageValidated('lesson-v2', V2_LESSON, 'manual');
    if (!staged.ok || !staged.changeset) throw new Error('staging failed');

    const before = await db.lessons.count();
    const applied = await applyChangeset(staged.changeset.id);
    expect(applied.ok).toBe(true);
    expect(applied.batchId).toBeTruthy();

    const after = await db.lessons.count();
    expect(after).toBe(before + 1);
    const saved = (await db.lessons.toArray()).find((l) => l.title === V2_LESSON.title);
    expect(saved).toBeTruthy();
    // fresh uuid — never the artifact's own id
    expect(saved?.id).not.toBe(V2_LESSON.id);
    // changeset transitioned to applied
    expect((await db.stagedChangesets.get(staged.changeset.id))?.status).toBe('applied');
  });

  it('records a REAL undo op and undoBatch rolls the lesson back cleanly', async () => {
    const staged = await stageValidated('lesson-v2', V2_LESSON, 'manual');
    if (!staged.ok || !staged.changeset) throw new Error('staging failed');
    const applied = await applyChangeset(staged.changeset.id);
    if (!applied.ok || !applied.batchId) throw new Error('apply failed');

    const batch = (await db.aiActions.toArray()).find((b) => b.mutationBatchId === applied.batchId);
    expect(batch).toBeTruthy();
    // THE regression pin: pre-fix this was an empty undoOps array
    expect(batch?.undoOps.length).toBeGreaterThan(0);
    expect(batch?.undoOps[0]).toMatchObject({ op: 'delete-row', table: 'lessons' });

    const undone = await undoBatch(applied.batchId);
    expect(undone.ok).toBe(true);

    // lesson row is gone; nothing else was harmed
    const remaining = (await db.lessons.toArray()).filter((l) => l.title === V2_LESSON.title);
    expect(remaining).toHaveLength(0);
    const undoneBatch = (await db.aiActions.toArray()).find((b) => b.mutationBatchId === applied.batchId);
    expect(undoneBatch?.undone).toBe(true);

    // second undo is honestly rejected, not a silent repeat
    const again = await undoBatch(applied.batchId);
    expect(again.ok).toBe(false);
  });
});
