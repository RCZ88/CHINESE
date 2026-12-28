/**
 * separable-verb — a 离合 verb breakdown: the component characters with their
 * roles, then the legal patterns each with a ✅ grammatical example and (when
 * authored) the ❌ ungrammatical version learners must NOT produce.
 */
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SealBadge } from '@/components/ui/SealBadge';
import { Scissors } from 'lucide-react';
import type { z } from 'zod';
import type { separableVerbBlockSchema } from '@/lib/lessons/v2/schema';

type SeparableBlock = z.infer<typeof separableVerbBlockSchema>;

export function SeparableVerbBlock({ block }: { block: SeparableBlock }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-hanzi text-[20px] font-medium leading-[1.4] text-ink">{block.verb}</span>
        {block.pinyin ? <span className="font-mono text-[12px] text-ink-3">{block.pinyin}</span> : null}
        <SealBadge tone="ochre">
          <Scissors size={10} className="mr-1" aria-hidden />
          separable
        </SealBadge>
      </div>

      {/* components */}
      <div className="flex flex-wrap items-stretch gap-2">
        {block.components.map((c, i) => (
          <div key={i} className="relative">
            {i > 0 ? (
              <span className="absolute -left-[13px] top-1/2 -translate-y-1/2 seal-label text-ink-3" aria-hidden>
                +
              </span>
            ) : null}
            <div className="frame-double sheet-tactile min-w-[104px] rounded-card bg-surface px-3 py-2 text-center">
              <p className="font-hanzi text-[22px] leading-[1.3] text-ink">{c.char}</p>
              <p className="seal-label mt-0.5 text-ink-2">{c.role}</p>
              {c.note ? <p className="mt-0.5 text-[10px] leading-relaxed text-ink-3">{c.note}</p> : null}
            </div>
          </div>
        ))}
      </div>

      {/* patterns */}
      <SectionLabel>patterns</SectionLabel>
      <ul className="space-y-2">
        {block.patterns.map((p, i) => (
          <li key={i} className="rounded-card border border-hairline bg-surface px-3 py-2.5">
            <p className="font-mono text-[13px] font-medium text-ink">{p.pattern}</p>
            <div className="mt-1.5 space-y-1.5">
              <div className="flex items-start gap-2 rounded-chip border border-jade/25 bg-jade-soft px-2.5 py-1.5">
                <span className="text-[13px] font-bold text-jade" aria-hidden>
                  ✅
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-hanzi text-[16px] leading-[1.7] text-ink">{p.example}</p>
                </div>
                <SpeakerButton text={p.example} label="Play the grammatical example" />
              </div>
              {p.ungrammatical ? (
                <div className="flex items-start gap-2 rounded-chip border border-cinnabar/25 bg-cinnabar-soft px-2.5 py-1.5">
                  <span className="text-[13px] font-bold text-cinnabar" aria-hidden>
                    ❌
                  </span>
                  <p className="min-w-0 flex-1 font-hanzi text-[16px] leading-[1.7] text-ink line-through decoration-cinnabar/60 decoration-1 underline-offset-4">
                    {p.ungrammatical}
                  </p>
                </div>
              ) : null}
              {p.note ? <p className="text-[12px] leading-relaxed text-ink-3">{p.note}</p> : null}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
