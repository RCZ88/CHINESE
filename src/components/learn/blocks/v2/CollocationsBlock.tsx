/**
 * collocations — the habitual partnerships of one word: a pattern chip row
 * with example + translation lines (like ExamplesBlock's list rhythm).
 */
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { Link2 } from 'lucide-react';
import type { z } from 'zod';
import type { collocationsBlockSchema } from '@/lib/lessons/v2/schema';

type CollocationsBlock = z.infer<typeof collocationsBlockSchema>;

export function CollocationsBlock({ block }: { block: CollocationsBlock }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline gap-2">
        <span className="font-hanzi text-[20px] font-medium leading-[1.4] text-ink">{block.word}</span>
        <SectionLabel>collocations</SectionLabel>
      </div>

      <ul className="space-y-2">
        {block.collocations.map((c, i) => (
          <li key={i} className="sheet-tactile rounded-card border border-hairline bg-surface px-3 py-2.5">
            <div className="flex items-start gap-2">
              <SpeakerButton text={c.example} label={`Play ${c.example}`} />
              <div className="min-w-0 flex-1">
                <p className="seal-label mb-1 flex items-center gap-1 text-indigo">
                  <Link2 size={11} aria-hidden />
                  {c.pattern}
                </p>
                <p className="font-hanzi text-[18px] leading-[1.75] text-ink">{c.example}</p>
                {c.translation ? (
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{c.translation}</p>
                ) : null}
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
