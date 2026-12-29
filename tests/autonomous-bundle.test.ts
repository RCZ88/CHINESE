/**
 * Autonomous bundle runtime tests (v5 WS-2/3) — the full multi-action
 * lifecycle of the `ai-autonomous-bundle` contract:
 *  - stageAutonomousBundle: a 2-lesson + link + exclusion + practice + exam +
 *    note bundle stages as ONE 'autonomous-bundle' changeset (never applies).
 *  - applyAutonomousBundle with the default all-checked selection: 2 lesson
 *    rows (source/difficulty/batchId), 1 lessonRelations edge, the exclusion
 *    item in exclusionConfig, a practice lesson row (kind 'practice'), an
 *    examRuns row, a notes row, and an aiActions batch carrying the
 *    mutationBatchId.
 *  - selective per-action checkboxes: unchecking lesson ref_2 + its link
 *    applies only 1 lesson and skips the link honestly (skippedLinks === 1).
 *  - 1-click undo: undoBatch(batchId) deletes every applied row and restores
 *    the exclusion config to its prior (empty) state.
 *  - bare-lesson auto-detection: a pasted single lesson (no bundle wrapper)
 *    normalizes into a 1-lesson bundle and applies as 1 lesson row.
 *  - request_more_context: a context-request bundle is detected, and
 *    answerContextRequests + buildStep2Prompt produce the local-data answer
 *    (dictionary definitions) the user copies back to the AI.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import { stageAutonomousBundle, applyAutonomousBundle } from '@/lib/aibridge/bundle';
import { undoBatch } from '@/lib/aibridge/bridge';
import {
  normalizeToBundle,
  bundleIsContextRequest,
  defaultSelection,
  type AutonomousBundle,
} from '@/lib/aibridge/bundle-schema';
import { answerContextRequests, buildStep2Prompt } from '@/lib/aibridge/context-fetchers';
import { getExclusionConfig } from '@/lib/exclusions/store';
import type { BundleSelection } from '@/lib/aibridge/bundle-schema';

// ---------------------------------------------------------------------------
// Fixtures — minimal schema-valid lessons (same shape as lesson-save.test.ts)
// ---------------------------------------------------------------------------

function validLesson(id: string, title: string) {
  return {
    id,
    schemaVersion: 1,
    title,
    level: 'HSK 3',
    source: 'ai-generated',
    objectives: [`Use ${title} in real sentences`],
    prerequisites: [],
    targetVocab: [{ word: '学', pinyin: 'xué', meaning: 'to learn' }],
    grammarRefs: ['把 frame'],
    blocks: [
      { type: 'core-intuition', id: `${id}_b1`, title: 'Intuition', body: 'What the frame does.' },
      {
        type: 'exercise',
        id: `${id}_b2`,
        exercise: {
          kind: 'cloze' as const,
          id: `${id}_e1`,
          sentence: `我_书。`,
          accepted: ['读'],
          explanation: 'Fill the verb slot.',
          dimension: 'grammar' as const,
        },
      },
    ],
    createdAt: 1,
    updatedAt: 1,
  };
}

function fullBundle(): Record<string, unknown> {
  return {
    bundleVersion: 1,
    rationale: 'Two connected lessons on the 把 frame, plus a drill, a checkpoint, and a takeaway note.',
    create_lessons: [
      { ...validLesson('src_1', '把 sentences I — introducing the frame'), refId: 'ref_1', difficulty: 'foundational' },
      { ...validLesson('src_2', '把 sentences II — extended objects'), refId: 'ref_2', difficulty: 'challenging' },
    ],
    link_lessons: [{ fromRef: 'ref_1', toRef: 'ref_2', relationType: 'prerequisite', note: 'I → II' }],
    update_exclusions: [{ action: 'add', key: '把 frame', kind: 'grammar', reason: 'Mastered across the two new lessons' }],
    create_practice: [
      {
        refId: 'ref_p1',
        title: '把 cloze drill',
        drill: 'cloze',
        focus: ['把'],
        exercises: [
          {
            kind: 'cloze',
            id: 'pex1',
            prompt: 'Complete the sentence',
            sentence: '他_书放在桌上。',
            accepted: ['把'],
            explanation: '把 introduces the object.',
            dimension: 'grammar',
          },
        ],
      },
    ],
    create_exam: [
      {
        title: '把 checkpoint',
        blueprint: 'weakness-checkpoint',
        hskTrack: '3',
        level: 3,
        pinyinRule: 'none',
        timeLimitMinutes: 10,
        items: [
          {
            kind: 'cloze',
            id: 'it1',
            section: 'reading',
            prompt: 'Complete: 我_饭做好了。',
            answer: '把',
            explanation: '把 frame.',
            dimension: 'grammar',
          },
        ],
      },
    ],
    create_notes_or_groups: [{ kind: 'note', title: '把 takeaway', body: '把 moves the object before the verb.', lessonRef: 'ref_1' }],
    set_recommended_next: ['ref_2'],
  };
}

beforeEach(async () => {
  await Promise.all([
    db.stagedChangesets.clear(),
    db.aiActions.clear(),
    db.lessons.clear(),
    db.lessonRelations.clear(),
    db.lessonProgress.clear(),
    db.examRuns.clear(),
    db.notes.clear(),
    db.vocabGroups.clear(),
    db.curriculumNodes.clear(),
    db.exclusionConfig.clear(),
    db.meta.clear(),
    db.auditEvents.clear(),
    db.dictionaryWords.clear(),
    db.attempts.clear(),
  ]);
});

// ---------------------------------------------------------------------------
// 1. Multi-lesson bundle: stage → apply (default selection) → verify writes
// ---------------------------------------------------------------------------

describe('autonomous bundle — stage + apply with default selection', () => {
  it('stages a multi-action bundle as ONE autonomous-bundle changeset (never applies)', async () => {
    const res = await stageAutonomousBundle(JSON.stringify(fullBundle()), 'manual');
    expect(res.ok).toBe(true);
    expect(res.changeset?.task).toBe('autonomous-bundle');
    expect(res.changeset?.status).toBe('pending');
    // staged, NOT applied — nothing written yet
    expect(await db.lessons.count()).toBe(0);
    expect(await db.lessonRelations.count()).toBe(0);
    expect(res.changeset?.diff.deletions).toEqual([]);
    expect(res.changeset?.diff.additions.length).toBeGreaterThan(4);
  });

  it('applies every action: lessons (source/difficulty/batchId), edge, exclusion, practice, exam, note + aiActions batch', async () => {
    const staged = await stageAutonomousBundle(fullBundle(), 'api');
    expect(staged.ok).toBe(true);
    if (!staged.ok || !staged.changeset) throw new Error('unexpected staging failure');

    const applied = await applyAutonomousBundle(staged.changeset.id);
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error('unexpected apply failure');
    const { batchId, createdLessonIds } = applied;

    // 2 regular lessons + 1 materialized practice lesson
    const rows = await db.lessons.toArray();
    expect(rows.length).toBe(3);
    const standalone = rows.filter((r) => r.kind === 'standalone');
    expect(standalone.length).toBe(2);
    for (const r of standalone) {
      expect(r.source).toBe('ai-generated');
      expect(r.batchId).toBe(batchId);
      expect(['foundational', 'challenging']).toContain(r.difficulty);
    }
    expect(new Set(standalone.map((r) => r.difficulty)).size).toBe(2); // per-lesson AI-chosen tiers
    expect(standalone.some((r) => r.title.includes('把 sentences I'))).toBe(true);
    expect(standalone.some((r) => r.title.includes('把 sentences II'))).toBe(true);

    // practice drill materialized as a practice lesson
    const practice = rows.find((r) => r.kind === 'practice');
    expect(practice).toBeTruthy();
    expect(practice?.title).toBe('把 cloze drill');
    expect(practice?.batchId).toBe(batchId);

    // 1 typed network edge ref_1 → ref_2
    expect(await db.lessonRelations.count()).toBe(1);
    const rel = (await db.lessonRelations.toArray())[0];
    expect(rel.relationType).toBe('prerequisite');
    expect(rel.fromLessonId).not.toBe(rel.toLessonId);
    expect(createdLessonIds).toContain(rel.fromLessonId);
    expect(createdLessonIds).toContain(rel.toLessonId);

    // exclusion proposal landed in the editable exclusion config
    const cfg = await getExclusionConfig();
    expect(cfg.items.some((i) => i.key === '把 frame' && i.addedBy === 'ai')).toBe(true);

    // exam run + note + recommended-next pointer
    expect(await db.examRuns.count()).toBe(1);
    expect((await db.examRuns.toArray())[0].title).toBe('把 checkpoint');
    expect(await db.notes.count()).toBe(1);
    expect((await db.notes.toArray())[0].title).toBe('把 takeaway');
    const rec = await db.meta.get('recommendedNextLessonIds');
    expect(Array.isArray(rec?.value)).toBe(true);

    // ONE undoable aiActions batch records the mutationBatchId
    const batches = await db.aiActions.toArray();
    expect(batches.length).toBe(1);
    expect(batches[0].task).toBe('autonomous-bundle');
    expect(batches[0].mutationBatchId).toBe(batchId);
    expect(batches[0].undone).toBe(false);

    // changeset consumed
    expect((await db.stagedChangesets.get(staged.changeset.id))?.status).toBe('applied');
  });
});

// ---------------------------------------------------------------------------
// 2. Selective per-action checkboxes
// ---------------------------------------------------------------------------

describe('autonomous bundle — selective checkbox application', () => {
  it('unchecking lesson ref_2 skips its edge honestly — never a dangling relation', async () => {
    const staged = await stageAutonomousBundle(fullBundle(), 'api');
    expect(staged.ok).toBe(true);
    if (!staged.ok || !staged.changeset) throw new Error('unexpected staging failure');

    const bundle = staged.changeset.artifact as AutonomousBundle;
    const sel: BundleSelection = defaultSelection(bundle);
    sel.lessons['ref_2'] = false; // its ref_1 → ref_2 edge stays checked → endpoint not selected

    const applied = await applyAutonomousBundle(staged.changeset.id, sel);
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error('unexpected apply failure');

    // only ref_1's lesson materialized (practice still counts as its own row)
    const rows = await db.lessons.toArray();
    const standalone = rows.filter((r) => r.kind === 'standalone');
    expect(standalone.length).toBe(1);
    expect(standalone[0].title).toContain('把 sentences I');

    // the selected edge was skipped — its endpoint lesson was not selected
    expect(await db.lessonRelations.count()).toBe(0);
    expect(applied.skippedLinks).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// 3. 1-click undo
// ---------------------------------------------------------------------------

describe('autonomous bundle — 1-click undo', () => {
  it('undoBatch(batchId) removes every applied row and restores the exclusion config', async () => {
    const staged = await stageAutonomousBundle(fullBundle(), 'manual');
    expect(staged.ok).toBe(true);
    if (!staged.ok || !staged.changeset) throw new Error('unexpected staging failure');
    const applied = await applyAutonomousBundle(staged.changeset.id);
    expect(applied.ok).toBe(true);
    if (!applied.ok) throw new Error('unexpected apply failure');

    const undone = await undoBatch(applied.batchId as string);
    expect(undone.ok).toBe(true);

    expect(await db.lessons.count()).toBe(0); // regular + practice rows all deleted
    expect(await db.lessonRelations.count()).toBe(0);
    expect(await db.examRuns.count()).toBe(0);
    expect(await db.notes.count()).toBe(0);
    expect(await db.vocabGroups.count()).toBe(0);

    // exclusion config restored to its prior state — empty items
    const cfg = await getExclusionConfig();
    expect(cfg.items).toEqual([]);

    // the batch is marked undone; a second undo is refused honestly
    const again = await undoBatch(applied.batchId as string);
    expect(again.ok).toBe(false);
    expect(again.error).toBe('already_undone');
  });
});

// ---------------------------------------------------------------------------
// 4. Bare lesson JSON auto-detection (backwards compatibility)
// ---------------------------------------------------------------------------

describe('autonomous bundle — bare lesson JSON auto-detection', () => {
  it('normalizes a pasted single lesson into a 1-lesson bundle and applies it', async () => {
    const bare = validLesson('paste_1', 'Connectors 虽然…但是');
    const normalized = normalizeToBundle(bare);
    expect(normalized.ok).toBe(true);
    if (!normalized.ok) throw new Error('unexpected normalize failure');
    expect(normalized.bundle.create_lessons?.length).toBe(1);
    expect(normalized.bundle.create_lessons?.[0].refId).toBe('ref_1');
    expect(bundleIsContextRequest(normalized.bundle)).toBe(false);

    const staged = await stageAutonomousBundle(bare, 'manual');
    expect(staged.ok).toBe(true);
    expect(staged.changeset?.task).toBe('autonomous-bundle');

    const applied = await applyAutonomousBundle(staged.changeset?.id ?? '');
    expect(applied.ok).toBe(true);
    expect(await db.lessons.count()).toBe(1);
    const row = (await db.lessons.toArray())[0];
    expect(row.title).toBe('Connectors 虽然…但是');
    expect(row.source).toBe('manual-import'); // manual paste transport → manual-import
  });
});

// ---------------------------------------------------------------------------
// 5. request_more_context — the multi-step agentic loop
// ---------------------------------------------------------------------------

describe('autonomous bundle — request_more_context flow', () => {
  it('detects a context request, answers it from the local dictionary, and builds the Step-2 prompt', async () => {
    // seed the local dictionary the AI asked to read from
    await db.dictionaryWords.put({ s: '学', r: [{ p: 'xue2', d: ['to learn', 'to study'] }], h: 1 });

    const ctxBundle = {
      bundleVersion: 1,
      rationale: 'Need dictionary data before deciding the next lesson.',
      request_more_context: [{ fetch: 'fetch_dictionary_entries', words: ['学'], why: 'Verify the learner knows this headword' }],
    };
    const staged = await stageAutonomousBundle(ctxBundle, 'manual');
    expect(staged.ok).toBe(true);
    if (!staged.ok || !staged.changeset) throw new Error('unexpected staging failure');

    // a context request is detected as such (no actions to apply yet)
    const bundle = staged.changeset.artifact as AutonomousBundle;
    expect(bundleIsContextRequest(bundle)).toBe(true);

    // the local fetchers answer from the local database
    const answers = await answerContextRequests(bundle.request_more_context ?? []);
    expect(answers.data.length).toBe(1);
    expect(answers.text).toContain('## REQUESTED LOCAL DATA');
    expect(answers.text).toContain('to learn');

    // the Step-2 prompt wraps the data + the return-the-bundle reminder
    const step2 = buildStep2Prompt(bundle.request_more_context ?? [], answers.text);
    expect(step2).toContain('Step 2');
    expect(step2).toContain('to learn');
    expect(step2).toContain('ai-autonomous-bundle');
  });

  it('reports dictionary misses honestly instead of fabricating definitions', async () => {
    const res = await answerContextRequests([
      { fetch: 'fetch_dictionary_entries', words: ['不存在的词'] },
    ]);
    expect(res.text).toContain('not found');
  });
});
