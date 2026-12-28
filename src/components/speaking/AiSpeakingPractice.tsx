'use client';

/**
 * AiSpeakingPractice — Studio C of the Speaking & Tone Studio (refinement §4).
 *
 * A REAL AI-assisted speaking workflow, wired into the existing aibridge:
 *  - Generates one structured drill (prompt / model sentence / pinyin /
 *    translation / vocabulary notes / tone focus / follow-ups) from the
 *    learner's level, target vocabulary, grammar and weaknesses — via
 *    /api/ai/task (Mode B) when a key exists, or the manual copy-out paste-back
 *    path when it does not. Both validate against the SAME Zod schema.
 *  - Structured editor: the generated content is EDITABLE (Edit → structured
 *    fields with live validation, issues listed next to the offending field),
 *    plus Regenerate / Copy / Save / Discard / Retry. The pristine AI output
 *    (`original`) is preserved separately from user edits.
 *  - Practice: replay reference audio (TTS), record an answer (mic permission
 *    gate with actionable recovery), optional ASR transcript diff, pitch
 *    coaching cue from the local F0 pipeline, and a manual self-assessment
 *    fallback that writes a real attempts row — never a fake AI score.
 *  - Lesson connection: accepts lesson targets so generated drills use the
 *    SAME vocabulary/grammar/learner context as the lesson.
 */
import * as React from 'react';
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { compileManualPrompt } from '@/lib/aibridge/bridge';
import { validateSpeakingPractice, extractJsonFromText, type SpeakingPractice } from '@/lib/speech/practice';
import { speakingPracticeSchema } from '@/lib/speech/practice';
import { coachingCue } from '@/lib/audio/f0';
import { asrProviders } from '@/lib/providers/registry';
import type { ProviderStatus } from '@/lib/providers/registry';
import { pinyinForText } from '@/lib/pinyin/pinyin';
import type { SpeakingExerciseRow } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Input, Textarea, SectionLabel } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { Toast } from '@/components/hwshared/bits';
import { copyText } from '@/components/learn/toast';
import { useAsyncAction } from '@/components/ui/useAsyncAction';
import { useSpeakingRecorder, micDeniedRecoveryHint, type RecordingResult } from './useSpeakingRecorder';
import { Mic, Square, MicOff, Wand2, Pencil, Check, X, Copy, Save, Trash2, RotateCw, Volume2, ClipboardPaste, RefreshCw } from 'lucide-react';

type GenState =
  | { kind: 'idle' }
  | { kind: 'generating' }
  | { kind: 'no-key' }
  | { kind: 'api-error'; message: string }
  | { kind: 'schema-error'; issues: string[] }
  | { kind: 'manual-paste' }
  | { kind: 'ready' };

type LessonLink = {
  lessonId: string;
  title: string;
  words: string[];
  grammar: string[];
};

/** Tone numbers from pinyin text (5 = neutral/unknown) for the coach cue. */
function tonesFromPinyin(pinyin: string): number[] {
  return pinyin
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => {
      const d = s.match(/(\d)$/)?.[1];
      if (!d) return 5;
      const n = Number(d);
      return n === 0 ? 5 : n;
    });
}

/** Char-level diff between the model sentence and what the ASR heard. */
function CharDiff({ target, said }: { target: string; said: string }) {
  const tgt = Array.from(target.replace(/[，。？！、]/g, ''));
  const sd = Array.from((said ?? '').replace(/[，。？！、]/g, ''));
  const n = Math.max(tgt.length, sd.length);
  const cells: { ch: string; ok: boolean; extra?: boolean }[] = [];
  for (let i = 0; i < n; i++) {
    const t = tgt[i];
    const s = sd[i];
    if (t && s) cells.push({ ch: s, ok: t === s });
    else if (t) cells.push({ ch: t, ok: false, extra: false });
    else if (s) cells.push({ ch: s, ok: false, extra: true });
  }
  return (
    <div className="flex flex-wrap gap-1 font-hanzi text-lg" aria-label="Character-level comparison of what you said versus the model sentence">
      {cells.map((c, i) => (
        <span
          key={i}
          className={c.ok ? 'text-jade' : c.extra ? 'text-ink-3 line-through' : 'text-cinnabar'}
          title={c.ok ? 'correct' : c.extra ? 'extra (not in the model sentence)' : 'said something different'}
        >
          {c.ch}
        </span>
      ))}
    </div>
  );
}

/** A compact Chao contour readout (learner F0 levels as a sparkline). */
function F0Spark({ levels }: { levels: { t: number; level: number }[] }) {
  if (!levels.length) return null;
  const n = Math.min(levels.length, 120);
  const step = levels.length / n;
  const pts = levels
    .filter((_, i) => i % Math.max(1, Math.floor(step)) === 0)
    .slice(0, n)
    .map((p, i, arr) => `${(i / Math.max(1, arr.length - 1)) * 260},${40 - (p.level - 1) * 8}`)
    .join(' ');
  return (
    <svg viewBox="0 0 260 40" className="h-10 w-full max-w-[320px]" role="img" aria-label="Your pitch contour (Chao scale, 1 low to 5 high)">
      <g stroke="var(--hairline)" strokeWidth={0.5}>
        <line x1={0} y1={8} x2={260} y2={8} />
        <line x1={0} y1={16} x2={260} y2={16} />
        <line x1={0} y1={24} x2={260} y2={24} />
        <line x1={0} y1={32} x2={260} y2={32} />
      </g>
      <polyline points={pts} fill="none" stroke="var(--ink)" strokeWidth={1.5} />
    </svg>
  );
}

export function AiSpeakingPractice({ lessonLink }: { lessonLink?: LessonLink | null }) {
  const [gen, setGen] = React.useState<GenState>({ kind: 'idle' });
  const [exercise, setExercise] = React.useState<SpeakingPractice | null>(null);
  const [original, setOriginal] = React.useState<SpeakingPractice | null>(null);
  const [focus, setFocus] = React.useState('');
  const [pasted, setPasted] = React.useState('');
  const [manualPrompt, setManualPrompt] = React.useState<string | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState<SpeakingPractice | null>(null);
  const [toast, setToast] = React.useState<string | null>(null);
  const [asrStatus, setAsrStatus] = React.useState<ProviderStatus | null>(null);
  const [transcript, setTranscript] = React.useState<string | null>(null);
  const [asrRunning, setAsrRunning] = React.useState(false);
  const [asrError, setAsrError] = React.useState<string | null>(null);
  const [selfRating, setSelfRating] = React.useState<number | null>(null);
  const [recorded, setRecorded] = React.useState<RecordingResult | null>(null);
  const [savedCount, setSavedCount] = React.useState<number | null>(null);
  // failed self-assessment write: surfaced inline with a Retry — never a silent `void` path
  const [selfSaveError, setSelfSaveError] = React.useState<{ rating: number; message: string } | null>(null);
  const asrObjRef = React.useRef<{ stop: () => void } | null>(null);

  // provider capability + saved drill count
  React.useEffect(() => {
    setAsrStatus(asrProviders()[0] ?? null);
    db.speakingExercises
      .count()
      .then(setSavedCount)
      .catch(() => setSavedCount(null));
  }, []);

  const showToast = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 3500);
  };

  // ---------------------------------------------------------------- save
  // useAsyncAction guards the DB write: busy disables the buttons (no
  // double-put), and a rejection lands in saveError — rendered inline with
  // Retry below. Never a silent `void saveExercise()` failure.
  const {
    run: runSave,
    busy: saveBusy,
    error: saveError,
    reset: resetSave,
  } = useAsyncAction(
    async () => {
      if (!exercise) return;
      const row: SpeakingExerciseRow = {
        ...exercise,
        lessonId: lessonLink?.lessonId,
        originalJson: original,
        ...(exercise !== original ? { editedAt: Date.now() } : {}),
      };
      await db.speakingExercises.put(row);
      setSavedCount((c) => (c ?? 0) + 1);
      showToast('Saved to the local speaking library (never uploaded).');
    },
    { message: 'Saving to the local speaking library failed' },
  );

  // ---------------------------------------------------------------- generate
  const contextPacket = React.useMemo(() => {
    const packet: Record<string, unknown> = {
      version: 2,
      focus: focus || undefined,
    };
    if (lessonLink) {
      packet.grammarTargets = lessonLink.grammar.length ? lessonLink.grammar : undefined;
      packet.knownVocab = lessonLink.words.slice(0, 60).map((w) => ({ word: w }));
      packet.focus = `Speaking drill anchored to lesson "${lessonLink.title}" — use its target vocabulary and grammar`;
    }
    return packet as never;
  }, [focus, lessonLink]);

  const generate = React.useCallback(async () => {
    setGen({ kind: 'generating' });
    setTranscript(null);
    setRecorded(null);
    setSelfRating(null);
    setSelfSaveError(null);
    resetSave();
    setEditing(false);
    try {
      const res = await fetch('/api/ai/task', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          task: 'speaking-practice',
          contextPacket,
          params: { ...(focus ? { focus } : {}), ...(lessonLink ? { lessonTitle: lessonLink.title } : {}) },
        }),
      });
      if (res.status === 503) {
        setGen({ kind: 'no-key' });
        return;
      }
      const body = (await res.json()) as { artifact?: unknown; error?: string; message?: string };
      if (!res.ok || !body.artifact) {
        setGen({ kind: 'api-error', message: body.message ?? body.error ?? `request failed (${res.status})` });
        return;
      }
      const validated = validateSpeakingPractice(body.artifact);
      if (!validated.ok) {
        setGen({ kind: 'schema-error', issues: validated.issues });
        return;
      }
      setExercise(validated.data!);
      setOriginal(validated.data!);
      setGen({ kind: 'ready' });
    } catch (err) {
      setGen({ kind: 'api-error', message: err instanceof Error ? err.message : String(err) });
    }
  }, [contextPacket, focus, lessonLink, resetSave]);

  // ------------------------------------------------- manual path (zero keys)
  const startManual = React.useCallback(() => {
    const prompt = compileManualPrompt({
      task: 'speaking-practice',
      intent: 'Generate one short structured speaking-practice exercise',
      context: contextPacket,
      params: focus ? { focus } : undefined,
    });
    setManualPrompt(prompt.prompt);
    setGen({ kind: 'manual-paste' });
  }, [contextPacket, focus]);

  const importManual = React.useCallback(() => {
    const parsed = extractJsonFromText(pasted);
    if (!parsed) {
      setGen({ kind: 'schema-error', issues: ['(root): no JSON object found in the pasted text'] });
      return;
    }
    const forced = { ...(parsed as object), source: 'manual', createdAt: Date.now() };
    const validated = validateSpeakingPractice(forced);
    if (!validated.ok) {
      setGen({ kind: 'schema-error', issues: validated.issues });
      return;
    }
    setExercise(validated.data!);
    setOriginal(validated.data!);
    setPasted('');
    setGen({ kind: 'ready' });
  }, [pasted]);

  // ---------------------------------------------------------------- editing
  const beginEdit = React.useCallback(() => {
    if (!exercise) return;
    setDraft(structuredClone(exercise));
    setEditing(true);
  }, [exercise]);

  const draftIssues = React.useMemo(() => {
    if (!editing || !draft) return [];
    const res = speakingPracticeSchema.safeParse(draft);
    return res.success ? [] : res.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`);
  }, [editing, draft]);

  const issueFor = (field: string) => draftIssues.filter((i) => i.startsWith(`${field}:`));

  const saveEdit = React.useCallback(() => {
    if (!draft || draftIssues.length) return;
    setExercise(draft);
    setEditing(false);
    showToast('Edits applied — the original AI output stays available under “Show original”.');
  }, [draft, draftIssues]);

  const discard = React.useCallback(() => {
    setExercise(null);
    setOriginal(null);
    setGen({ kind: 'idle' });
    setTranscript(null);
    setRecorded(null);
    setSelfRating(null);
    setSelfSaveError(null);
    resetSave();
    setPasted('');
    setManualPrompt(null);
  }, [resetSave]);

  const copy = React.useCallback(() => {
    if (!exercise) return;
    // honest clipboard: only claim success when the write actually happened
    void copyText(JSON.stringify(exercise, null, 2)).then((ok) => {
      showToast(
        ok
          ? 'Copied the exercise JSON.'
          : 'Copy failed — the clipboard is unavailable in this context. Select and copy the JSON manually from the editor.',
      );
    });
  }, [exercise, showToast]);

  // ---------------------------------------------------------------- practice
  const onRecording = React.useCallback((r: RecordingResult) => {
    setRecorded(r);
  }, []);
  const { recState, start, stop, mic } = useSpeakingRecorder(onRecording);

  const tones = React.useMemo(() => tonesFromPinyin(exercise?.pinyin ?? ''), [exercise]);
  const coachCue = React.useMemo(
    () => (recorded?.levels.length ? coachingCue(recorded.levels, tones) : null),
    [recorded, tones],
  );

  const transcribe = React.useCallback(() => {
    if (asrRunning || !exercise) return;
    type SRCtor = new (options?: object) => {
      lang: string;
      interimResults: boolean;
      maxAlternatives: number;
      start: () => void;
      stop: () => void;
      onresult: ((ev: unknown) => void) | null;
      onerror: ((ev: unknown) => void) | null;
      onend: (() => void) | null;
    };
    const w = window as unknown as Record<string, SRCtor | undefined>;
    const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!ctor) {
      setAsrError('This browser does not expose SpeechRecognition.');
      return;
    }
    const r = new ctor();
    r.lang = 'zh-CN';
    r.interimResults = false;
    r.maxAlternatives = 1;
    r.onresult = (ev) => {
      const item = (ev as unknown as { results?: Array<Array<{ transcript?: string }>> }).results?.[0]?.[0];
      setTranscript(item?.transcript ?? '');
    };
    r.onerror = (ev) => {
      const e = ev as unknown as { error?: string };
      setAsrError(e?.error ? `Recognition error: ${e.error}` : 'Recognition error');
    };
    r.onend = () => setAsrRunning(false);
    asrObjRef.current = r;
    setAsrError(null);
    setAsrRunning(true);
    r.start();
  }, [asrRunning, exercise]);

  const rateSelf = React.useCallback(
    async (rating: number) => {
      if (!exercise) return;
      // persist FIRST — the "Recorded" state only appears after a real write
      try {
        await db.attempts.put({
          id: ulid(),
          ts: Date.now(),
          lessonId: lessonLink?.lessonId,
          dimension: exercise.dimension,
          kind: 'speaking-practice',
          correct: rating >= 3,
          response: recorded
            ? `self r${rating}/4 · ${recorded.durationMs}ms${transcript ? ` · heard: ${transcript.slice(0, 40)}` : ''}`
            : `self r${rating}/4`,
          expected: exercise.chinese,
        });
      } catch (err) {
        // no recorded state — just the real error + Retry for the SAME chosen rating
        setSelfRating(null);
        setSelfSaveError({ rating, message: err instanceof Error ? err.message : String(err) });
        return;
      }
      setSelfSaveError(null);
      setSelfRating(rating);
    },
    [exercise, lessonLink, recorded, transcript],
  );

  // ------------------------------------------------------------------ render
  const busy = gen.kind === 'generating';

  return (
    <div className="flex flex-col gap-4">
      {toast ? <Toast message={toast} onDismiss={() => setToast(null)} /> : null}

      {/* ---------------- header / generator ---------------- */}
      <section className="rounded-card border border-hairline bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <SectionLabel>AI Speaking Practice {lessonLink ? '· anchored to lesson' : ''}</SectionLabel>
          <span className="font-mono text-[10px] text-ink-3">
            {savedCount === null ? '…' : `${savedCount} saved drill${savedCount === 1 ? '' : 's'} (local only)`}
          </span>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-ink-2">
          Generate a short spoken drill from your level, vocabulary and weaknesses — then practise aloud: replay the model, record your
          answer, and get transcript diff + pitch coaching. Offline? The manual paste-back path works with zero API keys.
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input
            value={focus}
            onChange={(e) => setFocus(e.target.value)}
            placeholder="Optional focus — e.g. weekend plans, tone 3 before tone 4, phone calls"
            aria-label="Optional focus for the generated drill"
            className="min-w-52 flex-1"
          />
          <Button size="sm" variant="subtle" onClick={() => void generate()} disabled={busy}>
            {busy ? <RefreshCw size={13} className="animate-spin" /> : <Wand2 size={13} />}
            {exercise ? 'New exercise' : 'Generate exercise'}
          </Button>
          <Button size="sm" variant="outline" onClick={startManual} title="Zero-key manual path: copy the generation prompt, paste the AI reply">
            <ClipboardPaste size={13} /> Manual / offline
          </Button>
          {exercise ? (
            <>
              <Button size="sm" variant="outline" onClick={() => void generate()} disabled={busy} title="Discard this drill and generate a different one">
                <RotateCw size={13} /> Regenerate
              </Button>
              <Button size="sm" variant="ghost" onClick={discard} title="Discard the current drill">
                <Trash2 size={13} /> Discard
              </Button>
            </>
          ) : null}
        </div>

        {lessonLink ? (
          <p className="mt-2 text-[11px] text-ink-3">
            Lesson anchor: <strong>{lessonLink.title}</strong> — targets {lessonLink.words.slice(0, 8).join('、')}
            {lessonLink.grammar.length ? ` · grammar: ${lessonLink.grammar.join('、')}` : ''}
          </p>
        ) : null}

        {/* generation states — each distinct and actionable */}
        {gen.kind === 'generating' ? (
          <p className="mt-2 text-xs text-ink-3" role="status">
            Generating the drill…
          </p>
        ) : null}
        {gen.kind === 'no-key' ? (
          <EmptyStateCard
            title="No AI provider key configured"
            className="mt-2"
            actions={
              <Button size="xs" variant="subtle" onClick={startManual}>
                <ClipboardPaste size={12} /> Use the manual path
              </Button>
            }
          >
            Direct generation needs OPENAI_API_KEY (or HANZI_LAB_AI_KEY) on the server. You can still generate drills the manual way: copy the
            prompt to any web chat and paste the JSON back.
          </EmptyStateCard>
        ) : null}
        {gen.kind === 'api-error' ? (
          <div className="mt-2 rounded-card border border-hairline bg-rail px-3 py-2 text-xs text-cinnabar">
            Provider error: {gen.message}
            <div className="mt-1">
              <Button size="xs" variant="outline" onClick={() => void generate()}>
                Retry request
              </Button>{' '}
              <Button size="xs" variant="ghost" onClick={startManual}>
                Use manual path instead
              </Button>
            </div>
          </div>
        ) : null}
        {gen.kind === 'schema-error' ? (
          <div className="mt-2 rounded-card border border-dashed border-cinnabar/70 bg-surface px-3 py-2 text-xs">
            <p className="font-medium text-cinnabar">The AI output did not validate against the speaking-practice schema:</p>
            <ul className="mt-1 list-disc pl-4 text-ink-2">
              {gen.issues.slice(0, 8).map((i) => (
                <li key={i} className="font-mono text-[10px]">
                  {i}
                </li>
              ))}
            </ul>
            <div className="mt-1">
              <Button size="xs" variant="outline" onClick={() => void generate()}>
                Regenerate
              </Button>{' '}
              <Button size="xs" variant="ghost" onClick={startManual}>
                Try the manual path
              </Button>
            </div>
          </div>
        ) : null}
        {gen.kind === 'manual-paste' && manualPrompt ? (
          <div className="mt-3 flex flex-col gap-2">
            <p className="text-[11px] text-ink-2">1. Copy this prompt to any web chat:</p>
            <pre className="max-h-40 overflow-auto rounded-card border border-hairline bg-rail p-2 font-mono text-[10px] leading-relaxed text-ink-2">
              {manualPrompt}
            </pre>
            <div>
              <Button
                size="xs"
                variant="outline"
                onClick={() =>
                  void copyText(manualPrompt).then((ok) =>
                    showToast(
                      ok
                        ? 'Prompt copied — paste it into any web chat.'
                        : 'Copy failed — the clipboard is unavailable. Select the prompt text above and copy it manually.',
                    ),
                  )
                }
              >
                <Copy size={12} /> Copy prompt
              </Button>
            </div>
            <p className="text-[11px] text-ink-2">2. Paste the JSON object from the reply:</p>
            <Textarea
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder='{"id": "spk_...", "schemaVersion": 1, …}'
              aria-label="Paste the AI-returned JSON here"
              rows={6}
              className="font-mono text-[11px]"
            />
            <div className="flex gap-2">
              <Button size="xs" variant="subtle" onClick={importManual} disabled={!pasted.trim()}>
                Validate &amp; load
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setGen({ kind: 'idle' })}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      {/* ---------------- the exercise ---------------- */}
      {exercise && !editing ? (
        <section className="rounded-card border border-hairline bg-surface p-4" aria-label="Generated speaking exercise">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <SectionLabel>{exercise.title}</SectionLabel>
              <p className="mt-0.5 font-mono text-[10px] text-ink-3">
                {exercise.level} · dimension {exercise.dimension} · {exercise.source}
                {original && exercise !== original ? ' (edited)' : ''}
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button size="xs" variant="outline" onClick={beginEdit} title="Edit the generated content in a structured editor">
                <Pencil size={12} /> Edit
              </Button>
              <Button size="xs" variant="outline" onClick={copy}>
                <Copy size={12} /> Copy
              </Button>
              <Button size="xs" variant="subtle" disabled={saveBusy} onClick={() => void runSave()} title="Save to the local speaking library">
                <Save size={12} /> Save
              </Button>
            </div>
          </div>

          {saveError ? (
            <div className="mt-2 rounded-card border border-hairline bg-rail px-3 py-2 text-xs text-cinnabar" role="alert">
              <p>Saving to the local speaking library failed — nothing was written.</p>
              <p className="mt-1 font-mono text-[10px]">{saveError}</p>
              <div className="mt-1">
                <Button size="xs" variant="outline" disabled={saveBusy} onClick={() => void runSave()}>
                  <RotateCw size={12} /> Retry save
                </Button>
              </div>
            </div>
          ) : null}

          <p className="mt-2 rounded-card bg-rail px-3 py-2 text-sm leading-relaxed text-ink">{exercise.prompt}</p>

          <div className="mt-3 flex flex-wrap items-center gap-3">
            <p className="font-hanzi text-2xl leading-snug text-ink">{exercise.chinese}</p>
            <SpeakerButton text={exercise.chinese} label="Replay the model sentence" />
          </div>
          <p className="mt-1 text-sm text-ink-2">{exercise.pinyin}</p>
          <p className="mt-0.5 text-xs text-ink-3">{exercise.translation}</p>

          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <div className="rounded-card border border-hairline bg-rail p-2.5">
              <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-ink-3">vocabulary notes</p>
              <ul className="flex flex-col gap-1 text-xs text-ink-2">
                {exercise.vocabularyNotes.map((n) => (
                  <li key={n.word}>
                    <span className="font-hanzi text-sm text-ink">{n.word}</span>
                    {n.pinyin ? <span className="text-ink-3"> {n.pinyin}</span> : null} — {n.meaning}
                    {n.note ? <span className="text-ink-3"> ({n.note})</span> : null}
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col gap-2">
              <div className="rounded-card border border-hairline bg-rail p-2.5">
                <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-ink-3">tone focus</p>
                <div className="flex flex-wrap gap-1">
                  {exercise.toneFocus.map((t) => (
                    <span key={t} className="rounded-full border border-jade/50 bg-jade-soft px-2 py-0.5 text-[11px] text-ink-2">
                      {t}
                    </span>
                  ))}
                </div>
                {exercise.grammarFocus?.length ? (
                  <p className="mt-1.5 text-[11px] text-ink-3">grammar: {exercise.grammarFocus.join('、')}</p>
                ) : null}
              </div>
              {exercise.followUps?.length ? (
                <div className="rounded-card border border-hairline bg-rail p-2.5">
                  <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-ink-3">follow-up prompts</p>
                  <ul className="flex flex-col gap-1 text-xs text-ink-2">
                    {exercise.followUps.map((f) => (
                      <li key={f.chinese}>
                        <span className="font-hanzi text-sm text-ink">{f.chinese}</span> <span className="text-ink-3">{f.pinyin}</span> — {f.translation}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>

          {original && exercise !== original ? (
            <details className="mt-3">
              <summary className="cursor-pointer text-[11px] text-ink-3">Show original AI output (preserved, pre-edit)</summary>
              <pre className="mt-1 max-h-48 overflow-auto rounded-card border border-hairline bg-rail p-2 font-mono text-[10px] leading-relaxed text-ink-2">
                {JSON.stringify(original, null, 2)}
              </pre>
            </details>
          ) : null}
        </section>
      ) : null}

      {/* ---------------- structured editor ---------------- */}
      {editing && draft ? (
        <section className="rounded-card border border-jade/40 bg-surface p-4" aria-label="Exercise editor">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionLabel>Edit generated content</SectionLabel>
            <div className="flex gap-1.5">
              <Button size="xs" variant="subtle" onClick={saveEdit} disabled={draftIssues.length > 0} title={draftIssues.length ? 'Fix the validation issues first' : 'Apply the edits'}>
                <Check size={12} /> Apply edits
              </Button>
              <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>
                <X size={12} /> Cancel (keeps content)
              </Button>
            </div>
          </div>
          <div className="mt-3 grid gap-2.5">
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              Title
              <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
              {issueFor('title').map((i) => (
                <span key={i} className="text-[10px] text-cinnabar">
                  {i}
                </span>
              ))}
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              Prompt (English instruction)
              <Textarea value={draft.prompt} onChange={(e) => setDraft({ ...draft, prompt: e.target.value })} rows={3} />
              {issueFor('prompt').map((i) => (
                <span key={i} className="text-[10px] text-cinnabar">
                  {i}
                </span>
              ))}
            </label>
            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-xs text-ink-2">
                Chinese sentence
                <Input value={draft.chinese} onChange={(e) => setDraft({ ...draft, chinese: e.target.value })} className="font-hanzi text-sm" />
                {issueFor('chinese').map((i) => (
                  <span key={i} className="text-[10px] text-cinnabar">
                    {i}
                  </span>
                ))}
              </label>
              <label className="flex flex-col gap-1 text-xs text-ink-2">
                Pinyin
                <Input value={draft.pinyin} onChange={(e) => setDraft({ ...draft, pinyin: e.target.value })} />
                {issueFor('pinyin').map((i) => (
                  <span key={i} className="text-[10px] text-cinnabar">
                    {i}
                  </span>
                ))}
              </label>
            </div>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              Translation
              <Input value={draft.translation} onChange={(e) => setDraft({ ...draft, translation: e.target.value })} />
              {issueFor('translation').map((i) => (
                <span key={i} className="text-[10px] text-cinnabar">
                  {i}
                </span>
              ))}
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              Tone focus (one per line)
              <Textarea
                value={draft.toneFocus.join('\n')}
                onChange={(e) => setDraft({ ...draft, toneFocus: e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })}
                rows={2}
              />
              {issueFor('toneFocus').map((i) => (
                <span key={i} className="text-[10px] text-cinnabar">
                  {i}
                </span>
              ))}
            </label>
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              Vocabulary notes (JSON array — word, pinyin?, meaning, note?)
              <Textarea
                value={JSON.stringify(draft.vocabularyNotes, null, 0)}
                onChange={(e) => {
                  try {
                    setDraft({ ...draft, vocabularyNotes: JSON.parse(e.target.value) });
                  } catch {
                    /* keep previous — issues render below */
                  }
                }}
                rows={3}
                className="font-mono text-[11px]"
              />
              {issueFor('vocabularyNotes').map((i) => (
                <span key={i} className="text-[10px] text-cinnabar">
                  {i}
                </span>
              ))}
            </label>
          </div>
        </section>
      ) : null}

      {/* ---------------- practice panel ---------------- */}
      {exercise ? (
        <section className="rounded-card border border-hairline bg-surface p-4" aria-label="Speaking practice panel">
          <SectionLabel>Practise aloud</SectionLabel>

          {/* mic permission gate — actionable in every state */}
          {mic.state !== 'granted' ? (
            <div className="mt-2 rounded-card border border-hairline bg-rail px-3 py-2.5 text-xs text-ink-2">
              {mic.state === 'unavailable' ? (
                <>
                  <p className="text-cinnabar">This browser/context does not expose getUserMedia — recording is unavailable.</p>
                  <p className="mt-1 text-ink-3">
                    You can still replay the model, read aloud, and self-assess below. For recording, use a modern browser over HTTPS (or localhost).
                  </p>
                </>
              ) : mic.state === 'denied' ? (
                <>
                  <p className="text-cinnabar">Microphone access was previously denied for this site.</p>
                  <p className="mt-1 leading-relaxed">{micDeniedRecoveryHint()}</p>
                  <div className="mt-1.5">
                    <Button size="xs" variant="outline" onClick={() => void mic.request()} disabled={mic.requesting}>
                      <Mic size={12} /> Try again
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <p>Recording needs microphone access — it stays on this device (offline-first; nothing is uploaded).</p>
                  <div className="mt-1.5">
                    <Button size="xs" variant="subtle" onClick={() => void mic.request()} disabled={mic.requesting}>
                      <Mic size={12} /> {mic.requesting ? 'Requesting…' : 'Enable microphone'}
                    </Button>
                  </div>
                </>
              )}
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={recState === 'recording' ? 'outline' : 'subtle'}
              onClick={() => (recState === 'recording' ? stop() : void start())}
              disabled={mic.state === 'unavailable' || recState === 'processing' || mic.state === 'denied'}
              title={recState === 'recording' ? 'Stop recording' : 'Record your answer'}
            >
              {recState === 'recording' ? <Square size={13} /> : mic.state === 'denied' || mic.state === 'unavailable' ? <MicOff size={13} /> : <Mic size={13} />}
              {recState === 'recording' ? 'Stop' : recState === 'processing' ? 'Processing…' : recState === 'requesting' ? 'Requesting mic…' : 'Record answer'}
            </Button>
            {asrStatus?.available ? (
              <Button size="sm" variant="outline" onClick={transcribe} disabled={asrRunning} title="Web Speech recognition (zh-CN) — Chrome/Edge">
                <Volume2 size={13} /> {asrRunning ? 'Listening…' : 'Recognize my speech'}
              </Button>
            ) : (
              <span className="text-[11px] text-ink-3" title={asrStatus?.detail ?? ''}>
                Speech recognition unavailable in this browser — use the recording + self-assessment below.
              </span>
            )}
            {asrError ? <span className="text-[11px] text-cinnabar">{asrError}</span> : null}
          </div>

          {recState === 'recording' ? (
            <p className="mt-1 text-[11px] text-cinnabar" role="status">
              Recording — speak now, then press Stop.
            </p>
          ) : null}

          {/* transcript diff */}
          {transcript ? (
            <div className="mt-3 rounded-card border border-hairline bg-rail p-3">
              <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-ink-3">what the recognizer heard vs. the model</p>
              <CharDiff target={exercise.chinese} said={transcript} />
            </div>
          ) : null}

          {/* pitch feedback */}
          {recorded?.levels.length ? (
            <div className="mt-3 rounded-card border border-hairline bg-rail p-3">
              <p className="mb-1 font-mono text-[10px] uppercase tracking-wide text-ink-3">your pitch contour (Chao 1–5, advisory)</p>
              <F0Spark levels={recorded.levels} />
              {coachCue ? <p className="mt-1.5 text-xs text-ink-2">{coachCue}</p> : null}
              <p className="mt-1 text-[10px] text-ink-3">{recorded.durationMs} ms · local F0 analysis — never uploaded</p>
            </div>
          ) : null}

          {/* manual self-assessment fallback */}
          <div className="mt-3 rounded-card border border-hairline bg-rail p-3">
            <p className="font-mono text-[10px] uppercase tracking-wide text-ink-3">self-assessment (writes a real attempts row)</p>
            <p className="mt-0.5 text-xs text-ink-2">
              How close was your spoken sentence to the model? 1 = struggled, 4 = confident and natural.
            </p>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {[1, 2, 3, 4].map((r) => (
                <Button key={r} size="xs" variant={selfRating === r ? 'subtle' : 'outline'} onClick={() => void rateSelf(r)}>
                  {r}/4
                </Button>
              ))}
            </div>
            {selfRating !== null ? (
              <p className="mt-1.5 text-[11px] text-jade">
                Recorded — {selfRating >= 3 ? 'counting as a correct speaking attempt' : 'counted as needs-practice'} for the {exercise.dimension} dimension (local only).
              </p>
            ) : null}
            {selfSaveError ? (
              <div className="mt-1.5 rounded-card border border-hairline bg-rail px-3 py-2 text-xs text-cinnabar" role="alert">
                <p>Could not record your self-assessment ({selfSaveError.rating}/4) — the write failed and nothing was saved.</p>
                <p className="mt-1 font-mono text-[10px]">{selfSaveError.message}</p>
                <div className="mt-1">
                  <Button size="xs" variant="outline" onClick={() => void rateSelf(selfSaveError.rating)}>
                    <RotateCw size={12} /> Retry save
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </section>
      ) : null}

      {gen.kind === 'idle' && !exercise ? (
        <p className="text-[11px] text-ink-3">
          No drill generated yet. Use <strong>Generate exercise</strong> (needs a provider key) or <strong>Manual / offline</strong> (zero keys).
        </p>
      ) : null}
    </div>
  );
}
