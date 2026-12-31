/**
 * HANZI LAB — Universal AI Bridge types (expansion §1).
 *
 * One provider-agnostic architecture behind every AI-assisted workflow:
 * Lesson Generation, Dynamic Exam Generation, Curriculum Module Grouping,
 * Exercise Feedback, Textbook/Note Enrichment. Three transports (Manual
 * web-chat exchange / Direct API / MCP staging) share the SAME task schemas.
 */
import type { z } from 'zod';
import type { Lesson } from '../lessons/schema';
import type { NoteRow } from '../domain/types';

/** The unified AI task types (speaking-practice added in the refinement pass;
 *  passage-analysis / word-enrichment / hsk-assignment / notes-organize /
 *  note-lesson added in the structure-formula pass; autonomous-bundle added
 *  in the v5 autonomy pass — ONE AI response selecting MULTIPLE tasks and
 *  MULTIPLE lessons at once; 'lesson-v2' added in the v5 relay pass as an
 *  explicit alias for version-2 lesson payloads so legacy staged changesets
 *  can never fall through applyChangeset as a silent no-op). */
export type AiTaskType =
  | 'lesson'
  | 'lesson-v2'
  | 'dynamic-exam'
  | 'curriculum-grouping'
  | 'exercise-feedback'
  | 'note-extractions'
  | 'speaking-practice'
  | 'passage-analysis'
  | 'word-enrichment'
  | 'hsk-assignment'
  | 'notes-organize'
  | 'note-lesson'
  | 'autonomous-bundle'
  // V5.8 relay pass (hanzi.plan.v1 WRITE ops stage end-to-end) + planner
  | 'tutor-plan'
  | 'passage'
  | 'lesson-link'
  | 'ask-human';

export type AiTransport = 'manual' | 'api' | 'mcp';

export type LearnerContextPacket = {
  version: number;
  level?: string;
  hskTrack?: '2' | '3' | '26';
  /** the actual known items (repair §2) — bounded by the compiler */
  knownVocab?: { word: string; state?: string; meaning?: string }[];
  /** kept for backward compatibility with old packets; superseded by knownVocab */
  knownVocabCount?: number;
  /** only RELEVANT weak items — token-budgeted */
  weakItems?: { word: string; dimension: string; state: string; meaning?: string }[];
  recentMistakes?: { prompt: string; response: string; expected: string }[];
  grammarTargets?: string[];
  /** hashes of prior AI outputs so the model avoids repeats */
  priorArtifactFingerprints?: string[];
  /** prior lesson titles/targets so the model does not regenerate equivalents */
  priorLessonSummaries?: { title: string; targets: string[] }[];
  textbookCitations?: string[];
  noteExcerpts?: string[];
  effectivenessSummary?: string;
  focus?: string;
  /** Structure-formula pass: the learner's VERIFIED-known / mastered grammar
   *  structures — the DO-NOT-RETEACH exclusion list. */
  masteredGrammar?: string[];
  /** Structure-formula pass: HSK readiness summary line (e.g. "HSK3: 62% of
   *  L1 covered, 14% mastered — next: L2 gap-fill"). */
  hskReadiness?: string;
};

export type TaskRequest = {
  task: AiTaskType;
  intent: string;
  context: LearnerContextPacket;
  /** task-specific free input (topic, exam blueprint, module hints…) */
  params?: Record<string, unknown>;
};

/** A compiled manual-mode exchange: prompt to copy out, schema to enforce on the way back. */
export type CompiledBridgePrompt = {
  task: AiTaskType;
  prompt: string;
  estimatedTokens: number;
};

export type StageStatus = 'pending' | 'applied' | 'rejected';

/**
 * A staged AI changeset — the artifact sits in a queue until the user inspects
 * the diff and approves. NEVER applied on arrival.
 */
export type StagedChangeset = {
  id: string; // ulid
  task: AiTaskType;
  transport: AiTransport;
  createdAt: number;
  status: StageStatus;
  /** raw AI JSON as received (audit) */
  rawJson: string;
  /** Zod-validated artifact (schema depends on task) */
  artifact: unknown;
  /** human-readable additions/moves for the diff preview */
  diff: {
    summary: string;
    additions: string[];
    changes: string[];
    deletions: string[]; // ALWAYS empty by contract — verified in code
  };
  /** for MCP-staged items */
  stagedBy?: string;
};

/** Inverse operations for the 1-click undo ledger (expansion §1.2.3).
 *  v5 additions: lesson-network rows (relations / curriculum nodes), notes
 *  and vocab groups written by an autonomous bundle, plus the exclusion-config
 *  and curriculum-node restore variants for non-destructive upserts. */
export type UndoOp =
  | {
      op: 'delete-row';
      table:
        | 'lessons'
        | 'examRuns'
        | 'speakingExercises'
        | 'extractions'
        | 'lessonRelations'
        | 'curriculumNodes'
        | 'notes'
        | 'passages'
        | 'tutorPlans'
        | 'vocabGroups';
      id: string;
    }
  | { op: 'restore-meta'; key: string; before: unknown }
  | { op: 'append-events'; events: unknown[] }
  /** notes-organize: markdown appended to a note body — undo restores the
   *  exact prior row (structure-formula pass). */
  | { op: 'restore-note'; id: string; before: NoteRow }
  /** autonomous-bundle: exclusion config swap — undo restores the prior config */
  | { op: 'restore-exclusions'; before: unknown }
  /** autonomous-bundle: curriculum node upsert — undo restores the prior row
   *  (or deletes it when before is null, i.e. the node was newly created) */
  | { op: 'restore-curriculum-node'; id: string; before: unknown };

export type AiActionBatch = {
  id: string; // ulid
  mutationBatchId: string;
  task: AiTaskType;
  transport: AiTransport;
  summary: string;
  appliedAt: number;
  undone: boolean;
  undoOps: UndoOp[];
};

/** Zod task schemas live in tasks.ts; this re-exports the lesson type for convenience. */
export type LessonArtifact = z.infer<typeof import('../lessons/schema').lessonSchema> | Lesson;

/** The five AiTaskType names added in the structure-formula pass (contract —
 *  referenced by UI agents and tests). */
export const STRUCTURE_FORMULA_TASKS = [
  'passage-analysis',
  'word-enrichment',
  'hsk-assignment',
  'notes-organize',
  'note-lesson',
] as const satisfies readonly AiTaskType[];

/**
 * V5.8 relay pass — the hanzi.plan.v1 WRITE ops that stage end-to-end
 * through the SAME queue MCP uses (plus the read-only ask-human stop).
 */
export const RELAY_TASKS = ['passage', 'lesson-link', 'ask-human'] as const;
