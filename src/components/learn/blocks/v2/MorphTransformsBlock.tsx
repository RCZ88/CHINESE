/**
 * morph-transforms — one base word and its morphological forms (reduplication,
 * aspect suffixes, r-ending…) each with an example; the base sits on a focal
 * chip, transforms fan out as rows.
 */
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { ArrowRight } from 'lucide-react';
import type { z } from 'zod';
import type { morphTransformsBlockSchema } from '@/lib/lessons/v2/schema';

type MorphBlock = z.infer<typeof morphTransformsBlockSchema>;

export function MorphTransformsBlock({ block }: { block: MorphBlock }) {
  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-hanzi text-[20px] font-medium leading-[1.4] text-ink">{block.base}</span>
        <SectionLabel>morphology</SectionLabel>
      </div>

      <ul className="space-y-2">
        {block.transforms.map((t, i) => (
          <li key={i} className="sheet-tactile rounded-card border border-hairline bg-surface px-3 py-2.5">
            <div className="flex items-center gap-2">
              <span className="font-hanzi text-[16px] text-ink-2">{block.base}</span>
              <ArrowRight size={13} className="shrink-0 text-ink-3" aria-hidden />
              <span className="hl-slotB rounded-chip px-1.5 py-0.5 font-hanzi text-[17px] font-medium">
                {t.form}
              </span>
            </div>
            <div className="mt-1.5 flex items-start gap-2">
              <SpeakerButton text={t.example} label={`Play ${t.example}`} />
              <div className="min-w-0 flex-1">
                <p className="font-hanzi text-[16px] leading-[1.75] text-ink">{t.example}</p>
                {t.note ? <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">{t.note}</p> : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
