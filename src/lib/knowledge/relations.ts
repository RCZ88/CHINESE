/**
 * HANZI LAB V4 — knowledge-graph relations + persistent lesson relations (db v8).
 *
 * This module owns the TYPED knowledge layer:
 *   - KNOWN_EDGE_RELATIONS: the registry of entity-to-entity edge relations
 *     (relation → {label, fromTypes, toTypes, description}). `KnowledgeEdgeRow.relation`
 *     is an open string on the row, but writers validate against this registry so
 *     the graph stays typed and traversable.
 *   - lesson-to-lesson relations (db.lessonRelations): addLessonRelation /
 *     removeLessonRelation / relationsOf(lessonId) — both directions, typed via
 *     LessonRelationType (domain contract).
 *   - linkLessonContent(lessonRow): derives origin 'system' knowledge edges from a
 *     stored lesson's own content —
 *         lesson —teaches→ word        (one per targetVocab word)
 *         lesson —teaches→ grammar     (one per grammarRefs entry)
 *         word —decomposes-into→ char  (each unique character of each vocab word)
 *     IDEMPOTENT: an identical edge (same from/to/relation) is skipped, queried via
 *     the [fromType+fromKey] index and filtered — never bulk-duplicated.
 *
 * Never destructive: this module only adds rows; removal happens only through the
 * explicit remove* functions.
 */
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import type {
  KnowledgeEntityRef,
  KnowledgeEntityType,
  KnowledgeEdgeRow,
  LessonRelationRow,
  LessonRelationType,
  LessonRow,
} from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Registry of known entity-to-entity edge relations
// ---------------------------------------------------------------------------

export type EdgeRelationSpec = {
  /** short human label, e.g. "teaches" */
  label: string;
  /** entity types allowed on the from side */
  fromTypes: KnowledgeEntityType[];
  /** entity types allowed on the to side */
  toTypes: KnowledgeEntityType[];
  /** what the relation means (inspector tooltip / prompt vocabulary) */
  description: string;
};

const ALL_TYPES: KnowledgeEntityType[] = ['character', 'word', 'grammar', 'lesson', 'chapter', 'section'];

/**
 * The known relation registry. Keys are the `relation` strings stored on
 * KnowledgeEdgeRow rows. New relations are added here FIRST — writers reject
 * anything outside the registry.
 */
export const KNOWN_EDGE_RELATIONS: Record<string, EdgeRelationSpec> = {
  teaches: {
    label: 'teaches',
    fromTypes: ['lesson', 'chapter', 'section'],
    toTypes: ['word', 'grammar', 'character'],
    description: 'The source teaching unit explicitly teaches the target entity.',
  },
  uses: {
    label: 'uses',
    fromTypes: ['lesson', 'chapter', 'section', 'grammar'],
    toTypes: ['word', 'character', 'grammar'],
    description: 'The source relies on / exercises the target entity without teaching it as new.',
  },
  'appears-in': {
    label: 'appears in',
    fromTypes: ['word', 'character', 'grammar'],
    toTypes: ['lesson', 'chapter', 'section'],
    description: 'The source entity occurs inside the target teaching unit.',
  },
  'contrasts-with': {
    label: 'contrasts with',
    fromTypes: ['word', 'character', 'grammar'],
    toTypes: ['word', 'character', 'grammar'],
    description: 'Near-miss pair learners confuse; the inspector shows both sides together.',
  },
  'decomposes-into': {
    label: 'decomposes into',
    fromTypes: ['word', 'character'],
    toTypes: ['character'],
    description: 'Character composition: the source contains the target character as a component.',
  },
  collocates: {
    label: 'collocates with',
    fromTypes: ['word'],
    toTypes: ['word'],
    description: 'The two words naturally co-occur (collocation partners).',
  },
  prerequisite: {
    label: 'prerequisite for',
    fromTypes: ['lesson', 'chapter', 'word', 'grammar'],
    toTypes: ['lesson', 'chapter', 'word', 'grammar'],
    description: 'The target should be learned before the source is attempted.',
  },
  'builds-on': {
    label: 'builds on',
    fromTypes: ['lesson', 'chapter', 'word', 'grammar'],
    toTypes: ['lesson', 'chapter', 'word', 'grammar'],
    description: 'The source extends material introduced by the target.',
  },
  continues: {
    label: 'continues',
    fromTypes: ['lesson', 'chapter'],
    toTypes: ['lesson', 'chapter'],
    description: 'The source is a direct continuation of the target (same thread).',
  },
  explains: {
    label: 'explains',
    fromTypes: ['lesson', 'chapter', 'section'],
    toTypes: ['word', 'grammar', 'character'],
    description: 'The source unit is centered on explaining the target entity.',
  },
  'related-to': {
    label: 'related to',
    fromTypes: ALL_TYPES,
    toTypes: ALL_TYPES,
    description: 'Generic associative link — weakest relation, kept for open exploration.',
  },
  'example-of': {
    label: 'example of',
    fromTypes: ['lesson', 'word'],
    toTypes: ['grammar', 'word'],
    description: 'The source is a concrete example illustrating the target.',
  },
  'review-of': {
    label: 'review of',
    fromTypes: ['lesson', 'chapter'],
    toTypes: ['lesson', 'chapter', 'word', 'grammar'],
    description: 'The source revisits (rather than re-teaches) the target material.',
  },
};

/** Is this relation string in the registry? */
export function edgeRelationKnown(relation: string): boolean {
  return Object.prototype.hasOwnProperty.call(KNOWN_EDGE_RELATIONS, relation);
}

/** Do the endpoints' types satisfy the registry spec for this relation? */
export function edgeRelationAllowed(from: KnowledgeEntityType, to: KnowledgeEntityType, relation: string): boolean {
  const spec = KNOWN_EDGE_RELATIONS[relation];
  if (!spec) return false;
  return spec.fromTypes.includes(from) && spec.toTypes.includes(to);
}

// ---------------------------------------------------------------------------
// Knowledge-edge CRUD (db.knowledgeEdges)
// ---------------------------------------------------------------------------

export type AddKnowledgeEdgeInput = {
  from: KnowledgeEntityRef;
  to: KnowledgeEntityRef;
  relation: string;
  note?: string;
  origin: 'ai' | 'manual' | 'system';
};

export type AddKnowledgeEdgeOutcome =
  | { ok: true; edge: KnowledgeEdgeRow; created: boolean }
  | { ok: false; issues: string[] };

/** Key used for identity comparisons (from + relation + to — origin-independent). */
function edgeIdentity(e: Pick<KnowledgeEdgeRow, 'fromType' | 'fromKey' | 'relation' | 'toType' | 'toKey'>): string {
  return `${e.fromType}:${e.fromKey}|${e.relation}|${e.toType}:${e.toKey}`;
}

async function existingEdgesFrom(fromType: KnowledgeEntityType, fromKey: string): Promise<KnowledgeEdgeRow[]> {
  return db.knowledgeEdges.where('[fromType+fromKey]').equals([fromType, fromKey]).toArray();
}

/**
 * Add a knowledge-graph edge. Validates against KNOWN_EDGE_RELATIONS (unknown
 * relation or type-incompatible endpoints → honest failure, nothing written).
 * An identical edge (same from/to/relation) already present → returned as-is
 * with created:false — the graph never accumulates duplicate edges.
 */
export async function addKnowledgeEdge(input: AddKnowledgeEdgeInput): Promise<AddKnowledgeEdgeOutcome> {
  const { from, to, relation } = input;
  if (!from.key || !to.key) return { ok: false, issues: ['Edge endpoints need non-empty keys.'] };
  if (from.type === to.type && from.key === to.key) {
    return { ok: false, issues: ['An entity cannot relate to itself.'] };
  }
  if (!edgeRelationKnown(relation)) {
    return {
      ok: false,
      issues: [`Unknown relation “${relation}” — add it to KNOWN_EDGE_RELATIONS first.`],
    };
  }
  if (!edgeRelationAllowed(from.type, to.type, relation)) {
    const spec = KNOWN_EDGE_RELATIONS[relation];
    return {
      ok: false,
      issues: [
        `“${relation}” cannot connect ${from.type} → ${to.type} (allowed: ${spec.fromTypes.join('|')} → ${spec.toTypes.join('|')}).`,
      ],
    };
  }
  const existing = await existingEdgesFrom(from.type, from.key);
  const id = edgeIdentity({ fromType: from.type, fromKey: from.key, relation, toType: to.type, toKey: to.key });
  const duplicate = existing.find((e) => edgeIdentity(e) === id);
  if (duplicate) return { ok: true, edge: duplicate, created: false };
  const edge: KnowledgeEdgeRow = {
    id: ulid(),
    fromType: from.type,
    fromKey: from.key,
    toType: to.type,
    toKey: to.key,
    relation,
    note: input.note,
    origin: input.origin,
    createdAt: Date.now(),
  };
  await db.knowledgeEdges.put(edge);
  return { ok: true, edge, created: true };
}

/** Remove one edge by row id. */
export async function removeKnowledgeEdge(id: string): Promise<void> {
  await db.knowledgeEdges.delete(id);
}

// ---------------------------------------------------------------------------
// Lesson-to-lesson relations (db.lessonRelations)
// ---------------------------------------------------------------------------

export type AddLessonRelationInput = {
  fromLessonId: string;
  toLessonId: string;
  relation: LessonRelationType;
  note?: string;
  origin?: 'ai' | 'manual' | 'system';
};

/**
 * Add a persistent lesson-to-lesson relation. Idempotent per (from, to, relation):
 * re-adding an identical relation returns the stored row instead of duplicating.
 * A lesson cannot relate to itself.
 */
export async function addLessonRelation(input: AddLessonRelationInput): Promise<LessonRelationRow> {
  const { fromLessonId, toLessonId, relation } = input;
  if (fromLessonId === toLessonId) {
    throw new Error('A lesson cannot have a relation to itself.');
  }
  const existing = await db.lessonRelations
    .where('[fromLessonId+relation]')
    .equals([fromLessonId, relation])
    .toArray();
  const duplicate = existing.find((e) => e.toLessonId === toLessonId);
  if (duplicate) return duplicate;
  const row: LessonRelationRow = {
    id: ulid(),
    fromLessonId,
    toLessonId,
    relation,
    note: input.note,
    origin: input.origin ?? 'manual',
    createdAt: Date.now(),
  };
  await db.lessonRelations.put(row);
  return row;
}

/** Remove one lesson relation by row id. */
export async function removeLessonRelation(id: string): Promise<void> {
  await db.lessonRelations.delete(id);
}

/** Both directions of lesson relation for one lesson, most recent last. */
export async function relationsOf(lessonId: string): Promise<{
  outgoing: LessonRelationRow[];
  incoming: LessonRelationRow[];
}> {
  const [outgoing, incoming] = await Promise.all([
    db.lessonRelations.where('fromLessonId').equals(lessonId).toArray(),
    db.lessonRelations.where('toLessonId').equals(lessonId).toArray(),
  ]);
  const byCreation = (a: LessonRelationRow, b: LessonRelationRow) => a.createdAt - b.createdAt;
  return { outgoing: outgoing.sort(byCreation), incoming: incoming.sort(byCreation) };
}

// ---------------------------------------------------------------------------
// linkLessonContent — derive system edges from a stored lesson
// ---------------------------------------------------------------------------

/**
 * Derive origin 'system' knowledge edges from a lesson's own content:
 *   lesson —teaches→ word (each targetVocab word)
 *   lesson —teaches→ grammar (each grammarRefs entry)
 *   word —decomposes-into→ character (each unique character of each vocab word)
 *
 * IDEMPOTENT: every candidate is checked against the edges already leaving its
 * from-entity (queried via [fromType+fromKey], then filtered) and skipped when
 * an identical edge exists. Safe to call on every store/rebuild.
 *
 * Returns what it did: {created, skipped} counts per category.
 */
export async function linkLessonContent(
  lesson: Pick<LessonRow, 'id' | 'targetVocab' | 'grammarRefs'>,
): Promise<{
  taughtWords: number;
  taughtGrammar: number;
  decompositions: number;
  skipped: number;
}> {
  const lessonRef: KnowledgeEntityRef = { type: 'lesson', key: lesson.id };
  const result = { taughtWords: 0, taughtGrammar: 0, decompositions: 0, skipped: 0 };

  // one index query for every edge leaving the LESSON entity
  const lessonEdges = await existingEdgesFrom('lesson', lesson.id);
  const lessonSeen = new Set(lessonEdges.map(edgeIdentity));

  for (const v of lesson.targetVocab) {
    if (!v.word) continue;
    const wordRef: KnowledgeEntityRef = { type: 'word', key: v.word };
    const identity = edgeIdentity({
      fromType: 'lesson',
      fromKey: lesson.id,
      relation: 'teaches',
      toType: 'word',
      toKey: v.word,
    });
    if (lessonSeen.has(identity)) {
      result.skipped++;
    } else {
      const out = await addKnowledgeEdge({ from: lessonRef, to: wordRef, relation: 'teaches', origin: 'system' });
      if (out.ok) {
        lessonSeen.add(identity);
        if (out.created) result.taughtWords++;
        else result.skipped++;
      }
    }
    // word → characters (one index query per distinct word)
    const wordEdges = await existingEdgesFrom('word', v.word);
    const wordSeen = new Set(wordEdges.map(edgeIdentity));
    for (const ch of new Set([...v.word])) {
      const charIdentity = edgeIdentity({
        fromType: 'word',
        fromKey: v.word,
        relation: 'decomposes-into',
        toType: 'character',
        toKey: ch,
      });
      if (wordSeen.has(charIdentity)) {
        result.skipped++;
        continue;
      }
      const out = await addKnowledgeEdge({
        from: wordRef,
        to: { type: 'character', key: ch },
        relation: 'decomposes-into',
        origin: 'system',
      });
      if (out.ok) {
        wordSeen.add(charIdentity);
        if (out.created) result.decompositions++;
        else result.skipped++;
      }
    }
  }

  for (const ref of lesson.grammarRefs) {
    if (!ref) continue;
    const identity = edgeIdentity({
      fromType: 'lesson',
      fromKey: lesson.id,
      relation: 'teaches',
      toType: 'grammar',
      toKey: ref,
    });
    if (lessonSeen.has(identity)) {
      result.skipped++;
      continue;
    }
    const out = await addKnowledgeEdge({
      from: lessonRef,
      to: { type: 'grammar', key: ref },
      relation: 'teaches',
      origin: 'system',
    });
    if (out.ok) {
      lessonSeen.add(identity);
      if (out.created) result.taughtGrammar++;
      else result.skipped++;
    }
  }

  return result;
}
