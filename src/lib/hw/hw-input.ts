/**
 * HANZI LAB — handwriting input conditioning (refinement pass §1).
 *
 * Pure, dependency-free transforms between the raw pointer-event stream and
 * recognizer-ready stroke data. Everything here is unit-tested; the only
 * side-effecting part of the pipeline lives in the Web Worker.
 *
 * Responsibilities (exactly as specified):
 *  - smooth noisy pointer input (3-point moving average on interior points)
 *  - remove accidental tiny strokes (taps, palm bumps)
 *  - remove duplicate points (sub-pixel jitter)
 *  - PRESERVE stroke order and stroke direction (the primary recognizer
 *    consumes ordered, directional strokes)
 *  - carry optional pressure/timing through untouched when the device
 *    exposes them (recognizers use x/y; ledger stores the rest)
 *  - normalize the whole character into the hanzi_lookup u8 space (0..255)
 *    WITHOUT destroying relative stroke positions (single union-bbox scale —
 *    same global-normalization discipline as the geometric matcher v2)
 */

import type { StrokePoint } from '@/lib/hw-recognizer';

export type RawPoint = StrokePoint & {
  /** ms epoch timestamp of the pointer event, when known. */
  t?: number;
  /** pointer pressure 0..1, when the device reports a meaningful value. */
  p?: number;
  /** 'mouse' | 'pen' | 'touch', when known. */
  pointerType?: string;
};

/** Minimum inter-point distance kept (canvas px) — kills sub-pixel duplicates. */
export const DEDUPE_EPSILON = 1.0;
/** A stroke shorter than this fraction of the canvas is treated as accidental. */
export const TINY_STROKE_CANVAS_RATIO = 0.03;
/** …or with fewer than this many distinct points (a pure tap). */
export const TINY_STROKE_MIN_POINTS = 4;

function pathLength(points: { x: number; y: number }[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) {
    d += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return d;
}

/** Drop consecutive duplicate/near-duplicate points (< eps apart). Order preserved. */
export function dedupePoints(points: RawPoint[], eps = DEDUPE_EPSILON): RawPoint[] {
  if (points.length <= 1) return points.slice();
  const out: RawPoint[] = [points[0]];
  for (let i = 1; i < points.length; i++) {
    const last = out[out.length - 1];
    const d = Math.hypot(points[i].x - last.x, points[i].y - last.y);
    if (d >= eps) out.push(points[i]);
  }
  return out;
}

/**
 * 3-point moving average over interior points ([1,2,1]/4 kernel): removes
 * high-frequency jitter without moving the endpoints — so stroke direction
 * and extent are preserved. Endpoints are never averaged.
 */
export function smoothPoints(points: RawPoint[]): RawPoint[] {
  if (points.length <= 2) return points.slice();
  const out: RawPoint[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1];
    const b = points[i];
    const c = points[i + 1];
    out.push({
      x: (a.x + 2 * b.x + c.x) / 4,
      y: (a.y + 2 * b.y + c.y) / 4,
      ...(b.t !== undefined ? { t: b.t } : {}),
      ...(b.p !== undefined ? { p: b.p } : {}),
      ...(b.pointerType !== undefined ? { pointerType: b.pointerType } : {}),
    });
  }
  out.push(points[points.length - 1]);
  return out;
}

/** Full stroke conditioning: dedupe then smooth (order kept). */
export function cleanStroke(points: RawPoint[]): RawPoint[] {
  return smoothPoints(dedupePoints(points));
}

/** True when a stroke is an accidental tap/palm bump, not writing. */
export function isTinyStroke(stroke: RawPoint[], canvasSize: number): boolean {
  return pathLength(stroke) < canvasSize * TINY_STROKE_CANVAS_RATIO;
}

/** Filter accidental tiny strokes out; returns the survivors unchanged. */
export function dropTinyStrokes(strokes: RawPoint[][], canvasSize: number): RawPoint[][] {
  return strokes.filter((s) => !isTinyStroke(s, canvasSize));
}

/** [minX, minY, maxX, maxY] over all strokes; null when nothing drawn. */
export function unionBounds(strokes: { x: number; y: number }[][]): [number, number, number, number] | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!isFinite(minX) || !isFinite(maxX)) return null;
  return [minX, minY, maxX, maxY];
}

/**
 * Scale the WHOLE character (union bbox) into the hanzi_lookup u8 universe
 * 0..255 with a SINGLE aspect-preserving factor, min-corner at 0 — relative
 * stroke sizes and positions survive (a stroke that was twice as long as its
 * neighbor stays twice as long). Returns plain [x, y] number pairs for the
 * worker postMessage; coordinates are integers (the wasm side quantizes to
 * u8 anyway — we pre-round to avoid double rounding surprises).
 *
 * ORIENTATION (WS1, verified empirically in scripts/hw-wasm-check.mjs): the
 * input strokes are Y-DOWN canvas/pointer-event coordinates (y grows
 * downward), and hanzi_lookup expects exactly that frame — Y-down input
 * scored 10/10 top-1 on the 10 canonical chars vs 1/10 for vertically
 * mirrored (Y-up) input. NO y-flip happens here; the app feeds canvas-space
 * strokes straight through, and the wasm orientation matches. Keep this
 * invariant if the provider is ever swapped.
 */
export function toRecognitionSpace(
  strokes: RawPoint[][],
): { strokes: number[][][]; bounds: [number, number, number, number] | null } {
  const bounds = unionBounds(strokes);
  if (!bounds) return { strokes: [], bounds: null };
  const [minX, minY, maxX, maxY] = bounds;
  const w = maxX - minX;
  const h = maxY - minY;
  const scale = 255 / Math.max(w, h, 1e-6);
  const out = strokes.map((s) =>
    s.map((p) => [
      Math.max(0, Math.min(255, Math.round((p.x - minX) * scale))),
      Math.max(0, Math.min(255, Math.round((p.y - minY) * scale))),
    ]),
  );
  return { strokes: out, bounds };
}

// ---------------------------------------------------------------------------
// Recognizer decimation (V5.7 recognition rescue)
// ---------------------------------------------------------------------------

/**
 * Douglas-Peucker tolerance as a fraction of the character's union-bbox max
 * side. Calibrated by scripts/hw-realistic-probe.mjs (38 chars, deterministic
 * seed): dense pointer streams make hanzi_lookup return [] for EVERY real
 * draw (the engine's reference form is sparse corner-point polylines); DP
 * decimation at ε ≈ 5.5% of the character box restores top-1 to 92–97% and
 * top-5 to 100% on dense+jittered input, while clean input stays at 97%.
 * Fraction-based (not absolute) because the u8 engine sees wobble relative to
 * the character box, whatever the canvas size.
 */
export const DP_EPS_FRACTION = 0.055;
/** Absolute floor (canvas px) so a tiny bbox can never drive ε to ~0. */
export const DP_EPS_FLOOR = 6;

/**
 * Iterative Douglas-Peucker simplification of ONE stroke. Endpoints are always
 * kept; ε is in the same units as the points. Pure — no allocation beyond the
 * keep mask + output array.
 */
export function simplifyStroke<T extends { x: number; y: number }>(points: T[], eps: number): T[] {
  const n = points.length;
  if (n < 3 || eps <= 0) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const sqEps = eps * eps;
  while (stack.length) {
    const [i, j] = stack.pop()!;
    if (j - i < 2) continue;
    const a = points[i];
    const b = points[j];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1e-9;
    let maxD = -1;
    let idx = -1;
    for (let k = i + 1; k < j; k++) {
      const p = points[k];
      let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = a.x + t * dx - p.x;
      const py = a.y + t * dy - p.y;
      const d2 = px * px + py * py;
      if (d2 > maxD) {
        maxD = d2;
        idx = k;
      }
    }
    if (maxD > sqEps && idx > 0) {
      keep[idx] = 1;
      stack.push([i, idx], [idx, j]);
    }
  }
  const out: T[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i]);
  return out;
}

/**
 * Decimate drawn strokes into the sparse corner-point form the hanzi_lookup
 * engine expects (V5.7 root-cause fix): per-stroke Douglas-Peucker at
 * ε = DP_EPS_FRACTION × (union-bbox max side), floored at DP_EPS_FLOOR canvas
 * px. Stroke ORDER and DIRECTION are preserved; the return value is always a
 * fresh array (input untouched); metadata fields survive on kept points.
 *
 * Why: a real pointer draw is dense (one point per ≥1.2px — hundreds per
 * stroke). The engine returns ZERO candidates for dense input, so every real
 * draw silently fell back to the weak geometric matcher (see the measured
 * table in reports/v57-recognition-and-density-plan.md §1.1).
 */
export function decimateForRecognizer<T extends { x: number; y: number }>(strokes: T[][]): T[][] {
  if (!strokes.length) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!isFinite(minX)) return strokes.map((s) => s.slice());
  const eps = Math.max(DP_EPS_FLOOR, DP_EPS_FRACTION * Math.max(maxX - minX, maxY - minY));
  return strokes.map((s) => simplifyStroke(s, eps));
}

/**
 * Optional per-stroke capture metadata for the local recognition ledger:
 * duration (ms) and mean pressure, when the device exposed them.
 */
export function strokeCaptureMeta(stroke: RawPoint[]): { durationMs?: number; meanPressure?: number } {
  const withT = stroke.filter((p) => p.t !== undefined);
  const withP = stroke.filter((p) => typeof p.p === 'number' && p.p > 0 && p.p !== 0.5);
  const meta: { durationMs?: number; meanPressure?: number } = {};
  if (withT.length >= 2) {
    meta.durationMs = Math.max(0, Math.round((withT[withT.length - 1].t as number) - (withT[0].t as number)));
  }
  if (withP.length) {
    meta.meanPressure = Number((withP.reduce((acc, p) => acc + (p.p as number), 0) / withP.length).toFixed(3));
  }
  return meta;
}
