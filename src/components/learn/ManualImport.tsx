'use client';

/**
 * Mode 3 — Manual Import (WS-3 revamp). The zero-key fallback that ALWAYS
 * works: copy the AI handoff prompt (learner profile + last mistakes), paste
 * it into any free AI chat, then paste the answer back here.
 *
 * The paste area is a smart textarea: the JSON is extracted live (fenced /
 * prose-wrapped / trailing garbage all handled), validated instantly against
 * the lesson schema with FRIENDLY fix hints, and a "Copy Fix-JSON Prompt"
 * button asks the external AI to repair a rejected reply. A compact live
 * preview (real components) shows exactly what will be saved; saving goes
 * through the ONE shared save path (saveLessonArtifact, source
 * 'manual-import'), with dual buttons: "Save & Open Lesson" (opens the
 * runner) and "Save to Library" (stays here + toast).
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ClipboardCopy, TriangleAlert, Import, Check, BookOpen } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { lookupWord } from '@/lib/dictionary/dictionary';
import { buildHandoffFromState } from '@/lib/ai/handoff';
import { saveLessonArtifact, validateLessonArtifactAny, extractJsonCandidate, friendlyIssues, buildFixJsonPrompt } from '@/lib/lessons/save';
import { validateLessonArtifact, validateLesson } from '@/lib/lessons/schema';
import { LessonVisualPreview } from '@/components/learn/AiStudio';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/controls';
import { StatChip, useToast, copyText } from '@/components/learn/toast';
import type { AttemptRow, LessonRow } from '@/lib/domain/types';

export function ManualImport() {
  const router = useRouter();
  const toast = useToast();
  const [pasted, setPasted] = React.useState('');
  const [copying, setCopying] = React.useState(false);
  const [copyingFix, setCopyingFix] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saveIssues, setSaveIssues] = React.useState<string[]>([]);

  const mistakes = useLiveQuery(
    async () => {
      const rows = await db.attempts.orderBy('ts').reverse().limit(300).toArray();
      return rows.filter((a) => !a.correct).slice(0, 8) as AttemptRow[];
    },
    [],
    [] as AttemptRow[],
  );

  // ---------------------------------------------------------------- extraction
  const extracted = React.useMemo(() => (pasted.trim() ? extractJsonCandidate(pasted) : null), [pasted]);
  const verdict = React.useMemo(() => (extracted ? validateLessonArtifactAny(extracted.json) : null), [extracted]);
  const issues = React.useMemo(
    () => (verdict && !verdict.ok ? friendlyIssues(verdict.issues) : ([] as string[])),
    [verdict],
  );

  // the read-only preview draft — DERIVED, not state (the studio owns editing);
  // timestamps are irrelevant here — saveLessonArtifact assigns fresh ones
  const draft = React.useMemo<LessonRow | null>(() => {
    if (!verdict?.ok) return null;
    const l = verdict.lesson;
    return {
      ...l,
      id: 'draft',
      kind: l.kind ?? 'standalone',
    } as unknown as LessonRow;
  }, [verdict]);

  // semantic warnings (dictionary-backed, non-blocking) — the honest legacy check
  const [semanticWarnings, setSemanticWarnings] = React.useState<string[]>([]);
  React.useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await validateLesson(draft, { dictionaryHas: async (w) => Boolean(await lookupWord(w)) });
        if (alive) {
          setSemanticWarnings(res.semanticIssues.filter((i) => i.severity !== 'error').map((i) => i.message));
        }
      } catch {
        if (alive) setSemanticWarnings([]);
      }
    })();
    return () => {
      alive = false;
    };
  }, [draft]);

  // ------------------------------------------------------------------ actions

  async function copyHandoffPrompt() {
    setCopying(true);
    try {
      const errors = mistakes.slice(0, 8).map((a) => ({
        prompt: a.exerciseId ? `${a.kind} · ${a.exerciseId}` : `${a.kind} · ${a.dimension}`,
        response: a.response || '(blank)',
        expected: a.expected || '—',
      }));
      // F1 contract: sessionKind 'lesson', the last 8 wrong attempts, no fixed
      // targets — the AI proposes targets from the embedded learner profile.
      const prompt = await buildHandoffFromState({
        sessionKind: 'lesson',
        errors,
        targets: [],
      });
      const ok = await copyText(prompt);
      toast(
        ok
          ? 'Handoff prompt copied — paste into a fresh AI chat, then paste the answer below.'
          : 'Clipboard blocked — select the prompt text manually instead.',
        ok ? 'jade' : 'cinnabar',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Could not build the handoff prompt.', 'cinnabar');
    } finally {
      setCopying(false);
    }
  }

  const fixPrompt = React.useMemo(
    () => (issues.length ? buildFixJsonPrompt('lesson', issues, pasted) : null),
    [issues, pasted],
  );

  async function copyFixPrompt() {
    if (!fixPrompt) return;
    setCopyingFix(true);
    const ok = await copyText(fixPrompt);
    toast(
      ok
        ? 'Fix-JSON prompt copied — send it to the same AI chat, then paste the repaired JSON back here.'
        : 'Clipboard blocked — copy the repair prompt manually.',
      ok ? 'jade' : 'cinnabar',
    );
    setCopyingFix(false);
  }

  /** The ONE shared save path — `open` navigates to the runner. */
  async function saveLesson(destination: 'open' | 'library') {
    if (!draft || !extracted) return;
    setSaving(true);
    setSaveIssues([]);
    try {
      const out = await saveLessonArtifact(draft, 'manual');
      if (!out.ok) {
        setSaveIssues(friendlyIssues(out.issues));
        toast('Could not save — the answer did not match the lesson schema. Fix it and retry below.', 'cinnabar');
        return;
      }
      if (destination === 'open') {
        toast('Lesson imported — opening the runner.', 'jade');
        router.push(`/learn/${encodeURIComponent(out.id)}`);
      } else {
        toast(
          `Lesson "${out.lesson.title}" saved to your library — newest row of the Lesson library (Offline Curriculum tab), marked "just saved".`,
          'jade',
        );
      }
    } catch (e) {
      toast(
        `Could not save — ${e instanceof Error ? e.message : 'the local database write failed.'} Nothing was stored; the preview is preserved.`,
        'cinnabar',
      );
    } finally {
      setSaving(false);
    }
  }

  // ------------------------------------------------------------------- render

  return (
    <div className="space-y-6">
      {/* step 1 — copy the handoff prompt */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="mi-copy">
        <h2 id="mi-copy" className="text-[15px] font-semibold text-ink">
          Copy the AI handoff prompt
        </h2>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
          Paste it into any free AI chat — it carries your learner profile and the last {Math.min(8, mistakes.length)} recorded
          mistakes — then paste the answer below. Zero keys, zero cost, always available.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="primary" size="sm" disabled={copying} onClick={copyHandoffPrompt}>
            <ClipboardCopy size={14} /> {copying ? 'Building…' : 'Copy AI Handoff Prompt'}
          </Button>
          <StatChip label="mistakes carried" value={mistakes.length} tone="cinnabar" />
          <StatChip label="targets" value="AI-chosen" tone="indigo" />
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
          The exported prompt embeds the strict JSON lesson schema — the AI&apos;s answer must conform before import
          mutates anything.
        </p>
      </section>

      {/* step 2 — paste the answer (smart textarea) */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="mi-paste">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="mi-paste" className="text-[15px] font-semibold text-ink">Paste the AI answer</h2>
          {pasted.trim() ? (
            <StatChip
              label={extracted ? 'JSON extracted' : 'no JSON found'}
              value={extracted ? `${extracted.raw.length} chars` : 'keep pasting'}
              tone={extracted ? 'jade' : 'ochre'}
            />
          ) : null}
        </div>
        <Textarea
          value={pasted}
          onChange={(e) => setPasted(e.target.value)}
          rows={10}
          placeholder='Paste the full AI chat answer here — prose, ```json fences and trailing remarks are fine; the JSON object is extracted automatically.'
          className="mt-3 font-mono text-[12px]"
        />
        <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
          The paste area validates LIVE: the moment a complete JSON object appears, it is checked against the lesson schema — no button press
          needed.
        </p>

        {pasted.trim() && !extracted ? (
          <div className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft p-3 text-[12px] leading-relaxed text-ochre" role="alert">
            No JSON object found yet — paste the reply that contains the JSON (or its ```json fenced block).
          </div>
        ) : null}

        {extracted && verdict?.ok ? (
          <div className="mt-3 rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-[12px] text-jade" role="status">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Check size={13} /> Valid lesson — preview it below before saving.
            </span>
          </div>
        ) : null}

        {issues.length ? (
          <div className="mt-3 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
            <div className="flex items-center gap-2">
              <TriangleAlert size={14} className="shrink-0 text-cinnabar" />
              <p className="text-[13px] font-semibold text-cinnabar">
                Import would fail — the answer does not match the lesson schema ({issues.length} issue{issues.length === 1 ? '' : 's'})
              </p>
            </div>
            <ul className="mt-1.5 space-y-1">
              {issues.slice(0, 10).map((iss, i) => (
                <li key={i} className="font-mono text-[11px] leading-relaxed text-cinnabar">
                  {iss}
                </li>
              ))}
            </ul>
            <div className="mt-2.5 flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" disabled={copyingFix || !fixPrompt} onClick={copyFixPrompt}>
                <ClipboardCopy size={13} /> {copyingFix ? 'Copying…' : 'Copy Fix-JSON Prompt'}
              </Button>
              <span className="text-[11px] text-ink-3">Send it back to the same AI chat — it asks for the repaired JSON against the exact contract.</span>
            </div>
          </div>
        ) : null}

        {semanticWarnings.length && draft ? (
          <details className="mt-3 rounded-card border border-ochre/40 bg-ochre-soft p-3">
            <summary className="cursor-pointer text-[12px] text-ochre">
              {semanticWarnings.length} semantic warning(s) — non-blocking, review before saving
            </summary>
            <ul className="mt-1 list-disc pl-4">
              {semanticWarnings.slice(0, 8).map((w, i) => (
                <li key={i} className="text-[11px] leading-relaxed text-ink-2">{w}</li>
              ))}
            </ul>
          </details>
        ) : null}

        {saveIssues.length ? (
          <div className="mt-3 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
            <p className="text-[12px] font-semibold text-cinnabar">Save was rejected — fix these before retrying:</p>
            <ul className="mt-1 list-disc pl-4">
              {saveIssues.slice(0, 8).map((i, idx) => (
                <li key={idx} className="font-mono text-[10px] text-cinnabar">{i}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {/* live preview + dual save */}
      {draft ? (
        <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="mi-preview">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="mi-preview" className="text-[15px] font-semibold text-ink">Preview — exactly what will be saved</h2>
            <StatChip label="source" value="manual-import" tone="indigo" />
          </div>
          <div className="mt-4">
            <LessonVisualPreview lesson={draft} />
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="md" disabled={saving} onClick={() => void saveLesson('open')}>
              <Import size={14} /> {saving ? 'Saving…' : 'Save & Open Lesson'}
            </Button>
            <Button variant="outline" size="md" disabled={saving} onClick={() => void saveLesson('library')}>
              <BookOpen size={14} /> Save to Library
            </Button>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
            “Save &amp; Open” stores the lesson through the shared save path (fresh id, schema-validated, blocks normalized) and opens the runner
            immediately. “Save to Library” stays on this page — the lesson appears as the newest row of the Lesson library with a “just saved”
            chip.
          </p>
        </section>
      ) : null}
    </div>
  );
}
