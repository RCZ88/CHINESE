'use client';

/**
 * RelayPasteDoor — the V5 Unified Paste Door (the "Relay 行枢" tab of the AI
 * Copilot drawer), upgraded to the CHRONOLOGICAL ROUND-BY-ROUND RELAY
 * TIMELINE (灵枢 Relay · 回合):
 *
 *   · Left rail (collapsible on narrow widths): the taskGroupId thread
 *     switcher over db.aiRelaySessions, "+ New Thread 新线程", "Transfer to
 *     Fresh Chat", the Fast Relay 快传 toggle, and the chronological ATOMIC
 *     UNDO LEDGER (one row per committed WRITE round, same per-round undo as
 *     the round cards).
 *   · Center column: every finished round stays intact as a stacked
 *     .round-card in chronological order — header "Round N · 回合 ·
 *     {READ|WRITE|STOP}" + commit-status badge + summary line (ops · ms ·
 *     commit state), one summary pill per step/op, [Copy Report R{N}],
 *     [Inspect Full JSON] (collapsible json-box, max-height 210px) and, for
 *     committed WRITE rounds, [Undo Round {N}] (reverses ONLY that round's
 *     writes through the store's applyUndoOp over the round's bound batch).
 *   · The moment a round finishes (READ executed, WRITE approved+committed,
 *     or ask_human answered) a fresh EMPTY "ROUND {N+1} · ACTIVE 回合进行"
 *     input card spawns below (scroll-into-view + focus), with a 1-click
 *     "Copy Round {N} Report" button at its top. A pending ask_human (or a
 *     staged write awaiting approval) blocks the auto-advance honestly.
 *   · The timeline renders from the SESSION row (db.aiRelaySessions via
 *     useLiveQuery) + the db.aiActions undo batches — reloading the drawer
 *     reconstructs the full round history; only the in-flight staged preview
 *     is transient (write sets persist on commit, never on stage).
 *   · Everything else the door already did stays: Mode A Session-Init copy /
 *     Mode B bounded autonomous loop, the unified paste door with live
 *     detection (hanzi.plan.v1 / legacy bundle / legacy lesson), Fast Relay,
 *     the staged WRITE preview with the $ref dependency cascade
 *     (planStepDependencies), inline ask_human answering + "Resend with
 *     Answers", the mini topology SVG, and the MCP relay snapshot pump.
 *
 * The pure timeline model at the top (roundTimelineModel / canUndoRound /
 * roundSummaryPills / resolveRoundBatch / nextSlotFocusTarget) is the tested
 * surface of tests/relay-timeline.test.ts.
 *
 * Conventions: existing drawer tokens (bg-surface / border-hairline / text-ink,
 * state-change, keycap), mono logs, zero emojis, Tier-2 calm.
 */

import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  FileDiff,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Undo2,
} from 'lucide-react';
import { db, getSetting } from '@/lib/db/db';
import { getExclusionConfig } from '@/lib/exclusions/store';
import { copyText, StatChip } from '@/components/learn/toast';
import { Button } from '@/components/ui/button';
import { SectionLabel, Toggle } from '@/components/ui/controls';
import { cn } from '@/lib/utils';
import { extractJsonCandidate } from '@/lib/lessons/save';
import {
  commitStagedPreview,
  executeRelayPlan,
  planStepDependencies,
  type StagedPreview,
} from '@/lib/relay/executor';
import {
  RELAY_PLAN_FORMAT,
  hanziReportSchema,
  isRecord,
  truncate,
  type RelayCommitStatus,
  type RelayReport,
} from '@/lib/relay/contracts';
import { opKind } from '@/lib/relay/registry';
import { sessionHistoryLines } from '@/lib/relay/report';
import type { RelaySnapshot } from '@/lib/relay/store';
import {
  buildSessionInitPrompt,
  buildTransferPrompt,
  estimateTokens,
  type SessionInitContext,
} from '@/lib/relay/prompt';
import { runRelayLoop, type RelayLoopResult } from '@/lib/relay/loop';
import { looksLikeBundle } from '@/lib/aibridge/bundle-schema';
import { stageValidated } from '@/lib/aibridge/bridge';
import { serverProviders } from '@/lib/providers/registry';
import type { AiActionBatch, RelayRoundLog, RelaySessionRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Chronological timeline model — PURE (tests/relay-timeline.test.ts)
// ---------------------------------------------------------------------------

/** One round card of the timeline, derived from a persisted session round log. */
export type RoundTimelineEntry = {
  taskGroupId: string;
  round: number;
  kind: 'READ' | 'WRITE' | 'STOP';
  commitStatus: RelayCommitStatus | null;
  /** true when the round ended definitively (nothing waits on the human) */
  finished: boolean;
  undone: boolean;
  /** the aiActions batch bound to this round's writes (committed rounds only) */
  batchId: string | null;
  undoable: boolean;
  undoLabel: string;
  pills: string[];
  ops: number;
  ms: number;
  at: number;
  report: RelayReport | null;
  plan: Record<string, unknown> | null;
  sessionSummary: string;
};

export type RoundTimelineModel = {
  taskGroupId: string | null;
  /** every logged round, chronological */
  entries: RoundTimelineEntry[];
  /** the finished rounds only, chronological (the stacked cards above the slot) */
  completed: RoundTimelineEntry[];
  lastCompleted: RoundTimelineEntry | null;
  /** the round number the NEXT executed plan will carry (executor = rounds.length + 1) */
  nextSlotNumber: number;
  /** non-null while the latest round waits on the human (ask or staged approval) */
  blockedReason: 'ask' | 'staged' | null;
  /** the waiting round when blockedReason === 'ask' (inline answering reconstructs from it) */
  askPending: RoundTimelineEntry | null;
  /** committed WRITE rounds with a resolvable batch — the left rail undo ledger */
  undoLedger: RoundTimelineEntry[];
};

/** Round kind for the card header: STOP (halted ask/fixbatch) beats WRITE beats READ. */
export function roundKindOf(report: RelayReport): 'READ' | 'WRITE' | 'STOP' {
  const steps = report.steps ?? [];
  if (steps.some((s) => (s.op === 'ask_human' || s.op === 'fixbatch') && s.state === 'waiting')) return 'STOP';
  if (
    steps.some((s) => opKind(s.op) === 'write' && (s.state === 'done' || s.state === 'failed' || s.state === 'waiting' || s.state === 'skipped-by-user'))
  )
    return 'WRITE';
  return 'READ';
}

/** One summary pill per step/op (structural stage/note/role ops stay out). */
export function roundSummaryPills(report: RelayReport): string[] {
  const pills: string[] = [];
  for (const s of report.steps ?? []) {
    if (s.op === 'stage' || s.op === 'note' || s.op === 'role') continue;
    const base = `${s.op}${s.target ? ` ${s.target}` : ''}`;
    const detail = s.detail.trim();
    let pill = detail ? `${base} (${truncate(detail, 64)})` : base;
    if (s.state === 'failed') pill += ' [failed]';
    else if (s.state === 'skipped' || s.state === 'skipped-by-user') pill += ' [skipped]';
    else if (s.state === 'waiting') pill += ' [waiting]';
    pills.push(pill);
  }
  if (pills.length > 14) return [...pills.slice(0, 14), `+${pills.length - 14} more step(s)`];
  return pills;
}

/**
 * Pure: resolve the aiActions batch bound to one round log. The executor
 * (frozen) writes exactly ONE AiActionBatch per committed WRITE round with the
 * summary `${taskTitle} — N write(s), round R`; the batch row itself carries no
 * taskGroupId, so the binding is scored on the frozen summary suffix + title
 * prefix + overlap between the batch's undo-op ids and the round report's
 * changed-entity ids + temporal proximity of appliedAt to the round log ts.
 */
export function resolveRoundBatch(
  roundLog: Pick<RelayRoundLog, 'round' | 'plan' | 'report' | 'at'>,
  batches: AiActionBatch[],
): AiActionBatch | null {
  const plan = isRecord(roundLog.plan) ? roundLog.plan : null;
  const title = plan && typeof plan.taskTitle === 'string' ? plan.taskTitle : null;
  const report = coerceReport(roundLog.report);
  const changedIds = new Set<string>((report?.steps ?? []).flatMap((s) => (s.changed ?? []).map((c) => c.id)));
  const m = (summary: string) => /, round (\d+)$/.exec(summary);
  let best: AiActionBatch | null = null;
  let bestScore = 0;
  for (const b of batches) {
    const roundMatch = m(b.summary);
    if (!roundMatch || Number(roundMatch[1]) !== roundLog.round) continue;
    let score = 1; // the frozen summary suffix matched this round number
    if (title && b.summary.startsWith(`${title} — `)) score += 2;
    const ids = b.undoOps.map((o) => ('id' in o ? o.id : '')).filter(Boolean);
    const overlap = ids.filter((id) => changedIds.has(id)).length;
    if (overlap > 0) score += 2 + Math.min(overlap, 4);
    if (Math.abs(b.appliedAt - roundLog.at) <= 120_000) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = b;
    }
  }
  return bestScore >= 3 ? best : null;
}

/** Undo predicate: committed WRITE rounds with a resolvable, not-yet-undone batch. */
export function canUndoRound(entry: RoundTimelineEntry): boolean {
  if (entry.commitStatus !== 'committed' && entry.commitStatus !== 'partial-commit') return false;
  if (!entry.batchId) return false;
  return !entry.undone;
}

/** The left-rail ledger label: "Round N: <first pill>". */
export function undoLedgerLabel(entry: RoundTimelineEntry): string {
  const first = entry.pills.find((p) => !p.startsWith('+')) ?? `${entry.ops} op(s)`;
  return `Round ${entry.round}: ${first}`;
}

/** Build the full chronological timeline model from a session row + the undo batch ledger. */
export function roundTimelineModel(session: RelaySessionRow | null, batches: AiActionBatch[] = []): RoundTimelineModel {
  const taskGroupId = session?.id ?? null;
  const rounds = session ? [...session.rounds].sort((a, b) => a.round - b.round) : [];
  const entries: RoundTimelineEntry[] = rounds.map((r) => {
    const report = coerceReport(r.report);
    const plan = isRecord(r.plan) ? r.plan : null;
    const pills = report ? roundSummaryPills(report) : [];
    const commitStatus = report ? report.commitStatus : null;
    const batch = resolveRoundBatch(r, batches);
    const entry: RoundTimelineEntry = {
      taskGroupId: taskGroupId ?? '',
      round: r.round,
      kind: report ? roundKindOf(report) : 'READ',
      commitStatus,
      // an unreadable stored report never wedges the door: it renders as a
      // degraded card and does not block the next slot (only 'waiting-human' can)
      finished: commitStatus !== 'waiting-human',
      undone: !!batch?.undone,
      batchId: batch?.id ?? null,
      undoable: false,
      undoLabel: '',
      pills,
      ops: report?.steps.length ?? 0,
      ms: report?.steps.reduce((acc, s) => acc + s.ms, 0) ?? 0,
      at: r.at,
      report,
      plan,
      sessionSummary:
        plan && isRecord(plan.session) && typeof plan.session.summary === 'string' ? plan.session.summary : '',
    };
    entry.undoable = canUndoRound(entry);
    entry.undoLabel = undoLedgerLabel(entry);
    return entry;
  });
  const completed = entries.filter((e) => e.finished);
  const last = entries.length ? entries[entries.length - 1] : null;
  let blockedReason: RoundTimelineModel['blockedReason'] = null;
  let askPending: RoundTimelineEntry | null = null;
  if (last && !last.finished && last.report) {
    const waiting = last.report.steps.filter((s) => s.state === 'waiting');
    if (waiting.some((s) => s.op === 'ask_human' || s.op === 'fixbatch')) {
      blockedReason = 'ask';
      askPending = last;
    } else if (waiting.length > 0) {
      blockedReason = 'staged';
    }
  }
  return {
    taskGroupId,
    entries,
    completed,
    lastCompleted: completed.length ? completed[completed.length - 1] : null,
    nextSlotNumber: rounds.length + 1,
    blockedReason,
    askPending,
    undoLedger: completed.filter((e) => (e.commitStatus === 'committed' || e.commitStatus === 'partial-commit') && !!e.batchId),
  };
}

/**
 * The auto-spawn anchor id of the next empty slot; null while the latest round
 * waits on the human (ask_human unanswered, or staged writes unapproved) —
 * no fresh input card spawns until it is answered (or skipped by pasting a
 * different plan).
 */
export function nextSlotFocusTarget(model: RoundTimelineModel): string | null {
  if (model.blockedReason) return null;
  return `relay-active-slot-${model.taskGroupId ?? 'new'}`;
}

// ---------------------------------------------------------------------------
// Small pure helpers
// ---------------------------------------------------------------------------

/** An ask_human stop extracted from a raw plan. */
type AskStep = { stepNo: number; questionId: string; kind: string; prompt: string; options?: string[] };

/** One executed relay round kept in door state (plan kept for re-runs). */
type DoorRun = {
  report: RelayReport;
  planJson: Record<string, unknown>;
  stagedPreview?: StagedPreview;
  asks: AskStep[];
  hasWrites: boolean;
  allowWrite: boolean;
};

/** Ask_human definitions from a raw (already L0-passed) plan. */
function extractAsks(planJson: Record<string, unknown>): AskStep[] {
  const steps = Array.isArray(planJson.steps) ? planJson.steps : [];
  const out: AskStep[] = [];
  steps.forEach((s, i) => {
    if (!isRecord(s) || s.op !== 'ask_human') return;
    out.push({
      stepNo: i + 1,
      questionId: typeof s.questionId === 'string' ? s.questionId : `q${i + 1}`,
      kind: typeof s.kind === 'string' ? s.kind : 'creative-fork',
      prompt: typeof s.prompt === 'string' ? s.prompt : '',
      options: Array.isArray(s.options) ? s.options.map(String) : undefined,
    });
  });
  return out;
}

/** Does the plan carry WRITE steps, and is writing allowed by scope? */
function planWriteInfo(planJson: Record<string, unknown>): { hasWrites: boolean; allowWrite: boolean } {
  const steps = Array.isArray(planJson.steps) ? planJson.steps : [];
  const hasWrites = steps.some((s) => isRecord(s) && typeof s.op === 'string' && opKind(s.op) === 'write');
  const allowWrite = !(isRecord(planJson.scope) && planJson.scope.allowWrite === false);
  return { hasWrites, allowWrite };
}

/** Narrow an unknown loop payload to a typed report (schema check, honest). */
function coerceReport(raw: unknown): RelayReport | null {
  const parsed = hanziReportSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/** The ask steps of a run that still wait for an answer. */
function waitingAsksOf(run: DoorRun | null): AskStep[] {
  if (!run) return [];
  return run.asks.filter((a) => run.report.steps.some((s) => s.step === a.stepNo && s.op === 'ask_human' && s.state === 'waiting'));
}

const FAST_RELAY_KEY = 'hanzi-lab-fast-relay';

// ---------------------------------------------------------------------------
// The relay snapshot pump (browser → MCP server, bounded + privacy-scoped)
// ---------------------------------------------------------------------------

/** Build the bounded RelaySnapshot the MCP relay tools execute against. */
async function buildRelaySnapshot(): Promise<RelaySnapshot> {
  const [lessons, progress, relations, chapters, notes, learnerItems, attempts, nodes, groups, excl, sessions, archivedRow, recommendedRow] =
    await Promise.all([
      db.lessons.toArray(),
      db.lessonProgress.toArray(),
      db.lessonRelations.toArray(),
      db.curriculumChapters.toArray(),
      db.notes.orderBy('updatedAt').reverse().limit(60).toArray(),
      db.learnerItems.toArray(),
      db.attempts.orderBy('ts').reverse().limit(200).toArray(),
      db.curriculumNodes.toArray(),
      db.vocabGroups.toArray(),
      getExclusionConfig(),
      db.aiRelaySessions.toArray(),
      db.meta.get('archivedLessonIds'),
      db.meta.get('recommendedNextLessonIds'),
    ]);
  const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    lessons: lessons.slice(0, 200),
    lessonProgress: progress.slice(0, 500).map((p) => ({ lessonId: p.lessonId, completed: !!p.completed })),
    learnerItems: learnerItems.slice(0, 400),
    attempts,
    relations: relations.slice(0, 500),
    curriculumChapters: chapters.slice(0, 300).map((c) => ({ id: c.id, track: c.track })),
    notes: notes.map((n) => ({ ...n, body: n.body.slice(0, 600) })),
    vocabGroups: groups.slice(0, 40),
    curriculumNodes: nodes.slice(0, 200),
    exclusions: excl,
    meta: {
      archivedLessonIds: strings(archivedRow?.value),
      recommendedNextLessonIds: strings(recommendedRow?.value),
    },
    relaySessions: sessions.map((s) => ({ ...s, rounds: s.rounds.slice(-4) })),
  };
}

// ---------------------------------------------------------------------------
// Mini topology SVG of a staged preview (created lesson circles + typed arrows)
// ---------------------------------------------------------------------------

function StagedTopologySvg({ preview, uncheckedRefs, stepDeps }: {
  preview: StagedPreview;
  uncheckedRefs: string[];
  stepDeps: Array<{ stepIndex: number; ref?: string; dependsOnRefs: string[] }>;
}) {
  const lessonWrites = preview.writes.filter((w) => w.kind === 'putLesson');
  const createSources = preview.sources.filter((s) => s.op === 'create_lesson' || s.op === 'create_practice');
  const aligned = lessonWrites.length === createSources.length;
  const relationRows = preview.writes.flatMap((w) => (w.kind === 'putRelations' ? w.rows : []));

  const created = lessonWrites.map((w, i) => ({
    id: w.row.id,
    title: w.row.title,
    practice: w.row.kind === 'practice',
    // dim nodes whose producing step's $ref is unchecked (1:1 alignment of
    // create_lesson/create_practice sources with putLesson writes, in order)
    dimmed:
      aligned &&
      (() => {
        const src = createSources[i];
        const stepNo = parseInt(src?.step ?? '', 10);
        const dep = stepDeps[stepNo - 1];
        return dep?.ref !== undefined && uncheckedRefs.includes(dep.ref);
      })(),
  })).slice(0, 8);
  const createdIds = new Set(created.map((c) => c.id));

  const externalIds: string[] = [];
  for (const r of relationRows) {
    for (const id of [r.fromLessonId, r.toLessonId]) {
      if (!createdIds.has(id) && !externalIds.includes(id)) externalIds.push(id);
    }
  }
  const shownExternal = externalIds.slice(0, 4);

  const W = 320;
  const H = 200;
  const pos = new Map<string, { x: number; y: number }>();
  shownExternal.forEach((id, i) => {
    const y = shownExternal.length === 1 ? H / 2 : 34 + (i * (H - 68)) / (shownExternal.length - 1);
    pos.set(id, { x: 42, y });
  });
  created.forEach((c, i) => {
    const y = created.length === 1 ? H / 2 : 34 + (i * (H - 68)) / (created.length - 1);
    pos.set(c.id, { x: 230, y });
  });

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width={W}
      height={H}
      role="img"
      aria-label="Mini topology preview of the staged round — created lessons as filled circles, existing lessons hollow, typed arrows for the plan's links"
      className="max-w-full rounded-card border border-hairline bg-canvas"
    >
      <defs>
        <marker id="relay-ah" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--cinnabar)" />
        </marker>
      </defs>
      {relationRows.map((r, i) => {
        const a = pos.get(r.fromLessonId);
        const b = pos.get(r.toLessonId);
        if (!a || !b) return null; // endpoint not in the preview window — skipped honestly
        const fromDim = created.find((c) => c.id === r.fromLessonId)?.dimmed;
        const toDim = created.find((c) => c.id === r.toLessonId)?.dimmed;
        return (
          <line
            key={`${r.id}-${i}`}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke="var(--cinnabar)"
            strokeWidth={1.6}
            strokeDasharray={fromDim || toDim ? '5 3' : undefined}
            opacity={fromDim || toDim ? 0.35 : 1}
            markerEnd="url(#relay-ah)"
          >
            <title>{`${r.fromLessonId} → ${r.toLessonId} (${r.relationType})`}</title>
          </line>
        );
      })}
      {shownExternal.map((id) => {
        const p = pos.get(id);
        if (!p) return null;
        return (
          <g key={id}>
            <circle cx={p.x} cy={p.y} r={9} fill="var(--bg-surface, #fdfbf7)" stroke="var(--ink-3)" strokeWidth={1.2} />
            <text x={p.x} y={p.y + 3} textAnchor="middle" fontSize={6.5} fill="var(--ink-2)" fontFamily="var(--font-mono, monospace)">
              {id.slice(0, 4)}
            </text>
            <text x={p.x} y={p.y + 20} textAnchor="middle" fontSize={7} fill="var(--ink-3)">
              existing
            </text>
          </g>
        );
      })}
      {created.map((c) => {
        const p = pos.get(c.id);
        if (!p) return null;
        return (
          <g key={c.id} opacity={c.dimmed ? 0.35 : 1}>
            <circle cx={p.x} cy={p.y} r={13} fill={c.practice ? 'var(--ochre-soft)' : 'var(--cinnabar-soft)'} stroke={c.practice ? 'var(--ochre)' : 'var(--cinnabar)'} strokeWidth={1.4} />
            <text x={p.x} y={p.y + 2.5} textAnchor="middle" fontSize={6.5} fill={c.practice ? 'var(--ochre)' : 'var(--cinnabar)'} fontFamily="var(--font-mono, monospace)">
              {c.id.slice(4, 10)}
            </text>
            <text x={p.x} y={p.y + 26} textAnchor="middle" fontSize={7.5} fill="var(--ink-2)">
              {c.title.slice(0, 10)}
            </text>
          </g>
        );
      })}
      {created.length === 0 && shownExternal.length === 0 ? (
        <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={10} fill="var(--ink-3)">
          no graph actions in this round
        </text>
      ) : null}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// Round card — one FINISHED round of the chronological timeline
// ---------------------------------------------------------------------------

const KIND_BADGE: Record<'READ' | 'WRITE' | 'STOP', string> = {
  READ: 'border-indigo/40 bg-indigo-soft text-indigo',
  WRITE: 'border-jade/40 bg-jade-soft text-jade',
  STOP: 'border-ochre/40 bg-ochre-soft text-ochre',
};

function RoundCard({
  entry,
  busy,
  onUndo,
}: {
  entry: RoundTimelineEntry;
  busy: boolean;
  onUndo: (entry: RoundTimelineEntry) => void;
}) {
  const [jsonOpen, setJsonOpen] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const copyReport = React.useCallback(async () => {
    if (!entry.report) return;
    const ok = await copyText(JSON.stringify(entry.report, null, 2));
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 1600);
  }, [entry.report]);
  const kind = entry.kind;

  return (
    <article className="overflow-hidden rounded-card border border-hairline bg-surface" aria-label={`Round ${entry.round} of the relay timeline`}>
      <div className="flex flex-wrap items-center gap-1.5 border-b border-hairline bg-subtle px-3 py-2">
        <span className={cn('rounded-chip border px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase', KIND_BADGE[kind])}>
          Round {entry.round} · 回合 · {kind}
        </span>
        <span className="rounded-chip border border-hairline bg-canvas px-1.5 py-0.5 font-mono text-[9px] uppercase text-ink-2">
          {entry.commitStatus ?? 'unknown'}
        </span>
        {entry.undone ? (
          <span className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[9px] uppercase text-ink-3 line-through">
            undone 已撤销
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-ink-3" title={entry.sessionSummary}>
          {entry.ops} ops · {entry.ms}ms · {entry.commitStatus ?? 'unknown'}
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="xs" disabled={!entry.report} onClick={() => void copyReport()}>
            <Copy size={11} /> {copied ? 'Copied' : `Copy Report R${entry.round}`}
          </Button>
          <Button variant="outline" size="xs" disabled={!entry.report} onClick={() => setJsonOpen((v) => !v)} aria-expanded={jsonOpen}>
            {jsonOpen ? 'Collapse' : 'Inspect Full JSON'}
          </Button>
          {entry.commitStatus === 'committed' || entry.commitStatus === 'partial-commit' ? (
            entry.undoable ? (
              <Button
                variant="outline"
                size="xs"
                disabled={busy}
                onClick={() => onUndo(entry)}
                title="Reverses ONLY this round's writes (its bound undo batch). Later rounds that referenced them may dangle — selfcheck reports those."
                className="text-ochre"
              >
                <Undo2 size={11} /> Undo Round {entry.round}
              </Button>
            ) : entry.undone ? (
              <span className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[9px] text-ink-3">undone 已撤销</span>
            ) : (
              <span className="font-mono text-[9px] text-ink-3" title="The undo batch for this round is not resolvable in AI Action History.">
                undo unavailable
              </span>
            )
          ) : null}
        </div>
      </div>
      <div className="space-y-2 px-3 py-2.5">
        <div className="flex flex-wrap gap-1.5">
          {entry.pills.length ? (
            entry.pills.map((p, i) => (
              <span
                key={`${entry.round}-pill-${i}`}
                className={cn(
                  'rounded-chip border px-1.5 py-0.5 font-mono text-[9.5px]',
                  p.endsWith('[failed]') ? 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar' : 'border-hairline bg-subtle text-ink-2',
                )}
              >
                {p}
              </span>
            ))
          ) : (
            <span className="font-mono text-[10px] text-ink-3">no readable step summary — the stored report did not validate</span>
          )}
        </div>
        {!entry.finished && entry.commitStatus === 'waiting-human' && entry.kind !== 'STOP' ? (
          <p className="text-[11px] leading-relaxed text-ochre">
            Staged writes are preview-only until approved — nothing applied yet. The staged preview itself is transient: if the
            drawer is reloaded, paste the same plan again to restage and commit it.
          </p>
        ) : null}
        {jsonOpen && entry.report ? (
          <pre className="max-h-[210px] overflow-auto whitespace-pre-wrap rounded-card border border-hairline bg-canvas p-2.5 font-mono text-[10px] leading-relaxed text-ink-2">
            {JSON.stringify(entry.report, null, 2)}
          </pre>
        ) : null}
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// The door (exported) — mounted by BridgeDrawer as the "Relay 行枢" tab
// ---------------------------------------------------------------------------

export function RelayPasteDoor({
  busy,
  setBusy,
  setActionError,
  notify,
}: {
  busy: boolean;
  setBusy: (v: boolean) => void;
  setActionError: (v: string | null) => void;
  notify: (text: string) => void;
}) {
  // ---- Step 1 state: seed + init context + provider
  const [ctx, setCtx] = React.useState<SessionInitContext | null>(null);
  const [seed, setSeed] = React.useState('');
  const [initPrompt, setInitPrompt] = React.useState<string | null>(null);
  const [providerStatus, setProviderStatus] = React.useState<'loading' | 'ok' | 'no-key'>('loading');

  // ---- Step 2 state: the paste door + the in-flight round
  const [pasted, setPasted] = React.useState('');
  const [run, setRun] = React.useState<DoorRun | null>(null);
  const [uncheckedRefs, setUncheckedRefs] = React.useState<string[]>([]);
  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const [fastRelay, setFastRelay] = React.useState(false);

  // ---- Mode B loop state
  const [loopEvents, setLoopEvents] = React.useState<string[]>([]);
  const [loopRunning, setLoopRunning] = React.useState(false);
  const [loopResult, setLoopResult] = React.useState<RelayLoopResult | null>(null);

  // ---- timeline state: thread selection / fresh-thread mode / rail collapse
  const [selectedSessionId, setSelectedSessionId] = React.useState<string | null>(null);
  const [newThread, setNewThread] = React.useState(false);
  const [railOpen, setRailOpen] = React.useState(false);
  const [syncState, setSyncState] = React.useState<'idle' | 'syncing' | 'synced'>('idle');
  const syncingRef = React.useRef(false);

  const sessions = useLiveQuery(() => db.aiRelaySessions.toArray(), [], [] as RelaySessionRow[]);
  const batches = useLiveQuery(() => db.aiActions.orderBy('appliedAt').reverse().limit(200).toArray(), [], [] as AiActionBatch[]);
  const sortedSessions = React.useMemo(
    () =>
      [...(sessions ?? [])].sort((a, b) =>
        a.status === b.status ? b.updatedAt - a.updatedAt : a.status === 'active' ? -1 : 1,
      ),
    [sessions],
  );
  const selected = sortedSessions.find((s) => s.id === selectedSessionId) ?? null;
  /** the thread the timeline renders — explicit selection, else the freshest active session (null in new-thread mode) */
  const timelineSession = newThread ? null : (selected ?? sortedSessions[0] ?? null);
  const model = React.useMemo(() => roundTimelineModel(timelineSession, batches ?? []), [timelineSession, batches]);

  // ---- auto-spawn: scroll/focus the fresh EMPTY next slot the moment a
  //      round finishes (the emptying itself happens in the completing
  //      callbacks — applyOutcome / approveSelected — so no state is set here)
  const slotRef = React.useRef<HTMLDivElement | null>(null);
  const slotTaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const spawnRef = React.useRef<{ key: string; n: number; last: string }>({ key: '', n: 0, last: '' });
  React.useEffect(() => {
    const key = model.taskGroupId ?? 'new';
    const target = nextSlotFocusTarget(model);
    const lastKey = `${model.taskGroupId ?? 'new'}:${model.lastCompleted?.round ?? 0}:${model.lastCompleted?.commitStatus ?? ''}`;
    const prev = spawnRef.current;
    if (prev.key !== key) {
      // thread switch (or first mount / new-thread mode) — record, never steal the paste
      spawnRef.current = { key, n: model.nextSlotNumber, last: lastKey };
      return;
    }
    const advanced = model.nextSlotNumber > prev.n || lastKey !== prev.last;
    if (!advanced || !target) return; // pending ask/staged approval — no fresh slot until answered
    spawnRef.current = { key, n: model.nextSlotNumber, last: lastKey };
    window.setTimeout(() => {
      slotRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      slotTaRef.current?.focus();
    }, 60);
  }, [model]);
  React.useEffect(() => {
    if (!model.blockedReason) return;
    // a pending ask / staged approval — bring the slot card into view (no focus steal)
    slotRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [model.blockedReason, model.taskGroupId]);

  // ---- Layer-0 context (settings / lessons / exclusions / counts) — fetched once
  const ctxLoaded = React.useRef(false);
  React.useEffect(() => {
    if (ctxLoaded.current) return;
    ctxLoaded.current = true;
    void (async () => {
      try {
        const settings = await getSetting();
        const excl = await getExclusionConfig();
        const lessons = await db.lessons.toArray();
        const recent = [...lessons].sort((a, b) => b.updatedAt - a.updatedAt)[0];
        const chapterCount = await db.curriculumChapters.count();
        const noteCount = await db.notes.count().catch(() => undefined);
        setCtx({
          learnerLevel: recent?.level ?? 'not yet established',
          sessionLength: settings.sessionLength,
          spendCapUsd: settings.aiSpendCapUsd,
          exclusionsEnabled: excl.enabled,
          exclusionKeys: excl.items.filter((i) => i.enabled).map((i) => i.key).slice(0, 12),
          chapterCount,
          lessonCount: lessons.length,
          noteCount,
        });
      } catch {
        setCtx(null);
      }
    })();
  }, []);

  // ---- Fast Relay preference (persisted)
  React.useEffect(() => {
    try {
      if (window.localStorage.getItem(FAST_RELAY_KEY) === '1') setFastRelay(true);
    } catch {
      // storage unavailable — the toggle stays session-only (honest)
    }
  }, []);
  const changeFastRelay = React.useCallback((v: boolean) => {
    setFastRelay(v);
    try {
      window.localStorage.setItem(FAST_RELAY_KEY, v ? '1' : '0');
    } catch {
      // storage unavailable — the toggle stays session-only (honest)
    }
  }, []);

  // ---- provider availability (honest — checked once per mount)
  React.useEffect(() => {
    let cancelled = false;
    serverProviders()
      .then((list) => {
        if (cancelled) return;
        const ai = list.find((p) => p.kind === 'ai');
        setProviderStatus(ai?.available ? 'ok' : 'no-key');
      })
      .catch(() => {
        if (!cancelled) setProviderStatus('no-key');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- MCP relay snapshot pump: push on mount + every 90s + on demand
  const pushRelaySnapshot = React.useCallback(
    async (manual = false) => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      try {
        let current: Record<string, unknown> = {};
        try {
          const res = await fetch('/api/mcp/snapshot');
          if (res.ok) {
            const j = (await res.json()) as unknown;
            if (isRecord(j)) current = j;
          }
        } catch {
          // no prior snapshot — first push
        }
        const relay = await buildRelaySnapshot();
        const res = await fetch('/api/mcp/snapshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...current, relay }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setSyncState('synced');
        if (manual) notify('Relay snapshot pushed — the MCP relay tools now see this data.');
      } catch (e) {
        setSyncState('idle');
        if (manual) setActionError(`Snapshot push failed — ${e instanceof Error ? e.message : String(e)}. The MCP tools keep their previous snapshot.`);
      } finally {
        syncingRef.current = false;
      }
    },
    [notify, setActionError],
  );
  React.useEffect(() => {
    void pushRelaySnapshot();
    const t = window.setInterval(() => void pushRelaySnapshot(), 90_000);
    return () => window.clearInterval(t);
  }, [pushRelaySnapshot]);

  // ---- paste detection (live, tolerant extractor)
  const extracted = React.useMemo(() => (pasted.trim() ? extractJsonCandidate(pasted) : null), [pasted]);
  const detection = React.useMemo<{ kind: 'empty' | 'no-json' | 'relay' | 'legacy-bundle' | 'legacy-lesson' | 'unrecognized'; json?: Record<string, unknown> }>(() => {
    if (!pasted.trim()) return { kind: 'empty' };
    if (!extracted) return { kind: 'no-json' };
    const json = extracted.json;
    if (!isRecord(json)) return { kind: 'unrecognized' };
    if (json.format === RELAY_PLAN_FORMAT) return { kind: 'relay', json };
    if (looksLikeBundle(json)) return { kind: 'legacy-bundle', json };
    if (typeof json.title === 'string' && (Array.isArray(json.blocks) || Array.isArray(json.targetVocab))) return { kind: 'legacy-lesson', json };
    return { kind: 'unrecognized', json };
  }, [extracted, pasted]);

  // staged-preview checkbox model: uncheckedRefs mirror the executor's cascade
  const stepDeps = React.useMemo(() => {
    const steps = run && Array.isArray(run.planJson.steps) ? run.planJson.steps : [];
    if (!steps.length) return [] as Array<{ stepIndex: number; ref?: string; dependsOnRefs: string[] }>;
    return planStepDependencies({ steps: steps as Parameters<typeof planStepDependencies>[0]['steps'] });
  }, [run]);

  const depSkipped = React.useCallback(
    (dep: { ref?: string; dependsOnRefs: string[] }): boolean =>
      (dep.ref !== undefined && uncheckedRefs.includes(dep.ref)) || dep.dependsOnRefs.some((r) => uncheckedRefs.includes(r)),
    [uncheckedRefs],
  );

  const cascadeLabel = React.useCallback(
    (dep: { ref?: string; dependsOnRefs: string[] }): string | null => {
      if (dep.ref !== undefined && uncheckedRefs.includes(dep.ref)) return `unchecked ${dep.ref}`;
      const hit = dep.dependsOnRefs.find((r) => uncheckedRefs.includes(r));
      return hit ? `depends on unchecked ${hit}` : null;
    },
    [uncheckedRefs],
  );

  const toggleWriteStep = React.useCallback(
    (stepNo: number, nextChecked: boolean) => {
      const dep = stepDeps[stepNo - 1];
      if (!dep) return;
      const refs = [dep.ref, ...dep.dependsOnRefs].filter((r): r is string => !!r);
      setUncheckedRefs((prev) => {
        const next = new Set(prev);
        for (const r of refs) {
          if (nextChecked) next.delete(r);
          else next.add(r);
        }
        return [...next];
      });
    },
    [stepDeps],
  );

  // ---- ask_human reconstruction: a reload mid-ask rebuilds the panel from the SESSION
  const modelAskRun = React.useMemo<DoorRun | null>(() => {
    const e = model.askPending;
    if (!e || !e.plan || !e.report) return null;
    const asks = extractAsks(e.plan).filter((a) =>
      e.report!.steps.some((s) => s.step === a.stepNo && s.op === 'ask_human' && s.state === 'waiting'),
    );
    if (!asks.length) return null;
    const { hasWrites, allowWrite } = planWriteInfo(e.plan);
    return { report: e.report, planJson: e.plan, asks, hasWrites, allowWrite };
  }, [model.askPending]);

  // ---- actions
  const executeOptions = React.useCallback(
    (writeRound: boolean) => ({ transport: 'manual' as const, ...(writeRound ? (fastRelay ? { fastRelay: true } : { stageOnly: true }) : {}) }),
    [fastRelay],
  );

  /** Clear the active slot — the round that consumed the paste is done; a fresh empty input spawns. */
  const clearSlot = React.useCallback(() => {
    setPasted('');
    setAnswers({});
    setUncheckedRefs([]);
  }, []);

  const applyOutcome = React.useCallback(
    (planJson: Record<string, unknown>, outcome: { report: RelayReport; session: RelaySessionRow; stagedPreview?: StagedPreview }, message: string) => {
      const { hasWrites, allowWrite } = planWriteInfo(planJson);
      setRun({
        report: outcome.report,
        planJson,
        stagedPreview: outcome.stagedPreview,
        asks: extractAsks(planJson),
        hasWrites,
        allowWrite,
      });
      clearSlot();
      // the timeline follows the round that just executed (its session row)
      setSelectedSessionId(outcome.session.id);
      setNewThread(false);
      notify(message);
    },
    [clearSlot, notify],
  );

  const runPlan = React.useCallback(async () => {
    if (busy) return;
    if (detection.kind !== 'relay' && detection.kind !== 'legacy-bundle' && detection.kind !== 'legacy-lesson') return;
    const json = detection.json;
    if (!json) return;
    setBusy(true);
    setActionError(null);
    try {
      if (detection.kind !== 'relay') {
        // legacy path — the existing staged-review queue, flows unchanged
        const task = detection.kind === 'legacy-bundle' ? 'autonomous-bundle' : 'lesson';
        const res = await stageValidated(task, json, 'manual');
        if (res.ok) {
          setRun(null);
          notify(`Legacy ${task} JSON staged — review it under "Pending staged changesets" below (legacy payloads do not chain).`);
        } else {
          setActionError(`The reply failed ${task} validation — ${res.issues[0] ?? 'schema mismatch'}. Nothing was staged.`);
        }
        return;
      }
      const { hasWrites, allowWrite } = planWriteInfo(json);
      const readOnly = !hasWrites || !allowWrite;
      const { dexieRelayStore } = await import('@/lib/relay/store');
      const outcome = await executeRelayPlan({ planJson: json }, dexieRelayStore(), executeOptions(!readOnly));
      if (outcome.stagedPreview) {
        applyOutcome(json, outcome, `Round ${outcome.round} staged — review every write below before committing.`);
      } else if (outcome.report.commitStatus === 'read-only') {
        applyOutcome(json, outcome, `Read-only round ${outcome.round} executed — nothing was written.`);
      } else if (outcome.writeCount > 0) {
        applyOutcome(json, outcome, `Committed ${outcome.writeCount} write(s) (Fast Relay) — Round ${outcome.round} is undoable in the timeline and the left rail ledger.`);
        void pushRelaySnapshot();
      } else {
        applyOutcome(json, outcome, `Round ${outcome.round} ${outcome.report.commitStatus} — its card is in the timeline above.`);
      }
    } catch (e) {
      setActionError(`Relay run failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
    } finally {
      setBusy(false);
    }
  }, [applyOutcome, busy, detection, executeOptions, notify, pushRelaySnapshot, setActionError, setBusy]);

  /** the ask panel source: the LIVE run when its asks wait, else the reconstructed session round */
  const askRun: DoorRun | null = waitingAsksOf(run).length ? run : modelAskRun;
  const asksWaiting = waitingAsksOf(askRun);

  const resendWithAnswers = React.useCallback(async () => {
    if (busy || !askRun) return;
    const answered = asksWaiting.map((a) => ({ questionId: a.questionId, answer: (answers[a.questionId] ?? '').trim() }));
    if (answered.length !== asksWaiting.length || answered.some((a) => !a.answer)) return;
    setBusy(true);
    setActionError(null);
    try {
      const { dexieRelayStore } = await import('@/lib/relay/store');
      const writeRound = askRun.hasWrites && askRun.allowWrite;
      const outcome = await executeRelayPlan({ planJson: askRun.planJson }, dexieRelayStore(), {
        ...executeOptions(writeRound),
        answers: answered,
      });
      if (outcome.stagedPreview) {
        applyOutcome(askRun.planJson, outcome, `Answers applied — round ${outcome.round} staged for review.`);
      } else {
        applyOutcome(
          askRun.planJson,
          outcome,
          outcome.writeCount > 0
            ? `Answers applied — committed ${outcome.writeCount} write(s); Round ${outcome.round} is undoable in the timeline.`
            : `Answers applied — round ${outcome.round} ${outcome.report.commitStatus}.`,
        );
        if (outcome.writeCount > 0) void pushRelaySnapshot();
      }
    } catch (e) {
      setActionError(`Resend failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
    } finally {
      setBusy(false);
    }
  }, [answers, applyOutcome, askRun, asksWaiting, busy, executeOptions, pushRelaySnapshot, setActionError, setBusy]);

  const approveSelected = React.useCallback(async () => {
    if (busy || !run?.stagedPreview) return;
    setBusy(true);
    setActionError(null);
    try {
      const { dexieRelayStore } = await import('@/lib/relay/store');
      const store = dexieRelayStore();
      if (uncheckedRefs.length === 0) {
        // the direct path — commit the staged preview as-is
        const outcome = await commitStagedPreview(run.stagedPreview, store, 'manual');
        setRun((prev) => (prev ? { ...prev, report: outcome.report, stagedPreview: undefined } : prev));
        clearSlot();
        setSelectedSessionId(outcome.session.id);
        setNewThread(false);
        notify(`Committed ${outcome.writeCount} write(s) — Round ${outcome.round}'s card carries the Undo button.`);
      } else {
        // honor the checkboxes through the executor's NATIVE cascade
        // (skipped-by-user), then commit the fresh preview directly
        const rerun = await executeRelayPlan({ planJson: run.planJson }, store, { transport: 'manual', uncheckedRefs });
        const fresh = rerun.stagedPreview;
        if (fresh) {
          const outcome = await commitStagedPreview(fresh, store, 'manual');
          setRun((prev) => (prev ? { ...prev, report: outcome.report, stagedPreview: undefined } : prev));
          clearSlot();
          setSelectedSessionId(outcome.session.id);
          setNewThread(false);
          notify(`Committed ${outcome.writeCount} write(s) (selection honored) — Round ${outcome.round}'s card carries the Undo button.`);
        } else {
          setRun((prev) => (prev ? { ...prev, report: rerun.report, stagedPreview: undefined } : prev));
          setSelectedSessionId(rerun.session.id);
          setNewThread(false);
          notify(`Re-run finished ${rerun.report.commitStatus} — no staged writes remained to commit.`);
        }
      }
      void pushRelaySnapshot();
    } catch (e) {
      setActionError(`Commit failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
    } finally {
      setBusy(false);
    }
  }, [busy, clearSlot, notify, pushRelaySnapshot, run, setActionError, setBusy, uncheckedRefs]);

  /** Per-round undo: reverse ONLY this round's writes via the store's applyUndoOp over its bound batch. */
  const undoRound = React.useCallback(
    async (entry: RoundTimelineEntry) => {
      if (busy || !entry.batchId) return;
      setBusy(true);
      setActionError(null);
      try {
        const batch = await db.aiActions.get(entry.batchId);
        if (!batch) throw new Error('the round\'s undo batch is no longer in AI Action History');
        if (batch.undone) throw new Error(`Round ${entry.round} was already undone — nothing was rolled back`);
        const { dexieRelayStore } = await import('@/lib/relay/store');
        const store = dexieRelayStore();
        // the full RelayUndoOp set (incl. restore-row) — the legacy undoBatch
        // skips relay-extended ops, so the relay store applies them here
        for (const op of batch.undoOps) await store.applyUndoOp(op);
        await db.aiActions.update(batch.id, { undone: true });
        await store.recordAudit({
          actor: 'user',
          category: 'sync',
          action: `relay-round-${entry.round}-undone`,
          subject: entry.taskGroupId,
          detail: `Relay round ${entry.round} undone — ${batch.undoOps.length} inverse op(s) applied (prior state restored, FSRS history untouched).`,
          payload: { batchId: batch.id, round: entry.round },
        });
        void pushRelaySnapshot();
        notify(`Round ${entry.round} undone — only that round's writes were reversed; the timeline keeps the report.`);
      } catch (e) {
        setActionError(`Undo failed — ${e instanceof Error ? e.message : String(e)}. No changes were rolled back.`);
      } finally {
        setBusy(false);
      }
    },
    [busy, notify, pushRelaySnapshot, setActionError, setBusy],
  );

  const copySessionInit = React.useCallback(async () => {
    if (!ctx) return;
    const { prompt, estimatedTokens } = buildSessionInitPrompt(ctx, seed.trim() || undefined);
    setInitPrompt(prompt);
    const ok = await copyText(prompt);
    if (ok) {
      notify(`Session Init prompt copied (~${estimatedTokens.toLocaleString()} tokens) — paste it into any AI chat, then paste the hanzi.plan.v1 reply below.`);
    } else {
      setActionError('Clipboard blocked — copy the Session Init prompt from the inspector below.');
    }
  }, [ctx, notify, seed, setActionError]);

  const transferSession = React.useCallback(async () => {
    if (!timelineSession) return;
    const { prompt, estimatedTokens } = buildTransferPrompt(timelineSession, ctx ?? undefined);
    const ok = await copyText(prompt);
    if (ok) {
      notify(
        `Transfer prompt copied (~${estimatedTokens.toLocaleString()} tokens) — paste it into a FRESH chat; it carries ${timelineSession.rounds.length} round(s) of history.`,
      );
    } else {
      setActionError('Clipboard blocked — the transfer prompt was compiled but could not be copied.');
    }
  }, [ctx, notify, setActionError, timelineSession]);

  const startNewThread = React.useCallback(() => {
    setSelectedSessionId(null);
    setNewThread(true);
    setPasted('');
    setAnswers({});
    setUncheckedRefs([]);
    setRun(null);
    notify('New relay thread 新线程 — paste a hanzi.plan.v1 with a fresh taskGroupId; its rounds open a new timeline.');
  }, [notify]);

  const runLoop = React.useCallback(async () => {
    if (loopRunning || busy || providerStatus !== 'ok' || !ctx) return;
    setLoopRunning(true);
    setActionError(null);
    setLoopEvents([]);
    setLoopResult(null);
    const lines: string[] = [];
    try {
      const init = buildSessionInitPrompt(ctx, seed.trim() || undefined).prompt;
      const result = await runRelayLoop(
        init,
        { maxRounds: 6, fastRelay, spendCapUsd: ctx.spendCapUsd, transport: 'api' },
        (ev) => {
          lines.push(`[R${ev.round} ${ev.phase}] ${ev.note}`);
          setLoopEvents([...lines]);
        },
      );
      setLoopResult(result);
      notify(
        `Loop stopped: ${result.stopReason} after ${result.rounds} round(s) — estimated spend $${result.estimatedSpendUsd.toFixed(4)} (estimate).`,
      );
      // follow the loop's rounds in the timeline (the last report names its thread)
      const lastGroup = coerceReport(result.lastReport)?.taskGroupId;
      if (lastGroup) {
        setSelectedSessionId(lastGroup);
        setNewThread(false);
      }
      void pushRelaySnapshot();
    } catch (e) {
      setActionError(`Loop failed — ${e instanceof Error ? e.message : String(e)}. Nothing was committed beyond what the log reports.`);
    } finally {
      setLoopRunning(false);
    }
  }, [busy, ctx, fastRelay, loopRunning, notify, providerStatus, pushRelaySnapshot, seed, setActionError]);

  const allAnswersGiven = asksWaiting.length > 0 && asksWaiting.every((a) => (answers[a.questionId] ?? '').trim());

  // the staged preview renders only while its asks are resolved (ask precedence preserved)
  const showStaged = !!run?.stagedPreview && asksWaiting.length === 0;

  // ------------------------------------------------------------------- render

  return (
    <div className="space-y-5">
      {/* STEP 1 — start a round (Mode A copy + Mode B loop) */}
      <div className="rounded-card border border-hairline bg-inspector p-3">
        <SectionLabel>Step 1 — start a relay round</SectionLabel>
        <textarea
          value={seed}
          onChange={(e) => setSeed(e.target.value)}
          placeholder="Optional seed request for the relay task (e.g. “two lessons on travel small talk, I fly Friday”) — empty means the AI decides"
          aria-label="Optional seed request for the relay task"
          className="mt-2 h-14 w-full resize-none rounded-card border border-hairline bg-canvas p-2.5 text-[12px] leading-relaxed text-ink outline-none placeholder:text-ink-3 focus:border-strong"
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={busy || !ctx} onClick={() => void copySessionInit()}>
            <Copy size={13} /> Copy Session Init Prompt (Mode A)
          </Button>
          <Button
            variant="primary"
            size="sm"
            disabled={busy || loopRunning || providerStatus !== 'ok' || !ctx}
            onClick={() => void runLoop()}
            title={
              providerStatus === 'ok'
                ? 'Run up to 6 relay rounds through the server provider, halting on complete / ask_human / approval / spend cap'
                : 'Needs a configured server AI provider — Mode A (copy the prompt) is the zero-key default'
            }
          >
            {loopRunning ? <Loader2 size={13} className="animate-spin" /> : <Radio size={13} />}
            {loopRunning ? 'Loop running…' : 'Run Autonomous Loop'}
          </Button>
          <span className="font-mono text-[10px] text-ink-3">
            {providerStatus === 'loading' ? 'checking provider…' : providerStatus === 'ok' ? 'Mode B ready · spend cap is an estimate' : 'no server key — Mode A only'}
          </span>
        </div>
        {providerStatus === 'no-key' ? (
          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
            No server AI key configured — the copy-paste loop is the relay default: copy the Session Init prompt into any web chat, paste the
            hanzi.plan.v1 reply below, and copy the round report back to the AI (the active slot below carries the 1-click copy).
          </p>
        ) : null}
        {initPrompt ? (
          <details className="mt-2">
            <summary className="cursor-pointer text-[11px] text-ink-3">Inspect the Session Init prompt ({estimateTokens(initPrompt).toLocaleString()} tokens)</summary>
            <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-canvas p-2.5 font-mono text-[10px] leading-relaxed text-ink-2">
              {initPrompt}
            </pre>
          </details>
        ) : null}
        {loopEvents.length ? (
          <div className="mt-2">
            <SectionLabel>Loop log (live)</SectionLabel>
            <pre className="mt-1.5 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-canvas p-2.5 font-mono text-[10px] leading-relaxed text-ink-2">
              {loopEvents.join('\n')}
            </pre>
          </div>
        ) : null}
        {loopResult ? (
          <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-card border border-hairline bg-canvas px-2.5 py-1.5">
            <span className="font-mono text-[10px] uppercase text-ink-3">stop reason</span>
            <span
              className={cn(
                'rounded-chip border px-1.5 py-0.5 font-mono text-[10px]',
                loopResult.stopReason === 'complete'
                  ? 'border-jade/40 bg-jade-soft text-jade'
                  : loopResult.stopReason === 'error'
                    ? 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar'
                    : 'border-ochre/40 bg-ochre-soft text-ochre',
              )}
            >
              {loopResult.stopReason}
            </span>
            <span className="font-mono text-[10px] text-ink-3">
              {loopResult.rounds} round(s) · est. ${loopResult.estimatedSpendUsd.toFixed(4)} (estimate)
            </span>
            <span className="text-[10px] text-ink-3">every executed round keeps its card in the timeline below</span>
          </div>
        ) : null}
      </div>

      {/* THE TIMELINE — left rail + chronological round stack */}
      <div className="lg:flex lg:items-start lg:gap-4">
        {/* ---- left rail (collapsible on narrow widths) ---- */}
        <aside className="mb-3 lg:mb-0 lg:w-60 lg:shrink-0" aria-label="Relay threads and controls">
          <div className="rounded-card border border-hairline bg-inspector p-3">
            <div className="flex items-center justify-between gap-2">
              <SectionLabel>Relay threads 线程 · {sortedSessions.length}</SectionLabel>
              <button
                onClick={() => setRailOpen((v) => !v)}
                aria-expanded={railOpen}
                className="flex items-center gap-1 rounded-chip border border-hairline bg-canvas px-1.5 py-0.5 text-[10px] text-ink-2 state-change hover:border-strong lg:hidden"
              >
                {railOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                {railOpen ? 'Collapse 收起' : 'Threads & controls'}
              </button>
            </div>
            <div className={cn('mt-2.5 space-y-3', railOpen ? 'block' : 'hidden lg:block')}>
              <div>
                {sortedSessions.length === 0 ? (
                  <p className="text-[11px] leading-relaxed text-ink-3">
                    No relay sessions yet — every executed round is grouped by its plan&apos;s taskGroupId and survives across chats and rounds.
                  </p>
                ) : (
                  <div className="max-h-44 space-y-1 overflow-y-auto">
                    {sortedSessions.map((s) => (
                      <button
                        key={s.id}
                        onClick={() => {
                          setSelectedSessionId(s.id === timelineSession?.id ? null : s.id);
                          setNewThread(false);
                        }}
                        aria-pressed={s.id === timelineSession?.id}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-card border px-2 py-1.5 text-left state-change',
                          s.id === timelineSession?.id ? 'border-cinnabar/40 bg-cinnabar-soft' : 'border-hairline bg-canvas hover:border-strong',
                        )}
                      >
                        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-chip', s.status === 'active' ? 'bg-jade' : 'bg-ink-3')} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[11.5px] font-medium text-ink">{s.taskTitle}</span>
                          <span className="block truncate font-mono text-[9.5px] text-ink-3">
                            {s.id} · {s.rounds.length}R · {s.status}
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                <Button variant="outline" size="xs" className="mt-1.5 w-full" onClick={startNewThread}>
                  <Plus size={11} /> New Thread 新线程
                </Button>
              </div>

              <div className="rounded-card border border-hairline bg-canvas p-2">
                <Button
                  variant="outline"
                  size="xs"
                  className="w-full"
                  disabled={!timelineSession}
                  title={timelineSession ? undefined : 'Run a relay round first — transfer needs a session with history.'}
                  onClick={() => void transferSession()}
                >
                  <ArrowRightLeft size={11} /> Transfer to Fresh Chat
                </Button>
                <p className="mt-1 text-[10px] leading-relaxed text-ink-3">
                  {timelineSession
                    ? 'copies the role summary + Session Init prompt for a brand-new AI chat'
                    : 'available once a relay round has run (a session with history)'}
                </p>
                  {timelineSession && timelineSession.rounds.length ? (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-[10px] text-ink-3">Session history ({timelineSession.rounds.length} round(s))</summary>
                      <pre className="mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-surface p-1.5 font-mono text-[9.5px] leading-relaxed text-ink-2">
                        {sessionHistoryLines(timelineSession.rounds).join('\n')}
                      </pre>
                    </details>
                  ) : null}
                  {timelineSession && Object.keys(timelineSession.refMap ?? {}).length ? (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-[10px] text-ink-3">refMap — {Object.keys(timelineSession.refMap).length} alias(es)</summary>
                      <div className="mt-1 flex flex-wrap gap-1">
                        {Object.entries(timelineSession.refMap).slice(0, 16).map(([ref, id]) => (
                          <span key={ref} className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[9px] text-ink-2">
                            {ref} = {id}
                          </span>
                        ))}
                      </div>
                    </details>
                  ) : null}
                </div>

              <div className="rounded-card border border-hairline bg-canvas p-2.5">
                <Toggle
                  checked={fastRelay}
                  onChange={changeFastRelay}
                  label={<span className="text-[11.5px] font-medium text-ink">Fast Relay 快传</span>}
                />
                <p className="mt-1.5 text-[10px] leading-relaxed text-ink-3">
                  auto-commits purely additive drafts; never auto-commits replace / set_note / archive_lesson / ask_human
                </p>
              </div>

              <div>
                <SectionLabel>Atomic undo ledger 原子回滚</SectionLabel>
                {model.undoLedger.length === 0 ? (
                  <p className="mt-1 text-[10.5px] leading-relaxed text-ink-3">
                    No committed write rounds in this thread yet — READ rounds never touch data.
                  </p>
                ) : (
                  <div className="mt-1.5 max-h-44 space-y-1 overflow-y-auto">
                    {model.undoLedger.map((e) => (
                      <div key={`ledger-${e.round}`} className="flex items-center justify-between gap-1.5 rounded-card border border-hairline bg-canvas px-2 py-1.5">
                        <span className={cn('min-w-0 flex-1 truncate text-[10.5px]', e.undone ? 'text-ink-3 line-through' : 'text-ink-2')} title={e.undoLabel}>
                          {e.undoLabel}
                        </span>
                        {e.undoable ? (
                          <button
                            onClick={() => void undoRound(e)}
                            disabled={busy}
                            title="Reverses ONLY this round's writes; later rounds that referenced them may dangle."
                            className="flex shrink-0 items-center gap-1 rounded-chip border border-ochre/50 bg-ochre-soft px-1.5 py-0.5 text-[10px] text-ochre state-change hover:border-ochre disabled:pointer-events-none disabled:opacity-50"
                          >
                            <Undo2 size={10} /> Undo
                          </button>
                        ) : (
                          <span className="shrink-0 rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[9px] text-ink-3">Undone 已撤销</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </aside>

        {/* ---- center column: the chronological round stack ---- */}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="text-[15px] font-semibold text-ink">灵枢 Relay</span>
            <span className="font-mono text-[10px] text-ink-3">{model.taskGroupId ?? 'new thread 新线程'}</span>
            {timelineSession ? <span className="min-w-0 flex-1 truncate text-[12px] text-ink-2">{timelineSession.taskTitle}</span> : null}
          </div>
          <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">
            Round-by-round relay timeline 回合时间线 — completed rounds stay intact; the next empty slot spawns below.
          </p>

          <div className="mt-3 space-y-3" role="list" aria-label="Relay rounds, oldest first">
            {model.completed.map((e) => (
              <div key={`round-${e.round}`} role="listitem">
                <RoundCard entry={e} busy={busy} onUndo={(entry) => void undoRound(entry)} />
              </div>
            ))}
          </div>

          {/* the ACTIVE slot — the fresh empty input card */}
          <div
            ref={slotRef}
            id={nextSlotFocusTarget(model) ?? undefined}
            className="mt-3 overflow-hidden rounded-card border border-ochre/60 bg-canvas"
            aria-label={`Round ${model.nextSlotNumber} input slot`}
          >
            <div className="flex flex-wrap items-center gap-1.5 border-b border-hairline bg-ochre-soft px-3 py-2">
              <span className="rounded-chip border border-ochre/50 bg-canvas px-1.5 py-0.5 font-mono text-[9.5px] font-semibold uppercase text-ochre">
                Round {model.nextSlotNumber} · 回合 · Active
              </span>
              {model.lastCompleted && model.lastCompleted.report ? (
                <ActiveSlotCopyReport entry={model.lastCompleted} />
              ) : (
                <span className="text-[11px] text-ink-3">
                  {newThread
                    ? 'a fresh thread — the next plan with a new taskGroupId opens Round 1'
                    : model.completed.length === 0
                      ? 'no round has run yet — paste the first hanzi.plan.v1'
                      : 'ready for the next plan'}
                </span>
              )}
              {model.blockedReason ? (
                <span className="rounded-chip border border-ochre/50 bg-canvas px-1.5 py-0.5 font-mono text-[9px] uppercase text-ochre">
                  {model.blockedReason === 'ask'
                    ? `Round ${model.entries.length} waits on an answer`
                    : showStaged
                      ? `Round ${model.entries.length} staged — approve below`
                      : `Round ${model.entries.length} staged — re-paste the plan to restage`}
                </span>
              ) : null}
            </div>
            <div className="space-y-3 p-3">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card border border-hairline bg-inspector px-2.5 py-1.5 text-[11px] text-ink-2">
                <span className="font-mono text-[9.5px] uppercase text-ink-3">loop</span>
                <span>
                  1. Copy Round {model.lastCompleted?.round ?? 0} Report
                  {model.lastCompleted ? '' : ' (once one round ran)'} → 2. paste into your AI chat → 3. paste its
                  Round {model.nextSlotNumber} hanzi.plan.v1 JSON below
                </span>
              </div>

              {/* ask_human stops — answer inline, resend with answers (live or reconstructed from the session) */}
              {asksWaiting.length ? (
                <div className="rounded-card border border-ochre/50 bg-ochre-soft p-2.5">
                  <SectionLabel>
                    Round {askRun?.report.round ?? model.nextSlotNumber - 1} stopped on a question (ask_human) — answer to continue
                  </SectionLabel>
                  <div className="mt-2 space-y-2.5">
                    {asksWaiting.map((ask) => (
                      <div key={ask.questionId} className="rounded-card border border-hairline bg-canvas p-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[9px] uppercase text-ink-3">{ask.kind}</span>
                          <span className="font-mono text-[10px] text-ink-3">step {ask.stepNo} · {ask.questionId}</span>
                        </div>
                        <p className="mt-1.5 text-[12px] leading-relaxed text-ink">{ask.prompt}</p>
                        {ask.options?.length ? (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {ask.options.map((opt) => (
                              <button
                                key={opt}
                                onClick={() => setAnswers((a) => ({ ...a, [ask.questionId]: opt }))}
                                aria-pressed={answers[ask.questionId] === opt}
                                className={cn(
                                  'rounded-chip border px-2 py-1 text-[11px] state-change',
                                  answers[ask.questionId] === opt
                                    ? 'border-ochre bg-ochre-soft font-medium text-ochre'
                                    : 'border-hairline bg-surface text-ink-2 hover:border-strong',
                                )}
                              >
                                {opt}
                              </button>
                            ))}
                          </div>
                        ) : null}
                        <input
                          value={answers[ask.questionId] ?? ''}
                          onChange={(e) => setAnswers((a) => ({ ...a, [ask.questionId]: e.target.value }))}
                          placeholder="…or type your own answer"
                          aria-label={`Your answer to ${ask.questionId}`}
                          className="mt-2 h-8 w-full rounded-card border border-hairline bg-surface px-2 text-[11px] text-ink placeholder:text-ink-3 focus:border-strong"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Button variant="primary" size="sm" disabled={busy || !allAnswersGiven} onClick={() => void resendWithAnswers()}>
                      <Send size={13} /> Resend with Answers
                    </Button>
                    <span className="text-[11px] text-ink-3">
                      {allAnswersGiven
                        ? 'the SAME plan re-runs with your answers bound to their question ids'
                        : 'answer every question to enable the resend — or paste a different plan below to skip'}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* staged write preview — checkboxes + topology + approve */}
              {showStaged && run?.stagedPreview ? (
                <div className="rounded-card border border-ochre/50 bg-ochre-soft p-2.5">
                  <div className="flex flex-wrap items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-ink">Staged round {run.stagedPreview.round} — review every write before committing</div>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        <StatChip label="writes" value={run.stagedPreview.writes.length} tone="ochre" />
                        <StatChip label="sources" value={run.stagedPreview.sources.length} />
                        <StatChip label="commit" value="waiting-human" tone="ochre" />
                      </div>
                    </div>
                  </div>

                  <div className="mt-3">
                    <SectionLabel>Topology preview</SectionLabel>
                    <div className="mt-1.5">
                      <StagedTopologySvg preview={run.stagedPreview} uncheckedRefs={uncheckedRefs} stepDeps={stepDeps} />
                    </div>
                  </div>

                  <div className="mt-3">
                    <SectionLabel>Apply only what you want — unchecking a $ref cascades to its dependents</SectionLabel>
                    <div className="mt-1.5 space-y-1.5">
                      {run.stagedPreview.sources.map((src) => {
                        const stepNo = parseInt(src.step, 10);
                        const dep = stepDeps[stepNo - 1];
                        const skipped = dep ? depSkipped(dep) : false;
                        const label = dep ? cascadeLabel(dep) : null;
                        return (
                          <label
                            key={src.step}
                            className={cn(
                              'flex cursor-pointer items-start gap-2 rounded-card border px-2 py-1.5 state-change',
                              !skipped ? 'border-hairline bg-canvas hover:border-strong' : 'border-hairline bg-subtle opacity-70 hover:opacity-90',
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={!skipped}
                              onChange={(e) => toggleWriteStep(stepNo, e.target.checked)}
                              className="mt-0.5 h-3.5 w-3.5 accent-cinnabar"
                            />
                            <span className="min-w-0 flex-1 text-[11px] leading-relaxed text-ink-2">
                              <span className="font-medium text-ink">{src.step}</span> — {src.summary}
                              {label ? <span className="ml-1.5 font-mono text-[9px] text-ochre">{label}</span> : null}
                              {dep?.ref && !label ? <span className="ml-1.5 font-mono text-[9px] text-ink-3">{dep.ref}</span> : null}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => void approveSelected()}>
                      <Check size={13} /> Approve Selected &amp; Commit
                    </Button>
                    <span className="text-[11px] text-ink-3">
                      commitStagedPreview applies the batch — the round card above carries its own Undo button
                    </span>
                  </div>
                </div>
              ) : null}

              {/* the paste door — paste JSON, validate, run */}
              <div>
                <label htmlFor={`relay-slot-input-${model.taskGroupId ?? 'new'}`} className="sr-only">
                  Paste the AI plan or task JSON reply for Round {model.nextSlotNumber}
                </label>
                <textarea
                  id={`relay-slot-input-${model.taskGroupId ?? 'new'}`}
                  ref={slotTaRef}
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder={`Paste the AI reply for Round ${model.nextSlotNumber} — a hanzi.plan.v1 plan runs the relay round; an ai-autonomous-bundle or bare lesson JSON stages through the existing review queue; prose and \`\`\`json fences are stripped`}
                  aria-label={`Paste the AI plan or task JSON reply for Round ${model.nextSlotNumber}`}
                  className="h-28 w-full resize-none rounded-card border border-hairline bg-surface p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none placeholder:text-ink-3 focus-ring"
                />

                {detection.kind === 'relay' ? (
                  <div className="mt-2 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade" role="status">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <Check size={13} /> hanzi.plan.v1 detected — Run Plan executes relay Round {model.nextSlotNumber}.
                    </span>
                  </div>
                ) : null}
                {detection.kind === 'legacy-bundle' || detection.kind === 'legacy-lesson' ? (
                  <div className="mt-2 rounded-card border border-indigo/40 bg-indigo-soft px-3 py-2 text-[12px] text-indigo" role="status">
                    <span className="inline-flex items-center gap-1.5 font-semibold">
                      <FileDiff size={13} /> Legacy {detection.kind === 'legacy-bundle' ? 'autonomous-bundle' : 'lesson'} JSON detected — it stages
                      through the existing review queue (legacy payloads do not chain).
                    </span>
                  </div>
                ) : null}
                {detection.kind === 'no-json' ? (
                  <div className="mt-2 rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2 text-[12px] leading-relaxed text-ochre" role="alert">
                    No JSON object found yet — keep pasting; the reply that contains the JSON (or its fenced block) validates live.
                  </div>
                ) : null}
                {detection.kind === 'unrecognized' ? (
                  <div className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-[12px] leading-relaxed text-cinnabar" role="alert">
                    The JSON matched neither hanzi.plan.v1 nor a known legacy task shape — the relay needs the versioned envelope
                    (format / taskGroupId / session / steps).
                  </div>
                ) : null}

                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy || (detection.kind !== 'relay' && detection.kind !== 'legacy-bundle' && detection.kind !== 'legacy-lesson')}
                    onClick={() => void runPlan()}
                  >
                    {busy ? <Loader2 size={13} className="animate-spin" /> : <ClipboardPaste size={13} />} Run Plan
                  </Button>
                  <span className="text-[11px] text-ink-3">
                    {detection.kind === 'relay'
                      ? fastRelay
                        ? 'Fast Relay 快传 is ON — purely additive drafts commit without pausing'
                        : 'READ-only plans run immediately; write plans stage for review (or auto-commit with Fast Relay)'
                      : 'enabled once the pasted JSON passes detection'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* MCP snapshot sync */}
      <div className="flex flex-wrap items-center gap-2 rounded-card border border-hairline bg-subtle p-2.5">
        <RefreshCw size={12} className={cn(syncState === 'syncing' && 'animate-spin', 'text-ink-3')} />
        <span className="font-mono text-[10px] uppercase text-ink-3">mcp relay snapshot</span>
        <span className="text-[11px] text-ink-3">
          {syncState === 'synced' ? 'synced — get_op_registry / run_relay_plan / get_relay_session see this data' : syncState === 'syncing' ? 'pushing…' : 'not synced yet'}
        </span>
        <Button variant="ghost" size="xs" disabled={syncState === 'syncing'} onClick={() => void pushRelaySnapshot(true)}>
          Sync now
        </Button>
      </div>
    </div>
  );
}

/** The 1-click "Copy Round N Report" at the top of the fresh active slot. */
function ActiveSlotCopyReport({ entry }: { entry: RoundTimelineEntry }) {
  const [copied, setCopied] = React.useState(false);
  const copy = React.useCallback(async () => {
    if (!entry.report) return;
    const ok = await copyText(JSON.stringify(entry.report, null, 2));
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 1600);
  }, [entry.report]);
  return (
    <Button variant="outline" size="xs" disabled={!entry.report} onClick={() => void copy()}>
      <Copy size={11} /> {copied ? 'Copied' : `Copy Round ${entry.round} Report`}
    </Button>
  );
}
