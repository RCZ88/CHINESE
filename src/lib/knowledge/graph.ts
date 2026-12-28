/**
 * HANZI LAB V4 — knowledge-graph queries (db v8 knowledgeEdges + on-the-fly
 * derivation from lessons).
 *
 * Read-only module over the knowledge layer:
 *   - neighbors(entity): the typed neighborhood — persisted knowledgeEdges in
 *     BOTH directions, plus lessons derived on the fly from their
 *     targetVocab/grammarRefs (a bounded full-table scan of db.lessons only
 *     when fewer than LESSON_SCAN_MAX rows exist; above that the derivation is
 *     skipped honestly instead of guessed).
 *   - appearancesOf(entity): where the entity lives — lessons, notes,
 *     passages, vocab groups and recent attempts (each bounded).
 *   - relatedVocabulary(word): constellation reuse (compounds of the shared
 *     characters) + learner-tracked words sharing a character.
 *   - graphSnapshot(entity, maxDepth, maxNodes): a small BFS subgraph for
 *     inspector panels.
 *
 * Everything bounded, everything honest: empty results are real answers, never
 * fabricated, and no function in this module throws to its caller.
 */
import { db } from '@/lib/db/db';
import { constellationFor, type ConstellationGroup } from '@/lib/dictionary/dictionary';
import type {
  AttemptRow,
  KnowledgeEdgeRow,
  KnowledgeEntityRef,
  LessonRow,
  LearnerState,
} from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Bounds (every scan in this module is capped)
// ---------------------------------------------------------------------------

/** Above this many lessons the on-the-fly derivation scans are skipped (index-only). */
export const LESSON_SCAN_MAX = 500;
/** Max edges returned per direction by neighbors(). */
const NEIGHBOR_EDGE_CAP = 120;
/** Max derived lesson links. */
const DERIVED_LESSON_CAP = 24;
/** Max appearances per category. */
const APPEARANCE_CAP = 10;
/** Max passages/notes scanned when looking for a key inside text. */
const TEXT_SCAN_CAP = 200;
/** Max attempts returned. */
const ATTEMPT_CAP = 50;
/** Max edges collected by graphSnapshot. */
const SNAPSHOT_EDGE_CAP = 160;

// ---------------------------------------------------------------------------
// neighbors
// ---------------------------------------------------------------------------

export type NeighborEdge = { direction: 'out' | 'in'; edge: KnowledgeEdgeRow };

export type DerivedLessonLink = {
  lessonId: string;
  title: string;
  /** how the lesson relates to the entity */
  relation: 'teaches' | 'uses';
};

export type NeighborResult = {
  entity: KnowledgeEntityRef;
  edges: NeighborEdge[];
  /**
   * Lessons that reference this entity (derived from their targetVocab /
   * grammarRefs). Undefined when the lessons table is too large to scan —
   * persisted knowledgeEdges remain the source of truth in that case.
   */
  derivedLessons?: DerivedLessonLink[];
};

/**
 * The typed neighborhood of an entity: persisted edges in both directions plus
 * (affordably) lessons whose content references the entity.
 */
export async function neighbors(entity: KnowledgeEntityRef): Promise<NeighborResult> {
  const [outEdges, inEdges] = await Promise.all([
    db.knowledgeEdges.where('[fromType+fromKey]').equals([entity.type, entity.key]).limit(NEIGHBOR_EDGE_CAP).toArray(),
    db.knowledgeEdges.where('[toType+toKey]').equals([entity.type, entity.key]).limit(NEIGHBOR_EDGE_CAP).toArray(),
  ]);
  const byCreation = (a: KnowledgeEdgeRow, b: KnowledgeEdgeRow) => a.createdAt - b.createdAt;
  const edges: NeighborEdge[] = [
    ...outEdges.sort(byCreation).map((edge) => ({ direction: 'out' as const, edge })),
    ...inEdges.sort(byCreation).map((edge) => ({ direction: 'in' as const, edge })),
  ];

  const result: NeighborResult = { entity, edges };

  if (entity.type === 'word' || entity.type === 'grammar' || entity.type === 'character') {
    const lessonCount = await db.lessons.count();
    if (lessonCount < LESSON_SCAN_MAX) {
      const lessons = await db.lessons.toArray();
      const derived: DerivedLessonLink[] = [];
      for (const lesson of lessons) {
        if (derived.length >= DERIVED_LESSON_CAP) break;
        if (entity.type === 'word') {
          if (lesson.targetVocab.some((v) => v.word === entity.key)) {
            derived.push({ lessonId: lesson.id, title: lesson.title, relation: 'teaches' });
          }
        } else if (entity.type === 'grammar') {
          if (lesson.grammarRefs.includes(entity.key)) {
            derived.push({ lessonId: lesson.id, title: lesson.title, relation: 'teaches' });
          }
        } else if (lesson.targetVocab.some((v) => v.word.includes(entity.key))) {
          derived.push({ lessonId: lesson.id, title: lesson.title, relation: 'uses' });
        }
      }
      result.derivedLessons = derived;
    }
    // lessonCount >= LESSON_SCAN_MAX → derivedLessons stays undefined (honest skip)
  }

  return result;
}

// ---------------------------------------------------------------------------
// appearancesOf
// ---------------------------------------------------------------------------

export type AppearanceLessons = { lessonId: string; title: string; level: string; kind?: string };

export type Appearances = {
  entity: KnowledgeEntityRef;
  lessons: AppearanceLessons[];
  notes: { noteId: string; title: string; snippet: string }[];
  passages: { passageId: string; title: string; snippet: string }[];
  vocabGroups: { groupId: string; name: string; personalNote?: string }[];
  attempts: {
    id: string;
    ts: number;
    dimension: string;
    correct: boolean;
    response: string;
    expected: string;
  }[];
  /** true when the lessons table was too large to scan — lesson appearances then
   *  come from persisted knowledgeEdges only (which may lag the content). */
  lessonScanSkipped?: boolean;
};

function snippetAround(text: string, key: string, span = 30): string {
  const at = text.indexOf(key);
  if (at < 0) return text.slice(0, span * 2);
  const start = Math.max(0, at - span);
  const end = Math.min(text.length, at + key.length + span);
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

/** Lessons whose grammarRefs include the key. */
async function lessonsReferencingGrammar(key: string): Promise<AppearanceLessons[]> {
  const out: AppearanceLessons[] = [];
  const lessonCount = await db.lessons.count();
  if (lessonCount < LESSON_SCAN_MAX) {
    const lessons = await db.lessons.toArray();
    for (const lesson of lessons) {
      if (out.length >= APPEARANCE_CAP) break;
      if (lesson.grammarRefs.includes(key)) {
        out.push({ lessonId: lesson.id, title: lesson.title, level: lesson.level, kind: lesson.kind });
      }
    }
    return out;
  }
  // too many lessons: fall back to persisted edges (lesson —teaches→ grammar)
  const edges = await db.knowledgeEdges.where('[toType+toKey]').equals(['grammar', key]).toArray();
  const lessonIds = new Set(edges.filter((e) => e.fromType === 'lesson').map((e) => e.fromKey));
  const rows = await db.lessons.bulkGet([...lessonIds].slice(0, APPEARANCE_CAP));
  for (const row of rows) {
    if (row) out.push({ lessonId: row.id, title: row.title, level: row.level, kind: row.kind });
  }
  return out;
}

/** Lessons whose targetVocab / grammarRefs reference the entity (word/grammar). */
async function lessonsReferencing(entity: KnowledgeEntityRef): Promise<{ lessons: AppearanceLessons[]; skipped: boolean }> {
  if (entity.type === 'grammar') {
    return { lessons: await lessonsReferencingGrammar(entity.key), skipped: false };
  }
  const lessonCount = await db.lessons.count();
  if (lessonCount >= LESSON_SCAN_MAX) {
    // index-only fallback: persisted teaches/appears-in/uses/explains edges
    const out: AppearanceLessons[] = [];
    const edges = await db.knowledgeEdges.where('[toType+toKey]').equals([entity.type, entity.key]).toArray();
    const lessonIds = new Set(
      edges.filter((e) => e.fromType === 'lesson' && ['teaches', 'uses', 'appears-in', 'explains', 'example-of'].includes(e.relation)).map((e) => e.fromKey),
    );
    const rows = await db.lessons.bulkGet([...lessonIds].slice(0, APPEARANCE_CAP));
    for (const row of rows) {
      if (row) out.push({ lessonId: row.id, title: row.title, level: row.level, kind: row.kind });
    }
    return { lessons: out, skipped: true };
  }
  const lessons = await db.lessons.toArray();
  const out: AppearanceLessons[] = [];
  for (const lesson of lessons) {
    if (out.length >= APPEARANCE_CAP) break;
    const matches =
      entity.type === 'word'
        ? lesson.targetVocab.some((v) => v.word === entity.key)
        : entity.type === 'character'
          ? lesson.targetVocab.some((v) => v.word.includes(entity.key))
          : false;
    if (matches) out.push({ lessonId: lesson.id, title: lesson.title, level: lesson.level, kind: lesson.kind });
  }
  return { lessons: out, skipped: false };
}

/** Vocab groups containing the entity as an item (structure == grammar). */
async function vocabGroupAppearances(entity: KnowledgeEntityRef): Promise<Appearances['vocabGroups']> {
  const groups = await db.vocabGroups.toArray();
  const entityType = entity.type === 'grammar' ? 'structure' : entity.type;
  const out: Appearances['vocabGroups'] = [];
  for (const group of groups) {
    if (out.length >= APPEARANCE_CAP + 2) break;
    for (const item of group.items) {
      if (item.entityType === entityType && item.key === entity.key) {
        out.push({ groupId: group.id, name: group.name, personalNote: item.personalNote });
        break;
      }
    }
  }
  return out.slice(0, APPEARANCE_CAP);
}

/** Attempts linked to the entity's learner item (bounded, most recent first). */
async function attemptAppearances(entity: KnowledgeEntityRef): Promise<AttemptRow[]> {
  const type = entity.type === 'grammar' ? 'grammar' : entity.type === 'word' ? 'word' : 'character';
  const item = await db.learnerItems.where('[type+key]').equals([type, entity.key]).first();
  if (!item) return [];
  const rows = await db.attempts.where('itemId').equals(item.id).toArray();
  return rows.sort((a, b) => b.ts - a.ts).slice(0, ATTEMPT_CAP);
}

/**
 * Where an entity appears across the app: lessons (targetVocab/grammarRefs),
 * notes and passages (text contains the key — word/character entities only),
 * curated vocab groups, and recent attempts. All bounded, never fabricated.
 */
export async function appearancesOf(entity: KnowledgeEntityRef): Promise<Appearances> {
  const result: Appearances = {
    entity,
    lessons: [],
    notes: [],
    passages: [],
    vocabGroups: [],
    attempts: [],
  };

  try {
    const lessonHit = await lessonsReferencing(entity);
    result.lessons = lessonHit.lessons;
    result.lessonScanSkipped = lessonHit.skipped || undefined;
  } catch {
    // honest empty — lessons stay []
  }

  // text-bearing appearances only make sense for hanzi keys
  if (entity.type === 'word' || entity.type === 'character') {
    try {
      const passageCount = await db.passages.count();
      const passages =
        passageCount > TEXT_SCAN_CAP
          ? await db.passages.orderBy('createdAt').reverse().limit(TEXT_SCAN_CAP).toArray()
          : await db.passages.toArray();
      for (const p of passages) {
        if (result.passages.length >= APPEARANCE_CAP) break;
        if (p.text.includes(entity.key)) {
          result.passages.push({ passageId: p.id, title: p.title, snippet: snippetAround(p.text, entity.key) });
        }
      }
    } catch {
      // honest empty
    }
    try {
      const noteCount = await db.notes.count();
      const notes =
        noteCount > TEXT_SCAN_CAP
          ? await db.notes.orderBy('updatedAt').reverse().limit(TEXT_SCAN_CAP).toArray()
          : await db.notes.toArray();
      for (const n of notes) {
        if (result.notes.length >= APPEARANCE_CAP) break;
        if (n.body.includes(entity.key)) {
          result.notes.push({ noteId: n.id, title: n.title, snippet: snippetAround(n.body, entity.key) });
        }
      }
    } catch {
      // honest empty
    }
  }

  try {
    result.vocabGroups = await vocabGroupAppearances(entity);
  } catch {
    // honest empty
  }

  try {
    const attempts = await attemptAppearances(entity);
    result.attempts = attempts.map((a) => ({
      id: a.id,
      ts: a.ts,
      dimension: a.dimension,
      correct: a.correct,
      response: a.response,
      expected: a.expected,
    }));
  } catch {
    // honest empty
  }

  return result;
}

// ---------------------------------------------------------------------------
// relatedVocabulary
// ---------------------------------------------------------------------------

export type RelatedVocabulary = {
  word: string;
  /** character-constellation groups of the word's leading characters (≤ 2 chars) */
  constellation: ConstellationGroup[];
  /** learner-tracked words sharing at least one character */
  sharedCharacterLearnerWords: { word: string; state?: LearnerState; hsk?: number }[];
};

/**
 * Vocabulary related to a word: dictionary compounds sharing its characters
 * (constellationFor reuse) plus words the learner already tracks that share a
 * character. The word itself is excluded from both lists.
 */
export async function relatedVocabulary(word: string): Promise<RelatedVocabulary> {
  const result: RelatedVocabulary = { word, constellation: [], sharedCharacterLearnerWords: [] };
  if (!word) return result;

  try {
    const chars = [...new Set([...word])].filter((c) => /[\u4e00-\u9fff]/.test(c)).slice(0, 2);
    for (const ch of chars) {
      if (result.constellation.length >= 4) break;
      const groups = await constellationFor(ch, 8);
      for (const group of groups) {
        if (result.constellation.length >= 4) break;
        const filtered = {
          ...group,
          words: group.words.filter((w) => w.s !== word).slice(0, 8),
          ...(group.partners
            ? {
                partners: new Map(
                  [...group.partners.entries()].filter(([w]) => w !== word).slice(0, 8),
                ),
              }
            : {}),
        };
        if (filtered.words.length) result.constellation.push(filtered);
      }
    }
  } catch {
    // honest empty constellation
  }

  try {
    const items = await db.learnerItems.where('type').equals('word').toArray();
    const out: RelatedVocabulary['sharedCharacterLearnerWords'] = [];
    for (const item of items) {
      if (out.length >= 12) break;
      if (item.key === word) continue;
      if ([...item.key].some((c) => word.includes(c))) {
        out.push({ word: item.key, state: item.dimensions.overall?.state, hsk: item.hsk });
      }
    }
    result.sharedCharacterLearnerWords = out;
  } catch {
    // honest empty
  }

  return result;
}

// ---------------------------------------------------------------------------
// graphSnapshot — small BFS subgraph for inspector panels
// ---------------------------------------------------------------------------

export type GraphSnapshotNode = KnowledgeEntityRef & { depth: number };

export type GraphSnapshot = {
  root: KnowledgeEntityRef;
  nodes: GraphSnapshotNode[];
  edges: KnowledgeEdgeRow[];
  /** true when maxNodes cut the traversal short */
  truncated: boolean;
};

function nodeKey(n: KnowledgeEntityRef): string {
  return `${n.type}:${n.key}`;
}

/**
 * A bounded breadth-first subgraph around an entity (persisted edges only).
 * maxDepth is clamped to [1, 3]; maxNodes to [1, 120].
 */
export async function graphSnapshot(
  entity: KnowledgeEntityRef,
  maxDepth = 2,
  maxNodes = 40,
): Promise<GraphSnapshot> {
  const depth = Math.max(1, Math.min(3, Math.floor(maxDepth)));
  const cap = Math.max(1, Math.min(120, Math.floor(maxNodes)));
  const snapshot: GraphSnapshot = { root: entity, nodes: [{ ...entity, depth: 0 }], edges: [], truncated: false };

  const seen = new Set<string>([nodeKey(entity)]);
  let frontier: KnowledgeEntityRef[] = [entity];

  for (let level = 1; level <= depth && frontier.length; level++) {
    const next: KnowledgeEntityRef[] = [];
    for (const node of frontier) {
      const [outEdges, inEdges] = await Promise.all([
        db.knowledgeEdges.where('[fromType+fromKey]').equals([node.type, node.key]).limit(40).toArray(),
        db.knowledgeEdges.where('[toType+toKey]').equals([node.type, node.key]).limit(40).toArray(),
      ]);
      for (const edge of [...outEdges, ...inEdges]) {
        if (snapshot.edges.length >= SNAPSHOT_EDGE_CAP) {
          snapshot.truncated = true;
          break;
        }
        // the same logical edge can surface from both queries — dedupe by row id
        if (!snapshot.edges.some((e) => e.id === edge.id)) snapshot.edges.push(edge);
        const neighbor: KnowledgeEntityRef =
          edge.fromType === node.type && edge.fromKey === node.key
            ? { type: edge.toType, key: edge.toKey }
            : { type: edge.fromType, key: edge.fromKey };
        const key = nodeKey(neighbor);
        if (!seen.has(key)) {
          seen.add(key);
          snapshot.nodes.push({ ...neighbor, depth: level });
          if (snapshot.nodes.length >= cap) {
            snapshot.truncated = true;
            next.length = 0;
            return snapshot;
          }
          if (level < depth) next.push(neighbor);
        }
      }
      if (snapshot.truncated && snapshot.nodes.length >= cap) break;
    }
    frontier = next;
  }

  return snapshot;
}

// ---------------------------------------------------------------------------
// shared internal helper (used by inspect.ts)
// ---------------------------------------------------------------------------

/** Lessons teaching/referencing an entity, for inspection panels. */
export async function lessonsMentioning(entity: KnowledgeEntityRef): Promise<LessonRow[]> {
  const appearances = await lessonsReferencing(entity);
  const ids = appearances.lessons.map((l) => l.lessonId);
  if (!ids.length) return [];
  const rows = await db.lessons.bulkGet(ids);
  return rows.filter((r): r is LessonRow => Boolean(r));
}
