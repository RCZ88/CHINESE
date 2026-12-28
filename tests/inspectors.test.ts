/**
 * Inspector tests (Stream H, wave 2): the DATA spine the inspector panels
 * render plus the pure practise-route builders they link through.
 *
 *   - practiceRouteFor / speakingCharsHref / handwritingCharHref /
 *     learnLessonHref (src/components/inspector/practice-links.ts) — the
 *     GrammarInspector "Practise this" route helper and the multimodal links;
 *   - wordInspection assembles dictionary entry + learner state + appearances
 *     (+ related vocabulary / persisted knowledge edges) from a seeded world;
 *   - grammarInspection finds a seeded pattern by id and lists the teaching
 *     lessons, worked examples, related patterns and prerequisites;
 *   - honest edge cases: unknown grammar key → 'none' data shape; an empty
 *     database (day-1: pack present, nothing learned) → no crash, no fabrications.
 *
 * Fake-IndexedDB world per tests/setup.ts. The synthetic CC-CEDICT/Tatoeba
 * seeding is kept IDENTICAL in every beforeEach so the dictionary module's
 * in-memory index — built once per worker — stays valid (same approach as
 * tests/knowledge.test.ts).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { createEmptyCard } from 'ts-fsrs';
import { db } from '@/lib/db/db';
import { wordInspection, grammarInspection } from '@/lib/knowledge/inspect';
import { addKnowledgeEdge, addLessonRelation, linkLessonContent } from '@/lib/knowledge/relations';
import {
  PRACTICE_KEYS_CAP,
  handwritingCharHref,
  learnLessonHref,
  normalizePracticeKeys,
  practiceRouteFor,
  speakingCharsHref,
} from '@/components/inspector/practice-links';
import type { DictionaryWord, LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Synthetic dictionary world (IDENTICAL in every beforeEach — see header)
// ---------------------------------------------------------------------------

const WORDS: [string, string, string][] = [
  ['学生', 'xue2 sheng1', 'student'],
  ['学校', 'xue2 xiao4', 'school'],
  ['学习', 'xue2 xi2', 'to study'],
  ['帮助', 'bang1 zhu4', 'to help'],
  ['帮忙', 'bang1 mang2', 'to help; do a favor'],
  ['朋友', 'peng2 you5', 'friend'],
];

function dictionaryRows(): DictionaryWord[] {
  return WORDS.map(([s, p, d]) => ({ s, r: [{ p, d: [d] }], h: 1 }));
}

/** Minimal valid LessonRow for appearance/grammar seeding. */
function makeLesson(
  id: string,
  opts: { vocab?: string[]; grammarRefs?: string[]; blocks?: LessonRow['blocks'] } = {},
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
    blocks: opts.blocks ?? [{ type: 'core-intuition', id: `${id}_core`, title: 'Core', body: 'body' }],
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
  ]);
});

// ---------------------------------------------------------------------------
// practise-route builders (pure) — GrammarInspector "Practise this" & co.
// ---------------------------------------------------------------------------

describe('practiceRouteFor (GrammarInspector practise-route helper)', () => {
  it('builds the /practice?kind=…&keys=… contract for a single grammar key', () => {
    expect(practiceRouteFor('grammar', 'G-geng')).toBe('/practice?kind=grammar&keys=G-geng');
  });

  it('joins multiple keys with commas and URL-encodes hanzi keys', () => {
    expect(practiceRouteFor('weak-vocab', ['学生', '学校'])).toBe(
      `/practice?kind=weak-vocab&keys=${encodeURIComponent('学生,学校')}`,
    );
    expect(normalizePracticeKeys(['学生', '学校'])).toEqual(['学生', '学校']);
  });

  it('trims, drops empties and dedupes (first occurrence wins)', () => {
    expect(normalizePracticeKeys(' 学生 , 学生 , , 学校 ')).toEqual(['学生', '学校']);
    expect(normalizePracticeKeys([])).toEqual([]);
    expect(normalizePracticeKeys(' , , ')).toEqual([]);
  });

  it('caps at PRACTICE_KEYS_CAP keys (mirroring the practice page bound)', () => {
    const many = Array.from({ length: 60 }, (_, i) => `key${i}`);
    const normalized = normalizePracticeKeys(many);
    expect(normalized).toHaveLength(PRACTICE_KEYS_CAP);
    expect(normalized[0]).toBe('key0');
    expect(normalized[PRACTICE_KEYS_CAP - 1]).toBe(`key${PRACTICE_KEYS_CAP - 1}`);
  });

  it('omits the keys param entirely when no usable keys remain', () => {
    expect(practiceRouteFor('handwriting', '  ')).toBe('/practice?kind=handwriting');
    expect(practiceRouteFor('handwriting', [])).toBe('/practice?kind=handwriting');
  });

  it('encodes the kind segment (contract stays parseable)', () => {
    expect(practiceRouteFor('mixed-review', 'G-geng')).toBe('/practice?kind=mixed-review&keys=G-geng');
  });
});

describe('multimodal link builders', () => {
  it('speakingCharsHref joins the characters into a ?chars= tone-sequence session', () => {
    expect(speakingCharsHref(['回', '家', '到'])).toBe(`/speaking?chars=${encodeURIComponent('回,家,到')}`);
    // duplicates are collapsed — a tone-sequence session is about distinct chars
    expect(speakingCharsHref(['回', '回', '家'])).toBe(`/speaking?chars=${encodeURIComponent('回,家')}`);
    expect(speakingCharsHref([])).toBe('/speaking');
  });

  it('handwritingCharHref deep-links one character; blank input degrades to the studio root', () => {
    expect(handwritingCharHref('永')).toBe(`/handwriting?char=${encodeURIComponent('永')}`);
    expect(handwritingCharHref('  ')).toBe('/handwriting');
  });

  it('learnLessonHref targets the stored lesson page and encodes ids', () => {
    expect(learnLessonHref('lg')).toBe('/learn/lg');
    expect(learnLessonHref('a b')).toBe(`/learn/${encodeURIComponent('a b')}`);
  });
});

// ---------------------------------------------------------------------------
// wordInspection — the data spine of the extended WordInspector
// ---------------------------------------------------------------------------

describe('wordInspection', () => {
  it('assembles dictionary entry, learner state, review tracks, mistakes, appearances and related vocabulary', async () => {
    const lesson = makeLesson('lw', { vocab: ['学生', '学校'], grammarRefs: ['G-geng'] });
    await db.lessons.put(lesson);
    // persisted knowledge edges: system derives teaches/decompositions from content
    await linkLessonContent(lesson);
    // plus one manual edge the system would not derive
    await addKnowledgeEdge({
      from: { type: 'word', key: '学生' },
      to: { type: 'word', key: '帮忙' },
      relation: 'contrasts-with',
      origin: 'manual',
    });
    await db.learnerItems.bulkPut([
      {
        id: 'li-w',
        type: 'word',
        key: '学生',
        hsk: 1,
        createdAt: 1,
        updatedAt: 2,
        sources: [],
        dimensions: {
          overall: { state: 'learning', updatedAt: 1, updatedBy: 'import' },
          meaning: { state: 'familiar', updatedAt: 2, updatedBy: 'attempt' },
        },
      },
      {
        id: 'li-w2',
        type: 'word',
        key: '学校',
        hsk: 1,
        createdAt: 1,
        updatedAt: 1,
        sources: [],
        dimensions: { overall: { state: 'mastered', updatedAt: 1, updatedBy: 'attempt' } },
      },
    ]);
    await db.reviewCards.put({
      id: 'li-w:recognition-listening',
      itemId: 'li-w',
      track: 'recognition-listening',
      dimension: 'recognition',
      card: createEmptyCard(new Date()),
      suspended: false,
      createdAt: 1,
    });
    await db.attempts.bulkPut([
      {
        id: 'at1',
        ts: 5,
        itemId: 'li-w',
        dimension: 'meaning',
        kind: 'review',
        correct: false,
        response: 'school',
        expected: 'student',
      },
      {
        id: 'at2',
        ts: 6,
        itemId: 'li-w',
        dimension: 'recognition',
        kind: 'review',
        correct: true,
        response: 'xuésheng',
        expected: '学生',
      },
    ]);

    const insp = await wordInspection('学生');
    // dictionary + examples
    expect(insp.dict?.s).toBe('学生');
    expect(insp.dict?.r[0].d[0]).toBe('student');
    expect(insp.examples).toEqual([['学生在中国学习。', 'Students study in China.']]);
    // learner state + tracks + mistakes
    expect(insp.learnerItem?.id).toBe('li-w');
    expect(insp.dimensionStates).toEqual([
      { dimension: 'overall', state: 'learning', updatedAt: 1 },
      { dimension: 'meaning', state: 'familiar', updatedAt: 2 },
    ]);
    expect(insp.reviewTracks).toEqual(['recognition-listening']);
    expect(insp.mistakes.map((m) => m.id)).toEqual(['at1']);
    expect(insp.mistakes[0].response).toBe('school');
    // appearances: the lesson teaches this word (clickable in the inspector)
    expect(insp.appearances.lessons.map((l) => l.lessonId)).toEqual(['lw']);
    expect(insp.appearances.lessons[0].title).toBe('Lesson lw');
    // related: derived lesson link + persisted edges in both directions
    expect(insp.related.neighbors.derivedLessons?.map((d) => d.lessonId)).toEqual(['lw']);
    const teaches = insp.related.neighbors.edges.find((e) => e.direction === 'in' && e.edge.relation === 'teaches');
    expect(teaches?.edge.fromType).toBe('lesson'); // lesson lw —teaches→ 学生
    expect(teaches?.edge.fromKey).toBe('lw');
    const contrast = insp.related.neighbors.edges.find((e) => e.direction === 'out' && e.edge.relation === 'contrasts-with');
    expect(contrast?.edge.toKey).toBe('帮忙');
    // related vocabulary: tracked words sharing a character + constellation compounds
    expect(insp.related.vocabulary.sharedCharacterLearnerWords.map((w) => w.word)).toEqual(['学校']);
    expect(insp.related.vocabulary.sharedCharacterLearnerWords[0].state).toBe('mastered');
    const compounds = insp.related.vocabulary.constellation.flatMap((g) => g.words.map((w) => w.s));
    expect(compounds).toContain('学校'); // shares 学, the word itself excluded
    expect(compounds).not.toContain('学生');
    // no enrichment saved → collocations stay honestly empty
    expect(insp.enrichment).toBeUndefined();
    expect(insp.collocations).toEqual([]);
  });

  it('includes collocations from a saved AI enrichment when one exists', async () => {
    await db.aiEnrichments.put({
      id: 'ae-w',
      targetType: 'word',
      targetKey: '帮助',
      payload: { collocations: ['帮助别人', '请求帮助'], generatedAt: 1 },
      createdAt: 1,
      updatedAt: 1,
    });
    const insp = await wordInspection('帮助');
    expect(insp.enrichment?.id).toBe('ae-w');
    expect(insp.collocations).toEqual(['帮助别人', '请求帮助']);
  });
});

// ---------------------------------------------------------------------------
// grammarInspection — the data spine of GrammarInspector
// ---------------------------------------------------------------------------

describe('grammarInspection', () => {
  it('finds a seeded pattern by id and lists the teaching lessons, worked examples, related patterns and prerequisites', async () => {
    const teaching = makeLesson('lg', {
      vocab: ['学生'],
      grammarRefs: ['G-geng'],
      blocks: [
        { type: 'core-intuition', id: 'lg_core', title: 'Core', body: 'body' },
        {
          type: 'examples',
          id: 'lg_ex',
          title: 'Real sentences',
          items: [{ hanzi: '今天更冷了。', pinyin: 'jīntiān gèng lěng le.', translation: 'Today is even colder.' }],
        },
      ],
    });
    await db.lessons.bulkPut([
      teaching,
      makeLesson('lg-pre', { vocab: ['朋友'], grammarRefs: [] }),
      makeLesson('lg-other', { vocab: ['学生'], grammarRefs: ['G-bi'] }),
    ]);
    // prerequisite thread: lg-pre must be learned before the G-geng lesson
    await addLessonRelation({ fromLessonId: 'lg-pre', toLessonId: 'lg', relation: 'prerequisite', origin: 'ai' });
    // persisted system edges from the teaching lesson's content
    await linkLessonContent(teaching);

    const insp = await grammarInspection('G-geng');
    expect(insp.matchedBy).toBe('id');
    expect(insp.pattern?.id).toBe('G-geng');
    expect(insp.pattern?.structure).toContain('更');
    expect(insp.pattern?.category).toBe('comparison');
    // ONLY the lesson whose grammarRefs mention the pattern teaches it
    expect(insp.lessons.map((l) => l.lessonId)).toEqual(['lg']);
    expect(insp.lessons[0]).toMatchObject({ lessonId: 'lg', title: 'Lesson lg', level: 'HSK 1' });
    // worked examples extracted from the teaching lesson's examples block
    expect(insp.workedExamples).toEqual([
      {
        lessonId: 'lg',
        lessonTitle: 'Lesson lg',
        hanzi: '今天更冷了。',
        pinyin: 'jīntiān gèng lěng le.',
        translation: 'Today is even colder.',
      },
    ]);
    // G-geng lists G-bi as related → it appears before same-category fillers
    expect(insp.relatedPatterns.some((p) => p.id === 'G-bi')).toBe(true);
    expect(insp.relatedPatterns.every((p) => p.id !== 'G-geng')).toBe(true);
    // prerequisite lesson relation touching the teaching lesson
    expect(insp.prerequisiteLessons).toEqual([
      {
        relation: 'prerequisite',
        otherLessonId: 'lg-pre',
        otherLessonTitle: 'Lesson lg-pre',
        teachingLessonId: 'lg',
      },
    ]);
  });

  it('resolves the pattern a pattern-STRING key refers to (dictionary ?grammar= deep links)', async () => {
    const insp = await grammarInspection('更 + adj / verb');
    expect(insp.matchedBy).toBe('pattern');
    expect(insp.pattern?.id).toBe('G-geng');
  });

  it('an unknown grammar key yields the honest none-state shape (no fabricated pattern)', async () => {
    const insp = await grammarInspection('zzz-not-a-grammar-key');
    expect(insp.matchedBy).toBe('none');
    expect(insp.pattern).toBeUndefined();
    expect(insp.lessons).toEqual([]);
    expect(insp.relatedPatterns).toEqual([]);
    expect(insp.prerequisiteLessons).toEqual([]);
    expect(insp.workedExamples).toEqual([]);
    // GrammarInspector still renders a "no pattern record" card for this shape
    // and lists lessons referencing the RAW key — none here:
    expect(insp.key).toBe('zzz-not-a-grammar-key');
  });

  it('still lists lessons that reference an unknown key by their grammarRefs', async () => {
    await db.lessons.put(makeLesson('lc', { vocab: ['学生'], grammarRefs: ['CUSTOM-STRUCT-X'] }));
    const insp = await grammarInspection('CUSTOM-STRUCT-X');
    expect(insp.matchedBy).toBe('none');
    expect(insp.pattern).toBeUndefined();
    expect(insp.lessons.map((l) => l.lessonId)).toEqual(['lc']);
  });
});

// ---------------------------------------------------------------------------
// Edge cases — empty database (day-1 world: pack present, nothing learned)
// ---------------------------------------------------------------------------

describe('inspections on an empty database', () => {
  beforeEach(async () => {
    // day-1: the dictionary pack exists, but no lessons/items/edges/relations
    await Promise.all([
      db.lessons.clear(),
      db.lessonRelations.clear(),
      db.knowledgeEdges.clear(),
      db.learnerItems.clear(),
      db.attempts.clear(),
      db.reviewCards.clear(),
    ]);
  });

  it('wordInspection returns the honest empty shape without crashing', async () => {
    const insp = await wordInspection('学生');
    expect(insp.word).toBe('学生');
    expect(insp.dict?.s).toBe('学生'); // the pack is present — the entry is real
    expect(insp.learnerItem).toBeUndefined();
    expect(insp.dimensionStates).toEqual([]);
    expect(insp.reviewTracks).toEqual([]);
    expect(insp.mistakes).toEqual([]);
    expect(insp.appearances.lessons).toEqual([]);
    expect(insp.appearances.notes).toEqual([]);
    expect(insp.appearances.attempts).toEqual([]);
    expect(insp.related.vocabulary.sharedCharacterLearnerWords).toEqual([]);
    expect(insp.collocations).toEqual([]);
  });

  it('grammarInspection on a known pattern finds the pattern but no teaching material, without crashing', async () => {
    const insp = await grammarInspection('G-geng');
    expect(insp.matchedBy).toBe('id');
    expect(insp.pattern?.id).toBe('G-geng');
    expect(insp.lessons).toEqual([]);
    expect(insp.workedExamples).toEqual([]);
    expect(insp.prerequisiteLessons).toEqual([]);
  });

  it('empty keys return the empty shapes without crashing', async () => {
    const word = await wordInspection('');
    expect(word.appearances.lessons).toEqual([]);
    expect(word.related.neighbors.edges).toEqual([]);
    const grammar = await grammarInspection('');
    expect(grammar.matchedBy).toBe('none');
    expect(grammar.pattern).toBeUndefined();
  });
});
