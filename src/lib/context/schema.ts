/**
 * HANZI LAB — HANZI_LAB_CONTEXT interchange format, schema v1 (repair §2).
 *
 * A versioned, documented JSON format for moving a COMPLETE learner
 * representation between: this database, another HANZI LAB installation, an
 * external AI provider's chat, and ordinary notes.
 *
 * Design rules (binding):
 * - Proficiency is per-dimension (the 11 tracked dimensions), never a single
 *   unexplained fluency percentage.
 * - Every score carries a kind: measured | self-assessed | imported-estimate |
 *   ai-suggested. A 0.8 means the same thing everywhere: estimated probability
 *   of correct production/recognition on a typical exercise for that
 *   dimension. Missing scores stay missing — never fabricated.
 * - Each item preserves its canonical key (simplified headword / character /
 *   grammar pattern id) plus enough info (pinyin + meaning) to resolve against
 *   the local dictionary.
 * - Importing this format NEVER creates graded-attempt evidence: imported
 *   claims are recorded with updatedBy 'import' and score kind
 *   'imported-estimate', and can only INITIALIZE a state, never masquerade as
 *   quiz results. Stronger local evidence is never downgraded silently.
 */
import { z } from 'zod';
import { DIMENSIONS, LEARNER_STATES } from '../domain/types';

export const CONTEXT_FORMAT = 'HANZI_LAB_CONTEXT';
export const CONTEXT_SCHEMA_VERSION = 1;

export const scoreKindSchema = z.enum(['measured', 'self-assessed', 'imported-estimate', 'ai-suggested']);
export type ContextScoreKind = z.infer<typeof scoreKindSchema>;

/**
 * Numeric semantics (documented, stable across export/import/AI/analytics):
 * 0..1 estimated probability of a correct answer on a typical exercise for
 * this dimension. Confidence (separate, 0..1) is how well-evidenced the score
 * itself is (0 = no evidence behind the number).
 */
export const dimensionScoreSchema = z.object({
  /** learner state ladder position for this dimension */
  state: z.enum(LEARNER_STATES as unknown as [string, ...string[]]),
  /** estimated probability of correct performance, 0..1 — absent = unknown */
  score: z.number().min(0).max(1).optional(),
  /** how the score was obtained — REQUIRED whenever score is present */
  scoreKind: scoreKindSchema.optional(),
  /** evidence strength behind the score, 0..1 (0 = unevidenced claim) */
  confidence: z.number().min(0).max(1).optional(),
  /** number of graded attempts backing the state (omitted when 0) */
  evidenceCount: z.number().int().min(0).optional(),
  lastInteraction: z.number().int().optional(),
});

export const contextItemSchema = z.object({
  type: z.enum(['word', 'character', 'grammar']),
  /** canonical simplified form / single character / grammar pattern id */
  key: z.string().min(1),
  traditional: z.string().optional(),
  hsk: z.number().int().min(1).max(9).optional(),
  /** resolution aids — carried so a foreign install can resolve the item */
  pinyin: z.string().optional(),
  meaning: z.string().optional(),
  /** grammar structure (type=grammar only) */
  structure: z.string().optional(),
  dimensions: z.record(z.string(), dimensionScoreSchema).optional(),
  lastInteraction: z.number().int().optional(),
  provenance: z.object({
    source: z.string().min(1),
    at: z.number().int().optional(),
  }).optional(),
});

export const learnerProfileSchema = z.object({
  preferences: z.record(z.string(), z.unknown()).optional(),
  goals: z.array(z.string()).optional(),
  level: z.string().optional(),
  hskTrack: z.enum(['2', '3', '26']).optional(),
  curriculumPosition: z.object({
    track: z.string().optional(),
    chapterId: z.string().optional(),
    lessonId: z.string().optional(),
  }).optional(),
  /** per-dimension summary for AI consumption */
  proficiencySummary: z.array(z.object({
    dimension: z.enum(DIMENSIONS as unknown as [string, ...string[]]),
    stateCounts: z.record(z.string(), z.number()).optional(),
    note: z.string().optional(),
  })).optional(),
});

export const contextPackSchema = z.object({
  format: z.literal(CONTEXT_FORMAT),
  schemaVersion: z.literal(CONTEXT_SCHEMA_VERSION),
  exportedAt: z.number().int(),
  source: z.object({
    app: z.string(),
    version: z.string().optional(),
    /** what produced this pack: app export | ai-chat | notes | external */
    origin: z.enum(['app-export', 'ai-chat', 'notes', 'external']).default('app-export'),
  }),
  scope: z.enum(['complete', 'curriculum', 'collection', 'weak-skills', 'session']).default('complete'),
  learner: learnerProfileSchema.optional(),
  items: z.array(contextItemSchema),
  /** bounded event digest (counts + recent key events), never full history */
  history: z.object({
    eventsTotal: z.number().int().optional(),
    gradedAttempts: z.number().int().optional(),
    recentHighlights: z.array(z.object({
      type: z.string(),
      at: z.number().int(),
      detail: z.string().optional(),
    })).max(50).optional(),
  }).optional(),
});

export type ContextPack = z.infer<typeof contextPackSchema>;
export type ContextItem = z.infer<typeof contextItemSchema>;
export type ContextDimensionScore = z.infer<typeof dimensionScoreSchema>;
export type LearnerProfileSection = z.infer<typeof learnerProfileSchema>;

// ---------------------------------------------------------------------------
// Import planning contract (implemented by lib/context/import.ts)
// ---------------------------------------------------------------------------

export type ImportPlanItemResolution =
  | { outcome: 'add' }
  | { outcome: 'update'; reason: string }
  | { outcome: 'unchanged' }
  | { outcome: 'conflict'; local: string; imported: string }
  | { outcome: 'unresolved'; reason: string };

export type ImportPlan = {
  ok: boolean;
  formatVersion: number | null;
  totalItems: number;
  counts: { added: number; updated: number; unchanged: number; conflicts: number; unresolved: number };
  /** detail per non-trivial item (bounded) */
  details: {
    key: string;
    type: string;
    resolution: ImportPlanItemResolution;
    localState?: string;
    importedState?: string;
  }[];
  issues: string[];
};

export type ConflictPolicy = 'keep-local' | 'prefer-import' | 'max-merge' | 'ask';

export type ImportOptions = {
  /** label recorded in provenance + events */
  label: string;
  conflictPolicy: ConflictPolicy;
  /** treat imported states as at-most 'encountered' (baseline semantics) */
  capAtEncountered?: boolean;
  dryRun: boolean;
};

// ---------------------------------------------------------------------------
// Full-archive backup format v2 (V4 Stream D extension, db v8)
// ---------------------------------------------------------------------------
//
// The Settings → Data & Backup full archive (an UNMARKED object of table-name
// keys → row arrays) is the implicit v1. v2 adds a format marker and the six
// db-v8 tables (curriculumNodes, lessonRelations, knowledgeEdges, tutorPlans,
// completionSummaries, practiceSessions). Every table key stays OPTIONAL so
// v1 payloads — and any subset — remain importable: "absent" simply means
// "not carried by this file", never an error. Lesson rows round-trip
// AS-STORED, so the V2 `sections` field survives the archive intact.

export const BACKUP_FORMAT = 'HANZI_LAB_BACKUP';
export const BACKUP_SCHEMA_VERSION = 2;

/** Every db table a v2 full archive can carry (the v1 twenty + sessions +
 *  the six db-v8 tables). */
export const BACKUP_TABLES = [
  // learner model + logs
  'settings',
  'learnerItems',
  'reviewCards',
  'reviewLogs',
  'attempts',
  'auditEvents',
  'events',
  // lessons & sessions
  'lessons',
  'lessonProgress',
  'sessions',
  // reader & notes
  'passages',
  'notes',
  'documents',
  'extractions',
  // AI bridge + exams
  'stagedChangesets',
  'aiActions',
  'examRuns',
  // knowledge layer (db v7)
  'noteSections',
  'vocabGroups',
  'aiEnrichments',
  'passageAnalyses',
  // V4 intelligent learning environment (db v8)
  'curriculumNodes',
  'lessonRelations',
  'knowledgeEdges',
  'tutorPlans',
  'completionSummaries',
  'practiceSessions',
] as const;
export type BackupTable = (typeof BACKUP_TABLES)[number];

/** A v2 (or legacy v1) full-archive payload: optional marker keys plus one
 *  top-level row array per whitelisted table. Table keys are partial — older
 *  backups without the db-v8 tables stay valid. */
export type FullArchivePayload = {
  format?: typeof BACKUP_FORMAT;
  schemaVersion?: number;
  exportedAt?: number;
  app?: string;
  version?: string;
} & Partial<Record<BackupTable, unknown[]>>;

/** Tolerant full-archive schema: any object carrying at least one whitelisted
 *  table array validates (marker keys optional — v1 backups carry none). */
export const fullArchiveSchema = z
  .record(z.string(), z.unknown())
  .refine((o) => BACKUP_TABLES.some((t) => Array.isArray(o[t])), {
    message: 'no recognizable HANZI LAB backup tables in the payload',
  });
