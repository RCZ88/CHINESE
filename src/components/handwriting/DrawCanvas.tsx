'use client';

/**
 * DrawCanvas — 420px Tian-Zi-Ge free-draw surface. Pointer Events only
 * (pointerdown/move/up with pointer capture), `.hw-canvas` provides
 * touch-action:none. Guides are SVG dashed cross + diagonals drawn UNDER the
 * ink; optional faint target character (mmah paths) renders between the guides
 * and the ink.
 *
 * Ink — velocity-sensitive sumi brush (v5.5 §5.3): fast pointer motion lays
 * thin crisp strokes (min ~2px), slow deliberate motion pools thicker like
 * real ink (max ~9px). Instantaneous speed is computed from consecutive
 * captured RawPoints (x/y/t), smoothed with an EMA over the last few segments
 * so the width never jitters, and rendered as short SVG path runs each with
 * its own stroke-width and round caps/joins — consecutive runs of near-equal
 * width merge into one polyline to keep the node count low. Pen pressure,
 * when the device reports a meaningful value, modulates the width gently.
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

// ---------------------------------------------------------------------------
// Velocity brush — pure width computation (unit-testable, no React)
// ---------------------------------------------------------------------------

/** the ink width is NOT part of the exported contract — internal only */
type TimedPoint = StrokePoint & { t?: number; p?: number };

/** thin crisp minimum for fast flicks (px) */
export const INK_MIN_W = 2;
/** slow pooled maximum (px) */
export const INK_MAX_W = 9;
/** pointer speed at/below which ink pools to the max width (px per ms) */
const INK_SLOW = 0.18;
/** pointer speed at/above which the stroke snaps to the min width (px per ms) */
const INK_FAST = 1.6;
/** EMA factor over recent segments — smooths width so it never jitters */
const INK_EMA = 0.35;
/** adjacent segments closer than this (px) share one polyline run */
const RUN_MERGE_EPS = 0.15;

/** One rendered ink run: a short path at a single (averaged) width. */
type InkRun = { d: string; width: number };

/**
 * Per-segment stroke widths from pointer velocity. Segment i spans points
 * [i, i+1]; its width derives from the EMA-smoothed instantaneous speed at
 * that moment — slow (<= INK_SLOW px/ms) pools to INK_MAX_W, fast
 * (>= INK_FAST px/ms) tapers to INK_MIN_W, linearly in between. A meaningful
 * pen pressure gently modulates the result; points without timing data fall
 * back to a mid weight.
 */
export function strokeWidths(points: readonly TimedPoint[]): number[] {
  const widths: number[] = [];
  let ema: number | null = null;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    let speed: number;
    if (typeof a.t === 'number' && typeof b.t === 'number') {
      const dt = Math.max(1, b.t - a.t);
      speed = dist / dt;
    } else {
      speed = (INK_SLOW + INK_FAST) / 2; // no timing captured → neutral weight
    }
    ema = ema === null ? speed : INK_EMA * speed + (1 - INK_EMA) * ema;
    const k = Math.min(1, Math.max(0, (ema - INK_SLOW) / (INK_FAST - INK_SLOW)));
    let w = INK_MAX_W - k * (INK_MAX_W - INK_MIN_W);
    // gentle pen-pressure modulation (mouse/touch report ~0.5 — neutral)
    if (typeof b.p === 'number' && b.p > 0 && b.p !== 0.5) {
      w *= 0.55 + 0.9 * Math.min(1, Math.max(0, b.p));
    }
    widths.push(Math.min(INK_MAX_W, Math.max(INK_MIN_W, w)));
  }
  return widths;
}

/**
 * Group consecutive near-equal-width segments into single polyline runs —
 * the whole stroke renders as a few <path> elements instead of hundreds of
 * per-segment lines, and round caps/joins keep the run joints seamless
 * (overlapping opaque ink is invisible).
 */
export function inkRuns(points: readonly TimedPoint[]): InkRun[] {
  const widths = strokeWidths(points);
  const runs: InkRun[] = [];
  if (!widths.length) return runs;
  const closeRun = (from: number, to: number, ws: number[]) => {
    if (ws.length < 1) return;
    const width = ws.reduce((a, b) => a + b, 0) / ws.length;
    const coords: string[] = [];
    for (let i = from; i <= to; i++) coords.push(`${points[i].x.toFixed(1)} ${points[i].y.toFixed(1)}`);
    runs.push({ d: `M ${coords.join(' L ')}`, width });
  };
  let start = 0;
  let acc: number[] = [];
  for (let i = 0; i < widths.length; i++) {
    if (acc.length && Math.abs(widths[i] - acc[acc.length - 1]) > RUN_MERGE_EPS) {
      closeRun(start, i, acc);
      start = i;
      acc = [];
    }
    acc.push(widths[i]);
  }
  closeRun(start, points.length - 1, acc);
  return runs;
}

// ---------------------------------------------------------------------------
// Component (props contract unchanged)
// ---------------------------------------------------------------------------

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

  // variable-width ink — the studio's strokes keep their captured timestamps
  // (RawPoint.t survives cleanStroke), so widths are recomputed only when the
  // completed-stroke array changes, never per pointermove
  const ink = React.useMemo(() => strokes.map((s) => inkRuns(s as TimedPoint[])), [strokes]);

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
        {/* ink strokes — velocity-sensitive sumi brush: each run is a short
            path with its own width (fast=thin, slow=thick), round caps/joins */}
        <g fill="none" stroke="var(--ink)" strokeLinecap="round" strokeLinejoin="round">
          {ink.map((runs, i) =>
            runs.map((r, j) => <path key={`${i}-${j}`} d={r.d} strokeWidth={Number(r.width.toFixed(2))} />),
          )}
        </g>
      </svg>
    </div>
  );
}
