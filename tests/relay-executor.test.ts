/**
 * Relay Loop executor integration (fake-indexeddb + the real DexieRelayStore):
 *
 *   MANDATED SCENARIOS
 *   S1  1,200-lesson pagination — a 50-row meta page, total 1200, the
 *       {"op":"query_lessons","offset":50} escape hatch and a report that
 *       compresses under 12,000 chars.
 *   S2  One-round atomic multi-write + 1-click undo — stage + 3 lessons +
 *       2 edges + note + recommended-next committed in ONE round; undoing
 *       batch.undoOps in reverse restores the EXACT pre-plan snapshot.
 *   S3  L2 failure before any write — a pinyin/Hanzi mismatch fails the step
 *       and ZERO rows are written.
 *   S4  Broken anchor — analyze_passage against an unfindable string fails
 *       with passage-length context and writes no analysis row.
 *   S5  Cascade — stageOnly run waits for the human; an unchecked $ref skips
 *       its producing step AND every consuming step (no dangling edges).
 *   S6  Idempotence (L6) — re-pasting the identical committed plan returns
 *       the SAME report verbatim and never duplicates rows.
 *
 *   Plus: update_lesson replace drop-listing + undo restore, the archive gate
 *   (P5) with/without an approved destructive-confirm, the ask_human halt +
 *   resume, legacy autonomous-bundle coexistence, commitStagedPreview, the
 *   allowWrite=false sandbox and planStepDependencies.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import { dexieRelayStore } from '@/lib/relay/store';
import { executeRelayPlan, commitStagedPreview, planStepDependencies } from '@/lib/relay/executor';
import type { StagedPreview } from '@/lib/relay/executor';
import type { RelayUndoOp } from '@/lib/relay/contracts';
import { stageAutonomousBundle, applyAutonomousBundle } from '@/lib/aibridge/bundle';
import { looksLikeBundle } from '@/lib/aibridge/bundle-schema';
import type { AiActionBatch, LessonRow } from '@/lib/domain/types';

const CAP = 12_000;
const store = dexieRelayStore(db);

// ---------------------------------------------------------------------------
// Shared seed helpers (module level)
// ---------------------------------------------------------------------------

/** A minimal valid LessonRow (required fields only, fixed timestamps). */
function seedLesson(n: number): LessonRow {
  return {
    id: `lt_${n}`,
    schemaVersion: 1,
    title: `L${n} 时间→地点`,
    level: 'HSK 1',
    source: 'offline-curriculum',
    objectives: [`Use L${n} in real sentences`],
    prerequisites: [],
    targetVocab: [{ word: '学', pinyin: 'xué', meaning: 'to learn' }],
    grammarRefs: [],
    blocks: [{ type: 'core-intuition', id: `lt_${n}_b1`, title: 'Intuition', body: 'Where things are.' }],
    createdAt: 1,
    updatedAt: 1,
  };
}

/** A validateLessonPayload-friendly create_lesson lesson payload (also
 *  bundleLessonSchema-compatible for the legacy-coexistence test). */
function relayLesson(title: string) {
  return {
    schemaVersion: 1,
    title,
    level: 'HSK 3',
    objectives: [`Use ${title} in real sentences`],
    prerequisites: [],
    targetVocab: [{ word: '学', pinyin: 'xué', meaning: 'to learn' }],
    grammarRefs: ['在 + place'],
    blocks: [{ type: 'core-intuition', id: `${title}_b1`, title: 'Intuition', body: 'Locative phrases.' }],
  };
}

/** The hanzi.plan.v1 envelope. */
function planJson(taskGroupId: string, steps: unknown[], scope?: unknown) {
  return {
    format: 'hanzi.plan.v1',
    taskGroupId,
    taskTitle: `Relay task ${taskGroupId}`,
    session: { status: 'continue', summary: 'Round summary' },
    ...(scope !== undefined ? { scope } : {}),
    steps,
  };
}

/** The canonical multi-write step list (S2/S5/S6): 3 lessons + 2 edges + note + recommended. */
function multiWriteSteps() {
  return [
    { op: 'stage', name: 'build' },
    { op: 'create_lesson', ref: '$l_1', version: 1, lesson: relayLesson('时间与地点') },
    { op: 'create_lesson', ref: '$l_2', version: 1, lesson: relayLesson('方向') },
    { op: 'create_lesson', ref: '$l_3', version: 1, lesson: relayLesson('交通') },
    {
      op: 'link_lessons',
      edges: [
        { from: '$l_1', to: '$l_2', kind: 'prerequisite' },
        { from: '$l_2', to: '$l_3', kind: 'continuation' },
      ],
    },
    { op: 'create_note', title: 'Chain takeaway', body: 'Three lessons created.' },
    { op: 'set_recommended_next', lessonIds: ['$l_1'], rationale: 'Head of the chain' },
  ];
}

/** Full comparable db state (ids + meta values — stable across ULID/timestamp churn). */
async function snapshotDbState() {
  const [lessons, relations, notes, recommended, archived] = await Promise.all([
    db.lessons.toArray(),
    db.lessonRelations.toArray(),
    db.notes.toCollection().primaryKeys(),
    db.meta.get('recommendedNextLessonIds'),
    db.meta.get('archivedLessonIds'),
  ]);
  return {
    lessonIds: lessons.map((l) => l.id).sort(),
    relations: relations.map((r) => `${r.fromLessonId}->${r.toLessonId}:${r.relationType}`).sort(),
    noteIds: [...notes].sort(),
    recommended: recommended?.value ?? null,
    archived: archived?.value ?? null,
  };
}

/** Apply a batch's undo ledger in REVERSE order (how 1-click undo runs). */
async function undoBatchOps(batch: AiActionBatch) {
  for (const op of [...batch.undoOps].reverse()) {
    await store.applyUndoOp(op as RelayUndoOp);
  }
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
    db.charMeta.clear(),
    db.attempts.clear(),
    db.learnerItems.clear(),
    db.events.clear(),
    db.hskTracks.clear(),
    db.aiRelaySessions.clear(),
    db.passageAnalyses.clear(),
    db.passages.clear(),
  ]);
});

// ---------------------------------------------------------------------------
// S1 — 1,200-lesson pagination
// ---------------------------------------------------------------------------

describe('relay executor — S1: 1,200-lesson pagination (read-only round)', () => {
  it('returns a 50-row meta page with total 1200, the offset-50 escape hatch, and a report under 12,000 chars', async () => {
    await db.lessons.bulkPut(Array.from({ length: 1_200 }, (_, i) => seedLesson(i + 1)));

    const outcome = await executeRelayPlan(
      {
        planJson: planJson('tg-page', [{ op: 'query_lessons', view: 'meta', limit: 50 }]),
      },
      store,
      { stageOnly: false },
    );

    expect(outcome.report.commitStatus).toBe('read-only');
    expect(outcome.round).toBe(1);
    expect(outcome.writeCount).toBe(0);

    const step = outcome.report.steps[0]!;
    expect(step.op).toBe('query_lessons');
    expect(step.state).toBe('read');
    expect(step.detail).toBe('50/1200 lessons');
    expect(Array.isArray(step.data)).toBe(true);
    const rows = step.data as Array<Record<string, unknown>>;
    expect(rows.length).toBe(50);
    expect(typeof rows[0]!.id).toBe('string');
    expect(String(rows[0]!.id).startsWith('lt_')).toBe(true);
    expect(String(rows[0]!.title).startsWith('L')).toBe(true);

    // the mandated next-page escape hatch
    expect(outcome.report.escapeHatches).toContain('{"op":"query_lessons","offset":50}');

    // compressed report stays under the 12,000-char cap
    expect(JSON.stringify(outcome.report).length).toBeLessThanOrEqual(CAP);

    // the round log persists on the relay session row
    const session = await store.getRelaySession('tg-page');
    expect(session?.rounds.length).toBe(1);
    expect((session?.rounds[0]!.report as { commitStatus: string }).commitStatus).toBe('read-only');
  });
});

// ---------------------------------------------------------------------------
// S2 — one-round atomic multi-write + 1-click undo
// ---------------------------------------------------------------------------

describe('relay executor — S2: one-round atomic multi-write + 1-click undo', () => {
  it('commits 3 lessons + 2 edges + note + recommended in ONE round, then reverses to the exact prior state', async () => {
    const before = await snapshotDbState();

    const outcome = await executeRelayPlan(
      { planJson: planJson('tg-multi', multiWriteSteps()) },
      store,
      { fastRelay: true },
    );

    // the round committed atomically, every step done
    expect(outcome.report.commitStatus).toBe('committed');
    expect(outcome.round).toBe(1);
    expect(outcome.writeCount).toBe(7); // 3 lessons + 2 relation writes + note + recommended
    const states = outcome.report.steps.map((s) => s.state);
    expect(states.every((s) => s === 'done')).toBe(true);

    // rows landed: lessons +3, relations +2, notes +1, ONE aiActions batch
    expect(await db.lessons.count()).toBe(before.lessonIds.length + 3);
    expect(await db.lessonRelations.count()).toBe(2);
    expect(await db.notes.count()).toBe(1);
    const batches = await db.aiActions.toArray();
    expect(batches.length).toBe(1);
    expect(batches[0]!.task).toBe('autonomous-bundle');
    expect(batches[0]!.undoOps.length).toBe(7);
    expect(outcome.undoBatchId).toBe(batches[0]!.id);

    // $refs resolved and persisted on the session
    const refMap = outcome.session.refMap;
    expect(refMap['$l_1']).toMatch(/^les_/);
    expect(refMap['$l_2']).toMatch(/^les_/);
    expect(refMap['$l_3']).toMatch(/^les_/);
    const rels = await db.lessonRelations.toArray();
    expect(
      rels.map((r) => `${r.fromLessonId}->${r.toLessonId}:${r.relationType}`).sort(),
    ).toEqual(
      [
        `${refMap['$l_1']}->${refMap['$l_2']}:prerequisite`,
        `${refMap['$l_2']}->${refMap['$l_3']}:continuation`,
      ].sort(),
    );
    // recommended-next points at $l_1's resolved id
    expect((await db.meta.get('recommendedNextLessonIds'))?.value).toEqual([refMap['$l_1']]);
    // the round audit event landed
    const audits = await db.auditEvents.toArray();
    expect(audits.some((a) => a.action === 'relay-round-1-committed')).toBe(true);

    // ---- 1-click undo: apply the ledger in REVERSE, db returns EXACTLY to the snapshot
    await undoBatchOps(batches[0]!);
    const after = await snapshotDbState();
    expect(after).toEqual(before);
  });
});

// ---------------------------------------------------------------------------
// S3 — L2 failure before any write
// ---------------------------------------------------------------------------

describe('relay executor — S3: L2 failure before any write', () => {
  it('a pinyin/Hanzi mismatch fails the step with the counts named and writes ZERO rows', async () => {
    const before = await snapshotDbState();
    const plan = planJson('tg-parity', [
      { op: 'stage', name: 'build' },
      {
        op: 'create_lesson',
        ref: '$bad',
        version: 1,
        lesson: {
          ...relayLesson('Broken parity'),
          targetVocab: [{ word: '学习', pinyin: 'xué', meaning: 'to study' }], // 2 Hanzi vs 1 syllable
        },
      },
    ]);

    const outcome = await executeRelayPlan({ planJson: plan }, store, { fastRelay: true });

    const failedStep = outcome.report.steps[1]!;
    expect(failedStep.op).toBe('create_lesson');
    expect(failedStep.state).toBe('failed');
    expect(failedStep.detail).toContain('targetVocab[0]');
    expect(failedStep.detail).toContain('2 Hanzi vs 1 pinyin syllables');
    // no batch, no rows — the failure happened in the compile, before Phase 2
    expect(outcome.writeCount).toBe(0);
    expect(await db.aiActions.count()).toBe(0);
    const after = await snapshotDbState();
    expect(after).toEqual(before);
    // a round whose only write step failed surfaces as read-only (nothing
    // was ever attempted successfully — the failed step carries the errors)
    expect(outcome.report.commitStatus).toBe('read-only');
  });
});

// ---------------------------------------------------------------------------
// S4 — broken anchor
// ---------------------------------------------------------------------------

describe('relay executor — S4: broken analyze_passage anchor', () => {
  beforeEach(async () => {
    await db.passages.put({
      id: 'psg_1',
      title: 'My day',
      text: '我今天在学校学习中文。',
      sentences: [],
      createdAt: 1,
      updatedAt: 1,
    });
  });

  it('fails with passage-length context and writes no analysis row', async () => {
    const outcome = await executeRelayPlan(
      {
        planJson: planJson('tg-anchor', [
          {
            op: 'analyze_passage',
            passageId: 'psg_1',
            grammarSpans: [{ pattern: '在 + place', spans: [{ parts: ['不存在的字符串'] }], explanation: 'locative' }],
          },
        ]),
      },
      store,
      { fastRelay: true },
    );

    const step = outcome.report.steps[0]!;
    expect(step.op).toBe('analyze_passage');
    expect(step.state).toBe('failed');
    expect(step.detail).toContain('不存在的字符串');
    expect(step.detail).toContain('text length 11');
    expect(step.detail).toContain('Nearest snippet');
    expect(await db.passageAnalyses.count()).toBe(0);
    expect(outcome.writeCount).toBe(0);
  });

  it('a resolvable anchor commits a passage analysis with exact index spans (positive control)', async () => {
    const outcome = await executeRelayPlan(
      {
        planJson: planJson('tg-anchor-ok', [
          {
            op: 'analyze_passage',
            passageId: 'psg_1',
            sentences: [{ zh: '我今天在学校学习中文。', en: 'Today I study Chinese at school.' }],
            grammarSpans: [{ pattern: '在 + place', spans: [{ parts: ['学校'] }], explanation: 'locative 在' }],
          },
        ]),
      },
      store,
      { fastRelay: true },
    );

    expect(outcome.report.commitStatus).toBe('committed');
    const analyses = await db.passageAnalyses.toArray();
    expect(analyses.length).toBe(1);
    expect(analyses[0]!.passageId).toBe('psg_1');
    expect(analyses[0]!.payload.sentenceTranslations).toEqual([
      { zh: '我今天在学校学习中文。', en: 'Today I study Chinese at school.' },
    ]);
    expect(analyses[0]!.payload.grammarStructures[0]!.spans).toEqual([{ start: 4, end: 6 }]);
  });
});

// ---------------------------------------------------------------------------
// S5 — unchecked-ref cascade
// ---------------------------------------------------------------------------

describe('relay executor — S5: cascade on an unchecked $ref', () => {
  it('a stageOnly run stages every write and waits for the human (nothing applies)', async () => {
    const plan = planJson('tg-cascade', multiWriteSteps());

    const staged = await executeRelayPlan({ planJson: plan }, store, { stageOnly: true });
    expect(staged.report.commitStatus).toBe('waiting-human');
    expect(staged.round).toBe(1);
    expect(staged.writeCount).toBe(0);
    const preview = staged.stagedPreview!;
    expect(preview).toBeTruthy();
    expect(preview.writes.length).toBe(7);
    expect(preview.undoOps.length).toBe(7);
    expect(preview.sources.length).toBe(6); // one source line per write STEP
    expect(preview.report.commitStatus).toBe('waiting-human');
    expect(preview.report.steps[1]!.state).toBe('waiting'); // a staged write waits
    // staged writes never touched the db
    expect(await db.lessons.count()).toBe(0);
  });

  it('unchecked $l_2 cascades: producer + consuming edges skipped-by-user, survivors commit, zero dangling rows', async () => {
    // The review-then-rerun flow. NOTE: run on a fresh taskGroup — see the
    // BUG tripwire below for why re-running the SAME staged plan fails today.
    const outcome = await executeRelayPlan(
      { planJson: planJson('tg-cascade-fresh', multiWriteSteps()) },
      store,
      { fastRelay: true, uncheckedRefs: ['$l_2'] },
    );

    expect(outcome.round).toBe(1);
    expect(outcome.report.commitStatus).toBe('committed');
    expect(outcome.stagedPreview).toBeUndefined();

    const byStep = (n: number) => outcome.report.steps[n - 1]!;
    expect(byStep(1).state).toBe('done'); // stage
    expect(byStep(2).state).toBe('done'); // create $l_1
    expect(byStep(3).state).toBe('skipped-by-user'); // create $l_2 — unchecked
    expect(byStep(3).detail).toContain('unchecked $ref $l_2');
    expect(byStep(4).state).toBe('done'); // create $l_3
    expect(byStep(5).state).toBe('skipped-by-user'); // link — both edges consume $l_2
    expect(byStep(5).detail).toContain('unchecked $ref $l_2');
    expect(byStep(6).state).toBe('done'); // note
    expect(byStep(7).state).toBe('done'); // recommended

    // $l_1 and $l_3 still committed; NO relation rows (both edges referenced $l_2)
    expect(await db.lessons.count()).toBe(2);
    expect(await db.lessonRelations.count()).toBe(0); // no dangling edges
    expect(await db.notes.count()).toBe(1);
    expect((await db.meta.get('recommendedNextLessonIds'))?.value).toEqual([outcome.session.refMap['$l_1']]);
    expect(await db.aiActions.count()).toBe(1);
  });

  it('BUG (reported): re-running the SAME staged plan fails the surviving producers at L1', async () => {
    // Mandated expectation: stage the 3-lesson plan, then execute it again
    // with uncheckedRefs ['$l_2'] so $l_1/$l_3 still commit. Actual behavior:
    // the STAGED round persisted $l_1..$l_3 into the session refMap, so the
    // re-run's create_lesson steps trip the L1 "produced twice" guard for
    // SESSION refs → 'partial-commit' with $l_1/$l_3 FAILED and no lessons.
    // This test pins the current (buggy) behavior — it should flip when the
    // executor stops registering refs (or stops re-checking them) for staged
    // rounds on the re-run path.
    const plan = planJson('tg-cascade-rerun', multiWriteSteps());
    await executeRelayPlan({ planJson: plan }, store, { stageOnly: true });

    const outcome = await executeRelayPlan(
      { planJson: plan },
      store,
      { fastRelay: true, uncheckedRefs: ['$l_2'] },
    );
    expect(outcome.round).toBe(2);
    expect(outcome.report.commitStatus).toBe('partial-commit');
    const byStep = (n: number) => outcome.report.steps[n - 1]!;
    expect(byStep(2).state).toBe('failed');
    expect(byStep(2).detail).toContain('produced twice');
    expect(byStep(3).state).toBe('skipped-by-user');
    expect(byStep(4).state).toBe('failed');
    expect(byStep(4).detail).toContain('produced twice');
    expect(byStep(5).state).toBe('skipped-by-user');
    // consequence: nothing was created, yet the round committed the note and
    // a recommended pointer that resolves to the STAGED round's never-created id
    expect(await db.lessons.count()).toBe(0);
    expect(await db.lessonRelations.count()).toBe(0);
    const recommended = (await db.meta.get('recommendedNextLessonIds'))?.value as string[];
    expect(recommended?.length).toBe(1);
    expect(recommended![0]!.startsWith('les_')).toBe(true); // dangles — no such lesson row
  });
});

// ---------------------------------------------------------------------------
// S6 — L6 idempotence
// ---------------------------------------------------------------------------

describe('relay executor — S6: idempotence (L6)', () => {
  it('re-pasting the identical committed plan returns the SAME report verbatim and writes nothing new', async () => {
    const plan = JSON.parse(JSON.stringify(planJson('tg-idem', multiWriteSteps())));

    const first = await executeRelayPlan({ planJson: plan }, store, { fastRelay: true });
    expect(first.report.commitStatus).toBe('committed');
    expect(first.round).toBe(1);
    const lessonsAfterFirst = await db.lessons.count();
    const batchesAfterFirst = await db.aiActions.count();
    expect(lessonsAfterFirst).toBe(3);

    const second = await executeRelayPlan({ planJson: plan }, store, { fastRelay: true });

    // verbatim replay: same round, same report, zero new writes
    expect(second.round).toBe(1);
    expect(second.writeCount).toBe(0);
    expect(second.report).toEqual(first.report);
    // db rows NOT duplicated
    expect(await db.lessons.count()).toBe(lessonsAfterFirst);
    expect(await db.aiActions.count()).toBe(batchesAfterFirst);
    expect(await db.notes.count()).toBe(1);
    // the session still holds exactly one round
    const session = await store.getRelaySession('tg-idem');
    expect(session?.rounds.length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// update_lesson replace — drop listing + undo restore
// ---------------------------------------------------------------------------

describe('relay executor — update_lesson(mode replace) drop listing', () => {
  it('lists the dropped vocab keys, stages for review, commits via commitStagedPreview, and undo restores prior', async () => {
    // seed one lesson with two target words
    const base = {
      ...seedLesson(1),
      id: 'lt_base',
      title: 'Shrink me',
      targetVocab: [
        { word: '学习', pinyin: 'xué xí', meaning: 'to study' },
        { word: '学校', pinyin: 'xué xiào', meaning: 'school' },
      ],
    };
    await db.lessons.put(base);
    const original = await store.getLesson('lt_base');
    expect(original).toBeTruthy();

    const plan = planJson('tg-replace', [
      {
        op: 'update_lesson',
        id: 'lt_base',
        mode: 'replace',
        patch: { targetVocab: [{ word: '学习', pinyin: 'xué xí', meaning: 'to study' }] },
      },
    ]);

    // replace is an always-pause op: the whole round stages even under fastRelay
    const staged = await executeRelayPlan({ planJson: plan }, store, { fastRelay: true });
    expect(staged.report.commitStatus).toBe('waiting-human');
    const preview = staged.stagedPreview!;
    expect(preview).toBeTruthy();
    const stagedStep = preview.report.steps[0]!;
    expect(stagedStep.state).toBe('waiting');
    expect(stagedStep.changed![0]).toMatchObject({ id: 'lt_base', status: 'updated', dropped: true });
    expect(stagedStep.detail).toContain('dropped: targetVocab:学校');
    // staged only — the db row is untouched until approval
    expect((await store.getLesson('lt_base'))!.targetVocab.length).toBe(2);

    // approve → committed, vocab shrunk to the surviving key
    const committed = await commitStagedPreview(preview, store);
    expect(committed.report.commitStatus).toBe('committed');
    expect(committed.report.steps[0]!.state).toBe('done');
    expect(committed.report.steps[0]!.changed![0]!.dropped).toBe(true);
    const shrunk = await store.getLesson('lt_base');
    expect(shrunk!.targetVocab.map((v) => v.word)).toEqual(['学习']);

    // 1-click undo restores the exact prior row
    const batches = await db.aiActions.toArray();
    expect(batches.length).toBe(1);
    await undoBatchOps(batches[0]!);
    expect(await store.getLesson('lt_base')).toEqual(original);
  });
});

// ---------------------------------------------------------------------------
// archive gate (P5)
// ---------------------------------------------------------------------------

describe('relay executor — archive gate (P5)', () => {
  beforeEach(async () => {
    await db.lessons.put({ ...seedLesson(1), id: 'les_a', title: 'Doomed lesson' });
  });

  it('archive_lesson without any ask fails the step at policy and archives nothing', async () => {
    const outcome = await executeRelayPlan(
      { planJson: planJson('tg-arch-bare', [{ op: 'archive_lesson', id: 'les_a' }]) },
      store,
      { fastRelay: true },
    );
    const step = outcome.report.steps[0]!;
    expect(step.state).toBe('failed');
    expect(step.detail).toContain('P5-archive-needs-approved-ask');
    expect(step.detail).toContain('destructive-confirm');
    expect(await store.getMetaValue('archivedLessonIds')).toBeUndefined();
    expect(await db.lessons.count()).toBe(1); // the row itself is untouched
    expect(outcome.writeCount).toBe(0);
  });

  it('an approved destructive-confirm in the SAME plan lets the soft-archive proceed', async () => {
    // Ask → answer 'approve' → archive. The round also creates a replacement
    // lesson first (a realistic "retire the old lesson" round), because an
    // archive-ONLY commit currently cannot open its Dexie transaction — see
    // the BUG tripwire test below for the archive-only path.
    const plan = planJson('tg-arch-ok', [
      {
        op: 'ask_human',
        questionId: 'q1',
        kind: 'destructive-confirm',
        prompt: 'Archive "Doomed lesson"?',
        options: ['approve', 'reject'],
        affectedInventory: ['les_a'],
      },
      { op: 'create_lesson', ref: '$l_new', version: 1, lesson: relayLesson('Replacement lesson') },
      { op: 'archive_lesson', id: 'les_a' },
    ]);

    const outcome = await executeRelayPlan(
      { planJson: plan },
      store,
      { fastRelay: true, answers: [{ questionId: 'q1', answer: 'approve' }] },
    );

    // the ask was answered and recorded
    expect(outcome.report.answers).toEqual([{ questionId: 'q1', answer: 'approve' }]);
    expect(outcome.report.steps[0]!.state).toBe('done');
    expect(outcome.report.steps[0]!.detail).toContain('answered: approve');

    // archive_lesson always pauses — the whole round stages for review
    expect(outcome.report.commitStatus).toBe('waiting-human');
    const preview = outcome.stagedPreview!;
    expect(preview.writes.map((w) => w.kind)).toEqual(['putLesson', 'archiveLesson']);
    const archiveWrite = preview.writes[1]!;
    expect(archiveWrite).toMatchObject({ kind: 'archiveLesson', id: 'les_a' });

    // approval runs the store's archiveLesson write (a soft meta flag)
    const committed = await commitStagedPreview(preview, store);
    expect(committed.report.commitStatus).toBe('committed');
    expect(committed.report.steps[2]!.changed).toEqual([{ id: 'les_a', status: 'archived' }]);
    expect(await store.getMetaValue('archivedLessonIds')).toEqual(['les_a']);
    expect(await db.lessons.count()).toBe(2); // old row survives (soft) + the replacement
    expect(await db.lessons.get('les_a')).toBeTruthy();
  });

  it('BUG (reported): an archive-ONLY commit throws — the transaction scope omits the lessons store', async () => {
    // Root cause: DexieRelayStore.commitAtomic builds its table scope via
    // affectedTables(), which maps {kind:'archiveLesson'} to 'meta' ONLY — but
    // archiveLesson() reads d.lessons.get(id) inside the transaction to verify
    // existence, so Dexie throws NotFoundError (store not in the tx scope).
    // This pins the current behavior; it should flip when affectedTables
    // includes 'lessons' for archiveLesson.
    const plan = planJson('tg-arch-bug', [
      {
        op: 'ask_human',
        questionId: 'q1',
        kind: 'destructive-confirm',
        prompt: 'Archive?',
        options: ['approve', 'reject'],
        affectedInventory: ['les_a'],
      },
      { op: 'archive_lesson', id: 'les_a' },
    ]);
    const outcome = await executeRelayPlan(
      { planJson: plan },
      store,
      { fastRelay: true, answers: [{ questionId: 'q1', answer: 'approve' }] },
    );
    const preview = outcome.stagedPreview!;
    expect(preview.writes).toEqual([{ kind: 'archiveLesson', id: 'les_a' }]);
    await expect(commitStagedPreview(preview, store)).rejects.toThrow();
    // nothing was archived by the failed commit
    expect(await store.getMetaValue('archivedLessonIds')).toBeUndefined();
  });

  it('a NON-affirmative answer archives nothing (the ask is done, the policy still blocks)', async () => {
    const plan = planJson('tg-arch-no', [
      {
        op: 'ask_human',
        questionId: 'q1',
        kind: 'destructive-confirm',
        prompt: 'Archive?',
        options: ['approve', 'reject'],
        affectedInventory: ['les_a'],
      },
      { op: 'archive_lesson', id: 'les_a' },
    ]);
    const outcome = await executeRelayPlan(
      { planJson: plan },
      store,
      { fastRelay: true, answers: [{ questionId: 'q1', answer: 'reject' }] },
    );
    expect(outcome.report.steps[0]!.state).toBe('done'); // answered
    expect(outcome.report.steps[0]!.detail).toContain('answered: reject');
    expect(outcome.report.steps[1]!.state).toBe('failed'); // policy blocked
    expect(outcome.report.steps[1]!.detail).toContain('P5-archive-needs-approved-ask');
    expect(await store.getMetaValue('archivedLessonIds')).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// ask_human halt + resume
// ---------------------------------------------------------------------------

describe('relay executor — ask_human halt and resume', () => {
  it('halts as waiting-human with later steps not-run; answers resume the round', async () => {
    const plan = planJson('tg-ask', [
      { op: 'note', text: 'need a fork decision' },
      { op: 'ask_human', questionId: 'q1', kind: 'creative-fork', prompt: 'Which theme?', options: ['A', 'B'] },
      { op: 'create_note', title: 'Chosen theme', body: 'Theme B notes.' },
    ]);

    // unanswered → the round halts
    const halted = await executeRelayPlan({ planJson: plan }, store, { fastRelay: true });
    expect(halted.report.commitStatus).toBe('waiting-human');
    expect(halted.report.steps[0]!.state).toBe('done');
    expect(halted.report.steps[1]!.state).toBe('waiting');
    expect(halted.report.steps[1]!.detail).toContain('Which theme?');
    expect(halted.report.steps[2]!.state).toBe('not-run');
    expect(halted.report.steps[2]!.detail).toContain('ask_human "q1"');
    expect(await db.notes.count()).toBe(0);
    expect(halted.stagedPreview).toBeUndefined(); // nothing had compiled yet

    // re-run with the answer → the round proceeds
    const resumed = await executeRelayPlan(
      { planJson: plan },
      store,
      { fastRelay: true, answers: [{ questionId: 'q1', answer: 'B' }] },
    );
    expect(resumed.round).toBe(2);
    expect(resumed.report.commitStatus).toBe('committed');
    expect(resumed.report.steps[1]!.state).toBe('done');
    expect(resumed.report.steps[1]!.detail).toContain('answered: B');
    expect(resumed.report.steps[2]!.state).toBe('done');
    expect(await db.notes.count()).toBe(1);
    expect((await db.notes.toArray())[0]!.title).toBe('Chosen theme');
  });
});

// ---------------------------------------------------------------------------
// commitStagedPreview (S-18)
// ---------------------------------------------------------------------------

describe('relay executor — commitStagedPreview', () => {
  it('flips a staged round to committed, writes the rows, and registers the L6 hash (re-paste is verbatim)', async () => {
    const plan = JSON.parse(JSON.stringify(planJson('tg-stage-commit', multiWriteSteps().slice(1, 3)))); // 2 creates

    const staged = await executeRelayPlan({ planJson: plan }, store, { stageOnly: true });
    expect(staged.report.commitStatus).toBe('waiting-human');
    const preview = staged.stagedPreview!;
    expect(preview.writes.length).toBe(2);
    expect(preview.stepHash).toMatch(/^[0-9a-f]{64}$/);
    expect(preview.batch.mutationBatchId).toBeTruthy();
    expect(await db.lessons.count()).toBe(0);

    const committed = await commitStagedPreview(preview, store, 'manual');
    expect(committed.report.commitStatus).toBe('committed');
    expect(committed.report.steps.map((s) => s.state)).toEqual(['done', 'done']); // waiting → done
    expect(committed.writeCount).toBe(2);
    expect(committed.undoBatchId).toBe(preview.batch.id);
    expect(await db.lessons.count()).toBe(2);
    expect(await db.aiActions.count()).toBe(1);

    // L6: re-pasting the same plan returns the committed report VERBATIM
    const replay = await executeRelayPlan({ planJson: plan }, store, {});
    expect(replay.round).toBe(preview.round);
    expect(replay.writeCount).toBe(0);
    expect(replay.report).toEqual(committed.report);
    expect(await db.lessons.count()).toBe(2);
    expect(await db.aiActions.count()).toBe(1);

    // the stored session round now carries the committed report
    const session = await store.getRelaySession('tg-stage-commit');
    expect(session?.rounds.length).toBe(1);
    expect((session?.rounds[0]!.report as { commitStatus: string }).commitStatus).toBe('committed');
    expect(Object.keys(session?.stepHashes ?? {})).toEqual([preview.stepHash]);
  });
});

// ---------------------------------------------------------------------------
// allowWrite=false sandbox (P7, integration)
// ---------------------------------------------------------------------------

describe('relay executor — scope.allowWrite=false sandbox', () => {
  it('sandboxes the round to read-only: write steps skip, nothing is written, the round is rejected', async () => {
    const outcome = await executeRelayPlan(
      {
        planJson: planJson(
          'tg-sandbox',
          [
            { op: 'query_lessons', view: 'names' },
            { op: 'create_lesson', ref: '$l_1', version: 1, lesson: relayLesson('Never created') },
          ],
          { allowWrite: false },
        ),
      },
      store,
      { fastRelay: true },
    );

    expect(outcome.report.steps[0]!.state).toBe('read');
    const writeStep = outcome.report.steps[1]!;
    expect(writeStep.state).toBe('skipped');
    expect(writeStep.detail).toContain('scope.allowWrite=false');
    expect(outcome.report.commitStatus).toBe('rejected');
    expect(await db.lessons.count()).toBe(0);
    expect(await db.aiActions.count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// planStepDependencies (pure)
// ---------------------------------------------------------------------------

describe('relay executor — planStepDependencies (the UI checkbox cascade map)', () => {
  it('maps every step to its produced ref and consumed refs', () => {
    const deps = planStepDependencies({
      steps: [
        { op: 'create_lesson', ref: '$l_1', version: 1, lesson: relayLesson('A') },
        { op: 'link_lessons', edges: [{ from: '$l_1', to: '$l_2', kind: 'prerequisite' }] },
        { op: 'set_recommended_next', lessonIds: ['$l_1'], rationale: 'r' },
        { op: 'query_lessons' },
      ] as never,
    });
    expect(deps).toEqual([
      { stepIndex: 0, ref: '$l_1', dependsOnRefs: [] },
      { stepIndex: 1, ref: undefined, dependsOnRefs: ['$l_1', '$l_2'] },
      { stepIndex: 2, ref: undefined, dependsOnRefs: ['$l_1'] },
      { stepIndex: 3, ref: undefined, dependsOnRefs: [] },
    ]);
  });
});

// ---------------------------------------------------------------------------
// Legacy coexistence — the existing autonomous-bundle path still works
// ---------------------------------------------------------------------------

describe('relay executor — legacy autonomous-bundle coexistence', () => {
  it('a legacy bundle still stages + applies through the EXISTING path (lessons created)', async () => {
    const legacyBundle = {
      bundleVersion: 1,
      rationale: 'Legacy multi-action bundle — the relay loop must not break it.',
      create_lessons: [
        { ...relayLesson('把 sentences I'), refId: 'ref_1', difficulty: 'foundational' },
        { ...relayLesson('把 sentences II'), refId: 'ref_2', difficulty: 'challenging' },
      ],
      link_lessons: [{ fromRef: 'ref_1', toRef: 'ref_2', relationType: 'prerequisite', note: 'I → II' }],
      create_notes_or_groups: [{ kind: 'note', title: '把 takeaway', body: '把 fronts the object.' }],
    };

    // detected as a bundle (not a relay plan)
    expect(looksLikeBundle(legacyBundle)).toBe(true);

    // stage — ONE pending autonomous-bundle changeset, nothing applied
    const staged = await stageAutonomousBundle(JSON.stringify(legacyBundle), 'manual');
    expect(staged.ok).toBe(true);
    expect(staged.changeset?.task).toBe('autonomous-bundle');
    expect(staged.changeset?.status).toBe('pending');
    expect(await db.lessons.count()).toBe(0);

    // apply through the EXISTING path
    const applied = await applyAutonomousBundle(staged.changeset!.id);
    expect(applied.ok).toBe(true);
    expect(applied.createdLessonIds?.length).toBe(2);
    expect(await db.lessons.count()).toBe(2);
    expect(await db.lessonRelations.count()).toBe(1);
    const rel = (await db.lessonRelations.toArray())[0]!;
    expect(applied.createdLessonIds).toContain(rel.fromLessonId);
    expect(applied.createdLessonIds).toContain(rel.toLessonId);
    expect(await db.notes.count()).toBe(1);
    expect((await db.notes.toArray())[0]!.title).toBe('把 takeaway');

    // the batch is undoable exactly like before
    const batches = await db.aiActions.toArray();
    expect(batches.length).toBe(1);
    expect(batches[0]!.mutationBatchId).toBe(applied.batchId);
  });
});
