'use client';

/**
 * Character Demo block — Tian-Zi-Ge plate + optional stroke-order animation.
 * Strokes come from the real db.charGraphics pack (hanzi-writer glyph data,
 * 1024x1024, y-up). Reveal is a stepped opacity highlight at 300ms/stroke
 * (CSS transition); prefers-reduced-motion reveals instantly.
 */
import * as React from 'react';
import { Play, RotateCcw } from 'lucide-react';
import { db } from '@/lib/db/db';
import { TianZiGe } from '@/components/ui/TianZiGe';
import { MMAH_TRANSFORM } from '@/components/hwshared/CharSvg';
import { Button } from '@/components/ui/button';
import type { CharGraphic, LessonBlock } from '@/lib/domain/types';

type DemoBlock = Extract<LessonBlock, { type: 'character-demo' }>;

function StrokeOrderPlayer({ graphic }: { graphic: CharGraphic }) {
  const strokes = graphic.st;
  const [revealed, setRevealed] = React.useState(0); // 0 = ghost preview only
  const [playing, setPlaying] = React.useState(false);

  const play = () => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setRevealed(strokes.length);
      setPlaying(false);
      return;
    }
    setPlaying(true);
    let n = 0;
    const timer = window.setInterval(() => {
      n += 1;
      setRevealed(n);
      if (n >= strokes.length) {
        window.clearInterval(timer);
        setPlaying(false);
      }
    }, 300);
  };

  const reset = () => {
    setRevealed(0);
    setPlaying(false);
  };

  return (
    <div className="flex flex-col items-start gap-2">
      <div className="rounded-card border border-hairline bg-surface p-2">
        <svg
          width={132}
          height={132}
          viewBox="0 0 1024 1024"
          role="img"
          aria-label={`Stroke order — ${graphic.c}, ${strokes.length} strokes, ${Math.min(revealed, strokes.length)} revealed`}
        >
          {/* MMAH st paths are Y-up — canonical flip (WS1): y → 900−y */}
          <g transform={MMAH_TRANSFORM}>
            {strokes.map((d, i) => (
              <path
                key={i}
                d={d}
                fill="currentColor"
                className="text-ink"
                style={{
                  opacity: i < revealed ? 1 : 0.12,
                  transition: 'opacity 300ms ease-out',
                }}
              />
            ))}
          </g>
        </svg>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={play} disabled={playing}>
          <Play size={14} /> Play strokes
        </Button>
        <Button variant="ghost" size="sm" onClick={reset} disabled={playing}>
          <RotateCcw size={14} /> Reset
        </Button>
        <span className="font-mono text-[11px] text-ink-3">
          {Math.min(revealed, strokes.length)}/{strokes.length} strokes · 300ms/stroke
        </span>
      </div>
      <p className="text-[11px] text-ink-3">
        Glyph data: char graphics pack (hanzi-writer format). Play reveals strokes in standard order.
      </p>
    </div>
  );
}

export function CharacterDemoBlock({ block }: { block: DemoBlock }) {
  const [graphic, setGraphic] = React.useState<CharGraphic | null | undefined>(undefined); // undefined = loading

  React.useEffect(() => {
    let cancelled = false;
    db.charGraphics
      .get(block.char)
      .then((g) => {
        if (!cancelled) setGraphic(g ?? null);
      })
      .catch(() => {
        if (!cancelled) setGraphic(null);
      });
    return () => {
      cancelled = true;
    };
  }, [block.char]);

  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div className="shrink-0">
        <TianZiGe char={block.char} size={148} cornerTicks />
      </div>
      <div className="min-w-0 flex-1 space-y-3">
        {graphic === undefined ? (
          <p className="text-xs text-ink-3">Loading stroke graphics…</p>
        ) : graphic ? (
          <StrokeOrderPlayer key={graphic.c} graphic={graphic} />
        ) : (
          <p className="text-xs leading-relaxed text-ink-3">
            No stroke graphics for this character in the local pack — the plate above shows the glyph without
            animation.
          </p>
        )}
        {block.note ? <p className="text-[13px] leading-relaxed text-ink-2">{block.note}</p> : null}
      </div>
    </div>
  );
}
