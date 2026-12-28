/**
 * Context v2 tests (V4 Stream D): lesson completion summaries (evidence mix,
 * byDimension counts, deterministic heuristics, upsert + bounded retrieval),
 * the tutor context packet (honest 'missing' markers vs. assembled data,
 * packetLines rendering), and the full-archive v2 round-trip (six db-v8
 * tables + lessons.sections restored; legacy v1 payloads still import).
 * fake-indexeddb + window global per tests/setup.ts.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db, saveSetting } from '@/lib/db/db';
import { ensureItem, setDimensionState } from '@/lib/learner/model';
import {
  buildCompletionSummary,
  saveCompletionSummary,
  completionSummariesFor,
  recentCompletionSummaries,
} from '@/lib/learner/summary';
import { buildTutorContextPacket, packetLines } from '@/lib/context/packet-v2';
import { exportFullArchive } from '@/lib/context/export';
import { planFullArchiveImport, applyFullArchiveImport } from '@/lib/context/import';
import { BACKUP_FORMAT, BACKUP_SCHEMA_VERSION, BACKUP_TABLES } from '@/lib/context/schema';
import type {
  CurriculumChapterRow,
  CurriculumNodeRow,
  KnowledgeEdgeRow,
  LessonBlock,
  LessonCompletionSummaryRow,
  LessonRelationRow,
  LessonRow,
  PracticeSessionRow,
  TutorPlanRow,
  TutorPreferences,
} from '@/lib/domain/types';

const NOW = 1_700_000_000_000;
const L1 = 'lesson-1';

// ---------------------------------------------------------------------------
// Seeds
// ---------------------------------------------------------------------------

const BLOCKS: LessonBlock[] = [
  { type: 'core-intuition', id: 'b0', title: 'Why it works', body: 'The frame stays fixed.' },
  { type: 'word-order-formula', id: 'b1', title: '把-sentence frame', formula: '把 + obj + verb', explanation: 'Disposition of the object.' },
  {
    type: 'contrast-table',
    id: 'b2',
    title: 'Completion 了 contrast',
    columns: ['completion', 'change-of-state'] as [string, string],
    rows: [['我吃了', '我吃饱了']],
  },
  {
    type: 'exercise',
    id: 'b3',
    exercise: {
      kind: 'mcq',
      id: 'ex1',
      prompt: 'What does 学习 mean?',
      promptHanzi: '学习',
      options: ['to study', 'to sleep', 'to eat'],
      answerIndex: 0,
      explanation: '学习 = to study.',
      dimension: 'meaning',
    },
  },
  {
    type: 'exercise',
    id: 'b4',
    exercise: {
      kind: 'cloze',
      id: 'ex2',
      sentence: '我去了___。',
      accepted: ['医院'],
      translation: 'I went to the hospital.',
      explanation: '医院 = hospital.',
      dimension: 'recognition',
    },
  },
  {
    type: 'exercise',
    id: 'b5',
    exercise: {
      kind: 'translation',
      direction: 'en-zh',
      id: 'ex3',
      prompt: 'apple',
      accepted: ['苹果'],
      exampleAnswer: '苹果',
      explanation: '苹果 = apple.',
      dimension: 'production',
    },
  },
];

/** A V2-shaped lesson row: sections + the same blocks flattened. */
function seedLesson(over: Partial<LessonRow> & { id: string }): LessonRow {
  const row: LessonRow = {
    schemaVersion: 2,
    title: 'Test lesson',
    level: 'HSK 2',
    source: 'manual-import',
    objectives: ['Use hospital vocabulary'],
    prerequisites: [],
    targetVocab: [
      { word: '学习', pinyin: 'xue2 xi2', meaning: 'to study' },
      { word: '医院', pinyin: 'yi1 yuan4', meaning: 'hospital' },
      { word: '苹果', pinyin: 'ping2 guo3', meaning: 'apple' },
    ],
    grammarRefs: ['ba-construction'],
    blocks: BLOCKS,
    sections: [{ id: 'sec-1', title: 'Part one', blocks: BLOCKS }],
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
  return row;
}

async function seedAttempt(exerciseId: string, correct: boolean, ts: number, dimension: 'meaning' | 'recognition' | 'production') {
  await db.attempts.put({
    id: `att-${exerciseId}-${ts}`,
    ts,
    lessonId: L1,
    exerciseId,
    dimension,
    kind: 'lesson-exercise',
    correct,
    response: correct ? 'right answer' : 'wrong answer',
    expected: 'right answer',
  });
}

function summaryRow(over: Partial<LessonCompletionSummaryRow> & { lessonId: string; generatedAt: number }): LessonCompletionSummaryRow {
  return {
    lessonTitle: `Lesson ${over.lessonId}`,
    conceptsIntroduced: ['concept'],
    wordsEncountered: ['词'],
    wordsDemonstrated: [],
    structuresPractised: [],
    exerciseStats: { total: 0, correct: 0, byDimension: {} },
    errors: [],
    recommendedNextSteps: [],
    narrative: 'n/a',
    ...over,
  };
}

const TUTOR_PREFS: TutorPreferences = {
  explanationLanguage: 'en',
  chineseToEnglishRatio: 0.25,
  pinyinVisibility: 'hover',
  charBreakdown: false,
  newVocabDensity: 'low',
  exerciseDifficulty: 'gentle',
  exampleDomain: 'technical',
  explanationDepth: 'deep',
  pronunciationEmphasis: true,
  responseLength: 'short',
  preferredModalities: ['visual', 'auditory'],
};

beforeEach(async () => {
  await Promise.all(
    BACKUP_TABLES.map((t) => db.table(t).clear()).concat([
      db.curriculumChapters.clear(),
      db.dictionaryWords.clear(),
      db.meta.clear(),
    ]),
  );
});

// ---------------------------------------------------------------------------
// buildCompletionSummary — evidence mix, stats, heuristics
// ---------------------------------------------------------------------------

describe('buildCompletionSummary', () => {
  it('derives concepts, demonstrated/unresolved words, byDimension stats, errors and next steps from attempts', async () => {
    const lesson = seedLesson({ id: L1, chapterId: 'ch-t' });
    await db.lessons.put(lesson);
    await db.curriculumChapters.put({
      id: 'ch-t',
      track: 'hsk2',
      number: 1,
      title: 'Daily life',
      objectives: [],
      grammarFocus: [],
      plannedLessons: 2,
      words: ['学习', '医院', '苹果', '香蕉', '饭店'],
      createdAt: NOW,
      curated: false,
    } satisfies CurriculumChapterRow);
    await db.lessonProgress.put({
      lessonId: L1,
      startedAt: NOW,
      updatedAt: NOW + 10,
      completedBlockIds: BLOCKS.map((b) => b.id),
      exerciseResults: {
        ex1: { correct: true, response: 'right answer', at: NOW + 1 },
        ex2: { correct: false, response: 'wrong answer', at: NOW + 2 },
        ex3: { correct: true, response: 'right answer', at: NOW + 3 },
      },
      completed: true,
    });
    await seedAttempt('ex1', true, NOW + 1, 'meaning');
    await seedAttempt('ex2', false, NOW + 2, 'recognition');
    await seedAttempt('ex3', true, NOW + 3, 'production');

    const summary = await buildCompletionSummary(L1);
    expect(summary).not.toBeNull();
    expect(summary!.lessonTitle).toBe('Test lesson');

    // concepts = objectives + formula/contrast block titles
    expect(summary!.conceptsIntroduced).toEqual([
      'Use hospital vocabulary',
      '把-sentence frame',
      'Completion 了 contrast',
    ]);
    // words encountered = target vocab; demonstrated = answered correctly
    expect(summary!.wordsEncountered).toEqual(['学习', '医院', '苹果']);
    expect(summary!.wordsDemonstrated).toEqual(['学习', '苹果']);
    expect(summary!.unresolved).toEqual(['医院']);
    expect(summary!.structuresPractised).toEqual(['ba-construction']);

    // per-dimension stats from the attempt ledger
    expect(summary!.exerciseStats).toEqual({
      total: 3,
      correct: 2,
      byDimension: {
        meaning: { total: 1, correct: 1 },
        recognition: { total: 1, correct: 0 },
        production: { total: 1, correct: 1 },
      },
    });

    // errors carry the real exercise prompt + the recorded answer
    expect(summary!.errors).toHaveLength(1);
    expect(summary!.errors[0]).toMatchObject({
      exerciseId: 'ex2',
      prompt: '我去了___。',
      response: 'wrong answer',
      expected: 'right answer',
      kind: 'lesson-exercise',
    });

    // deterministic next steps: chapter continuation, missed dimension, unresolved words
    expect(summary!.recommendedNextSteps.length).toBeGreaterThan(0);
    expect(summary!.recommendedNextSteps.some((s) => s.includes('Continue chapter “Daily life”') && s.includes('香蕉'))).toBe(true);
    expect(summary!.recommendedNextSteps.some((s) => s.includes('Practise recognition'))).toBe(true);
    expect(summary!.recommendedNextSteps.some((s) => s.includes('医院'))).toBe(true);

    // narrative: 2-3 sentences, non-empty, honest numbers
    expect(summary!.narrative).toContain('2 of 3');
    expect(summary!.narrative.length).toBeGreaterThan(0);
  });

  it('returns null for an unknown lesson instead of fabricating a summary', async () => {
    expect(await buildCompletionSummary('no-such-lesson')).toBeNull();
    expect(await saveCompletionSummary('no-such-lesson')).toBeNull();
  });

  it('falls back to lessonProgress.exerciseResults when an exercise has no attempt row', async () => {
    const lesson = seedLesson({ id: L1 });
    await db.lessons.put(lesson);
    await db.lessonProgress.put({
      lessonId: L1,
      startedAt: NOW,
      updatedAt: NOW + 10,
      completedBlockIds: [],
      exerciseResults: {
        ex1: { correct: true, response: 'to study', at: NOW + 1 },
        ex2: { correct: false, response: '学校', at: NOW + 2 },
      },
      completed: true,
    });

    const summary = await buildCompletionSummary(L1);
    // stats derived from the block exercises (dimension + expected answer resolved locally)
    expect(summary!.exerciseStats).toEqual({
      total: 2,
      correct: 1,
      byDimension: {
        meaning: { total: 1, correct: 1 },
        recognition: { total: 1, correct: 0 },
      },
    });
    expect(summary!.errors[0]).toMatchObject({ exerciseId: 'ex2', expected: '医院' });
    expect(summary!.wordsDemonstrated).toEqual(['学习']);
    expect(summary!.unresolved).toEqual(['医院']);
  });

  it('marks a word resolved once a later correct attempt of its exercise exists', async () => {
    const lesson = seedLesson({ id: L1 });
    await db.lessons.put(lesson);
    await seedAttempt('ex2', false, NOW + 1, 'recognition');
    await seedAttempt('ex2', true, NOW + 5, 'recognition');

    const summary = await buildCompletionSummary(L1);
    expect(summary!.wordsDemonstrated).toEqual(['医院']);
    expect(summary!.unresolved ?? []).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// saveCompletionSummary — upsert semantics
// ---------------------------------------------------------------------------

describe('saveCompletionSummary', () => {
  it('upserts one row per lesson: a stale row is overwritten with a newer generatedAt', async () => {
    await db.lessons.put(seedLesson({ id: L1 }));
    await seedAttempt('ex1', true, NOW + 1, 'meaning');
    await db.lessonProgress.put({
      lessonId: L1,
      startedAt: NOW,
      updatedAt: NOW + 5,
      completedBlockIds: [],
      exerciseResults: {},
      completed: true,
    });

    const first = await saveCompletionSummary(L1);
    expect(first).not.toBeNull();
    expect(await db.completionSummaries.count()).toBe(1);

    // plant a stale marker under the same primary key
    await db.completionSummaries.put({ ...first!, generatedAt: 1000, lessonTitle: 'stale' });

    const second = await saveCompletionSummary(L1);
    const rows = await db.completionSummaries.toArray();
    expect(rows).toHaveLength(1); // pk upsert — never duplicated
    expect(rows[0]!.lessonTitle).toBe('Test lesson'); // stale content replaced
    expect(rows[0]!.generatedAt).toBeGreaterThan(1000);
    expect(second!.generatedAt).toBe(rows[0]!.generatedAt);
  });
});

// ---------------------------------------------------------------------------
// completionSummariesFor — bounded, filtered retrieval
// ---------------------------------------------------------------------------

describe('completionSummariesFor', () => {
  beforeEach(async () => {
    await db.completionSummaries.bulkPut([
      summaryRow({
        lessonId: 'la',
        lessonTitle: 'Hospital basics',
        generatedAt: 2000,
        conceptsIntroduced: ['hospital basics'],
        wordsEncountered: ['学习', '医院'],
        wordsDemonstrated: ['学习'],
      }),
      summaryRow({
        lessonId: 'lb',
        lessonTitle: 'Fruit stand',
        generatedAt: 3000,
        conceptsIntroduced: ['fruit shopping'],
        wordsEncountered: ['香蕉', '饭店'],
        wordsDemonstrated: [],
      }),
    ]);
  });

  it('filters by vocabulary overlap', async () => {
    const byHospital = await completionSummariesFor({ vocab: ['医院'] });
    expect(byHospital.map((r) => r.lessonId)).toEqual(['la']);
    const byFruit = await completionSummariesFor({ vocab: ['香蕉'] });
    expect(byFruit.map((r) => r.lessonId)).toEqual(['lb']);
  });

  it('filters by topic-key overlap against concepts and structures', async () => {
    const rows = await completionSummariesFor({ topicKeys: ['fruit'] });
    expect(rows.map((r) => r.lessonId)).toEqual(['lb']);
  });

  it('returns most recent first when unfiltered, honors lessonIds and empty results', async () => {
    expect((await completionSummariesFor({})).map((r) => r.lessonId)).toEqual(['lb', 'la']);
    expect((await completionSummariesFor({ lessonIds: ['la'] })).map((r) => r.lessonId)).toEqual(['la']);
    expect(await completionSummariesFor({ vocab: ['不存在'] })).toEqual([]);
    expect((await recentCompletionSummaries(1)).map((r) => r.lessonId)).toEqual(['lb']);
    expect((await completionSummariesFor({}, 6)).map((r) => r.lessonId)).toEqual(['lb', 'la']);
  });
});

// ---------------------------------------------------------------------------
// buildTutorContextPacket — honest 'missing' markers + real assembly
// ---------------------------------------------------------------------------

describe('buildTutorContextPacket', () => {
  it('marks every empty collection as missing on a fresh database', async () => {
    const packet = await buildTutorContextPacket({ text: 'Difference between 学习 and 医院?' });
    expect(packet.version).toBe(2);
    expect(packet.knownVocab).toBe('missing');
    expect(packet.weakItems).toBe('missing');
    expect(packet.recentMistakes).toBe('missing');
    expect(packet.masteredGrammar).toBe('missing');
    expect(packet.dimensionCounts).toEqual({});
    expect(packet.recentLessons).toBe('missing');
    expect(packet.completionSummaries).toBe('missing');
    expect(packet.curriculumIndex).toBe('missing');
    expect(packet.tutorPreferences).toBeUndefined();
    // topic keys extracted from the raw text (CJK runs — no fabricated keys)
    expect(packet.requestTopicKeys).toEqual(['学习', '医院']);
  });

  it('assembles real data when seeded: known/weak/mistakes, joined lessons + summaries, curriculum index, preferences', async () => {
    // learner model: 学习 mastered, 医院 weak (overall encountered + meaning learning), grammar mastered
    const study = await ensureItem('word', '学习');
    await setDimensionState(study.id, 'overall', 'mastered', 'attempt', 'graded-attempt');
    const hospital = await ensureItem('word', '医院');
    await setDimensionState(hospital.id, 'overall', 'encountered', 'sighting', 'reader');
    await setDimensionState(hospital.id, 'meaning', 'learning', 'attempt', 'graded-attempt');
    const ba = await ensureItem('grammar', 'ba-construction');
    await setDimensionState(ba.id, 'overall', 'mastered', 'attempt', 'graded-attempt');

    // lessons: L1 completed with a summary; L2 a newer chapter lesson
    await db.lessons.put(seedLesson({ id: L1 }));
    await db.lessons.put(
      seedLesson({
        id: 'lesson-2',
        title: 'At the fruit stand',
        chapterId: 'ch-t',
        grammarRefs: ['topic-comment'],
        targetVocab: [{ word: '香蕉', pinyin: 'xiang1 jiao1', meaning: 'banana' }],
        updatedAt: NOW + 100,
      }),
    );
    await db.curriculumChapters.put({
      id: 'ch-t',
      track: 'hsk2',
      number: 1,
      title: 'Daily life',
      objectives: [],
      grammarFocus: [],
      plannedLessons: 2,
      words: ['香蕉', '饭店'],
      createdAt: NOW,
      curated: false,
    } satisfies CurriculumChapterRow);
    await db.lessonProgress.put({
      lessonId: L1,
      startedAt: NOW,
      updatedAt: NOW + 10,
      completedBlockIds: [],
      exerciseResults: {},
      completed: true,
    });
    await seedAttempt('ex2', false, NOW + 2, 'recognition');
    const saved = await saveCompletionSummary(L1);
    expect(saved).not.toBeNull();
    await saveSetting({ tutor: TUTOR_PREFS });

    const packet = await buildTutorContextPacket({ topicKeys: ['医院'] });

    // known vocab carries the lesson-derived meaning + state
    expect(packet.knownVocab).toEqual([{ word: '学习', meaning: 'to study', state: 'mastered' }]);
    // weak items name the weakest non-overall dimension
    expect(packet.weakItems).toEqual([{ word: '医院', dimension: 'meaning', state: 'learning' }]);
    // recent mistakes keep the real expected answer
    expect(packet.recentMistakes).toEqual([
      { prompt: 'lesson-exercise · ex2', response: 'wrong answer', expected: 'right answer' },
    ]);
    // mastered grammar: evidenced grammar item + lessons' grammarRefs
    expect(packet.masteredGrammar).toContain('ba-construction');
    expect(packet.masteredGrammar).toContain('topic-comment');
    // 11-dimension snapshot flattened
    expect(packet.dimensionCounts['overall:mastered']).toBe(2); // 学习 + ba-construction
    expect(packet.dimensionCounts['overall:encountered']).toBe(1); // 医院
    expect(packet.dimensionCounts['meaning:learning']).toBe(1); // 医院
    // recent lessons: most recent first, joined with progress + narrative
    expect(packet.recentLessons).toHaveLength(2);
    const recentLessons = packet.recentLessons;
    if (!Array.isArray(recentLessons)) throw new Error('recentLessons should be an array');
    expect(recentLessons[0]).toMatchObject({ id: 'lesson-2', title: 'At the fruit stand', completed: false });
    expect(recentLessons[1]).toMatchObject({ id: L1, title: 'Test lesson', completed: true });
    expect(recentLessons[1]!.narrative).toBe(saved!.narrative);
    // completion summaries: matching the request's topic key, compact concepts + errors
    expect(packet.completionSummaries).toHaveLength(1);
    const summaries = packet.completionSummaries;
    if (!Array.isArray(summaries)) throw new Error('completionSummaries should be an array');
    expect(summaries[0]).toMatchObject({ lessonTitle: 'Test lesson' });
    expect(summaries[0]!.concepts).toContain('Use hospital vocabulary');
    expect(summaries[0]!.errors).toEqual([
      { prompt: '我去了___。', response: 'wrong answer', expected: 'right answer' },
    ]);
    // curriculum index: chapter title → its lesson titles
    expect(packet.curriculumIndex).toEqual([{ chapterTitle: 'Daily life', lessonTitles: ['At the fruit stand'] }]);
    // tutor preferences echoed from the settings row
    expect(packet.tutorPreferences).toEqual(TUTOR_PREFS);
    // explicit request topic keys win
    expect(packet.requestTopicKeys).toEqual(['医院']);
  });
});

// ---------------------------------------------------------------------------
// packetLines — token-budgeted labeled rendering
// ---------------------------------------------------------------------------

describe('packetLines', () => {
  it('renders every populated collection under a labeled line and marks missing ones honestly', async () => {
    const empty = await buildTutorContextPacket({});
    const emptyLines = packetLines(empty);
    expect(emptyLines[0]).toContain('HANZI LAB LEARNER CONTEXT v2');
    expect(emptyLines.some((l) => l.startsWith('KNOWN VOCABULARY: missing'))).toBe(true);
    expect(emptyLines.some((l) => l.startsWith('WEAK ITEMS: missing'))).toBe(true);
    expect(emptyLines.some((l) => l.startsWith('RECENT MISTAKES: missing'))).toBe(true);
    expect(emptyLines.some((l) => l.startsWith('MASTERED GRAMMAR: missing'))).toBe(true);
    expect(emptyLines.some((l) => l.startsWith('RECENT LESSONS: missing'))).toBe(true);
    expect(emptyLines.some((l) => l.startsWith('COMPLETION SUMMARIES: missing'))).toBe(true);
    expect(emptyLines.some((l) => l.startsWith('CURRICULUM INDEX: missing'))).toBe(true);
    expect(emptyLines.at(-1)).toBe('REQUEST TOPIC KEYS: (none identified)');

    const study = await ensureItem('word', '学习');
    await setDimensionState(study.id, 'overall', 'mastered', 'attempt', 'graded-attempt');
    await db.lessons.put(seedLesson({ id: L1 }));
    const packet = await buildTutorContextPacket({ text: '怎么用 医院?' });

    const lines = packetLines(packet);
    expect(lines.some((l) => l.startsWith('KNOWN VOCABULARY (1): 学习'))).toBe(true);
    expect(lines.some((l) => l.startsWith('WEAK ITEMS (') || l.startsWith('WEAK ITEMS: missing'))).toBe(true);
    expect(lines.some((l) => l.startsWith('MASTERED GRAMMAR (1): ba-construction'))).toBe(true);
    expect(lines.some((l) => l.startsWith('DIMENSION SNAPSHOT'))).toBe(true);
    expect(lines.some((l) => l.startsWith('RECENT LESSONS (1):'))).toBe(true);
    expect(lines.at(-1)).toBe('REQUEST TOPIC KEYS: 怎么用、医院');
  });

  it('stays inside the character budget while keeping the header and topic keys', async () => {
    const study = await ensureItem('word', '学习');
    await setDimensionState(study.id, 'overall', 'mastered', 'attempt', 'graded-attempt');
    const packet = await buildTutorContextPacket({ text: '学习' });
    const lines = packetLines(packet, 200);
    const rendered = lines.join('\n').length;
    // budgeted sections stay within the budget; the final topic-keys line is
    // always rendered (short, exempt) — so total ≤ budget + final line slack
    expect(lines[0]).toContain('HANZI LAB LEARNER CONTEXT v2');
    expect(lines.at(-1)).toBe('REQUEST TOPIC KEYS: 学习');
    expect(rendered).toBeLessThanOrEqual(200 + 120);
  });
});

// ---------------------------------------------------------------------------
// Full archive v2 — round-trip + legacy tolerance
// ---------------------------------------------------------------------------

describe('full archive export/import', () => {
  it('round-trips the six db-v8 tables and the lessons sections field (export → reset → import)', async () => {
    const lesson = seedLesson({ id: L1 });
    await db.lessons.put(lesson);
    await db.lessonProgress.put({
      lessonId: L1,
      startedAt: NOW,
      updatedAt: NOW,
      completedBlockIds: [],
      exerciseResults: {},
      completed: true,
    });
    await saveCompletionSummary(L1);
    await db.curriculumNodes.put({
      id: 'node-1',
      nodeType: 'chapter',
      parentId: 'path-1',
      number: 1,
      title: 'Everyday',
      origin: 'user',
      createdAt: NOW,
      updatedAt: NOW,
    } satisfies CurriculumNodeRow);
    await db.lessonRelations.put({
      id: 'rel-1',
      fromLessonId: L1,
      toLessonId: 'lesson-2',
      relation: 'builds-on',
      origin: 'system',
      createdAt: NOW,
    } satisfies LessonRelationRow);
    await db.knowledgeEdges.put({
      id: 'edge-1',
      fromType: 'word',
      fromKey: '学习',
      toType: 'grammar',
      toKey: 'ba-construction',
      relation: 'teaches',
      origin: 'system',
      createdAt: NOW,
    } satisfies KnowledgeEdgeRow);
    await db.tutorPlans.put({
      id: 'tp-1',
      requestText: '练习 医院',
      intent: 'practice',
      plan: { note: 'opaque validated plan JSON' },
      status: 'interpreted',
      createdAt: NOW,
      updatedAt: NOW,
    } satisfies TutorPlanRow);
    await db.practiceSessions.put({
      id: 'ps-1',
      kind: 'mistakes',
      title: 'Mistake drill',
      config: { length: 6 },
      results: [],
      startedAt: NOW,
      completed: false,
    } satisfies PracticeSessionRow);

    const payload = await exportFullArchive();
    // the v2 marker + every whitelisted table (including the six db-v8 tables)
    expect(payload.format).toBe(BACKUP_FORMAT);
    expect(payload.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    for (const t of ['curriculumNodes', 'lessonRelations', 'knowledgeEdges', 'tutorPlans', 'completionSummaries', 'practiceSessions'] as const) {
      expect(Array.isArray(payload[t])).toBe(true);
    }

    const json = JSON.stringify(payload);

    // reset the local database to empty
    await Promise.all(BACKUP_TABLES.map((t) => db.table(t).clear()));
    expect(await db.lessons.count()).toBe(0);
    expect(await db.completionSummaries.count()).toBe(0);

    // plan (never writes) then apply
    const plan = planFullArchiveImport(json);
    expect(plan.ok).toBe(true);
    expect(plan.detected).toBe('full-archive');
    expect(plan.schemaVersion).toBe(BACKUP_SCHEMA_VERSION);
    expect(await db.lessons.count()).toBe(0); // still nothing written

    await applyFullArchiveImport(plan);
    // lessons restored — the V2 sections field round-trips intact
    const restored = await db.lessons.get(L1);
    expect(restored?.title).toBe('Test lesson');
    expect(restored?.sections).toEqual(lesson.sections);
    expect(restored?.blocks).toEqual(lesson.blocks);
    // the six db-v8 tables restored
    expect(await db.completionSummaries.count()).toBe(1);
    expect((await db.completionSummaries.get(L1))?.narrative.length ?? 0).toBeGreaterThan(0);
    expect(await db.curriculumNodes.count()).toBe(1);
    expect(await db.lessonRelations.count()).toBe(1);
    expect(await db.knowledgeEdges.count()).toBe(1);
    expect(await db.tutorPlans.count()).toBe(1);
    expect(await db.practiceSessions.count()).toBe(1);
    expect(await db.lessonProgress.count()).toBe(1);

    // idempotent: applying the identical plan again converges (no duplicates)
    const counts2 = await applyFullArchiveImport(plan);
    expect(counts2.find((c) => c.table === 'lessons')?.rows).toBe(1);
    expect(await db.lessons.count()).toBe(1);
    expect(await db.completionSummaries.count()).toBe(1);
  });

  it('imports a legacy v1 payload (no markers, no db-v8 tables) cleanly and leaves new tables untouched', async () => {
    const legacy = JSON.stringify({
      learnerItems: [
        {
          id: 'u1',
          type: 'word',
          key: '学习',
          createdAt: 1,
          updatedAt: 2,
          sources: [],
          dimensions: { overall: { state: 'learning', updatedAt: 2, updatedBy: 'import' } },
        },
      ],
      lessons: [],
    });

    const plan = planFullArchiveImport(legacy);
    expect(plan.ok).toBe(true);
    expect(plan.detected).toBe('legacy-backup');
    expect(plan.schemaVersion).toBeNull();
    expect(plan.tables.map((t) => t.table)).toEqual(['learnerItems', 'lessons']);
    expect(plan.issues.some((i) => i.includes('legacy v1 backup'))).toBe(true);

    await applyFullArchiveImport(plan);
    expect(await db.learnerItems.count()).toBe(1);
    expect((await db.learnerItems.where('[type+key]').equals(['word', '学习']).first())?.key).toBe('学习');
    // no db-v8 tables in the payload — none written
    expect(await db.completionSummaries.count()).toBe(0);
    expect(await db.curriculumNodes.count()).toBe(0);
  });

  it('rejects unrecognized payloads with issues instead of throwing', () => {
    const plan = planFullArchiveImport('{"random": [1, 2, 3]}');
    expect(plan.ok).toBe(false);
    expect(plan.detected).toBe('unknown');
    expect(plan.payload).toBeNull();
    expect(plan.issues.length).toBeGreaterThan(0);

    const badJson = planFullArchiveImport('{not json');
    expect(badJson.ok).toBe(false);

    const empty = planFullArchiveImport('   ');
    expect(empty.ok).toBe(false);
  });
});
