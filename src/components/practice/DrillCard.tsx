'use client';

/**
 * DrillCard — one of the nine practice drill tiles.
 *
 * Live count badge (jade when the source has items, muted when empty),
 * accent-colored drill number, hand-styled 3-tier hanzi lockup (pinyin /
 * hanzi / English — visually identical to <HanziChrome> but non-interactive
 * so the whole card can start the drill without hijacking dictionary
 * deep-links). Empty sources render a quiet disabled card: dimmed, honest
 * "no items yet" caption, no-op click.
 */
import * as React from 'react';
import { Loader2, Play } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { DrillMeta } from './drill-data';

export function DrillCard({
  meta,
  count,
  building,
  onStart,
}: {
  meta: DrillMeta;
  /** undefined = still reading IndexedDB; 0 = honest empty state */
  count: number | undefined;
  building: boolean;
  onStart: () => void;
}) {
  const [hover, setHover] = React.useState(false);
  const empty = count === 0;
  const enabled = (count ?? 0) > 0 && !building;

  return (
    <article
      className={`sheet state-change flex flex-col gap-4 p-5 ${empty ? 'opacity-55' : ''}`}
      style={hover && enabled ? { borderColor: meta.accent } : undefined}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={enabled ? onStart : undefined}
    >
      <div className="flex items-center justify-between gap-3">
        <span
          className="font-mono text-[11px] font-semibold tracking-[0.18em]"
          style={{ color: meta.accent }}
          aria-hidden
        >
          {meta.num}
        </span>
        <span
          className={`rounded-chip border border-hairline px-1.5 py-px font-mono text-[10px] uppercase tracking-wide ${
            (count ?? 0) > 0 ? 'border-jade/40 bg-jade-soft text-jade' : 'bg-subtle text-ink-3'
          }`}
          aria-label={`${meta.en}: ${count === undefined ? 'loading count' : `${count} items available`}`}
        >
          {count === undefined ? '… items' : `${count.toLocaleString()} item${count === 1 ? '' : 's'}`}
        </span>
      </div>

      {/* 3-tier hanzi lockup (static mirror of the HanziChrome tiers) */}
      <div className="flex flex-col items-start leading-tight">
        <span className="font-mono text-[8.5px] tracking-[0.02em] text-ink-3 opacity-80">{meta.pinyin}</span>
        <span className="font-hanzi text-[22px] font-semibold text-ink">{meta.hanzi}</span>
        <span className="text-[10.5px] text-ink-3">{meta.en}</span>
      </div>

      <p className="text-xs leading-relaxed text-ink-2">{meta.desc}</p>

      <div className="mt-auto flex items-center justify-between gap-2 pt-1">
        {empty ? (
          <span className="font-mono text-[11px] text-ink-3">no items yet</span>
        ) : (
          <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">
            {count === undefined ? 'reading…' : 'live count'}
          </span>
        )}
        <Button
          variant="outline"
          size="sm"
          disabled={!enabled}
          onClick={(e) => {
            e.stopPropagation();
            onStart();
          }}
          aria-label={`Start ${meta.en} drill`}
        >
          {building ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
          Start Drill
        </Button>
      </div>
    </article>
  );
}
