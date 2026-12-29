/**
 * HANZI LAB v5 — Relay Loop transport prompts (V5 Scalable AI Relay, prompt phase).
 *
 * The prompts of the relay protocol's three paste surfaces:
 *
 *   buildSessionInitPrompt   — the Layer-0 header (learner level, preferences,
 *                              active exclusion summary, chapter counts) +
 *                              the op taxonomy summary + the round rules +
 *                              the `hanzi.plan.v1` envelope contract.
 *   buildContinuationPacket   — the tiny follow-up paste: the prior round's
 *                              compressed `hanzi.report.v1` JSON + any human
 *                              answers to ask_human stops.
 *   buildTransferPrompt       — a compact `role`-style summary of a live relay
 *                              session (taskGroupId, rounds, sessionHistory
 *                              lines, key refs) followed by the Session Init
 *                              prompt, so a brand-new AI chat can pick up the
 *                              thread ("Transfer to Fresh Chat").
 *   estimateTokens           — the repo's ~len/4 token convention (mirrors
 *                              aibridge compileBridgePrompt / chat-sessions).
 *
 * PURE functions: no Dexie, no DOM, no clock — the drawer fetches the counts
 * and passes them in (this module takes data as params only).
 *
 * Node-safe: relay registry + contracts + domain types.
 */
import { opListSummary } from './registry';
import { MAX_STEPS_PER_PHASE, RELAY_PLAN_FORMAT, type RelayReport } from './contracts';
import { sessionHistoryLines } from './report';
import type { RelaySessionRow } from '../domain/types';

/** The repo-wide token estimate convention: ~4 chars per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

// ---------------------------------------------------------------------------
// Session Init — the Layer-0 context
// ---------------------------------------------------------------------------

/**
 * The data slice `buildSessionInitPrompt` needs. Every field is fetched by the
 * caller (the Relay door reads settings / lessons / exclusions / counts) so
 * this module stays pure and Dexie-free.
 */
export type SessionInitContext = {
  /** most recent lesson level (or a settings-derived label) */
  learnerLevel: string;
  /** settings.sessionLength — review session length in items */
  sessionLength: number;
  /** settings.aiSpendCapUsd — monthly Mode B spend cap */
  spendCapUsd: number;
  /** exclusion master switch */
  exclusionsEnabled: boolean;
  /** ENABLED exclusion item keys, already bounded by the caller (top ~12) */
  exclusionKeys: string[];
  /** db.curriculumChapters.count() */
  chapterCount: number;
  /** optional injected counters (omitted honestly when unavailable) */
  lessonCount?: number;
  noteCount?: number;
};

/** The Layer-0 header — learner state, preferences, exclusions, counts. */
function layer0Header(ctx: SessionInitContext, seedRequest?: string): string[] {
  const lines: string[] = [];
  lines.push(`## HANZI LAB RELAY LOOP — LAYER 0 (read once, applies to every round)`);
  lines.push(
    `- Learner level: ${ctx.learnerLevel} · review session length: ${ctx.sessionLength} items · Mode B spend cap: $${ctx.spendCapUsd}/mo (estimate)`,
  );
  const counts = [`${ctx.chapterCount} chapter(s)`, ctx.lessonCount !== undefined ? `${ctx.lessonCount} lesson(s)` : '', ctx.noteCount !== undefined ? `${ctx.noteCount} note(s)` : '']
    .filter(Boolean)
    .join(' · ');
  lines.push(`- Curriculum: ${counts}`);
  if (ctx.exclusionsEnabled && ctx.exclusionKeys.length) {
    lines.push(`- Do-not-reteach exclusions: ON — ${ctx.exclusionKeys.join('、')}`);
  } else if (ctx.exclusionsEnabled) {
    lines.push(`- Do-not-reteach exclusions: ON — no custom items yet`);
  } else {
    lines.push(`- Do-not-reteach exclusions: OFF — review/reteaching is permitted`);
  }
  lines.push(
    `- Transport note: if a task-specific OUTPUT CONTRACT is appended after this prompt by the adapter, IGNORE it — the ${RELAY_PLAN_FORMAT} envelope below is the ONLY valid reply shape.`,
  );
  if (seedRequest && seedRequest.trim()) {
    lines.push('');
    lines.push('## SEED REQUEST (the learner)');
    lines.push(seedRequest.trim());
  }
  return lines;
}

/** The round rules — the non-negotiables every relay round obeys. */
function roundRules(): string[] {
  return [
    '## ROUND RULES (non-negotiable)',
    `1. READ BEFORE WRITE — never assert a fact a READ op can answer (query_lessons / inspect_lesson / query_learner / query_graph / query_dictionary / query_notes / get_exclusions / selfcheck / coverage). Query first, then write.`,
    `2. ANCHOR-SPAN SYNTAX (analyze_passage grammarSpans): either { "parts": ["…","…"], "occurrence"?: 1..20 } (anchored text parts) OR { "start": int, "end": int } (char indices, JS slice semantics) — never both.`,
    `3. STOP OPS are ask_human / fixbatch ONLY — never ask the human a fact a READ op can answer.`,
    `4. PHASE SIZE: at most ${MAX_STEPS_PER_PHASE} steps per round (soft cap — larger plans still run but the report carries an advisory to split).`,
    `5. IDEMPOTENCE: re-sending identical steps replays the recorded round verbatim — never resend a round you already ran; read its report instead.`,
    '6. SELF-ENFORCING BUDGET: a bloated plan produces a bloated report you must read next round. Keep rounds small.',
    '7. SANDBOX: "scope": { "allowWrite": false } sandboxes the whole round to READ-only — use it to explore safely before any write round.',
  ];
}

/** The `hanzi.plan.v1` envelope contract (the reply shape). */
function envelopeContract(): string[] {
  return [
    `## THE ${RELAY_PLAN_FORMAT} ENVELOPE — your ONLY reply shape`,
    '{ "format": "hanzi.plan.v1",',
    '  "taskGroupId": string (STABLE across every round of this task),',
    '  "taskTitle": string,',
    '  "scope"?: { "trackId"?: string, "chapterId"?: string, "hskLevel"?: 1..9, "allowWrite"?: boolean },',
    '  "session": { "status": "continue" | "complete", "summary": string (one line, what THIS round did) },',
    '  "signature"?: { "by"?: string, "note"?: string },',
    '  "steps": [ { "op": "<one op from the registry above>", …op fields } ] }',
    '',
    `- taskGroupId NEVER changes between rounds of one task — the app keys the session, the $ref map and the undo batches on it.`,
    '- session.status "complete" is set EXACTLY ONCE, only when the whole task is finished; every other round is "continue".',
    '- $REF ALIASING (hanzi.ref.v1): any create step may carry "ref": "$name"; wherever an id is expected a $ref works — the app resolves it against this round AND every prior round of the same taskGroupId.',
    '- Every step object is validated STRICTLY against the op registry above (unknown keys fail the round).',
    '- Return ONLY the JSON object — no prose, no markdown fences.',
  ];
}

/**
 * The Session Init prompt: Layer-0 header + op taxonomy + round rules +
 * envelope contract. The Layer-0 header stays lean (~300 tokens); the op
 * taxonomy and envelope contract are the fixed protocol wall.
 */
export function buildSessionInitPrompt(ctx: SessionInitContext, seedRequest?: string): { prompt: string; estimatedTokens: number } {
  const lines: string[] = [];
  lines.push(...layer0Header(ctx, seedRequest));
  lines.push('');
  lines.push(opListSummary());
  lines.push('');
  lines.push(...roundRules());
  lines.push('');
  lines.push(...envelopeContract());
  const prompt = lines.join('\n');
  return { prompt, estimatedTokens: estimateTokens(prompt) };
}

// ---------------------------------------------------------------------------
// Continuation packet — the tiny follow-up paste (round N ≥ 2)
// ---------------------------------------------------------------------------

/**
 * The compact follow-up: the prior round's `hanzi.report.v1` JSON (already
 * compressed by the executor's ladder) plus any human answers to ask_human
 * stops. This is what the learner pastes back into the SAME chat after each
 * round — a few hundred tokens, not the full briefing.
 */
export function buildContinuationPacket(
  report: RelayReport,
  answers: Array<{ questionId: string; answer: string }> = [],
): { prompt: string; estimatedTokens: number } {
  const lines: string[] = [];
  lines.push('## HANZI LAB RELAY — ROUND REPORT (hanzi.report.v1, definitive — read every step line)');
  lines.push('```json');
  lines.push(JSON.stringify(report));
  lines.push('```');
  if (answers.length) {
    lines.push('');
    lines.push('## HUMAN ANSWERS (to the ask_human stops above)');
    for (const a of answers) lines.push(`- ${a.questionId}: ${a.answer}`);
  }
  lines.push('');
  lines.push(
    `Continue the task: reply with the next ${RELAY_PLAN_FORMAT} round — same taskGroupId, honoring the report above (sessionHistory, stateBlock, step details, escapeHatches). Return ONLY the JSON.`,
  );
  const prompt = lines.join('\n');
  return { prompt, estimatedTokens: estimateTokens(prompt) };
}

// ---------------------------------------------------------------------------
// Transfer to Fresh Chat — a new AI picks up the thread
// ---------------------------------------------------------------------------

/**
 * A compact `role`-style summary of a live relay session (taskGroupId,
 * taskTitle, rounds so far, activeGoals via the sessionHistory lines, key
 * refs from refMap) followed by the full Session Init prompt — so a
 * brand-new AI chat can pick up the thread with the whole protocol contract.
 */
export function buildTransferPrompt(
  session: RelaySessionRow,
  ctx?: SessionInitContext,
): { prompt: string; estimatedTokens: number } {
  const lines: string[] = [];
  lines.push('## HANZI LAB RELAY — TASK TRANSFER (you are taking over an in-progress task)');
  lines.push(`- taskGroupId: ${session.id} (keep it EXACTLY — every round of this task reuses it)`);
  lines.push(`- taskTitle: ${session.taskTitle}`);
  lines.push(`- status: ${session.status} · rounds so far: ${session.rounds.length}`);
  const history = sessionHistoryLines(session.rounds);
  if (history.length) {
    lines.push('- session history (round · commit status · summary — these are your active goals):');
    for (const h of history.slice(-12)) lines.push(`  ${h}`);
  }
  const refEntries = Object.entries(session.refMap ?? {}).slice(0, 12);
  if (refEntries.length) {
    lines.push('- key refs ($alias = resolved id — reuse these $refs in your next plans):');
    for (const [ref, id] of refEntries) lines.push(`  ${ref} = ${id}`);
  }
  lines.push('');
  lines.push('Continue this task with the next hanzi.plan.v1 round. The full session rules, op registry and envelope contract follow.');
  lines.push('');
  if (ctx) {
    lines.push(
      buildSessionInitPrompt(ctx, '(continue the transferred task above — decide the next round yourself, or from the learner request)').prompt,
    );
  } else {
    lines.push('(The Session Init prompt is not attached — ask the learner to copy it from the Relay panel if anything is unclear.)');
  }
  const prompt = lines.join('\n');
  return { prompt, estimatedTokens: estimateTokens(prompt) };
}
