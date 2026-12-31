/**
 * passage — an extended reading: Chinese paragraphs (`.zh-example`) with
 * optional per-paragraph English, a source note, and a per-paragraph listen
 * affordance. Pair with comprehension-questions for checking understanding.
 */
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { ScrollText } from 'lucide-react';
import type { z } from 'zod';
import type { passageBlockSchema } from '@/lib/lessons/v2/schema';
import { PinyinRuby } from '../../PinyinRuby';

type PassageBlock = z.infer<typeof passageBlockSchema>;

export function PassageBlock({ block }: { block: PassageBlock }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <ScrollText size={14} className="shrink-0 text-ink-3" aria-hidden />
        <SectionLabel>{block.title ?? 'Reading passage'}</SectionLabel>
      </div>

      <div className="frame-double breathe-sm rounded-card bg-inspector">
        {block.paragraphs.map((p, i) => (
          <article key={i} className={i > 0 ? 'mt-3 border-t border-hairline pt-3' : ''} aria-label={`Paragraph ${i + 1}`}>
            <div className="flex items-start gap-2">
              <SpeakerButton text={p.zh} label={`Play paragraph ${i + 1}`} />
              <div className="min-w-0 flex-1">
                <PinyinRuby as="p" text={p.zh} className="zh-example text-ink" />
                {p.en ? <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{p.en}</p> : null}
              </div>
            </div>
          </article>
        ))}
      </div>

      {block.sourceNote ? <p className="text-[11px] leading-relaxed text-ink-3">source — {block.sourceNote}</p> : null}
    </div>
  );
}
