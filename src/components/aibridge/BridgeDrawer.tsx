'use client';

/**
 * AI Copilot Drawer — the v5 autonomous AI orchestration surface (WS-2/3).
 *
 * The DEFAULT experience replaces the old "pick one narrow task + fill
 * forms" bridge: the AI inspects the capability manifest and the learner
 * state and decides EVERYTHING (what to teach, how many lessons, difficulty,
 * branching topology, exclusions, practice). The human stays in control via
 * lightweight overrides, per-action checkboxes and 1-click undo.
 *
 *   1. Active Chat switcher — chat-session registry (lean continuation
 *      prompts for initialized chats, Master Transfer Briefing for new AIs).
 *   2. Zero-mandatory-inputs bar — "Let AI Decide Next Step" (0 typing),
 *      Lean/Full toggle, optional request textarea, Mode B "Run Directly
 *      (API)" and a collapsed Optional Structural Guide (every field empty =
 *      "AI Decides").
 *   3. Paste-back — normalizeToBundle auto-detects bare lesson JSON vs a
 *      full ai-autonomous-bundle, with friendly Zod hints + Fix-JSON prompt.
 *   4. Multi-step Mode A — when the AI replies request_more_context, answer
 *      from the local db (context-fetchers) and copy the Step-2 prompt back.
 *   5. Visual Bundle Review Card — rationale, counts, mini topology SVG
 *      preview, an INDIVIDUAL CHECKBOX on every action, selective apply and
 *      1-click undo of the whole applied set.
 *
 * The legacy per-task manual exchange stays reachable: a caller-provided
 * `request` (settings/AiProvidersTab, openBridge) opens the task-specific
 * exchange, and the "Advanced tasks (manual)" accordion exposes every
 * AiTaskType. The staged-changeset queue (inspect/approve/reject, per-task
 * previews, edit-before-approve, undo history) remains fully functional for
 * ALL task types — approving an autonomous bundle applies it with the
 * default all-checked selection.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  X,
  Copy,
  ClipboardPaste,
  Check,
  Undo2,
  ShieldCheck,
  FileDiff,
  History,
  Sparkles,
  ChevronDown,
  ChevronRight,
  Bot,
  Loader2,
  Plus,
  Pencil,
  Trash2,
  RefreshCw,
  Zap,
} from 'lucide-react';
import { db, getMeta, setMeta } from '@/lib/db/db';
import {
  compileManualPrompt,
  stageManualPasted,
  applyChangeset,
  rejectChangeset,
  undoBatch,
} from '@/lib/aibridge/bridge';
import { parseTaskArtifact, diffForTask } from '@/lib/aibridge/tasks';
import {
  buildLessonPacket,
  buildNoteLessonPacket,
  buildHskAssignmentPacket,
  buildPassageAnalysisPacket,
  buildWordEnrichmentPacket,
  buildNotesOrganizePacket,
  buildAutonomyPacket,
} from '@/lib/aibridge/packets';
import { stageAutonomousBundle, applyAutonomousBundle } from '@/lib/aibridge/bundle';
import {
  normalizeToBundle,
  bundleIsContextRequest,
  bundleActionCount,
  defaultSelection,
  selectionHasActions,
  type AutonomousBundle,
  type BundleSelection,
  type BundleContextRequest,
} from '@/lib/aibridge/bundle-schema';
import { compileFullAutonomyPrompt } from '@/lib/aibridge/manifest';
import {
  ensureDefaultSession,
  createSession,
  switchActiveSession,
  renameSession,
  deleteSession,
  markChatSynced,
  buildLeanAutonomyPrompt,
  buildTransferBriefing,
} from '@/lib/aibridge/chat-sessions';
import { answerContextRequests, buildStep2Prompt } from '@/lib/aibridge/context-fetchers';
import { extractJsonCandidate, friendlyIssues, buildFixJsonPrompt } from '@/lib/lessons/save';
import { LessonVisualPreview, TaskArtifactSummary } from '@/components/learn/AiStudio';
import { ExclusionsPanel } from '@/components/settings/ExclusionsPanel';
import { RelayPasteDoor } from '@/components/aibridge/RelayPasteDoor';
import { serverProviders } from '@/lib/providers/registry';
import type {
  TaskRequest,
  StagedChangeset,
  AiActionBatch,
  AiTaskType,
  LearnerContextPacket,
} from '@/lib/aibridge/types';
import type { AiChatSessionRow, AiChatProviderLabel } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { StatChip, copyText } from '@/components/learn/toast';
import { cn } from '@/lib/utils';

export function useBridgeDrawer() {
  const [open, setOpen] = React.useState(false);
  const [request, setRequest] = React.useState<TaskRequest | null>(null);
  const openFor = React.useCallback((req: TaskRequest) => {
    setRequest(req);
    setOpen(true);
  }, []);
  return { open, setOpen, request, openFor };
}

// ---------------------------------------------------------------------------
// Shared task registry (Advanced tasks / legacy exchange)
// ---------------------------------------------------------------------------

const DRAWER_TASKS: { value: AiTaskType; label: string; hint: string }[] = [
  { value: 'lesson', label: 'Lesson — full structure-first lesson', hint: 'full lesson preview before staging' },
  { value: 'note-lesson', label: 'Note lesson — from your notes', hint: 'full lesson preview before staging' },
  { value: 'hsk-assignment', label: 'HSK next-step assignment', hint: 'readiness-driven study step' },
  { value: 'passage-analysis', label: 'Passage analysis', hint: 'needs the passage text in parameters' },
  { value: 'word-enrichment', label: 'Word enrichment', hint: 'needs the word in parameters' },
  { value: 'notes-organize', label: 'Notes organize', hint: 'groups + additive enrichments' },
  { value: 'dynamic-exam', label: 'Dynamic exam', hint: 'novel-item proficiency exam' },
  { value: 'curriculum-grouping', label: 'Curriculum grouping', hint: 'module proposals' },
  { value: 'exercise-feedback', label: 'Exercise feedback', hint: 'advisory only — no mutation' },
  { value: 'note-extractions', label: 'Note extractions', hint: 'proposed extractions (unconfirmed)' },
  { value: 'speaking-practice', label: 'Speaking practice', hint: 'one spoken drill' },
];

const INTENTS: Partial<Record<AiTaskType, string>> = {
  lesson: 'Generate the next structure-first lesson',
  'note-lesson': 'Build a full structure-first lesson from the learner\u2019s notes',
  'hsk-assignment': 'Decide the learner\u2019s next exact HSK study step and justify it from readiness evidence',
  'passage-analysis': 'Analyze the reading passage: sentence translations, spanned grammar structures and vocab notes',
  'word-enrichment': 'Produce deep usage guidance for one Chinese word',
  'notes-organize': 'Organize the learner\u2019s notes into coherent groups with additive enrichments',
};

/** Build the context packet for a drawer-selected task from the live learner model. */
async function contextForTask(task: AiTaskType, params: Record<string, unknown> | undefined): Promise<LearnerContextPacket> {
  switch (task) {
    case 'lesson':
      return buildLessonPacket();
    case 'note-lesson':
      return buildNoteLessonPacket();
    case 'hsk-assignment':
      return buildHskAssignmentPacket();
    case 'notes-organize':
      return buildNotesOrganizePacket();
    case 'word-enrichment':
      return buildWordEnrichmentPacket(typeof params?.word === 'string' ? params.word : '');
    case 'passage-analysis':
      return buildPassageAnalysisPacket(typeof params?.passageId === 'string' ? params.passageId : 'current');
    default:
      return { version: 1 };
  }
}

// ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

/** Honest relative time — "42s ago" / "3h ago" / "never synced". */
function formatAgo(ts?: number): string {
  if (!ts) return 'never synced';
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

const PROVIDER_LABELS: AiChatProviderLabel[] = ['ChatGPT', 'Claude', 'Gemini', 'Local', 'MCP', 'Other'];

const LAST_REQUEST_META = 'aiCopilot:lastRequest';
const leanMetaKey = (sessionId: string) => `aiCopilot:lean:${sessionId}`;

/**
 * §3 edit-before-approve: edit a staged changeset's JSON, re-validate against
 * the SAME task schema, and refresh the diff — then approve or reject. The
 * rawJson (audit trail) is updated only through a validated round-trip.
 */
function EditStagedJson({ cs }: { cs: StagedChangeset }) {
  const [editing, setEditing] = React.useState(false);
  const [text, setText] = React.useState(cs.rawJson);
  const [issues, setIssues] = React.useState<string[]>([]);
  const [saving, setSaving] = React.useState(false);

  const revalidate = React.useCallback(async () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (e) {
      setIssues([`JSON parse error — ${e instanceof Error ? e.message : String(e)}`]);
      return;
    }
    const res = parseTaskArtifact(cs.task, parsed);
    if (!res.ok) {
      setIssues(res.issues.slice(0, 10));
      return;
    }
    setSaving(true);
    try {
      await db.stagedChangesets.update(cs.id, {
        rawJson: JSON.stringify(parsed),
        artifact: res.data,
        diff: diffForTask(cs.task, res.data),
      });
      setIssues([]);
      setEditing(false);
    } catch (e) {
      setIssues([`Save failed — ${e instanceof Error ? e.message : String(e)} — the staged JSON was not updated.`]);
    } finally {
      setSaving(false);
    }
  }, [text, cs.id, cs.task]);

  return (
    <div className="mt-2">
      {editing ? (
        <div className="flex flex-col gap-1.5">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={8}
            aria-label={`Edit the staged ${cs.task} JSON before approving`}
            className="rounded-card border border-hairline bg-canvas p-2 font-mono text-[10px] leading-relaxed text-ink"
          />
          {issues.length ? (
            <ul className="list-disc pl-4">
              {issues.map((i) => (
                <li key={i} className="font-mono text-[10px] text-cinnabar">
                  {i}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex gap-1.5">
            <Button size="xs" variant="subtle" disabled={saving} onClick={() => void revalidate()}>
              Re-validate &amp; update
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            setText(cs.rawJson);
            setIssues([]);
            setEditing(true);
          }}
          title="Edit this staged JSON before approving — re-validated against the task schema (§3)"
        >
          Edit before approve
        </Button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The drawer (exported) — closed → nothing mounted; every open starts fresh
// ---------------------------------------------------------------------------

export function BridgeExchangeDrawer({
  open,
  setOpen,
  request,
  onApplied,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  /** a caller-provided task opens the legacy per-task exchange (backwards compat) */
  request: TaskRequest | null;
  /** called with the created lesson ids after a bundle apply (defaults to closing the drawer) */
  onApplied?: (createdLessonIds: string[]) => void;
}) {
  /* V5.6: the drawer stays mounted through a 280ms exit sweep instead of
     vanishing on close. `entered` drives the translate/opacity classes on
     the shell; after the sweep the component unmounts for real. */
  const [mounted, setMounted] = React.useState(open);
  const [entered, setEntered] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setMounted(true);
      const raf = requestAnimationFrame(() => requestAnimationFrame(() => setEntered(true)));
      return () => cancelAnimationFrame(raf);
    }
    setEntered(false);
    const t = window.setTimeout(() => setMounted(false), 300);
    return () => window.clearTimeout(t);
  }, [open]);

  if (!mounted) return null;
  return (
    <BridgeDrawerInner
      key={`${request?.task ?? 'copilot'}:${request?.intent ?? ''}:${request?.context?.version ?? 0}`}
      request={request}
      setOpen={setOpen}
      onApplied={onApplied}
      entered={entered}
    />
  );
}

/**
 * The copilot as an EMBEDDED panel (no fixed drawer shell / backdrop) —
 * mounted by /learn's compact generation side drawer (AiCopilotDrawer tab
 * "Copilot"). `onClose` fires when the panel asks the shell to close (e.g.
 * after "Apply & Start First Lesson" navigates away).
 */
export function BridgeCopilotPanel({
  request = null,
  onClose,
  onApplied,
}: {
  /** optional task request — opens the legacy per-task exchange like the drawer does */
  request?: TaskRequest | null;
  onClose?: () => void;
  onApplied?: (createdLessonIds: string[]) => void;
}) {
  return (
    <BridgeDrawerInner
      key={`panel:${request?.task ?? 'copilot'}:${request?.intent ?? ''}`}
      request={request}
      setOpen={(v) => {
        if (!v) onClose?.();
      }}
      onApplied={onApplied}
      shell="panel"
    />
  );
}

function BridgeDrawerInner({
  request,
  setOpen,
  onApplied,
  shell = 'drawer',
  entered = true,
}: {
  request: TaskRequest | null;
  setOpen: (v: boolean) => void;
  onApplied?: (createdLessonIds: string[]) => void;
  /** 'drawer' = fixed overlay shell (AppShell) · 'panel' = embedded, no overlay (AiCopilotDrawer) */
  shell?: 'drawer' | 'panel';
  /** V5.6 enter/exit phase — only meaningful for the 'drawer' shell */
  entered?: boolean;
}) {
  /** copilot = the autonomous default; task = the legacy per-task exchange; relay = the V5 relay loop paste door */
  const [mode, setMode] = React.useState<'copilot' | 'task' | 'relay'>(request ? 'task' : 'copilot');
  /** the task picked from the copilot's "Advanced tasks" accordion (fed to TaskPanel) */
  const [pickedTask, setPickedTask] = React.useState<AiTaskType | null>(null);

  // single-flight guard for every drawer action (stage / apply / reject / undo) — no double-apply
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);

  const notify = React.useCallback((text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((n) => (n === text ? null : n)), 3600);
  }, []);

  const pending = useLiveQuery(() => db.stagedChangesets.where('status').equals('pending').toArray(), [], [] as StagedChangeset[]);
  const applied = useLiveQuery(() => db.aiActions.orderBy('appliedAt').reverse().limit(30).toArray(), [], [] as AiActionBatch[]);

  // ---------------------------------------------------------------- shared queue actions

  /** Approve & apply — single-flight; autonomous bundles apply with the default selection. */
  const approveStaged = React.useCallback(
    async (id: string, closeOnSuccess: boolean) => {
      if (busy) return;
      setBusy(true);
      setActionError(null);
      try {
        const cs = await db.stagedChangesets.get(id);
        if (!cs || cs.status !== 'pending') {
          setActionError(`Approve skipped — this changeset is no longer pending (now: ${cs?.status ?? 'missing'}). Nothing was applied.`);
          return;
        }
        const res = cs.task === 'autonomous-bundle' ? await applyAutonomousBundle(id) : await applyChangeset(id);
        if (!res.ok) {
          setActionError(`Approve failed — ${res.error ?? 'unknown error'}. Nothing was applied.`);
          return;
        }
        notify('Approved & applied — the batch is in AI Action History with 1-click undo.');
        if (closeOnSuccess) setOpen(false);
      } catch (e) {
        setActionError(`Approve failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
      } finally {
        setBusy(false);
      }
    },
    [busy, notify, setOpen],
  );

  const rejectStaged = React.useCallback(
    async (id: string, closeOnSuccess: boolean) => {
      if (busy) return;
      setBusy(true);
      setActionError(null);
      try {
        const cs = await db.stagedChangesets.get(id);
        if (!cs || cs.status !== 'pending') {
          setActionError(`Reject skipped — this changeset is no longer pending (now: ${cs?.status ?? 'missing'}). It was left untouched.`);
          return;
        }
        await rejectChangeset(id);
        if (closeOnSuccess) setOpen(false);
      } catch (e) {
        setActionError(`Reject failed — ${e instanceof Error ? e.message : String(e)}. The changeset is still pending.`);
      } finally {
        setBusy(false);
      }
    },
    [busy, setOpen],
  );

  const undoAppliedBatch = React.useCallback(
    async (b: AiActionBatch | { id: string }) => {
      if (busy) return;
      setBusy(true);
      setActionError(null);
      try {
        const res = await undoBatch(b.id);
        if (!res.ok) {
          setActionError(
            `Undo failed — ${res.error === 'already_undone' ? 'this batch was already undone.' : res.error === 'batch_not_found' ? 'batch record not found.' : res.error}. No changes were rolled back.`,
          );
          return;
        }
        notify('Batch undone — prior state restored, FSRS history untouched.');
      } catch (e) {
        setActionError(`Undo failed — ${e instanceof Error ? e.message : String(e)}. No changes were rolled back.`);
      } finally {
        setBusy(false);
      }
    },
    [busy, notify],
  );

  // ------------------------------------------------------------------- render

  const shellContent = (
    <>
      <header className="flex items-start gap-3 border-b border-hairline px-5 py-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-[15px] font-semibold text-ink">
            <Bot size={16} className="text-cinnabar" /> AI Copilot
          </div>
          <div className="mt-0.5 text-[12px] text-ink-3">Autonomous orchestration — the AI decides, you approve every action</div>
        </div>
        <button onClick={() => setOpen(false)} className="ml-auto rounded-card p-1.5 text-ink-3 hover:bg-subtle" aria-label="Close AI Copilot">
          <X size={16} />
        </button>
      </header>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* surface tabs — Copilot (bundle) / Relay (plan rounds) / Advanced task */}
          <div role="group" aria-label="AI Copilot surfaces" className="flex overflow-hidden rounded-card border border-hairline">
            {([
              ['copilot', 'Copilot', 'The autonomous ai-autonomous-bundle copilot (v5.0)'],
              ['relay', 'Relay 灵枢', 'The V5 relay loop — hanzi.plan.v1 plan rounds, ask_human answers, task transfer, the bounded Mode B loop'],
              ['task', 'Advanced Task', 'The legacy one-task manual exchange'],
            ] as const).map(([m, label, title]) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                title={title}
                className={cn(
                  'min-w-0 flex-1 px-2.5 py-1.5 text-[11px] state-change',
                  mode === m ? 'bg-cinnabar-soft font-medium text-cinnabar' : 'bg-surface text-ink-3 hover:text-ink',
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {/* transient notice + action failure — visible, dismissible, never silent */}
          {notice && (
            <div role="status" className="rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1 leading-relaxed">{notice}</span>
                <button onClick={() => setNotice(null)} aria-label="Dismiss notice" className="shrink-0 rounded-chip p-1 state-change hover:bg-jade/10">
                  <X size={12} />
                </button>
              </div>
            </div>
          )}
          {actionError && (
            <div role="alert" className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1 leading-relaxed">{actionError}</span>
                <button onClick={() => setActionError(null)} aria-label="Dismiss error" className="shrink-0 rounded-chip p-1 text-cinnabar state-change hover:bg-cinnabar/10">
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {mode === 'copilot' ? (
            <CopilotPanel
              onSwitchToTask={(task) => {
                setPickedTask(task);
                setMode('task');
              }}
              busy={busy}
              setBusy={setBusy}
              setActionError={setActionError}
              notify={notify}
              setOpen={setOpen}
              onApplied={onApplied}
            />
          ) : mode === 'relay' ? (
            // the relay timeline (left rail + round stack) gets the full drawer
            // width minus a hair — breaks into the tab's side padding only
            <div className="-mx-3 w-[calc(100%+1.5rem)]">
              <RelayPasteDoor busy={busy} setBusy={setBusy} setActionError={setActionError} notify={notify} />
            </div>
          ) : (
            <TaskPanel
              request={request}
              initialTask={pickedTask}
              onSwitchToCopilot={() => setMode('copilot')}
              busy={busy}
              setBusy={setBusy}
              setActionError={setActionError}
              approveStaged={approveStaged}
            />
          )}

          {/* Pending staged changesets — all task types, incl. autonomous bundles */}
          <div>
            <SectionLabel>Pending staged changesets ({pending.length})</SectionLabel>
            {pending.length === 0 ? (
              <div className="mt-1.5 text-[12px] text-ink-3">No pending AI changesets — nothing waits for approval.</div>
            ) : (
              <div className="mt-2 space-y-2">
                {pending.slice(0, 6).map((cs) => (
                  <div key={cs.id} className="rounded-card border border-hairline bg-inspector p-2.5">
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="font-mono text-[10px] uppercase text-ink-3">{cs.transport}</span>
                      <span className="truncate font-semibold text-ink">{cs.diff.summary}</span>
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-jade">{cs.diff.additions.length} additions · 0 deletions</div>
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-[10px] text-ink-3">Preview the artifact</summary>
                      <div className="mt-1.5">
                        {isLessonTask(cs.task) ? (
                          <LessonVisualPreview lesson={cs.artifact as never} />
                        ) : (
                          <TaskArtifactSummary task={cs.task} artifact={cs.artifact} />
                        )}
                      </div>
                    </details>
                    <div className="mt-2 flex gap-2">
                      <Button variant="primary" size="sm" disabled={busy} onClick={() => void approveStaged(cs.id, false)}>
                        Approve &amp; apply
                      </Button>
                      <Button variant="danger" size="sm" disabled={busy} onClick={() => void rejectStaged(cs.id, false)}>
                        Reject
                      </Button>
                    </div>
                    <EditStagedJson cs={cs} />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Guardrails */}
          <div className="rounded-card border border-hairline bg-subtle p-3">
            <SectionLabel>Active security guardrails</SectionLabel>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {['HARD DELETES: BLOCKED', 'ORIGIN CHECK: 403 STRICT', 'ZOD VALIDATION: ENFORCED', 'UNDO: 1-CLICK'].map((g) => (
                <span key={g} className="flex items-center gap-1 rounded-chip border border-jade/40 bg-jade-soft px-1.5 py-0.5 font-mono text-[10px] text-jade">
                  <ShieldCheck size={10} /> {g}
                </span>
              ))}
            </div>
          </div>

          {/* AI Action History (undoable) */}
          <div>
            <SectionLabel>Recent AI action history (reversible)</SectionLabel>
            {applied.length === 0 ? (
              <div className="mt-1.5 text-[12px] text-ink-3">No applied AI batches yet.</div>
            ) : (
              <div className="mt-2 space-y-1.5">
                {applied.slice(0, 10).map((b) => (
                  <div key={b.id} className="flex items-center gap-2 rounded-card border border-hairline px-2.5 py-1.5">
                    <span className="font-mono text-[10px] uppercase text-ink-3">{b.transport}</span>
                    <span className="truncate text-[12px] text-ink-2">{b.summary}</span>
                    <span className="ml-auto font-mono text-[10px] text-ink-3">{new Date(b.appliedAt).toISOString().slice(5, 16).replace('T', ' ')}</span>
                    {b.undone ? (
                      <span className="font-mono text-[10px] text-ink-3">undone</span>
                    ) : (
                      <button
                        onClick={() => void undoAppliedBatch(b)}
                        disabled={busy}
                        className="flex items-center gap-1 rounded-chip border border-ochre/50 bg-ochre-soft px-1.5 py-0.5 text-[10px] text-ochre state-change hover:border-ochre disabled:pointer-events-none disabled:opacity-50"
                        title="1-click rollback — restores prior state, FSRS history untouched"
                      >
                        <Undo2 size={10} /> Undo batch
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
            <History size={11} /> Every AI mutation is batched and reversible. Direct API + MCP artifacts follow the same staged pipeline.
          </div>
      </div>
    </>
  );

  if (shell === 'panel') {
    return (
      <div className="flex h-full min-h-0 flex-col bg-surface" role="region" aria-label="AI Copilot panel">
        {shellContent}
      </div>
    );
  }
  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-label="AI Copilot">
      <div
        className={cn(
          'absolute inset-0 bg-black/25 transition-opacity duration-[240ms]',
          entered ? 'opacity-100' : 'opacity-0',
        )}
        onClick={() => setOpen(false)}
      />
      <aside
        className={cn(
          'relative flex h-full w-full max-w-[560px] flex-col border-l border-strong bg-surface',
          'transition-transform duration-[280ms] ease-[cubic-bezier(0.22,1,0.36,1)]',
          entered ? 'translate-x-0' : 'translate-x-full',
        )}
      >
        {shellContent}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------------------
// COPILOT PANEL — the autonomous default experience
// ---------------------------------------------------------------------------

function CopilotPanel({
  onSwitchToTask,
  busy,
  setBusy,
  setActionError,
  notify,
  setOpen,
  onApplied,
}: {
  onSwitchToTask: (task: AiTaskType) => void;
  busy: boolean;
  setBusy: (v: boolean) => void;
  setActionError: (v: string | null) => void;
  notify: (text: string) => void;
  setOpen: (v: boolean) => void;
  onApplied?: (createdLessonIds: string[]) => void;
}) {
  const router = useRouter();

  // ---- chat sessions (registry via liveQuery; ensureDefaultSession on mount)
  const sessions = useLiveQuery(() => db.aiChatSessions.toArray(), [], [] as AiChatSessionRow[]);
  const activeSession = React.useMemo(
    () => sessions.find((s) => s.isActive) ?? null,
    [sessions],
  );
  const bootstrapped = React.useRef(false);
  React.useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    void ensureDefaultSession().catch(() => setActionError('Could not open the chat profile registry — local database unavailable.'));
  }, [setActionError]);

  // ---- lean/full preference (per session, persisted) + last user request
  const [leanMode, setLeanMode] = React.useState<'lean' | 'full'>('full');
  const prefLoadedFor = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!activeSession || prefLoadedFor.current === activeSession.id) return;
    prefLoadedFor.current = activeSession.id;
    void (async () => {
      const saved = await getMeta<string>(leanMetaKey(activeSession.id)).catch(() => undefined);
      setLeanMode(saved === 'lean' || saved === 'full' ? saved : activeSession.isInitialized ? 'lean' : 'full');
    })();
  }, [activeSession]);
  const changeLeanMode = React.useCallback(
    (m: 'lean' | 'full') => {
      setLeanMode(m);
      if (activeSession) void setMeta(leanMetaKey(activeSession.id), m).catch(() => undefined);
    },
    [activeSession],
  );

  const [userRequest, setUserRequest] = React.useState('');
  const requestLoaded = React.useRef(false);
  React.useEffect(() => {
    if (requestLoaded.current) return;
    requestLoaded.current = true;
    void getMeta<string>(LAST_REQUEST_META)
      .then((v) => {
        if (typeof v === 'string' && v) setUserRequest(v);
      })
      .catch(() => undefined);
  }, []);
  React.useEffect(() => {
    if (!requestLoaded.current) return;
    const t = window.setTimeout(() => void setMeta(LAST_REQUEST_META, userRequest).catch(() => undefined), 400);
    return () => window.clearTimeout(t);
  }, [userRequest]);

  // ---- optional structural guide (every field empty = "AI Decides")
  const [guide, setGuide] = React.useState({ level: '', focus: '', structures: '', vocab: '', difficulty: '', format: '' });
  const guideText = React.useMemo(() => {
    const parts: string[] = [];
    if (guide.level.trim()) parts.push(`prefer level ${guide.level.trim()}`);
    if (guide.focus.trim()) parts.push(`focus: ${guide.focus.trim()}`);
    if (guide.structures.trim()) parts.push(`include structures: ${guide.structures.trim()}`);
    if (guide.vocab.trim()) parts.push(`target vocabulary: ${guide.vocab.trim()}`);
    if (guide.difficulty.trim()) parts.push(`difficulty preference: ${guide.difficulty.trim()}`);
    if (guide.format.trim()) parts.push(`format: ${guide.format.trim()}`);
    return parts.join('; ');
  }, [guide]);
  const effectiveUserRequest = React.useMemo(() => {
    const req = userRequest.trim();
    if (req && guideText) return `${req}\nGuidance: ${guideText}`;
    if (guideText) return `Guidance: ${guideText}`;
    return req;
  }, [userRequest, guideText]);

  // ---- autonomy packet (learner model + network topology)
  const [packet, setPacket] = React.useState<(LearnerContextPacket & { networkTopology: string }) | null>(null);
  const [packetLoading, setPacketLoading] = React.useState(true);
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const p = await buildAutonomyPacket();
        if (!cancelled) setPacket(p);
      } catch {
        if (!cancelled) setPacket({ version: 1, networkTopology: '' });
      } finally {
        if (!cancelled) setPacketLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // ---- the compiled prompt (full briefing vs lean continuation)
  const [prompt, setPrompt] = React.useState<{ text: string; tokens: number; tier: 'lean' | 'full' } | null>(null);
  const [compiling, setCompiling] = React.useState(false);

  const compilePrompt = React.useCallback(async () => {
    if (compiling) return;
    setCompiling(true);
    try {
      if (leanMode === 'lean' && activeSession) {
        const out = await buildLeanAutonomyPrompt({ session: activeSession, userRequest: effectiveUserRequest });
        setPrompt({ text: out.prompt, tokens: out.estimatedTokens, tier: 'lean' });
      } else {
        const out = compileFullAutonomyPrompt({
          context: packet ?? { version: 1 },
          networkTopology: packet?.networkTopology,
          userRequest: effectiveUserRequest,
        });
        setPrompt({ text: out.prompt, tokens: out.estimatedTokens, tier: 'full' });
      }
    } catch (e) {
      setActionError(`Could not compile the prompt — ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      setCompiling(false);
    }
  }, [activeSession, compiling, effectiveUserRequest, leanMode, packet, setActionError]);

  const [copied, setCopied] = React.useState(false);
  const copyPrompt = React.useCallback(async () => {
    if (!prompt) return;
    const ok = await copyText(prompt.text);
    setCopied(ok);
    if (ok) notify('Prompt copied — paste it into your AI chat, then paste the reply back here.');
    else setActionError('Clipboard blocked — open "Inspect the full compiled prompt" and copy the text manually.');
    window.setTimeout(() => setCopied(false), 1600);
  }, [notify, prompt, setActionError]);

  // ---- Master Transfer Briefing (new chat / different AI)
  const [briefing, setBriefing] = React.useState<{ text: string; tokens: number } | null>(null);
  const [briefingCopied, setBriefingCopied] = React.useState(false);
  const [buildingBriefing, setBuildingBriefing] = React.useState(false);
  const buildBriefing = React.useCallback(async () => {
    setBuildingBriefing(true);
    try {
      const out = await buildTransferBriefing({ userRequest: effectiveUserRequest || undefined });
      setBriefing({ text: out.prompt, tokens: out.estimatedTokens });
      const ok = await copyText(out.prompt);
      setBriefingCopied(ok);
      notify(ok ? 'Master Transfer Briefing compiled & copied — paste it into the NEW chat.' : 'Briefing compiled — copy it from the panel below (clipboard blocked).');
    } catch (e) {
      setActionError(`Could not compile the transfer briefing — ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      setBuildingBriefing(false);
    }
  }, [effectiveUserRequest, notify, setActionError]);

  const copyBriefing = React.useCallback(async () => {
    if (!briefing) return;
    const ok = await copyText(briefing.text);
    setBriefingCopied(ok);
    notify(ok ? 'Briefing copied — paste it into the new chat, then mark it synced.' : 'Clipboard blocked — select the briefing text and copy manually.');
  }, [briefing, notify]);

  const [syncingChat, setSyncingChat] = React.useState(false);
  const markSynced = React.useCallback(async () => {
    if (!activeSession) return;
    setSyncingChat(true);
    try {
      await markChatSynced(activeSession.id);
      notify(`"${activeSession.name}" marked initialized — future prompts are lean (delta only).`);
    } catch (e) {
      setActionError(`Could not mark the chat synced — ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      setSyncingChat(false);
    }
  }, [activeSession, notify, setActionError]);

  // ---- paste-back: smart parse (bare lesson JSON vs bundle)
  const [pasted, setPasted] = React.useState('');
  const extracted = React.useMemo(() => (pasted.trim() ? extractJsonCandidate(pasted) : null), [pasted]);
  const bundleVerdict = React.useMemo(() => (extracted ? normalizeToBundle(extracted.json) : null), [extracted]);
  const bundle: AutonomousBundle | null = bundleVerdict?.ok ? bundleVerdict.bundle : null;
  const bundleIssues = React.useMemo(
    () => (bundleVerdict && !bundleVerdict.ok ? friendlyIssues(bundleVerdict.issues) : [] as string[]),
    [bundleVerdict],
  );
  const contextRequest = React.useMemo(
    () => (bundle && bundleIsContextRequest(bundle) ? bundle.request_more_context ?? [] : null),
    [bundle],
  );
  const fixPrompt = React.useMemo(
    () => (bundleIssues.length ? buildFixJsonPrompt('autonomous-bundle', bundleIssues, pasted) : null),
    [bundleIssues, pasted],
  );

  // ---- staged bundle + per-action selection
  const [stagedBundle, setStagedBundle] = React.useState<StagedChangeset | null>(null);
  const [selection, setSelection] = React.useState<BundleSelection | null>(null);
  const [applyResult, setApplyResult] = React.useState<{ batchId: string; createdLessonIds: string[]; skippedLinks: number } | null>(null);
  const [contextTurns, setContextTurns] = React.useState(0);

  const stageParsedBundle = React.useCallback(async () => {
    if (busy || !extracted) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await stageAutonomousBundle(extracted.json, 'manual');
      if (res.ok && res.changeset) {
        setStagedBundle(res.changeset);
        setApplyResult(null);
        const parsed = res.changeset.artifact as AutonomousBundle;
        setSelection(defaultSelection(parsed));
        notify('Bundle staged — review every action below before applying.');
      } else {
        setActionError(res.issues.length ? `The reply failed bundle validation — see the issues under the paste area.` : 'Staging failed — nothing was queued.');
      }
    } catch (e) {
      setActionError(`Staging failed — ${e instanceof Error ? e.message : String(e)}. Nothing was staged.`);
    } finally {
      setBusy(false);
    }
  }, [busy, extracted, notify, setActionError, setBusy]);

  // ---- multi-step Mode A: answer the AI's context requests locally
  const [step2, setStep2] = React.useState<{ prompt: string; requests: BundleContextRequest[] } | null>(null);
  const runStep2 = React.useCallback(async () => {
    if (!contextRequest) return;
    setBusy(true);
    setActionError(null);
    try {
      const answers = await answerContextRequests(contextRequest);
      const p = buildStep2Prompt(contextRequest, answers.text);
      setStep2({ prompt: p, requests: contextRequest });
      setContextTurns((t) => t + 1);
      const ok = await copyText(p);
      if (ok) notify('Step 2 copied — paste it into the SAME chat; the reply lands in the paste area below.');
      else setActionError('Clipboard blocked — copy the Step-2 prompt from the panel manually.');
    } catch (e) {
      setActionError(`Could not fetch the requested local data — ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      setBusy(false);
    }
  }, [contextRequest, notify, setActionError, setBusy]);

  // ---- Mode B: run directly via the server (bounded 3-turn context loop)
  const [providerStatus, setProviderStatus] = React.useState<'loading' | 'ok' | 'no-key'>('loading');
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

  const [runningDirect, setRunningDirect] = React.useState(false);
  const [runTurn, setRunTurn] = React.useState(0);
  const runDirect = React.useCallback(async () => {
    if (runningDirect || providerStatus !== 'ok') return;
    setRunningDirect(true);
    setActionError(null);
    let contextAnswers = '';
    let turns = 0;
    try {
      // bounded agentic loop: needsContext is answered LOCALLY and re-POSTed
      while (turns < 3) {
        setRunTurn(turns);
        const res = await fetch('/api/ai/bundle', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userRequest: effectiveUserRequest || undefined,
            contextPacket: packet ?? { version: 1 },
            networkTopology: packet?.networkTopology,
            contextAnswers: contextAnswers || undefined,
            turns,
          }),
        });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { message?: string; issues?: string[] };
          setActionError(`Direct run failed (HTTP ${res.status}) — ${j.message ?? 'the provider rejected the request.'}${j.issues?.length ? ` Issues: ${j.issues.slice(0, 3).join(' | ')}` : ''}`);
          return;
        }
        const j = (await res.json()) as {
          needsContext?: boolean;
          requests?: BundleContextRequest[];
          turns?: number;
          artifact?: unknown;
        };
        if (j.needsContext) {
          turns = j.turns ?? turns + 1;
          setRunTurn(turns);
          const answers = await answerContextRequests(j.requests ?? []);
          contextAnswers = answers.text;
          setStep2({ prompt: buildStep2Prompt(j.requests ?? [], answers.text), requests: j.requests ?? [] });
          continue; // feed the local data back to the AI
        }
        if (j.artifact) {
          const staged = await stageAutonomousBundle(j.artifact, 'api');
          if (staged.ok && staged.changeset) {
            setStagedBundle(staged.changeset);
            setApplyResult(null);
            setSelection(defaultSelection(staged.changeset.artifact as AutonomousBundle));
            notify('The AI decided — bundle staged. Review every action below.');
          } else {
            setActionError(`The provider reply failed bundle validation — ${staged.issues.slice(0, 3).join(' | ')}`);
          }
          return;
        }
        setActionError('The provider returned an empty response — try again or use the manual copy prompt.');
        return;
      }
      setActionError('The AI kept asking for more context for 3 turns — ask it to decide with what it has, or paste the prompt into a web chat manually.');
    } catch (e) {
      setActionError(`Direct run failed — ${e instanceof Error ? e.message : String(e)}. Nothing was staged.`);
    } finally {
      setRunningDirect(false);
      setRunTurn(0);
    }
  }, [effectiveUserRequest, notify, packet, providerStatus, runningDirect, setActionError]);

  // ---- selective apply
  const applySelected = React.useCallback(
    async (intent: 'network' | 'first-lesson') => {
      if (busy || !stagedBundle || !selection) return;
      setBusy(true);
      setActionError(null);
      try {
        const res = await applyAutonomousBundle(stagedBundle.id, selection);
        if (!res.ok) {
          setActionError(`Apply failed — ${res.error ?? 'unknown error'}. Nothing was applied.`);
          return;
        }
        setApplyResult({ batchId: res.batchId ?? '', createdLessonIds: res.createdLessonIds ?? [], skippedLinks: res.skippedLinks ?? 0 });
        notify(
          `Applied ${res.createdLessonIds?.length ?? 0} lesson(s)${res.skippedLinks ? `, ${res.skippedLinks} link(s) skipped honestly` : ''} — batch ${res.batchId?.slice(0, 10)}… is 1-click undoable.`,
        );
        if (intent === 'first-lesson' && res.createdLessonIds?.length) {
          router.push(`/learn/${res.createdLessonIds[0]}`);
          return;
        }
        // default: let the parent react, else close the drawer to reveal the network
        if (onApplied) onApplied(res.createdLessonIds ?? []);
        else setOpen(false);
      } catch (e) {
        setActionError(`Apply failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
      } finally {
        setBusy(false);
      }
    },
    [busy, notify, onApplied, router, selection, setActionError, setBusy, setOpen, stagedBundle],
  );

  const undoBundle = React.useCallback(async () => {
    if (busy || !applyResult) return;
    setBusy(true);
    setActionError(null);
    try {
      const res = await undoBatch(applyResult.batchId);
      if (!res.ok) {
        setActionError(`Undo failed — ${res.error ?? 'unknown error'}. No changes were rolled back.`);
        return;
      }
      setApplyResult(null);
      notify('Entire bundle undone — every lesson, edge, exam, note and exclusion restored.');
    } catch (e) {
      setActionError(`Undo failed — ${e instanceof Error ? e.message : String(e)}. No changes were rolled back.`);
    } finally {
      setBusy(false);
    }
  }, [applyResult, busy, notify, setActionError, setBusy]);

  // ------------------------------------------------------------------- render

  return (
    <div className="space-y-5">
      {/* Active Chat switcher + transfer/sync actions */}
      <ChatSessionSwitcher
        sessions={sessions}
        activeSession={activeSession}
        onSwitch={switchActiveSession}
        onCreate={createSession}
        onRename={renameSession}
        onDelete={deleteSession}
        briefing={briefing}
        briefingCopied={briefingCopied}
        buildingBriefing={buildingBriefing}
        onBuildBriefing={buildBriefing}
        onCopyBriefing={copyBriefing}
        onMarkSynced={markSynced}
        syncingChat={syncingChat}
      />

      {/* ZERO-MANDATORY-INPUTS BAR — the primary autonomous surface */}
      <div className="rounded-card border border-hairline bg-inspector p-3">
        <SectionLabel>Step 1 — let the AI decide (nothing to fill in)</SectionLabel>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" disabled={busy || compiling || packetLoading} onClick={() => void compilePrompt()}>
            {compiling || packetLoading ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}
            Let AI Decide Next Step
          </Button>
          {/* Lean / Full toggle — instant manual control, defaults from the session */}
          <div role="group" aria-label="Prompt tier" className="flex overflow-hidden rounded-card border border-hairline">
            {(['lean', 'full'] as const).map((m) => (
              <button
                key={m}
                onClick={() => {
                  changeLeanMode(m);
                  if (prompt) void compilePrompt();
                }}
                aria-pressed={leanMode === m}
                title={m === 'lean' ? 'Same chat — send only the state delta (the chat already has the briefing)' : 'Include instructions & context — for a NEW chat or a different AI'}
                className={cn(
                  'px-2.5 py-1 text-[11px] state-change',
                  leanMode === m ? 'bg-cinnabar-soft font-medium text-cinnabar' : 'bg-surface text-ink-3 hover:text-ink',
                )}
              >
                {m === 'lean' ? 'Lean (Same Chat)' : 'Full (Instructions & Context)'}
              </button>
            ))}
          </div>
          {providerStatus === 'ok' ? (
            <Button variant="outline" size="sm" disabled={busy || runningDirect || packetLoading} onClick={() => void runDirect()}>
              {runningDirect ? <Loader2 size={13} className="animate-spin" /> : <Zap size={13} />}
              {runningDirect ? `AI turn ${runTurn + 1} — feeding local data…` : 'Run Directly (API)'}
            </Button>
          ) : null}
        </div>
        {providerStatus === 'no-key' ? (
          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
            No server AI key configured — Mode A (copy the prompt into any web chat) is the default path and always free.
          </p>
        ) : null}
        {runningDirect && runTurn > 0 ? (
          <p className="mt-1.5 text-[11px] text-ochre">The AI asked for more local data (turn {runTurn + 1} of 3) — answering from your database automatically…</p>
        ) : null}

        {/* the compiled prompt */}
        {prompt ? (
          <div className="mt-3">
            <div className="flex flex-wrap items-center gap-2">
              <StatChip label="tier" value={prompt.tier === 'lean' ? 'lean · delta only' : 'full briefing'} tone={prompt.tier === 'lean' ? 'jade' : 'indigo'} />
              <StatChip label="est. tokens" value={prompt.tokens.toLocaleString()} />
              <Button variant="outline" size="xs" onClick={() => void copyPrompt()}>
                <Copy size={11} /> {copied ? 'Copied ✓' : 'Copy Prompt'}
              </Button>
              <Button variant="ghost" size="xs" onClick={() => void compilePrompt()} title="Recompile from the live learner model">
                <RefreshCw size={11} /> Refresh
              </Button>
            </div>
            <details className="mt-2">
              <summary className="cursor-pointer text-[11px] text-ink-3">Inspect the full compiled prompt (copying copies ALL of it)</summary>
              <pre className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-canvas p-3 font-mono text-[11px] leading-relaxed text-ink-2">
                {prompt.text}
              </pre>
            </details>
          </div>
        ) : (
          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
            One click compiles the full capability manifest + your live learner model + lesson network into one prompt — the AI decides what to
            teach, how many lessons, difficulty, branching and practice.
          </p>
        )}

        {/* the optional request — the ONLY input, and it is optional */}
        <textarea
          value={userRequest}
          onChange={(e) => setUserRequest(e.target.value)}
          placeholder="Or tell the AI what you want — optional… (e.g. “two lessons on travel small talk, I fly Friday”)"
          aria-label="Optional request to the AI"
          className="mt-3 h-16 w-full resize-none rounded-card border border-hairline bg-canvas p-2.5 text-[12px] leading-relaxed text-ink outline-none placeholder:text-ink-3 focus:border-strong"
        />

        {/* Optional Structural Guide — NEVER validated as mandatory */}
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] text-ink-3">
            <ChevronRight size={10} className="mr-1 inline" aria-hidden />
            Optional Structural Guide (Not Required)
          </summary>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {(
              [
                ['level', 'Level', 'AI Decides'],
                ['focus', 'Target focus', 'AI Decides'],
                ['structures', 'Grammar structures', 'AI Decides'],
                ['vocab', 'Vocabulary', 'AI Decides'],
                ['difficulty', 'Difficulty', 'AI Decides'],
                ['format', 'Format', 'AI Decides'],
              ] as const
            ).map(([key, label, ph]) => (
              <label key={key} className="min-w-0">
                <span className="seal-label block pb-1 text-[9px] text-ink-3">{label}</span>
                <input
                  value={guide[key]}
                  onChange={(e) => setGuide((g) => ({ ...g, [key]: e.target.value }))}
                  placeholder={ph}
                  aria-label={`Optional ${label} guidance`}
                  className="h-8 w-full rounded-card border border-hairline bg-canvas px-2 text-[11px] text-ink placeholder:text-ink-3 focus:border-strong"
                />
              </label>
            ))}
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-ink-3">
            Every empty field means “AI Decides”. Filled fields travel as light guidance appended to your request — never a mandatory form.
          </p>
        </details>
      </div>

      {/* PASTE-BACK AREA */}
      <div>
        <SectionLabel>Step 2 — paste the AI&apos;s JSON reply</SectionLabel>
        <textarea
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          placeholder='Paste the AI reply here — a full ai-autonomous-bundle OR a bare lesson JSON (auto-detected); prose and ```json fences are stripped'
          aria-label="Paste the AI JSON reply"
          className="mt-2 h-40 w-full resize-none rounded-card border border-hairline bg-inspector p-3 font-mono text-[11px] leading-relaxed text-ink outline-none focus-ring"
        />

        {/* live verdict */}
        {pasted.trim() && bundle && !contextRequest ? (
          <div className="mt-2 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade" role="status">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Check size={13} /> Valid bundle — {bundleActionCount(bundle)} action(s). Stage it to review every action with checkboxes.
            </span>
          </div>
        ) : null}
        {pasted.trim() && !extracted ? (
          <div className="mt-2 rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2 text-[12px] leading-relaxed text-ochre" role="alert">
            No JSON object found yet — keep pasting; the reply that contains the JSON (or its fenced block) validates live.
          </div>
        ) : null}

        {bundleIssues.length ? (
          <div className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar" role="alert">
            <p className="font-semibold">The reply failed bundle validation — {bundleIssues.length} issue(s) (live check):</p>
            <ul className="mt-1 space-y-0.5">
              {bundleIssues.slice(0, 8).map((i, idx) => (
                <li key={idx} className="font-mono text-[10px] leading-relaxed">
                  {i}
                </li>
              ))}
            </ul>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="xs"
                onClick={async () => {
                  if (!fixPrompt) return;
                  const ok = await copyText(fixPrompt);
                  if (ok) notify('Fix-JSON prompt copied — send it back to the same chat, then paste the repaired JSON here.');
                  else setActionError('Clipboard blocked — copy the fix prompt from the issues box manually.');
                }}
              >
                <ClipboardPaste size={11} /> Copy Fix-JSON Prompt
              </Button>
              <span className="text-[10px] text-ink-3">send it back to the same chat, paste the repaired JSON here</span>
            </div>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" disabled={busy || !bundle || !!contextRequest} onClick={() => void stageParsedBundle()}>
            <FileDiff size={13} /> Validate &amp; stage bundle
          </Button>
          {contextRequest ? (
            <span className="text-[11px] text-ink-3">the AI asked for more local data first — see the card below</span>
          ) : (
            <span className="text-[11px] text-ink-3">{bundle ? 'staging queues every action for checkbox review' : 'staging is enabled once the JSON passes the bundle contract'}</span>
          )}
        </div>
      </div>

      {/* MULTI-STEP MODE A — the AI asked for more local data first */}
      {contextRequest ? (
        <div className="rounded-card border border-indigo/40 bg-indigo-soft p-3">
          <SectionLabel>The AI asked for more local data first (turn {contextTurns + 1})</SectionLabel>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
            It wants to inspect your local database before deciding — this is the bounded multi-step loop, not a refusal:
          </p>
          <ul className="mt-1.5 space-y-1">
            {contextRequest.map((r, i) => (
              <li key={i} className="flex items-start gap-1.5 text-[11px] leading-relaxed text-ink-2">
                <ChevronRight size={11} className="mt-0.5 shrink-0 text-indigo" />
                <span>
                  <span className="font-mono">{r.fetch}</span>
                  {r.lessonIds?.length ? ` · lessons: ${r.lessonIds.join(', ')}` : ''}
                  {r.words?.length ? ` · words: ${r.words.join('、')}` : ''}
                  {r.tags?.length ? ` · tags: ${r.tags.join(', ')}` : ''}
                  {r.why ? ` — ${r.why}` : ''}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" disabled={busy} onClick={() => void runStep2()}>
              <Copy size={13} /> Step 2: Copy Requested Data Back to AI
            </Button>
            <span className="text-[10px] text-ink-3">answers read from your local database — nothing is uploaded</span>
          </div>
          {step2 ? (
            <details className="mt-2" open>
              <summary className="cursor-pointer text-[11px] text-ink-3">Inspect the Step-2 prompt (copied to your clipboard)</summary>
              <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-canvas p-2.5 font-mono text-[10px] leading-relaxed text-ink-2">
                {step2.prompt}
              </pre>
            </details>
          ) : null}
        </div>
      ) : step2 && runningDirect ? (
        <div className="rounded-card border border-indigo/40 bg-indigo-soft p-3 text-[11px] leading-relaxed text-ink-2">
          <Loader2 size={11} className="mr-1 inline animate-spin" /> The direct run answered the AI&apos;s data request from your local database — continuing turn {runTurn + 1} of 3…
        </div>
      ) : null}

      {/* VISUAL BUNDLE REVIEW CARD — the human-control surface */}
      {stagedBundle && selection ? (
        <BundleReviewCard
          changeset={stagedBundle}
          selection={selection}
          setSelection={setSelection}
          applyResult={applyResult}
          busy={busy}
          onApply={(intent) => void applySelected(intent)}
          onUndo={() => void undoBundle()}
        />
      ) : (
        <div className="rounded-card border border-hairline bg-subtle p-3 text-[12px] leading-relaxed text-ink-2">
          No bundle staged yet — once the AI&apos;s reply is validated, every proposed action appears here with an individual checkbox, a topology
          preview, and 1-click undo for the whole set.
        </div>
      )}

      {/* EXCLUSIONS — the editable do-not-reteach panel (replaces the old static strip) */}
      <div>
        <SectionLabel>Do-not-reteach exclusions (editable)</SectionLabel>
        <div className="mt-2">
          <ExclusionsPanel compact />
        </div>
      </div>

      {/* Advanced tasks (manual) — the legacy per-task exchange stays reachable */}
      <details className="rounded-card border border-hairline bg-inspector p-3">
        <summary className="cursor-pointer text-[11px] text-ink-3">
          <ChevronRight size={10} className="mr-1 inline" aria-hidden />
          Advanced tasks (manual) — pick one narrow task
        </summary>
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
          The old per-task exchange: one task, one prompt, one artifact. The autonomous bundle above replaces it for curriculum work — this stays
          for single-task needs.
        </p>
        <div className="mt-2">
          <AdvancedTaskPicker onPick={onSwitchToTask} />
        </div>
      </details>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Advanced task picker (shared by the copilot accordion + task panel header)
// ---------------------------------------------------------------------------

function AdvancedTaskPicker({ onPick }: { onPick: (task: AiTaskType) => void }) {
  return (
    <select
      value=""
      onChange={(e) => {
        const t = e.target.value as AiTaskType | '';
        if (t) onPick(t);
      }}
      aria-label="Pick an advanced manual task"
      className="h-9 w-full rounded-card border border-hairline bg-surface px-3 text-sm text-ink focus:border-strong focus:outline-none"
    >
      <option value="">— pick a task —</option>
      {DRAWER_TASKS.map((t) => (
        <option key={t.value} value={t.value}>
          {t.label}
        </option>
      ))}
    </select>
  );
}

// ---------------------------------------------------------------------------
// Chat session switcher — the Active Chat dropdown + transfer/sync actions
// ---------------------------------------------------------------------------

function ChatSessionSwitcher({
  sessions,
  activeSession,
  onSwitch,
  onCreate,
  onRename,
  onDelete,
  briefing,
  briefingCopied,
  buildingBriefing,
  onBuildBriefing,
  onCopyBriefing,
  onMarkSynced,
  syncingChat,
}: {
  sessions: AiChatSessionRow[];
  activeSession: AiChatSessionRow | null;
  onSwitch: (id: string) => Promise<void>;
  onCreate: (name: string, providerLabel: AiChatProviderLabel) => Promise<AiChatSessionRow>;
  onRename: (id: string, name: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  briefing: { text: string; tokens: number } | null;
  briefingCopied: boolean;
  buildingBriefing: boolean;
  onBuildBriefing: () => Promise<void>;
  onCopyBriefing: () => Promise<void>;
  onMarkSynced: () => Promise<void>;
  syncingChat: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const [creating, setCreating] = React.useState(false);
  const [newName, setNewName] = React.useState('');
  const [newProvider, setNewProvider] = React.useState<AiChatProviderLabel>('ChatGPT');
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [renameText, setRenameText] = React.useState('');
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(null);

  // Escape closes the dropdown (keyboard accessibility)
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        setCreating(false);
        setRenamingId(null);
        setConfirmDeleteId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const sorted = [...sessions].sort((a, b) => b.createdAt - a.createdAt);

  return (
    <div className="rounded-card border border-hairline bg-inspector p-3">
      <SectionLabel>Active Chat</SectionLabel>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="mt-2 flex w-full items-center gap-2 rounded-card border border-hairline bg-surface px-2.5 py-2 text-left state-change hover:border-strong"
      >
        <span className="seal-carved flex h-6 w-6 shrink-0 items-center justify-center rounded-chip border border-cinnabar/50 bg-cinnabar-soft font-hanzi text-[12px] font-semibold text-cinnabar">
          {activeSession ? activeSession.providerLabel.slice(0, 1) : '?'}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[12px] font-medium text-ink">
            {activeSession ? `${activeSession.providerLabel} · ${activeSession.name}` : 'no chat profile yet…'}
          </span>
          <span className="block truncate font-mono text-[10px] text-ink-3">
            {activeSession
              ? `${activeSession.isInitialized ? `Initialized · ${formatAgo(activeSession.lastSyncedAt)}` : 'Not initialized — first briefing pending'}`
              : 'creating the default profile…'}
          </span>
        </span>
        <ChevronDown size={14} className={cn('shrink-0 text-ink-3 transition-transform', open && 'rotate-180')} />
      </button>

      {open ? (
        <>
          <div className="fixed inset-0 z-[70]" aria-hidden onClick={() => setOpen(false)} />
          <div role="listbox" aria-label="Chat profiles — click to switch AI" className="relative z-[71] mt-1.5 space-y-1 rounded-card border border-hairline bg-surface p-1.5">
            <div className="seal-label px-1 pt-0.5 text-[9px] text-ink-3">Switch AI</div>
            {sorted.map((s) => (
              <div key={s.id} className={cn('rounded-card border px-2 py-1.5', s.isActive ? 'border-cinnabar/40 bg-cinnabar-soft' : 'border-hairline bg-canvas')}>
                {renamingId === s.id ? (
                  <form
                    className="flex items-center gap-1.5"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      await onRename(s.id, renameText);
                      setRenamingId(null);
                    }}
                  >
                    <input
                      value={renameText}
                      onChange={(e) => setRenameText(e.target.value)}
                      autoFocus
                      aria-label={`New name for ${s.name}`}
                      className="h-7 min-w-0 flex-1 rounded-card border border-hairline bg-surface px-2 text-[11px] text-ink focus:border-strong"
                    />
                    <Button size="xs" variant="subtle" type="submit">
                      Save
                    </Button>
                    <Button size="xs" variant="ghost" type="button" onClick={() => setRenamingId(null)}>
                      Cancel
                    </Button>
                  </form>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      role="option"
                      aria-selected={s.isActive}
                      onClick={async () => {
                        await onSwitch(s.id);
                        setOpen(false);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <span className={cn('block truncate text-[11px] font-medium', s.isActive ? 'text-cinnabar' : 'text-ink')}>
                        {s.providerLabel} · {s.name}
                      </span>
                      <span className="block truncate font-mono text-[10px] text-ink-3">
                        {s.isActive ? 'active · ' : ''}
                        {s.isInitialized ? `synced ${formatAgo(s.lastSyncedAt)}` : 'not initialized'}
                      </span>
                    </button>
                    <button
                      onClick={() => {
                        setRenamingId(s.id);
                        setRenameText(s.name);
                      }}
                      aria-label={`Rename ${s.name}`}
                      title="Rename this chat profile"
                      className="shrink-0 rounded-chip p-1 text-ink-3 state-change hover:bg-subtle hover:text-ink"
                    >
                      <Pencil size={11} />
                    </button>
                    {confirmDeleteId === s.id ? (
                      <Button size="xs" variant="danger" onClick={async () => { await onDelete(s.id); setConfirmDeleteId(null); }}>
                        Delete?
                      </Button>
                    ) : (
                      <button
                        onClick={() => setConfirmDeleteId(s.id)}
                        disabled={sessions.length <= 1}
                        aria-label={`Delete ${s.name}`}
                        title={sessions.length <= 1 ? 'The last chat profile cannot be deleted' : 'Delete this chat profile'}
                        className="shrink-0 rounded-chip p-1 text-ink-3 state-change hover:bg-cinnabar-soft hover:text-cinnabar disabled:pointer-events-none disabled:opacity-40"
                      >
                        <Trash2 size={11} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}

            {/* + New Chat Profile */}
            {creating ? (
              <form
                className="space-y-1.5 rounded-card border border-hairline bg-canvas p-2"
                onSubmit={async (e) => {
                  e.preventDefault();
                  const created = await onCreate(newName, newProvider);
                  await onSwitch(created.id);
                  setCreating(false);
                  setNewName('');
                  setOpen(false);
                }}
              >
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Chat name (e.g. “Claude Deep-Dive”)"
                  aria-label="New chat profile name"
                  autoFocus
                  className="h-8 w-full rounded-card border border-hairline bg-surface px-2 text-[11px] text-ink focus:border-strong"
                />
                <div className="flex items-center gap-1.5">
                  <select
                    value={newProvider}
                    onChange={(e) => setNewProvider(e.target.value as AiChatProviderLabel)}
                    aria-label="AI provider"
                    className="h-8 min-w-0 flex-1 rounded-card border border-hairline bg-surface px-2 text-[11px] text-ink focus:border-strong"
                  >
                    {PROVIDER_LABELS.map((p) => (
                      <option key={p} value={p}>
                        {p}
                      </option>
                    ))}
                  </select>
                  <Button size="xs" variant="primary" type="submit">
                    <Plus size={11} /> Create
                  </Button>
                  <Button size="xs" variant="ghost" type="button" onClick={() => setCreating(false)}>
                    Cancel
                  </Button>
                </div>
              </form>
            ) : (
              <Button size="xs" variant="outline" className="w-full" onClick={() => setCreating(true)}>
                <Plus size={11} /> New Chat Profile
              </Button>
            )}
          </div>
        </>
      ) : null}

      {/* Transfer Context to New AI + Mark Chat Synced */}
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <Button variant="outline" size="xs" disabled={buildingBriefing || !activeSession} onClick={() => void onBuildBriefing()}>
          {buildingBriefing ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
          Transfer Context to New AI
        </Button>
        <Button
          variant={briefingCopied ? 'primary' : 'outline'}
          size="xs"
          disabled={!activeSession || syncingChat || !briefingCopied}
          title={briefingCopied ? 'Marks this chat as initialized — future prompts are lean (state delta only)' : 'Copy the transfer briefing first — then mark the chat synced'}
          onClick={() => void onMarkSynced()}
        >
          {syncingChat ? <Loader2 size={11} className="animate-spin" /> : <Check size={11} />}
          Mark Chat Synced / Initialized
        </Button>
      </div>
      {briefing ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-[11px] text-ink-3">Master Transfer Briefing · {briefing.tokens.toLocaleString()} tokens {briefingCopied ? '· copied' : '· copy below'}</summary>
          <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-canvas p-2.5 font-mono text-[10px] leading-relaxed text-ink-2">
            {briefing.text}
          </pre>
          <div className="mt-1.5">
            <Button size="xs" variant="outline" onClick={() => void onCopyBriefing()}>
              <Copy size={11} /> Copy Briefing
            </Button>
          </div>
        </details>
      ) : (
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
          Switching to a new AI? “Transfer Context to New AI” compiles the Master Briefing (profile, knowledge, network topology, manifest) —
          after the new chat receives it, mark it synced to unlock lean prompts.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bundle Review Card — per-action checkboxes + topology preview + selective apply
// ---------------------------------------------------------------------------

const RELATION_SVG: Record<string, { stroke: string; dash?: string; width: number }> = {
  prerequisite: { stroke: 'var(--cinnabar)', width: 1.6 },
  continuation: { stroke: 'var(--jade)', width: 1.6 },
  deepens: { stroke: 'var(--indigo)', dash: '5 3', width: 1.6 },
  contrasts: { stroke: 'var(--ochre)', dash: '1.5 3', width: 1.6 },
  branch: { stroke: 'var(--lacquer)', width: 3 },
  related: { stroke: 'var(--ink-3)', width: 0.75 },
};

/** A mini layered left-to-right topology preview of the staged bundle (max 320×200). */
function BundleTopologyPreview({ bundle, selection }: { bundle: AutonomousBundle; selection: BundleSelection }) {
  const newLessons = (bundle.create_lessons ?? []).filter((l) => selection.lessons[l.refId]).slice(0, 8);
  const existingIds: string[] = [];
  for (const [i, link] of (bundle.link_lessons ?? []).entries()) {
    if (!selection.links[i]) continue;
    for (const ref of [link.fromRef, link.toRef]) {
      if (!newLessons.some((l) => l.refId === ref) && !ref.startsWith('ref_') && !existingIds.includes(ref)) existingIds.push(ref);
    }
  }
  const shownExisting = existingIds.slice(0, 4);

  const W = 320;
  const H = 200;
  const pos = new Map<string, { x: number; y: number }>();
  shownExisting.forEach((id, i) => {
    const y = shownExisting.length === 1 ? H / 2 : 34 + (i * (H - 68)) / (shownExisting.length - 1);
    pos.set(id, { x: 42, y });
  });
  newLessons.forEach((l, i) => {
    const y = newLessons.length === 1 ? H / 2 : 34 + (i * (H - 68)) / (newLessons.length - 1);
    pos.set(l.refId, { x: 230, y });
  });

  const relationTypes = [...new Set((bundle.link_lessons ?? []).map((l) => l.relationType))];

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label="Mini topology preview — new lessons as filled circles, existing lessons hollow, typed arrows between them" className="max-w-full rounded-card border border-hairline bg-canvas">
        <defs>
          {Object.entries(RELATION_SVG).map(([type, s]) => (
            <marker key={type} id={`ah-${type}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto">
              <path d="M0,0 L8,4 L0,8 z" fill={s.stroke} />
            </marker>
          ))}
        </defs>
        {/* edges first, nodes on top */}
        {(bundle.link_lessons ?? []).map((link, i) => {
          if (!selection.links[i]) return null;
          const a = pos.get(link.fromRef);
          const b = pos.get(link.toRef);
          if (!a || !b) return null; // endpoint not selected/unknown — skipped honestly
          const s = RELATION_SVG[link.relationType] ?? RELATION_SVG.related;
          const markerType = link.relationType in RELATION_SVG ? link.relationType : 'related';
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={s.stroke}
              strokeWidth={s.width}
              strokeDasharray={s.dash}
              markerEnd={`url(#ah-${markerType})`}
            />
          );
        })}
        {/* existing lessons — smaller hollow circles */}
        {[...pos.entries()].map(([id, p]) => {
          const isNew = newLessons.some((l) => l.refId === id);
          if (isNew) return null;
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
        {/* new lessons — filled circles with refId + title */}
        {newLessons.map((l) => {
          const p = pos.get(l.refId);
          if (!p) return null;
          return (
            <g key={l.refId}>
              <circle cx={p.x} cy={p.y} r={13} fill="var(--cinnabar-soft)" stroke="var(--cinnabar)" strokeWidth={1.4} />
              <text x={p.x} y={p.y + 2.5} textAnchor="middle" fontSize={6.5} fill="var(--cinnabar)" fontFamily="var(--font-mono, monospace)">
                {l.refId.replace('ref_', '')}
              </text>
              <text x={p.x} y={p.y + 26} textAnchor="middle" fontSize={7.5} fill="var(--ink-2)">
                {l.title.slice(0, 10)}
              </text>
            </g>
          );
        })}
        {newLessons.length === 0 && shownExisting.length === 0 ? (
          <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={10} fill="var(--ink-3)">
            no graph actions selected
          </text>
        ) : null}
      </svg>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {relationTypes.map((rt) => (
          <span key={rt} className="flex items-center gap-1 rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[9px] text-ink-2">
            <span
              aria-hidden
              className="inline-block h-0 w-4"
              style={{
                borderTop: `${RELATION_SVG[rt]?.width ?? 1}px ${
                  RELATION_SVG[rt]?.dash === '1.5 3' ? 'dotted' : RELATION_SVG[rt]?.dash ? 'dashed' : 'solid'
                } ${RELATION_SVG[rt]?.stroke ?? 'var(--ink-3)'}` }}
            />
            {rt}
          </span>
        ))}
      </div>
    </div>
  );
}

function CheckRow({
  checked,
  onToggle,
  children,
  title,
}: {
  checked: boolean;
  onToggle: (v: boolean) => void;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <label
      title={title}
      className={cn(
        'flex cursor-pointer items-start gap-2 rounded-card border px-2 py-1.5 state-change',
        checked ? 'border-hairline bg-canvas hover:border-strong' : 'border-hairline bg-subtle opacity-60 hover:opacity-90',
      )}
    >
      <input type="checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} className="mt-0.5 h-3.5 w-3.5 accent-cinnabar" />
      <span className="min-w-0 flex-1 text-[11px] leading-relaxed text-ink-2">{children}</span>
    </label>
  );
}

function BundleReviewCard({
  changeset,
  selection,
  setSelection,
  applyResult,
  busy,
  onApply,
  onUndo,
}: {
  changeset: StagedChangeset;
  selection: BundleSelection;
  setSelection: React.Dispatch<React.SetStateAction<BundleSelection | null>>;
  applyResult: { batchId: string; createdLessonIds: string[]; skippedLinks: number } | null;
  busy: boolean;
  onApply: (intent: 'network' | 'first-lesson') => void;
  onUndo: () => void;
}) {
  const bundle = changeset.artifact as AutonomousBundle;
  const applied = changeset.status === 'applied' || !!applyResult;

  const setAll = (v: boolean) => {
    setSelection((prev) => {
      if (!prev) return prev;
      const next: BundleSelection = {
        ...prev,
        lessons: { ...prev.lessons },
        links: { ...prev.links },
        curriculumNodes: { ...prev.curriculumNodes },
        exclusions: { ...prev.exclusions },
        practice: { ...prev.practice },
        exams: { ...prev.exams },
        notesOrGroups: { ...prev.notesOrGroups },
        recommendedNext: v,
      };
      const fill = (rec: Record<string | number, boolean>) => {
        for (const k of Object.keys(rec)) (rec as Record<string, boolean>)[k] = v;
      };
      fill(next.lessons);
      fill(next.links);
      fill(next.curriculumNodes);
      fill(next.exclusions);
      fill(next.practice);
      fill(next.exams);
      fill(next.notesOrGroups);
      return next;
    });
  };

  const hasActions = selectionHasActions(bundle, selection);
  const lessonRows = (bundle.create_lessons ?? []).map((l) => ({ l, key: l.refId }));
  const linkRows = bundle.link_lessons ?? [];
  const curriculumRows = bundle.upsert_curriculum_nodes ?? [];
  const exclusionRows = bundle.update_exclusions ?? [];
  const practiceRows = (bundle.create_practice ?? []).map((p) => ({ p, key: p.refId ?? p.title }));
  const examRows = bundle.create_exam ?? [];
  const noteRows = bundle.create_notes_or_groups ?? [];

  return (
    <div className="rounded-card border border-ochre/50 bg-ochre-soft p-3">
      <div className="flex items-start gap-2">
        <FileDiff size={14} className="mt-0.5 shrink-0 text-ochre" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-ink">{applyResult ? 'Bundle applied' : 'Proposed bundle — review every action'}</div>
          {bundle.rationale ? <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{bundle.rationale}</p> : null}
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <StatChip label="actions" value={bundleActionCount(bundle)} />
            {lessonRows.length ? <StatChip label="lessons" value={lessonRows.length} tone="indigo" /> : null}
            {linkRows.length ? <StatChip label="links" value={linkRows.length} tone="jade" /> : null}
            {exclusionRows.length ? <StatChip label="exclusions" value={exclusionRows.length} tone="cinnabar" /> : null}
            {practiceRows.length ? <StatChip label="practice" value={practiceRows.length} tone="ochre" /> : null}
            {examRows.length ? <StatChip label="exams" value={examRows.length} tone="cinnabar" /> : null}
            {noteRows.length ? <StatChip label="notes/groups" value={noteRows.length} /> : null}
            {bundle.set_recommended_next?.length ? <StatChip label="recommended next" value={bundle.set_recommended_next.length} tone="jade" /> : null}
          </div>
        </div>
      </div>

      {/* mini topology preview */}
      {lessonRows.length || linkRows.length ? (
        <div className="mt-3">
          <SectionLabel>Topology preview</SectionLabel>
          <div className="mt-1.5">
            <BundleTopologyPreview bundle={bundle} selection={selection} />
          </div>
        </div>
      ) : null}

      {/* per-action checkboxes */}
      <div className="mt-3">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>Apply only what you want — every action is individually checkable</SectionLabel>
          <div className="flex shrink-0 gap-1">
            <Button size="xs" variant="ghost" onClick={() => setAll(true)}>
              Select all
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setAll(false)}>
              None
            </Button>
          </div>
        </div>
        <div className="mt-1.5 space-y-1.5">
          {lessonRows.map(({ l, key }) => (
            <CheckRow key={key} checked={!!selection.lessons[key]} onToggle={(v) => setSelection((s) => (s ? { ...s, lessons: { ...s.lessons, [key]: v } } : s))}>
              <span className="font-medium text-ink">Lesson — {l.title}</span>
              <span className="ml-1.5 inline-flex flex-wrap items-center gap-1 align-middle">
                {l.difficulty ? (
                  <span className="rounded-chip border border-indigo/40 bg-indigo-soft px-1 py-px font-mono text-[9px] text-indigo">{l.difficulty}</span>
                ) : null}
                <span className="font-mono text-[9px] text-ink-3">{l.level}</span>
                <span className="font-mono text-[9px] text-ink-3">{l.blocks?.length ?? 0} blocks</span>
                <span className="font-mono text-[9px] text-ink-3">{key}</span>
              </span>
            </CheckRow>
          ))}
          {linkRows.map((e, i) => (
            <CheckRow key={`link-${i}`} checked={!!selection.links[i]} onToggle={(v) => setSelection((s) => (s ? { ...s, links: { ...s.links, [i]: v } } : s))}>
              <span className="font-medium text-ink">Link — {e.fromRef} → {e.toRef}</span>
              <span className="ml-1.5 rounded-chip border border-hairline bg-subtle px-1 py-px font-mono text-[9px] text-ink-2">{e.relationType}</span>
              {e.note ? <span className="ml-1 text-[10px] text-ink-3">{e.note}</span> : null}
            </CheckRow>
          ))}
          {curriculumRows.map((n, i) => (
            <CheckRow key={`node-${i}`} checked={!!selection.curriculumNodes[i]} onToggle={(v) => setSelection((s) => (s ? { ...s, curriculumNodes: { ...s.curriculumNodes, [i]: v } } : s))}>
              <span className="font-medium text-ink">Curriculum node — {n.title}</span> <span className="font-mono text-[9px] text-ink-3">{n.kind}{n.track ? ` · ${n.track}` : ''}</span>
            </CheckRow>
          ))}
          {exclusionRows.map((e, i) => (
            <CheckRow key={`excl-${i}`} checked={!!selection.exclusions[i]} onToggle={(v) => setSelection((s) => (s ? { ...s, exclusions: { ...s.exclusions, [i]: v } } : s))}>
              <span className="font-medium text-ink">Exclusion {e.action === 'add' ? 'add' : 'remove'} — {e.key}</span>
              <span className="ml-1.5 rounded-chip border border-hairline bg-subtle px-1 py-px font-mono text-[9px] text-ink-2">{e.kind}</span>
              {e.reason ? <span className="ml-1 text-[10px] text-ink-3">{e.reason}</span> : null}
            </CheckRow>
          ))}
          {practiceRows.map(({ p, key }) => (
            <CheckRow key={`prac-${key}`} checked={!!selection.practice[key]} onToggle={(v) => setSelection((s) => (s ? { ...s, practice: { ...s.practice, [key]: v } } : s))}>
              <span className="font-medium text-ink">Practice drill — {p.title}</span>
              <span className="ml-1.5 rounded-chip border border-ochre/40 bg-ochre-soft px-1 py-px font-mono text-[9px] text-ochre">{p.drill}</span>
              {p.focus?.length ? <span className="font-mono text-[9px] text-ink-3">{p.focus.slice(0, 6).join('、')}</span> : null}
            </CheckRow>
          ))}
          {examRows.map((x, i) => (
            <CheckRow key={`exam-${i}`} checked={!!selection.exams[i]} onToggle={(v) => setSelection((s) => (s ? { ...s, exams: { ...s.exams, [i]: v } } : s))}>
              <span className="font-medium text-ink">Exam — {x.title}</span>
              <span className="ml-1.5 font-mono text-[9px] text-ink-3">{x.blueprint} · L{x.level} · {x.items?.length ?? 0} items · {x.timeLimitMinutes} min</span>
            </CheckRow>
          ))}
          {noteRows.map((n, i) => (
            <CheckRow key={`note-${i}`} checked={!!selection.notesOrGroups[i]} onToggle={(v) => setSelection((s) => (s ? { ...s, notesOrGroups: { ...s.notesOrGroups, [i]: v } } : s))}>
              <span className="font-medium text-ink">{n.kind === 'note' ? 'Note' : 'Vocab group'} — {n.title}</span>
              {n.lessonRef ? <span className="ml-1.5 font-mono text-[9px] text-ink-3">→ {n.lessonRef}</span> : null}
            </CheckRow>
          ))}
          {bundle.set_recommended_next?.length ? (
            <CheckRow checked={selection.recommendedNext} onToggle={(v) => setSelection((s) => (s ? { ...s, recommendedNext: v } : s))}>
              <span className="font-medium text-ink">Recommended next — highlight {bundle.set_recommended_next.join(', ')} on the Dashboard</span>
            </CheckRow>
          ) : null}
        </div>
      </div>

      {/* apply / applied */}
      {applied && applyResult ? (
        <div className="mt-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2 rounded-card border border-jade/40 bg-jade-soft px-2.5 py-2 text-[12px] text-jade" role="status">
            <Check size={13} />
            <span className="font-semibold">Applied — batch {applyResult.batchId.slice(0, 14)}…</span>
            <span className="text-[11px] text-jade/80">{applyResult.createdLessonIds.length} lesson(s) created{applyResult.skippedLinks ? ` · ${applyResult.skippedLinks} link(s) skipped (endpoint not selected)` : ''}</span>
          </div>
          <Button variant="danger" size="sm" disabled={busy} onClick={onUndo}>
            <Undo2 size={13} /> Undo entire bundle
          </Button>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" disabled={busy || !hasActions} onClick={() => onApply('network')} title={hasActions ? 'Apply the checked actions and open the lesson network' : 'Check at least one action to apply'}>
            <Check size={13} /> Apply Selected &amp; Open Network
          </Button>
          <Button variant="outline" size="sm" disabled={busy || !hasActions || !(bundle.create_lessons ?? []).some((l) => selection.lessons[l.refId])} onClick={() => onApply('first-lesson')}>
            Apply &amp; Start First Lesson
          </Button>
          {!hasActions ? <span className="text-[11px] text-ink-3">check at least one action above to enable apply</span> : null}
        </div>
      )}

      <div className="mt-2 text-[11px] leading-relaxed text-ink-3">
        Everything applied lands under ONE undo batch — lessons, edges, curriculum nodes, exclusions, practice, exams, notes. Unchecked actions
        are skipped honestly (a link whose endpoint was not selected is reported, never dangled).
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TASK PANEL — the legacy per-task manual exchange (backwards compat)
// ---------------------------------------------------------------------------

function TaskPanel({
  request,
  initialTask,
  onSwitchToCopilot,
  busy,
  setBusy,
  setActionError,
  approveStaged,
}: {
  request: TaskRequest | null;
  /** the task picked from the copilot's Advanced-tasks accordion (mounts preselected) */
  initialTask: AiTaskType | null;
  onSwitchToCopilot: () => void;
  busy: boolean;
  setBusy: (v: boolean) => void;
  setActionError: (v: string | null) => void;
  approveStaged: (id: string, closeOnSuccess: boolean) => Promise<void>;
}) {
  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const [pasted, setPasted] = React.useState('');
  const [issues, setIssues] = React.useState<string[]>([]);
  const [stagedNow, setStagedNow] = React.useState<StagedChangeset | null>(null);
  const [effectiveRequest, setEffectiveRequest] = React.useState<TaskRequest | null>(() => request ?? null);
  const [switching, setSwitching] = React.useState(false);
  const [paramsText, setParamsText] = React.useState(() => (request?.params ? JSON.stringify(request.params, null, 2) : ''));
  const [paramsError, setParamsError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const compiled = React.useMemo(() => {
    if (!effectiveRequest) return null;
    return compileManualPrompt(effectiveRequest);
  }, [effectiveRequest]);

  async function selectTask(task: AiTaskType, params?: Record<string, unknown>) {
    setSwitching(true);
    try {
      const context = await contextForTask(task, params);
      setEffectiveRequest({ task, intent: INTENTS[task] ?? task, context, params });
      setStep(1);
    } catch {
      setEffectiveRequest({ task, intent: INTENTS[task] ?? task, context: { version: 1 }, params });
    } finally {
      setSwitching(false);
    }
  }

  // one-shot bootstrap: a task picked in the copilot's accordion mounts this panel preselected
  const bootstrapped = React.useRef(false);
  React.useEffect(() => {
    if (bootstrapped.current || !initialTask) return;
    bootstrapped.current = true;
    void selectTask(initialTask, undefined);
  }, [initialTask]);

  function parseParamsAndRebuild() {
    const text = paramsText.trim();
    if (!text) {
      setParamsError(null);
      if (effectiveRequest) void selectTask(effectiveRequest.task, undefined);
      return;
    }
    try {
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('parameters must be a JSON object');
      setParamsError(null);
      void selectTask(effectiveRequest?.task ?? 'lesson', parsed as Record<string, unknown>);
    } catch (e) {
      setParamsError(e instanceof Error ? e.message : String(e));
    }
  }

  async function copyPrompt() {
    if (!compiled) return;
    const ok = await copyText(compiled.prompt);
    setCopied(ok);
    if (ok) setStep(2);
    window.setTimeout(() => setCopied(false), 1600);
  }

  async function importPasted() {
    if (busy || !effectiveRequest) return;
    setBusy(true);
    setIssues([]);
    setActionError(null);
    try {
      const res = await stageManualPasted(effectiveRequest.task, pasted);
      if (res.ok && res.changeset) {
        setStagedNow(res.changeset);
        setStep(3);
      } else {
        setIssues(res.issues.length ? friendlyIssues(res.issues) : ['Validation failed — the pasted text was not accepted.']);
      }
    } catch (e) {
      setActionError(`Staging failed — ${e instanceof Error ? e.message : String(e)}. Nothing was staged.`);
    } finally {
      setBusy(false);
    }
  }

  const activeTask = effectiveRequest?.task ?? null;

  // step-2 live validation
  const extracted = React.useMemo(() => (pasted.trim() ? extractJsonCandidate(pasted) : null), [pasted]);
  const verdict = React.useMemo(
    () => (effectiveRequest && extracted ? parseTaskArtifact(effectiveRequest.task, extracted.json) : null),
    [effectiveRequest, extracted],
  );
  const liveIssues = React.useMemo(() => (verdict && !verdict.ok ? friendlyIssues(verdict.issues) : [] as string[]), [verdict]);
  const liveValid = verdict?.ok === true;
  const fixPrompt = React.useMemo(
    () => (effectiveRequest && liveIssues.length ? buildFixJsonPrompt(effectiveRequest.task, liveIssues, pasted) : null),
    [effectiveRequest, liveIssues, pasted],
  );

  return (
    <div className="space-y-5">
      <div className="rounded-card border border-hairline bg-inspector p-3">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <SectionLabel>Advanced task exchange (manual)</SectionLabel>
            <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
              One narrow task, one prompt — the legacy path. The AI Copilot (autonomous bundle) replaces it for curriculum work.
            </p>
          </div>
          <Button size="xs" variant="outline" onClick={onSwitchToCopilot}>
            <Bot size={11} /> AI Copilot
          </Button>
        </div>
        <div className="mt-2">
          <AdvancedTaskPicker onPick={(t) => void selectTask(t, undefined)} />
        </div>
        {activeTask ? (
          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
            {DRAWER_TASKS.find((t) => t.value === activeTask)?.hint ?? 'compiled from your live learner model'} · switching tasks rebuilds the
            prompt from the per-task packet builder.
          </p>
        ) : (
          <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
            Pick any task above — the prompt is compiled from your live learner model, you paste the reply back, and it is validated against that
            task&apos;s Zod schema before staging.
          </p>
        )}
        {activeTask ? (
          <details className="mt-2">
            <summary className="cursor-pointer text-[11px] text-ink-3">Task parameters (advanced · JSON)</summary>
            <textarea
              value={paramsText}
              onChange={(e) => setParamsText(e.target.value)}
              rows={4}
              placeholder='e.g. {"word": "帮忙"} or {"passageId": "psg_1"} — travels into the prompt as task parameters'
              className="mt-2 w-full rounded-card border border-hairline bg-canvas p-2 font-mono text-[10px] leading-relaxed text-ink"
              aria-label="Task parameters JSON"
            />
            {paramsError ? <p className="mt-1 font-mono text-[10px] text-cinnabar">params error: {paramsError}</p> : null}
            <div className="mt-1.5">
              <Button size="xs" variant="outline" disabled={switching} onClick={parseParamsAndRebuild}>
                Apply parameters &amp; rebuild prompt
              </Button>
            </div>
          </details>
        ) : null}
      </div>

      {/* Steps */}
      <div className="flex items-center gap-2">
        {(['Copy compiled prompt', 'Paste AI JSON output', 'Validate & preview'] as const).map((label, i) => (
          <div key={label} className={cn('flex items-center gap-1.5 text-[11px]', step > i ? 'text-jade' : step === i + 1 ? 'text-ink' : 'text-ink-3')}>
            <span className={cn('flex h-5 w-5 items-center justify-center rounded-chip border font-mono', step > i + 1 ? 'border-jade bg-jade-soft' : step === i + 1 ? 'border-strong' : 'border-hairline')}>
              {step > i + 1 ? <Check size={11} /> : i + 1}
            </span>
            {label}
            {i < 2 && <span className="mx-1 h-px w-6 bg-hairline" />}
          </div>
        ))}
      </div>

      {/* STEP 1 — the prompt */}
      {step === 1 && (
        <div>
          {!effectiveRequest || !compiled ? (
            <div className="rounded-card border border-hairline bg-subtle p-3 text-[12px] leading-relaxed text-ink-2">
              No task selected yet — pick a task above to compile its prompt from your live learner model.
            </div>
          ) : (
            <>
              {(() => {
                const ctx = effectiveRequest.context;
                return (
                  <div className="rounded-card border border-hairline bg-inspector p-3">
                    <SectionLabel>Context packet summary</SectionLabel>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      <StatChip label="level" value={ctx.level ?? '—'} />
                      <StatChip label="known" value={ctx.knownVocab?.length ?? ctx.knownVocabCount ?? 0} tone="jade" />
                      <StatChip label="weak" value={ctx.weakItems?.length ?? 0} tone="ochre" />
                      <StatChip label="mistakes" value={ctx.recentMistakes?.length ?? 0} tone="cinnabar" />
                      {ctx.masteredGrammar?.length ? <StatChip label="do-not-reteach" value={ctx.masteredGrammar.length} tone="cinnabar" /> : null}
                    </div>
                    {ctx.hskReadiness ? <p className="mt-1.5 text-[11px] leading-relaxed text-ink-2">HSK readiness — {ctx.hskReadiness}</p> : null}
                  </div>
                );
              })()}
              <SectionLabel>Bridge request prompt · {compiled.estimatedTokens.toLocaleString()} tokens · task: {effectiveRequest.task}</SectionLabel>
              <details className="mt-2" open>
                <summary className="cursor-pointer text-[11px] text-ink-3">Inspect the full compiled prompt (copying copies ALL of it)</summary>
                <pre className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-inspector p-3 font-mono text-[11px] leading-relaxed text-ink-2">
                  {compiled.prompt}
                </pre>
              </details>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" disabled={busy || switching} onClick={copyPrompt}>
                  <Copy size={13} /> {copied ? 'Copied ✓' : 'Copy Complete Prompt'}
                </Button>
                <span className="text-[11px] text-ink-3">Paste into any ChatGPT / Claude / Gemini web chat, then return here.</span>
              </div>
            </>
          )}
        </div>
      )}

      {/* STEP 2 — smart paste + live validation */}
      {step === 2 && (
        <div>
          <SectionLabel>Paste the AI chat&apos;s JSON reply</SectionLabel>
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder='{"id": … } — the raw reply; prose and ```json fences are stripped automatically'
            className="mt-2 h-64 w-full resize-none rounded-card border border-hairline bg-inspector p-3 font-mono text-[11px] leading-relaxed text-ink outline-none focus-ring"
            aria-label="AI JSON output"
          />
          {pasted.trim() && extracted && liveValid ? (
            <div className="mt-2 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade" role="status">
              <span className="inline-flex items-center gap-1.5 font-semibold">
                <Check size={13} /> Valid {activeTask} artifact — stage it below, then preview before applying.
              </span>
            </div>
          ) : null}
          {pasted.trim() && !extracted ? (
            <div className="mt-2 rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2 text-[12px] leading-relaxed text-ochre" role="alert">
              No JSON object found yet — keep pasting; the reply that contains the JSON (or its fenced block) validates live.
            </div>
          ) : null}
          {liveIssues.length ? (
            <div className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar" role="alert">
              <p className="font-semibold">
                The reply failed {activeTask} validation — {liveIssues.length} issue{liveIssues.length === 1 ? '' : 's'} (live check):
              </p>
              <ul className="mt-1 space-y-0.5">
                {liveIssues.slice(0, 8).map((i, idx) => (
                  <li key={idx} className="font-mono text-[10px] leading-relaxed">
                    {i}
                  </li>
                ))}
              </ul>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button
                  variant="outline"
                  size="xs"
                  disabled={!fixPrompt}
                  onClick={async () => {
                    if (!fixPrompt) return;
                    const ok = await copyText(fixPrompt);
                    if (!ok) setActionError('Clipboard blocked — copy the fix prompt from the issues box manually.');
                  }}
                >
                  <ClipboardPaste size={11} /> Copy Fix-JSON Prompt
                </Button>
                <span className="text-[10px] text-ink-3">send it back to the same chat, paste the repaired JSON here</span>
              </div>
            </div>
          ) : null}
          {issues.length ? (
            <div className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar" role="alert">
              {issues.slice(0, 6).map((i, idx) => (
                <div key={idx}>• {i}</div>
              ))}
            </div>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" disabled={busy || !pasted.trim() || !liveValid} onClick={() => void importPasted()}>
              <ClipboardPaste size={13} /> Validate &amp; stage
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
              ← Back to prompt
            </Button>
            {!liveValid && extracted ? <span className="text-[11px] text-ink-3">staging is enabled once the JSON passes the task schema</span> : null}
          </div>
        </div>
      )}

      {/* STEP 3 — staged changeset + preview */}
      {step === 3 && stagedNow && (
        <div>
          <SectionLabel>Staged changeset — pending your approval</SectionLabel>
          <div className="mt-2 rounded-card border border-ochre/50 bg-ochre-soft p-3">
            <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
              <FileDiff size={14} /> {stagedNow.diff.summary}
            </div>
            <div className="mt-2 space-y-1 font-mono text-[11px] text-ink-2">
              {stagedNow.diff.additions.slice(0, 8).map((a, i) => (
                <div key={i} className="text-jade">
                  {a}
                </div>
              ))}
              {stagedNow.diff.changes.slice(0, 4).map((c, i) => (
                <div key={i}>~ {c}</div>
              ))}
              <div className="text-ink-3">0 deletions — guaranteed non-destructive</div>
            </div>
            <div className="mt-3">
              <SectionLabel>{isLessonTask(stagedNow.task) ? 'Live lesson preview (real components)' : 'Artifact preview'}</SectionLabel>
              <div className="mt-2">
                {isLessonTask(stagedNow.task) ? (
                  <LessonVisualPreview lesson={stagedNow.artifact as never} />
                ) : (
                  <TaskArtifactSummary task={stagedNow.task} artifact={stagedNow.artifact} />
                )}
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2">
              <Button variant="primary" size="sm" disabled={busy} onClick={() => void approveStaged(stagedNow.id, true)}>
                <Check size={13} /> Approve &amp; apply
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={busy}
                onClick={async () => {
                  if (busy) return;
                  setBusy(true);
                  try {
                    const cs = await db.stagedChangesets.get(stagedNow.id);
                    if (!cs || cs.status !== 'pending') {
                      setActionError(`Reject skipped — this changeset is no longer pending (now: ${cs?.status ?? 'missing'}). It was left untouched.`);
                      return;
                    }
                    await rejectChangeset(stagedNow.id);
                    setStagedNow(null);
                    setStep(2);
                  } catch (e) {
                    setActionError(`Reject failed — ${e instanceof Error ? e.message : String(e)}. The changeset is still pending.`);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Reject
              </Button>
            </div>
            <EditStagedJson cs={stagedNow} />
          </div>
          <div className="mt-2 text-[11px] text-ink-3">
            Applied via two-phase commit — lesson artifacts are written through the shared save helper (fresh id, validated) and the batch lands
            in AI Action History with 1-click undo.
          </div>
        </div>
      )}
    </div>
  );
}

function isLessonTask(task: AiTaskType): boolean {
  return task === 'lesson' || task === 'note-lesson';
}

/** Convenience hook: pending staged changeset count (badge). */
export function usePendingChangesetCount(): number {
  const pending = useLiveQuery(() => db.stagedChangesets.where('status').equals('pending').count(), [], 0);
  return pending ?? 0;
}
