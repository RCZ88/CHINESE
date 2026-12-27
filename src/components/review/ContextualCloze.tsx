'use client';

/**
 * contextual-cloze exercise — a real Tatoeba example with the target word
 * blanked out; the learner types the word (traditional accepted via the
 * simplification map).
 */
import * as React from 'react';
import type { ReviewExercise } from './exercise-data';
import { Input } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { VerdictPanel } from './ReviewBits';

type ClozeData = Extract<ReviewExercise, { kind: 'contextual-cloze' }>;

export function ContextualCloze({
  ex,
  input,
  onInput,
  submitted,
  correct,
  response,
  expected,
  onSubmit,
}: {
  ex: ClozeData;
  input: string;
  onInput: (v: string) => void;
  submitted: boolean;
  correct: boolean | null;
  response: string;
  expected: string;
  onSubmit: () => void;
}) {
  const [head, tail] = splitOnBlank(ex.sentenceZh);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <span className="seal-label text-ink-3">Produce the word in context</span>
        <p className="hanzi-reader break-words text-ink" lang="zh">
          {head}
          <span
            className="mx-1 inline-flex min-w-[4em] items-center justify-center rounded-chip border-b-2 border-cinnabar bg-cinnabar-soft px-2 py-0.5 font-hanzi text-[22px] leading-[1.6] text-cinnabar"
            aria-label="blank for the target word"
          >
            ____
          </span>
          {tail}
        </p>
        <p className="text-sm text-ink-3">{ex.sentenceEn}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="cloze-answer" className="text-[13px] text-ink-2">
          Type the word that fills the blank
        </label>
        <Input
          id="cloze-answer"
          className="h-10 font-hanzi text-[18px]"
          value={input}
          disabled={submitted}
          placeholder="目标词"
          autoComplete="off"
          spellCheck={false}
          lang="zh"
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onSubmit();
            }
          }}
        />
      </div>

      {submitted && correct !== null && (
        <VerdictPanel
          correct={correct}
          response={response}
          expected={expected}
          extra={
            <div className="flex items-start gap-3 rounded-chip border border-hairline bg-inspector px-3 py-2">
              <SpeakerButton text={ex.sentenceZh.replace('____', ex.hanzi)} label="Hear the full sentence" />
              <div className="min-w-0">
                <p className="hanzi-reader break-words text-ink" lang="zh">
                  {head}
                  <span className="mx-0.5 border-b-2 border-jade font-semibold text-jade">{ex.hanzi}</span>
                  {tail}
                </p>
                <p className="mt-0.5 font-mono text-[12px] text-ink-3">
                  {ex.marked || ex.numbered}
                  {ex.senses[0] ? ` · ${ex.senses[0]}` : ''}
                </p>
              </div>
            </div>
          }
        />
      )}
    </div>
  );
}

function splitOnBlank(sentence: string): [string, string] {
  const at = sentence.indexOf('____');
  if (at === -1) return [sentence, ''];
  return [sentence.slice(0, at), sentence.slice(at + 4)];
}
