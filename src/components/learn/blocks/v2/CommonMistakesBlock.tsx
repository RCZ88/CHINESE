/**
 * common-mistakes — explicit wrong-vs-right pairs with the reason. Follows the
 * ContrastCompare visual grammar (cinnabar ✗ avoid vs jade ✓ natural) driven
 * by the block's own wrong/right/why data.
 */
import { SectionLabel } from '@/components/ui/controls';
import type { z } from 'zod';
import type { commonMistakesBlockSchema } from '@/lib/lessons/v2/schema';

type MistakesBlock = z.infer<typeof commonMistakesBlockSchema>;

export function CommonMistakesBlock({ block }: { block: MistakesBlock }) {
  return (
    <div className="space-y-2.5">
      <SectionLabel>{block.title ?? 'Common mistakes'}</SectionLabel>

      {/* column headers — ❌ avoid vs ✅ correct */}
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex items-center gap-1.5 rounded-chip border border-cinnabar/30 bg-cinnabar-soft px-2 py-1">
          <span className="text-[13px] font-bold text-cinnabar" aria-hidden>
            ✗
          </span>
          <span className="seal-label text-cinnabar">Unnatural / wrong</span>
        </div>
        <div className="flex items-center gap-1.5 rounded-chip border border-jade/30 bg-jade-soft px-2 py-1">
          <span className="text-[13px] font-bold text-jade" aria-hidden>
            ✓
          </span>
          <span className="seal-label text-jade">Natural / correct</span>
        </div>
      </div>

      {block.mistakes.map((m, i) => (
        <div key={i} className="grid gap-1.5 sm:grid-cols-2">
          <div className="rounded-card border border-cinnabar/25 bg-cinnabar-soft px-3 py-2">
            <p className="font-hanzi text-[16px] leading-[1.7] text-ink line-through decoration-cinnabar/60 decoration-1 underline-offset-4">
              {m.wrong}
            </p>
          </div>
          <div className="rounded-card border border-jade/25 bg-jade-soft px-3 py-2">
            <p className="font-hanzi text-[16px] leading-[1.7] text-ink">{m.right}</p>
          </div>
          <p className="text-xs leading-relaxed text-ink-2 sm:col-span-2">
            <span className="seal-label mr-1.5 text-ink-3">why</span>
            {m.why}
          </p>
        </div>
      ))}
    </div>
  );
}
