/**
 * grammar-rule — a titled rule as a one-line formula on an elevated
 * structure stage (mirrors FormulaStage's frame-double stage), followed by
 * the explanation, optional register notes and exceptions.
 */
import { SectionLabel } from '@/components/ui/controls';
import { TriangleAlert } from 'lucide-react';
import type { z } from 'zod';
import type { grammarRuleBlockSchema } from '@/lib/lessons/v2/schema';

type RuleBlock = z.infer<typeof grammarRuleBlockSchema>;

export function GrammarRuleBlock({ block }: { block: RuleBlock }) {
  return (
    <div className="space-y-3">
      <SectionLabel>{block.title}</SectionLabel>

      <div className="frame-double sheet-tactile breathe-sm rounded-card bg-surface">
        <p className="micro-label mb-2.5 text-center text-ink-3">规则 · rule</p>
        <p className="text-center font-hanzi text-[22px] font-medium leading-[1.6] text-ink sm:text-[24px]">
          {block.statement}
        </p>
      </div>

      <p className="text-[14px] leading-[1.75] text-ink-2">{block.explanation}</p>

      {block.register ? (
        <p className="flex items-start gap-1.5 text-[13px] leading-relaxed text-ink-2">
          <span className="seal-label mt-0.5 shrink-0 text-ink-3">register</span>
          {block.register}
        </p>
      ) : null}

      {block.exceptions?.length ? (
        <div className="rounded-card border border-ochre/30 bg-ochre-soft px-3 py-2.5">
          <p className="micro-label mb-1.5 text-ochre">exceptions</p>
          <ul className="space-y-1">
            {block.exceptions.map((ex, i) => (
              <li key={i} className="flex items-start gap-1.5 text-[13px] leading-relaxed text-ink-2">
                <TriangleAlert size={13} className="mt-0.5 shrink-0 text-ochre" aria-hidden />
                <span>{ex}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="font-mono text-[11px] leading-relaxed text-ink-3">
        rule: {block.statement}
        {block.register ? ' · register noted' : ''}
      </p>
    </div>
  );
}
