'use client';

/**
 * DrawCanvas — 420px Tian-Zi-Ge free-draw surface. Pointer Events only
 * (pointerdown/move/up with pointer capture), `.hw-canvas` provides
 * touch-action:none. Guides are SVG dashed cross + diagonals drawn UNDER the
 * ink; optional faint target character (mmah paths) renders between the guides
 * and the ink. Ink: 6px round caps, var(--ink) (#1A1D21 light / inkstone dark).
 *
 * Refinement pass §1 — input capture upgrades (all OPTIONAL so the canvas
 * stays functional without them):
 *  - pressure captured when the device reports a meaningful value
 *    (pen pointers always; touch/mouse only when pressure differs from the
 *    default 0.5);
 *  - timing (event timeStamp) captured per point;
 *  - pointerType recorded ('mouse' | 'pen' | 'touch');
 *  - duplicate sub-pixel points filtered at capture time (the studio then
 *    runs cleanStroke: 3-point smoothing before recognition).
 */
import * as React from 'react';
import type { StrokePoint } from '@/lib/hw-recognizer';
import type { RawPoint } from '@/lib/hw/hw-input';
import type { CharGraphic } from '@/lib/domain/types';
import { MMAH_TRANSFORM } from '@/components/hwshared/CharSvg';
import { cn } from '@/lib/utils';

const SIZE = 420;

export function DrawCanvas({
  strokes,
  outlineGraphic,
  onStrokeComplete,
  className,
  disabled,
}: {
  strokes: StrokePoint[][];
  outlineGraphic: CharGraphic | null;
  onStrokeComplete: (points: RawPoint[]) => void;
  className?: string;
  disabled?: boolean;
}) {
  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const drawingRef = React.useRef<RawPoint[] | null>(null);

  const pointOf = (e: React.PointerEvent): RawPoint => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    const p: RawPoint = {
      x: ((e.clientX - rect.left) / rect.width) * SIZE,
      y: ((e.clientY - rect.top) / rect.height) * SIZE,
      t: Date.now(),
      pointerType: e.pointerType,
    };
    // pressure: pen pointers report it; mouse/touch default to 0.5 — only
    // capture values the device actually differentiated.
    const pr = e.pressure;
    if (e.pointerType === 'pen' && pr > 0) {
      p.p = pr;
    } else if (pr > 0 && pr !== 0.5) {
      p.p = pr;
    }
    return p;
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // stale/synthetic pointer id — capture is an optimization, drawing still works
    }
    const p = pointOf(e);
    drawingRef.current = [p];
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const cur = drawingRef.current;
    if (!cur) return;
    const p = pointOf(e);
    const last = cur[cur.length - 1];
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < 1.2) return;
    cur.push(p);
  };

  const finish = () => {
    const cur = drawingRef.current;
    drawingRef.current = null;
    if (!cur || disabled) return;
    if (cur.length) onStrokeComplete(cur);
  };

  return (
    <div
      className={cn('tianzige hw-canvas relative select-none rounded-card', className)}
      style={{ width: '100%', maxWidth: SIZE, aspectRatio: '1 / 1' }}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
        role="img"
        aria-label="Handwriting input canvas with Tian-Zi-Ge guides"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={finish}
        onPointerLeave={(e) => {
          // captured pointers keep receiving moves; only stray (uncaptured) ends here
          if (drawingRef.current && e.buttons === 0) finish();
        }}
      >
        {/* guides UNDER the strokes: dashed cross + diagonals in hairline */}
        <g stroke="var(--hairline)" strokeWidth={1} strokeDasharray="7 7" opacity={0.9} aria-hidden>
          <line x1={SIZE / 2} y1={0} x2={SIZE / 2} y2={SIZE} />
          <line x1={0} y1={SIZE / 2} x2={SIZE} y2={SIZE / 2} />
          <line x1={0} y1={0} x2={SIZE} y2={SIZE} opacity={0.55} />
          <line x1={SIZE} y1={0} x2={0} y2={SIZE} opacity={0.55} />
        </g>
        {/* faint target char behind the ink (Outline toggle) — MMAH st paths are
            Y-up, flipped here so the ghost aligns with the Y-down canvas ink */}
        {outlineGraphic ? (
          <svg x={0} y={0} width={SIZE} height={SIZE} viewBox="0 0 1024 1024" aria-hidden>
            <g transform={MMAH_TRANSFORM}>
              {(outlineGraphic.st ?? []).map((d, i) => (
                <path key={i} d={d} fill="var(--hairline)" opacity={0.85} />
              ))}
            </g>
          </svg>
        ) : null}
        {/* ink strokes — 6px round caps */}
        <g fill="none" stroke="var(--ink)" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round">
          {strokes.map((s, i) => (
            <polyline key={i} points={s.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')} />
          ))}
        </g>
      </svg>
    </div>
  );
}
