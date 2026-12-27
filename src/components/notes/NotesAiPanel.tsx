'use client';

/**
 * NotesAiPanel — the Mode A manual web-chat exchange drawer for the notes
 * AI tasks (workstream 5): 'notes-organize' and 'note-lesson'.
 *
 * Same 3-step pattern as the universal BridgeDrawer (copy compiled prompt →
 * paste into any free AI chat → paste the JSON reply back): Zod-validated,
 * previewed, and applied only on an explicit button. No API keys, no server.
 *  - notes-organize: packs the workspace's unorganized material; the reply
 *    must satisfy notesOrganizeSchema; apply is additive-only (groups, group
 *    items, note markdown appends).
 *  - note-lesson: packs a group's (or a note's) material; the reply must
 *    satisfy the app-wide lesson schema and is stored via storeAiLesson —
 *    the same catalogue path AiStudio uses (dedupe + generation history).
 *
 * When the parallel aibridge agent lands the same task names in the shared
 * registry (TASK_SCHEMAS), a secondary "Open in shared AI Bridge" button
 * appears (feature-detected) that routes through the staged + undoable
 * bridge pipeline; this panel always works standalone either way.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Check, ClipboardPaste, Copy, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { cn } from '@/lib/utils';
import { useAIBridgeAction } from '@/components/shell/AppShell';
import type { AiTaskType } from '@/lib/aibridge/types';
import {
  NOTES_ORGANIZE_TASK,
  NOTE_LESSON_TASK,
  bridgeTaskAvailable,
  buildNoteLessonPrompt,
  buildNotesOrganizePrompt,
  validateNoteLessonText,
  storeNoteLesson,
  parseNotesOrganize,
  applyNotesOrganize,
  type NoteLessonSource,
  type NotesOrganizeApplyReport,
} from '@/lib/notes/ai';
import type { LessonRow } from '@/lib/domain/types';
import { toast } from './toast';

export type NotesAiRequest =
  | { task: typeof NOTES_ORGANIZE_TASK }
  | { task: typeof NOTE_LESSON_TASK; source: NoteLessonSource; sourceLabel: string };

export function NotesAiPanel({ open, request, onClose }: { open: boolean; request: NotesAiRequest | null; onClose: () => void }) {
  const router = useRouter();
  const { openBridge } = useAIBridgeAction();

  const [step, setStep] = React.useState<1 | 2 | 3>(1);
  const [pasted, setPasted] = React.useState('');
  const [compiled, setCompiled] = React.useState<{ prompt: string; tokens: number; label: string } | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [issues, setIssues] = React.useState<string[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  // organize preview / applied report
  const [preview, setPreview] = React.useState<{ groups: number; items: number; enrichments: number } | null>(null);
  const [report, setReport] = React.useState<NotesOrganizeApplyReport | null>(null);
  // lesson preview (validated, NOT stored yet) / stored outcome
  const [lessonPreview, setLessonPreview] = React.useState<{ lesson: LessonRow; warnings: string[] } | null>(null);
  const [lessonDone, setLessonDone] = React.useState<{ lessonId: string; warnings: string[] } | null>(null);
  const [duplicate, setDuplicate] = React.useState<string[] | null>(null);

  const sourceLabel = request?.task === 'note-lesson' ? request.sourceLabel : 'Notes & Groups workspace';

  React.useEffect(() => {
    if (!open || !request) return;
    let alive = true;
    (async () => {
      try {
        if (request.task === 'notes-organize') {
          const { prompt, estimatedTokens } = await buildNotesOrganizePrompt();
          if (alive) setCompiled({ prompt, tokens: estimatedTokens, label: 'Organize My Notes & Groups' });
        } else {
          const { prompt, estimatedTokens, sourceLabel: label } = await buildNoteLessonPrompt(request.source);
          if (alive) setCompiled({ prompt, tokens: estimatedTokens, label: `AI Lesson from ${label}` });
        }
      } catch (err) {
        if (alive) setError(err instanceof Error ? err.message : 'Building the prompt failed.');
      }
    })();
    return () => {
      alive = false;
    };
  }, [open, request]);

  if (!open || !request) return null;

  async function copyPrompt() {
    if (!compiled) return;
    try {
      await navigator.clipboard.writeText(compiled.prompt);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = compiled.prompt;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    setStep(2);
    window.setTimeout(() => setCopied(false), 1600);
  }

  async function validatePasted() {
    if (!pasted.trim() || !request) return;
    setBusy(true);
    setError(null);
    try {
      if (request.task === 'notes-organize') {
        const res = parseNotesOrganize(pasted);
        if (!res.ok) {
          setIssues(res.issues);
          return;
        }
        setIssues([]);
        setPreview({
          groups: res.artifact.groups.length,
          items: res.artifact.groups.reduce((n, g) => n + g.items.length, 0),
          enrichments: res.artifact.noteEnrichments?.length ?? 0,
        });
        setStep(3);
      } else {
        // lesson: validate only — nothing is stored until the step-3 button
        const res = await validateNoteLessonText(pasted);
        if (!res.ok) {
          setIssues(res.issues);
          return;
        }
        setIssues([]);
        setLessonPreview({ lesson: res.lesson, warnings: res.warnings });
        setStep(3);
      }
    } finally {
      setBusy(false);
    }
  }

  async function applyOrganize() {
    if (busy || request?.task !== 'notes-organize') return;
    setBusy(true);
    setError(null);
    try {
      const res = parseNotesOrganize(pasted);
      if (!res.ok) {
        setIssues(res.issues);
        return;
      }
      const rep = await applyNotesOrganize(res.artifact);
      setReport(rep);
      toast(
        `Organized — ${rep.createdGroups.length} group(s) created, ${rep.updatedGroups.length} extended, ${rep.addedItems} item(s) added, ${rep.enrichedNotes.length} note(s) enriched.`,
        'success',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Applying the organization failed — nothing was written.');
    } finally {
      setBusy(false);
    }
  }

  async function applyLesson(force: boolean) {
    if (busy || request?.task !== 'note-lesson' || !lessonPreview) return;
    setBusy(true);
    setError(null);
    setIssues([]);
    try {
      const res = await storeNoteLesson(lessonPreview.lesson, request.source, { force });
      if (res.ok) {
        setLessonDone({ lessonId: res.lessonId, warnings: lessonPreview.warnings });
        setDuplicate(null);
        toast(
          lessonPreview.warnings.length
            ? `Lesson stored with ${lessonPreview.warnings.length} warning(s).`
            : 'Lesson stored — opening the runner.',
          'success',
        );
      } else if (res.duplicate) {
        setDuplicate(res.issues);
      } else {
        setIssues(res.issues);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Importing the lesson failed — nothing was stored.');
    } finally {
      setBusy(false);
    }
  }

  const bridgeAvailable = bridgeTaskAvailable(request.task);

  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-label="Notes AI exchange">
      <div className="absolute inset-0 bg-black/25" onClick={onClose} />
      <aside className="drawer-enter relative flex h-full w-full max-w-[560px] flex-col border-l border-strong bg-surface">
        <header className="flex items-start gap-3 border-b border-hairline px-5 py-4">
          <div>
            <div className="text-[15px] font-semibold text-ink">{compiled?.label ?? 'Notes AI'}</div>
            <div className="mt-0.5 text-[12px] text-ink-3">
              Mode A — manual web-chat exchange · task: {request.task} · {sourceLabel}
            </div>
          </div>
          <button onClick={onClose} className="ml-auto rounded-card p-1.5 text-ink-3 hover:bg-subtle" aria-label="Close">
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {/* steps */}
          <div className="flex items-center gap-2">
            {(['Copy compiled prompt', 'Paste AI JSON output', 'Validate & apply'] as const).map((label, i) => (
              <div key={label} className={cn('flex items-center gap-1.5 text-[11px]', step > i ? 'text-jade' : step === i + 1 ? 'text-ink' : 'text-ink-3')}>
                <span className={cn('flex h-5 w-5 items-center justify-center rounded-chip border font-mono', step > i + 1 ? 'border-jade bg-jade-soft' : step === i + 1 ? 'border-strong' : 'border-hairline')}>
                  {step > i + 1 ? <Check size={11} /> : i + 1}
                </span>
                {label}
                {i < 2 && <span className="mx-1 h-px w-6 bg-hairline" />}
              </div>
            ))}
          </div>

          {error && (
            <div role="alert" className="mt-3 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar">
              {error}
            </div>
          )}

          {step === 1 && (
            <div>
              <SectionLabel>
                {request.task === 'notes-organize'
                  ? 'Prompt — packs every unorganized item, group and note'
                  : 'Prompt — packs this group\u2019s items with dictionary pinyin/meaning'}
                {compiled ? ` · ~${compiled.tokens.toLocaleString()} tokens` : ''}
              </SectionLabel>
              <pre className="mt-2 max-h-72 overflow-y-auto whitespace-pre-wrap rounded-card border border-hairline bg-inspector p-3 font-mono text-[11px] leading-relaxed text-ink-2">
                {compiled ? compiled.prompt.slice(0, 2400) : 'building…'}
                {compiled && compiled.prompt.length > 2400 ? '\n…' : ''}
              </pre>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <Button variant="primary" size="sm" disabled={busy || !compiled} onClick={() => void copyPrompt()}>
                  <Copy size={13} /> {copied ? 'Copied ✓' : 'Copy prompt'}
                </Button>
                {bridgeAvailable && (
                  <Button
                    variant="outline"
                    size="sm"
                    title="Route through the shared AI Bridge — staged changeset, diff preview, 1-click undo"
                    onClick={() => {
                      const task = request.task as string as AiTaskType;
                      openBridge(
                        task,
                        request.task === 'notes-organize'
                          ? 'Organize my notes & vocab groups'
                          : `Generate a lesson from ${request.sourceLabel}`,
                        request.task === 'note-lesson' ? { source: request.source, sourceLabel: request.sourceLabel } : undefined,
                      );
                      onClose();
                    }}
                  >
                    <Sparkles size={13} /> Open in shared AI Bridge
                  </Button>
                )}
              </div>
              <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
                Paste it into any ChatGPT / Claude / Gemini web chat, then return here with the JSON reply.
              </p>
            </div>
          )}

          {step === 2 && (
            <div>
              <SectionLabel>Paste the AI chat&apos;s JSON reply</SectionLabel>
              <textarea
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                placeholder='{"…"} — the raw JSON object the model answered with'
                className="mt-2 h-64 w-full resize-none rounded-card border border-hairline bg-inspector p-3 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-strong"
                aria-label="AI JSON output"
              />
              {issues.length > 0 && (
                <div className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2.5 text-[12px] text-cinnabar">
                  {issues.slice(0, 8).map((i, idx) => (
                    <div key={idx}>• {i}</div>
                  ))}
                </div>
              )}
              <div className="mt-3 flex items-center gap-2">
                <Button variant="primary" size="sm" disabled={busy || !pasted.trim()} onClick={() => void validatePasted()}>
                  <ClipboardPaste size={13} /> Validate &amp; continue
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setStep(1)}>
                  ← Back to prompt
                </Button>
              </div>
            </div>
          )}

          {step === 3 && request.task === 'notes-organize' && (
            <div>
              <SectionLabel>Organization proposal — nothing applied yet</SectionLabel>
              {report ? (
                <div className="mt-2 rounded-card border border-jade/40 bg-jade-soft/40 p-3">
                  <p className="text-[13px] font-semibold text-ink">Applied (additive only)</p>
                  <ul className="mt-1.5 space-y-0.5 font-mono text-[11px] text-ink-2">
                    <li className="text-jade">+ {report.createdGroups.length} group(s) created: {report.createdGroups.join('、') || '—'}</li>
                    <li className="text-jade">+ {report.updatedGroups.length} group(s) extended: {report.updatedGroups.join('、') || '—'}</li>
                    <li className="text-jade">+ {report.addedItems} item(s) added</li>
                    <li className="text-jade">+ {report.enrichedNotes.length} note(s) enriched: {report.enrichedNotes.join('、') || '—'}</li>
                    {report.createdSections.length > 0 && <li>+ section(s) created: {report.createdSections.join('、')}</li>}
                    {report.skipped.length > 0 && (
                      <li className="text-ochre">skipped: {report.skipped.slice(0, 4).join(' | ')}</li>
                    )}
                  </ul>
                  <div className="mt-2 flex gap-2">
                    <Button variant="primary" size="sm" onClick={onClose}>
                      Done
                    </Button>
                  </div>
                </div>
              ) : preview ? (
                <div className="mt-2 rounded-card border border-ochre/50 bg-ochre-soft p-3">
                  <p className="text-[13px] font-semibold text-ink">
                    {preview.groups} group(s) · {preview.items} items · {preview.enrichments} note enrichment(s)
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-ink-2">
                    Applying creates/extends groups and appends markdown to matching notes — existing items are never removed.
                  </p>
                  {issues.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {issues.slice(0, 6).map((i, idx) => (
                        <li key={idx} className="font-mono text-[11px] text-cinnabar">{i}</li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button variant="primary" size="sm" disabled={busy} onClick={() => void applyOrganize()}>
                      <Check size={13} /> Apply organization
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
                      ← Edit the pasted JSON
                    </Button>
                  </div>
                </div>
              ) : (
                <p className="mt-2 text-[12px] text-ink-3">Validating…</p>
              )}
            </div>
          )}

          {step === 3 && request.task === 'note-lesson' && (
            <div>
              <SectionLabel>Lesson import — validated against the app-wide lesson schema</SectionLabel>
              {lessonDone ? (
                <div className="mt-2 rounded-card border border-jade/40 bg-jade-soft/40 p-3">
                  <p className="text-[13px] font-semibold text-ink">
                    Lesson stored via the catalogue path (dedupe-checked, history recorded).
                  </p>
                  {lessonDone.warnings.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5">
                      {lessonDone.warnings.slice(0, 4).map((w, i) => (
                        <li key={i} className="font-mono text-[11px] text-ochre">{w}</li>
                      ))}
                    </ul>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button variant="primary" size="sm" onClick={() => router.push(`/learn/${encodeURIComponent(lessonDone.lessonId)}`)}>
                      Open the runner →
                    </Button>
                    <Button variant="ghost" size="sm" onClick={onClose}>
                      Stay here
                    </Button>
                  </div>
                </div>
              ) : lessonPreview ? (
                <div className="mt-2 rounded-card border border-ochre/50 bg-ochre-soft p-3">
                  <p className="text-[13px] font-semibold text-ink">
                    “{lessonPreview.lesson.title}” — validated, NOT stored yet
                  </p>
                  <p className="mt-1 font-mono text-[11px] text-ink-2">
                    {lessonPreview.lesson.level} · {lessonPreview.lesson.targetVocab.length} targets ·{' '}
                    {lessonPreview.lesson.blocks.length} blocks ({[...new Set(lessonPreview.lesson.blocks.map((b) => b.type))].join(', ')})
                  </p>
                  {lessonPreview.lesson.targetVocab.length > 0 && (
                    <p className="mt-1 font-hanzi text-[14px] leading-relaxed text-ink">
                      {lessonPreview.lesson.targetVocab.map((v) => v.word).join('、')}
                    </p>
                  )}
                  {lessonPreview.warnings.length > 0 && (
                    <ul className="mt-1.5 space-y-0.5">
                      {lessonPreview.warnings.slice(0, 4).map((w, i) => (
                        <li key={i} className="font-mono text-[11px] text-ochre">{w}</li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-1.5 text-[11px] leading-relaxed text-ink-2">
                    Storing goes through storeAiLesson — the same path the AI Lesson Studio uses (duplicate check, generation
                    history, LessonGenerated event).
                  </p>
                  {duplicate && (
                    <div className="mt-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-2">
                      <p className="text-[12px] font-semibold text-cinnabar">Potential duplicate — not stored yet</p>
                      <ul className="mt-1 space-y-0.5">
                        {duplicate.slice(0, 3).map((d, i) => (
                          <li key={i} className="font-mono text-[11px] text-ink-2">{d}</li>
                        ))}
                      </ul>
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <Button variant="primary" size="sm" disabled={busy} onClick={() => void applyLesson(true)}>
                          Store anyway
                        </Button>
                        <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
                          ← Back
                        </Button>
                      </div>
                    </div>
                  )}
                  {issues.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {issues.slice(0, 8).map((i, idx) => (
                        <li key={idx} className="font-mono text-[11px] text-cinnabar">{i}</li>
                      ))}
                    </ul>
                  )}
                  {!duplicate && issues.length === 0 && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <Button variant="primary" size="sm" disabled={busy} onClick={() => void applyLesson(false)}>
                        <Check size={13} /> Store lesson
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setStep(2)}>
                        ← Edit the pasted JSON
                      </Button>
                    </div>
                  )}
                </div>
              ) : (
                <p className="mt-2 text-[12px] text-ink-3">Validating…</p>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
