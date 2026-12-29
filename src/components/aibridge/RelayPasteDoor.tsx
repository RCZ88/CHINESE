'use client';

/**
 * RelayPasteDoor — the V5 Unified Paste Door (the "Relay 行枢" tab of the AI
 * Copilot drawer).
 *
 * ONE paste surface for every AI reply shape, driving the V5 relay protocol:
 *
 *   Step 1 — start a round:
 *     · Mode A (zero keys): copy the Session Init prompt into any web chat.
 *     · Mode B (server provider): the bounded autonomous loop (runRelayLoop)
 *       with a live mono event log + an honest stop-reason summary.
 *   Step 2 — the paste door: ONE textarea + ONE primary "Run Plan" button.
 *     Auto-detect routes hanzi.plan.v1 to the relay path and any legacy
 *     task/bundle JSON to the existing staged-review queue (existing flows
 *     unchanged).
 *   · READ-only plans execute immediately → mono report steps with state
 *     chips (done jade / failed cinnabar / read indigo / skipped muted /
 *     waiting gold) + Copy Report (hanzi.report.v1).
 *   · WRITE plans stage (stageOnly) → mini topology SVG + per-write checkbox
 *     list with a dependency cascade via planStepDependencies, the Fast Relay
 *     toggle (localStorage 'hanzi-lab-fast-relay') and Approve Selected &
 *     Commit via commitStagedPreview (the batch lands in the drawer's Undo
 *     Ledger — 1-click undo already exists there).
 *   · ask_human stops render inline with option buttons + free text;
 *     "Resend with Answers" re-runs the SAME plan with { answers }.
 *   · taskGroupId switcher over db.aiRelaySessions (active first) with the
 *     session history + refMap summary and "Transfer to Fresh Chat"
 *     (buildTransferPrompt → clipboard).
 *   · The relay snapshot pump for the MCP server (get_op_registry /
 *     run_relay_plan / get_relay_session read it).
 *
 * Conventions: existing drawer tokens (bg-surface / border-hairline / text-ink,
 * state-change, keycap), mono logs, zero emojis, no per-row AI buttons,
 * Tier-2 calm (no animation loops).
 */

import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowRightLeft,
  Check,
  ClipboardPaste,
  Copy,
  FileDiff,
  Loader2,
  Radio,
  RefreshCw,
  Send,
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
  type RelayReport,
  type ReportStep,
  type ReportStepState,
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
import type { RelaySessionRow } from '@/lib/domain/types';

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

/** Report step state → the chip tone contract (done jade / failed cinnabar / read indigo / skipped muted / waiting gold). */
const STEP_CHIP: Record<ReportStepState, string> = {
  done: 'border-jade/40 bg-jade-soft text-jade',
  failed: 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar',
  read: 'border-indigo/40 bg-indigo-soft text-indigo',
  skipped: 'border-hairline bg-subtle text-ink-3',
  'skipped-by-user': 'border-hairline bg-subtle text-ink-3',
  'not-run': 'border-hairline bg-subtle text-ink-3',
  waiting: 'border-ochre/40 bg-ochre-soft text-ochre',
};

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
// Report card — mono step lines + state chips + Copy Report
// ---------------------------------------------------------------------------

function RelayReportCard({ report }: { report: RelayReport }) {
  const [copied, setCopied] = React.useState(false);
  const copyReport = React.useCallback(async () => {
    const ok = await copyText(JSON.stringify(report, null, 2));
    setCopied(ok);
    if (ok) window.setTimeout(() => setCopied(false), 1600);
  }, [report]);
  return (
    <div className="rounded-card border border-hairline bg-inspector p-3">
      <div className="flex flex-wrap items-center gap-2">
        <SectionLabel>Round report — hanzi.report.v1 · round {report.round}</SectionLabel>
        <span className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[9px] uppercase text-ink-2">
          {report.commitStatus}
        </span>
        <span className="text-[10px] text-ink-3">
          {report.steps.filter((s) => s.state === 'read').length} read · {report.steps.filter((s) => s.state === 'done').length} done ·{' '}
          {report.steps.filter((s) => s.state === 'failed').length} failed
        </span>
        <Button variant="outline" size="xs" className="ml-auto" onClick={() => void copyReport()}>
          <Copy size={11} /> {copied ? 'Copied' : 'Copy Report (hanzi.report.v1)'}
        </Button>
      </div>
      <div className="mt-2 max-h-72 space-y-1 overflow-y-auto font-mono text-[10.5px] leading-relaxed">
        {report.steps.map((s: ReportStep) => (
          <div key={s.step} className="flex items-start gap-2">
            <span className={cn('shrink-0 rounded-chip border px-1 py-px text-[9px]', STEP_CHIP[s.state])}>{s.state}</span>
            <span className="min-w-0 flex-1 break-words text-ink-2">
              <span className="text-ink">
                {s.step}. {s.op}
              </span>
              {s.target ? <span className="text-ink-3"> [{s.target}]</span> : null} {s.detail}
            </span>
            <span className="shrink-0 text-ink-3">{s.ms}ms</span>
          </div>
        ))}
      </div>
      {report.stateBlock.length ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-[10px] text-ink-3">State block ({report.stateBlock.length} entit{report.stateBlock.length === 1 ? 'y' : 'ies'})</summary>
          <pre className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-canvas p-2 font-mono text-[10px] leading-relaxed text-ink-2">
            {report.stateBlock.join('\n')}
          </pre>
        </details>
      ) : null}
      {report.escapeHatches.length ? (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[10px] text-ink-3">Escape hatches ({report.escapeHatches.length}) — refetch ops for elided data</summary>
          <pre className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-canvas p-2 font-mono text-[10px] leading-relaxed text-ink-2">
            {report.escapeHatches.join('\n')}
          </pre>
        </details>
      ) : null}
    </div>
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

  // ---- Step 2 state: the paste door + the executed round
  const [pasted, setPasted] = React.useState('');
  const [run, setRun] = React.useState<DoorRun | null>(null);
  const [uncheckedRefs, setUncheckedRefs] = React.useState<string[]>([]);
  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const [fastRelay, setFastRelay] = React.useState(false);

  // ---- Mode B loop state
  const [loopEvents, setLoopEvents] = React.useState<string[]>([]);
  const [loopRunning, setLoopRunning] = React.useState(false);
  const [loopResult, setLoopResult] = React.useState<RelayLoopResult | null>(null);
  const [loopReport, setLoopReport] = React.useState<RelayReport | null>(null);

  // ---- sessions + MCP sync state
  const [selectedSessionId, setSelectedSessionId] = React.useState<string | null>(null);
  const [syncState, setSyncState] = React.useState<'idle' | 'syncing' | 'synced'>('idle');
  const syncingRef = React.useRef(false);

  const sessions = useLiveQuery(() => db.aiRelaySessions.toArray(), [], [] as RelaySessionRow[]);
  const sortedSessions = React.useMemo(
    () =>
      [...(sessions ?? [])].sort((a, b) =>
        a.status === b.status ? b.updatedAt - a.updatedAt : a.status === 'active' ? -1 : 1,
      ),
    [sessions],
  );
  const selected = sortedSessions.find((s) => s.id === selectedSessionId) ?? null;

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
        for (const r of refs) (nextChecked ? next.delete(r) : next.add(r));
        return [...next];
      });
    },
    [stepDeps],
  );

  // ---- actions
  const executeOptions = React.useCallback(
    (writeRound: boolean) => ({ transport: 'manual' as const, ...(writeRound ? (fastRelay ? { fastRelay: true } : { stageOnly: true }) : {}) }),
    [fastRelay],
  );

  const applyOutcome = React.useCallback(
    (planJson: Record<string, unknown>, outcome: { report: RelayReport; stagedPreview?: StagedPreview }, message: string) => {
      const { hasWrites, allowWrite } = planWriteInfo(planJson);
      setRun({
        report: outcome.report,
        planJson,
        stagedPreview: outcome.stagedPreview,
        asks: extractAsks(planJson),
        hasWrites,
        allowWrite,
      });
      setUncheckedRefs([]);
      setAnswers({});
      notify(message);
    },
    [notify],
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
        applyOutcome(json, outcome, `Committed ${outcome.writeCount} write(s) (Fast Relay) — the batch is in AI Action History with 1-click undo.`);
        void pushRelaySnapshot();
      } else {
        applyOutcome(json, outcome, `Round ${outcome.round} ${outcome.report.commitStatus} — see the report below.`);
      }
    } catch (e) {
      setActionError(`Relay run failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
    } finally {
      setBusy(false);
    }
  }, [applyOutcome, busy, detection, executeOptions, notify, pushRelaySnapshot, setActionError, setBusy]);

  const asksWaiting = React.useMemo(() => {
    if (!run) return [] as AskStep[];
    return run.asks.filter((a) =>
      run.report.steps.some((s) => s.step === a.stepNo && s.op === 'ask_human' && s.state === 'waiting'),
    );
  }, [run]);

  const resendWithAnswers = React.useCallback(async () => {
    if (busy || !run) return;
    const answered = asksWaiting.map((a) => ({ questionId: a.questionId, answer: (answers[a.questionId] ?? '').trim() }));
    if (answered.length !== asksWaiting.length || answered.some((a) => !a.answer)) return;
    setBusy(true);
    setActionError(null);
    try {
      const { dexieRelayStore } = await import('@/lib/relay/store');
      const writeRound = run.hasWrites && run.allowWrite;
      const outcome = await executeRelayPlan({ planJson: run.planJson }, dexieRelayStore(), {
        ...executeOptions(writeRound),
        answers: answered,
      });
      if (outcome.stagedPreview) {
        applyOutcome(run.planJson, outcome, `Answers applied — round ${outcome.round} staged for review.`);
      } else {
        applyOutcome(
          run.planJson,
          outcome,
          outcome.writeCount > 0
            ? `Answers applied — committed ${outcome.writeCount} write(s); the batch is in AI Action History with 1-click undo.`
            : `Answers applied — round ${outcome.round} ${outcome.report.commitStatus}.`,
        );
        if (outcome.writeCount > 0) void pushRelaySnapshot();
      }
    } catch (e) {
      setActionError(`Resend failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
    } finally {
      setBusy(false);
    }
  }, [answers, applyOutcome, asksWaiting, busy, executeOptions, notify, pushRelaySnapshot, run, setActionError, setBusy]);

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
        notify(`Committed ${outcome.writeCount} write(s) — round ${outcome.round} is in AI Action History with 1-click undo.`);
      } else {
        // honor the checkboxes through the executor's NATIVE cascade
        // (skipped-by-user), then commit the fresh preview directly
        const rerun = await executeRelayPlan({ planJson: run.planJson }, store, { transport: 'manual', uncheckedRefs });
        const fresh = rerun.stagedPreview;
        if (fresh) {
          const outcome = await commitStagedPreview(fresh, store, 'manual');
          setRun((prev) => (prev ? { ...prev, report: outcome.report, stagedPreview: undefined } : prev));
          notify(`Committed ${outcome.writeCount} write(s) (selection honored) — batch in AI Action History with 1-click undo.`);
        } else {
          setRun((prev) => (prev ? { ...prev, report: rerun.report, stagedPreview: undefined } : prev));
          notify(`Re-run finished ${rerun.report.commitStatus} — no staged writes remained to commit.`);
        }
      }
      void pushRelaySnapshot();
    } catch (e) {
      setActionError(`Commit failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
    } finally {
      setBusy(false);
    }
  }, [busy, notify, pushRelaySnapshot, run, setActionError, setBusy, uncheckedRefs]);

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
    if (!selected) return;
    const { prompt, estimatedTokens } = buildTransferPrompt(selected, ctx ?? undefined);
    const ok = await copyText(prompt);
    if (ok) {
      notify(
        `Transfer prompt copied (~${estimatedTokens.toLocaleString()} tokens) — paste it into a FRESH chat; it carries ${selected.rounds.length} round(s) of history.`,
      );
    } else {
      setActionError('Clipboard blocked — the transfer prompt was compiled but could not be copied.');
    }
  }, [ctx, notify, selected, setActionError]);

  const runLoop = React.useCallback(async () => {
    if (loopRunning || busy || providerStatus !== 'ok' || !ctx) return;
    setLoopRunning(true);
    setActionError(null);
    setLoopEvents([]);
    setLoopResult(null);
    setLoopReport(null);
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
      const report = coerceReport(result.lastReport);
      if (report) setLoopReport(report);
      notify(
        `Loop stopped: ${result.stopReason} after ${result.rounds} round(s) — estimated spend $${result.estimatedSpendUsd.toFixed(4)} (estimate).`,
      );
      void pushRelaySnapshot();
    } catch (e) {
      setActionError(`Loop failed — ${e instanceof Error ? e.message : String(e)}. Nothing was committed beyond what the log reports.`);
    } finally {
      setLoopRunning(false);
    }
  }, [busy, ctx, fastRelay, loopRunning, notify, providerStatus, pushRelaySnapshot, seed, setActionError]);

  const allAnswersGiven = asksWaiting.length > 0 && asksWaiting.every((a) => (answers[a.questionId] ?? '').trim());
  const shownReport = run?.report ?? loopReport;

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
            hanzi.plan.v1 reply below, and paste the report back (the door below shows the continuation packet when a round ends).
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
            {loopReport ? (
              <span className="text-[10px] text-ink-3">the last round report renders in the report card below</span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* STEP 2 — the unified paste door */}
      <div>
        <SectionLabel>Step 2 — paste a hanzi.plan.v1 plan, or any legacy task JSON</SectionLabel>
        <textarea
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          placeholder='Paste the AI reply here — a hanzi.plan.v1 plan runs the relay loop; an ai-autonomous-bundle or bare lesson JSON stages through the existing review queue; prose and ```json fences are stripped'
          aria-label="Paste the AI plan or task JSON reply"
          className="mt-2 h-36 w-full resize-none rounded-card border border-hairline bg-inspector p-3 font-mono text-[11px] leading-relaxed text-ink outline-none focus-ring"
        />

        {/* live detection verdict */}
        {detection.kind === 'relay' ? (
          <div className="mt-2 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade" role="status">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Check size={13} /> hanzi.plan.v1 detected — Run Plan executes the relay round.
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

        <div className="mt-3 flex flex-wrap items-center gap-2">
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
              ? 'READ-only plans run immediately; write plans stage for review (or auto-commit with Fast Relay)'
              : 'enabled once the pasted JSON passes detection'}
          </span>
        </div>
      </div>

      {/* ask_human stops — answer inline, resend with answers */}
      {asksWaiting.length ? (
        <div className="rounded-card border border-ochre/50 bg-ochre-soft p-3">
          <SectionLabel>The plan stopped on a question (ask_human) — answer to continue</SectionLabel>
          <div className="mt-2 space-y-3">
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
              {allAnswersGiven ? 'the SAME plan re-runs with your answers bound to their question ids' : 'answer every question to enable the resend'}
            </span>
          </div>
        </div>
      ) : null}

      {/* staged write preview — checkboxes + topology + fast relay + approve */}
      {run?.stagedPreview && asksWaiting.length === 0 ? (
        <div className="rounded-card border border-ochre/50 bg-ochre-soft p-3">
          <div className="flex flex-wrap items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-[13px] font-semibold text-ink">Staged round {run.stagedPreview.round} — review every write before committing</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                <StatChip label="writes" value={run.stagedPreview.writes.length} tone="ochre" />
                <StatChip label="sources" value={run.stagedPreview.sources.length} />
                <StatChip label="commit" value="waiting-human" tone="ochre" />
              </div>
            </div>
            <Toggle
              checked={fastRelay}
              onChange={changeFastRelay}
              label={<span className="text-[11px] text-ink-2">Fast Relay: auto-commit additive drafts</span>}
            />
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
              commitStagedPreview applies the batch — it lands in AI Action History below with 1-click undo
            </span>
          </div>
        </div>
      ) : null}

      {/* the round report (paste-run or loop) */}
      {shownReport ? <RelayReportCard report={shownReport} /> : null}

      {/* taskGroupId switcher + transfer */}
      <div className="rounded-card border border-hairline bg-inspector p-3">
        <SectionLabel>Relay sessions (taskGroupId) — {sortedSessions.length} known</SectionLabel>
        {sortedSessions.length === 0 ? (
          <p className="mt-1.5 text-[12px] leading-relaxed text-ink-3">
            No relay sessions yet — every executed round is grouped by its plan&apos;s taskGroupId and survives across chats and rounds.
          </p>
        ) : (
          <>
            <div className="mt-2 max-h-40 space-y-1 overflow-y-auto">
              {sortedSessions.map((s) => (
                <button
                  key={s.id}
                  onClick={() => setSelectedSessionId(s.id === selectedSessionId ? null : s.id)}
                  aria-pressed={s.id === selectedSessionId}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-card border px-2.5 py-1.5 text-left state-change',
                    s.id === selectedSessionId ? 'border-cinnabar/40 bg-cinnabar-soft' : 'border-hairline bg-canvas hover:border-strong',
                  )}
                >
                  <span className={cn('h-1.5 w-1.5 shrink-0 rounded-chip', s.status === 'active' ? 'bg-jade' : 'bg-ink-3')} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-medium text-ink">{s.taskTitle}</span>
                    <span className="block truncate font-mono text-[10px] text-ink-3">
                      {s.id} · {s.rounds.length} round(s) · {s.status}
                    </span>
                  </span>
                </button>
              ))}
            </div>
            {selected ? (
              <div className="mt-2.5 rounded-card border border-hairline bg-canvas p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button variant="outline" size="xs" onClick={() => void transferSession()}>
                    <ArrowRightLeft size={11} /> Transfer to Fresh Chat
                  </Button>
                  <span className="text-[10px] text-ink-3">copies the role summary + Session Init prompt for a brand-new AI chat</span>
                </div>
                {selected.rounds.length ? (
                  <details className="mt-2" open>
                    <summary className="cursor-pointer text-[10px] text-ink-3">Session history ({selected.rounds.length} round(s))</summary>
                    <pre className="mt-1.5 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-surface p-2 font-mono text-[10px] leading-relaxed text-ink-2">
                      {sessionHistoryLines(selected.rounds).join('\n')}
                    </pre>
                  </details>
                ) : null}
                {Object.keys(selected.refMap ?? {}).length ? (
                  <details className="mt-1.5">
                    <summary className="cursor-pointer text-[10px] text-ink-3">refMap — {Object.keys(selected.refMap).length} alias(es)</summary>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {Object.entries(selected.refMap).slice(0, 16).map(([ref, id]) => (
                        <span key={ref} className="rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[9px] text-ink-2">
                          {ref} = {id}
                        </span>
                      ))}
                    </div>
                  </details>
                ) : null}
              </div>
            ) : null}
          </>
        )}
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
