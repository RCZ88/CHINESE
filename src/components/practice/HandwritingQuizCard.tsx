'use client';

/**
 * HandwritingQuizCard — one-character hanzi-writer quiz inside a practice
 * runner. Follows the GuidedPractice pattern strictly: LOCAL char data only
 * (db.charGraphics → { strokes, medians }) via charDataLoader, no network
 * fetches ever. Quiz completion reports the mistake count (correct = zero
 * mistakes, the GuidedPractice precedent); a character without local stroke
 * data is reported honestly — the runner offers Skip instead of faking.
 */
import * as React from 'react';
import { db } from '@/lib/db/db';
import { cssVarColor } from '@/components/hwshared/bits';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type HanziWriterInstance = import('hanzi-writer').default;
type HanziWriterCtor = typeof import('hanzi-writer').default;

export function HandwritingQuizCard({
  char,
  word,
  onComplete,
  onMissing,
}: {
  char: string;
  word?: string;
  /** fired once per completed quiz — mistakes is hanzi-writer's totalMistakes */
  onComplete: (mistakes: number) => void;
  /** fired when the char has no local stroke data (honest missing state) */
  onMissing: () => void;
}) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const writerRef = React.useRef<HanziWriterInstance | null>(null);
  // stable callbacks via refs — the writer must NOT be recreated because a
  // parent re-rendered with a fresh callback identity (refs updated in effects)
  const onCompleteRef = React.useRef(onComplete);
  const onMissingRef = React.useRef(onMissing);
  React.useEffect(() => {
    onCompleteRef.current = onComplete;
    onMissingRef.current = onMissing;
  }, [onComplete, onMissing]);
  const [totalStrokes, setTotalStrokes] = React.useState(0);
  const [progress, setProgress] = React.useState<{ done: number; mistakes: number } | null>(null);
  const [done, setDone] = React.useState<{ mistakes: number } | null>(null);
  const [missing, setMissing] = React.useState(false);
  const [peek, setPeek] = React.useState(false);
  const [themeKey, setThemeKey] = React.useState(0);

  // theme change → rebuild the writer with the new palette (GuidedPractice)
  React.useEffect(() => {
    const obs = new MutationObserver(() => setThemeKey((k) => k + 1));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const startQuiz = React.useCallback((writer: HanziWriterInstance) => {
    setDone(null);
    setProgress({ done: 0, mistakes: 0 });
    void writer.quiz({
      onCorrectStroke: (d) => setProgress({ done: d.strokeNum + 1, mistakes: d.totalMistakes }),
      onMistake: (d) => setProgress({ done: d.strokeNum, mistakes: d.totalMistakes }),
      onComplete: (summary) => {
        setDone({ mistakes: summary.totalMistakes });
        onCompleteRef.current(summary.totalMistakes);
      },
    });
  }, []);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let cancelled = false;
    el.replaceChildren();
    setTotalStrokes(0);
    setDone(null);
    setProgress(null);
    setMissing(false);

    const run = async () => {
      const graphic = await db.charGraphics.get(char);
      if (cancelled) return;
      if (!graphic) {
        setMissing(true);
        writerRef.current = null;
        onMissingRef.current();
        return;
      }
      setMissing(false);
      setTotalStrokes(graphic.st.length);
      const { default: HanziWriter } = (await import('hanzi-writer')) as { default: HanziWriterCtor };
      if (cancelled || !el.isConnected) return;
      const size = Math.min(380, Math.max(260, Math.round(el.clientWidth || 360)));
      const writer = HanziWriter.create(el, char, {
        width: size,
        height: size,
        padding: 8,
        showCharacter: false,
        showOutline: true,
        strokeColor: cssVarColor('--ink', '#1A1D21'),
        outlineColor: cssVarColor('--strong', '#C9C3B6'),
        highlightColor: cssVarColor('--jade', '#2F6F5E'),
        drawingColor: cssVarColor('--cinnabar', '#B83B32'),
        strokeAnimationSpeed: 1.4,
        delayBetweenStrokes: 120,
        leniency: 1.1,
        charDataLoader: (target, onFinish, onError) => {
          void db.charGraphics.get(target).then((g) => {
            if (g) onFinish({ strokes: g.st, medians: g.md });
            else onError?.(new Error(`No local stroke data for ${target}`));
          });
        },
      });
      writerRef.current = writer;
      // peek toggle: re-create with the character visible
      if (peek) writer.showCharacter();
      startQuiz(writer);
    };
    void run();
    return () => {
      cancelled = true;
      writerRef.current = null;
    };
  }, [char, themeKey, peek, startQuiz]);

  return (
    <div className="flex flex-col gap-3" aria-label={`Handwriting quiz for ${char}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-2">
          Write <span className="font-hanzi text-lg text-ink">{char}</span>
          {word && word.length > 1 ? (
            <span className="ml-1 font-mono text-[11px] text-ink-3">from “{word}”</span>
          ) : null} — trace the strokes in order.
        </p>
        <div className="flex items-center gap-2">
          <Button size="xs" variant="ghost" onClick={() => setPeek((p) => !p)} disabled={missing}>
            {peek ? 'Hide character' : 'Peek'}
          </Button>
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setDone(null);
              if (writerRef.current) startQuiz(writerRef.current);
            }}
            disabled={missing}
          >
            Restart quiz
          </Button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="flex min-h-[300px] w-full items-center justify-center rounded-card border border-hairline bg-inspector p-2"
        aria-label="Hanzi Writer stage"
      />

      {missing ? (
        <p className="text-xs leading-relaxed text-cinnabar" role="status">
          No local stroke data for “{char}” — it is not in the Make-Me-A-Hanzi graphics pack.
          Nothing is faked here; skip this character (no attempt recorded).
        </p>
      ) : null}

      {progress && !done && !missing ? (
        <div className="w-full max-w-[380px] self-center">
          <div className="flex items-center justify-between text-[11px] text-ink-2">
            <span className="font-mono">
              stroke {Math.min(progress.done + 1, totalStrokes)} of {totalStrokes}
            </span>
            <span className="font-mono">
              {progress.mistakes} mistake{progress.mistakes === 1 ? '' : 's'}
            </span>
          </div>
          <div
            className="mt-1 flex h-1.5 gap-px overflow-hidden rounded-chip bg-subtle"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={totalStrokes}
            aria-valuenow={progress.done}
          >
            {Array.from({ length: totalStrokes }, (_, i) => (
              <div
                key={i}
                className={cn(
                  'h-full flex-1',
                  i < progress.done ? 'bg-jade' : i === progress.done ? 'bg-ochre' : 'bg-transparent',
                )}
              />
            ))}
          </div>
        </div>
      ) : null}

      {done ? (
        <div
          role="status"
          className={
            done.mistakes === 0
              ? 'rounded-card border border-jade/40 bg-jade-soft px-3 py-2 text-xs text-jade'
              : 'rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2 text-xs text-ochre'
          }
        >
          {done.mistakes === 0
            ? 'Quiz clean — recording this as a correct attempt.'
            : `Completed with ${done.mistakes} mistake${done.mistakes === 1 ? '' : 's'} — recording this as an incorrect attempt (restart to try again before continuing).`}
        </div>
      ) : null}
    </div>
  );
}
