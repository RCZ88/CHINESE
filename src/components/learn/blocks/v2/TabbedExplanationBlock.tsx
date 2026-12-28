'use client';

/**
 * tabbed-explanation — grouped facets as tabs; each tab renders its nested
 * blocks through the shared v2 dispatcher (schema forbids
 * tabbed-explanation inside tabs — the dispatcher's red card covers corrupt
 * data defensively). Tab state is local; the first tab is open initially.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { SectionLabel } from '@/components/ui/controls';
import { renderV2Block, type V2BlockContext } from './dispatch';
import type { z } from 'zod';
import type { tabbedExplanationBlockSchema } from '@/lib/lessons/v2/schema';

type TabbedBlock = z.infer<typeof tabbedExplanationBlockSchema>;

export function TabbedExplanationBlock({
  block,
  ctx,
}: {
  block: TabbedBlock;
  /** renderer context forwarded to the nested blocks */
  ctx: V2BlockContext;
}) {
  const [active, setActive] = React.useState(0);
  const safeActive = Math.min(active, block.tabs.length - 1);
  const tab = block.tabs[safeActive];

  return (
    <div className="space-y-2.5">
      {block.title ? <SectionLabel>{block.title}</SectionLabel> : null}

      <div className="rounded-card border border-hairline bg-surface">
        {/* tablist */}
        <div
          role="tablist"
          aria-label={block.title ?? 'Explanation tabs'}
          className="flex flex-wrap gap-1 border-b border-hairline bg-rail/50 px-2 pt-2"
        >
          {block.tabs.map((t, i) => {
            const isActive = i === safeActive;
            return (
              <button
                key={i}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActive(i)}
                className={cn(
                  'state-change -mb-px rounded-t-card border border-b-0 px-3 py-1.5 text-[12px] font-medium',
                  isActive
                    ? 'sheet-tactile border-hairline bg-surface text-ink'
                    : 'border-transparent text-ink-3 hover:text-ink-2',
                )}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* active tab panel — nested blocks via the v2 dispatcher */}
        <div role="tabpanel" className="space-y-4 px-3.5 py-3.5 sm:px-4">
          {tab ? (
            tab.blocks.map((nested, i) => (
              <React.Fragment key={i}>{renderV2Block(nested, { ...ctx, depth: (ctx.depth ?? 0) + 1 })}</React.Fragment>
            ))
          ) : null}
        </div>
      </div>
    </div>
  );
}
