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
 *  note-lesson added in the structure-formula pass; tutor-plan added in the
 *  V4 planner pass). */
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
  | 'tutor-plan';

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

/** Inverse operations for the 1-click undo ledger (expansion §1.2.3). */
export type UndoOp =
  | { op: 'delete-row'; table: 'lessons' | 'examRuns' | 'speakingExercises' | 'extractions' | 'tutorPlans'; id: string }
  | { op: 'restore-meta'; key: string; before: unknown }
  | { op: 'append-events'; events: unknown[] }
  /** notes-organize: markdown appended to a note body — undo restores the
   *  exact prior row (structure-formula pass). */
  | { op: 'restore-note'; id: string; before: NoteRow };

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

/** The V4 planner-pass AiTaskType names (Stream A) — the tutor-plan task
 *  stages a validated TutorPlan for the Mode A drawer / MCP. */
export const PLANNER_TASKS = ['tutor-plan'] as const satisfies readonly AiTaskType[];
