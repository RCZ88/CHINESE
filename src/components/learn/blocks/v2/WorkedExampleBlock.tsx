/**
 * worked-example — a step-by-step worked problem: statement card, numbered
 * steps (step label + action + note) as a vertical rail, final result card.
 */
import { SectionLabel } from '@/components/ui/controls';
import { CheckCircle2 } from 'lucide-react';
import type { z } from 'zod';
import type { workedExampleBlockSchema } from '@/lib/lessons/v2/schema';
import { PinyinRuby } from '../../PinyinRuby';

type WorkedBlock = z.infer<typeof workedExampleBlockSchema>;

export function WorkedExampleBlock({ block }: { block: WorkedBlock }) {
  return (
    <div className="space-y-3">
      <SectionLabel>{block.title ?? 'Worked example'}</SectionLabel>

      <div className="relative rounded-card border border-hairline bg-inspector px-4 py-3 pl-5">
        <span className="absolute inset-y-0 left-0 w-[3px] rounded-l-card bg-indigo" aria-hidden />
        <p className="text-[15px] font-medium leading-[1.75] text-ink">{block.problem}</p>
      </div>

      <ol className="space-y-0">
        {block.steps.map((step, i) => (
          <li key={i} className="relative flex gap-3 pb-3 pl-0 last:pb-0">
            {/* connector rail — pure CSS */}
            {i < block.steps.length - 1 ? (
              <span className="absolute left-[13px] top-7 bottom-0 w-px bg-hairline" aria-hidden />
            ) : null}
            <span
              className="relative z-10 mt-0.5 flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-chip border border-hairline bg-surface font-mono text-[11px] text-ink-2"
              aria-hidden
            >
              {i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <p className="seal-label text-ink-3">{step.step}</p>
              <p className="mt-0.5 text-[14px] leading-[1.65] text-ink">{step.action}</p>
              {step.note ? <p className="mt-0.5 text-[12px] leading-relaxed text-ink-3">{step.note}</p> : null}
            </div>
          </li>
        ))}
      </ol>

      <div className="flex items-start gap-2 rounded-card border border-jade/40 bg-jade-soft px-3 py-2.5">
        <CheckCircle2 size={15} className="mt-0.5 shrink-0 text-jade" aria-hidden />
        <div className="min-w-0">
          <p className="micro-label text-jade">result</p>
          <PinyinRuby as="p" text={block.result} className="mt-0.5 font-hanzi text-[16px] leading-[1.7] text-ink" />
        </div>
      </div>
    </div>
  );
}
