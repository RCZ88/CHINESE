'use client';

/**
 * expandable-comparison — comparison items as accordion cards: label + summary
 * always visible; clicking reveals the detail rows (label/value). Multiple
 * items can be open at once; every item is a real button (keyboard friendly).
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { ChevronDown } from 'lucide-react';
import { SectionLabel } from '@/components/ui/controls';
import type { z } from 'zod';
import type { expandableComparisonBlockSchema } from '@/lib/lessons/v2/schema';

type ExpandableBlock = z.infer<typeof expandableComparisonBlockSchema>;

const ITEM_ACCENTS = [
  'border-l-jade',
  'border-l-cinnabar',
  'border-l-indigo',
  'border-l-ochre',
] as const;

export function ExpandableComparisonBlock({ block }: { block: ExpandableBlock }) {
  const [open, setOpen] = React.useState<Record<number, boolean>>({});
  const anyOpen = Object.values(open).some(Boolean);

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel>{block.title ?? 'Comparison'}</SectionLabel>
        <button
          type="button"
          className="text-[11px] text-ink-3 underline underline-offset-2 hover:text-ink"
          onClick={() => {
            const nextOpen = !anyOpen;
            setOpen(Object.fromEntries(block.items.map((_, i) => [i, nextOpen])));
          }}
        >
          {anyOpen ? 'Collapse all' : 'Expand all'}
        </button>
      </div>

      <ul className="space-y-2">
        {block.items.map((item, i) => {
          const isOpen = Boolean(open[i]);
          return (
            <li
              key={i}
              className={cn(
                'sheet-tactile overflow-hidden rounded-card border border-hairline border-l-2 bg-surface',
                ITEM_ACCENTS[i % ITEM_ACCENTS.length],
              )}
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpen((o) => ({ ...o, [i]: !o[i] }))}
                className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left hover:bg-rail/60"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[14px] font-semibold text-ink">{item.label}</span>
                  <span className="mt-0.5 block text-[12px] leading-relaxed text-ink-2">{item.summary}</span>
                </span>
                <ChevronDown
                  size={15}
                  aria-hidden
                  className={cn('mt-1 shrink-0 text-ink-3 transition-transform duration-150', isOpen && 'rotate-180')}
                />
              </button>
              {isOpen ? (
                <dl className="border-t border-hairline bg-inspector px-3 py-2.5">
                  {item.details.map((d, j) => (
                    <div key={j} className={cn('flex flex-wrap items-baseline gap-2 py-1', j > 0 && 'border-t border-hairline')}>
                      <dt className="seal-label min-w-[92px] shrink-0 text-ink-3">{d.label}</dt>
                      <dd className="min-w-0 flex-1 text-[13px] leading-relaxed text-ink">{d.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
