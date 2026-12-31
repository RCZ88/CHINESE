/**
 * HANZI LAB v5 — the Relay Loop executor (`hanzi.plan.v1` → `hanzi.report.v1`).
 *
 * Execution model (V5 relay protocol):
 *
 *   L0  validate the plan against the registry          (compiler.validatePlanInput)
 *   L6  idempotence hash BEFORE the step walk            (hash.relayStepHash —
 *       a re-pasted identical plan returns the recorded report VERBATIM)
 *   --  step walk (ONE pass, index-aligned report steps):
 *         FLOW   stage/note/role      → recorded (stages grouping)
 *         READ   11 read ops         → executed immediately, shaped by view
 *         STOP   ask_human/fixbatch  → answered? continue : halt 'waiting-human'
 *         WRITE  L1–L3 compile       → Phase 1 materialization (refs, ULIDs,
 *                                      before-snapshots, undoOps) OUTSIDE any
 *                                      transaction
 *   --  Phase 2: ONE `store.commitAtomic(commit)` — the store runs the single
 *       Dexie transaction (zero non-Dexie awaits inside); Node/MCP stores
 *       stage the same write set for browser review instead.
 *
 * Commit policy per round (atomicity is per-round, not per-step):
 *   · stageOnly (default UI path) → all writes staged for review
 *   · any always-pause op (update_lesson replace · set_note replace ·
 *     archive_lesson) → the WHOLE round stages (never auto-applied)
 *   · fastRelay + purely additive writes → one atomic commit
 *   · read-only rounds → 'read-only', session row persisted alone
 *
 * Failure transparency: a failed step's first 3 error strings ride VERBATIM
 * inside its `detail` (Tier 0 — never compressed by report.ts).
 */

import { ulid } from 'ulid';
import type {
  AiActionBatch,
  AiEnrichmentRow,
  CurriculumNodeRow,
  ExclusionConfig,
  ExamRunRow,
  LessonRelationRow,
  LessonRelationType,
  LessonRow,
  NoteRow,
  PassageAnalysisRow,
  RelayRoundLog,
  RelaySessionRow,
  VocabGroupRow,
} from '../domain/types';
import type { AiTransport } from '../aibridge/types';
import type { RelayPlan, RelayStep, RelayWriteStep } from './registry';
import {
  RELAY_PLAN_FORMAT,
  isRecord,
  truncate,
  type RelayCommitStatus,
  type RelayReport,
  type RelayUndoOp,
  type ReportAnswer,
  type ReportStage,
  type ReportStep,
} from './contracts';
import {
  compileWriteStep,
  stepRefs,
  validatePlanInput,
  type CompiledWritePayload,
  type L2Deps,
} from './compiler';
import { checkPlanPolicy, checkWritePolicy, isWriteStep, type PolicyContext, type PolicyViolation } from './policy';
import { relayStepHash } from './hash';
import {
  RELAY_REPORT_CAP_DEFAULT,
  boundData,
  buildRelayReport,
  compressRelayReport,
  shapeLearnerItem,
  shapeLessonsView,
  shapeMistake,
  shapeNoteRow,
  weakClusters,
  sessionHistoryLines,
  type ViewControls,
} from './report';
import type { RelayAuditInput, RelayStore, RelayWriteOp } from './store';
import { relType } from '@/lib/curriculum/compat';
import { nodeAliasesFor } from '@/lib/curriculum/compat';

void RELAY_PLAN_FORMAT; // re-export anchor (validated inside validatePlanInput)

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type RelayExecuteOptions = {
  transport?: AiTransport;
  /** opt-in: auto-commit purely additive drafts without pausing for review */
  fastRelay?: boolean;
  /** compile WRITEs to a preview, never commit (the safe default UI path) */
  stageOnly?: boolean;
  /** $refs the user unchecked — producing/consuming steps cascade to 'skipped-by-user' */
  uncheckedRefs?: string[];
  /** answers to prior ask_human stops; destructive-confirms enable archive_lesson */
  answers?: { questionId: string; answer: string }[];
  /** report char cap (default 12,000) */
  reportCap?: number;
};

export type StagedPreview = {
  taskGroupId: string;
  round: number;
  /** canonical L6 step hash of the staged plan — registered on approval */
  stepHash: string;
  writes: RelayWriteOp[];
  undoOps: RelayUndoOp[];
  batch: AiActionBatch;
  /** the staged report (commitStatus 'waiting-human') as persisted */
  report: RelayReport;
  /** what each write op was for (step number + op) — UI diff lines */
  sources: Array<{ step: string; op: string; summary: string }>;
};

export type RelayExecutionOutcome = {
  report: RelayReport;
  session: RelaySessionRow;
  round: number;
  /** RelayWriteOps committed (0 for read-only / staged / rejected rounds) */
  writeCount: number;
  undoBatchId?: string;
  /** present when writes compiled but did NOT commit (staged for review) */
  stagedPreview?: StagedPreview;
};

/** Pure: which steps produce/consume which $refs — the UI checkbox cascade. */
export function planStepDependencies(
  plan: Pick<RelayPlan, 'steps'>,
): Array<{ stepIndex: number; ref?: string; dependsOnRefs: string[] }> {
  return plan.steps.map((step, i) => {
    const refs = stepRefs(step as RelayStep);
    return { stepIndex: i, ref: refs.produces, dependsOnRefs: refs.consumes };
  });
}

/**
 * Apply a previously staged preview atomically (the "Approve Selected" path).
 * Re-uses the Phase-1 batch + undo ledger, flips the round's report to
 * committed, and registers the L6 step hash.
 */
export async function commitStagedPreview(
  preview: StagedPreview,
  store: RelayStore,
  transport: AiTransport = 'manual',
): Promise<RelayExecutionOutcome> {
  const session = await store.getRelaySession(preview.taskGroupId);
  if (!session) throw new Error(`commitStagedPreview: relay session ${preview.taskGroupId} not found`);
  const report: RelayReport = {
    ...preview.report,
    commitStatus: 'committed',
    steps: preview.report.steps.map((s) => (s.state === 'waiting' ? { ...s, state: 'done' as const } : s)),
  };
  const logged = session.rounds.find((r) => r.round === preview.round);
  const roundLog: RelayRoundLog = { round: preview.round, plan: logged?.plan ?? null, report, at: Date.now() };
  const rounds = session.rounds.some((r) => r.round === preview.round)
    ? session.rounds.map((r) => (r.round === preview.round ? roundLog : r))
    : [...session.rounds, roundLog];
  const updated: RelaySessionRow = {
    ...session,
    rounds,
    stepHashes: { ...session.stepHashes, [preview.stepHash]: preview.round },
    updatedAt: Date.now(),
  };
  const audit: RelayAuditInput = {
    actor: 'user',
    category: 'sync',
    action: `relay-round-${preview.round}-committed`,
    subject: preview.taskGroupId,
    detail: `Approved staged relay round ${preview.round} — ${preview.writes.length} write(s).`,
    payload: { batchId: preview.batch.mutationBatchId, writes: preview.writes.length },
  };
  await store.commitAtomic({
    writes: preview.writes,
    batch: { ...preview.batch, transport },
    session: updated,
    audit,
  });
  return {
    report,
    session: updated,
    round: preview.round,
    writeCount: preview.writes.length,
    undoBatchId: preview.batch.id,
  };
}

// ---------------------------------------------------------------------------
// Executor
// ---------------------------------------------------------------------------

const ALWAYS_PAUSE_OPS = new Set(['archive_lesson']);

type StepReport = Omit<ReportStep, 'detail'> & { detail: string };
type StageAcc = ReportStage & { _steps: number[] };

export async function executeRelayPlan(
  input: { planJson?: unknown; plan?: RelayPlan },
  store: RelayStore,
  opts: RelayExecuteOptions = {},
): Promise<RelayExecutionOutcome> {
  const raw = input.plan ?? input.planJson;

  // ---- L0 ------------------------------------------------------------------
  const l0 = validatePlanInput(raw);
  if (!l0.ok) {
    return rejectedOutcome(store, raw, l0.details, opts);
  }
  const plan = l0.plan;

  // ---- session load / create ----------------------------------------------
  const now = Date.now();
  const existing = await store.getRelaySession(plan.taskGroupId);
  const round = (existing?.rounds.length ?? 0) + 1;
  const roundBatchId = ulid();
  const session: RelaySessionRow = existing
    ? {
        ...existing,
        taskTitle: plan.taskTitle,
        activeChatLabel: plan.signature?.by ?? existing.activeChatLabel,
        status: 'active',
        updatedAt: now,
      }
    : {
        id: plan.taskGroupId,
        taskTitle: plan.taskTitle,
        status: 'active',
        activeChatLabel: plan.signature?.by,
        lastSyncedEventId: undefined,
        refMap: {},
        stepHashes: {},
        rounds: [],
        createdAt: now,
        updatedAt: now,
      };

  // ---- L6 idempotence (verbatim replay) -------------------------------------
  const stepHash = await relayStepHash(plan.taskGroupId, plan.steps);
  const priorRound = session.stepHashes[stepHash];
  if (priorRound !== undefined) {
    const recorded = session.rounds.find((r) => r.round === priorRound);
    if (recorded && isRecord(recorded.report)) {
      return {
        report: recorded.report as unknown as RelayReport,
        session,
        round: priorRound,
        writeCount: 0,
      };
    }
  }

  // ---- answers → pending asks; approvals for destructive confirms -----------
  const answers = new Map((opts.answers ?? []).map((a) => [a.questionId, a.answer]));
  const approvedDestructive = collectApprovals(plan, session, answers);

  // ---- plan-level policy (L3/L4 sweep) --------------------------------------
  const exclusions = await store.getExclusions();
  const policyCtx: PolicyContext = {
    exclusions: {
      enabled: exclusions.enabled,
      items: exclusions.items.filter((it) => it.enabled).map((it) => it.key),
    },
    approvedDestructive,
    sessionRefMap: session.refMap,
    scopeAllowWrite: plan.scope?.allowWrite ?? true,
  };
  const planViolations = checkPlanPolicy(plan, policyCtx).filter((v) => v.severity === 'fail');

  // ---- L2 dependency context (shared across write steps) --------------------
  let cachedLessons: LessonRow[] | null = null;
  let cachedLearnerKeys: string[] | null = null;
  const l2DepsFor = async (): Promise<L2Deps> => {
    if (!cachedLessons) cachedLessons = (await store.queryLessons({})).rows;
    if (!cachedLearnerKeys) {
      const learner = await store.queryLearner({ view: 'paged', limit: 200 });
      cachedLearnerKeys = learner.items.map((it) => it.key);
    }
    return {
      lookupWord: (w: string) => store.lookupDictionaryWord(w),
      lookupCharMeta: (c: string) => store.lookupCharMeta(c),
      getPassage: async (id: string) => {
        const p = await store.getPassage(id);
        return p ? { text: p.text, title: p.title } : undefined;
      },
      existingLessons: cachedLessons ?? [],
      candidateVocab: cachedLearnerKeys ?? [],
    };
  };

  // ---- the single step walk (report steps stay INDEX-ALIGNED with the plan) --
  const reportSteps: StepReport[] = [];
  const stateBlock: string[] = [];
  const escapeHatches: string[] = [];
  const answersOut: ReportAnswer[] = [];
  const stages: StageAcc[] = [];
  const writes: RelayWriteOp[] = [];
  const undoOps: RelayUndoOp[] = [];
  const batchSources: StagedPreview['sources'] = [];
  const produced = new Map<string, string>(); // $ref → id (this plan)
  const materializer = new Materializer(store, session, produced, roundBatchId, stateBlock, batchSources);

  let halted = false;
  let haltReason = '';
  let failedWrites = 0;
  let commitMode: 'commit' | 'stage' | 'none' = 'none';

  const resolveId = (value: string): string | undefined => {
    const p = produced.get(value);
    if (p) return p;
    if (value.startsWith('$')) return session.refMap[value];
    return value;
  };

  const currentStage = (): StageAcc => {
    if (stages.length === 0) {
      stages.push({ stage: '1', title: '(implicit)', steps: [], state: 'ran', _steps: [] });
    }
    return stages[stages.length - 1]!;
  };

  // pre-pass: WRITE commit policy for the round (atomicity is per-round)
  const unchecked = new Set(opts.uncheckedRefs ?? []);
  const writeIndices = plan.steps
    .map((s, i) => ({ step: s as RelayStep, index: i }))
    .filter(({ step }) => isWriteStep(step));
  if (writeIndices.length) {
    const hasAlwaysPause = writeIndices.some(({ step }) => {
      const w = step as RelayWriteStep;
      return (
        ALWAYS_PAUSE_OPS.has(w.op) ||
        (w.op === 'update_lesson' && w.mode === 'replace') ||
        (w.op === 'set_note' && w.mode === 'replace')
      );
    });
    commitMode = opts.stageOnly || hasAlwaysPause || !opts.fastRelay ? 'stage' : 'commit';
  }

  for (let i = 0; i < plan.steps.length; i++) {
    const step = plan.steps[i] as RelayStep;
    const stepNo = i + 1;
    const t0 = nowMs();

    if (halted) {
      reportSteps.push({ step: stepNo, op: step.op, state: 'not-run', ms: 0, detail: haltReason });
      continue;
    }

    // ---- FLOW --------------------------------------------------------------
    if (step.op === 'stage') {
      stages.push({ stage: String(stages.length + 1), title: step.name, steps: [], state: 'ran', _steps: [] });
      reportSteps.push({
        step: stepNo,
        op: step.op,
        state: 'done',
        ms: ms(t0),
        detail: `stage "${step.name}"${step.note ? ` — ${truncate(step.note, 140)}` : ''}`,
      });
      continue;
    }
    if (step.op === 'note' || step.op === 'role') {
      currentStage()._steps.push(i);
      const detail =
        step.op === 'note'
          ? truncate(step.text, 200)
          : `role: ${truncate(step.summary, 120)} · goals: ${step.activeGoals.slice(0, 4).join('; ')}`;
      reportSteps.push({ step: stepNo, op: step.op, state: 'done', ms: ms(t0), detail });
      continue;
    }

    // ---- STOP ---------------------------------------------------------------
    if (step.op === 'ask_human' || step.op === 'fixbatch') {
      if (step.op === 'fixbatch') {
        halted = true;
        haltReason = `fixbatch requested — repair prompt for round ${step.round}`;
        reportSteps.push({ step: stepNo, op: step.op, state: 'waiting', ms: ms(t0), detail: haltReason });
        continue;
      }
      const answered = answers.get(step.questionId);
      if (answered !== undefined) {
        answersOut.push({ questionId: step.questionId, answer: answered });
        reportSteps.push({ step: stepNo, op: step.op, state: 'done', ms: ms(t0), detail: `answered: ${truncate(answered, 160)}` });
        continue;
      }
      halted = true;
      haltReason = `ask_human "${step.questionId}" awaits an answer (kind: ${step.kind})`;
      reportSteps.push({
        step: stepNo,
        op: step.op,
        state: 'waiting',
        ms: ms(t0),
        target: step.affectedInventory?.length ? `${step.affectedInventory.length} affected` : undefined,
        detail: truncate(step.prompt, 200),
      });
      continue;
    }

    // ---- WRITE --------------------------------------------------------------
    if (isWriteStep(step)) {
      const wstep = step as RelayWriteStep;
      currentStage()._steps.push(i);

      // cascade: unchecked $ref producers/consumers → skipped-by-user
      const refs = stepRefs(wstep);
      const selfUnchecked =
        (refs.produces !== undefined && unchecked.has(refs.produces)) || refs.consumes.some((r) => unchecked.has(r));
      if (selfUnchecked) {
        const ref = refs.produces ?? refs.consumes.find((r) => unchecked.has(r));
        reportSteps.push({
          step: stepNo,
          op: wstep.op,
          state: 'skipped-by-user',
          ms: ms(t0),
          detail: `unchecked $ref ${ref} — step and its dependents skipped`,
        });
        continue;
      }
      if (plan.scope?.allowWrite === false) {
        reportSteps.push({ step: stepNo, op: wstep.op, state: 'skipped', ms: ms(t0), detail: 'scope.allowWrite=false — read-only sandbox' });
        continue;
      }

      // L3 policy gate (per step)
      const gate: PolicyViolation[] = checkWritePolicy(wstep, i, policyCtx);
      const gateFails = gate.filter((v) => v.severity === 'fail');
      if (gateFails.length) {
        failedWrites += 1;
        reportSteps.push({ step: stepNo, op: wstep.op, state: 'failed', ms: ms(t0), detail: firstErrors(gateFails.map((g) => `${g.rule}: ${g.message}`)) });
        continue;
      }

      // L1 + L2 compile
      const available = new Set<string>([...Object.keys(session.refMap), ...produced.keys()]);
      const compile = await compileWriteStep(wstep, i, { available }, await l2DepsFor(), policyCtx);
      if (!compile.ok) {
        failedWrites += 1;
        reportSteps.push({ step: stepNo, op: wstep.op, state: 'failed', ms: ms(t0), detail: firstErrors(compile.errors) });
        continue;
      }

      // Phase 1 materialization (OUTSIDE any transaction)
      const mat = await materializer.materialize(wstep, i, compile.compiled);
      undoOps.push(...mat.undoOps);
      writes.push(...mat.writes);
      reportSteps.push({
        step: stepNo,
        op: wstep.op,
        state: commitMode === 'stage' ? 'waiting' : 'done',
        ms: ms(t0),
        target: mat.target,
        detail: mat.detail,
        changed: mat.changed,
      });
      continue;
    }

    // ---- READ ---------------------------------------------------------------
    const readResult = await executeReadStep(step, store, session, escapeHatches);
    currentStage()._steps.push(i);
    reportSteps.push({
      step: stepNo,
      op: step.op,
      state: readResult.state,
      ms: ms(t0),
      detail: readResult.detail,
      data: readResult.data,
    });
  }

  // ---- commit decision + Phase 2 ----------------------------------------------
  let commitStatus: RelayCommitStatus;
  let undoBatchId: string | undefined;
  let stagedPreview: StagedPreview | undefined;

  const hasWrites = writes.length > 0;

  if (halted) commitStatus = 'waiting-human';
  else if (planViolations.length) commitStatus = 'rejected';
  else if (!hasWrites) commitStatus = 'read-only';
  else if (commitMode === 'stage') commitStatus = 'waiting-human';
  else commitStatus = failedWrites > 0 ? 'partial-commit' : 'committed';

  const batch: AiActionBatch | undefined = hasWrites
    ? {
        id: ulid(),
        mutationBatchId: roundBatchId,
        task: 'autonomous-bundle',
        transport: opts.transport ?? 'manual',
        summary: `${plan.taskTitle} — ${writes.length} write(s), round ${round}`,
        appliedAt: Date.now(),
        undone: false,
        // RelayUndoOp widens the legacy union with restore-row; the relay undo
        // path (RelayStore.applyUndoOp) understands the full set.
        undoOps: undoOps as AiActionBatch['undoOps'],
      }
    : undefined;

  const finalStages: ReportStage[] = stages.map(({ _steps, ...st }) => ({
    ...st,
    steps: _steps.map((n) => n + 1),
    state: _steps.length ? 'ran' : 'waiting',
  }));

  let report = buildRelayReport({
    taskGroupId: plan.taskGroupId,
    round,
    commitStatus,
    sessionHistory: sessionHistoryLines(session.rounds),
    stateBlock,
    steps: reportSteps,
    stages: finalStages,
    answers: answersOut,
    escapeHatches,
  });

  // register L6 only for rounds that persist definitively
  if (commitStatus === 'committed' || commitStatus === 'read-only' || commitStatus === 'partial-commit') {
    session.stepHashes[stepHash] = round;
  }
  if (plan.session.status === 'complete' && !halted) session.status = 'completed';
  session.refMap = { ...session.refMap, ...Object.fromEntries(produced) };
  session.rounds = [...session.rounds, { round, plan: plan as unknown, report, at: Date.now() }];
  session.updatedAt = Date.now();

  const audit: RelayAuditInput = {
    actor: 'user',
    category: 'sync',
    action: `relay-round-${round}-${commitStatus}`,
    subject: plan.taskGroupId,
    detail: `Relay round ${round} ${commitStatus} — ${writes.length} write(s)${failedWrites ? `, ${failedWrites} failed` : ''}.`,
    payload: { batchId: roundBatchId, writes: writes.length, failed: failedWrites },
  };

  if (commitStatus === 'committed' || commitStatus === 'partial-commit') {
    await store.commitAtomic({ writes, batch, session, audit });
    undoBatchId = batch?.id;
  } else {
    if (commitStatus === 'waiting-human' && hasWrites && batch) {
      stagedPreview = { taskGroupId: plan.taskGroupId, round, stepHash, writes, undoOps, batch, report, sources: batchSources };
    }
    // read-only / staged / rejected: persist the session row alone (single-table
    // write — inherently atomic in IndexedDB)
    await store.putRelaySession(session);
  }

  report = compressRelayReport(report, opts.reportCap ?? RELAY_REPORT_CAP_DEFAULT);
  return {
    report,
    session,
    round,
    writeCount: commitStatus === 'committed' || commitStatus === 'partial-commit' ? writes.length : 0,
    undoBatchId,
    stagedPreview,
  };
}

// ---------------------------------------------------------------------------
// READ step execution (immediate, shaped, escape-hatched)
// ---------------------------------------------------------------------------

async function executeReadStep(
  step: RelayStep,
  store: RelayStore,
  session: RelaySessionRow,
  escapeHatches: string[],
): Promise<{ state: ReportStep['state']; detail: string; data?: unknown }> {
  try {
    switch (step.op) {
      case 'query_lessons': {
        const slice = await store.queryLessons(step);
        const controls: ViewControls = { view: step.view, limit: step.limit, offset: step.offset, fields: step.fields };
        const rows = shapeLessonsView(slice.rows, controls, { completedIds: slice.completedIds });
        if ((step.offset ?? 0) + rows.length < slice.total) {
          escapeHatches.push(`{"op":"query_lessons","offset":${(step.offset ?? 0) + rows.length}}`);
        }
        return { state: 'read', detail: `${rows.length}/${slice.total} lessons`, data: rows };
      }
      case 'inspect_lesson': {
        const id = step.id.startsWith('$') ? session.refMap[step.id] : step.id;
        const row = id ? await store.inspectLesson(id) : undefined;
        if (!row) return { state: 'failed', detail: `lesson "${step.id}" not found` };
        const graph = await store.queryGraph({ lessonId: row.id, depth: 1 });
        const full: Record<string, unknown> = {
          ...row,
          relations: graph.relations.map((r) => ({ from: r.fromLessonId, to: r.toLessonId, kind: relType(r) })),
        };
        return { state: 'read', detail: `lesson ${row.id} (${row.blocks?.length ?? 0} blocks)`, data: boundData(full, step.max_chars) };
      }
      case 'query_learner': {
        const res = await store.queryLearner(step);
        if (step.view === 'weak_clusters') {
          const clusters = weakClusters(res.items);
          return { state: 'read', detail: `${clusters.length} weak cluster(s)`, data: clusters };
        }
        if (step.view === 'recent_mistakes') {
          const mistakes = res.mistakes.slice(step.offset ?? 0, (step.offset ?? 0) + (step.limit ?? 40));
          return { state: 'read', detail: `${mistakes.length} recent mistake(s)`, data: mistakes.map(shapeMistake) };
        }
        const items = res.items.slice(step.offset ?? 0).slice(0, step.limit ?? 100).map(shapeLearnerItem);
        return { state: 'read', detail: `${items.length} learner item(s)`, data: items };
      }
      case 'query_graph': {
        const slice = await store.queryGraph(step);
        return {
          state: 'read',
          detail: `${slice.lessons.length} node(s), ${slice.relations.length} edge(s)`,
          data: {
            lessons: shapeLessonsView(slice.lessons, { view: 'summary' }),
            edges: slice.relations,
            recommended: slice.recommended,
          },
        };
      }
      case 'query_dictionary': {
        const lookup = await store.queryDictionary(step.terms);
        return { state: 'read', detail: `${lookup.entries.length} hit(s), ${lookup.misses.length} miss(es)`, data: lookup };
      }
      case 'query_notes': {
        const notes = await store.queryNotes(step.noteIds);
        const shaped = notes.map((n) => shapeNoteRow(n, step.view));
        return { state: 'read', detail: `${shaped.length} note(s)`, data: shaped };
      }
      case 'get_exclusions': {
        const cfg = await store.getExclusions();
        return {
          state: 'read',
          detail: `${cfg.enabled ? 'enabled' : 'disabled'} · ${cfg.items.length} item(s)`,
          data: { enabled: cfg.enabled, autoIncludeMastered: cfg.autoIncludeMastered, items: cfg.items.map((i) => i.key) },
        };
      }
      case 'get_delta': {
        const delta = await store.getDelta(session, step.sinceRound ?? 0);
        return { state: 'read', detail: `delta since round ${step.sinceRound ?? 0}`, data: boundData(delta, step.max_chars) };
      }
      case 'selfcheck': {
        const check = await store.selfcheck();
        return {
          state: 'read',
          detail: `${check.lessons} lessons · ${check.orphanRelations} orphan edge(s) · ${check.pendingStagedChangesets} staged`,
          data: check,
        };
      }
      case 'coverage': {
        const cov = await store.coverage(step.by, step.track);
        return { state: 'read', detail: `coverage by ${step.by}`, data: cov };
      }
      case 'report': {
        const prior = await store.relayReport(session, step.round, step.max_chars);
        if (!prior) return { state: 'failed', detail: `round ${step.round} has no recorded report` };
        return { state: 'read', detail: `round ${step.round} report re-fetched`, data: prior };
      }
      default:
        return { state: 'failed', detail: `op "${(step as { op: string }).op}" is not a READ op` };
    }
  } catch (err) {
    return { state: 'failed', detail: `READ failed: ${errorText(err)}` };
  }
}

// ---------------------------------------------------------------------------
// Phase 1 materializer — compiled payloads → RelayWriteOps + UndoOps
// (everything here runs OUTSIDE the atomic transaction; the store's
//  commitAtomic applies the assembled write set in Phase 2)
// ---------------------------------------------------------------------------

class Materializer {
  constructor(
    private store: RelayStore,
    private session: RelaySessionRow,
    private produced: Map<string, string>,
    private roundBatchId: string,
    private stateBlock: string[],
    private sources: StagedPreview['sources'],
  ) {}

  private resolve(value: string): string | undefined {
    const p = this.produced.get(value);
    if (p) return p;
    if (value.startsWith('$')) return this.session.refMap[value];
    return value;
  }

  private entity(id: string, title: string, status: string, links = 0): void {
    this.stateBlock.push([id, title, status, '0', '', String(links)].filter((x) => x !== '').join(' | '));
  }

  async materialize(
    step: RelayWriteStep,
    stepIndex: number,
    compiled: CompiledWritePayload,
  ): Promise<{
    writes: RelayWriteOp[];
    undoOps: RelayUndoOp[];
    detail: string;
    target?: string;
    changed?: ReportStep['changed'];
  }> {
    const writes: RelayWriteOp[] = [];
    const undoOps: RelayUndoOp[] = [];
    const now = Date.now();
    const stepNo = stepIndex + 1;

    switch (step.op) {
      case 'create_lesson': {
        const lesson = (compiled as { op: 'create_lesson'; lesson: Record<string, unknown> }).lesson;
        const id = `les_${ulid().toLowerCase()}`;
        const row = {
          ...lesson,
          id,
          source: 'ai-generated',
          createdAt: now,
          updatedAt: now,
          chapterId: step.chapterId ?? (lesson as { chapterId?: string }).chapterId,
          difficulty: step.difficulty ?? 'standard',
          difficultySource: 'ai' as const,
          batchId: this.roundBatchId,
          kind: ((lesson as { kind?: string }).kind ?? 'standalone') as LessonRow['kind'],
        } as unknown as LessonRow;
        if (step.ref) this.produced.set(step.ref, id);
        writes.push({ kind: 'putLesson', row });
        undoOps.push({ op: 'delete-row', table: 'lessons', id });
        this.entity(id, String(row.title ?? ''), 'created', 0);
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `lesson "${row.title}"` });
        const vocabCount = Array.isArray(row.targetVocab) ? row.targetVocab.length : 0;
        return {
          writes,
          undoOps,
          detail: `lesson "${row.title}" materialized (${vocabCount} targets)`,
          target: `${step.ref ?? ''} -> ${id}`.trim(),
          changed: step.ref ? [{ ref: step.ref, id, status: 'created' }] : [{ id, status: 'created' }],
        };
      }
      case 'update_lesson': {
        const id = this.resolve(step.id);
        if (!id) return { writes, undoOps, detail: `unresolvable id "${step.id}"`, target: step.id };
        const before = await this.store.getLesson(id);
        if (!before) return { writes, undoOps, detail: `lesson "${id}" not found`, target: id };
        const patch = step.patch as Record<string, unknown>;
        const after = (step.mode === 'merge' ? deepMerge(before, patch) : { ...before, ...patch }) as LessonRow;
        writes.push({ kind: 'putLesson', row: { ...after, id, updatedAt: now } });
        undoOps.push({ op: 'restore-row', table: 'lessons', id, before });
        const dropped = step.mode === 'replace' ? arrayDrops(before as unknown as Record<string, unknown>, patch) : [];
        this.entity(id, before.title, 'updated', 0);
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `update lesson ${id} (${step.mode})` });
        return {
          writes,
          undoOps,
          detail: `lesson ${id} ${step.mode}-updated${dropped.length ? ` — dropped: ${dropped.slice(0, 3).join(', ')}` : ''}`,
          target: id,
          changed: [{ id, status: 'updated', dropped: dropped.length > 0 }],
        };
      }
      case 'link_lessons': {
        let made = 0;
        let firstEdgeError = '';
        for (const edge of step.edges) {
          const from = this.resolve(edge.from);
          const to = this.resolve(edge.to);
          if (!from || !to) {
            firstEdgeError ||= `edge ${edge.from} -> ${edge.to}: unresolvable endpoint`;
            continue;
          }
          const rel: LessonRelationRow = {
            id: `rel_${ulid().toLowerCase()}`,
            fromLessonId: from,
            toLessonId: to,
            relation: edge.kind as LessonRelationType,
            relationType: edge.kind as LessonRelationType,
            batchId: this.roundBatchId,
            note: edge.note,
            createdAt: now,
          };
          writes.push({ kind: 'putRelations', rows: [rel] });
          undoOps.push({ op: 'delete-row', table: 'lessonRelations', id: rel.id });
          made += 1;
        }
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `${made}/${step.edges.length} edge(s)` });
        return {
          writes,
          undoOps,
          detail: `${made}/${step.edges.length} edges materialized${firstEdgeError ? `; ${firstEdgeError}` : ''}`,
          changed: [{ id: String(made), status: 'linked' }],
        };
      }
      case 'upsert_curriculum_node': {
        const id = step.id ?? `node_${ulid().toLowerCase()}`;
        const before = await this.store.getCurriculumNode(id);
        const attachIds = (step.attachLessonRefs ?? []).map((r) => this.resolve(r)).filter((x): x is string => !!x);
        const row: CurriculumNodeRow = {
          id,
          parentId: step.parentId ?? null,
          ...nodeAliasesFor({ kind: step.kind, order: step.order }),
          title: step.title,
          track: step.track,
          order: step.order,
          attachLessonIds: attachIds,
          createdAt: before?.createdAt ?? now,
          updatedAt: now,
        };
        if (step.ref) this.produced.set(step.ref, id);
        writes.push({ kind: 'upsertCurriculumNode', row });
        undoOps.push({ op: 'restore-curriculum-node', id, before: before ?? null });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `node "${step.title}"` });
        return {
          writes,
          undoOps,
          detail: `curriculum node "${step.title}" ${before ? 'updated' : 'created'}`,
          target: id,
          changed: [{ id, status: before ? 'updated' : 'created' }],
        };
      }
      case 'set_recommended_next': {
        const resolved = step.lessonIds.map((r) => this.resolve(r)).filter((x): x is string => !!x);
        const before = await this.store.getMetaValue('recommendedNextLessonIds');
        writes.push({ kind: 'setRecommended', ids: resolved });
        undoOps.push({ op: 'restore-meta', key: 'recommendedNextLessonIds', before: before ?? null });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `${resolved.length} recommended` });
        return {
          writes,
          undoOps,
          detail: `${resolved.length} recommended-next id(s) set`,
          changed: resolved.map((id) => ({ id, status: 'recommended' })),
        };
      }
      case 'create_practice': {
        const payload = practiceLessonPayload(step, this.roundBatchId);
        if (step.ref) this.produced.set(step.ref, payload.id);
        writes.push({ kind: 'putLesson', row: payload });
        undoOps.push({ op: 'delete-row', table: 'lessons', id: payload.id });
        this.entity(payload.id, payload.title, 'created', 0);
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `practice "${step.title}"` });
        return {
          writes,
          undoOps,
          detail: `practice lesson "${step.title}" (${(step.exercises ?? []).length} exercise(s))`,
          target: payload.id,
          changed: [{ id: payload.id, status: 'created' }],
        };
      }
      case 'create_exam': {
        const runId = `examrun_${ulid().toLowerCase()}`;
        const row = {
          id: runId,
          title: step.title,
          blueprint: step.blueprint,
          hskTrack: step.hskTrack,
          level: step.level,
          pinyinRule: step.pinyinRule,
          timeLimitMinutes: step.timeLimitMinutes ?? 20,
          items: step.items.map((it, n) => ({
            id: it.id || `${runId}_${n}`,
            kind: it.kind,
            section: it.section,
            prompt: it.prompt,
            promptHanzi: it.promptHanzi,
            options: it.options,
            answer: it.answer,
            accepted: it.accepted,
            explanation: it.explanation,
            dimension: (it.dimension ?? 'overall'),
          })),
          status: 'in-progress',
          createdAt: now,
          integrity: { timed: true, tabSwitches: 0, pasteEvents: 0, dictionaryDisabled: true },
        } as unknown as ExamRunRow;
        if (step.ref) this.produced.set(step.ref, runId);
        writes.push({ kind: 'putExam', row });
        undoOps.push({ op: 'delete-row', table: 'examRuns', id: runId });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `exam "${step.title}"` });
        return {
          writes,
          undoOps,
          detail: `exam "${step.title}" (${row.items.length} items)`,
          target: runId,
          changed: [{ id: runId, status: 'created' }],
        };
      }
      case 'create_note': {
        const noteId = `note_${ulid().toLowerCase()}`;
        const body = step.lessonId ? `> linked lesson: ${step.lessonId}\n\n${step.body}` : step.body;
        const row: NoteRow = { id: noteId, title: step.title, body, tags: step.tags ?? ['ai'], createdAt: now, updatedAt: now };
        if (step.ref) this.produced.set(step.ref, noteId);
        writes.push({ kind: 'putNote', row });
        undoOps.push({ op: 'delete-row', table: 'notes', id: noteId });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `note "${step.title}"` });
        return {
          writes,
          undoOps,
          detail: `note "${step.title}" created`,
          target: noteId,
          changed: [{ id: noteId, status: 'created' }],
        };
      }
      case 'append_note': {
        const id = this.resolve(step.id);
        if (!id) return { writes, undoOps, detail: `unresolvable note id "${step.id}"` };
        const before = await this.store.getNote(id);
        if (!before) return { writes, undoOps, detail: `note "${id}" not found`, target: id };
        const row: NoteRow = { ...before, body: `${before.body}\n\n${step.markdown}`, updatedAt: now };
        writes.push({ kind: 'putNote', row });
        undoOps.push({ op: 'restore-note', id, before });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `append ${step.markdown.length} chars to ${id}` });
        return {
          writes,
          undoOps,
          detail: `appended ${step.markdown.length} chars to note ${id}`,
          target: id,
          changed: [{ id, status: 'appended' }],
        };
      }
      case 'set_note': {
        const id = this.resolve(step.id);
        if (!id) return { writes, undoOps, detail: `unresolvable note id "${step.id}"` };
        const before = await this.store.getNote(id);
        if (!before) return { writes, undoOps, detail: `note "${id}" not found`, target: id };
        const row: NoteRow =
          step.mode === 'merge'
            ? { ...before, ...definedOnly({ title: step.title, body: step.body, tags: step.tags }), updatedAt: now }
            : { ...before, title: step.title ?? before.title, body: step.body ?? '', tags: step.tags ?? before.tags, updatedAt: now };
        writes.push({ kind: 'putNote', row });
        undoOps.push({ op: 'restore-note', id, before });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `set note ${id} (${step.mode})` });
        return {
          writes,
          undoOps,
          detail: `note ${id} ${step.mode}-set (prior body ${before.body.length} chars)`,
          target: id,
          changed: [{ id, status: 'updated' }],
        };
      }
      case 'upsert_vocab_group': {
        const c = (compiled as { op: 'upsert_vocab_group'; items: Array<{ entityType: 'character' | 'word' | 'structure'; key: string; personalNote?: string }>; droppedCount: number });
        const existing = step.id ? await this.store.getVocabGroup(this.resolve(step.id) ?? step.id) : await this.store.getVocabGroup(step.name);
        const gid = existing?.id ?? `grp_${ulid().toLowerCase()}`;
        const newItems = c.items.map((it) => ({
          entityType: it.entityType,
          key: it.key,
          addedAt: now,
          personalNote: it.personalNote,
        })) as VocabGroupRow['items'];
        const items =
          !existing || step.mode === 'replace'
            ? newItems
            : ([...existing.items.filter((old) => !newItems.some((n) => n.key === old.key && n.entityType === old.entityType)), ...newItems] as VocabGroupRow['items']);
        const row: VocabGroupRow = { id: gid, name: step.name, items, createdAt: existing?.createdAt ?? now, updatedAt: now };
        if (step.ref) this.produced.set(step.ref, gid);
        writes.push({ kind: 'upsertVocabGroup', row });
        undoOps.push(
          existing
            ? { op: 'restore-row', table: 'vocabGroups', id: gid, before: existing }
            : { op: 'delete-row', table: 'vocabGroups', id: gid },
        );
        const droppedKeys =
          existing && step.mode === 'replace' ? existing.items.filter((o) => !items.some((n) => n.key === o.key)).map((o) => o.key) : [];
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `group "${step.name}" (${items.length} items)` });
        return {
          writes,
          undoOps,
          detail: `vocab group "${step.name}" — ${items.length} item(s)${c.droppedCount ? `, ${c.droppedCount} invalid dropped` : ''}${droppedKeys.length ? ` — dropped: ${droppedKeys.slice(0, 3).join(', ')}` : ''}`,
          target: gid,
          changed: [{ id: gid, status: existing ? 'updated' : 'created', dropped: droppedKeys.length > 0 }],
        };
      }
      case 'analyze_passage': {
        const c = (compiled as { op: 'analyze_passage'; grammarStructures: Array<{ pattern: string; spans: { start: number; end: number }[]; explanation: string }> });
        const before = await this.store.getPassageAnalysis(step.passageId);
        const row: PassageAnalysisRow = {
          id: before?.id ?? `pa_${ulid().toLowerCase()}`,
          passageId: step.passageId,
          payload: {
            sentenceTranslations: (step.sentences ?? before?.payload.sentenceTranslations ?? []) as PassageAnalysisRow['payload']['sentenceTranslations'],
            grammarStructures: (c.grammarStructures.length ? c.grammarStructures : (before?.payload.grammarStructures ?? [])) as PassageAnalysisRow['payload']['grammarStructures'],
            vocabNotes: (step.vocabNotes ?? before?.payload.vocabNotes ?? []) as PassageAnalysisRow['payload']['vocabNotes'],
            generatedAt: now,
          },
          createdAt: before?.createdAt ?? now,
          updatedAt: now,
        };
        writes.push({ kind: 'applyPassageAnalysis', row });
        undoOps.push({ op: 'restore-row', table: 'passageAnalyses', id: row.id, before: before ?? null });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `passage ${step.passageId}` });
        return {
          writes,
          undoOps,
          detail: `passage analysis — ${row.payload.sentenceTranslations.length} sentence(s), ${row.payload.grammarStructures.length} structure(s)`,
          target: step.passageId,
          changed: [{ id: step.passageId, status: 'analyzed' }],
        };
      }
      case 'enrich_word': {
        const before = await this.store.getEnrichment(step.word);
        const row: AiEnrichmentRow = {
          id: before?.id ?? `enr_${ulid().toLowerCase()}`,
          targetType: 'word',
          targetKey: step.word,
          payload: {
            usageGuide: step.usageGuide ?? before?.payload.usageGuide,
            synonymComparison: step.synonyms
              ? { focus: step.synonyms.focus, pairs: step.synonyms.pairs.map((p) => ({ a: p.a, b: p.b, whenToUse: p.whenToUse })) }
              : before?.payload.synonymComparison,
            collocations: step.collocations ?? before?.payload.collocations,
            commonMistakes: step.mistakes ?? before?.payload.commonMistakes,
            personalizedExamples: (step.examples ?? before?.payload.personalizedExamples) as AiEnrichmentRow['payload']['personalizedExamples'],
            generatedAt: now,
          },
          createdAt: before?.createdAt ?? now,
          updatedAt: now,
        };
        writes.push({ kind: 'putEnrichment', row });
        undoOps.push({ op: 'restore-row', table: 'aiEnrichments', id: row.id, before: before ?? null });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `enrich "${step.word}"` });
        return { writes, undoOps, detail: `enrichment for "${step.word}" cached`, target: step.word, changed: [{ id: step.word, status: 'enriched' }] };
      }
      case 'update_exclusions': {
        const before = await this.store.getExclusions();
        const config = applyExclusionChange(before, step);
        writes.push({ kind: 'updateExclusions', config });
        undoOps.push({ op: 'restore-exclusions', before });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `${step.mode} exclusions` });
        return {
          writes,
          undoOps,
          detail: `exclusions ${step.mode}${step.items ? ` (${step.items.length} item(s))` : ''}`,
          changed: [{ id: 'do-not-reteach', status: step.mode }],
        };
      }
      case 'archive_lesson': {
        const id = this.resolve(step.id);
        if (!id) return { writes, undoOps, detail: `unresolvable lesson id "${step.id}"` };
        const beforeMeta = await this.store.getMetaValue('archivedLessonIds');
        writes.push({ kind: 'archiveLesson', id });
        undoOps.push({ op: 'restore-meta', key: 'archivedLessonIds', before: beforeMeta ?? null });
        this.sources.push({ step: `${stepNo}. ${step.op}`, op: step.op, summary: `archive ${id}` });
        return { writes, undoOps, detail: `lesson ${id} soft-archived`, target: id, changed: [{ id, status: 'archived' }] };
      }
      default:
        return { writes, undoOps, detail: `write op "${(step as { op: string }).op}" not materializable` };
    }
  }
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function applyExclusionChange(
  config: ExclusionConfig,
  step: {
    mode: 'add' | 'remove' | 'set_enabled';
    items?: Array<{ key: string; kind: 'word' | 'grammar' | 'topic'; reason?: string }>;
    enabled?: boolean;
  },
): ExclusionConfig {
  if (step.mode === 'set_enabled') {
    if (!step.items) return { ...config, enabled: step.enabled ?? !config.enabled };
    const keys = new Set(step.items.map((i) => i.key));
    return {
      ...config,
      items: config.items.map((it) => (keys.has(it.key) ? { ...it, enabled: step.enabled ?? !it.enabled } : it)),
    };
  }
  if (step.mode === 'remove') {
    const keys = new Set((step.items ?? []).map((i) => i.key));
    return { ...config, items: config.items.filter((it) => !keys.has(it.key)) };
  }
  const existing = new Set(config.items.map((it) => it.key));
  const additions = (step.items ?? [])
    .filter((i) => !existing.has(i.key))
    .map((i) => ({
      id: `excl_${ulid().toLowerCase()}`,
      key: i.key,
      kind: i.kind,
      enabled: true,
      addedBy: 'ai' as const,
      reason: i.reason,
      addedAt: Date.now(),
    }));
  return { ...config, items: [...config.items, ...additions] };
}

/** Practice drill → practice LessonRow (mirrors bundle.practiceToLessonPayload). */
function practiceLessonPayload(
  step: { title: string; drill: string; focus?: string[]; note?: string; exercises?: unknown[] },
  batchId: string,
): LessonRow {
  const id = `practice_${ulid().toLowerCase().slice(0, 8)}`;
  const blocks: Record<string, unknown>[] = [
    {
      type: 'core-intuition',
      id: `${id}_intro`,
      title: `Targeted ${step.drill} practice`,
      body: step.note ?? `Focused ${step.drill} drill${step.focus?.length ? ` covering: ${step.focus.join('、')}` : ''}.`,
    },
  ];
  const exercises = Array.isArray(step.exercises) ? step.exercises : [];
  for (const ex of exercises) {
    const e = ex as Record<string, unknown> & { id?: string };
    blocks.push({ type: 'exercise', id: `${id}_${e.id ?? ulid().toLowerCase()}`, exercise: { ...e, id: `${id}_${e.id ?? ulid().toLowerCase()}` } });
  }
  const vocab = (step.focus ?? []).map((w) => ({ word: w, pinyin: '—', meaning: 'drill focus item' }));
  if (!vocab.length) vocab.push({ word: step.drill, pinyin: '—', meaning: 'targeted practice drill' });
  return {
    id,
    schemaVersion: 1,
    title: step.title,
    level: 'targeted practice',
    source: 'ai-generated',
    kind: 'practice',
    batchId,
    difficulty: 'standard',
    difficultySource: 'ai',
    objectives: [`Drill ${step.drill}`],
    prerequisites: [],
    targetVocab: vocab,
    grammarRefs: [],
    blocks: blocks as unknown as LessonRow['blocks'],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

function collectApprovals(
  plan: RelayPlan,
  session: RelaySessionRow,
  answers: Map<string, string>,
): Array<{ questionId: string; lessonIds: string[] }> {
  const approvals: Array<{ questionId: string; lessonIds: string[] }> = [];
  const scan = (steps: unknown[]): void => {
    for (const raw of steps) {
      if (!isRecord(raw) || raw.op !== 'ask_human') continue;
      if (raw.kind !== 'destructive-confirm') continue;
      const answer = answers.get(String(raw.questionId));
      if (answer === undefined || !isAffirmative(answer)) continue;
      const lessonIds = Array.isArray(raw.affectedInventory) ? raw.affectedInventory.map(String) : [];
      approvals.push({ questionId: String(raw.questionId), lessonIds });
    }
  };
  scan(plan.steps as unknown[]);
  for (const r of session.rounds) {
    const p =
      isRecord(r.plan) && Array.isArray((r.plan as { steps?: unknown[] }).steps) ? (r.plan as { steps: unknown[] }).steps : [];
    scan(p);
  }
  return approvals;
}

function isAffirmative(answer: string): boolean {
  const a = answer.trim().toLowerCase();
  return ['approve', 'approved', 'yes', 'y', 'ok', 'confirm', 'confirmed', '同意', '确认'].includes(a);
}

function firstErrors(errors: string[]): string {
  if (!errors.length) return 'no errors';
  return errors.slice(0, 3).map((e, i) => `ERR${i + 1}: ${e}`).join(' · ');
}

function definedOnly<T extends Record<string, unknown>>(obj: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out as Partial<T>;
}

/** deep merge for update_lesson(mode merge): objects merge, arrays replace */
function deepMerge<T>(base: T, patch: Record<string, unknown>): T {
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    const cur = out[k];
    out[k] = isRecord(cur) && isRecord(v) ? deepMerge(cur, v) : v;
  }
  return out as T;
}

/** 'replace' drop list: which array-member identities vanished */
function arrayDrops(before: Record<string, unknown>, patch: Record<string, unknown>): string[] {
  const dropped: string[] = [];
  for (const key of ['targetVocab', 'grammarRefs', 'blocks', 'sections']) {
    const p = patch[key];
    if (!Array.isArray(p)) continue;
    const beforeArr = Array.isArray(before[key]) ? (before[key] as Array<Record<string, unknown>>) : [];
    const keepKeys = new Set(p.map((x) => (isRecord(x) ? String(x.word ?? x.id ?? x.type ?? '') : String(x))));
    for (const old of beforeArr) {
      const k = String(old.word ?? old.id ?? old.type ?? '');
      if (k && !keepKeys.has(k)) dropped.push(`${key}:${k}`);
    }
  }
  return dropped;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function ms(t0: number): number {
  return Math.max(0, Math.round(nowMs() - t0));
}

/** L0-rejected round: honest report, session untouched unless it exists. */
async function rejectedOutcome(
  store: RelayStore,
  raw: unknown,
  details: string[],
  opts: RelayExecuteOptions,
): Promise<RelayExecutionOutcome> {
  const rec = isRecord(raw) ? raw : {};
  const taskGroupId = typeof rec.taskGroupId === 'string' ? rec.taskGroupId : 'unknown-task-group';
  const session = await store.getRelaySession(taskGroupId);
  const stepCount = Array.isArray(rec.steps) ? rec.steps.length : 0;
  const steps: StepReport[] = Array.from({ length: Math.min(Math.max(stepCount, 1), 3) }, (_, i) => ({
    step: i + 1,
    op: 'unknown',
    state: 'not-run' as const,
    ms: 0,
    detail: i === 0 ? firstErrors(details) : 'not run (plan rejected at L0)',
  }));
  const report = compressRelayReport(
    buildRelayReport({
      taskGroupId,
      round: (session?.rounds.length ?? 0) + 1,
      commitStatus: 'rejected',
      sessionHistory: [],
      stateBlock: [],
      steps,
      stages: [],
      answers: [],
      escapeHatches: [],
    }),
    opts.reportCap ?? RELAY_REPORT_CAP_DEFAULT,
  );
  const fallbackSession: RelaySessionRow = session ?? {
    id: taskGroupId,
    taskTitle: typeof rec.taskTitle === 'string' ? rec.taskTitle : taskGroupId,
    status: 'active',
    refMap: {},
    stepHashes: {},
    rounds: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  return { report, session: fallbackSession, round: (session?.rounds.length ?? 0) + 1, writeCount: 0 };
}
