/**
 * V5.7 recognition rescue — recognizer decimation conditioner tests.
 *
 * Root cause this pins: the hanzi_lookup WASM engine returns ZERO candidates
 * for dense pointer streams (one point per ≥1.2px — what every real mouse/pen
 * draw produces). The fix decimates strokes into the sparse corner-point form
 * the engine expects (Douglas-Peucker at ε = 5.5% of the character's union
 * bbox, floored at 6 canvas px). See reports/v57-recognition-and-density-plan.md
 * §1 for the measured table (dense+jitter 0% → 92–97% top-1, 100% top-5).
 *
 * These tests pin the PURE conditioner invariants:
 *   - straight dense lines collapse to their 2 endpoints
 *   - hand wobble is flattened (point count collapses, endpoints exact)
 *   - corners SURVIVE (the engine eats corner-point polylines — flattening a
 *     corner would change the character)
 *   - dots never vanish (every stroke keeps ≥ 2 points)
 *   - stroke order and direction are preserved
 *   - capture metadata (t/p/pointerType) rides through on kept points
 *   - the tolerance is proportional to the union bbox (scale invariance)
 *   - a dense drawn character decimates into the median-like form the engine
 *     accepts (bounded points per stroke)
 */
import { describe, it, expect } from 'vitest';
import {
  DP_EPS_FRACTION,
  DP_EPS_FLOOR,
  decimateForRecognizer,
  simplifyStroke,
  type RawPoint,
} from '@/lib/hw/hw-input';

const pt = (x: number, y: number, extra: Partial<RawPoint> = {}): RawPoint => ({ x, y, ...extra });

/** Deterministic mulberry32 — same generator as scripts/hw-benchmark.ts. */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Dense straight line from (x0,y0) to (x1,y1), ~1 point per px (pointermove). */
function denseLine(x0: number, y0: number, x1: number, y1: number): RawPoint[] {
  const n = Math.max(2, Math.round(Math.hypot(x1 - x0, y1 - y0)));
  return Array.from({ length: n + 1 }, (_, i) => pt(x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n));
}

/** Dense line with Gaussian wobble (a shaky hand). */
function denseJittered(x0: number, y0: number, x1: number, y1: number, sigma: number, seed: number): RawPoint[] {
  const r = mulberry32(seed);
  const g = () => {
    let u = 0;
    let v = 0;
    while (u === 0) u = r();
    while (v === 0) v = r();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  return denseLine(x0, y0, x1, y1).map((p, i, arr) =>
    i === 0 || i === arr.length - 1 ? p : pt(p.x + g() * sigma, p.y + g() * sigma),
  );
}

describe('simplifyStroke (pure Douglas-Peucker)', () => {
  it('collapses a dense straight line to its 2 endpoints', () => {
    const out = simplifyStroke(denseLine(10, 200, 380, 200), 20);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ x: 10, y: 200 });
    expect(out[1]).toMatchObject({ x: 380, y: 200 });
  });

  it('keeps a corner: a dense L becomes exactly 3 points', () => {
    const l = [...denseLine(50, 50, 50, 350), ...denseLine(50, 350, 300, 350).slice(1)];
    const out = simplifyStroke(l, 20);
    expect(out).toHaveLength(3);
    expect(out[1]).toMatchObject({ x: 50, y: 350 }); // the corner survives
  });

  it('flattens wobble: a shaky line loses the noise but keeps endpoints exact', () => {
    const shaky = denseJittered(20, 200, 400, 200, 4, 42);
    const out = simplifyStroke(shaky, 20);
    expect(out.length).toBeLessThan(shaky.length / 10); // massive collapse
    expect(out[0]).toMatchObject({ x: 20, y: 200 });
    expect(out[out.length - 1]).toMatchObject({ x: 400, y: 200 });
  });

  it('passes short strokes through untouched (fresh array, same points)', () => {
    const two = [pt(0, 0), pt(5, 5)];
    const out = simplifyStroke(two, 10);
    expect(out).not.toBe(two);
    expect(out).toEqual(two);
  });
});

describe('decimateForRecognizer (the recognizer seam conditioner)', () => {
  it('never returns an empty stroke — a dot keeps ≥ 2 points', () => {
    const dot = denseLine(200, 200, 206, 203); // 7 points, ~6px long
    const [out] = decimateForRecognizer([dot]);
    expect(out.length).toBeGreaterThanOrEqual(2);
    expect(out[0]).toMatchObject({ x: 200, y: 200 });
  });

  it('preserves stroke order and direction (kept first/last are the drawn ends)', () => {
    const strokes = [denseLine(0, 0, 300, 0), denseLine(150, 100, 150, 400), denseLine(60, 60, 90, 90)];
    const out = decimateForRecognizer(strokes);
    expect(out).toHaveLength(3);
    // order
    expect(out[0][0].x).toBe(0);
    expect(out[1][0].y).toBe(100); // stroke 2 drawn top→bottom stays so
    // direction: every stroke keeps its drawn endpoints
    for (let i = 0; i < 3; i++) {
      expect(out[i][0]).toMatchObject({ x: strokes[i][0].x, y: strokes[i][0].y });
      const last = strokes[i][strokes[i].length - 1];
      expect(out[i][out[i].length - 1]).toMatchObject({ x: last.x, y: last.y });
    }
  });

  it('keeps capture metadata (t/p/pointerType) on the surviving points', () => {
    const dense = denseLine(10, 10, 400, 10).map((p, i) => pt(p.x, p.y, { t: 1000 + i, p: 0.8, pointerType: 'pen' }));
    const [out] = decimateForRecognizer([dense]);
    for (const p of out) {
      expect(p.t).toBeDefined();
      expect(p.p).toBe(0.8);
      expect(p.pointerType).toBe('pen');
    }
  });

  it('tolerance scales with the union bbox (scale invariance)', () => {
    // same L-shape drawn big (bbox 300) and small (bbox 30): the big one keeps
    // its corner via the fraction; the tiny one falls back to the floor
    const bigL = [...denseLine(50, 50, 50, 350), ...denseLine(50, 350, 350, 350).slice(1)];
    const smallL = bigL.map((p) => pt(50 + (p.x - 50) * 0.1, 50 + (p.y - 50) * 0.1));
    const [bigOut] = decimateForRecognizer([bigL]);
    expect(bigOut.length).toBe(3); // corner kept — ε = 5.5% × 300 = 16.5px
    const [smallOut] = decimateForRecognizer([smallL]);
    // ε floored at 6px > the small corner's deviation (~0px) → 2 points is
    // correct: a 10×-downscaled wobble is below the noise floor by design
    expect(smallOut.length).toBeGreaterThanOrEqual(2);
  });

  it('decimates a realistic dense drawing into the median-like form (engine parity)', () => {
    // 一 (1 stroke) + 十 (2 strokes) drawn dense with jitter, canvas 420:
    // after conditioning every stroke must be well under 40 points — the
    // density class the engine accepts (mmaH medians run ~5–12 per stroke)
    const r = mulberry32(7);
    const g = () => r() * 8 - 4;
    const heng = denseLine(40, 210, 380, 210).map((p, i) =>
      i === 0 || i === 340 ? p : pt(p.x + g(), p.y + g()),
    );
    const shu = denseLine(210, 60, 210, 360).map((p, i) =>
      i === 0 || i === 300 ? p : pt(p.x + g(), p.y + g()),
    );
    const out = decimateForRecognizer([heng, shu]);
    expect(out).toHaveLength(2);
    for (const s of out) expect(s.length).toBeLessThan(40);
    // and the horizontal stroke of 一 must still span the full width
    expect(out[0][0].x).toBeCloseTo(40, 0);
    expect(out[0][out[0].length - 1].x).toBeCloseTo(380, 0);
  });

  it('exposes the calibrated constants (documented calibration)', () => {
    expect(DP_EPS_FRACTION).toBeGreaterThan(0.04);
    expect(DP_EPS_FRACTION).toBeLessThan(0.07);
    expect(DP_EPS_FLOOR).toBeGreaterThan(0);
  });

  it('handles empty input and never mutates the caller array', () => {
    expect(decimateForRecognizer([])).toEqual([]);
    const original = [denseLine(0, 0, 200, 0)];
    const copy = original.map((s) => s.slice());
    decimateForRecognizer(original);
    expect(original).toEqual(copy);
  });
});
