'use client';

/**
 * StrokeRevealPlate — sequential stroke reveal for the selected candidate.
 * Each stroke is drawn via SVG path drawing with strokeDasharray reveal
 * (pathLength=1 normalization): the stroke's median polyline is dash-animated
 * over 300ms while the true filled mmah path (st) fades in beneath it —
 * completed strokes stay filled, upcoming strokes stay faint. Respects
 * prefers-reduced-motion (all strokes shown instantly, no animation).
 */
import * as React from 'react';
import type { CharGraphic } from '@/lib/domain/types';
import { usePrefersReducedMotion } from '@/components/hwshared/bits';
import { MMAH_TRANSFORM } from '@/components/hwshared/CharSvg';
import { cn } from '@/lib/utils';

const STROKE_MS = 300;

export function StrokeRevealPlate({
  graphic,
  char,
  playSignal,
  size = 180,
  className,
}: {
  graphic: CharGraphic | null;
  char: string | null;
  /** increments to (re)start the reveal */
  playSignal: number;
  size?: number;
  className?: string;
}) {
  const reduced = usePrefersReducedMotion();
  const [revealed, setRevealed] = React.useState(0);
  const total = graphic?.st.length ?? 0;

  // character changed → show the fully-formed character (solid strokes)
  React.useEffect(() => {
    void Promise.resolve().then(() => setRevealed(graphic?.st.length ?? 0));
  }, [graphic]);

  // play request → sequential reveal; skipped entirely under reduced motion
  React.useEffect(() => {
    if (playSignal <= 0 || !graphic) return;
    if (reduced) {
      void Promise.resolve().then(() => setRevealed(graphic.st.length));
      return;
    }
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) setRevealed(0);
    });
    let i = 0;
    const timer = window.setInterval(() => {
      i += 1;
      setRevealed(i);
      if (i >= graphic.st.length) window.clearInterval(timer);
    }, STROKE_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [playSignal, graphic, reduced]);

  const done = total > 0 && revealed >= total;

  return (
    <div
      className={cn('tianzige tianzige-guides relative flex items-center justify-center rounded-card', className)}
      style={{ width: size, height: size }}
      role="img"
      aria-label={
        char
          ? done
            ? `Stroke reveal of ${char} complete — ${total} strokes`
            : `Stroke reveal of ${char} — stroke ${Math.min(revealed + 1, total)} of ${total}`
          : 'Empty plate'
      }
    >
      <style>{`@keyframes hwdash { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }`}</style>
      {graphic ? (
        <svg viewBox="0 0 1024 1024" width={size} height={size} className="select-none">
          {/* MMAH st/md geometry is Y-up — one shared flip to the SVG Y-down frame */}
          <g transform={MMAH_TRANSFORM}>
            {graphic.st.map((d, i) => {
              const state = i < revealed ? 'done' : i === revealed ? 'active' : 'pending';
              if (state === 'pending') {
                return <path key={i} d={d} fill="var(--hairline)" opacity={0.9} aria-hidden />;
              }
              if (state === 'done') {
                return <path key={i} d={d} fill="var(--ink)" aria-hidden />;
              }
              // active stroke: filled ghost + median dash-reveal tracing
              return (
                <g key={i}>
                  <path d={d} fill="var(--ink)" opacity={0.4} aria-hidden />
                  <polyline
                    points={graphic.md[i].map((p) => `${p[0]},${p[1]}`).join(' ')}
                    fill="none"
                    stroke="var(--ink)"
                    strokeWidth={64}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    pathLength={1}
                    strokeDasharray={1}
                    strokeDashoffset={1}
                    style={{ animation: 'hwdash 300ms linear forwards' }}
                    aria-hidden
                  />
                </g>
              );
            })}
          </g>
        </svg>
      ) : char ? (
        <span className="relative z-10 font-hanzi text-ink leading-none" style={{ fontSize: size * 0.62 }}>
          {char}
        </span>
      ) : null}
    </div>
  );
}
