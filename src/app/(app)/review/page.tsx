'use client';

/**
 * Review — "Adaptive FSRS Session".
 *
 * Session flow: user-initiated queue load (dueCards, capped by
 * settings.sessionLength) → per-card generated exercise (deterministic from
 * dictionary/HSK/example data) → submit → verdict → FSRS rating bar (fixed
 * bottom dock, fits the viewport) → next card → summary + AI handoff export.
 *
 * Keyboard: 1–4 select MC options / rate Again..Easy after the answer;
 * Enter/Space submits (Good in verdict — Anki convention); R replays audio;
 * H reveals a hint. All keys are guarded while typing in inputs.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { cn } from '@/lib/utils';
import { Rating, type Grade } from 'ts-fsrs';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { dueByTrack, dueCards, dueCount, rateCard } from '@/lib/fsrs/fsrs';
import type { DueCard } from '@/lib/fsrs/fsrs';
import { useSettings } from '@/lib/settings/store';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { Button } from '@/components/ui/button';
import {
  buildExercise,
  gradeClozeAnswer,
  gradePinyinTyped,
  gradeTones,
  speakChinese,
  type ReviewExercise,
} from '@/components/review/exercise-data';
import { SessionIntro } from '@/components/review/SessionIntro';
import { SessionSummary, type SessionResult } from '@/components/review/SessionSummary';
import { RatingBar } from '@/components/review/RatingBar';
import { RecognitionMc } from '@/components/review/RecognitionMc';
import { PinyinRecall } from '@/components/review/PinyinRecall';
import { ContextualCloze } from '@/components/review/ContextualCloze';
import { WritingExercise } from '@/components/review/WritingExercise';
import { MeaningRecall } from '@/components/review/MeaningRecall';
import {
  ExplainStrip,
  HintPanel,
  KeyHintsRow,
  KindChip,
  SessionHeader,
} from '@/components/review/ReviewBits';

type Phase = 'intro' | 'card' | 'summary';

/** What the fixed bottom dock must render (UI/UX audit §4 HIGH — no dead end). */
export type ReviewDockAction = 'submit' | 'rate' | 'recovery';

/**
 * V5.8 blind-front gate (§1.5): FSRS metadata (the ExplainStrip — stability,
 * state, due reason, track) and any reveal-only content render ONLY after the
 * learner revealed the answer. Pure helper so the gate is unit-testable.
 */
export function revealsMetadata(submitted: boolean): boolean {
  return submitted;
}

/** Self-assessed kinds flip the front→back card via an explicit Reveal. */
export function isSelfAssessed(kind: string): boolean {
  return kind === 'meaning-recall' || kind === 'writing';
}

/**
 * Dock gating for every review card state:
 *  - 'error'    → recovery actions (Retry exercise / Skip this card)
 *  - 'rate'     → FSRS RatingBar (only after an answer was submitted)
 *  - 'submit'   → the answer draft row (Submit stays gated by canSubmit)
 */
export function reviewDockAction(
  exStatus: 'loading' | 'error' | 'ready',
  submitted: boolean,
): ReviewDockAction {
  if (exStatus === 'error') return 'recovery';
  if (submitted) return 'rate';
  return 'submit';
}

type ExState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; data: ReviewExercise };

type Answer = {
  input: string;
  selected: number | null;
  tones: (number | null)[];
  hint: boolean;
  submitted: boolean;
  correct: boolean | null;
  selfAssessed: boolean;
  response: string;
  expected: string;
};

const initialAnswer = (): Answer => ({
  input: '',
  selected: null,
  tones: [],
  hint: false,
  submitted: false,
  correct: null,
  selfAssessed: false,
  response: '',
  expected: '',
});

export default function ReviewPage() {
  const router = useRouter();
  const { settings, update } = useSettings();
  // V5.8 — Front Pinyin (default OFF) + blind-front chrome
  const frontPinyin = settings?.frontPinyin === true;
  const setFrontPinyin = (on: boolean) => void update({ frontPinyin: on });
  const sessionLength = settings?.sessionLength ?? 18;

  const dueStats = useLiveQuery(async () => {
    const [due, by] = await Promise.all([dueCount(), dueByTrack()]);
    return { due, by };
  }, []);
  const due = dueStats?.due ?? null;
  const byTrack = dueStats?.by ?? {};

  const [phase, setPhase] = React.useState<Phase>('intro');
  const [queue, setQueue] = React.useState<DueCard[]>([]);
  const [index, setIndex] = React.useState(0);
  const [ex, setEx] = React.useState<ExState>({ status: 'loading' });
  const [ans, setAns] = React.useState<Answer>(initialAnswer());
  const [results, setResults] = React.useState<SessionResult[]>([]);
  const [starting, setStarting] = React.useState(false);
  const [ratingBusy, setRatingBusy] = React.useState(false);
  const [startError, setStartError] = React.useState(false);
  const [ratingSaveFailed, setRatingSaveFailed] = React.useState(false);
  const [buildAttempt, setBuildAttempt] = React.useState(0);
  // speechSynthesis support — mirrors SpeakerButton's honesty: an unsupported
  // browser shows a disabled Replay instead of a silent no-op button
  const [speechSupported, setSpeechSupported] = React.useState(true);
  React.useEffect(() => {
    setSpeechSupported(typeof window !== 'undefined' && 'speechSynthesis' in window);
  }, []);

  const card = queue[index] as DueCard | undefined;

  const start = React.useCallback(async () => {
    if (starting) return;
    setStarting(true);
    setStartError(false);
    try {
      const cards = await dueCards(undefined, sessionLength);
      setQueue(cards);
      setIndex(0);
      setResults([]);
      if (cards.length > 0) setPhase('card');
    } catch (e) {
      // intro banner below carries the actionable retry
      console.error('session start failed', e);
      setStartError(true);
    } finally {
      setStarting(false);
    }
  }, [sessionLength, starting]);

  // Build the current card's exercise (async — setState only in callbacks).
  React.useEffect(() => {
    if (phase !== 'card') return;
    const c = queue[index];
    if (!c) return;
    let alive = true;
    buildExercise(c)
      .then((data) => {
        if (!alive) return;
        setEx({ status: 'ready', data });
        setAns({
          ...initialAnswer(),
          tones: data.kind === 'pinyin-recall' ? data.syllables.map(() => null) : [],
        });
      })
      .catch(() => {
        if (alive) setEx({ status: 'error' });
      });
    return () => {
      alive = false;
    };
  }, [phase, index, queue, buildAttempt]);

  // Recovery for a failed build: retry re-runs the effect above for the same
  // card (buildAttempt bumps its deps — no silent retry loop, only on click);
  // skip advances the session state only — no attempt row, no FSRS grading,
  // same precedent as GuidedPractice's auto-skip on missing stroke data.
  const retryBuild = React.useCallback(() => {
    setEx({ status: 'loading' });
    setBuildAttempt((n) => n + 1);
  }, []);

  const skipCard = React.useCallback(() => {
    if (index + 1 >= queue.length) {
      setPhase('summary');
    } else {
      // reset-to-next exactly like rate(), minus the attempt/FSRS writes
      setEx({ status: 'loading' });
      setAns(initialAnswer());
      setIndex((i) => i + 1);
    }
  }, [index, queue]);

  const canSubmit = React.useMemo(() => {
    if (ex.status !== 'ready' || ans.submitted) return false;
    switch (ex.data.kind) {
      case 'recognition-mc':
        return ans.selected !== null;
      case 'pinyin-recall':
        return (
          ans.input.trim().length > 0 ||
          (ans.tones.length > 0 && ans.tones.every((t) => t !== null))
        );
      case 'contextual-cloze':
        return ans.input.trim().length > 0;
      default:
        return true;
    }
  }, [ex, ans]);

  const submit = React.useCallback(async () => {
    if (ex.status !== 'ready' || ans.submitted) return;
    const data = ex.data;
    switch (data.kind) {
      case 'recognition-mc': {
        if (ans.selected === null) return;
        const correct = ans.selected === data.answerIndex;
        setAns((a) => ({
          ...a,
          submitted: true,
          correct,
          response: data.options[a.selected ?? 0] ?? '',
          expected: data.english,
        }));
        return;
      }
      case 'pinyin-recall': {
        const typed = ans.input.trim();
        const tonesSet = ans.tones.length > 0 && ans.tones.every((t) => t !== null);
        if (!typed && !tonesSet) return;
        if (typed) {
          const g = gradePinyinTyped(typed, data.numbered);
          setAns((a) => ({
            ...a,
            submitted: true,
            correct: g.correct,
            response: typed,
            expected: data.marked || data.numbered,
          }));
        } else {
          const t = ans.tones as number[];
          const correct = gradeTones(t, data.tones);
          setAns((a) => ({
            ...a,
            submitted: true,
            correct,
            response: `tones ${t.join('-')}`,
            expected: `${data.marked || data.numbered} (tones ${data.tones.join('-')})`,
          }));
        }
        return;
      }
      case 'contextual-cloze': {
        const typed = ans.input.trim();
        if (!typed) return;
        const correct = await gradeClozeAnswer(typed, data.accepted);
        setAns((a) => ({ ...a, submitted: true, correct, response: typed, expected: data.accepted[0] }));
        return;
      }
      default: {
        // writing / meaning-recall — reveal + self-grade via the rating bar
        setAns((a) => ({
          ...a,
          submitted: true,
          correct: null,
          selfAssessed: true,
          response: 'self-assessed',
          expected: data.hanzi,
        }));
      }
    }
  }, [ex, ans]);

  const rate = React.useCallback(
    async (g: Grade) => {
      if (!ans.submitted || ratingBusy || ex.status !== 'ready') return;
      const c = queue[index];
      if (!c) return;
      const data = ex.data;
      const correct = ans.selfAssessed ? g >= Rating.Good : (ans.correct ?? false);
      const result: SessionResult = {
        word: c.itemKey,
        track: c.track,
        rating: g,
        correct,
        response: ans.response,
        expected: ans.expected,
        pinyin: data.marked || undefined,
        english: data.english || undefined,
      };
      setResults((r) => [...r, result]);
      setRatingBusy(true);
      try {
        await rateCard(c, g, { exerciseKind: data.kind, response: ans.response });
        setRatingSaveFailed(false); // a later successful save clears any stale notice
      } catch (e) {
        // keep the session moving, but say so: the rating never reached the
        // scheduler — the card will reappear as due (no retry, no fabricated save)
        console.error('rateCard failed', e);
        setRatingSaveFailed(true);
      } finally {
        setRatingBusy(false);
      }
      if (index + 1 >= queue.length) {
        setPhase('summary');
      } else {
        // reset the card area for the next card; the effect below builds it
        setEx({ status: 'loading' });
        setAns(initialAnswer());
        setIndex((i) => i + 1);
      }
    },
    [ans, ratingBusy, ex, queue, index],
  );

  // Global keyboard: 1–4 (option pick / rating), Enter/Space (submit / Good),
  // R (replay), H (hint). Guarded while typing in inputs.
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const typing =
        !!target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      const onInteractive =
        !!target && !!target.closest('button, a, select, [role="button"]');

      if (phase === 'intro') {
        if ((e.key === 'Enter' || e.key === ' ') && !typing && !onInteractive) {
          e.preventDefault();
          void start();
        }
        return;
      }
      if (phase === 'summary') {
        if ((e.key === 'Enter' || e.key === ' ') && !typing && !onInteractive) {
          e.preventDefault();
          router.push('/');
        }
        return;
      }
      if (typing) return;

      if (e.key === 'Enter' || e.key === ' ') {
        if (onInteractive) return; // native activation for focused controls
        e.preventDefault();
        if (ex.status === 'error') retryBuild();
        else if (!ans.submitted) void submit();
        else void rate(Rating.Good);
        return;
      }
      if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        if (card) speakChinese(card.itemKey);
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        e.preventDefault();
        setAns((a) => ({ ...a, hint: !a.hint }));
        return;
      }
      if (e.key >= '1' && e.key <= '4') {
        const n = Number(e.key) as 1 | 2 | 3 | 4;
        if (ans.submitted) {
          e.preventDefault();
          void rate(n);
        } else if (ex.status === 'ready' && ex.data.kind === 'recognition-mc' && n <= ex.data.options.length) {
          e.preventDefault();
          setAns((a) => ({ ...a, selected: n - 1 }));
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, ans, ex, card, submit, rate, retryBuild, start, router]);

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  if (phase === 'intro') {
    return (
      <div className="h-full overflow-y-auto" data-hanzi-selectable>
        {/* v5.5 bilingual page title lockup — 温故 / Spaced Repetition (FSRS).
            The intro is the workspace front door; once a session starts the
            progress header + rating dock own the screen (unchanged). */}
        <header className="mx-auto w-full max-w-[720px] px-4 pt-8 sm:px-6">
          <div className="border-b border-hairline pb-5">
            <div
              className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
              style={{ color: 'var(--accent-gold)' }}
            >
              Spaced Repetition · 温故
            </div>
            <div className="mt-2">
              <HanziChrome hanzi="温故" en="Spaced Repetition (FSRS)" size={26} />
            </div>
          </div>
        </header>
        {startError && (
          <div className="mx-auto w-full max-w-[720px] px-4 pt-8 sm:px-6">
            <div className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
              <p className="text-[13px] font-semibold text-cinnabar">
                Session failed to start — the due-card queue could not be loaded.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button variant="outline" size="sm" onClick={() => void start()} disabled={starting}>
                  Retry
                </Button>
              </div>
            </div>
          </div>
        )}
        <SessionIntro
          due={due}
          byTrack={byTrack}
          sessionLength={sessionLength}
          loading={starting}
          onStart={() => void start()}
        />
      </div>
    );
  }

  if (phase === 'summary') {
    return (
      <div className="h-full overflow-y-auto">
        <SessionSummary results={results} onDone={() => router.push('/')} />
      </div>
    );
  }

  if (!card) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6">
        <EmptyStateCard title="No cards due">
          <p>The queue came back empty — every card is either buried or scheduled for later.</p>
        </EmptyStateCard>
      </div>
    );
  }

  // honest hints: in the error state submit is gated, so the not-submitted
  // labels would lie — show the recovery affordance instead
  const kindHintKeys =
    ex.status === 'error'
      ? [
          { label: 'Enter', hint: 'retry build' },
          { label: 'R', hint: 'replay audio' },
        ]
      : ans.submitted
      ? [
          { label: '1', hint: 'Again' },
          { label: '2', hint: 'Hard' },
          { label: '3', hint: 'Good' },
          { label: '4', hint: 'Easy' },
          { label: 'Space', hint: 'Good' },
        ]
      : [
          { label: 'Enter', hint: 'submit answer' },
          { label: 'R', hint: 'replay audio' },
          { label: 'H', hint: 'hint' },
        ];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <SessionHeader index={index + 1} total={queue.length} />

      {/* Scrollable card area — the dock below never scrolls away */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6" data-hanzi-selectable>
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-4 pb-2">
          {/* Metadata bar + V5.8 blind-front controls */}
          {ex.status === 'ready' && isSelfAssessed(ex.data.kind) && (
            <span
              className="inline-flex items-center gap-1.5 rounded-chip border border-jade/40 bg-jade-soft px-2 py-0.5 font-mono text-[10px] text-jade"
              title="Zero spoilers: notes, definitions, examples and FSRS metadata stay hidden until you reveal"
            >
              ● Blind front — hidden until reveal
            </span>
          )}
          {ex.status === 'ready' && isSelfAssessed(ex.data.kind) && (
            <button
              type="button"
              onClick={() => setFrontPinyin(!frontPinyin)}
              aria-pressed={frontPinyin}
              title="Show pinyin on the card FRONT before reveal (spoiler: mild)"
              className={cn(
                'state-change rounded-chip border px-2 py-0.5 font-mono text-[10px]',
                frontPinyin ? 'border-ochre/50 bg-ochre-soft text-ochre' : 'border-hairline text-ink-3 hover:border-strong hover:text-ink-2',
              )}
            >
              Front Pinyin: {frontPinyin ? 'ON' : 'OFF'}
            </button>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {ex.status === 'ready' ? (
              <KindChip kind={ex.data.kind} />
            ) : (
              <span className="font-mono text-[11px] text-ink-3">building exercise…</span>
            )}
            {card.traditional && card.traditional !== card.itemKey && (
              <span className="font-mono text-[11px] text-ink-3">trad. {card.traditional}</span>
            )}
            <span className="ml-auto flex items-center gap-1.5">
              <Button
                variant="ghost"
                size="xs"
                onClick={() => speakChinese(card.itemKey)}
                disabled={!speechSupported}
                aria-label="Replay audio (R)"
                title={speechSupported ? 'Replay audio (R)' : 'speechSynthesis unavailable in this browser — audio replay disabled'}
              >
                Replay
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setAns((a) => ({ ...a, hint: !a.hint }))}
                disabled={ex.status !== 'ready' || ans.submitted}
                aria-label="Show hint (H)"
                title="Show hint (H)"
              >
                Hint
              </Button>
            </span>
          </div>

          {/* Focal review card */}
          <article className="glass-card focal-frame p-2 sm:p-3" data-tour="review-stage">
            <div className="flex flex-col gap-4 rounded-chip border border-hairline p-4 sm:p-6">
              {ex.status === 'loading' && (
                <div className="flex flex-col gap-3" aria-label="Building exercise">
                  <div className="skeleton h-14 w-40" />
                  <div className="skeleton h-6 w-3/4" />
                  <div className="skeleton h-9 w-full" />
                </div>
              )}
              {ex.status === 'error' && (
                <div className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3" role="alert">
                  <p className="text-[13px] font-semibold text-cinnabar">
                    Exercise generation failed (dictionary lookup). Retry the build, or skip
                    this card — a skipped card records no attempt.
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Button variant="outline" size="sm" onClick={retryBuild}>
                      Retry
                    </Button>
                    <Button variant="subtle" size="sm" onClick={skipCard}>
                      Skip this card
                    </Button>
                  </div>
                </div>
              )}
              {ex.status === 'ready' && (
                <ExerciseBody data={ex.data} ans={ans} setAns={setAns} submit={() => void submit()} frontPinyin={frontPinyin} />
              )}
              {ans.hint && ex.status === 'ready' && <HintPanel text={ex.data.hint} />}
            </div>
          </article>

          {/* Explainability strip */}
          {revealsMetadata(ans.submitted) && <ExplainStrip card={card} />}

          <KeyHintsRow keys={kindHintKeys} className="px-1" />
        </div>
      </div>

      {/* persistence-failure notice — honest + dismissible, never blocks the session */}
      {ratingSaveFailed && (
        <div
          className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-cinnabar/40 bg-cinnabar-soft px-4 py-2 sm:px-6"
          role="alert"
        >
          <p className="text-[12px] font-semibold text-cinnabar">
            Last rating was NOT saved — the card will reappear as due.
          </p>
          <Button variant="subtle" size="xs" onClick={() => setRatingSaveFailed(false)}>
            Dismiss
          </Button>
        </div>
      )}

      {/* Fixed bottom dock — rating bar always fits the viewport (sticky
          bottom-0 keeps it pinned even if the outer pane scrolls) */}
      <div className="glass-nav sticky bottom-0 shrink-0 border-t border-hairline px-4 py-3 sm:px-6">
        <div className="mx-auto w-full max-w-[720px]">
          {!ans.submitted ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Button variant="primary" onClick={() => void submit()} disabled={!canSubmit}>
                Submit answer
              </Button>
              <KeyHintsRow keys={kindHintKeys} />
            </div>
          ) : (
            <RatingBar card={card} onRate={(g) => void rate(g)} busy={ratingBusy} />
          )}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Exercise switch — per-kind body inside the focal card
// ---------------------------------------------------------------------------

function ExerciseBody({
  data,
  ans,
  setAns,
  submit,
  frontPinyin = false,
}: {
  data: ReviewExercise;
  ans: Answer;
  setAns: React.Dispatch<React.SetStateAction<Answer>>;
  submit: () => void;
  /** V5.8 §1.5 — show pinyin on the card FRONT before reveal (default OFF) */
  frontPinyin?: boolean;
}) {
  switch (data.kind) {
    case 'recognition-mc':
      return (
        <RecognitionMc
          ex={data}
          selected={ans.selected}
          onSelect={(i) => setAns((a) => ({ ...a, selected: i }))}
          submitted={ans.submitted}
          correct={ans.correct}
          response={ans.response}
          expected={ans.expected}
        />
      );
    case 'pinyin-recall':
      return (
        <PinyinRecall
          ex={data}
          input={ans.input}
          onInput={(v) => setAns((a) => ({ ...a, input: v }))}
          tones={ans.tones}
          onTone={(si, tone) =>
            setAns((a) => {
              const tones = [...a.tones];
              tones[si] = tone;
              return { ...a, tones };
            })
          }
          submitted={ans.submitted}
          correct={ans.correct}
          response={ans.response}
          expected={ans.expected}
          onSubmit={submit}
        />
      );
    case 'contextual-cloze':
      return (
        <ContextualCloze
          ex={data}
          input={ans.input}
          onInput={(v) => setAns((a) => ({ ...a, input: v }))}
          submitted={ans.submitted}
          correct={ans.correct}
          response={ans.response}
          expected={ans.expected}
          onSubmit={submit}
        />
      );
    case 'writing':
      return <WritingExercise ex={data} submitted={ans.submitted} />;
    default:
      return <MeaningRecall ex={data} submitted={ans.submitted} />;
  }
}
