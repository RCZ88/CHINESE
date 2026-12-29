/**
 * HANZI LAB v5 — Relay Loop Protocol contracts (V5 Scalable AI Relay, core).
 *
 * The three VERSIONED wire contracts of the relay protocol:
 *   1. `hanzi.plan.v1`   — the plan envelope an AI chat returns per round
 *   2. `hanzi.report.v1` — the definitive round report HANZI LAB emits back
 *   3. `hanzi.ref.v1`    — the `$ref` alias convention that lets one plan
 *                          reference entities created by earlier steps of the
 *                          SAME plan AND by earlier rounds of the SAME
 *                          taskGroupId (persisted in `RelaySessionRow.refMap`)
 *
 * Layering note: this module stays dependency-light on purpose (zod + the
 * frozen domain type unions only) so `registry.ts` (which owns the op schema
 * taxonomy) can import these primitives without a module cycle. The FULL plan
 * schema with per-op validation is `RELAY_PLAN_SCHEMA` in `registry.ts`;
 * `hanziPlanSchema` here is the versioned envelope contract (format literal,
 * envelope keys, step soft/hard caps) used for format detection + envelope
 * level errors before the op registry is consulted.
 *
 * Node-safe: no Dexie, no DOM, no side effects at module scope.
 */
import { z } from 'zod';
import type { UndoOp } from '../aibridge/types';

// ---------------------------------------------------------------------------
// Version literals + step caps
// ---------------------------------------------------------------------------

export const RELAY_PLAN_FORMAT = 'hanzi.plan.v1';
export const RELAY_REPORT_FORMAT = 'hanzi.report.v1';
/** The third contract: the $ref alias convention (resolution rules below). */
export const RELAY_REF_FORMAT = 'hanzi.ref.v1';

/**
 * Soft cap per phase — plans with more steps than this still execute, but the
 * report carries an advisory note (the AI should split the round).
 */
export const MAX_STEPS_PER_PHASE = 30;
/** Hard cap — the plan schema rejects more steps than this outright. */
export const MAX_STEPS_HARD = 60;

// ---------------------------------------------------------------------------
// Contract 3 — hanzi.ref.v1: the $ref alias convention
// ---------------------------------------------------------------------------

/** A `$ref` alias: any string starting with `$`. */
export const refSchema = z.string().regex(/^\$/, 'refs must start with "$"');
export type RelayRef = z.infer<typeof refSchema>;

/** Wherever an entity id is expected, a `$ref` may be sent instead. */
export const idOrRefSchema = z.string().min(1);
export type RelayIdOrRef = z.infer<typeof idOrRefSchema>;

/** Narrow an unknown value to a `$ref`. */
export function isRef(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('$');
}

/** `true` when the two tokens reference the same entity (raw or aliased). */
export function sameTarget(a: string, b: string, sessionRefMap: Record<string, string>): boolean {
  if (a === b) return true;
  const ra = sessionRefMap[a];
  const rb = sessionRefMap[b];
  return ra !== undefined && (ra === b || ra === rb);
}

// ---------------------------------------------------------------------------
// Shared read-op primitives
// ---------------------------------------------------------------------------

/** Projection depth every READ op supports (default 'meta'). */
export const readViewSchema = z.enum(['names', 'summary', 'meta', 'full']);
export type RelayReadView = z.infer<typeof readViewSchema>;

// ---------------------------------------------------------------------------
// Contract 1 — hanzi.plan.v1 (envelope; full op validation lives in registry.ts)
// ---------------------------------------------------------------------------

export const relayScopeSchema = z.strictObject({
  trackId: z.string().min(1).optional(),
  chapterId: z.string().min(1).optional(),
  hskLevel: z.number().int().min(1).max(9).optional(),
  /** default true; `false` sandboxes the whole round to READ-only (policy L3) */
  allowWrite: z.boolean().default(true),
});
export type RelayScope = z.infer<typeof relayScopeSchema>;

export const planSessionSchema = z.strictObject({
  status: z.enum(['continue', 'complete']),
  summary: z.string().min(1).max(4000),
});
export type RelayPlanSession = z.infer<typeof planSessionSchema>;

export const planSignatureSchema = z.strictObject({
  by: z.string().max(120).optional(),
  note: z.string().max(1000).optional(),
});
export type RelaySignature = z.infer<typeof planSignatureSchema>;

/**
 * The envelope shape shared by the envelope contract here and the full
 * `RELAY_PLAN_SCHEMA` in registry.ts (single source of truth for the keys).
 */
export const planEnvelopeShape = {
  taskGroupId: z.string().min(1).max(120),
  taskTitle: z.string().min(1).max(300),
  scope: relayScopeSchema.optional(),
  session: planSessionSchema,
  signature: planSignatureSchema.optional(),
} as const;

/**
 * A step stub at envelope level: any object with a non-empty `op` string.
 * The registry's discriminated union validates the real op payloads; this
 * envelope only guarantees "steps is a non-empty, hard-capped array of
 * op-looking objects" so a malformed plan can be diagnosed before the
 * per-op errors take over.
 */
export const relayStepStubSchema = z.looseObject({ op: z.string().min(1) });

/**
 * `hanzi.plan.v1` — the versioned ENVELOPE contract. Hard-rejects > 60 steps
 * (`MAX_STEPS_HARD`); the soft cap (`MAX_STEPS_PER_PHASE` = 30) is advisory
 * and surfaces as a report note, not a rejection.
 */
export const hanziPlanSchema = z.strictObject({
  format: z.literal(RELAY_PLAN_FORMAT),
  ...planEnvelopeShape,
  steps: z.array(relayStepStubSchema).min(1).max(MAX_STEPS_HARD),
});
export type RelayPlanEnvelope = z.infer<typeof hanziPlanSchema>;

// ---------------------------------------------------------------------------
// Contract 2 — hanzi.report.v1
// ---------------------------------------------------------------------------

/** Per-step result states of a round. */
export const reportStepStateSchema = z.enum([
  'done',
  'failed',
  'read',
  'skipped',
  'skipped-by-user',
  'waiting',
  'not-run',
]);
export type ReportStepState = z.infer<typeof reportStepStateSchema>;

/** Entities a step created / modified / touched / dropped. */
export const relayChangedSchema = z.strictObject({
  ref: z.string().optional(),
  id: z.string().min(1),
  status: z.string().min(1),
  dropped: z.boolean().optional(),
});
export type RelayChanged = z.infer<typeof relayChangedSchema>;

/**
 * One step line of the report. `detail` is hard-capped at 220 chars (Tier-0
 * of the compression ladder — never elided).
 */
export const reportStepSchema = z.strictObject({
  /** 1-based position in the plan's steps array */
  step: z.number().int().min(1),
  op: z.string().min(1),
  state: reportStepStateSchema,
  /** the entity id / ref this step primarily touched, when applicable */
  target: z.string().optional(),
  ms: z.number().int().min(0),
  detail: z.string().max(220),
  changed: z.array(relayChangedSchema).optional(),
  /** read data or a compiled-write preview — the ONLY compressible field */
  data: z.unknown().optional(),
});
export type ReportStep = z.infer<typeof reportStepSchema>;

export const reportStageSchema = z.strictObject({
  stage: z.string().min(1),
  title: z.string().min(1),
  /** 1-based step numbers under this stage */
  steps: z.array(z.number().int().min(1)),
  state: z.string().min(1),
});
export type ReportStage = z.infer<typeof reportStageSchema>;

export const reportAnswerSchema = z.strictObject({
  questionId: z.string().min(1),
  answer: z.string().min(1),
});
export type ReportAnswer = z.infer<typeof reportAnswerSchema>;

export const relayCommitStatusSchema = z.enum([
  'read-only',
  'committed',
  'partial-commit',
  'rejected',
  'waiting-human',
]);
export type RelayCommitStatus = z.infer<typeof relayCommitStatusSchema>;

/** `hanzi.report.v1` — the definitive round report. */
export const hanziReportSchema = z.strictObject({
  format: z.literal(RELAY_REPORT_FORMAT),
  taskGroupId: z.string().min(1),
  round: z.number().int().min(0),
  commitStatus: relayCommitStatusSchema,
  /** one line per PRIOR round of this taskGroupId */
  sessionHistory: z.array(z.string()),
  /** one compact line per touched entity: "id | title | status | n_err | first_err | links" */
  stateBlock: z.array(z.string()),
  steps: z.array(reportStepSchema),
  stages: z.array(reportStageSchema),
  answers: z.array(reportAnswerSchema),
  escapeHatches: z.array(z.string()),
});
export type RelayReport = z.infer<typeof hanziReportSchema>;

// ---------------------------------------------------------------------------
// Undo contract — the relay extension of the frozen aibridge UndoOp union
// ---------------------------------------------------------------------------

/**
 * The repo's `UndoOp` union (aibridge/types.ts) is frozen for this layer, but
 * the v5 spec requires restore-row semantics for rows the legacy union cannot
 * express (modified lessons, modified vocab groups, passage analyses, word
 * enrichments). `RelayUndoOp` extends it:
 *   - `restore-row` with `before === null` → the row was CREATED by the round;
 *     undo deletes the row with this id.
 *   - `restore-row` with a snapshot       → the row was modified/replaced;
 *     undo puts the exact `before` row back.
 *
 * Every LEGACY variant passes through unchanged (delete-row for created
 * lessons/exams/notes/groups/relations, restore-curriculum-node,
 * restore-exclusions, restore-meta, restore-note). The legacy `undoBatch`
 * in aibridge/bridge.ts skips op kinds it does not know, so extended ops are
 * inert there; `RelayStore.applyUndoOp` understands the full set.
 */
export type RelayRowTable = 'lessons' | 'vocabGroups' | 'passageAnalyses' | 'aiEnrichments';

export type RelayUndoOp =
  | UndoOp
  | { op: 'restore-row'; table: RelayRowTable; id: string; before: unknown };

/** Narrow an unknown value to a record (safe property access). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Bounded string truncation with an honest ellipsis marker. */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = Math.max(0, max - 1);
  return `${text.slice(0, cut)}…`;
}
