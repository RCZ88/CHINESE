'use client';

/**
 * handwriting-exercise — a practice plate for ONE character: Tian-Zi-Ge +
 * stepped stroke-order reveal (db.charGraphics + MMAH_TRANSFORM, the
 * GuidedPractice/CharacterDemo reveal pattern) + a deep link into the
 * Handwriting Studio for graded quiz tracing. GuidedPractice itself is a
 * full source-queue manager — too heavy to embed — so the plate + link is
 * the honest lightweight path.
 */
import * as React from 'react';
import Link from 'next/link';
import { PenLine, Play, RotateCcw } from 'lucide-react';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { TianZiGe } from '@/components/ui/TianZiGe';
import { MMAH_TRANSFORM } from '@/components/hwshared/CharSvg';
import type { CharGraphic } from '@/lib/domain/types';
import type { z } from 'zod';
import type { handwritingExerciseBlockSchema } from '@/lib/lessons/v2/schema';

type HandwritingBlock = z.infer<typeof handwritingExerciseBlockSchema>;

export function HandwritingExerciseBlock({ block }: { block: HandwritingBlock }) {
  const [graphic, setGraphic] = React.useState<CharGraphic | null | undefined>(undefined);
  const [revealed, setRevealed] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);

  React.useEffect(() => {
    let alive = true;
    db.charGraphics
      .get(block.char)
      .then((g) => {
        if (!alive) return;
        setGraphic(g ?? null);
        setRevealed(g ? g.st.length : 0);
      })
      .catch(() => {
        if (alive) setGraphic(null);
      });
    return () => {
      alive = false;
    };
  }, [block.char]);

  const total = graphic?.st.length ?? 0;

  const play = () => {
    if (!graphic) return;
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setRevealed(graphic.st.length);
      return;
    }
    setPlaying(true);
    setRevealed(0);
    let n = 0;
    const timer = window.setInterval(() => {
      n += 1;
      setRevealed(n);
      if (n >= graphic.st.length) {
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
    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
      <div className="shrink-0">
        <TianZiGe char={graphic ? undefined : block.char} size={148} cornerTicks>
          {graphic ? (
            <svg width={128} height={128} viewBox="0 0 1024 1024" role="img" aria-label={`Stroke order — ${block.char}, ${total} strokes, ${Math.min(revealed, total)} revealed`}>
              {/* MMAH st paths are Y-up — canonical flip (WS1): y → 900−y */}
              <g transform={MMAH_TRANSFORM}>
                {graphic.st.map((d, i) => (
                  <path
                    key={i}
                    d={d}
                    fill="currentColor"
                    className="text-ink"
                    style={{ opacity: i < revealed ? 1 : 0.12, transition: 'opacity 300ms ease-out' }}
                  />
                ))}
              </g>
            </svg>
          ) : null}
        </TianZiGe>
      </div>

      <div className="min-w-0 flex-1 space-y-3">
        {block.instructions ? <p className="text-[14px] leading-relaxed text-ink">{block.instructions}</p> : null}

        {graphic === undefined ? (
          <p className="text-xs text-ink-3">Loading stroke graphics…</p>
        ) : graphic ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={play} disabled={playing}>
                <Play size={13} /> Replay strokes
              </Button>
              <Button variant="ghost" size="sm" onClick={reset} disabled={playing}>
                <RotateCcw size={13} /> Clear
              </Button>
              <span className="font-mono text-[11px] text-ink-3">
                {Math.min(revealed, total)}/{total} strokes · 300ms/stroke
              </span>
            </div>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-ink-3">
            No stroke graphics for “{block.char}” in the local pack — the plate shows the glyph without animation.
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-hanzi text-[26px] font-medium leading-none text-ink">{block.char}</span>
          <Link
            href={`/handwriting?char=${encodeURIComponent(block.char)}`}
            className="inline-flex h-7 items-center justify-center gap-1.5 rounded-card border border-cinnabar bg-cinnabar px-2.5 text-xs font-medium text-white transition-colors duration-100 ease-out hover:bg-cinnabar/90"
          >
            <PenLine size={13} /> Practice in the Handwriting Studio
          </Link>
        </div>
        <p className="text-[11px] leading-relaxed text-ink-3">
          The studio loads this character straight into the guided quiz (graded per stroke — records an honest
          handwriting attempt).
        </p>
      </div>
    </div>
  );
}
