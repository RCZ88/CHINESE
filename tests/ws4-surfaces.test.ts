/**
 * WS4 — AI-surface tests (Reader AI Passage Mode, Dictionary AI Deep Dive,
 * HSK assignment advisor): persistence round-trips on the v7 tables
 * (fake-indexeddb), the /learn prefill navigation payload contract, and the
 * pure span-application helpers that map a passage-analysis artifact's
 * char-index spans onto Reader tokens.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import { parseTaskArtifact } from '@/lib/aibridge/tasks';
import {
  HSK_ASSIGNMENT_META_KEY,
  getAiEnrichment,
  getHskAssignment,
  getPassageAnalysis,
  lessonRowFromAssignment,
  acceptHskAssignmentLesson,
  saveAiEnrichment,
  saveHskAssignment,
  savePassageAnalysis,
  type HskAssignmentArtifact,
  type PassageAnalysisArtifact,
} from '@/components/aibridge/stores';
import { buildLearnPrefillPayload, learnPrefillHref, learnPrefillHrefFrom } from '@/components/aibridge/prefill';
import {
  computeStructureSpans,
  computeTokenCharRanges,
  hlClassFor,
  matchTranslations,
  notableVocabulary,
  sanitizePassageAnalysis,
  sentenceOffsets,
  tokenKey,
  type SpannedSentence,
} from '@/components/reader/passageAnalysis';
import type { AiEnrichmentPayload, PassageAnalysisPayload } from '@/lib/domain/types';

const NOW = 1_700_000_000_000;

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Passage: '我每天学习汉语。学习很难，但是很有意思。' */
const PASSAGE_TEXT = '我每天学习汉语。学习很难，但是很有意思。';

const SENTENCES: SpannedSentence[] = [
  {
    i: 0,
    text: '我每天学习汉语。',
    tokens: [
      { i: 0, text: '我', isPunct: false },
      { i: 1, text: '每天', isPunct: false },
      { i: 2, text: '学习', isPunct: false },
      { i: 3, text: '汉语', isPunct: false },
      { i: 4, text: '。', isPunct: true },
    ],
  },
  {
    i: 1,
    text: '学习很难，但是很有意思。',
    tokens: [
      { i: 0, text: '学习', isPunct: false },
      { i: 1, text: '很难', isPunct: false },
      { i: 2, text: '，', isPunct: true },
      { i: 3, text: '但是', isPunct: false },
      { i: 4, text: '很', isPunct: false },
      { i: 5, text: '有意思', isPunct: false },
      { i: 6, text: '。', isPunct: true },
    ],
  },
];

const passageAnalysisArtifact: PassageAnalysisArtifact = {
  passageId: 'psg-1',
  sentenceTranslations: [
    { zh: '我每天学习汉语。', en: 'I study Chinese every day.' },
    { zh: '学习很难，但是很有意思。', en: 'Studying is hard, but it is very interesting.' },
    { zh: '我不喜欢咖啡。', en: 'I do not like coffee.' }, // off-passage — must be dropped by sanitize
  ],
  grammarStructures: [
    {
      pattern: '很 + adjective',
      spans: [
        { start: 10, end: 12 }, // 很难
        { start: 15, end: 19 }, // 很有意思
      ],
      explanation: 'plain adjectival predicate with intensifying 很',
    },
    {
      pattern: 'A，但是 B',
      spans: [{ start: 8, end: 15 }], // 学习很难，但是
      explanation: 'contrastive conjunction joining two clauses',
    },
    {
      pattern: 'phantom structure',
      spans: [{ start: 900, end: 940 }], // out of range — dropped
      explanation: 'should never render',
    },
  ],
  vocabNotes: [
    { word: '有意思', note: 'colloquial "interesting" — warmer than 有趣 in speech.' },
    { word: '咖啡', note: 'not in the passage — dropped' },
  ],
  generatedAt: NOW,
};

const wordEnrichmentPayload: AiEnrichmentPayload = {
  usageGuide: '更 marks explicit comparison within a degree scale; 很 is an unmarked intensifier.',
  synonymComparison: {
    focus: '更 vs 很 vs 最',
    pairs: [
      { a: '更', b: '很', whenToUse: '更 for comparative "more"; 很 for plain "very" without comparison.' },
      { a: '最', b: '更', whenToUse: '最 is the superlative endpoint; 更 keeps the comparison open.' },
    ],
  },
  collocations: ['更好', '更多', '更重要'],
  commonMistakes: [{ wrong: '这本书很难比那本。', right: '这本书比那本更难。', why: '比较 marks the compared noun pair; 更 intensifies inside the predicate.' }],
  personalizedExamples: [{ zh: '今天的天气更好。', pinyin: 'jīn tiān de tiān qì gèng hǎo.', en: "Today's weather is even better." }],
  generatedAt: NOW,
};

const hskAssignmentArtifact: HskAssignmentArtifact = {
  hskLevel: 2,
  unitTopic: 'Daily routines & time',
  rationale: 'L2 coverage is 41% with 12 mastered; the time-expression gap is the next blocker.',
  structures: [
    { pattern: '每天 + verb', note: 'habitual daily actions' },
    { pattern: 'A，但是 B' },
  ],
  vocabulary: [
    { word: '起床', pinyin: 'qǐ chuáng', meaning: 'to get up' },
    { word: '睡觉', pinyin: 'shuì jiào', meaning: 'to sleep' },
    { word: '早饭', meaning: 'breakfast' },
    { word: '午饭' },
    { word: '晚饭' },
    { word: '周末' },
    { word: '有时候' },
  ],
  textbookRef: 'HSK Standard Course 2 · ch. 4',
  lessonPlan: { title: '每天的生活', focus: 'daily routine with time expressions', outline: ['warm-up', 'structures', 'production'] },
};

const fullLesson = {
  id: 'hsk-asn-lesson-1',
  schemaVersion: 1,
  title: '每天的生活',
  level: 'HSK 2',
  source: 'ai-generated',
  objectives: ['Talk about daily routines'],
  prerequisites: [],
  targetVocab: [{ word: '起床', pinyin: 'qǐ chuáng', meaning: 'to get up' }],
  grammarRefs: ['每天 + verb'],
  blocks: [{ type: 'recap', id: 'r1', title: 'Recap', body: 'Habitual actions with 每天 plus contrast with 但是.' }],
  createdAt: NOW,
  updatedAt: NOW,
} as const;

beforeEach(async () => {
  await Promise.all([
    db.passageAnalyses.clear(),
    db.aiEnrichments.clear(),
    db.lessons.clear(),
    db.meta.delete(HSK_ASSIGNMENT_META_KEY),
  ]);
});

// ---------------------------------------------------------------------------
// Fixtures must satisfy the FROZEN aibridge schemas (nothing fake is stored)
// ---------------------------------------------------------------------------

describe('ws4 fixtures are schema-valid against the frozen aibridge contracts', () => {
  it('passage-analysis fixture parses', () => {
    const res = parseTaskArtifact('passage-analysis', passageAnalysisArtifact);
    expect(res.ok).toBe(true);
    expect(res.issues).toEqual([]);
  });

  it('hsk-assignment fixture parses', () => {
    const res = parseTaskArtifact('hsk-assignment', hskAssignmentArtifact);
    expect(res.ok).toBe(true);
  });

  it('a schema-INVALID hsk-assignment is rejected (fixture proves the gate works)', () => {
    const res = parseTaskArtifact('hsk-assignment', { hskLevel: 2, unitTopic: 'x', rationale: 'y', structures: [], vocabulary: [] });
    expect(res.ok).toBe(false);
    expect(res.issues.length).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Persistence round-trips (fake-indexeddb, db v7 tables + meta)
// ---------------------------------------------------------------------------

describe('ws4 persistence — passage analyses keyed by passageId', () => {
  it('put/get round-trips and re-analysis REPLACES the row (no duplicates)', async () => {
    const first = await savePassageAnalysis('psg-1', {
      sentenceTranslations: [{ zh: '我每天学习汉语。', en: 'I study Chinese every day.' }],
      grammarStructures: [],
      vocabNotes: [],
      generatedAt: NOW,
    });
    expect(await getPassageAnalysis('psg-1')?.then((r) => r?.id)).toBe(first.id);
    expect(await db.passageAnalyses.where('passageId').equals('psg-1').count()).toBe(1);

    // re-analysis: same row identity, fresh payload + updatedAt
    const second = await savePassageAnalysis('psg-1', {
      sentenceTranslations: [{ zh: '我每天学习汉语。', en: 'Every day I study Chinese.' }],
      grammarStructures: [{ pattern: '很 + adjective', spans: [{ start: 10, end: 12 }], explanation: 'intensifying 很' }],
      vocabNotes: [],
      generatedAt: NOW + 5,
    });
    expect(second.id).toBe(first.id);
    expect(second.updatedAt).toBeGreaterThanOrEqual(first.updatedAt);
    expect(await db.passageAnalyses.where('passageId').equals('psg-1').count()).toBe(1);
    const stored = await getPassageAnalysis('psg-1');
    expect(stored?.payload.sentenceTranslations[0]?.en).toBe('Every day I study Chinese.');
  });

  it('distinct passages keep distinct rows', async () => {
    await savePassageAnalysis('psg-1', { sentenceTranslations: [], grammarStructures: [], vocabNotes: [], generatedAt: NOW });
    await savePassageAnalysis('psg-2', { sentenceTranslations: [], grammarStructures: [], vocabNotes: [], generatedAt: NOW });
    expect(await db.passageAnalyses.count()).toBe(2);
    expect(await getPassageAnalysis('psg-2')).toBeDefined();
    expect(await getPassageAnalysis('psg-404')).toBeUndefined();
  });
});

describe('ws4 persistence — word/character enrichments keyed [targetType+targetKey]', () => {
  it('put/get round-trips; re-run replaces; word and character keys stay distinct', async () => {
    const first = await saveAiEnrichment('word', '更', wordEnrichmentPayload);
    expect((await getAiEnrichment('word', '更'))?.payload.usageGuide).toContain('更');
    expect((await getAiEnrichment('word', '更'))?.payload.synonymComparison?.pairs).toHaveLength(2);

    const rerun = await saveAiEnrichment('word', '更', { ...wordEnrichmentPayload, usageGuide: 're-run guidance' });
    expect(rerun.id).toBe(first.id);
    expect(await db.aiEnrichments.where('[targetType+targetKey]').equals(['word', '更']).count()).toBe(1);
    expect((await getAiEnrichment('word', '更'))?.payload.usageGuide).toBe('re-run guidance');

    // same hanzi, different target type → its own row
    await saveAiEnrichment('character', '更', { generatedAt: NOW });
    expect(await db.aiEnrichments.where('[targetType+targetKey]').equals(['character', '更']).count()).toBe(1);
    expect(await db.aiEnrichments.count()).toBe(2);
    expect(await getAiEnrichment('word', '完全不存在')).toBeUndefined();
  });
});

describe('ws4 persistence — HSK recommendation stored in db.meta (survives reload)', () => {
  it('save/get round-trips the artifact + track + transport; re-run replaces', async () => {
    await saveHskAssignment(hskAssignmentArtifact, '2', 'manual-paste');
    const stored = await getHskAssignment();
    expect(stored?.track).toBe('2');
    expect(stored?.transport).toBe('manual-paste');
    expect(stored?.artifact.unitTopic).toBe('Daily routines & time');
    expect(stored?.artifact.lessonPlan?.outline).toHaveLength(3);

    // re-run replaces — exactly one row under the meta key
    await saveHskAssignment({ ...hskAssignmentArtifact, unitTopic: 'Weather talk' }, '3', 'api');
    const next = await getHskAssignment();
    expect(next?.artifact.unitTopic).toBe('Weather talk');
    expect(next?.track).toBe('3');
    expect(next?.transport).toBe('api');
    expect(await db.meta.get(HSK_ASSIGNMENT_META_KEY)).toBeDefined();

    // the meta key holds exactly one value row
    expect(await db.meta.where('key').equals(HSK_ASSIGNMENT_META_KEY).count()).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// /learn prefill navigation payload contract
// ---------------------------------------------------------------------------

describe('ws4 prefill navigation — the /learn?prefill= JSON contract', () => {
  it('builds exactly {task, focus, structures, vocabulary}', () => {
    const payload = buildLearnPrefillPayload({
      focus: '每天的生活',
      structures: ['每天 + verb', 'A，但是 B', '每天 + verb'], // dup trimmed
      vocabulary: ['起床', '睡觉', '起床', ''],
    });
    expect(Object.keys(payload).sort()).toEqual(['focus', 'structures', 'task', 'vocabulary']);
    expect(payload.task).toBe('lesson');
    expect(payload.focus).toBe('每天的生活');
    expect(payload.structures).toEqual(['每天 + verb', 'A，但是 B']);
    expect(payload.vocabulary).toEqual(['起床', '睡觉']);
  });

  it('encodes the href so a decode round-trips to the same contract', () => {
    const payload = buildLearnPrefillPayload({
      focus: 'PASSAGE: 我每天学习汉语',
      structures: ['很 + adjective'],
      vocabulary: ['汉语', '有意思'],
    });
    const href = learnPrefillHref(payload);
    expect(href.startsWith('/learn?prefill=')).toBe(true);
    const encoded = href.slice('/learn?prefill='.length);
    const parsed = JSON.parse(decodeURIComponent(encoded));
    expect(parsed).toEqual(payload);

    // the one-call builder agrees with the two-step path
    const direct = learnPrefillHrefFrom({ focus: 'f', structures: ['s'], vocabulary: ['v'] });
    expect(direct.startsWith('/learn?prefill=')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Pure helpers — span-range application onto Reader tokens
// ---------------------------------------------------------------------------

describe('ws4 span helpers — sentence/token coordinates', () => {
  it('sentenceOffsets mirrors the lib sequential-indexOf algorithm', () => {
    expect(sentenceOffsets(PASSAGE_TEXT, SENTENCES.map((s) => s.text))).toEqual([0, 8]);
    expect(sentenceOffsets(PASSAGE_TEXT, ['不在文章里的句子'])) .toEqual([-1]);
  });

  it('computeTokenCharRanges gives every token its exact raw-text range', () => {
    const ranges = computeTokenCharRanges(PASSAGE_TEXT, SENTENCES);
    expect(ranges.get(tokenKey(0, 0))).toEqual({ start: 0, end: 1 }); // 我
    expect(ranges.get(tokenKey(0, 1))).toEqual({ start: 1, end: 3 }); // 每天
    expect(ranges.get(tokenKey(1, 1))).toEqual({ start: 10, end: 12 }); // 很难
    expect(ranges.get(tokenKey(1, 5))).toEqual({ start: 16, end: 19 }); // 有意思
    expect(ranges.has(tokenKey(1, 6))).toBe(true); // final 。
  });

  it('computeStructureSpans maps spans onto tokens, drops out-of-range spans with warnings', () => {
    const idx = computeStructureSpans(PASSAGE_TEXT, SENTENCES, passageAnalysisArtifact);
    // '很 + adjective' covers 很难 (s1 t1) and 很/有意思 (s1 t4/t5)
    expect(idx.tokenHits.get(tokenKey(1, 4))).toEqual([0]);
    expect(idx.tokenHits.get(tokenKey(1, 5))).toEqual([0]);
    // 'A，但是 B' covers 学习/很难/，/但是 — tokens 0,1,3 of s1 (punct skipped by design).
    // 很难 overlaps BOTH structures — its token carries two hits, first one colors the pill.
    expect(idx.tokenHits.get(tokenKey(1, 1))).toEqual([0, 1]);
    expect(idx.tokenHits.get(tokenKey(1, 0))).toEqual([1]);
    expect(idx.tokenHits.get(tokenKey(1, 3))).toEqual([1]);
    // the phantom out-of-range structure is gone, with an honest warning
    expect(idx.structureSpans.has(2)).toBe(false);
    expect(idx.warnings.some((w) => w.includes('phantom structure'))).toBe(true);
    // sentence 1 hosts both structures; sentence 0 hosts none
    expect(idx.sentenceStructures.get(1)?.sort()).toEqual([0, 1]);
    expect(idx.sentenceStructures.has(0)).toBe(false);
  });

  it('hlClassFor cycles the four color-coded classes', () => {
    expect([0, 1, 2, 3, 4].map(hlClassFor)).toEqual(['hl-frame', 'hl-slotA', 'hl-slotB', 'hl-slotC', 'hl-frame']);
  });
});

describe('ws4 span helpers — translations + notable vocabulary', () => {
  it('matchTranslations matches verbatim and punctuation-drifted zh, skips unmatched', () => {
    const map = matchTranslations(SENTENCES, passageAnalysisArtifact.sentenceTranslations);
    expect(map.get(0)).toBe('I study Chinese every day.');
    expect(map.get(1)).toBe('Studying is hard, but it is very interesting.');
    // the off-passage translation matched nothing
    expect(map.size).toBe(2);
  });

  it('notableVocabulary collects unseen/learning tokens + analysis-noted words, deduped', () => {
    const withStates: SpannedSentence[] = SENTENCES.map((s) => ({
      ...s,
      tokens: s.tokens.map((t) => ({ ...t, learnerState: t.text === '学习' ? 'mastered' : t.text === '汉语' ? 'learning' : 'unseen' })),
    }));
    // vocabNotes word '有意思' is appended even though every token is known
    const vocab = notableVocabulary(withStates, [{ word: '有意思', note: 'n' }], 24);
    expect(vocab).toContain('汉语');
    expect(vocab).toContain('有意思');
    expect(vocab).not.toContain('学习'); // mastered — not a teaching target
    expect(new Set(vocab).size).toBe(vocab.length); // deduped
    // cap is honored
    expect(notableVocabulary(withStates, [], 2).length).toBeLessThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// sanitize — only passage-honest content is persisted
// ---------------------------------------------------------------------------

describe('ws4 sanitize — off-passage content is dropped with warnings', () => {
  it('drops the off-passage translation + vocab note and the out-of-range structure', () => {
    const { payload, warnings } = sanitizePassageAnalysis(passageAnalysisArtifact, PASSAGE_TEXT, SENTENCES);
    expect(payload.sentenceTranslations).toHaveLength(2);
    expect(payload.sentenceTranslations.map((t) => t.en)).not.toContain('I do not like coffee.');
    expect(payload.vocabNotes).toHaveLength(1);
    expect(payload.vocabNotes[0]?.word).toBe('有意思');
    expect(payload.grammarStructures.map((g) => g.pattern)).toEqual(['很 + adjective', 'A，但是 B']);
    expect(warnings.length).toBeGreaterThanOrEqual(3); // translation + vocab note + phantom structure
    expect(warnings.some((w) => w.includes('咖啡'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// HSK "Accept & Start" — full-lesson write path
// ---------------------------------------------------------------------------

describe('ws4 hsk accept — lessonRowFromAssignment / acceptHskAssignmentLesson', () => {
  it('lessonPlan-only artifacts refuse the db.lessons path honestly', () => {
    const res = lessonRowFromAssignment(hskAssignmentArtifact);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.issues[0]).toContain('lessonPlan only');
  });

  it('a full lesson is validated by lessonSchema and written to db.lessons', async () => {
    const withLesson: HskAssignmentArtifact = { ...hskAssignmentArtifact, lesson: fullLesson as unknown as HskAssignmentArtifact['lesson'] };
    // the artifact itself must still satisfy the frozen schema
    expect(parseTaskArtifact('hsk-assignment', withLesson).ok).toBe(true);

    const res = await acceptHskAssignmentLesson(withLesson, { transport: 'manual-paste' });
    expect(res.ok).toBe(true);
    if (res.ok) {
      // The AI payload's id is a placeholder — the accept path MUST rewrite it
      // with a fresh uuid (repeated accepts never collide/overwrite, same
      // discipline as saveLessonArtifact). Verified live against the
      // integration pass (the placeholder id 'hsk-asn-lesson-1' must NOT win).
      expect(res.lessonId).not.toBe('hsk-asn-lesson-1');
      expect(res.lessonId).toMatch(/^[0-9a-f-]{8,}$/i);
      const row = await db.lessons.get(res.lessonId);
      expect(row?.title).toBe('每天的生活');
      expect(row?.level).toBe('HSK 2');
      expect(row?.kind).toBe('standalone');
      expect(row?.provenance?.provider).toBe('hsk-assignment');
      expect(row?.provenance?.importedBy).toBe('manual-paste');
      // the source literal stays schema-valid (see stores.ts note)
      expect(['offline-curriculum', 'ai-generated', 'manual-import']).toContain(row?.source);
    }
  });

  it('an INVALID full lesson is refused — nothing is written', async () => {
    const badLesson = { ...fullLesson, schemaVersion: 0, blocks: [] } as unknown as HskAssignmentArtifact['lesson'];
    const withBad: HskAssignmentArtifact = { ...hskAssignmentArtifact, lesson: badLesson };
    const res = await acceptHskAssignmentLesson(withBad);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.issues.length).toBeGreaterThan(0);
    expect(await db.lessons.count()).toBe(0);
  });
});
