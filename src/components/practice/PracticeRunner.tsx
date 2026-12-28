'use client';

/**
 * PracticeRunner — item-by-item runner for a targeted-practice queue.
 *
 * Reuses the codebase's review machinery where practical: graders
 * (gradePinyinTyped / gradeClozeAnswer / speakChinese) and presentation
 * fragments (VerdictPanel / KindChip / KeyHintsRow) come from
 * @/components/review — everything else is a compact local implementation
 * (MCQ, cloze, translation, sentence-order chips, free-writing, listening,
 * grammar-correction, speaking self-assessment, handwriting quiz).
 *
 * Evidence contract:
 *  - every graded answer → onResult (page persists via recordPracticeResult)
 *  - skip = NO evidence recorded (honest skip; counted separately)
 *  - self-assessed kinds (free-writing / speaking / handwriting) record the
 *    learner's own verdict — never a fabricated grade.
 */
import * as React from 'react';
import {
  gradeClozeAnswer,
  gradePinyinTyped,
  speakChinese,
} from '@/components/review/exercise-data';
import { VerdictPanel, KindChip, KeyHintsRow } from '@/components/review/ReviewBits';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { Button } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/controls';
import { toSimplified } from '@/lib/dictionary/dictionary';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import { DIMENSION_LABELS, type Dimension } from '@/lib/domain/types';
import type { PracticeItem } from '@/lib/practice/builder';
import { HandwritingQuizCard } from './HandwritingQuizCard';
import { cn } from '@/lib/utils';

export type RunnerResult = { response: string; expected: string };

export type PracticeRunnerProps = {
  title: string;
  items: PracticeItem[];
  onResult: (item: PracticeItem, correct: boolean, detail: RunnerResult) => Promise<void>;
  /** skip the current item — NO evidence recorded */
  onSkip: () => void;
  /** all items consumed (results already recorded through onResult) */
  onFinish: () => void;
  onExit: () => void;
};

const TRIM_PUNCT = /^[。！？，、；：,.!?;:\s]+|[。！？，、；：,.!?;:\s]+$/g;

function resettable() {
  return {
    selected: null as number | null,
    input: '',
    placed: [] as string[],
    pool: [] as string[],
    revealed: false,
    hwMistakes: null as number | null,
    hwMissing: false,
    verdict: null as { correct: boolean; response: string; expected: string } | null,
  };
}

/** Fresh answer state for queue position i (sentence-order pool pre-shuffled). */
function prepareFor(items: PracticeItem[], i: number): ReturnType<typeof resettable> {
  const ex = items[i]?.exercise;
  return {
    ...resettable(),
    pool: ex?.kind === 'sentence-order' ? shuffleLocal(ex.tokens) : [],
  };
}

export function PracticeRunner({ title, items, onResult, onSkip, onFinish, onExit }: PracticeRunnerProps) {
  const [index, setIndex] = React.useState(0);
  const [correctCount, setCorrectCount] = React.useState(0);
  const [skipped, setSkipped] = React.useState(0);
  const [busy, setBusy] = React.useState(false);
  const [st, setSt] = React.useState(() => prepareFor(items, 0));

  const item = items[index];
  const ex = item?.exercise;

  const patch = (p: Partial<ReturnType<typeof resettable>>) => setSt((s) => ({ ...s, ...p }));

  // -------------------------------------------------------------------------
  // Grading
  // -------------------------------------------------------------------------

  const canSubmit = React.useMemo(() => {
    if (!item || !ex || st.verdict) return false;
    switch (ex.kind) {
      case 'mcq':
      case 'listening':
        return st.selected !== null;
      case 'sentence-order':
        return st.placed.length === ex.answer.length;
      case 'cloze':
      case 'translation':
      case 'grammar-correction':
        return st.input.trim().length > 0;
      default:
        return false;
    }
  }, [item, ex, st]);

  const submit = React.useCallback(async () => {
    if (!item || !ex || st.verdict || !canSubmit) return;
    switch (ex.kind) {
      case 'mcq':
      case 'listening': {
        if (st.selected === null) return;
        const correct = st.selected === ex.answerIndex;
        patch({
          verdict: {
            correct,
            response: ex.options[st.selected],
            expected: ex.options[ex.answerIndex],
          },
        });
        return;
      }
      case 'sentence-order': {
        const correct = st.placed.join('\u0000') === ex.answer.join('\u0000');
        patch({ verdict: { correct, response: st.placed.join(' '), expected: ex.answer.join(' ') } });
        return;
      }
      case 'cloze': {
        const typed = st.input.trim();
        if (item.grader === 'pinyin') {
          const numbered = item.meta?.pinyin ?? ex.accepted[0];
          const g = gradePinyinTyped(typed, numbered);
          patch({
            verdict: {
              correct: g.correct,
              response: typed,
              expected: `${numberedToMarked(numbered)} (${numbered})`,
            },
          });
        } else {
          const correct = await gradeClozeAnswer(typed, ex.accepted);
          patch({ verdict: { correct, response: typed, expected: ex.accepted[0] } });
        }
        return;
      }
      case 'translation': {
        const typed = st.input.trim().replace(TRIM_PUNCT, '');
        if (!typed) return;
        const simp = await toSimplified(typed);
        const exact = ex.accepted.some((a) => a === simp);
        const contains = ex.accepted.some((a) => a.length >= 2 && simp.includes(a));
        patch({
          verdict: { correct: exact || contains, response: st.input.trim(), expected: ex.accepted[0] },
        });
        return;
      }
      case 'grammar-correction': {
        const typed = st.input.replace(/\s+/g, '');
        const correct = await gradeClozeAnswer(typed, [ex.correct]);
        patch({ verdict: { correct, response: st.input.trim(), expected: ex.correct } });
        return;
      }
      default:
        return;
    }
  }, [item, ex, st, canSubmit]);

  /** Self-assessed verdicts (free-writing / speaking / handwriting). */
  const selfAssess = React.useCallback(
    async (correct: boolean) => {
      if (!item || !ex || st.verdict || busy) return;
      if (ex.kind === 'free-writing' && !st.revealed) return;
      if (ex.kind === 'free-writing' && [...st.input].length < ex.minChars) return;
      if (ex.kind === 'handwriting' && st.hwMistakes === null) return;
      if (ex.kind !== 'free-writing' && ex.kind !== 'speaking' && ex.kind !== 'handwriting') return;
      const expected =
        ex.kind === 'free-writing'
          ? ex.sampleAnswer
          : ex.kind === 'speaking'
            ? ex.phrase
            : ex.char;
      const response =
        ex.kind === 'free-writing'
          ? st.input
          : ex.kind === 'speaking'
            ? 'self-assessed'
            : `quiz — ${st.hwMistakes} mistake${st.hwMistakes === 1 ? '' : 's'}`;
      patch({ verdict: { correct, response, expected } });
    },
    [item, ex, st, busy],
  );

  const advance = React.useCallback(async () => {
    if (!item || !st.verdict || busy) return;
    setBusy(true);
    try {
      await onResult(item, st.verdict.correct, {
        response: st.verdict.response,
        expected: st.verdict.expected,
      });
      setCorrectCount((c) => c + (st.verdict?.correct ? 1 : 0));
    } finally {
      setBusy(false);
      if (index + 1 >= items.length) {
        onFinish();
      } else {
        setIndex((i) => i + 1);
        setSt(prepareFor(items, index + 1));
      }
    }
  }, [item, st.verdict, busy, onResult, index, items, onFinish]);

  const skip = React.useCallback(() => {
    if (busy) return;
    onSkip();
    setSkipped((s) => s + 1);
    if (index + 1 >= items.length) {
      onFinish();
    } else {
      setIndex((i) => i + 1);
      setSt(prepareFor(items, index + 1));
    }
  }, [busy, onSkip, index, items, onFinish]);

  // -------------------------------------------------------------------------
  // Keyboard: Enter submit/continue, 1-4 MCQ select, R replay
  // -------------------------------------------------------------------------

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing =
        !!target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const onInteractive = !!target && !!target.closest('button, a, select, [role="button"]');
      if (typing) return;
      if (e.key === 'Enter' || e.key === ' ') {
        if (onInteractive) return;
        e.preventDefault();
        if (st.verdict) void advance();
        else void submit();
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        if (!ex) return;
        if (ex.kind === 'listening') speakChinese(ex.audioText);
        else if (ex.kind === 'speaking') speakChinese(ex.phrase);
        else if (ex.kind === 'mcq' && ex.promptHanzi) speakChinese(ex.promptHanzi);
        return;
      }
      if (e.key >= '1' && e.key <= '4') {
        if (!ex || st.verdict) return;
        if ((ex.kind === 'mcq' || ex.kind === 'listening') && Number(e.key) <= ex.options.length) {
          e.preventDefault();
          patch({ selected: Number(e.key) - 1 });
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ex, st, submit, advance]);

  if (!item || !ex) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6">
        <p className="text-sm text-ink-2">Nothing left in this queue.</p>
      </div>
    );
  }

  const total = items.length;

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* progress header */}
      <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-hairline bg-surface px-4 py-2 sm:px-6">
        <span className="shrink-0 font-mono text-[13px] font-medium text-ink tabular-nums">
          {index + 1} / {total}
        </span>
        <div
          className="order-last h-1 min-w-0 flex-1 overflow-hidden rounded-chip bg-subtle sm:order-none"
          role="progressbar"
          aria-valuenow={index + 1}
          aria-valuemin={0}
          aria-valuemax={total}
          aria-label="Practice progress"
        >
          <div className="h-full bg-jade state-change" style={{ width: `${((index + 1) / total) * 100}%` }} />
        </div>
        <span className="shrink-0 font-mono text-[11px] text-jade tabular-nums">{correctCount} correct</span>
        {skipped > 0 && (
          <span className="shrink-0 font-mono text-[11px] text-ink-3 tabular-nums">{skipped} skipped</span>
        )}
        <button
          type="button"
          onClick={onExit}
          className="shrink-0 text-[13px] text-ink-2 underline-offset-2 state-change hover:text-cinnabar hover:underline"
        >
          Exit
        </button>
      </div>

      {/* scrollable card area */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 pb-2">
          <div className="flex flex-wrap items-center gap-2">
            <KindChip kind={ex.kind === 'handwriting' ? 'handwriting-quiz' : ex.kind} />
            <span className="inline-flex items-center rounded-chip border border-hairline bg-subtle px-2 py-0.5 font-mono text-[11px] whitespace-nowrap text-ink-2">
              {DIMENSION_LABELS[item.dimension as Dimension] ?? item.dimension}
            </span>
            <span className="ml-auto font-mono text-[11px] text-ink-3">{title}</span>
          </div>

          <article className="focal-frame rounded-card bg-surface p-2">
            <div className="flex flex-col gap-4 rounded-chip border border-hairline p-4 sm:p-6">
              <ExerciseBody
                item={item}
                st={st}
                patch={patch}
                submit={() => void submit()}
                selfAssess={(c) => void selfAssess(c)}
              />
            </div>
          </article>

          {st.verdict && (
            <VerdictPanel
              correct={st.verdict.correct}
              response={st.verdict.response}
              expected={st.verdict.expected}
              extra={
                ex.kind !== 'handwriting' && ex.kind !== 'speaking' ? (
                  <div className="rounded-chip border border-hairline bg-inspector px-3 py-2" role="note">
                    <div className="seal-label mb-0.5 text-ink-3">Why</div>
                    <p className="text-[13px] leading-relaxed text-ink-2">{ex.explanation}</p>
                  </div>
                ) : null
              }
            />
          )}

          <KeyHintsRow
            keys={
              st.verdict
                ? [
                    { label: 'Enter', hint: 'record & continue' },
                    { label: 'R', hint: 'replay audio' },
                  ]
                : [
                    { label: 'Enter', hint: 'submit answer' },
                    { label: '1–4', hint: 'choose option' },
                    { label: 'R', hint: 'replay audio' },
                  ]
            }
            className="px-1"
          />
        </div>
      </div>

      {/* fixed bottom dock */}
      <div className="sticky bottom-0 shrink-0 border-t border-hairline bg-surface px-4 py-3 sm:px-6">
        <div className="mx-auto flex w-full max-w-[720px] flex-wrap items-center justify-between gap-3">
          {st.verdict ? (
            <Button variant="primary" onClick={() => void advance()} disabled={busy}>
              {index + 1 >= total ? 'Record & finish' : 'Record & continue'}
            </Button>
          ) : ex.kind === 'handwriting' ? (
            <Button
              variant="primary"
              onClick={() => void selfAssess((st.hwMistakes ?? 0) === 0)}
              disabled={st.hwMistakes === null}
              title={
                st.hwMistakes === null
                  ? 'Finish the tracing quiz first — the record button is honest about what it will save'
                  : undefined
              }
            >
              {st.hwMistakes === null
                ? 'Complete the quiz first'
                : st.hwMistakes === 0
                  ? 'Record clean quiz'
                  : `Record result (${st.hwMistakes} mistake${st.hwMistakes === 1 ? '' : 's'})`}
            </Button>
          ) : ex.kind === 'free-writing' || ex.kind === 'speaking' ? (
            <span className="text-[13px] text-ink-3">
              {ex.kind === 'free-writing'
                ? 'Write, reveal the sample, then self-assess to continue.'
                : 'Say it aloud, then self-assess to continue.'}
            </span>
          ) : (
            <Button
              variant="primary"
              onClick={() => void submit()}
              disabled={!canSubmit}
              title="Submit answer"
            >
              Submit
            </Button>
          )}
          <Button variant="subtle" size="sm" onClick={skip} disabled={busy}>
            Skip (records nothing)
          </Button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Exercise bodies
// ---------------------------------------------------------------------------

type St = ReturnType<typeof resettable>;
type Patch = (p: Partial<St>) => void;

function ExerciseBody({
  item,
  st,
  patch,
  submit,
  selfAssess,
}: {
  item: PracticeItem;
  st: St;
  patch: Patch;
  submit: () => void;
  selfAssess: (correct: boolean) => void;
}) {
  const ex = item.exercise;

  switch (ex.kind) {
    case 'mcq':
      return (
        <McqBody
          prompt={ex.prompt}
          promptHanzi={ex.promptHanzi}
          options={ex.options}
          answerIndex={ex.answerIndex}
          selected={st.selected}
          onSelect={(i) => patch({ selected: i })}
          submitted={Boolean(st.verdict)}
        />
      );
    case 'listening':
      return (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="seal-label text-ink-3">Listen</span>
              <span className="text-sm text-ink-2">{ex.question}</span>
            </div>
            <SpeakerButton text={ex.audioText} label="Play the sentence" />
          </div>
          <McqBody
            prompt=""
            options={ex.options}
            answerIndex={ex.answerIndex}
            selected={st.selected}
            onSelect={(i) => patch({ selected: i })}
            submitted={Boolean(st.verdict)}
          />
        </div>
      );
    case 'cloze':
      return (
        <div className="flex flex-col gap-4">
          <p className="text-[15px] leading-relaxed text-ink">
            <span lang="zh" className="zh-example">{ex.sentence}</span>
          </p>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Input
              value={st.input}
              onChange={(e) => patch({ input: e.target.value })}
              placeholder="Type the missing answer"
              className="min-w-0 flex-1"
              aria-label="Cloze answer"
              autoFocus
              disabled={Boolean(st.verdict)}
            />
            <Button type="submit" variant="outline" disabled={Boolean(st.verdict) || !st.input.trim()}>
              Check
            </Button>
          </form>
          {ex.translation ? (
            <p className="font-mono text-[11px] text-ink-3">means: {ex.translation}</p>
          ) : null}
        </div>
      );
    case 'translation':
      return (
        <div className="flex flex-col gap-4">
          <span className="seal-label text-ink-3">Produce it in Chinese</span>
          <p className="text-[17px] font-medium leading-relaxed text-ink">{ex.prompt}</p>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Input
              value={st.input}
              onChange={(e) => patch({ input: e.target.value })}
              placeholder="你的答案…"
              className="min-w-0 flex-1 font-hanzi"
              aria-label="Chinese answer"
              autoFocus
              disabled={Boolean(st.verdict)}
            />
            <Button type="submit" variant="outline" disabled={Boolean(st.verdict) || !st.input.trim()}>
              Check
            </Button>
          </form>
          <p className="text-[12px] text-ink-3">
            Any sentence containing the target word counts — writing the bare word is fine too.
          </p>
        </div>
      );
    case 'grammar-correction':
      return (
        <div className="flex flex-col gap-4">
          <span className="seal-label text-ink-3">Fix the sentence</span>
          <p className="font-hanzi text-[22px] leading-relaxed text-cinnabar" lang="zh">
            ✗ {ex.wrong}
          </p>
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <Input
              value={st.input}
              onChange={(e) => patch({ input: e.target.value })}
              placeholder="Type the corrected sentence"
              className="min-w-0 flex-1 font-hanzi"
              aria-label="Corrected sentence"
              autoFocus
              disabled={Boolean(st.verdict)}
            />
            <Button type="submit" variant="outline" disabled={Boolean(st.verdict) || !st.input.trim()}>
              Check
            </Button>
          </form>
        </div>
      );
    case 'sentence-order':
      return (
        <SentenceOrderBody
          english={ex.english}
          placed={st.placed}
          pool={st.pool}
          onPlace={(i) => {
            const pool = [...st.pool];
            const [tok] = pool.splice(i, 1);
            patch({ pool, placed: [...st.placed, tok] });
          }}
          onRemove={(i) => {
            const placed = [...st.placed];
            const [tok] = placed.splice(i, 1);
            patch({ placed, pool: [...st.pool, tok] });
          }}
          submitted={Boolean(st.verdict)}
        />
      );
    case 'free-writing': {
      const len = [...st.input].length;
      const enough = len >= ex.minChars;
      return (
        <div className="flex flex-col gap-4">
          <span className="seal-label text-ink-3">Free writing · self-assessed</span>
          <p className="text-[15px] leading-relaxed text-ink">{ex.prompt}</p>
          <Textarea
            value={st.input}
            onChange={(e) => patch({ input: e.target.value })}
            placeholder="Write your Chinese sentences…"
            rows={5}
            className="font-hanzi"
            aria-label="Free writing answer"
            disabled={Boolean(st.verdict)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className={cn(
                'font-mono text-[11px] tabular-nums',
                enough ? 'text-jade' : 'text-ochre',
              )}
            >
              {len} / {ex.minChars} chars minimum
            </span>
            {!st.revealed && !st.verdict ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => patch({ revealed: true })}
                disabled={!enough}
                title={enough ? 'Reveal a real sample answer, then self-assess' : `Write at least ${ex.minChars} characters first`}
              >
                Reveal sample answer
              </Button>
            ) : null}
          </div>
          {(st.revealed || st.verdict) && (
            <div className="rounded-chip border border-hairline bg-inspector px-3 py-2">
              <div className="seal-label mb-0.5 text-ink-3">Sample answer (real example)</div>
              <p className="font-hanzi text-[14px] leading-relaxed text-ink-2" lang="zh">
                {ex.sampleAnswer}
              </p>
            </div>
          )}
          {st.revealed && !st.verdict ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => selfAssess(true)}>
                I used them correctly
              </Button>
              <Button size="sm" variant="subtle" onClick={() => selfAssess(false)}>
                Not quite
              </Button>
            </div>
          ) : null}
        </div>
      );
    }
    case 'speaking':
      return (
        <div className="flex flex-col gap-4">
          <span className="seal-label text-ink-3">Speaking · self-assessed</span>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="font-hanzi text-[36px] font-semibold leading-tight text-ink" lang="zh">
              {ex.phrase}
            </span>
            <SpeakerButton text={ex.phrase} label={`Hear ${ex.phrase}`} />
          </div>
          <div className="flex flex-col gap-0.5 border-y border-hairline py-2">
            <span className="font-mono text-[13px] text-ink-2">{ex.pinyin}</span>
            <span className="text-[13px] text-ink-2">{ex.translation}</span>
          </div>
          {ex.coaching ? <p className="text-[12px] leading-relaxed text-ink-3">{ex.coaching}</p> : null}
          {!st.verdict ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => selfAssess(true)}>
                Said it correctly
              </Button>
              <Button size="sm" variant="subtle" onClick={() => selfAssess(false)}>
                Needs work
              </Button>
            </div>
          ) : null}
        </div>
      );
    case 'handwriting':
      return (
        <HandwritingQuizCard
          char={ex.char}
          word={item.meta?.hanzi}
          onComplete={(mistakes) => patch({ hwMistakes: mistakes })}
          onMissing={() => patch({ hwMissing: true })}
        />
      );
    default:
      return null;
  }
}

function McqBody({
  prompt,
  promptHanzi,
  options,
  answerIndex,
  selected,
  onSelect,
  submitted,
}: {
  prompt: string;
  promptHanzi?: string;
  options: string[];
  answerIndex: number;
  selected: number | null;
  onSelect: (i: number) => void;
  submitted: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      {prompt ? (
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="seal-label text-ink-3">Choose</span>
          <p className="text-[15px] leading-relaxed text-ink">{prompt}</p>
          {promptHanzi ? (
            <span className="font-hanzi text-[44px] font-semibold leading-[1.2] text-ink" lang="zh">
              {promptHanzi}
            </span>
          ) : null}
        </div>
      ) : null}
      <ul className="flex flex-col gap-2">
        {options.map((opt, i) => {
          const isSelected = selected === i;
          const isAnswer = submitted && i === answerIndex;
          const isWrongPick = submitted && isSelected && i !== answerIndex;
          return (
            <li key={i}>
              <button
                type="button"
                disabled={submitted}
                onClick={() => onSelect(i)}
                aria-pressed={isSelected}
                className={cn(
                  'flex w-full items-start gap-2.5 rounded-card border p-3 text-left text-sm state-change',
                  !submitted && isSelected && 'border-strong bg-subtle text-ink',
                  !submitted && !isSelected && 'border-hairline bg-surface text-ink-2 hover:border-strong hover:text-ink',
                  isAnswer && 'border-jade/50 bg-jade-soft text-ink',
                  isWrongPick && 'border-cinnabar/50 bg-cinnabar-soft text-ink',
                  submitted && !isAnswer && !isWrongPick && 'border-hairline bg-surface text-ink-3 opacity-70',
                  opt.match(/[\u4e00-\u9fff]/) && 'font-hanzi',
                )}
              >
                <kbd className="keycap shrink-0">{i + 1}</kbd>
                <span className="min-w-0 break-words leading-relaxed">{opt}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function SentenceOrderBody({
  english,
  placed,
  pool,
  onPlace,
  onRemove,
  submitted,
}: {
  english: string;
  placed: string[];
  pool: string[];
  onPlace: (i: number) => void;
  onRemove: (i: number) => void;
  submitted: boolean;
}) {
  return (
    <div className="flex flex-col gap-4">
      <span className="seal-label text-ink-3">Build the sentence</span>
      <p className="text-[15px] leading-relaxed text-ink">{english}</p>
      <div
        className="flex min-h-14 flex-wrap items-center gap-1.5 rounded-card border border-dashed border-strong/50 bg-subtle p-2"
        aria-label="Your sentence"
      >
        {placed.length === 0 ? (
          <span className="px-1 text-[12px] text-ink-3">Click the words below in order…</span>
        ) : (
          placed.map((tok, i) => (
            <button
              key={`${tok}-${i}`}
              type="button"
              disabled={submitted}
              onClick={() => onRemove(i)}
              className="rounded-chip border border-hairline bg-surface px-2.5 py-1 font-hanzi text-[15px] text-ink state-change hover:border-cinnabar"
              title="Remove this word"
            >
              {tok}
            </button>
          ))
        )}
      </div>
      <div className="flex flex-wrap gap-1.5" aria-label="Word pool">
        {pool.map((tok, i) => (
          <button
            key={`${tok}-${i}`}
            type="button"
            disabled={submitted}
            onClick={() => onPlace(i)}
            className="rounded-chip border border-hairline bg-surface px-2.5 py-1 font-hanzi text-[15px] text-ink-2 state-change hover:border-strong hover:text-ink"
          >
            {tok}
          </button>
        ))}
      </div>
    </div>
  );
}

function shuffleLocal<T>(arr: readonly T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
