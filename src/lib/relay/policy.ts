/**
 * HANZI LAB v5 — Relay Loop structural safety policy (L3 of the compiler).
 *
 * PURE functions — no store, no Dexie, no clock. The policy gate is the
 * centralized enforcement of the v5 non-negotiables:
 *
 *   P1 zero hard deletes        — no op may imply row deletion (archive is
 *                                 the only removal-shaped op and it is a
 *                                 soft meta flag)
 *   P2 zero learner-mastery     — no write op may target learnerItems /
 *      mutation                   reviewCards / reviewLogs / attempts, and no
 *                                 patch may smuggle mastery-shaped fields
 *   P3 ExclusionConfig          — the do-not-reteach list is enforced ONLY
 *      enforcement                 when the config master switch enabled===true
 *   P4 declared update modes    — every mutating update carries mode
 *                                 'merge' | 'replace'
 *   P5 archive gating           — archive_lesson requires an APPROVED
 *                                 ask_human (kind destructive-confirm,
 *                                 matching affected lesson ids) within the
 *                                 same taskGroupId
 *   P6 block allowlist          — lesson blocks render only through the
 *                                 LESSON_BLOCK_KINDS allowlist
 *   P7 write sandbox            — scope.allowWrite === false sandboxes the
 *                                 whole round to READ-only
 *
 * Node-safe: type imports + the LESSON_BLOCK_KINDS value array only.
 */
import { LESSON_BLOCK_KINDS } from '../lessons/schema';
import { isRecord, sameTarget } from './contracts';
import type { RelayPlan, RelayStep, RelayWriteStep } from './registry';

// ---------------------------------------------------------------------------
// Violations
// ---------------------------------------------------------------------------

export type PolicySeverity = 'fail' | 'warn';

export type PolicyViolation = {
  rule: string;
  severity: PolicySeverity;
  stepIndex?: number;
  message: string;
};

/** Context the executor injects (all data — no behavior — for purity). */
export type PolicyContext = {
  /** effective exclusion state (master switch + enabled item keys) */
  exclusions?: { enabled: boolean; items: string[] };
  /** approved destructive-confirm ask_human records (resolved lesson ids) */
  approvedDestructive?: { questionId: string; lessonIds: string[] }[];
  /** session refMap for symbolic id matching (P5) */
  sessionRefMap?: Record<string, string>;
  /** scope.allowWrite of the plan (default true) */
  scopeAllowWrite?: boolean;
};

// ---------------------------------------------------------------------------
// P1 / P2 — payload scans (defense in depth: the registry already validated
// the op shape; these scans catch smuggled semantics inside patch payloads)
// ---------------------------------------------------------------------------

/** Keys that imply row deletion (P1) — never legal inside a relay payload. */
const DELETE_IMPLYING_KEY_RE = /^(hard_?delete|delete|deleted|remove_row|drop)$/i;

/** Tables/fields that would mutate learner mastery (P2) — never legal. */
const MASTERY_TARGET_KEYS = [
  'learnerItems',
  'reviewCards',
  'reviewLogs',
  'attempts',
  'mastery',
  'dimensions',
  'reviewState',
  'fsrs',
] as const;

/** Recursively scan a payload for keys failing P1/P2. */
function scanPayloadKeys(value: unknown, path: string, out: PolicyViolation[], stepIndex: number): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => scanPayloadKeys(v, `${path}[${i}]`, out, stepIndex));
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (DELETE_IMPLYING_KEY_RE.test(key)) {
      out.push({
        rule: 'P1-zero-hard-deletes',
        severity: 'fail',
        stepIndex,
        message: `Key "${path}${path ? '.' : ''}${key}" implies deletion — hard deletes are structurally blocked; use archive_lesson instead.`,
      });
    }
    if ((MASTERY_TARGET_KEYS as readonly string[]).includes(key)) {
      out.push({
        rule: 'P2-no-mastery-mutation',
        severity: 'fail',
        stepIndex,
        message: `Key "${path}${path ? '.' : ''}${key}" targets learner mastery / FSRS evidence — relay write ops may never mutate it.`,
      });
    }
    scanPayloadKeys(child, `${path}${path ? '.' : ''}${key}`, out, stepIndex);
  }
}

// ---------------------------------------------------------------------------
// P6 — block allowlist
// ---------------------------------------------------------------------------

function checkLessonBlocks(blocks: unknown, stepIndex: number): PolicyViolation[] {
  const out: PolicyViolation[] = [];
  if (!Array.isArray(blocks)) return out;
  const allowed = LESSON_BLOCK_KINDS as readonly string[];
  blocks.forEach((b, i) => {
    if (isRecord(b) && typeof b.type === 'string' && !allowed.includes(b.type)) {
      out.push({
        rule: 'P6-block-allowlist',
        severity: 'fail',
        stepIndex,
        message: `Block [${i}] has type "${b.type}" — only allowlisted renderer blocks are legal (${allowed.join(', ')}).`,
      });
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// P3 — exclusion enforcement (only when enabled === true)
// ---------------------------------------------------------------------------

function checkExclusions(step: RelayWriteStep, stepIndex: number, ctx: PolicyContext): PolicyViolation[] {
  const out: PolicyViolation[] = [];
  const ex = ctx.exclusions;
  if (!ex || !ex.enabled || ex.items.length === 0) return out;
  const keys = new Set(ex.items);
  if (step.op === 'create_lesson' || step.op === 'create_practice') {
    const targets: string[] =
      step.op === 'create_lesson'
        ? (step.lesson.targetVocab ?? []).map((v) => v.word)
        : (step.focus ?? []);
    for (const t of targets) {
      if (keys.has(t)) {
        out.push({
          rule: 'P3-do-not-reteach',
          severity: 'fail',
          stepIndex,
          message: `"${t}" is on the do-not-reteach exclusion list — never teach it as the lesson objective.`,
        });
      }
    }
    const grammar: string[] = step.op === 'create_lesson' ? (step.lesson.grammarRefs ?? []) : [];
    for (const g of grammar) {
      if (keys.has(g)) {
        out.push({
          rule: 'P3-do-not-reteach',
          severity: 'fail',
          stepIndex,
          message: `Grammar "${g}" is on the do-not-reteach exclusion list — pick a different focus structure.`,
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// P5 — archive gating
// ---------------------------------------------------------------------------

function checkArchiveApproval(step: RelayWriteStep, stepIndex: number, ctx: PolicyContext): PolicyViolation[] {
  if (step.op !== 'archive_lesson') return [];
  const refMap = ctx.sessionRefMap ?? {};
  const approved = ctx.approvedDestructive ?? [];
  const covered = approved.some((a) =>
    a.lessonIds.some((id) => sameTarget(id, step.id, refMap) || id === step.id),
  );
  if (!covered) {
    return [
      {
        rule: 'P5-archive-needs-approved-ask',
        severity: 'fail',
        stepIndex,
        message: `archive_lesson ("${step.id}") requires an APPROVED ask_human of kind "destructive-confirm" whose affectedInventory covers this lesson, within the same taskGroupId.`,
      },
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------
// P4 — declared update modes (defense in depth; the schemas enforce presence)
// ---------------------------------------------------------------------------

function checkUpdateModeDeclared(step: RelayWriteStep, stepIndex: number): PolicyViolation[] {
  const mode = step.op === 'update_lesson' || step.op === 'upsert_vocab_group' ? step.mode : step.op === 'set_note' ? step.mode : undefined;
  if (mode === undefined) return [];
  if (mode !== 'merge' && mode !== 'replace') {
    return [
      {
        rule: 'P4-update-mode-declared',
        severity: 'fail',
        stepIndex,
        message: `${step.op} must declare mode "merge" or "replace".`,
      },
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------
// The L3 gate
// ---------------------------------------------------------------------------

/**
 * L3 policy check for ONE validated write step. Returns every violation
 * (fail-severity blocks the step; warn-severity is advisory only).
 */
export function checkWritePolicy(step: RelayWriteStep, stepIndex: number, ctx: PolicyContext): PolicyViolation[] {
  const out: PolicyViolation[] = [];
  // P1 + P2: smuggled-semantics scan over the whole step payload.
  scanPayloadKeys(step, '', out, stepIndex);
  // P3: do-not-reteach enforcement (only when the master switch is ON).
  out.push(...checkExclusions(step, stepIndex, ctx));
  // P4: declared mutation modes.
  out.push(...checkUpdateModeDeclared(step, stepIndex));
  // P5: archive approval gate.
  out.push(...checkArchiveApproval(step, stepIndex, ctx));
  // P6: block allowlist (create_lesson payloads only).
  if (step.op === 'create_lesson') {
    out.push(...checkLessonBlocks(step.lesson.blocks, stepIndex));
  }
  return out;
}

/**
 * Whole-plan structural check (P7 + a plan-wide P1/P2 sweep). Called once per
 * round before the walk; per-step policy runs again inside the compile.
 */
export function checkPlanPolicy(plan: RelayPlan, ctx: PolicyContext): PolicyViolation[] {
  const out: PolicyViolation[] = [];
  const allowWrite = ctx.scopeAllowWrite ?? plan.scope?.allowWrite ?? true;
  if (!allowWrite) {
    const writeIdx = plan.steps
      .map((s, i) => ({ s, i }))
      .filter(({ s }) => isWriteStep(s))
      .map(({ i }) => i + 1);
    if (writeIdx.length) {
      out.push({
        rule: 'P7-read-only-scope',
        severity: 'fail',
        message: `scope.allowWrite is false — this round is sandboxed to READ-only, but step(s) ${writeIdx.join(', ')} are write ops.`,
      });
    }
  }
  // plan-wide smuggled-semantics sweep (steps validated ⇒ shapes known; the
  // recursive scan still catches patch-internal keys)
  plan.steps.forEach((step, i) => {
    if (isWriteStep(step)) scanPayloadKeys(step, '', out, i);
  });
  return out;
}

/** Type guard: a step is a write op. */
export function isWriteStep(step: RelayStep): step is RelayWriteStep {
  return (
    step.op === 'create_lesson' ||
    step.op === 'update_lesson' ||
    step.op === 'link_lessons' ||
    step.op === 'upsert_curriculum_node' ||
    step.op === 'set_recommended_next' ||
    step.op === 'create_practice' ||
    step.op === 'create_exam' ||
    step.op === 'create_note' ||
    step.op === 'append_note' ||
    step.op === 'set_note' ||
    step.op === 'upsert_vocab_group' ||
    step.op === 'analyze_passage' ||
    step.op === 'enrich_word' ||
    step.op === 'update_exclusions' ||
    step.op === 'archive_lesson'
  );
}
