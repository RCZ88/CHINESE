/**
 * HANZI LAB v5 — the Relay Loop op registry (V5 Scalable AI Relay, core).
 *
 * The SINGLE generated registry over the whole op taxonomy: every op is a
 * `.strict()` Zod object (unknown keys fail at L0), assembled into one
 * `z.discriminatedUnion('op', …)` plus a `z.registry()` carrying per-op
 * metadata `{ op, kind, summary, risk }`.
 *
 * Exports:
 *  - `OP_REGISTRY`          — the discriminated union over all 31 ops
 *  - `RELAY_PLAN_SCHEMA`    — the FULL hanzi.plan.v1 (envelope + op-validated steps)
 *  - `opMeta(op)`           — per-op metadata
 *  - `opListSummary()`      — compact one-line-per-op text for prompts
 *  - `opJsonSchemas()`      — per-op JSON Schema (z.toJSONSchema) for MCP tools
 *
 * The taxonomy (31 enumerated ops — the task brief header says 29 because the
 * three note ops `create_note`/`append_note`/`set_note` share one line there;
 * all three are distinct ops):
 *   FLOW (3):  stage, note, role
 *   READ (11): query_lessons, inspect_lesson, query_learner, query_graph,
 *              query_dictionary, query_notes, get_exclusions, get_delta,
 *              selfcheck, coverage, report
 *   WRITE(15): create_lesson, update_lesson, link_lessons,
 *              upsert_curriculum_node, set_recommended_next, create_practice,
 *              create_exam, create_note, append_note, set_note,
 *              upsert_vocab_group, analyze_passage, enrich_word,
 *              update_exclusions, archive_lesson
 *   STOP (2):  ask_human, fixbatch
 *
 * Node-safe: zod + existing schema modules only (no Dexie, no DOM).
 */
import { z } from 'zod';
import { lessonSchema, dimensionSchema } from '../lessons/schema';
import { LESSON_DIFFICULTIES, LESSON_RELATION_TYPES, LEARNER_STATES } from '../domain/types';
import type { LessonDifficulty, LessonRelationType, LearnerState } from '../domain/types';
import {
  bundlePracticeSchema,
  bundleExamSchema,
  bundleCurriculumNodeSchema,
} from '../aibridge/bundle-schema';
import {
  refSchema,
  readViewSchema,
  planEnvelopeShape,
  RELAY_PLAN_FORMAT,
  MAX_STEPS_HARD,
} from './contracts';

// ---------------------------------------------------------------------------
// Shared pieces
// ---------------------------------------------------------------------------

/** Common projection controls every READ op carries (defaults: view 'meta'). */
const readFieldsShape = {
  view: readViewSchema.default('meta'),
  limit: z.number().int().min(1).max(500).optional(),
  offset: z.number().int().min(0).optional(),
  fields: z.array(z.string().min(1)).max(20).optional(),
  max_chars: z.number().int().min(100).max(100_000).optional(),
} as const;

const lessonSourceEnum = z.enum(['offline-curriculum', 'ai-generated', 'manual-import']);
const lessonStatusEnum = z.enum(['not-started', 'in-progress', 'completed', 'archived', 'active']);
const hskLevelField = z.number().int().min(1).max(9);

/**
 * A lesson payload for `create_lesson` — the same LessonRow-compatible
 * artifact the legacy bridge `case 'lesson'` persists, minus the identity
 * fields the client owns (id / source / timestamps / schemaVersion may be
 * omitted; `version` on the OP drives schemaVersion when absent).
 */
export const relayLessonPayloadSchema = lessonSchema
  .omit({ id: true, source: true, createdAt: true, updatedAt: true, schemaVersion: true })
  .extend({
    id: z.string().min(1).optional(),
    source: lessonSourceEnum.optional(),
    createdAt: z.number().int().positive().optional(),
    updatedAt: z.number().int().positive().optional(),
    schemaVersion: z.union([z.literal(1), z.literal(2)]).optional(),
  });

/** Patch for `update_lesson` — never id / source / timestamps (policy L3). */
export const relayLessonPatchSchema = lessonSchema
  .omit({ id: true, source: true, createdAt: true, updatedAt: true })
  .partial();

// ---------------------------------------------------------------------------
// FLOW ops (3)
// ---------------------------------------------------------------------------

const stageOpSchema = z.strictObject({
  op: z.literal('stage'),
  name: z.string().min(1).max(80),
  note: z.string().max(1000).optional(),
});

const noteOpSchema = z.strictObject({
  op: z.literal('note'),
  text: z.string().min(1).max(2000),
});

const roleOpSchema = z.strictObject({
  op: z.literal('role'),
  summary: z.string().min(1).max(2000),
  activeGoals: z.array(z.string().min(1).max(200)).min(1).max(12),
  keyRefs: z.array(refSchema).max(20).optional(),
});

// ---------------------------------------------------------------------------
// READ ops (11)
// ---------------------------------------------------------------------------

const queryLessonsOpSchema = z.strictObject({
  op: z.literal('query_lessons'),
  trackId: z.string().min(1).optional(),
  chapterId: z.string().min(1).optional(),
  hskLevel: hskLevelField.optional(),
  status: lessonStatusEnum.optional(),
  difficulty: z.enum(LESSON_DIFFICULTIES as unknown as [LessonDifficulty, ...LessonDifficulty[]]).optional(),
  vocabContains: z.string().min(1).max(50).optional(),
  grammarContains: z.string().min(1).max(50).optional(),
  search: z.string().min(1).max(100).optional(),
  source: lessonSourceEnum.optional(),
  ...readFieldsShape,
});

const inspectLessonOpSchema = z.strictObject({
  op: z.literal('inspect_lesson'),
  /** lesson id OR a $ref resolvable via the session refMap */
  id: z.string().min(1),
  ...readFieldsShape,
});

const queryLearnerOpSchema = z.strictObject({
  op: z.literal('query_learner'),
  state: z.enum(LEARNER_STATES as unknown as [LearnerState, ...LearnerState[]]).optional(),
  dimension: dimensionSchema.optional(),
  type: z.enum(['word', 'character', 'grammar']).optional(),
  hskLevel: hskLevelField.optional(),
  // NOTE: query_learner's view is its own projection (paged/weak_clusters/
  // recent_mistakes) — overrides the generic readFieldsShape view (declared
  // AFTER the spread so both TypeScript and Zod agree the specific one wins).
  ...readFieldsShape,
  view: z.enum(['paged', 'weak_clusters', 'recent_mistakes']).default('paged'),
});

const queryGraphOpSchema = z.strictObject({
  op: z.literal('query_graph'),
  lessonId: z.string().min(1).optional(),
  depth: z.union([z.literal(1), z.literal(2)]).default(1),
  orphansOnly: z.boolean().optional(),
  recommended: z.boolean().optional(),
  ...readFieldsShape,
});

const queryDictionaryOpSchema = z.strictObject({
  op: z.literal('query_dictionary'),
  terms: z.array(z.string().min(1)).min(1).max(30),
  ...readFieldsShape,
});

const queryNotesOpSchema = z.strictObject({
  op: z.literal('query_notes'),
  noteIds: z.array(z.string().min(1)).min(1).max(50).optional(),
  ...readFieldsShape,
});

const getExclusionsOpSchema = z.strictObject({
  op: z.literal('get_exclusions'),
  ...readFieldsShape,
});

const getDeltaOpSchema = z.strictObject({
  op: z.literal('get_delta'),
  sinceRound: z.number().int().min(0).optional(),
  ...readFieldsShape,
});

const selfcheckOpSchema = z.strictObject({
  op: z.literal('selfcheck'),
  ...readFieldsShape,
});

const coverageOpSchema = z.strictObject({
  op: z.literal('coverage'),
  by: z.enum(['hskTrack', 'level', 'dimension']).default('hskTrack'),
  track: z.enum(['2', '3', '26']).optional(),
  ...readFieldsShape,
});

const reportOpSchema = z.strictObject({
  op: z.literal('report'),
  round: z.number().int().min(1),
  ...readFieldsShape,
});

// ---------------------------------------------------------------------------
// WRITE ops (15)
// ---------------------------------------------------------------------------

const createLessonOpSchema = z.strictObject({
  op: z.literal('create_lesson'),
  ref: refSchema.optional(),
  version: z.union([z.literal(1), z.literal(2)]),
  difficulty: z.enum(LESSON_DIFFICULTIES as unknown as [LessonDifficulty, ...LessonDifficulty[]]).optional(),
  chapterId: z.string().min(1).optional(),
  lesson: relayLessonPayloadSchema,
});

const updateLessonOpSchema = z.strictObject({
  op: z.literal('update_lesson'),
  id: z.string().min(1),
  mode: z.enum(['merge', 'replace']),
  patch: relayLessonPatchSchema,
});

const linkLessonsOpSchema = z.strictObject({
  op: z.literal('link_lessons'),
  edges: z
    .array(
      z.strictObject({
        from: z.string().min(1),
        to: z.string().min(1),
        kind: z.enum(['prerequisite', 'continuation', 'deepens', 'contrasts', 'branch'] as const satisfies readonly LessonRelationType[]),
        note: z.string().max(500).optional(),
      }),
    )
    .min(1)
    .max(40),
});

const upsertCurriculumNodeOpSchema = z.strictObject({
  op: z.literal('upsert_curriculum_node'),
  ref: refSchema.optional(),
  // mirrors bundleCurriculumNodeSchema (id/parentId/kind/title/track/order/attachLessonRefs)
  ...z.strictObject(bundleCurriculumNodeSchema.shape).shape,
});

const setRecommendedNextOpSchema = z.strictObject({
  op: z.literal('set_recommended_next'),
  lessonIds: z.array(z.string().min(1)).min(1).max(20),
  rationale: z.string().min(1).max(1000),
});

const createPracticeOpSchema = z.strictObject({
  op: z.literal('create_practice'),
  ref: refSchema.optional(),
  // mirrors bundlePracticeSchema (minus its op-level refId — the relay uses `ref`)
  ...z.strictObject(bundlePracticeSchema.omit({ refId: true }).shape).shape,
});

const createExamOpSchema = z.strictObject({
  op: z.literal('create_exam'),
  ref: refSchema.optional(),
  // mirrors bundleExamSchema
  ...z.strictObject(bundleExamSchema.shape).shape,
});

const createNoteOpSchema = z.strictObject({
  op: z.literal('create_note'),
  ref: refSchema.optional(),
  title: z.string().min(1).max(200),
  body: z.string().max(20_000),
  tags: z.array(z.string().min(1)).max(10).optional(),
  lessonId: z.string().min(1).optional(),
});

const appendNoteOpSchema = z.strictObject({
  op: z.literal('append_note'),
  id: z.string().min(1),
  markdown: z.string().min(1).max(8000),
});

const setNoteOpSchema = z.strictObject({
  op: z.literal('set_note'),
  id: z.string().min(1),
  mode: z.enum(['merge', 'replace']).default('replace'),
  title: z.string().min(1).optional(),
  body: z.string().optional(),
  tags: z.array(z.string().min(1)).max(10).optional(),
});

const upsertVocabGroupOpSchema = z.strictObject({
  op: z.literal('upsert_vocab_group'),
  ref: refSchema.optional(),
  id: z.string().min(1).optional(),
  name: z.string().min(1).max(200),
  mode: z.enum(['merge', 'replace']),
  items: z
    .array(
      z.strictObject({
        entityType: z.enum(['character', 'word', 'structure']),
        key: z.string().min(1).max(50),
        personalNote: z.string().max(1000).optional(),
      }),
    )
    .min(1)
    .max(200),
  note: z.string().max(2000).optional(),
});

/** A grammar span selector: EITHER anchored text parts OR explicit indices. */
export const spanSelectorSchema = z.union([
  z.strictObject({
    parts: z.array(z.string().min(1)).min(1).max(8),
    occurrence: z.number().int().min(1).max(20).optional(),
  }),
  z.strictObject({
    start: z.number().int().min(0),
    end: z.number().int().min(1),
  }),
]);

const analyzePassageOpSchema = z.strictObject({
  op: z.literal('analyze_passage'),
  passageId: z.string().min(1),
  sentences: z
    .array(z.strictObject({ zh: z.string().min(1), en: z.string().min(1) }))
    .min(1)
    .max(80)
    .optional(),
  vocabNotes: z
    .array(z.strictObject({ word: z.string().min(1), note: z.string().min(1) }))
    .min(1)
    .max(60)
    .optional(),
  grammarSpans: z
    .array(
      z.strictObject({
        pattern: z.string().min(1).max(200),
        spans: z.array(spanSelectorSchema).min(1).max(24),
        explanation: z.string().min(1).max(2000),
      }),
    )
    .min(1)
    .max(16)
    .optional(),
});

const enrichWordOpSchema = z.strictObject({
  op: z.literal('enrich_word'),
  word: z.string().min(1).max(50),
  usageGuide: z.string().min(1).max(4000).optional(),
  synonyms: z
    .strictObject({
      focus: z.string().min(1).max(300),
      pairs: z.array(z.strictObject({ a: z.string().min(1), b: z.string().min(1), whenToUse: z.string().min(1) })).min(1).max(12),
    })
    .optional(),
  collocations: z.array(z.string().min(1)).min(1).max(30).optional(),
  mistakes: z
    .array(z.strictObject({ wrong: z.string().min(1), right: z.string().min(1), why: z.string().min(1) }))
    .min(1)
    .max(20)
    .optional(),
  examples: z
    .array(z.strictObject({ zh: z.string().min(1), pinyin: z.string().optional(), en: z.string().optional() }))
    .min(1)
    .max(20)
    .optional(),
});

const updateExclusionsOpSchema = z.strictObject({
  op: z.literal('update_exclusions'),
  mode: z.enum(['add', 'remove', 'set_enabled']),
  items: z
    .array(
      z.strictObject({
        key: z.string().min(1).max(100),
        kind: z.enum(['word', 'grammar', 'topic']),
        reason: z.string().max(500).optional(),
      }),
    )
    .min(1)
    .max(50)
    .optional(),
  /** set_enabled: master toggle when items is absent, per-item toggle otherwise */
  enabled: z.boolean().optional(),
});

const archiveLessonOpSchema = z.strictObject({
  op: z.literal('archive_lesson'),
  id: z.string().min(1),
});

// ---------------------------------------------------------------------------
// STOP ops (2)
// ---------------------------------------------------------------------------

const askHumanOpSchema = z.strictObject({
  op: z.literal('ask_human'),
  questionId: z.string().min(1).max(120),
  kind: z.enum(['creative-fork', 'destructive-confirm']),
  prompt: z.string().min(1).max(2000),
  options: z.array(z.string().min(1)).min(2).max(6).optional(),
  affectedInventory: z.array(z.string().min(1)).max(20).optional(),
});

const fixbatchOpSchema = z.strictObject({
  op: z.literal('fixbatch'),
  round: z.number().int().min(1),
});

// ---------------------------------------------------------------------------
// The registry (single discriminated union over all ops)
// ---------------------------------------------------------------------------

export const OP_REGISTRY = z.discriminatedUnion('op', [
  stageOpSchema,
  noteOpSchema,
  roleOpSchema,
  queryLessonsOpSchema,
  inspectLessonOpSchema,
  queryLearnerOpSchema,
  queryGraphOpSchema,
  queryDictionaryOpSchema,
  queryNotesOpSchema,
  getExclusionsOpSchema,
  getDeltaOpSchema,
  selfcheckOpSchema,
  coverageOpSchema,
  reportOpSchema,
  createLessonOpSchema,
  updateLessonOpSchema,
  linkLessonsOpSchema,
  upsertCurriculumNodeOpSchema,
  setRecommendedNextOpSchema,
  createPracticeOpSchema,
  createExamOpSchema,
  createNoteOpSchema,
  appendNoteOpSchema,
  setNoteOpSchema,
  upsertVocabGroupOpSchema,
  analyzePassageOpSchema,
  enrichWordOpSchema,
  updateExclusionsOpSchema,
  archiveLessonOpSchema,
  askHumanOpSchema,
  fixbatchOpSchema,
]);

/** A fully validated relay step (one op instance). */
export type RelayStep = z.infer<typeof OP_REGISTRY>;

/** INPUT-side step shape (defaults still optional) — for executor params. */
export type RelayStepInput = z.input<typeof OP_REGISTRY>;

/** The FULL `hanzi.plan.v1` — envelope + op-validated steps (hard cap 60). */
export const RELAY_PLAN_SCHEMA = z.strictObject({
  format: z.literal(RELAY_PLAN_FORMAT),
  ...planEnvelopeShape,
  steps: z.array(OP_REGISTRY).min(1).max(MAX_STEPS_HARD),
});

/** The FULL validated plan. */
export type RelayPlan = z.infer<typeof RELAY_PLAN_SCHEMA>;

// ---------------------------------------------------------------------------
// Op kinds + metadata (z.registry)
// ---------------------------------------------------------------------------

export type RelayOpKind = 'flow' | 'read' | 'write' | 'stop';

export const FLOW_OP_NAMES = ['stage', 'note', 'role'] as const;
export const READ_OP_NAMES = [
  'query_lessons',
  'inspect_lesson',
  'query_learner',
  'query_graph',
  'query_dictionary',
  'query_notes',
  'get_exclusions',
  'get_delta',
  'selfcheck',
  'coverage',
  'report',
] as const;
export const WRITE_OP_NAMES = [
  'create_lesson',
  'update_lesson',
  'link_lessons',
  'upsert_curriculum_node',
  'set_recommended_next',
  'create_practice',
  'create_exam',
  'create_note',
  'append_note',
  'set_note',
  'upsert_vocab_group',
  'analyze_passage',
  'enrich_word',
  'update_exclusions',
  'archive_lesson',
] as const;
export const STOP_OP_NAMES = ['ask_human', 'fixbatch'] as const;

export type RelayOpName =
  | (typeof FLOW_OP_NAMES)[number]
  | (typeof READ_OP_NAMES)[number]
  | (typeof WRITE_OP_NAMES)[number]
  | (typeof STOP_OP_NAMES)[number];

export type RelayReadOpName = (typeof READ_OP_NAMES)[number];
export type RelayWriteOpName = (typeof WRITE_OP_NAMES)[number];

export type RelayReadStep = Extract<RelayStep, { op: RelayReadOpName }>;
export type RelayWriteStep = Extract<RelayStep, { op: RelayWriteOpName }>;

/** Per-op metadata entry attached to each op schema via `z.registry()`. */
export type RelayOpMeta = {
  op: RelayOpName;
  kind: RelayOpKind;
  summary: string;
  risk: 'none' | 'low' | 'medium' | 'high';
};

/** name → kind (fast, total over the taxonomy). */
const OP_KIND: Record<RelayOpName, RelayOpKind> = {
  stage: 'flow',
  note: 'flow',
  role: 'flow',
  query_lessons: 'read',
  inspect_lesson: 'read',
  query_learner: 'read',
  query_graph: 'read',
  query_dictionary: 'read',
  query_notes: 'read',
  get_exclusions: 'read',
  get_delta: 'read',
  selfcheck: 'read',
  coverage: 'read',
  report: 'read',
  create_lesson: 'write',
  update_lesson: 'write',
  link_lessons: 'write',
  upsert_curriculum_node: 'write',
  set_recommended_next: 'write',
  create_practice: 'write',
  create_exam: 'write',
  create_note: 'write',
  append_note: 'write',
  set_note: 'write',
  upsert_vocab_group: 'write',
  analyze_passage: 'write',
  enrich_word: 'write',
  update_exclusions: 'write',
  archive_lesson: 'write',
  ask_human: 'stop',
  fixbatch: 'stop',
};

const OP_META_BY_NAME: Record<RelayOpName, RelayOpMeta> = {
  stage: { op: 'stage', kind: 'flow', summary: 'Mark a named phase boundary in this round (drives report stages).', risk: 'none' },
  note: { op: 'note', kind: 'flow', summary: 'Attach a short annotation the report echoes verbatim.', risk: 'none' },
  role: { op: 'role', kind: 'flow', summary: 'Declare the round role: summary + active goals (+ key refs).', risk: 'none' },
  query_lessons: { op: 'query_lessons', kind: 'read', summary: 'Filter lessons by track/chapter/HSK/status/difficulty/vocab/grammar/search/source.', risk: 'none' },
  inspect_lesson: { op: 'inspect_lesson', kind: 'read', summary: 'Read one lesson in full (id or $ref).', risk: 'none' },
  query_learner: { op: 'query_learner', kind: 'read', summary: 'Read the learner model: paged items, weak clusters, or recent mistakes.', risk: 'none' },
  query_graph: { op: 'query_graph', kind: 'read', summary: 'Read the lesson network: neighborhood of a lesson, orphans, or recommended ring.', risk: 'none' },
  query_dictionary: { op: 'query_dictionary', kind: 'read', summary: 'CC-CEDICT lookup for up to 30 terms.', risk: 'none' },
  query_notes: { op: 'query_notes', kind: 'read', summary: 'Read study notes (all or by ids).', risk: 'none' },
  get_exclusions: { op: 'get_exclusions', kind: 'read', summary: 'Read the do-not-reteach exclusion config + effective list.', risk: 'none' },
  get_delta: { op: 'get_delta', kind: 'read', summary: 'What changed in this taskGroup since a round.', risk: 'none' },
  selfcheck: { op: 'selfcheck', kind: 'read', summary: 'Local integrity self-check (counts, orphan edges, dangling refs).', risk: 'none' },
  coverage: { op: 'coverage', kind: 'read', summary: 'Coverage stats by HSK track, level, or dimension.', risk: 'none' },
  report: { op: 'report', kind: 'read', summary: 'Re-fetch a prior round report verbatim.', risk: 'none' },
  create_lesson: { op: 'create_lesson', kind: 'write', summary: 'Create a full lesson (version 1|2 payload validated by lessonSchema).', risk: 'low' },
  update_lesson: { op: 'update_lesson', kind: 'write', summary: 'Modify an existing lesson (mode merge|replace + patch).', risk: 'medium' },
  link_lessons: { op: 'link_lessons', kind: 'write', summary: 'Add typed graph edges between lessons (per-edge partial resolution).', risk: 'low' },
  upsert_curriculum_node: { op: 'upsert_curriculum_node', kind: 'write', summary: 'Create/reorganize a curriculum tree node and attach lessons.', risk: 'medium' },
  set_recommended_next: { op: 'set_recommended_next', kind: 'write', summary: 'Point the recommended-next highlight ring at lessons (with rationale).', risk: 'low' },
  create_practice: { op: 'create_practice', kind: 'write', summary: 'Materialize a targeted practice drill as a practice lesson.', risk: 'low' },
  create_exam: { op: 'create_exam', kind: 'write', summary: 'Create a checkpoint exam run.', risk: 'low' },
  create_note: { op: 'create_note', kind: 'write', summary: 'Create a study note.', risk: 'low' },
  append_note: { op: 'append_note', kind: 'write', summary: 'Append markdown to an existing note (id or $ref).', risk: 'low' },
  set_note: { op: 'set_note', kind: 'write', summary: 'Edit a note title/body/tags (mode merge|replace).', risk: 'medium' },
  upsert_vocab_group: { op: 'upsert_vocab_group', kind: 'write', summary: 'Create/extend a vocab group (mode merge|replace, per-item validation).', risk: 'medium' },
  analyze_passage: { op: 'analyze_passage', kind: 'write', summary: 'Attach sentence translations, vocab notes and grammar spans to a passage.', risk: 'low' },
  enrich_word: { op: 'enrich_word', kind: 'write', summary: 'Cache an AI enrichment for a dictionary word.', risk: 'low' },
  update_exclusions: { op: 'update_exclusions', kind: 'write', summary: 'Propose do-not-reteach changes (add / remove / set_enabled).', risk: 'medium' },
  archive_lesson: { op: 'archive_lesson', kind: 'write', summary: 'Soft-archive a lesson — requires an approved destructive-confirm ask_human.', risk: 'high' },
  ask_human: { op: 'ask_human', kind: 'stop', summary: 'Halt the round and ask the human (creative-fork or destructive-confirm).', risk: 'low' },
  fixbatch: { op: 'fixbatch', kind: 'stop', summary: 'Halt with a generated repair prompt for a failed round.', risk: 'low' },
};

/** The op-name → schema table (for the metadata registry + JSON schemas). */
const OP_SCHEMA_BY_NAME: Record<RelayOpName, z.ZodType> = {
  stage: stageOpSchema,
  note: noteOpSchema,
  role: roleOpSchema,
  query_lessons: queryLessonsOpSchema,
  inspect_lesson: inspectLessonOpSchema,
  query_learner: queryLearnerOpSchema,
  query_graph: queryGraphOpSchema,
  query_dictionary: queryDictionaryOpSchema,
  query_notes: queryNotesOpSchema,
  get_exclusions: getExclusionsOpSchema,
  get_delta: getDeltaOpSchema,
  selfcheck: selfcheckOpSchema,
  coverage: coverageOpSchema,
  report: reportOpSchema,
  create_lesson: createLessonOpSchema,
  update_lesson: updateLessonOpSchema,
  link_lessons: linkLessonsOpSchema,
  upsert_curriculum_node: upsertCurriculumNodeOpSchema,
  set_recommended_next: setRecommendedNextOpSchema,
  create_practice: createPracticeOpSchema,
  create_exam: createExamOpSchema,
  create_note: createNoteOpSchema,
  append_note: appendNoteOpSchema,
  set_note: setNoteOpSchema,
  upsert_vocab_group: upsertVocabGroupOpSchema,
  analyze_passage: analyzePassageOpSchema,
  enrich_word: enrichWordOpSchema,
  update_exclusions: updateExclusionsOpSchema,
  archive_lesson: archiveLessonOpSchema,
  ask_human: askHumanOpSchema,
  fixbatch: fixbatchOpSchema,
};

/**
 * The Zod v4 metadata registry: every op schema carries its
 * `{ op, kind, summary, risk }` entry (query with `OP_META_REGISTRY.get(schema)`).
 */
export const OP_META_REGISTRY = z.registry<RelayOpMeta>();
for (const name of Object.keys(OP_SCHEMA_BY_NAME) as RelayOpName[]) {
  OP_META_REGISTRY.add(OP_SCHEMA_BY_NAME[name], OP_META_BY_NAME[name]);
}

/** Metadata for one op name (undefined for unknown names). */
export function opMeta(op: string): RelayOpMeta | undefined {
  return (OP_META_BY_NAME as Record<string, RelayOpMeta | undefined>)[op];
}

/** The kind of one op name ('flow' | 'read' | 'write' | 'stop'; undefined when unknown). */
export function opKind(op: string): RelayOpKind | undefined {
  return (OP_KIND as Record<string, RelayOpKind | undefined>)[op];
}

/** Total op count in the registry (the taxonomy above). */
export const OP_COUNT = Object.keys(OP_SCHEMA_BY_NAME).length;

/** Compact one-line-per-op text for prompts. */
export function opListSummary(): string {
  const lines: string[] = [`# Relay op registry (${OP_COUNT} ops)`];
  const byKind: RelayOpKind[] = ['flow', 'read', 'write', 'stop'];
  for (const kind of byKind) {
    lines.push(`## ${kind}`);
    for (const name of Object.keys(OP_META_BY_NAME) as RelayOpName[]) {
      const meta = OP_META_BY_NAME[name];
      if (meta.kind !== kind) continue;
      lines.push(`- ${name} — ${meta.summary} [risk: ${meta.risk}]`);
    }
  }
  return lines.join('\n');
}

/** Per-op JSON Schemas (z.toJSONSchema) — ready for MCP tool schemas. */
export function opJsonSchemas(): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {};
  for (const name of Object.keys(OP_SCHEMA_BY_NAME) as RelayOpName[]) {
    out[name] = z.toJSONSchema(OP_SCHEMA_BY_NAME[name]) as unknown as Record<string, unknown>;
  }
  return out;
}
