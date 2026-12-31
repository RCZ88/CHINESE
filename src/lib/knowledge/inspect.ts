/**
 * HANZI LAB V4 — knowledge inspections (the data spine of the inspector panels).
 *
 * wordInspection(word) — assembles EVERYTHING known about one word:
 *   dictionary entry + examples + learner item (per-dimension states) + review
 *   tracks + recent wrong attempts + appearances + graph neighbors + related
 *   vocabulary + saved AI enrichment (+ collocations from it).
 * charInspection(char) — charMeta, stroke-graphics existence, character family
 *   (constellation), appearances, learner state and edges.
 * grammarInspection(key) — the matching GRAMMAR_PATTERNS entry, lessons
 *   teaching it, related patterns, prerequisite lesson relations, and worked
 *   examples extracted from those lessons.
 *
 * Every section is individually try/catch'd: a missing collection yields an
 * honest empty value; NO function here ever throws to its caller.
 */
import { db } from '@/lib/db/db';
import { constellationFor, getExamples, lookupCharMeta, lookupWord, type ConstellationGroup } from '@/lib/dictionary/dictionary';
import { getItem } from '@/lib/learner/model';
import { tracksOfItem } from '@/lib/fsrs/fsrs';
import { GRAMMAR_PATTERNS } from '@/lib/curriculum/pedagogy';
import {
  appearancesOf,
  neighbors,
  relatedVocabulary,
  type Appearances,
  type NeighborResult,
  type RelatedVocabulary,
} from '@/lib/knowledge/graph';
import type {
  AiEnrichmentRow,
  CharacterMeta,
  Dimension,
  DictionaryWord,
  ExamplePair,
  GrammarPatternInfo,
  LearnerItem,
  LearnerState,
  Track,
} from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Bounds
// ---------------------------------------------------------------------------

const EXAMPLE_CAP = 8;
const MISTAKE_CAP = 10;
const LESSON_CAP = 12;
const WORKED_EXAMPLE_CAP = 8;
const RELATED_PATTERN_CAP = 6;
const PREREQ_CAP = 12;

/** Run a section, fall back honestly — the inspector never throws. */
async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// wordInspection
// ---------------------------------------------------------------------------

export type DimensionStateView = { dimension: Dimension; state: LearnerState; updatedAt: number };

export type MistakeView = {
  id: string;
  ts: number;
  dimension: Dimension;
  exerciseId?: string;
  response: string;
  expected: string;
};

export type WordInspection = {
  word: string;
  /** CC-CEDICT entry (undefined = not in the dictionary — stated, not faked) */
  dict?: DictionaryWord;
  /** Tatoeba example pairs */
  examples: ExamplePair[];
  /** the learner-model item for this word, when tracked */
  learnerItem?: LearnerItem;
  /** per-dimension learner states (sparse — only evidenced dimensions) */
  dimensionStates: DimensionStateView[];
  /** FSRS tracks that exist for this item */
  reviewTracks: Track[];
  /** recent wrong attempts on this item */
  mistakes: MistakeView[];
  /** where the word appears across the app */
  appearances: Appearances;
  related: {
    neighbors: NeighborResult;
    vocabulary: RelatedVocabulary;
  };
  /** saved AI enrichment, when one exists */
  enrichment?: AiEnrichmentRow;
  /** collocations — from the AI enrichment payload when present, else empty */
  collocations: string[];
};

export async function wordInspection(word: string): Promise<WordInspection> {
  const empty: WordInspection = {
    word,
    examples: [],
    dimensionStates: [],
    reviewTracks: [],
    mistakes: [],
    appearances: {
      entity: { type: 'word', key: word },
      lessons: [],
      notes: [],
      passages: [],
      vocabGroups: [],
      attempts: [],
    },
    related: {
      neighbors: { entity: { type: 'word', key: word }, edges: [] },
      vocabulary: { word, constellation: [], sharedCharacterLearnerWords: [] },
    },
    collocations: [],
  };
  if (!word) return empty;

  const dict = await safe(() => lookupWord(word), undefined);
  const examples = await safe(() => getExamples(word).then((pairs) => pairs.slice(0, EXAMPLE_CAP)), [] as ExamplePair[]);
  const learnerItem = await safe(() => getItem('word', word), undefined);

  const dimensionStates: DimensionStateView[] = [];
  if (learnerItem) {
    for (const [dimension, rec] of Object.entries(learnerItem.dimensions)) {
      dimensionStates.push({ dimension: dimension as Dimension, state: rec.state, updatedAt: rec.updatedAt });
    }
  }

  const reviewTracks = await safe(
    () => (learnerItem ? tracksOfItem(learnerItem.id) : Promise.resolve([] as Track[])),
    [] as Track[],
  );

  const mistakes = learnerItem
    ? await safe(
        () =>
          db.attempts
            .where('itemId')
            .equals(learnerItem.id)
            .toArray()
            .then((rows) =>
              rows
                .filter((a) => !a.correct)
                .sort((a, b) => b.ts - a.ts)
                .slice(0, MISTAKE_CAP)
                .map(
                  (a): MistakeView => ({
                    id: a.id,
                    ts: a.ts,
                    dimension: a.dimension,
                    exerciseId: a.exerciseId,
                    response: a.response,
                    expected: a.expected,
                  }),
                ),
            ),
        [] as MistakeView[],
      )
    : [];

  const appearances = await safe(() => appearancesOf({ type: 'word', key: word }), empty.appearances);
  const [graphNeighbors, vocabulary] = await Promise.all([
    safe(() => neighbors({ type: 'word', key: word }), empty.related.neighbors),
    safe(() => relatedVocabulary(word), empty.related.vocabulary),
  ]);
  const enrichment = await safe(
    () => db.aiEnrichments.where('[targetType+targetKey]').equals(['word', word]).first(),
    undefined,
  );

  return {
    word,
    dict,
    examples,
    learnerItem,
    dimensionStates,
    reviewTracks,
    mistakes,
    appearances,
    related: { neighbors: graphNeighbors, vocabulary },
    enrichment,
    collocations: enrichment?.payload.collocations ?? [],
  };
}

// ---------------------------------------------------------------------------
// charInspection
// ---------------------------------------------------------------------------

export type CharInspection = {
  char: string;
  /** character metadata pack entry (radical / decomposition / strokes) */
  charMeta?: CharacterMeta;
  /** does db.charGraphics hold stroke data for this glyph? */
  hasGraphics: boolean;
  /** character family: compounds sharing this character */
  family: ConstellationGroup[];
  appearances: Appearances;
  learnerItem?: LearnerItem;
  /** knowledge-graph neighborhood (both directions) */
  edges: NeighborResult;
};

export async function charInspection(char: string): Promise<CharInspection> {
  const empty: CharInspection = {
    char,
    hasGraphics: false,
    family: [],
    appearances: {
      entity: { type: 'character', key: char },
      lessons: [],
      notes: [],
      passages: [],
      vocabGroups: [],
      attempts: [],
    },
    edges: { entity: { type: 'character', key: char }, edges: [] },
  };
  if (!char) return empty;

  const charMeta = await safe(() => lookupCharMeta(char), undefined);
  const hasGraphics = await safe(
    () => db.charGraphics.get(char).then((row) => Boolean(row)),
    false,
  );
  const family = await safe(
    () => constellationFor(char, 10).then((groups) => groups.filter((g) => g.words.length > 0)),
    [] as ConstellationGroup[],
  );
  const appearances = await safe(() => appearancesOf({ type: 'character', key: char }), empty.appearances);
  const learnerItem = await safe(() => getItem('character', char), undefined);
  const edges = await safe(() => neighbors({ type: 'character', key: char }), empty.edges);

  return { char, charMeta, hasGraphics, family, appearances, learnerItem, edges };
}

// ---------------------------------------------------------------------------
// grammarInspection
// ---------------------------------------------------------------------------

function normalizeKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ').trim();
}

/** Find a GRAMMAR_PATTERNS entry by id, exact pattern, then fuzzy token match. */
function findGrammarPattern(key: string): { pattern?: GrammarPatternInfo; matchedBy: 'id' | 'pattern' | 'fuzzy' | 'none' } {
  const exact = GRAMMAR_PATTERNS.find((p) => p.id === key);
  if (exact) return { pattern: exact, matchedBy: 'id' };
  const byPattern = GRAMMAR_PATTERNS.find((p) => p.pattern === key);
  if (byPattern) return { pattern: byPattern, matchedBy: 'pattern' };
  const keyTokens = new Set(normalizeKey(key).split(/\s+/).filter(Boolean));
  if (keyTokens.size) {
    const fuzzy = GRAMMAR_PATTERNS.find((p) => {
      const tokens = normalizeKey(`${p.id} ${p.category} ${p.pattern}`).split(/\s+/).filter(Boolean);
      return tokens.some((t) => t.length >= 3 && keyTokens.has(t));
    });
    if (fuzzy) return { pattern: fuzzy, matchedBy: 'fuzzy' };
  }
  return { matchedBy: 'none' };
}

export type GrammarInspection = {
  key: string;
  /** the matched pedagogy-module pattern, when one exists */
  pattern?: GrammarPatternInfo;
  /** how the key resolved: exact id / exact pattern string / fuzzy / nothing */
  matchedBy: 'id' | 'pattern' | 'fuzzy' | 'none';
  /** lessons whose grammarRefs mention this key (or the matched pattern) */
  lessons: { lessonId: string; title: string; level: string; kind?: string }[];
  /** other patterns related by tags/structure (related list first, then category) */
  relatedPatterns: GrammarPatternInfo[];
  /** prerequisite lesson relations touching the teaching lessons */
  prerequisiteLessons: {
    relation: string;
    otherLessonId: string;
    otherLessonTitle: string;
    teachingLessonId: string;
  }[];
  /** examples/dialogue blocks extracted from the teaching lessons (bounded) */
  workedExamples: {
    lessonId: string;
    lessonTitle: string;
    hanzi: string;
    pinyin: string;
    translation: string;
  }[];
};

export async function grammarInspection(key: string): Promise<GrammarInspection> {
  const { pattern, matchedBy } = findGrammarPattern(key);
  const result: GrammarInspection = {
    key,
    pattern,
    matchedBy,
    lessons: [],
    relatedPatterns: [],
    prerequisiteLessons: [],
    workedExamples: [],
  };
  if (!key) return result;

  // aliases: the raw key plus the matched pattern's id/pattern strings
  const aliases = new Set<string>([key]);
  if (pattern) {
    aliases.add(pattern.id);
    aliases.add(pattern.pattern);
  }

  try {
    const lessonCount = await db.lessons.count();
    const candidates =
      lessonCount < 500
        ? await db.lessons.toArray()
        : (await db.lessons.orderBy('createdAt').reverse().limit(200).toArray());
    const teaching = candidates
      .filter((lesson) => lesson.grammarRefs.some((g) => aliases.has(g)))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, LESSON_CAP);
    result.lessons = teaching.map((l) => ({
      lessonId: l.id,
      title: l.title,
      level: l.level,
      kind: l.kind,
    }));

    // related patterns: related-list first, then same category
    if (pattern) {
      const relatedIds = new Set(pattern.related ?? []);
      const byCategory = GRAMMAR_PATTERNS.filter((p) => p.id !== pattern.id && p.category === pattern.category);
      const explicit = GRAMMAR_PATTERNS.filter((p) => p.id !== pattern.id && relatedIds.has(p.id));
      const seen = new Set<string>();
      for (const p of [...explicit, ...byCategory]) {
        if (result.relatedPatterns.length >= RELATED_PATTERN_CAP) break;
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        result.relatedPatterns.push(p);
      }
    }

    // prerequisite lesson relations around the teaching lessons
    const teachingIds = new Set(teaching.map((l) => l.id));
    const relations = await db.lessonRelations.toArray();
    const lessonTitles = new Map(candidates.map((l) => [l.id, l.title] as const));
    for (const rel of relations) {
      if (result.prerequisiteLessons.length >= PREREQ_CAP) break;
      const isPrereq = (rel.relation === 'prerequisite' || rel.relation === 'builds-on') && teachingIds.has(rel.toLessonId);
      const isContinuation = rel.relation === 'continues' && teachingIds.has(rel.fromLessonId);
      if (!isPrereq && !isContinuation) continue;
      const otherLessonId = isPrereq ? rel.fromLessonId : rel.toLessonId;
      result.prerequisiteLessons.push({
        relation: rel.relation,
        otherLessonId,
        otherLessonTitle: lessonTitles.get(otherLessonId) ?? otherLessonId,
        teachingLessonId: isPrereq ? rel.toLessonId : rel.fromLessonId,
      });
    }

    // worked examples: examples + dialogue blocks from the teaching lessons
    for (const lesson of teaching) {
      if (result.workedExamples.length >= WORKED_EXAMPLE_CAP) break;
      for (const block of lesson.blocks) {
        if (result.workedExamples.length >= WORKED_EXAMPLE_CAP) break;
        if (block.type === 'examples') {
          for (const item of block.items) {
            if (result.workedExamples.length >= WORKED_EXAMPLE_CAP) break;
            result.workedExamples.push({
              lessonId: lesson.id,
              lessonTitle: lesson.title,
              hanzi: item.hanzi,
              pinyin: item.pinyin,
              translation: item.translation,
            });
          }
        } else if (block.type === 'dialogue') {
          for (const line of block.lines) {
            if (result.workedExamples.length >= WORKED_EXAMPLE_CAP) break;
            result.workedExamples.push({
              lessonId: lesson.id,
              lessonTitle: lesson.title,
              hanzi: line.hanzi,
              pinyin: line.pinyin,
              translation: line.translation,
            });
          }
        }
      }
    }
  } catch {
    // honest empty — lessons/relations sections stay []
  }

  return result;
}
