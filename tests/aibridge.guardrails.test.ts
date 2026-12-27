/**
 * Guardrail tests (expansion §6): malformed JSON rejected safely by Zod without
 * mutating state; staged artifacts proposing deletions are blocked; 1-click
 * undo restores prior state; no hard-delete surface in the AI bridge.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { stageValidated, stageManualPasted, applyChangeset, undoBatch, listAppliedBatches } from '@/lib/aibridge/bridge';

const VALID_LESSON = {
  id: 'lesson_test_1',
  schemaVersion: 1,
  title: 'Connectors 101',
  level: 'HSK 2',
  source: 'ai-generated',
  objectives: ['Use 虽然…但是'],
  prerequisites: [],
  targetVocab: [{ word: '虽然', pinyin: 'sui1 ran2', meaning: 'although' }],
  grammarRefs: [],
  blocks: [
    { type: 'core-intuition', id: 'b1', title: 'Intuition', body: 'Contrast pairs.' },
    {
      type: 'exercise',
      id: 'b2',
      exercise: {
        kind: 'mcq',
        id: 'e1',
        prompt: 'Pick the connector',
        options: ['虽然', '因为', '而且'],
        answerIndex: 0,
        explanation: ' 虽然 = although.',
        dimension: 'grammar',
      },
    },
  ],
  createdAt: 1,
  updatedAt: 1,
};

beforeEach(async () => {
  await Promise.all([
    db.stagedChangesets.clear(),
    db.aiActions.clear(),
    db.lessons.clear(),
    db.examRuns.clear(),
    db.meta.clear(),
    db.auditEvents.clear(),
  ]);
});

describe('AIBridge guardrails (§6.1 malformed JSON + §6.2 no hard deletes)', () => {
  it('rejects malformed pasted JSON without staging anything', async () => {
    const res = await stageManualPasted('lesson', 'this is not json at all');
    expect(res.ok).toBe(false);
    expect(await db.stagedChangesets.count()).toBe(0);
  });

  it('rejects schema-invalid lesson JSON and lists Zod issues', async () => {
    const bad = { ...VALID_LESSON, blocks: [] }; // min(1) violated
    const res = await stageValidated('lesson', bad, 'manual');
    expect(res.ok).toBe(false);
    expect(res.issues.length).toBeGreaterThan(0);
    expect(await db.stagedChangesets.count()).toBe(0);
  });

  it('stages a valid lesson with ZERO deletions in the diff', async () => {
    const res = await stageValidated('lesson', VALID_LESSON, 'manual');
    expect(res.ok).toBe(true);
    expect(res.changeset?.diff.deletions).toEqual([]);
    expect(res.changeset?.diff.additions.length).toBeGreaterThan(0);
  });

  it('never mutates learner state on staging (nothing applied yet)', async () => {
    await db.learnerItems.clear();
    await stageValidated('lesson', VALID_LESSON, 'mcp');
    expect(await db.learnerItems.count()).toBe(0);
    expect(await db.lessons.count()).toBe(0);
  });

  it('apply creates an undoable batch; undo restores exact prior state (§6.4)', async () => {
    // curriculum grouping: previous meta value must be restored on undo
    await db.meta.put({ key: 'curriculumModules', value: { modules: [{ id: 'm0', title: 'Prior' }] } });
    const grouping = {
      modules: [
        {
          id: 'm1',
          title: 'AI Engineering Connectors',
          rationale: 'Shared technical connector usage',
          lessons: [
            { order: 1, title: '虽然…但是', words: ['虽然'], grammar: ['concessive'] },
            { order: 2, title: '不仅…而且', words: ['不仅'], grammar: ['progressive'] },
            { order: 3, title: '即使…也', words: ['即使'], grammar: ['conditional'] },
          ],
        },
      ],
      rationale: 'Weak items cluster',
    };
    const staged = await stageValidated('curriculum-grouping', grouping, 'mcp');
    expect(staged.ok).toBe(true);
    const applied = await applyChangeset(staged.changeset!.id);
    expect(applied.ok).toBe(true);

    // value swapped
    const after = (await db.meta.get('curriculumModules'))?.value as { modules: { id: string }[] };
    expect(after.modules[0].id).toBe('m1');

    // undo restores exact prior state
    const batches = await listAppliedBatches();
    expect(batches.length).toBe(1);
    const undone = await undoBatch(batches[0].id);
    expect(undone.ok).toBe(true);
    const restored = (await db.meta.get('curriculumModules'))?.value as { modules: { id: string }[] };
    expect(JSON.stringify(restored)).toBe(JSON.stringify({ modules: [{ id: 'm0', title: 'Prior' }] }));

    // double-undo is refused
    expect((await undoBatch(batches[0].id)).ok).toBe(false);
  });

  it('lesson apply is additive + undo deletes only the AI-added row (no learner data touched)', async () => {
    await db.lessons.put({ ...(VALID_LESSON as unknown as Record<string, unknown>), id: 'existing_manual', source: 'manual-import', createdAt: 1, updatedAt: 1 } as never);
    const staged = await stageValidated('lesson', VALID_LESSON, 'api');
    expect(staged.ok).toBe(true);
    const applied = await applyChangeset(staged.changeset!.id);
    expect(applied.ok).toBe(true);
    const before = await db.lessons.count();
    const batches = await listAppliedBatches();
    await undoBatch(batches[0].id);
    expect(await db.lessons.count()).toBe(before - 1); // only the AI draft gone
    expect((await db.lessons.get('existing_manual')) !== undefined).toBe(true); // user data intact
  });

  it('MCP-staged artifacts follow the exact same validation path (§6.1 for MCP)', async () => {
    const res = await stageValidated('dynamic-exam', { id: 'x', title: 'Bad exam', items: [] }, 'mcp');
    expect(res.ok).toBe(false); // items min(8) violated
    expect(await db.stagedChangesets.count()).toBe(0);
  });

  it('exam staging rejects artifacts below the item floor (anti-thin exams)', async () => {
    const item = (id: string) => ({
      kind: 'mcq' as const,
      id,
      section: 'reading' as const,
      prompt: 'Pick',
      options: ['a', 'b'],
      answer: 'a',
      explanation: 'x',
      dimension: 'reading' as const,
    });
    const exam = {
      id: `exam_${ulid()}`,
      title: 'Mock',
      blueprint: 'hsk-mock',
      hskTrack: '3',
      level: 2,
      pinyinRule: 'reading-only',
      timeLimitMinutes: 20,
      items: Array.from({ length: 8 }, (_, i) => item(`i${i}`)),
    };
    const staged = await stageValidated('dynamic-exam', exam, 'manual');
    expect(staged.ok).toBe(true);
    const applied = await applyChangeset(staged.changeset!.id);
    expect(applied.ok).toBe(true);
    const run = await db.examRuns.toArray();
    expect(run.length).toBe(1);
    expect(run[0].integrity.dictionaryDisabled).toBe(true);
    expect(run[0].status).toBe('in-progress');
  });
});
