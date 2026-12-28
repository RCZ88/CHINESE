'use client';

/**
 * char-sequence-demo — a horizontal gallery of per-character stroke-order
 * players: a thumbnail strip of every char, prev/next navigation, and a
 * stepped SVG reveal for the current char (db.charGraphics + MMAH_TRANSFORM
 * — the CharacterDemo pattern). Chars missing from the local pack show an
 * honest font fallback, never a fake animation.
 * V4 (Stream H): a small link under the player opens the whole sequence in
 * the Speaking Studio's Sentence Studio (/speaking?chars=…) for tone
 * practice.
 */
import * as React from 'react';
import { AudioLines, ChevronLeft, ChevronRight, Play, RotateCcw } from 'lucide-react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { TianZiGe } from '@/components/ui/TianZiGe';
import { MMAH_TRANSFORM } from '@/components/hwshared/CharSvg';
import { speakingCharsHref } from '@/components/inspector/practice-links';
import type { CharGraphic } from '@/lib/domain/types';
import type { z } from 'zod';
import type { charSequenceDemoBlockSchema } from '@/lib/lessons/v2/schema';

type SequenceBlock = z.infer<typeof charSequenceDemoBlockSchema>;

/** Stepped stroke reveal — same pattern as CharacterDemo's StrokeOrderPlayer. */
function StrokePlayer({ graphic }: { graphic: CharGraphic }) {
  const strokes = graphic.st;
  const [revealed, setRevealed] = React.useState(0);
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
          width={120}
          height={120}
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
                style={{ opacity: i < revealed ? 1 : 0.12, transition: 'opacity 300ms ease-out' }}
              />
            ))}
          </g>
        </svg>
      </div>
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={play} disabled={playing}>
          <Play size={13} /> Play strokes
        </Button>
        <Button variant="ghost" size="sm" onClick={reset} disabled={playing}>
          <RotateCcw size={13} /> Reset
        </Button>
        <span className="font-mono text-[11px] text-ink-3">
          {Math.min(revealed, strokes.length)}/{strokes.length}
        </span>
      </div>
    </div>
  );
}

export function CharSequenceDemoBlock({ block }: { block: SequenceBlock }) {
  const [idx, setIdx] = React.useState(0);
  const [graphics, setGraphics] = React.useState<Record<string, CharGraphic | null> | null>(null);

  // load stroke graphics for every char (null = not in the local pack)
  React.useEffect(() => {
    let alive = true;
    db.charGraphics
      .bulkGet(block.chars)
      .then((rows) => {
        if (!alive) return;
        const map: Record<string, CharGraphic | null> = {};
        block.chars.forEach((c, i) => {
          map[c] = rows[i] ?? null;
        });
        setGraphics(map);
      })
      .catch(() => {
        if (!alive) return;
        const map: Record<string, CharGraphic | null> = {};
        for (const c of block.chars) map[c] = null;
        setGraphics(map);
      });
    return () => {
      alive = false;
    };
  }, [block.chars]);

  const safeIdx = Math.min(idx, block.chars.length - 1);
  const char = block.chars[safeIdx];
  const graphic = graphics?.[char] ?? undefined; // undefined = still loading

  return (
    <div className="space-y-3">
      {block.title ? <p className="seal-label text-ink-3">{block.title}</p> : null}

      {/* horizontal thumbnail strip */}
      <div
        className="flex gap-1.5 overflow-x-auto pb-1"
        role="tablist"
        aria-label="Characters in this sequence"
      >
        {block.chars.map((c, i) => (
          <button
            key={`${c}-${i}`}
            type="button"
            role="tab"
            aria-selected={i === safeIdx}
            onClick={() => setIdx(i)}
            className={cn(
              'state-change sheet-tactile tianzige tianzige-guides flex shrink-0 items-center justify-center rounded-card border',
              i === safeIdx ? 'border-cinnabar bg-cinnabar-soft' : 'border-hairline bg-surface hover:border-strong',
            )}
            style={{ width: 44, height: 44 }}
            aria-label={`Character ${i + 1}: ${c}`}
          >
            <span className="relative z-10 font-hanzi text-[24px] leading-none text-ink">{c}</span>
          </button>
        ))}
      </div>

      {/* current char player */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div className="shrink-0">
          <TianZiGe char={char} size={148} cornerTicks />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          {graphic === undefined ? (
            <p className="text-xs text-ink-3">Loading stroke graphics…</p>
          ) : graphic ? (
            <StrokePlayer key={graphic.c} graphic={graphic} />
          ) : (
            <p className="text-xs leading-relaxed text-ink-3">
              No stroke graphics for “{char}” in the local pack — the plate shows the glyph without animation.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <SpeakerButton text={char} label={`Play ${char}`} />
            <Button
              variant="outline"
              size="sm"
              disabled={safeIdx === 0}
              onClick={() => setIdx((i) => Math.max(0, i - 1))}
            >
              <ChevronLeft size={14} /> Prev
            </Button>
            <span className="font-mono text-[11px] text-ink-3">
              {safeIdx + 1}/{block.chars.length}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={safeIdx === block.chars.length - 1}
              onClick={() => setIdx((i) => Math.min(block.chars.length - 1, i + 1))}
            >
              Next <ChevronRight size={14} />
            </Button>
          </div>
          {block.note ? <p className="text-[13px] leading-relaxed text-ink-2">{block.note}</p> : null}
          {/* V4: take the same sequence into the Sentence Studio for tone
              practice (multi-character tone-sequence session) */}
          {block.chars.length > 0 && (
            <div>
              <Link
                href={speakingCharsHref(block.chars)}
                title="Open these characters in the Sentence Studio — per-syllable pinyin, recording and pitch contour overlay"
                className="state-change inline-flex items-center gap-1.5 rounded-card border border-hairline bg-surface px-2 py-1 text-[11px] text-ink-2 hover:border-strong"
              >
                <AudioLines size={12} aria-hidden /> Practice these in the Speaking Studio
              </Link>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
