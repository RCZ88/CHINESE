/**
 * flow-diagram — a vertical node-and-connector flow (pure CSS): nodes stacked
 * in order, each with its outgoing labeled edges as connector rows
 * (vertical rail + ↓ + target id + edge label). Edges referencing unknown
 * nodes render honestly with a warning tint (the validator flags them at
 * save time; rendering never lies).
 */
import { cn } from '@/lib/utils';
import { SectionLabel } from '@/components/ui/controls';
import { TriangleAlert } from 'lucide-react';
import type { z } from 'zod';
import type { flowDiagramBlockSchema } from '@/lib/lessons/v2/schema';

type FlowBlock = z.infer<typeof flowDiagramBlockSchema>;

export function FlowDiagramBlock({ block }: { block: FlowBlock }) {
  const nodeIds = new Set(block.nodes.map((n) => n.id));

  return (
    <div className="space-y-2.5">
      <SectionLabel>{block.title ?? 'Flow'}</SectionLabel>

      <ol className="space-y-0">
        {block.nodes.map((node, i) => {
          const edges = block.edges.filter((e) => e.from === node.id);
          const isLast = i === block.nodes.length - 1;
          return (
            <li key={node.id} className="relative pb-3 last:pb-0">
              {/* connector rail down to the next node */}
              {!isLast || edges.length ? (
                <span className="absolute left-[15px] top-[38px] h-[calc(100%-38px)] w-px bg-strong" aria-hidden />
              ) : null}
              <div className="flex items-start gap-3">
                <span
                  className="relative z-10 mt-0.5 flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-chip border border-strong bg-surface font-mono text-[11px] text-ink-2"
                  aria-hidden
                >
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className="sheet-tactile rounded-card border border-hairline bg-surface px-3 py-2"
                    id={`${block.id}-node-${node.id}`}
                  >
                    <p className="font-hanzi text-[16px] font-medium leading-[1.6] text-ink">{node.label}</p>
                    {node.note ? <p className="mt-0.5 text-[12px] leading-relaxed text-ink-3">{node.note}</p> : null}
                  </div>

                  {edges.length ? (
                    <ul className="mt-1.5 space-y-1 border-l-2 border-dashed border-strong pl-3">
                      {edges.map((e, j) => {
                        const known = nodeIds.has(e.to);
                        return (
                          <li key={j} className="flex flex-wrap items-center gap-1.5 text-[12px]">
                            <span className="text-ink-3" aria-hidden>
                              ↓
                            </span>
                            <span className={cn('font-mono', known ? 'text-ink-2' : 'text-cinnabar')}>
                              {e.to}
                            </span>
                            {e.label ? (
                              <span className="hl-slotB rounded-chip px-1.5 py-0.5 text-[11px]">{e.label}</span>
                            ) : null}
                            {!known ? (
                              <span className="inline-flex items-center gap-1 text-[11px] text-cinnabar">
                                <TriangleAlert size={11} aria-hidden /> missing node
                              </span>
                            ) : null}
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
