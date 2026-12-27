'use client';

/**
 * BridgeExchangeDrawer — the universal Mode A exchange (WS-3 revamp).
 *
 * The SAME 3-step pattern as the AiStudio paste studio, for EVERY AI task:
 *   Step 1 — task selection + prompt: pick a task (any AiTaskType) — the
 *     context packet is built from the live learner model via the packets.ts
 *     builders — see a human summary of what the packet carries, copy the
 *     compiled prompt, inspect the raw text.
 *   Step 2 — paste the AI's JSON reply: smart textarea with LIVE extraction
 *     (fenced / prose-wrapped / trailing garbage), Zod validation against the
 *     task schema with FRIENDLY fix hints, and a "Copy Fix-JSON Prompt"
 *     repair button.
 *   Step 3 — staged changeset preview: per-task structured previews (the real
 *     LessonVisualPreview for lesson tasks; a structured summary card for
 *     every other task — never raw JSON as the only view), then Inspect →
 *     Approve & Apply / Reject. Never applied on arrival.
 * Also surfaces MCP-staged pending changesets (with previews) and the AI
 * action history with 1-click undo.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X, Copy, ClipboardPaste, Check, Undo2, ShieldCheck, FileDiff, History } from 'lucide-react';
import { db } from '@/lib/db/db';
import {
  compileManualPrompt,
  stageManualPasted,
  applyChangeset,
  rejectChangeset,
  undoBatch,
} from '@/lib/aibridge/bridge';
import { parseTaskArtifact, diffForTask, TASK_SCHEMAS } from '@/lib/aibridge/tasks';
import {
  buildLessonPacket,
  buildNoteLessonPacket,
  buildHskAssignmentPacket,
  buildPassageAnalysisPacket,
  buildWordEnrichmentPacket,
  buildNotesOrganizePacket,
} from '@/lib/aibridge/packets';
import { extractJsonCandidate, friendlyIssues, buildFixJsonPrompt } from '@/lib/lessons/save';
import { LessonVisualPreview, TaskArtifactSummary } from '@/components/learn/AiStudio';
import type { TaskRequest, StagedChangeset, AiActionBatch, AiTaskType, LearnerContextPacket } from '@/lib/aibridge/types';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { StatChip } from '@/components/learn/toast';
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
// Task registry for the drawer's task selector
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
// §3 edit-before-approve (unchanged contract)
// ---------------------------------------------------------------------------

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
// The drawer
// ---------------------------------------------------------------------------

/**
 * The exported drawer: closed → NOTHING is mounted, so every open starts a
 * fresh exchange (the inner component's useState initializers do the reset
 * that used to need an effect). A new `request` key remounts mid-flight too.
 */
export function BridgeExchangeDrawer({
  open,
  setOpen,
  request,
}: {
  open: boolean;
  setOpen: (v: boolean) => void;
  request: TaskRequest | null;
}) {
  if (!open) return null;
  return (
    <BridgeDrawerInner
      key={`${request?.task ?? 'none'}:${request?.intent ?? ''}:${request?.context?.version ?? 0}`}
      request={request}
      setOpen={setOpen}
    />
  );
}

function BridgeDrawerInner({
  request,
  setOpen,
}: {
  request: TaskRequest | null;
  setOpen: (v: boolean) => void;
}) {
  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const [pasted, setPasted] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const [issues, setIssues] = React.useState<string[]>([]);
  const [stagedNow, setStagedNow] = React.useState<StagedChangeset | null>(null);
  // single-flight guard for every drawer action (stage / approve / reject / undo) — no double-apply
  const [busy, setBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  // task selection state — the effective request (caller-provided or rebuilt)
  const [effectiveRequest, setEffectiveRequest] = React.useState<TaskRequest | null>(() => request ?? null);
  const [switching, setSwitching] = React.useState(false);
  const [paramsText, setParamsText] = React.useState(() => (request?.params ? JSON.stringify(request.params, null, 2) : ''));
  const [paramsError, setParamsError] = React.useState<string | null>(null);
  const [copyingFix, setCopyingFix] = React.useState(false);

  const compiled = React.useMemo(() => {
    if (!effectiveRequest) return null;
    return compileManualPrompt(effectiveRequest);
  }, [effectiveRequest]);

  const pending = useLiveQuery(() => db.stagedChangesets.where('status').equals('pending').toArray(), [], [] as StagedChangeset[]);
  const applied = useLiveQuery(() => db.aiActions.orderBy('appliedAt').reverse().limit(30).toArray(), [], [] as AiActionBatch[]);

  // -------------------------------------------------- step 2 live validation
  const extracted = React.useMemo(() => (pasted.trim() ? extractJsonCandidate(pasted) : null), [pasted]);
  const verdict = React.useMemo(
    () => (effectiveRequest && extracted ? parseTaskArtifact(effectiveRequest.task, extracted.json) : null),
    [effectiveRequest, extracted],
  );
  const liveIssues = React.useMemo(
    () => (verdict && !verdict.ok ? friendlyIssues(verdict.issues) : [] as string[]),
    [verdict],
  );
  const liveValid = verdict?.ok === true;

  const fixPrompt = React.useMemo(
    () => (effectiveRequest && liveIssues.length ? buildFixJsonPrompt(effectiveRequest.task, liveIssues, pasted) : null),
    [effectiveRequest, liveIssues, pasted],
  );

  // ---------------------------------------------------------------- task switching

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

  // ------------------------------------------------------------------ actions

  async function copyPrompt() {
    if (!compiled) return;
    let ok = true;
    try {
      await navigator.clipboard.writeText(compiled.prompt);
    } catch {
      ok = await legacyCopy(compiled.prompt);
    }
    setCopied(ok);
    if (ok) setStep(2);
    setTimeout(() => setCopied(false), 1600);
  }

  async function legacyCopy(text: string): Promise<boolean> {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  async function copyFixPrompt() {
    if (!fixPrompt) return;
    setCopyingFix(true);
    let ok = true;
    try {
      await navigator.clipboard.writeText(fixPrompt);
    } catch {
      ok = await legacyCopy(fixPrompt);
    }
    setCopyingFix(false);
    if (!ok) setActionError('Clipboard blocked — copy the fix prompt from the issues box manually.');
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

  /** Approve & apply — single-flight; the row must still be pending (pending → applied) before it lands. */
  async function approveStaged(id: string, closeOnSuccess: boolean) {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    try {
      const cs = await db.stagedChangesets.get(id);
      if (!cs || cs.status !== 'pending') {
        setActionError(`Approve skipped — this changeset is no longer pending (now: ${cs?.status ?? 'missing'}). Nothing was applied.`);
        return;
      }
      const res = await applyChangeset(id);
      if (!res.ok) {
        setActionError(`Approve failed — ${res.error ?? 'unknown error'}. Nothing was applied.`);
        return;
      }
      if (closeOnSuccess) setOpen(false);
    } catch (e) {
      setActionError(`Approve failed — ${e instanceof Error ? e.message : String(e)}. Nothing was applied.`);
    } finally {
      setBusy(false);
    }
  }

  /** Reject — single-flight; the row must still be pending (pending → rejected). */
  async function rejectStaged(id: string, closeOnSuccess: boolean) {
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
  }

  /** 1-click undo — single-flight; refusals (already_undone / batch_not_found) surfaced, never silent. */
  async function undoApplied(b: AiActionBatch) {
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
    } catch (e) {
      setActionError(`Undo failed — ${e instanceof Error ? e.message : String(e)}. No changes were rolled back.`);
    } finally {
      setBusy(false);
    }
  }

  const activeTask = effectiveRequest?.task ?? null;

  // ------------------------------------------------------------------- render

  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-label="AI Bridge Exchange">
      <div className="absolute inset-0 bg-black/25" onClick={() => setOpen(false)} />
      <aside className="drawer-enter relative flex h-full w-full max-w-[560px] flex-col border-l border-strong bg-surface">
        <header className="flex items-start gap-3 border-b border-hairline px-5 py-4">
          <div>
            <div className="text-[15px] font-semibold text-ink">Universal AI Bridge</div>
            <div className="mt-0.5 text-[12px] text-ink-3">Mode A — Manual Web-Chat Exchange · zero API keys required · Always Ready</div>
          </div>
          <button onClick={() => setOpen(false)} className="ml-auto rounded-card p-1.5 text-ink-3 hover:bg-subtle" aria-label="Close bridge">
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {/* task selection — the same 3-step pattern for EVERY manual task */}
          <div className="rounded-card border border-hairline bg-inspector p-3">
            <SectionLabel>Task selection</SectionLabel>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <select
                value={activeTask ?? ''}
                onChange={(e) => {
                  const t = e.target.value as AiTaskType | '';
                  if (t) void selectTask(t, undefined);
                }}
                aria-label="Select the AI task for this exchange"
                className="h-9 min-w-0 flex-1 rounded-card border border-hairline bg-surface px-3 text-sm text-ink focus:border-strong focus:outline-none"
              >
                <option value="">— pick a task —</option>
                {DRAWER_TASKS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              {activeTask ? <StatChip label="schema" value={TASK_SCHEMAS[activeTask] ? 'enforced' : '—'} tone="jade" /> : null}
              {switching ? <span className="text-[11px] text-ink-3">building the learner packet…</span> : null}
            </div>
            {activeTask ? (
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
                {DRAWER_TASKS.find((t) => t.value === activeTask)?.hint ?? 'compiled from your live learner model'} · switching tasks rebuilds
                the prompt from the per-task packet builder.
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
                Pick any task above — the prompt is compiled from your live learner model, you paste the reply back, and it is validated against
                that task&apos;s Zod schema before staging.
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

          {/* action failure — visible message + dismiss; the failed action's buttons re-enable once idle */}
          {actionError && (
            <div role="alert" className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar">
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1 leading-relaxed">{actionError}</span>
                <button
                  onClick={() => setActionError(null)}
                  aria-label="Dismiss error"
                  className="shrink-0 rounded-chip p-1 text-cinnabar state-change hover:bg-cinnabar/10"
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          {/* STEP 1 — the prompt (with a human packet summary) */}
          {step === 1 && (
            <div>
              {!effectiveRequest || !compiled ? (
                <div className="rounded-card border border-hairline bg-subtle p-3 text-[12px] leading-relaxed text-ink-2">
                  No task selected yet — pick a task above to compile its prompt from your live learner model.
                </div>
              ) : (
                <>
                  {/* human summary of the packet — real data from the builder */}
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
                        {ctx.noteExcerpts?.length ? (
                          <p className="mt-1 text-[11px] leading-relaxed text-ink-3">{ctx.noteExcerpts.length} note excerpt(s) carried</p>
                        ) : null}
                        {ctx.masteredGrammar?.length ? (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {ctx.masteredGrammar.slice(0, 16).map((g, i) => (
                              <span key={i} className="hl-frame">{g}</span>
                            ))}
                          </div>
                        ) : null}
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

              {/* live verdict */}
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
                  <p className="font-semibold">The reply failed {activeTask} validation — {liveIssues.length} issue{liveIssues.length === 1 ? '' : 's'} (live check):</p>
                  <ul className="mt-1 space-y-0.5">
                    {liveIssues.slice(0, 8).map((i, idx) => (
                      <li key={idx} className="font-mono text-[10px] leading-relaxed">{i}</li>
                    ))}
                  </ul>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="xs" disabled={copyingFix || !fixPrompt} onClick={() => void copyFixPrompt()}>
                      <ClipboardPaste size={11} /> {copyingFix ? 'Copying…' : 'Copy Fix-JSON Prompt'}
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
                <Button variant="primary" size="sm" disabled={busy || !pasted.trim() || !liveValid} onClick={importPasted}>
                  <ClipboardPaste size={13} /> Validate &amp; stage
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setStep(1)}>← Back to prompt</Button>
                {!liveValid && extracted ? (
                  <span className="text-[11px] text-ink-3">staging is enabled once the JSON passes the task schema</span>
                ) : null}
              </div>
            </div>
          )}

          {/* STEP 3 — staged changeset + per-task preview */}
          {step === 3 && stagedNow && (
            <div>
              <SectionLabel>Staged changeset — pending your approval</SectionLabel>
              <div className="mt-2 rounded-card border border-ochre/50 bg-ochre-soft p-3">
                <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                  <FileDiff size={14} /> {stagedNow.diff.summary}
                </div>
                <div className="mt-2 space-y-1 font-mono text-[11px] text-ink-2">
                  {stagedNow.diff.additions.slice(0, 8).map((a, i) => <div key={i} className="text-jade">{a}</div>)}
                  {stagedNow.diff.changes.slice(0, 4).map((c, i) => <div key={i}>~ {c}</div>)}
                  <div className="text-ink-3">0 deletions — guaranteed non-destructive</div>
                </div>

                {/* per-task preview — the REAL components for lessons, a structured card otherwise */}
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
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={busy}
                    onClick={() => void approveStaged(stagedNow.id, true)}
                  >
                    <Check size={13} /> Approve &amp; apply
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    disabled={busy}
                    onClick={() => void rejectStaged(stagedNow.id, true)}
                  >
                    Reject
                  </Button>
                </div>
                <EditStagedJson cs={stagedNow} />
              </div>
              <div className="mt-2 text-[11px] text-ink-3">
                Applied via two-phase commit — lesson artifacts are written through the shared save helper (fresh id, validated) and the batch
                lands in AI Action History with 1-click undo.
              </div>
            </div>
          )}

          {/* MCP-staged pending queue */}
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
                    {/* compact per-task preview — never raw JSON as the only view */}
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
                      <Button variant="primary" size="sm" disabled={busy} onClick={() => void approveStaged(cs.id, false)}>Approve &amp; apply</Button>
                      <Button variant="danger" size="sm" disabled={busy} onClick={() => void rejectStaged(cs.id, false)}>Reject</Button>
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
              {['HARD DELETES: BLOCKED', 'ORIGIN CHECK: 403 STRICT', 'LOCALHOST: 127.0.0.1', 'ZOD VALIDATION: ENFORCED'].map((g) => (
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
                    <span className="ml-auto font-mono text-[10px] text-ink-3">
                      {new Date(b.appliedAt).toISOString().slice(5, 16).replace('T', ' ')}
                    </span>
                    {b.undone ? (
                      <span className="font-mono text-[10px] text-ink-3">undone</span>
                    ) : (
                      <button
                        onClick={() => void undoApplied(b)}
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
      </aside>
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
