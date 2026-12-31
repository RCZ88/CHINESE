/**
 * Cross-lineage row adapters (V5.9 restoration).
 *
 * One Dexie table serves two writer families:
 *  · v5.7 network lineage writes `relationType` / `kind` / `order`
 *  · V4/V5.8 hierarchy lineage writes `relation` / `nodeType` / `number`
 * Every write mirrors BOTH field names (see the writers in aibridge/bundle,
 * relay/executor, curriculum/*); every read goes through these adapters so
 * either family's rows resolve identically.
 */
import type {
  CurriculumNodeKind,
  CurriculumNodeRow,
  CurriculumNodeType,
  LessonRelationRow,
  LessonRelationType,
} from '@/lib/domain/types';

/** Relation of a row, whichever lineage wrote it. */
export function relType(r: Pick<LessonRelationRow, 'relationType' | 'relation'>): LessonRelationType {
  return r.relationType ?? r.relation;
}

/** Canonical nodeType of a row (v5.7 'kind' vocabulary is the superset). */
export function nodeTypeOf(n: Pick<CurriculumNodeRow, 'kind' | 'nodeType'>): CurriculumNodeType {
  if (n.nodeType) return n.nodeType;
  const k = n.kind ?? 'section';
  return (k === 'path' || k === 'track' || k === 'chapter' || k === 'section' ? k : 'section') as CurriculumNodeType;
}

/** v5.7 network 'kind' of a row (milestone/branch survive; others map down). */
export function nodeKindOf(n: Pick<CurriculumNodeRow, 'kind' | 'nodeType'>): CurriculumNodeKind {
  return n.kind ?? n.nodeType ?? 'section';
}

/** v5.7 'order' alias of a row. */
export function nodeOrderOf(n: Pick<CurriculumNodeRow, 'order' | 'number'>): number {
  return n.order ?? n.number ?? 0;
}

/** Field names both writer families must emit for a new curriculum node. */
export function nodeAliasesFor(node: { kind: CurriculumNodeKind; order?: number }): {
  nodeType: CurriculumNodeType;
  kind: CurriculumNodeKind;
  order: number;
  number: number;
} {
  return {
    nodeType: nodeTypeOf(node as Pick<CurriculumNodeRow, 'kind' | 'nodeType'>),
    kind: node.kind,
    order: node.order ?? 0,
    number: node.order ?? 0,
  };
}
