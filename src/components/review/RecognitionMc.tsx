'use client';

/**
 * recognition-mc exercise — hanzi + audio, 4 English options (1 correct
 * first-definition + 3 real dictionary distractors), keyboard 1–4 selects.
 */
import * as React from 'react';
import type { ReviewExercise } from './exercise-data';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { VerdictPanel } from './ReviewBits';
import { cn } from '@/lib/utils';

type McData = Extract<ReviewExercise, { kind: 'recognition-mc' }>;

export function RecognitionMc({
  ex,
  selected,
  onSelect,
  submitted,
  correct,
  response,
  expected,
}: {
  ex: McData;
  selected: number | null;
  onSelect: (i: number) => void;
  submitted: boolean;
  correct: boolean | null;
  response: string;
  expected: string;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="seal-label text-ink-3">Listen · recognize the word</span>
          <span
            className="font-hanzi text-[40px] font-semibold leading-[1.2] text-ink sm:text-[56px]"
            lang="zh"
          >
            {ex.hanzi}
          </span>
        </div>
        <SpeakerButton text={ex.hanzi} label={`Hear ${ex.hanzi} spoken`} />
      </div>

      <p className="text-sm text-ink-2">Choose the English definition:</p>

      <ul className="flex flex-col gap-2">
        {ex.options.map((opt, i) => {
          const isSelected = selected === i;
          const isAnswer = submitted && i === ex.answerIndex;
          const isWrongPick = submitted && isSelected && i !== ex.answerIndex;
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
                )}
              >
                <kbd className="keycap shrink-0">{i + 1}</kbd>
                <span className="min-w-0 break-words leading-relaxed">{opt}</span>
              </button>
            </li>
          );
        })}
      </ul>

      {submitted && correct !== null && (
        <VerdictPanel
          correct={correct}
          response={response}
          expected={expected}
          extra={
            <div className="rounded-chip border border-hairline bg-inspector px-3 py-2">
              <div className="font-mono text-[13px] text-ink-2">{ex.marked || ex.numbered}</div>
              {ex.senses.length > 0 && (
                <ul className="mt-1.5 flex flex-col gap-0.5 text-[13px] text-ink-2">
                  {ex.senses.map((s, i) => (
                    <li key={i} className="break-words">
                      · {s}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          }
        />
      )}
    </div>
  );
}
