/**
 * concept-map — a concept centered on a focal chip with related nodes fanned
 * out below, each joined by a labeled connector (pure CSS rail); optional
 * edges render as a secondary cross-link list. Unknown edge endpoints are
 * shown honestly (validator flags them at save time).
 */
import { cn } from '@/lib/utils';
import { SectionLabel } from '@/components/ui/controls';
import { TriangleAlert } from 'lucide-react';
import type { z } from 'zod';
import type { conceptMapBlockSchema } from '@/lib/lessons/v2/schema';

type MapBlock = z.infer<typeof conceptMapBlockSchema>;

export function ConceptMapBlock({ block }: { block: MapBlock }) {
  const nodeIds = new Set(block.nodes.map((n) => n.id));
  const byId = new Map(block.nodes.map((n) => [n.id, n]));

  return (
    <div className="space-y-2.5">
      <SectionLabel>{block.title ?? 'Concept map'}</SectionLabel>

      {/* center focal */}
      <div className="flex justify-center">
        <div className="frame-double sheet-tactile rounded-card bg-surface px-4 py-2">
          <p className="font-hanzi text-[20px] font-medium leading-[1.5] text-ink">{block.center}</p>
        </div>
      </div>
      <div className="mx-auto h-3 w-px bg-strong" aria-hidden />

      {/* related nodes with labeled connectors */}
      <ul className="relative ml-3 space-y-0 border-l-2 border-hairline pl-4 sm:ml-6">
        {block.nodes.map((node) => (
          <li key={node.id} className="relative pb-2.5 last:pb-0">
            <span className="absolute -left-4 top-[13px] hidden h-px w-3 bg-hairline sm:block" aria-hidden />
            <div
              className="sheet-tactile rounded-card border border-hairline bg-surface px-3 py-2"
              id={`${block.id}-node-${node.id}`}
            >
              <div className="flex flex-wrap items-baseline gap-1.5">
                {node.relation ? (
                  <span className="seal-carved rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.06em] text-ink-3">
                    {node.relation}
                  </span>
                ) : null}
                <p className="font-hanzi text-[16px] font-medium leading-[1.6] text-ink">{node.label}</p>
              </div>
            </div>
          </li>
        ))}
      </ul>

      {/* optional cross edges */}
      {block.edges?.length ? (
        <div className="border-t border-hairline pt-2">
          <p className="micro-label mb-1.5 text-ink-3">cross links</p>
          <ul className="flex flex-wrap gap-1.5">
            {block.edges.map((e, i) => {
              const known = nodeIds.has(e.from) && nodeIds.has(e.to);
              const fromLabel = byId.get(e.from)?.label ?? e.from;
              const toLabel = byId.get(e.to)?.label ?? e.to;
              return (
                <li
                  key={i}
                  className={cn(
                    'rounded-chip border px-2 py-0.5 text-[12px]',
                    known ? 'border-hairline bg-inspector text-ink-2' : 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar',
                  )}
                >
                  {fromLabel}
                  <span className="mx-1 text-ink-3" aria-hidden>
                    →
                  </span>
                  {toLabel}
                  {e.label ? <span className="ml-1.5 text-[11px] text-ink-3">{e.label}</span> : null}
                  {!known ? (
                    <span className="ml-1 inline-flex items-center gap-0.5">
                      <TriangleAlert size={11} aria-hidden /> unknown node
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
