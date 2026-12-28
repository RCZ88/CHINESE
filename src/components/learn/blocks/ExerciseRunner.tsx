'use client';

/**
 * Exercise Runner — renders all 8 exercise kinds from the lesson schema and
 * grades them through the application-owned `gradeExercise` engine.
 *
 * - Deterministic kinds (mcq / cloze / sentence-order / translation /
 *   grammar-correction / listening) submit with Enter and show a verdict.
 * - Tier-2 kinds (free-writing / speaking) show the guided self-assessment
 *   rubric; the learner ticks honestly before the result is recorded.
 * - A stored result (from lessonProgress.exerciseResults) is re-displayed by
 *   re-grading the stored response — no hidden state hydration.
 * - The parent page persists: lessonProgress.exerciseResults + db.attempts.
 */
import * as React from 'react';
import { Check, Mic, Square, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Textarea, SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { KeycapHints } from '@/components/learn/toast';
import { cn } from '@/lib/utils';
import { gradeExercise, type GradeResult } from '@/lib/lessons/grading';
import type { Exercise, LessonBlockType } from '@/lib/lessons/schema';

type ExerciseBlock = Extract<LessonBlockType, { type: 'exercise' }>;
export type StoredResult = { correct: boolean; response: string; at: number };

export type ExerciseResultHandler = (
  ex: Exercise,
  result: GradeResult,
  responseSerialized: string,
  overrideCorrect?: boolean,
) => void | Promise<void>;

type Chip = { uid: string; text: string };

/**
 * Code-point-aware character count for free-writing drafts (UI/UX audit §5
 * LOW). The spread iterates code points, not UTF-16 units, so CJK Extension
 * characters (e.g. 𠀇) count as ONE character — and surrounding whitespace is
 * trimmed before counting, matching how grading measures length.
 */
export function freeWritingCharCount(text: string): number {
  return [...text.trim()].length;
}

/**
 * Free-writing submit gating: Submit stays disabled (with an explaining
 * title) until the trimmed draft meets the exercise minimum — grading marks
 * shorter answers wrong on length, so the rule must be visible BEFORE submit.
 */
export function freeWritingSubmitReady(text: string, minChars: number): boolean {
  return freeWritingCharCount(text) >= minChars;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

function serializeResponse(ex: Exercise, raw: unknown): string {
  if (ex.kind === 'sentence-order') {
    return Array.isArray(raw) ? (raw as string[]).join(' ') : String(raw ?? '');
  }
  if (ex.kind === 'mcq' || ex.kind === 'listening') {
    return String(raw ?? -1);
  }
  return String(raw ?? '');
}

function parseStored(ex: Exercise, stored: string): unknown {
  if (ex.kind === 'mcq' || ex.kind === 'listening') {
    const n = Number(stored);
    return Number.isFinite(n) ? n : -1;
  }
  if (ex.kind === 'sentence-order') {
    return stored.split(' ').filter(Boolean);
  }
  return stored;
}

export function ExerciseRunner({
  block,
  simplify,
  stored,
  onResult,
}: {
  block: ExerciseBlock;
  simplify?: (s: string) => string;
  stored?: StoredResult;
  onResult: ExerciseResultHandler;
}) {
  const ex = block.exercise;
  const ctx = React.useMemo(() => (simplify ? { simplify } : {}), [simplify]);

  // draft state (live editing); a stored result is DERIVED, not hydrated
  const [fresh, setFresh] = React.useState<{ result: GradeResult; serialized: string } | null>(null);
  const [retrying, setRetrying] = React.useState(false);
  const [selected, setSelected] = React.useState<number | null>(null);
  const [text, setText] = React.useState('');
  const [rubricTicks, setRubricTicks] = React.useState<Record<string, boolean>>({});
  const [showSample, setShowSample] = React.useState(false);
  const [recordedNote, setRecordedNote] = React.useState<string | null>(null);

  // sentence-order chips: click, drag-and-drop and keyboard.
  // Hydration-safe: the initial pool is DETERMINISTIC (reverse of the answer
  // order — identical on server and client); Retry reshuffles randomly.
  const [pool, setPool] = React.useState<Chip[]>(() =>
    [...(ex.kind === 'sentence-order' ? ex.tokens : [])].reverse().map((t, i) => ({ uid: `t${i}`, text: t })),
  );
  const [answer, setAnswer] = React.useState<Chip[]>([]);
  const [dragUid, setDragUid] = React.useState<string | null>(null);

  // speaking / MediaRecorder state
  const [speakingPhase, setSpeakingPhase] = React.useState<'idle' | 'recording' | 'unavailable'>('idle');
  const recorderRef = React.useRef<{ rec: MediaRecorder; stream: MediaStream; startedAt: number } | null>(null);
  const [micNote, setMicNote] = React.useState<string | null>(null);

  // ---- stored-result re-display (derived) ------------------------------------
  const showingStored = !fresh && !retrying && Boolean(stored);
  const storedRaw = React.useMemo(
    () => (showingStored && stored ? parseStored(ex, stored.response) : null),
    [showingStored, stored, ex],
  );
  const storedGrade = React.useMemo(
    () => (storedRaw !== null ? gradeExercise(ex, storedRaw, ctx) : null),
    [storedRaw, ex, ctx],
  );
  const submitted = fresh?.result ?? storedGrade;
  const done = submitted !== null;

  // ---- display values (stored takes over unless retrying / fresh answer) ------
  const displayText = showingStored ? String(storedRaw ?? '') : text;
  const displaySelected =
    showingStored && (ex.kind === 'mcq' || ex.kind === 'listening')
      ? Number.isFinite(Number(storedRaw))
        ? Number(storedRaw)
        : null
      : selected;
  const displayAnswer: Chip[] =
    showingStored && ex.kind === 'sentence-order' && Array.isArray(storedRaw)
      ? (storedRaw as string[]).map((t, i) => ({ uid: `a${i}`, text: t }))
      : answer;
  const displayPool: Chip[] = showingStored && ex.kind === 'sentence-order' ? [] : pool;
  const displayRecordedNote = showingStored && ex.kind === 'speaking' ? String(storedRaw ?? '') : recordedNote;
  const sampleShown = showSample || (showingStored && ex.kind === 'free-writing');

  const submit = React.useCallback(
    (raw: unknown) => {
      const result = gradeExercise(ex, raw, ctx);
      const serialized = serializeResponse(ex, raw);
      setFresh({ result, serialized });
      setRetrying(false);
      if (ex.kind === 'free-writing') setShowSample(true);
      void onResult(ex, result, serialized);
    },
    [ex, ctx, onResult],
  );

  const retry = () => {
    setFresh(null);
    setRetrying(true);
    setSelected(null);
    setText('');
    setRubricTicks({});
    setShowSample(false);
    setRecordedNote(null);
    if (ex.kind === 'sentence-order') {
      setAnswer([]);
      setPool(shuffle(ex.tokens).map((t, i) => ({ uid: `t${i}`, text: t })));
    }
  };

  // Enter submits for mcq / listening; number keys 1-9 choose an option
  React.useEffect(() => {
    if (ex.kind !== 'mcq' && ex.kind !== 'listening') return;
    if (done) return;
    const options = ex.options;
    const handler = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLButtonElement) return;
      if (e.key >= '1' && e.key <= '9') {
        const i = Number(e.key) - 1;
        if (i < options.length) setSelected(i);
        return;
      }
      if (e.key === 'Enter' && selected !== null) {
        e.preventDefault();
        submit(selected);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [ex, done, selected, submit]);

  // ---------------------------------------------------------------- speaking
  async function startRecording() {
    setMicNote(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recorderRef.current = { rec, stream, startedAt: Date.now() };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
      };
      rec.start();
      setSpeakingPhase('recording');
    } catch {
      setSpeakingPhase('unavailable');
      setMicNote('Microphone unavailable or permission denied — self-assessment fallback below.');
    }
  }

  function stopRecording() {
    const ref = recorderRef.current;
    if (ref) {
      try {
        ref.rec.stop();
      } catch {
        // already stopped
      }
      const secs = ((Date.now() - ref.startedAt) / 1000).toFixed(1);
      recorderRef.current = null;
      setSpeakingPhase('idle');
      submit(`recorded ${secs}s (local capture — scoring lives in the Speaking & Tone Studio)`);
      return;
    }
    setSpeakingPhase('idle');
  }

  // ------------------------------------------------------------- chip helpers
  const placeChip = (uid: string) => {
    if (done) return;
    const chip = pool.find((c) => c.uid === uid);
    if (!chip) return;
    setPool((p) => p.filter((c) => c.uid !== uid));
    setAnswer((a) => [...a, chip]);
  };
  const returnChip = (uid: string) => {
    if (done) return;
    const chip = answer.find((c) => c.uid === uid);
    if (!chip) return;
    setAnswer((a) => a.filter((c) => c.uid !== uid));
    setPool((p) => [...p, chip]);
  };
  const moveChip = (i: number, delta: number) => {
    if (done) return;
    setAnswer((a) => {
      const j = i + delta;
      if (j < 0 || j >= a.length) return a;
      const out = [...a];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
  };

  const chipProps = (uid: string, area: 'pool' | 'answer', idx?: number) => ({
    draggable: !done,
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      setDragUid(uid);
      e.dataTransfer.setData('text/plain', uid);
      e.dataTransfer.effectAllowed = 'move';
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        if (area === 'pool') placeChip(uid);
        else returnChip(uid);
      } else if (area === 'answer' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        e.stopPropagation();
        moveChip(idx ?? 0, e.key === 'ArrowLeft' ? -1 : 1);
      }
    },
  });

  // ---------------------------------------------------------------- rendering
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <SealBadge tone="outline" mono>
          {ex.kind}
        </SealBadge>
        <SealBadge tone="outline" mono>
          {ex.dimension}
        </SealBadge>
        {stored ? (
          <SealBadge tone={stored.correct ? 'jade' : 'cinnabar'} mono>
            recorded {stored.correct ? 'correct' : 'incorrect'}
          </SealBadge>
        ) : null}
      </div>

      {/* ------------------------------------------------------------ mcq / listening */}
      {(ex.kind === 'mcq' || ex.kind === 'listening') && (
        <div className="space-y-2">
          {ex.kind === 'listening' ? (
            <div className="flex items-center gap-2 rounded-card border border-hairline bg-rail px-3 py-2">
              <SpeakerButton text={ex.audioText} label="Play the listening audio" />
              <span className="text-sm text-ink-2">{ex.question}</span>
            </div>
          ) : (
            <p className="text-sm font-medium leading-relaxed text-ink">{ex.prompt}</p>
          )}
          {ex.kind === 'mcq' && ex.promptHanzi ? (
            <p className="font-hanzi text-[20px] leading-relaxed text-ink">{ex.promptHanzi}</p>
          ) : null}
          <div role="radiogroup" aria-label="Options" className="flex flex-col gap-1.5">
            {ex.options.map((opt, i) => {
              const isSelected = displaySelected === i;
              // post-submit feedback states — display only, grading untouched
              const isAnswer = done && i === ex.answerIndex;
              const isWrongPick = done && displaySelected === i && i !== ex.answerIndex;
              return (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={done}
                  onClick={() => setSelected(i)}
                  className={cn(
                    'state-change sheet-tactile flex min-h-[48px] items-start gap-2 rounded-card border px-3 py-2.5 text-left text-sm',
                    !done &&
                      (isSelected
                        ? 'border-jade bg-jade-soft text-ink'
                        : 'border-hairline bg-surface text-ink-2 hover:border-strong hover:bg-rail'),
                    isAnswer && 'border-jade bg-jade-soft text-ink',
                    isWrongPick && 'border-cinnabar bg-cinnabar-soft text-ink',
                    done && !isAnswer && !isWrongPick && 'border-hairline bg-surface text-ink-2 opacity-60',
                  )}
                >
                  <span className="mt-0.5 shrink-0 font-mono text-[11px] text-ink-3">{i + 1}</span>
                  <span className={cn('min-w-0 flex-1', ex.kind === 'listening' && 'font-hanzi text-[17px]')}>{opt}</span>
                  {isAnswer ? <Check size={14} className="mt-0.5 shrink-0 text-jade" aria-label="Correct answer" /> : null}
                  {isWrongPick ? <X size={14} className="mt-0.5 shrink-0 text-cinnabar" aria-label="Your pick — incorrect" /> : null}
                </button>
              );
            })}
          </div>
          {!done ? (
            <div className="flex items-center gap-3">
              <Button variant="primary" size="sm" disabled={displaySelected === null} onClick={() => submit(displaySelected)}>
                Check
              </Button>
              <KeycapHints>
                <span className="keycap">1</span>…<span className="keycap">9</span> choose · <span className="keycap">Enter</span> submit
              </KeycapHints>
            </div>
          ) : null}
        </div>
      )}

      {/* ------------------------------------------------------------------- cloze */}
      {ex.kind === 'cloze' && (
        <div className="space-y-2">
          <p className="font-hanzi text-[20px] leading-[2] text-ink">
            {(() => {
              const parts = ex.sentence.split('_');
              const before = parts[0] ?? '';
              const after = parts.slice(1).join('_');
              return (
                <>
                  {before}
                  <input
                    value={displayText}
                    onChange={(e) => setText(e.target.value)}
                    readOnly={done}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !done) {
                        e.preventDefault();
                        submit(displayText);
                      }
                    }}
                    aria-label="Fill the blank"
                    className="state-change mx-1 rounded-chip border border-hairline bg-surface px-2 py-0.5 font-mono text-[14px] text-ink focus:border-strong focus:outline-none"
                    style={{ width: `${Math.max(6, displayText.length + 3)}ch` }}
                  />
                  {after}
                </>
              );
            })()}
          </p>
          {ex.translation ? <p className="text-xs text-ink-3">{ex.translation}</p> : null}
          {!done ? (
            <div className="flex items-center gap-3">
              <Button variant="primary" size="sm" disabled={!displayText.trim()} onClick={() => submit(displayText)}>
                Check
              </Button>
              <KeycapHints>
                <span className="keycap">Enter</span> submit
              </KeycapHints>
            </div>
          ) : null}
        </div>
      )}

      {/* ---------------------------------------------------------- sentence-order */}
      {ex.kind === 'sentence-order' && (
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-3">
            <p className="text-sm leading-relaxed text-ink-2">{ex.english}</p>
            <span className="shrink-0 font-mono text-[11px] text-ink-3" aria-label="Tokens placed">
              {displayAnswer.length}/{ex.tokens.length} placed
            </span>
          </div>

          {/* answer area */}
          <div
            onDragOver={(e) => {
              if (!done) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const uid = dragUid ?? e.dataTransfer.getData('text/plain');
              if (uid) placeChip(uid);
              setDragUid(null);
            }}
            aria-label="Your ordered sentence"
            className="flex min-h-[56px] flex-wrap content-start items-center gap-1.5 rounded-card border border-dashed border-strong bg-inspector p-2.5"
          >
            {displayAnswer.length === 0 ? (
              <span className="text-xs text-ink-3">Drop / click / Space tokens here to build the sentence…</span>
            ) : (
              displayAnswer.map((c, i) => (
                <button
                  key={`${c.uid}-${i}`}
                  type="button"
                  disabled={done}
                  {...chipProps(c.uid, 'answer', i)}
                  onClick={() => returnChip(c.uid)}
                  className="state-change sheet-tactile rounded-chip border border-jade/40 bg-jade-soft px-2 py-1 font-hanzi text-[17px] text-ink hover:border-jade"
                  aria-label={`Token ${c.text}, position ${i + 1} — Space removes, arrows reorder`}
                >
                  {c.text}
                </button>
              ))
            )}
          </div>

          {/* pool */}
          <div
            onDragOver={(e) => {
              if (!done) e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const uid = dragUid ?? e.dataTransfer.getData('text/plain');
              if (uid) returnChip(uid);
              setDragUid(null);
            }}
            aria-label="Token pool"
            className="flex min-h-[44px] flex-wrap content-start items-center gap-1.5 rounded-card border border-hairline bg-rail p-2.5"
          >
            {displayPool.length === 0 ? (
              <span className="text-xs text-ink-3">pool empty — every token is placed</span>
            ) : (
              displayPool.map((c) => (
                <button
                  key={c.uid}
                  type="button"
                  disabled={done}
                  {...chipProps(c.uid, 'pool')}
                  onClick={() => placeChip(c.uid)}
                  className="state-change sheet-tactile rounded-chip border border-hairline bg-surface px-2 py-1 font-hanzi text-[17px] text-ink hover:border-strong"
                  aria-label={`Token ${c.text} — click or Space places it, drag also works`}
                >
                  {c.text}
                </button>
              ))
            )}
          </div>

          {!done ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                size="sm"
                disabled={answer.length !== ex.tokens.length}
                onClick={() => submit(answer.map((c) => c.text))}
              >
                Check order
              </Button>
              <KeycapHints>
                <span className="keycap">Space</span> place/remove · <span className="keycap">←</span>
                <span className="keycap">→</span> reorder · drag also works
              </KeycapHints>
            </div>
          ) : null}
        </div>
      )}

      {/* -------------------------------------------------------------- translation */}
      {ex.kind === 'translation' && (
        <div className="space-y-2">
          <p className="text-sm font-medium leading-relaxed text-ink">
            <span className="seal-label mr-2 text-ink-3">{ex.direction}</span>
            {ex.prompt}
          </p>
          <Textarea
            value={displayText}
            onChange={(e) => setText(e.target.value)}
            readOnly={done}
            rows={2}
            placeholder={ex.direction === 'zh-en' ? 'Type the English translation…' : '输入中文翻译…'}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !done) {
                e.preventDefault();
                submit(displayText);
              }
            }}
          />
          {!done ? (
            <div className="flex items-center gap-3">
              <Button variant="primary" size="sm" disabled={!displayText.trim()} onClick={() => submit(displayText)}>
                Check
              </Button>
              <KeycapHints>
                <span className="keycap">Enter</span> submit · <span className="keycap">Shift+Enter</span> newline
              </KeycapHints>
            </div>
          ) : null}
        </div>
      )}

      {/* ------------------------------------------------------ grammar-correction */}
      {ex.kind === 'grammar-correction' && (
        <div className="space-y-2">
          <p className="text-sm leading-relaxed text-ink-2">Fix this sentence:</p>
          <p className="font-hanzi text-[20px] leading-[2] text-ink">
            <span className="underline decoration-cinnabar decoration-2 underline-offset-8">{ex.wrong}</span>
          </p>
          <Input
            value={displayText}
            onChange={(e) => setText(e.target.value)}
            readOnly={done}
            placeholder="Type the corrected sentence…"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !done) {
                e.preventDefault();
                submit(displayText);
              }
            }}
            className="font-hanzi text-[16px]"
          />
          {!done ? (
            <div className="flex items-center gap-3">
              <Button variant="primary" size="sm" disabled={!displayText.trim()} onClick={() => submit(displayText)}>
                Check
              </Button>
              <KeycapHints>
                <span className="keycap">Enter</span> submit
              </KeycapHints>
            </div>
          ) : null}
        </div>
      )}

      {/* ------------------------------------------------------------ free-writing */}
      {ex.kind === 'free-writing' && (
        <div className="space-y-2">
          <p className="text-sm leading-relaxed text-ink-2">{ex.prompt}</p>
          <Textarea
            value={displayText}
            onChange={(e) => setText(e.target.value)}
            readOnly={done}
            rows={5}
            placeholder="用中文写一段话…"
            className="font-hanzi text-[16px] leading-[1.9]"
          />
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-[11px] text-ink-3">
              {freeWritingCharCount(displayText)}/{ex.minChars} chars (minimum)
            </span>
            {!done ? (
              <Button
                variant="primary"
                size="sm"
                onClick={() => submit(displayText)}
                disabled={!freeWritingSubmitReady(displayText, ex.minChars)}
                title={
                  freeWritingSubmitReady(displayText, ex.minChars)
                    ? 'Submit for self-assessment'
                    : `Write at least ${ex.minChars} characters before submitting — grading marks shorter answers wrong on length.`
                }
              >
                Submit for self-assessment
              </Button>
            ) : null}
          </div>
        </div>
      )}

      {/* ---------------------------------------------------------------- speaking */}
      {ex.kind === 'speaking' && (
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <SpeakerButton text={ex.phrase} label="Play the reference audio" />
            <div>
              <p className="font-hanzi text-[19px] leading-relaxed text-ink">{ex.phrase}</p>
              <p className="text-xs text-ink-3">{ex.translation}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {speakingPhase !== 'recording' && !done && speakingPhase !== 'unavailable' ? (
              <>
                <Button variant="outline" size="sm" onClick={startRecording}>
                  <Mic size={14} /> Record
                </Button>
                <Button
                  variant="subtle"
                  size="sm"
                  onClick={() => submit('self-assessed (spoken aloud, mic unavailable or skipped)')}
                >
                  I said it aloud (self-assess)
                </Button>
              </>
            ) : null}
            {speakingPhase === 'recording' && !done ? (
              <Button variant="primary" size="sm" onClick={stopRecording}>
                <Square size={14} /> Stop &amp; submit
              </Button>
            ) : null}
            {/* full-analysis drill: the Speaking & Tone Studio F0/ASR tooling */}
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                (window.location.href = `/speaking?q=${encodeURIComponent(ex.phrase)}`)
              }
              title="Open this sentence in the Speaking & Tone Studio for pitch-contour analysis, ASR diff and tone coaching"
            >
              Practise in Speaking Studio →
            </Button>
          </div>
          {micNote ? <p className="text-xs text-ochre">{micNote}</p> : null}
          {displayRecordedNote ? (
            <p className="font-mono text-[11px] text-ink-3">response: {displayRecordedNote}</p>
          ) : null}
          {done ? (
            <div className="space-y-1">
              <p className="font-mono text-[12px] text-ink-2">pinyin: {ex.pinyin}</p>
              {ex.coaching ? <p className="text-xs leading-relaxed text-ink-2">{ex.coaching}</p> : null}
            </div>
          ) : null}
        </div>
      )}

      {/* -------------------------------------------------------- free-writing rubric */}
      {done && ex.kind === 'free-writing' && submitted?.rubric ? (
        <div className="rounded-card border border-hairline bg-inspector p-3">
          <SectionLabel className="mb-2">Self-assessment rubric — tick honestly, then record</SectionLabel>
          <ul className="space-y-1.5">
            {submitted.rubric.map((r) => (
              <li key={r.id} className="flex items-start gap-2">
                <input
                  id={`rubric-${ex.id}-${r.id}`}
                  type="checkbox"
                  checked={Boolean(rubricTicks[r.id])}
                  onChange={(e) => setRubricTicks((t) => ({ ...t, [r.id]: e.target.checked }))}
                  className="mt-0.5 h-3.5 w-3.5 accent-[var(--jade)]"
                />
                <label htmlFor={`rubric-${ex.id}-${r.id}`} className="cursor-pointer">
                  <span className="text-[13px] font-medium text-ink-2">{r.label}</span>
                  <span className="ml-2 text-[11px] text-ink-3">{r.hint}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const allOk = (submitted.rubric ?? []).every((r) => rubricTicks[r.id]);
                void onResult(ex, submitted, fresh?.serialized ?? displayText, allOk);
                setRecordedNote(
                  `self-assessment recorded: ${allOk ? 'all rubric checks pass' : 'open issues in the rubric'}`,
                );
              }}
            >
              <Check size={14} /> Record self-assessment
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setShowSample((s) => !s)}>
              {sampleShown ? 'Hide sample answer' : 'Reveal sample answer'}
            </Button>
          </div>
          {sampleShown ? (
            <p className="mt-2 rounded-card border border-hairline bg-surface px-2.5 py-2 font-hanzi text-[15px] leading-relaxed text-ink-2">
              {submitted.expected}
            </p>
          ) : null}
        </div>
      ) : null}

      {/* ------------------------------------------------------------------- verdict */}
      {done && submitted ? (
        <div
          className={cn(
            'sheet-tactile rounded-card border px-3 py-3',
            submitted.correct ? 'border-jade/40 bg-jade-soft' : 'border-cinnabar/40 bg-cinnabar-soft',
          )}
          role="status"
        >
          <div className="flex flex-wrap items-center gap-2">
            {submitted.correct ? <Check size={16} className="text-jade" /> : <X size={16} className="text-cinnabar" />}
            <span className="text-sm font-semibold text-ink">{submitted.verdict}</span>
            <SealBadge tone={submitted.tier === 'deterministic' ? 'outline' : 'ochre'} mono className="ml-auto">
              {submitted.tier}
            </SealBadge>
          </div>
          {submitted.explanation ? (
            <p className="mt-1.5 text-xs leading-relaxed text-ink-2">{submitted.explanation}</p>
          ) : null}
          {!submitted.correct && submitted.expected ? (
            <p className="mt-2 font-hanzi text-[16px] leading-relaxed text-ink">
              <span className="seal-label mr-2 text-ink-3">expected</span>
              {submitted.expected}
            </p>
          ) : null}
          {displayRecordedNote ? (
            <p className="mt-1 font-mono text-[11px] text-ink-3">{displayRecordedNote}</p>
          ) : null}
          <div className="mt-2">
            <Button variant="ghost" size="xs" onClick={retry}>
              Retry exercise
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
