/**
 * segmentation-view — the sentence shown as word-boundary chips (cycling
 * `.hl-slotA/B/C` colors make the cuts visible; punctuation renders muted)
 * with hover glosses, plus a gloss table beneath. Out-of-range token slices
 * are clamped defensively (the validator flags them at save time).
 */
import { cn } from '@/lib/utils';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SectionLabel } from '@/components/ui/controls';
import type { z } from 'zod';
import type { segmentationViewBlockSchema } from '@/lib/lessons/v2/schema';

type SegmentationBlock = z.infer<typeof segmentationViewBlockSchema>;

const TOKEN_CLASSES = ['hl-slotA', 'hl-slotB', 'hl-slotC'] as const;

function tokenClass(i: number): string {
  return TOKEN_CLASSES[i % TOKEN_CLASSES.length];
}

export function SegmentationViewBlock({ block }: { block: SegmentationBlock }) {
  const glossRows = block.tokens.map((t, i) => ({ t, i })).filter(({ t }) => !t.isPunct);

  return (
    <div className="space-y-2.5">
      <div className="flex items-start gap-2">
        <SpeakerButton text={block.sentence} label="Play the segmented sentence" />
        <div className="min-w-0 flex-1">
          {/* token chips — color cycling shows the cuts, hover shows the gloss */}
          <p className="zh-example leading-[2.1] text-ink" aria-label={`Segmented: ${block.sentence}`}>
            {block.tokens.map((t, i) =>
              t.isPunct ? (
                <span key={i} className="mx-0.5 text-ink-3" title={t.gloss}>
                  {t.text}
                </span>
              ) : (
                <span
                  key={i}
                  className={cn(tokenClass(i), 'hl-hover mx-0.5')}
                  title={t.gloss ? `${t.text} — ${t.gloss}` : t.text}
                >
                  {t.text}
                </span>
              ),
            )}
          </p>
          {block.note ? <p className="mt-1 text-[12px] leading-relaxed text-ink-3">{block.note}</p> : null}
        </div>
      </div>

      {/* gloss table */}
      <div className="border-t border-hairline pt-2">
        <SectionLabel>glosses</SectionLabel>
        <ul className="mt-1.5 grid gap-1 sm:grid-cols-2">
          {glossRows.map(({ t, i }) => (
            <li key={i} className="flex items-baseline gap-1.5 text-[13px] leading-relaxed">
              <span className={cn(tokenClass(i), 'rounded-chip px-1.5 py-0.5 font-hanzi text-[15px]')}>
                {t.text}
              </span>
              <span className="min-w-0 flex-1 text-ink-2">{t.gloss ?? '—'}</span>
            </li>
          ))}
        </ul>
        {glossRows.length === 0 ? <p className="mt-1 text-xs text-ink-3">no content tokens</p> : null}
      </div>
    </div>
  );
}
