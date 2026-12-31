/**
 * Knowledge-graph tests (Stream C): relation registry, lesson-relation CRUD,
 * linkLessonContent idempotency, neighbors (both directions), appearances
 * across lessons/notes/passages/vocabGroups/attempts, graph snapshots and the
 * three inspections. Fake-IndexedDB world per tests/setup.ts — same synthetic
 * CC-CEDICT/Tatoeba seeding approach as tests/curriculum.test.ts.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createEmptyCard } from 'ts-fsrs';
import { db } from '@/lib/db/db';
import {
  KNOWN_EDGE_RELATIONS,
  addKnowledgeEdge,
  addLessonRelation,
  edgeRelationAllowed,
  linkLessonContent,
  relationsOf,
  removeLessonRelation,
} from '@/lib/knowledge/relations';
import { appearancesOf, graphSnapshot, neighbors, relatedVocabulary } from '@/lib/knowledge/graph';
import { charInspection, grammarInspection, wordInspection } from '@/lib/knowledge/inspect';
import type { CharGraphic, DictionaryWord, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Synthetic dictionary world (kept IDENTICAL in every beforeEach so the
// dictionary module's in-memory index — built once per worker — stays valid)
// ---------------------------------------------------------------------------

const WORDS: [string, string, string][] = [
  ['学生', 'xue2 sheng1', 'student'],
  ['学校', 'xue2 xiao4', 'school'],
  ['学习', 'xue2 xi2', 'to study'],
  ['帮助', 'bang1 zhu4', 'to help'],
  ['帮忙', 'bang1 mang2', 'to help; do a favor'],
  ['朋友', 'peng2 you5', 'friend'],
  ['老师', 'lao3 shi1', 'teacher'],
  ['我们', 'wo3 men5', 'we'],
];

function dictionaryRows(): DictionaryWord[] {
  return WORDS.map(([s, p, d]) => ({ s, r: [{ p, d: [d] }], h: 1 }));
}

/** Minimal valid LessonRow for edge-derivation tests (no validation gate here). */
function makeLesson(
  id: string,
  opts: { vocab?: string[]; grammarRefs?: string[] } = {},
): LessonRow {
  return {
    id,
    schemaVersion: 1,
    title: `Lesson ${id}`,
    level: 'HSK 1',
    source: 'manual-import',
    objectives: ['Test objective'],
    prerequisites: [],
    targetVocab: (opts.vocab ?? ['学生']).map((w) => ({ word: w, pinyin: 'pīnyīn', meaning: 'test meaning' })),
    grammarRefs: opts.grammarRefs ?? [],
    blocks: [{ type: 'core-intuition', id: `${id}_core`, title: 'Core', body: 'body' }],
    createdAt: 1_000,
    updatedAt: 1_000,
  };
}

beforeEach(async () => {
  await Promise.all([
    db.dictionaryWords.clear(),
    db.examples.clear(),
    db.lessons.clear(),
    db.lessonRelations.clear(),
    db.knowledgeEdges.clear(),
    db.learnerItems.clear(),
    db.attempts.clear(),
    db.passages.clear(),
    db.notes.clear(),
    db.charMeta.clear(),
    db.charGraphics.clear(),
    db.vocabGroups.clear(),
    db.aiEnrichments.clear(),
    db.reviewCards.clear(),
    db.events.clear(),
  ]);
  await db.dictionaryWords.bulkPut(dictionaryRows());
  await db.examples.bulkPut([
    { word: '学生', pairs: [['学生在中国学习。', 'Students study in China.']] },
    { word: '学校', pairs: [['他的学校很大。', 'His school is very big.']] },
    { word: '帮助', pairs: [['他帮助我学习。', 'He helps me study.']] },
  ]);
});

// ---------------------------------------------------------------------------
// KNOWN_EDGE_RELATIONS registry
// ---------------------------------------------------------------------------

describe('KNOWN_EDGE_RELATIONS registry', () => {
  it('covers every contracted relation with label, endpoint types and description', () => {
    const expected = [
      'teaches', 'uses', 'appears-in', 'contrasts-with', 'decomposes-into', 'collocates',
      'prerequisite', 'builds-on', 'continues', 'explains', 'related-to', 'example-of', 'review-of',
    ];
    for (const key of expected) {
      expect(KNOWN_EDGE_RELATIONS[key], `missing relation ${key}`).toBeDefined();
      expect(KNOWN_EDGE_RELATIONS[key].label.length).toBeGreaterThan(0);
      expect(KNOWN_EDGE_RELATIONS[key].fromTypes.length).toBeGreaterThan(0);
      expect(KNOWN_EDGE_RELATIONS[key].toTypes.length).toBeGreaterThan(0);
      expect(KNOWN_EDGE_RELATIONS[key].description.length).toBeGreaterThan(0);
    }
    expect(Object.keys(KNOWN_EDGE_RELATIONS).length).toBe(expected.length);
  });

  it('edgeRelationAllowed enforces the endpoint types', () => {
    expect(edgeRelationAllowed('lesson', 'word', 'teaches')).toBe(true);
    expect(edgeRelationAllowed('word', 'word', 'teaches')).toBe(false);
    expect(edgeRelationAllowed('word', 'character', 'decomposes-into')).toBe(true);
    expect(edgeRelationAllowed('word', 'lesson', 'decomposes-into')).toBe(false);
    expect(edgeRelationAllowed('word', 'word', 'collocates')).toBe(true);
    expect(edgeRelationAllowed('word', 'character', 'collocates')).toBe(false);
    // unknown relation → not allowed, whatever the endpoints
    expect(edgeRelationAllowed('word', 'word', 'no-such-relation')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Knowledge-edge CRUD
// ---------------------------------------------------------------------------

describe('addKnowledgeEdge', () => {
  it('stores a valid edge and dedupes identical re-adds', async () => {
    const first = await addKnowledgeEdge({
      from: { type: 'word', key: '帮助' },
      to: { type: 'word', key: '帮忙' },
      relation: 'collocates',
      origin: 'manual',
    });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.created).toBe(true);
    const again = await addKnowledgeEdge({
      from: { type: 'word', key: '帮助' },
      to: { type: 'word', key: '帮忙' },
      relation: 'collocates',
      origin: 'system',
    });
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.created).toBe(false);
    expect(again.edge.id).toBe(first.edge.id);
    expect(await db.knowledgeEdges.count()).toBe(1);
  });

  it('rejects unknown relations, incompatible endpoint types and self-edges', async () => {
    const unknown = await addKnowledgeEdge({
      from: { type: 'word', key: '帮助' },
      to: { type: 'word', key: '帮忙' },
      relation: 'vibes-with',
      origin: 'ai',
    });
    expect(unknown.ok).toBe(false);

    const badTypes = await addKnowledgeEdge({
      from: { type: 'word', key: '学生' },
      to: { type: 'word', key: '学校' },
      relation: 'teaches',
      origin: 'manual',
    });
    expect(badTypes.ok).toBe(false);
    expect(badTypes.ok ? '' : badTypes.issues[0]).toContain('cannot connect');

    const self = await addKnowledgeEdge({
      from: { type: 'word', key: '学生' },
      to: { type: 'word', key: '学生' },
      relation: 'related-to',
      origin: 'manual',
    });
    expect(self.ok).toBe(false);
    expect(await db.knowledgeEdges.count()).toBe(0); // nothing was written
  });
});

// ---------------------------------------------------------------------------
// Lesson relations CRUD (both directions)
// ---------------------------------------------------------------------------

describe('lesson relations', () => {
  beforeEach(async () => {
    await db.lessons.bulkPut([makeLesson('l1'), makeLesson('l2'), makeLesson('l3')]);
  });

  it('addLessonRelation + relationsOf return both directions; re-adds are idempotent', async () => {
    const a = await addLessonRelation({ fromLessonId: 'l1', toLessonId: 'l2', relation: 'prerequisite', origin: 'manual' });
    await addLessonRelation({ fromLessonId: 'l3', toLessonId: 'l1', relation: 'continues', origin: 'ai' });
    // identical re-add returns the stored row instead of duplicating
    const dup = await addLessonRelation({ fromLessonId: 'l1', toLessonId: 'l2', relation: 'prerequisite', origin: 'system' });
    expect(dup.id).toBe(a.id);
    expect(await db.lessonRelations.count()).toBe(2);

    const ofL1 = await relationsOf('l1');
    expect(ofL1.outgoing.map((r) => r.relation)).toEqual(['prerequisite']);
    expect(ofL1.outgoing[0].fromLessonId).toBe('l1');
    expect(ofL1.incoming.map((r) => r.relation)).toEqual(['continues']);
    expect(ofL1.incoming[0].toLessonId).toBe('l1');

    const ofL2 = await relationsOf('l2');
    expect(ofL2.outgoing).toHaveLength(0);
    expect(ofL2.incoming.map((r) => r.relation)).toEqual(['prerequisite']);

    // the same pair MAY carry different relations
    await addLessonRelation({ fromLessonId: 'l1', toLessonId: 'l2', relation: 'review-of' });
    expect((await relationsOf('l1')).outgoing).toHaveLength(2);
  });

  it('addLessonRelation refuses a self-relation; removeLessonRelation deletes exactly one row', async () => {
    await expect(
      addLessonRelation({ fromLessonId: 'l1', toLessonId: 'l1', relation: 'related-to' }),
    ).rejects.toThrow(/itself/);

    const a = await addLessonRelation({ fromLessonId: 'l1', toLessonId: 'l2', relation: 'builds-on' });
    const b = await addLessonRelation({ fromLessonId: 'l2', toLessonId: 'l3', relation: 'builds-on' });
    await removeLessonRelation(a.id);
    expect(await db.lessonRelations.count()).toBe(1);
    expect((await relationsOf('l1')).outgoing).toHaveLength(0);
    expect((await relationsOf('l2')).outgoing.map((r) => r.id)).toEqual([b.id]);
  });
});

// ---------------------------------------------------------------------------
// linkLessonContent — system edges derived from a lesson's own content
// ---------------------------------------------------------------------------

describe('linkLessonContent', () => {
  it('derives teaches (vocab + grammar) and decomposes-into (chars) edges', async () => {
    const lesson = makeLesson('lx', { vocab: ['学生', '学校'], grammarRefs: ['G-geng'] });
    await db.lessons.put(lesson);
    const result = await linkLessonContent(lesson);

    expect(result.taughtWords).toBe(2);
    expect(result.taughtGrammar).toBe(1);
    // 学生 → 学,生  +  学校 → 学,校
    expect(result.decompositions).toBe(4);

    const edges = await db.knowledgeEdges.toArray();
    expect(edges.length).toBe(7);
    expect(edges.filter((e) => e.relation === 'teaches' && e.toType === 'word')).toHaveLength(2);
    expect(edges.filter((e) => e.relation === 'teaches' && e.toType === 'grammar')).toHaveLength(1);
    expect(edges.filter((e) => e.relation === 'decomposes-into')).toHaveLength(4);
    expect(edges.every((e) => e.origin === 'system')).toBe(true);
    expect(edges.every((e) => e.fromType === 'lesson' || e.fromType === 'word')).toBe(true);
  });

  it('is IDEMPOTENT — relinking the same lesson (and its stored copy) adds nothing', async () => {
    const lesson = makeLesson('lx', { vocab: ['学生', '学校'], grammarRefs: ['G-geng'] });
    await db.lessons.put(lesson);
    await linkLessonContent(lesson);
    const afterFirst = await db.knowledgeEdges.count();
    expect(afterFirst).toBe(7);

    await linkLessonContent(lesson);
    expect(await db.knowledgeEdges.count()).toBe(afterFirst);

    const stored = await db.lessons.get('lx');
    expect(stored).toBeDefined();
    if (!stored) return;
    await linkLessonContent(stored);
    expect(await db.knowledgeEdges.count()).toBe(afterFirst);

    // a second lesson sharing a word adds its own teaches edge but NO duplicate decompositions
    const other = makeLesson('ly', { vocab: ['学生', '朋友'] });
    await db.lessons.put(other);
    await linkLessonContent(other);
    // +1 teaches 学生, +1 teaches 朋友, +2 decompose 朋/友 — 学生's decompositions already exist
    expect(await db.knowledgeEdges.count()).toBe(afterFirst + 4);
    const fresh = await db.knowledgeEdges.where('[fromType+fromKey]').equals(['word', '朋友']).toArray();
    expect(fresh.map((e) => e.relation)).toEqual(['decomposes-into', 'decomposes-into']);
    // and 学生's decomposition edges are still singletons (not duplicated)
    const studentDecomp = await db.knowledgeEdges
      .where('[fromType+fromKey]')
      .equals(['word', '学生'])
      .toArray();
    expect(studentDecomp).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// graph.neighbors — both directions + derived lessons
// ---------------------------------------------------------------------------

describe('neighbors', () => {
  it('returns persisted edges in both directions', async () => {
    await addKnowledgeEdge({
      from: { type: 'word', key: '帮助' },
      to: { type: 'word', key: '帮忙' },
      relation: 'contrasts-with',
      origin: 'manual',
    });
    const fromSide = await neighbors({ type: 'word', key: '帮助' });
    expect(fromSide.edges).toHaveLength(1);
    expect(fromSide.edges[0].direction).toBe('out');
    expect(fromSide.edges[0].edge.toKey).toBe('帮忙');

    const toSide = await neighbors({ type: 'word', key: '帮忙' });
    expect(toSide.edges).toHaveLength(1);
    expect(toSide.edges[0].direction).toBe('in');
    expect(toSide.edges[0].edge.fromKey).toBe('帮助');

    const isolated = await neighbors({ type: 'word', key: '我们' });
    expect(isolated.edges).toHaveLength(0);
  });

  it('derives teaching lessons from lesson content (word → teaches, grammar → teaches, character → uses)', async () => {
    await db.lessons.bulkPut([
      makeLesson('la', { vocab: ['学生', '学校'], grammarRefs: ['G-geng'] }),
      makeLesson('lb', { vocab: ['朋友'], grammarRefs: [] }),
    ]);

    const forWord = await neighbors({ type: 'word', key: '学生' });
    expect(forWord.derivedLessons?.map((d) => d.lessonId)).toEqual(['la']);
    expect(forWord.derivedLessons?.[0].relation).toBe('teaches');

    const forGrammar = await neighbors({ type: 'grammar', key: 'G-geng' });
    expect(forGrammar.derivedLessons?.map((d) => d.lessonId)).toEqual(['la']);
    expect(forGrammar.derivedLessons?.[0].relation).toBe('teaches');

    const forChar = await neighbors({ type: 'character', key: '友' });
    expect(forChar.derivedLessons?.map((d) => d.lessonId)).toEqual(['lb']); // 朋友 contains 友
    expect(forChar.derivedLessons?.[0].relation).toBe('uses');

    const forUntaught = await neighbors({ type: 'word', key: '老师' });
    expect(forUntaught.derivedLessons).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// graph.appearancesOf — lessons, notes, passages, vocab groups, attempts
// ---------------------------------------------------------------------------

describe('appearancesOf', () => {
  it('finds the entity across lessons, vocab groups, notes, passages and attempts', async () => {
    await db.lessons.put(makeLesson('la', { vocab: ['学生', '学校'] }));
    await db.vocabGroups.put({
      id: 'vg1',
      name: 'School words',
      items: [{ entityType: 'word', key: '学生', personalNote: 'core school word', addedAt: 1 }],
      createdAt: 1,
      updatedAt: 1,
    });
    await db.passages.put({
      id: 'ps1',
      title: 'Campus',
      text: '我的学生在学校学习中文。',
      createdAt: 1,
      updatedAt: 1,
      sentences: [],
    });
    await db.notes.put({ id: 'n1', title: 'Study log', body: '今天教了学生两个词。', tags: [], createdAt: 1, updatedAt: 1 });
    await db.learnerItems.put({
      id: 'li1',
      type: 'word',
      key: '学生',
      createdAt: 1,
      updatedAt: 1,
      sources: [],
      dimensions: {},
    });
    await db.attempts.put({
      id: 'a1',
      ts: 5,
      itemId: 'li1',
      lessonId: 'la',
      dimension: 'meaning',
      kind: 'review',
      correct: false,
      response: 'school',
      expected: 'student',
    });

    const app = await appearancesOf({ type: 'word', key: '学生' });
    expect(app.lessons.map((l) => l.lessonId)).toEqual(['la']);
    expect(app.lessons[0].title).toBe('Lesson la');
    expect(app.vocabGroups).toEqual([{ groupId: 'vg1', name: 'School words', personalNote: 'core school word' }]);
    expect(app.passages.map((p) => p.passageId)).toEqual(['ps1']);
    expect(app.passages[0].snippet).toContain('学生');
    expect(app.notes.map((n) => n.noteId)).toEqual(['n1']);
    expect(app.attempts).toEqual([
      { id: 'a1', ts: 5, dimension: 'meaning', correct: false, response: 'school', expected: 'student' },
    ]);
    expect(app.lessonScanSkipped).toBeUndefined();

    // an untracked, unmentioned word appears nowhere — honest empty
    const empty = await appearancesOf({ type: 'word', key: '老师' });
    expect(empty.lessons).toEqual([]);
    expect(empty.notes).toEqual([]);
    expect(empty.passages).toEqual([]);
    expect(empty.vocabGroups).toEqual([]);
    expect(empty.attempts).toEqual([]);
  });

  it('maps grammar entities onto vocab-group structure items', async () => {
    await db.vocabGroups.put({
      id: 'vg2',
      name: 'Patterns',
      items: [{ entityType: 'structure', key: 'G-geng', addedAt: 2 }],
      createdAt: 2,
      updatedAt: 2,
    });
    const app = await appearancesOf({ type: 'grammar', key: 'G-geng' });
    expect(app.vocabGroups.map((g) => g.groupId)).toEqual(['vg2']);
    // text scans are skipped for grammar keys — nothing fabricated
    expect(app.notes).toEqual([]);
    expect(app.passages).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// relatedVocabulary + graphSnapshot
// ---------------------------------------------------------------------------

describe('relatedVocabulary', () => {
  it('returns constellation compounds and learner words sharing a character', async () => {
    await db.learnerItems.put({
      id: 'li2',
      type: 'word',
      key: '学校',
      hsk: 1,
      createdAt: 1,
      updatedAt: 1,
      sources: [],
      dimensions: { overall: { state: 'learning', updatedAt: 1, updatedBy: 'import' } },
    });
    const related = await relatedVocabulary('学生');
    expect(related.word).toBe('学生');
    // the head character 学 has prefix compounds in the synthetic dictionary
    const constellationWords = related.constellation.flatMap((g) => g.words.map((w) => w.s));
    expect(constellationWords).toContain('学校');
    expect(constellationWords).toContain('学习');
    expect(constellationWords).not.toContain('学生'); // the word itself is excluded
    expect(related.sharedCharacterLearnerWords).toEqual([
      { word: '学校', state: 'learning', hsk: 1 },
    ]);
  });

  it('never throws for an unknown word', async () => {
    const related = await relatedVocabulary('不存在的词');
    expect(related.constellation).toEqual([]);
    expect(related.sharedCharacterLearnerWords).toEqual([]);
  });
});

describe('graphSnapshot', () => {
  it('walks a bounded BFS around the entity and flags truncation', async () => {
    await addKnowledgeEdge({
      from: { type: 'word', key: '帮助' },
      to: { type: 'word', key: '帮忙' },
      relation: 'contrasts-with',
      origin: 'manual',
    });
    await addKnowledgeEdge({
      from: { type: 'word', key: '帮忙' },
      to: { type: 'character', key: '忙' },
      relation: 'decomposes-into',
      origin: 'system',
    });

    const snap = await graphSnapshot({ type: 'word', key: '帮助' }, 2, 40);
    expect(snap.root).toEqual({ type: 'word', key: '帮助' });
    expect(snap.nodes.map((n) => `${n.type}:${n.key}`)).toEqual(['word:帮助', 'word:帮忙', 'character:忙']);
    expect(snap.nodes.find((n) => n.key === '忙')?.depth).toBe(2);
    expect(snap.edges).toHaveLength(2);
    expect(snap.truncated).toBe(false);

    const tiny = await graphSnapshot({ type: 'word', key: '帮助' }, 3, 2);
    expect(tiny.nodes).toHaveLength(2);
    expect(tiny.truncated).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Inspections — wordInspection / charInspection / grammarInspection
// ---------------------------------------------------------------------------

describe('wordInspection', () => {
  it('assembles dictionary entry, examples, learner state, review tracks, mistakes, appearances and related vocabulary', async () => {
    await db.lessons.put(makeLesson('la', { vocab: ['学生', '学校'] }));
    await db.learnerItems.put({
      id: 'li1',
      type: 'word',
      key: '学生',
      hsk: 1,
      createdAt: 1,
      updatedAt: 1,
      sources: [],
      dimensions: {
        overall: { state: 'learning', updatedAt: 1, updatedBy: 'import' },
        meaning: { state: 'familiar', updatedAt: 2, updatedBy: 'attempt' },
      },
    });
    await db.reviewCards.put({
      id: 'li1:recognition-listening',
      itemId: 'li1',
      track: 'recognition-listening',
      dimension: 'recognition',
      card: createEmptyCard(new Date()),
      suspended: false,
      createdAt: 1,
    });
    await db.attempts.put({
      id: 'a1',
      ts: 5,
      itemId: 'li1',
      dimension: 'meaning',
      kind: 'review',
      correct: false,
      response: 'school',
      expected: 'student',
    });
    await db.attempts.put({
      id: 'a2',
      ts: 6,
      itemId: 'li1',
      dimension: 'recognition',
      kind: 'review',
      correct: true,
      response: 'xuésheng',
      expected: '学生',
    });
    await db.aiEnrichments.put({
      id: 'ae1',
      targetType: 'word',
      targetKey: '学生',
      payload: { collocations: ['学生们', '大学生'], generatedAt: 1 },
      createdAt: 1,
      updatedAt: 1,
    });

    const insp = await wordInspection('学生');
    expect(insp.dict?.s).toBe('学生');
    expect(insp.dict?.r[0].d[0]).toBe('student');
    expect(insp.examples).toEqual([['学生在中国学习。', 'Students study in China.']]);
    expect(insp.learnerItem?.id).toBe('li1');
    expect(insp.dimensionStates).toEqual([
      { dimension: 'overall', state: 'learning', updatedAt: 1 },
      { dimension: 'meaning', state: 'familiar', updatedAt: 2 },
    ]);
    expect(insp.reviewTracks).toEqual(['recognition-listening']);
    expect(insp.mistakes).toEqual([
      { id: 'a1', ts: 5, dimension: 'meaning', exerciseId: undefined, response: 'school', expected: 'student' },
    ]);
    expect(insp.appearances.lessons.map((l) => l.lessonId)).toEqual(['la']);
    expect(insp.enrichment?.id).toBe('ae1');
    expect(insp.collocations).toEqual(['学生们', '大学生']);
    // related: derived teaching lesson + constellation reuse
    expect(insp.related.neighbors.derivedLessons?.map((d) => d.lessonId)).toEqual(['la']);
    expect(insp.related.vocabulary.constellation.flatMap((g) => g.words.map((w) => w.s))).toContain('学校');
  });

  it('never throws — an unknown word yields honest empty sections', async () => {
    const insp = await wordInspection('不存在的词');
    expect(insp.dict).toBeUndefined();
    expect(insp.examples).toEqual([]);
    expect(insp.learnerItem).toBeUndefined();
    expect(insp.dimensionStates).toEqual([]);
    expect(insp.reviewTracks).toEqual([]);
    expect(insp.mistakes).toEqual([]);
    expect(insp.appearances.lessons).toEqual([]);
    expect(insp.enrichment).toBeUndefined();
    expect(insp.collocations).toEqual([]);
  });
});

describe('charInspection', () => {
  it('assembles charMeta, graphics existence, family, appearances, learner state and edges', async () => {
    await db.charMeta.put({ char: '学', radical: '子', decomposition: '⿱子', strokeCount: 8 });
    await db.charGraphics.put({ c: '学', char: '学', st: ['M0 0'], md: [[[0, 0]]] } as CharGraphic & { char: string });
    await db.lessons.put(makeLesson('la', { vocab: ['学生'] }));
    await db.learnerItems.put({
      id: 'li-c',
      type: 'character',
      key: '学',
      createdAt: 1,
      updatedAt: 1,
      sources: [],
      dimensions: { overall: { state: 'encountered', updatedAt: 1, updatedBy: 'sighting' } },
    });
    await addKnowledgeEdge({
      from: { type: 'word', key: '学生' },
      to: { type: 'character', key: '学' },
      relation: 'decomposes-into',
      origin: 'system',
    });

    const insp = await charInspection('学');
    expect(insp.charMeta?.radical).toBe('子');
    expect(insp.hasGraphics).toBe(true);
    // family: compounds of 学 in the synthetic dictionary
    const familyWords = insp.family.flatMap((g) => g.words.map((w) => w.s));
    expect(familyWords).toContain('学生');
    expect(familyWords).toContain('学习');
    expect(insp.appearances.lessons.map((l) => l.lessonId)).toEqual(['la']); // 学生 contains 学
    expect(insp.learnerItem?.id).toBe('li-c');
    expect(insp.edges.edges.some((e) => e.direction === 'in' && e.edge.fromKey === '学生')).toBe(true);

    const unknown = await charInspection('龘');
    expect(unknown.charMeta).toBeUndefined();
    expect(unknown.hasGraphics).toBe(false);
    expect(unknown.family).toEqual([]);
  });
});

describe('grammarInspection', () => {
  it('finds the pattern by id, lists teaching lessons, related patterns, prerequisites and worked examples', async () => {
    const lesson = makeLesson('lg', { vocab: ['学生'], grammarRefs: ['G-geng'] });
    lesson.blocks = [
      { type: 'core-intuition', id: 'lg_core', title: 'Core', body: 'body' },
      {
        type: 'examples',
        id: 'lg_ex',
        title: 'Real sentences',
        items: [{ hanzi: '今天更冷了。', pinyin: 'jīntiān gèng lěng le.', translation: 'Today is even colder.' }],
      },
    ];
    await db.lessons.bulkPut([lesson, makeLesson('lg2', { vocab: ['朋友'], grammarRefs: ['G-bi'] })]);
    // G-bi lists G-geng as related
    await addLessonRelation({ fromLessonId: 'lg2', toLessonId: 'lg', relation: 'prerequisite', origin: 'ai' });

    const insp = await grammarInspection('G-geng');
    expect(insp.matchedBy).toBe('id');
    expect(insp.pattern?.id).toBe('G-geng');
    expect(insp.pattern?.structure).toContain('更');
    expect(insp.lessons.map((l) => l.lessonId)).toEqual(['lg']);
    expect(insp.relatedPatterns.some((p) => p.id === 'G-bi')).toBe(true);
    expect(insp.prerequisiteLessons).toEqual([
      { relation: 'prerequisite', otherLessonId: 'lg2', otherLessonTitle: 'Lesson lg2', teachingLessonId: 'lg' },
    ]);
    expect(insp.workedExamples).toEqual([
      {
        lessonId: 'lg',
        lessonTitle: 'Lesson lg',
        hanzi: '今天更冷了。',
        pinyin: 'jīntiān gèng lěng le.',
        translation: 'Today is even colder.',
      },
    ]);
  });

  it('matches by pattern string and fuzzy tokens; unknown grammar is honest', async () => {
    const byPattern = await grammarInspection('对……来说');
    expect(byPattern.matchedBy).toBe('pattern');
    expect(byPattern.pattern?.id).toBe('G-dui-laishuo');

    const fuzzy = await grammarInspection('the geng comparison pattern');
    expect(fuzzy.matchedBy).not.toBe('none');

    const none = await grammarInspection('definitely-not-a-grammar-key');
    expect(none.matchedBy).toBe('none');
    expect(none.pattern).toBeUndefined();
    expect(none.lessons).toEqual([]);
    expect(none.relatedPatterns).toEqual([]);
    expect(none.workedExamples).toEqual([]);
    expect(none.prerequisiteLessons).toEqual([]);
  });
});
