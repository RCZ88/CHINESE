/**
 * timeline — a vertical event rail (pure CSS): left rail with node dots and
 * a continuous line, each event showing when (micro-label), what and a note.
 */
import { SectionLabel } from '@/components/ui/controls';
import type { z } from 'zod';
import type { timelineBlockSchema } from '@/lib/lessons/v2/schema';

type TimelineBlock = z.infer<typeof timelineBlockSchema>;

export function TimelineBlock({ block }: { block: TimelineBlock }) {
  return (
    <div className="space-y-2.5">
      <SectionLabel>{block.title ?? 'Timeline'}</SectionLabel>

      <ol className="relative ml-1 space-y-0 border-l-2 border-hairline pl-5">
        {block.events.map((ev, i) => (
          <li key={i} className="relative pb-4 last:pb-0">
            {/* node dot on the rail */}
            <span
              className="absolute -left-[27px] top-[7px] h-[10px] w-[10px] rounded-full border-2 border-jade bg-surface"
              aria-hidden
            />
            <p className="micro-label text-ochre">{ev.when}</p>
            <p className="mt-0.5 text-[14px] leading-[1.65] text-ink">{ev.what}</p>
            {ev.note ? <p className="mt-0.5 text-[12px] leading-relaxed text-ink-3">{ev.note}</p> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
