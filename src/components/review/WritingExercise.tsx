'use client';

/**
 * writing exercise — English + pinyin prompt, an empty Tian-Zi-Ge plate to
 * write on (pointing at the handwriting practice page), reveal + honest
 * self-assessment. No fake stroke recognition here.
 *
 * V5.8 blind-front (§1.5): the hanzi stays STRICTLY off the front face
 * (only the English/pinyin prompt + empty plate); on reveal the wax seal
 * stamps in and the target hanzi appears on the plate.
 */
import * as React from 'react';
import Link from 'next/link';
import { PenLine } from 'lucide-react';
import type { ReviewExercise } from './exercise-data';
import { TianZiGe } from '@/components/ui/TianZiGe';
import { WaxSeal } from './MeaningRecall';

type WritingData = Extract<ReviewExercise, { kind: 'writing' }>;

export function WritingExercise({ ex, submitted }: { ex: WritingData; submitted: boolean }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1.5">
        <span className="seal-label text-ink-3">Write it from memory</span>
        <p className="text-[18px] font-medium leading-snug text-ink">
          {ex.english || '(no dictionary definition)'}
        </p>
        <p className="font-mono text-[15px] text-ink-2">{ex.marked || ex.numbered}</p>
      </div>

      <div className="flex flex-wrap items-start gap-4">
        {submitted ? (
          <TianZiGe char={ex.hanzi.slice(0, 1)} size={160} cornerTicks className="state-change" />
        ) : (
          <TianZiGe size={160} />
        )}
        <div className="flex min-w-0 flex-col gap-2">
          <p className="max-w-[280px] text-[13px] leading-relaxed text-ink-2">
            Write it on the handwriting practice page, or trace it in the air — then reveal and
            self-grade honestly.
          </p>
          <Link
            href="/handwriting"
            className="inline-flex w-fit items-center gap-1.5 glass-card border border-hairline px-2.5 py-1.5 text-[12px] font-medium text-ink-2 state-change hover:border-strong hover:text-ink"
          >
            <PenLine size={13} />
            Open handwriting practice
          </Link>
          {ex.hanzi.length > 1 && submitted && (
            <p className="font-hanzi text-[28px] leading-tight text-ink" lang="zh">
              {ex.hanzi}
            </p>
          )}
        </div>
      </div>

      {submitted && (
        <div className="relative flex flex-col gap-2 border-t border-hairline pt-4">
          <WaxSeal />
          <div className="rounded-chip border border-ochre/40 bg-ochre-soft px-3 py-2">
            <div className="seal-label mb-0.5 text-ochre">Self-assessment</div>
            <p className="text-[13px] leading-relaxed text-ink-2">
              Did you recall the strokes? Rate honestly below — <strong>Again</strong> if you did
              not recall it, <strong>Easy</strong> only if it flowed without effort.
            </p>
          </div>
          {(ex.senses.length > 0 || ex.marked) && (
            <div className="rounded-chip border border-hairline bg-inspector/70 px-3 py-2">
              <div className="font-mono text-[13px] text-ink-2">{ex.marked || ex.numbered}</div>
              {ex.senses.length > 0 && (
                <ul className="mt-1 flex flex-col gap-0.5 text-[13px] text-ink-2">
                  {ex.senses.map((s, i) => (
                    <li key={i} className="break-words">
                      · {s}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
