/**
 * HANZI LAB v5 — Mode B bounded autonomous relay loop (client-side, browser).
 *
 * One call drives up to `maxRounds` relay rounds WITHOUT a human in the
 * copy/paste loop:
 *
 *   round 1 — the seed prompt verbatim (the door composes it: Session Init
 *             prompt + the learner's seed request via buildSessionInitPrompt)
 *   round N — the continuation packet of the prior round's report
 *             (buildContinuationPacket)
 *   each round → POST /api/ai/task with the EXISTING body contract
 *             ({ task, intent, contextPacket, spendCapUsd } — the full relay
 *             prompt rides in `intent`; the route returns the raw LLM JSON
 *             as `artifact`, which IS the plan candidate)
 *   candidate → hanzi.plan.v1 ? executeRelayPlan on the Dexie store
 *             → legacy task/bundle JSON ? stage via the legacy path
 *             (honest: legacy payloads do not chain) : stop 'error'
 *
 * HALT rules (checked in this exact order after every executed round):
 *   session.status 'completed'      → 'complete'
 *   any unanswered ask_human        → 'ask-human'   (the human must answer)
 *   stagedPreview present           → 'approval-needed' (Fast Relay off or
 *                                     an always-pause op staged the writes)
 *   spend cap reached (ESTIMATE)   → 'spend-cap'
 *   rounds ≥ maxRounds              → 'max-rounds'
 *
 * The ESTIMATED spend is tokens × $0.000003 (labeled an estimate everywhere
 * — it is a client-side counter, not a bill); the server route keeps its own
 * monthly-cap accounting independently.
 *
 * Client-safe: the Dexie relay store (browser-only) is imported LAZILY inside
 * the loop; everything else is the Node-safe relay core.
 */
import { RELAY_PLAN_FORMAT, isRecord, type RelayReport } from './contracts';
import { validatePlanInput } from './compiler';
import { executeRelayPlan } from './executor';
import { buildContinuationPacket, estimateTokens } from './prompt';
import { looksLikeBundle } from '../aibridge/bundle-schema';
import { extractJsonCandidate } from '../lessons/save';
import type { AiTransport } from '../aibridge/types';

export type RelayLoopOptions = {
  /** round budget, default 6 (hard-bounded to 1..12) */
  maxRounds?: number;
  /** auto-commit purely additive drafts without pausing for review */
  fastRelay?: boolean;
  /** ESTIMATED spend ceiling — the loop halts 'spend-cap' when reached */
  spendCapUsd?: number;
  /** transport stamped on every executed round / staged changeset */
  transport?: 'api' | 'mcp' | 'manual';
};

export type RelayLoopEvent = {
  round: number;
  phase: 'prompt' | 'request' | 'execute' | 'report';
  note: string;
  report?: unknown;
};

export type RelayLoopStopReason = 'complete' | 'ask-human' | 'approval-needed' | 'max-rounds' | 'spend-cap' | 'error';

export type RelayLoopResult = {
  stopReason: RelayLoopStopReason;
  /** relay rounds executed (0 when the first request already failed) */
  rounds: number;
  lastReport?: unknown;
  /** the honest ESTIMATED spend of the loop so far (USD) */
  estimatedSpendUsd: number;
};

/** Honest estimated price per token for the client-side spend counter. */
const EST_USD_PER_TOKEN = 0.000003;

/** The /api/ai/task adapter task the relay prompt rides on (decide-next-step shaped). */
const RELAY_ADAPTER_TASK = 'hsk-assignment';

/** A bare lesson JSON (the legacy single-task shape) — detected honestly. */
function looksLikeLesson(json: unknown): boolean {
  return (
    isRecord(json) &&
    typeof json.title === 'string' &&
    (Array.isArray(json.blocks) || Array.isArray(json.targetVocab))
  );
}

/**
 * Run the bounded loop. `seedPrompt` is the FULLY-COMPOSED round-1 prompt
 * (Session Init prompt + the learner's seed — the door builds it with
 * buildSessionInitPrompt so this module stays Dexie-free).
 */
export async function runRelayLoop(
  seedPrompt: string,
  opts: RelayLoopOptions = {},
  onEvent: (ev: RelayLoopEvent) => void = () => {},
): Promise<RelayLoopResult> {
  const maxRounds = Math.max(1, Math.min(opts.maxRounds ?? 6, 12));
  const transport: AiTransport = opts.transport ?? 'api';
  let rounds = 0;
  let lastReport: RelayReport | undefined;
  let spendUsd = 0;

  const emit = (round: number, phase: RelayLoopEvent['phase'], note: string, report?: unknown): void => {
    onEvent({ round, phase, note, report });
  };
  const fail = (round: number, note: string): RelayLoopResult => {
    emit(round, 'report', note, lastReport);
    return { stopReason: 'error', rounds, lastReport, estimatedSpendUsd: spendUsd };
  };
  const money = (): string => `$${spendUsd.toFixed(4)} (estimate)`;

  for (let round = 1; round <= maxRounds; round++) {
    // ---- prompt phase: round 1 = seed verbatim; round N = continuation packet
    const prompt = round === 1 ? seedPrompt : buildContinuationPacket(lastReport as RelayReport).prompt;
    emit(round, 'prompt', `round ${round} prompt composed — ~${estimateTokens(prompt).toLocaleString()} tokens`);

    // spend gate BEFORE the request (the cap is an ESTIMATE, labeled as such)
    if (opts.spendCapUsd !== undefined && spendUsd >= opts.spendCapUsd) {
      emit(round, 'prompt', `estimated spend ${money()} reached the $${opts.spendCapUsd} cap — halting before round ${round}`);
      return { stopReason: 'spend-cap', rounds, lastReport, estimatedSpendUsd: spendUsd };
    }

    // ---- request phase: the EXISTING /api/ai/task body contract
    emit(round, 'request', 'POST /api/ai/task — asking the server provider for the next plan…');
    let artifact: unknown;
    let usageTokens: number | undefined;
    try {
      const res = await fetch('/api/ai/task', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: RELAY_ADAPTER_TASK,
          intent: prompt,
          contextPacket: { version: 1, focus: 'relay-loop' },
          spendCapUsd: opts.spendCapUsd,
        }),
      });
      if (res.status === 503) {
        return fail(round, 'No AI provider key on the server — Mode B is unavailable; use Mode A (copy the prompt into a web chat) or configure a provider.');
      }
      if (res.status === 429) {
        const j = (await res.json().catch(() => ({}))) as { message?: string };
        return fail(round, `Server spend cap reached — ${j.message ?? 'monthly cap'}. Nothing was staged.`);
      }
      if (!res.ok) {
        const j = (await res.json().catch(() => ({}))) as { message?: string };
        return fail(round, `Provider call failed (HTTP ${res.status}) — ${j.message ?? 'the provider rejected the request'}. Nothing was staged.`);
      }
      const json = (await res.json()) as { artifact?: unknown; usage?: { tokens?: number } };
      artifact = json.artifact;
      usageTokens = json.usage?.tokens;
    } catch (e) {
      return fail(round, `Network error — ${e instanceof Error ? e.message : String(e)}. Nothing was staged.`);
    }
    if (artifact === undefined || artifact === null) {
      return fail(round, 'The provider returned an empty response — nothing to run.');
    }
    spendUsd += (usageTokens ?? estimateTokens(prompt) + estimateTokens(JSON.stringify(artifact) ?? '')) * EST_USD_PER_TOKEN;

    // tolerant extraction: a string reply still gets the extractor treatment
    const candidate = typeof artifact === 'string' ? (extractJsonCandidate(artifact)?.json ?? null) : artifact;
    if (!candidate || !isRecord(candidate)) {
      return fail(round, 'The reply carried no JSON object — neither a hanzi.plan.v1 plan nor a legacy task JSON.');
    }

    // ---- execute phase
    if (candidate.format === RELAY_PLAN_FORMAT) {
      emit(round, 'execute', 'hanzi.plan.v1 detected — validating against the op registry…');
      const l0 = validatePlanInput(candidate);
      if (!l0.ok) {
        return fail(round, `The plan failed L0 validation — ${l0.details[0] ?? 'schema mismatch'}. Nothing ran.`);
      }
      // client-safe: the browser-only Dexie store loads lazily INSIDE the loop
      const { dexieRelayStore } = await import('./store');
      let outcome;
      try {
        outcome = await executeRelayPlan({ plan: l0.plan }, dexieRelayStore(), { transport, fastRelay: opts.fastRelay });
      } catch (e) {
        return fail(round, `Relay execution failed — ${e instanceof Error ? e.message : String(e)}. Nothing was committed.`);
      }
      lastReport = outcome.report;
      rounds = round;
      emit(
        round,
        'report',
        `round ${outcome.round} ${outcome.report.commitStatus} — ${outcome.writeCount} write(s) committed, ${outcome.report.steps.length} step(s), spend ${money()}`,
        outcome.report,
      );

      // ---- halt rules (priority order)
      if (outcome.session.status === 'completed') {
        emit(round, 'report', 'session.status complete — task finished, loop ends.');
        return { stopReason: 'complete', rounds, lastReport, estimatedSpendUsd: spendUsd };
      }
      if (outcome.report.steps.some((s) => s.op === 'ask_human' && s.state === 'waiting')) {
        emit(round, 'report', 'an ask_human stop awaits an answer — the human must reply (Mode A) or resend with answers.');
        return { stopReason: 'ask-human', rounds, lastReport, estimatedSpendUsd: spendUsd };
      }
      if (outcome.stagedPreview) {
        emit(round, 'report', 'writes STAGED for approval (Fast Relay off, or an always-pause op present) — review required before anything applies.');
        return { stopReason: 'approval-needed', rounds, lastReport, estimatedSpendUsd: spendUsd };
      }
      if (opts.spendCapUsd !== undefined && spendUsd >= opts.spendCapUsd) {
        emit(round, 'report', `estimated spend ${money()} reached the $${opts.spendCapUsd} cap — halting.`);
        return { stopReason: 'spend-cap', rounds, lastReport, estimatedSpendUsd: spendUsd };
      }
      continue; // rejected / read-only rounds self-repair on the next round
    }

    // ---- legacy single-task / bundle reply: stage honestly, never chain
    emit(round, 'execute', 'legacy task JSON detected (not hanzi.plan.v1) — routing to the legacy staged-review queue…');
    const task = looksLikeBundle(candidate) ? 'autonomous-bundle' : looksLikeLesson(candidate) ? 'lesson' : null;
    if (!task) {
      return fail(round, 'The reply matched neither hanzi.plan.v1 nor a known legacy task shape — nothing was staged.');
    }
    const { stageValidated } = await import('../aibridge/bridge');
    const staged = await stageValidated(task, candidate, transport);
    if (staged.ok) {
      emit(round, 'report', `legacy ${task} staged for review — legacy payloads do not chain, the loop stops honestly here.`);
      return { stopReason: 'approval-needed', rounds, lastReport, estimatedSpendUsd: spendUsd };
    }
    return fail(round, `Legacy staging failed — ${staged.issues[0] ?? 'validation rejected the reply'}. Nothing was staged.`);
  }

  emit(rounds || 1, 'report', `round budget exhausted (${maxRounds}) — the task is still active; resume with a continuation packet.`);
  return { stopReason: 'max-rounds', rounds, lastReport, estimatedSpendUsd: spendUsd };
}
