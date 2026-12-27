'use client';

/**
 * pinyin-recall exercise — type the pinyin (numbered "zhu4 yi4", marked
 * "zhù yì", or toneless) OR set a tone 1–5 per syllable via buttons; both
 * grade against the dictionary reading.
 */
import * as React from 'react';
import type { ReviewExercise } from './exercise-data';
import { Input } from '@/components/ui/controls';
import { VerdictPanel } from './ReviewBits';
import { cn } from '@/lib/utils';

type PinyinData = Extract<ReviewExercise, { kind: 'pinyin-recall' }>;

export function PinyinRecall({
  ex,
  input,
  onInput,
  tones,
  onTone,
  submitted,
  correct,
  response,
  expected,
  onSubmit,
}: {
  ex: PinyinData;
  input: string;
  onInput: (v: string) => void;
  tones: (number | null)[];
  onTone: (syllable: number, tone: number) => void;
  submitted: boolean;
  correct: boolean | null;
  response: string;
  expected: string;
  onSubmit: () => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <span className="seal-label text-ink-3">Recall the pinyin</span>
        <span className="font-hanzi text-[40px] font-semibold leading-[1.2] text-ink sm:text-[56px]" lang="zh">
          {ex.hanzi}
        </span>
        {ex.english && <p className="text-sm text-ink-2">“{ex.english}”</p>}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="pinyin-answer" className="text-[13px] text-ink-2">
          Type the pinyin — numbered (zhu4 yi4) or marked (zhù yì)
        </label>
        <Input
          id="pinyin-answer"
          className="h-10 font-mono text-[15px]"
          value={input}
          disabled={submitted}
          placeholder="zhu4 yi4 / zhù yì"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          onChange={(e) => onInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              onSubmit();
            }
          }}
        />
      </div>

      <fieldset className="flex flex-col gap-2" disabled={submitted}>
        <legend className="mb-0.5 text-[13px] text-ink-2">…or set a tone per syllable</legend>
        <div className="flex flex-col gap-2">
          {ex.syllables.map((syl, si) => (
            <div key={si} className="flex flex-wrap items-center gap-1.5">
              <span className="w-20 shrink-0 font-mono text-[13px] text-ink-2">{syl}</span>
              {[1, 2, 3, 4, 5].map((tone) => {
                const active = tones[si] === tone;
                return (
                  <button
                    key={tone}
                    type="button"
                    onClick={() => onTone(si, tone)}
                    aria-pressed={active}
                    aria-label={`Syllable ${syl} tone ${tone}`}
                    className={cn(
                      'h-7 w-7 rounded-chip border font-mono text-[12px] state-change',
                      active
                        ? 'border-jade bg-jade-soft text-jade'
                        : 'border-hairline bg-surface text-ink-3 hover:border-strong hover:text-ink-2',
                    )}
                  >
                    {tone}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </fieldset>

      {submitted && correct !== null && (
        <VerdictPanel
          correct={correct}
          response={response}
          expected={expected}
          extra={
            <div className="rounded-chip border border-hairline bg-inspector px-3 py-2 font-mono text-[12px] text-ink-2">
              Citation tones: {ex.tones.join(' - ')} · {ex.marked}
            </div>
          }
        />
      )}
    </div>
  );
}
