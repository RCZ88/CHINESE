/**
 * Refinement pass §1 tests — recognizer provider seam + input conditioning +
 * WASM candidate mapping + fallback behavior.
 *
 * The WASM worker itself cannot run under vitest/node environment (it is a
 * browser Web Worker with importScripts); what IS testable here is exactly
 * what §7 asks for:
 *   - recognizer provider selection & fallback behavior (fake providers)
 *   - input smoothing / tiny-stroke removal / duplicate-point removal
 *   - consistent character normalization into the u8 recognition space
 *   - WASM match → candidate mapping (score/margin/confidence/uncertainty)
 *   - the ledger statistics computation used by the Recognition Report
 */
import { describe, it, expect, beforeAll } from 'vitest';
import {
  cleanStroke,
  dedupePoints,
  dropTinyStrokes,
  isTinyStroke,
  smoothPoints,
  strokeCaptureMeta,
  toRecognitionSpace,
  unionBounds,
  type RawPoint,
} from '@/lib/hw/hw-input';
import { mapWasmMatches, marginToConfidence, SOLO_CONFIDENCE, WEAK_MARGIN } from '@/lib/hw/wasm-provider';
import { rankWithProviders } from '@/lib/hw/recognizer';
import { computeRealStats } from '@/lib/hw/ledger';
import type { HwCandidate, StrokePoint } from '@/lib/hw-recognizer';
import type { HwCorrectionRow } from '@/lib/domain/types';
import { db } from '@/lib/db/db';
import { loadChars } from '../scripts/hw-benchmark';

// Seed the full MMaH pack into fake-indexeddb once so the GEOMETRIC FALLBACK
// path in rankWithProviders has the real template library (mirrors production).
beforeAll(async () => {
  const rows = loadChars();
  await db.charGraphics.bulkPut(
    rows.map((r) => ({ c: r.c, char: r.c, md: r.md, st: [] as string[] })),
  );
});

// ---------------------------------------------------------------------------
// Input conditioning
// ---------------------------------------------------------------------------

const pt = (x: number, y: number, extra: Partial<RawPoint> = {}): RawPoint => ({ x, y, ...extra });

describe('input conditioning (§1)', () => {
  it('drops duplicate/sub-pixel points and preserves order', () => {
    const pts = [pt(0, 0), pt(0.4, 0), pt(50, 0), pt(50, 0), pt(100, 0)];
    const out = dedupePoints(pts, 1.0);
    expect(out.map((p) => p.x)).toEqual([0, 50, 100]);
  });

  it('smooths interior points but never moves endpoints', () => {
    const pts = [pt(0, 0), pt(10, 0), pt(20, 6), pt(30, 0)];
    const out = smoothPoints(pts);
    expect(out[0]).toEqual(pts[0]);
    expect(out[out.length - 1]).toEqual(pts[pts.length - 1]);
    // interior point pulled toward neighbors ([1,2,1]/4 kernel)
    expect(out[1].x).toBeCloseTo((0 + 20 + 20) / 4, 5);
    expect(out[1].y).toBeCloseTo((0 + 6 + 0) / 4, 5);
  });

  it('carries optional pressure/timing/pointerType through cleaning', () => {
    const pts = [pt(0, 0, { t: 100, p: 0.7, pointerType: 'pen' }), pt(40, 0, { t: 140, p: 0.7, pointerType: 'pen' })];
    const out = cleanStroke(pts);
    expect(out.every((p) => p.t !== undefined && p.p === 0.7 && p.pointerType === 'pen')).toBe(true);
  });

  it('rejects accidental tiny strokes (taps/palm bumps)', () => {
    const canvas = 420;
    const tap: RawPoint[] = [pt(100, 100), pt(101, 101), pt(102, 100)];
    const real: RawPoint[] = [pt(10, 210), pt(100, 210), pt(200, 210)];
    expect(isTinyStroke(tap, canvas)).toBe(true);
    expect(isTinyStroke(real, canvas)).toBe(false);
    expect(dropTinyStrokes([real, tap, real], canvas)).toHaveLength(2);
  });

  it('normalizes into the 0..255 u8 space with relative geometry intact', () => {
    // one long stroke (half canvas wide) + one short stroke (quarter wide)
    const long = [pt(0, 100), pt(210, 100)];
    const short = [pt(0, 300), pt(105, 300)];
    const { strokes, bounds } = toRecognitionSpace([long, short]);
    expect(bounds).toEqual([0, 100, 210, 300]);
    const longLen = strokes[0][strokes[0].length - 1][0] - strokes[0][0][0];
    const shortLen = strokes[1][strokes[1].length - 1][0] - strokes[1][0][0];
    // relative length ratio preserved: long is twice the short stroke
    expect(longLen / shortLen).toBeCloseTo(2, 1);
    // all coordinates inside u8 range and integer
    for (const s of strokes) {
      for (const p of s) {
        expect(p[0]).toBeGreaterThanOrEqual(0);
        expect(p[0]).toBeLessThanOrEqual(255);
        expect(p[1]).toBeGreaterThanOrEqual(0);
        expect(p[1]).toBeLessThanOrEqual(255);
        expect(Number.isInteger(p[0]) && Number.isInteger(p[1])).toBe(true);
      }
    }
  });

  it('unionBounds handles empty input', () => {
    expect(unionBounds([])).toBeNull();
  });

  it('strokeCaptureMeta extracts duration and mean pressure when meaningful', () => {
    const withMeta = [pt(0, 0, { t: 100, p: 0.6 }), pt(10, 0, { t: 260, p: 0.8 })];
    expect(strokeCaptureMeta(withMeta)).toEqual({ durationMs: 160, meanPressure: 0.7 });
    // mouse pressure 0.5 is the W3C default → not "meaningful", not captured
    const mouse = [pt(0, 0, { t: 100, p: 0.5 }), pt(10, 0, { t: 160, p: 0.5 })];
    expect(strokeCaptureMeta(mouse)).toEqual({ durationMs: 60 });
    const noMeta = [pt(0, 0), pt(10, 0)];
    expect(strokeCaptureMeta(noMeta)).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// WASM match → candidate mapping (calibration)
// ---------------------------------------------------------------------------

describe('wasm candidate mapping (§1)', () => {
  it('maps ranked matches with margin-calibrated confidence and rank', () => {
    const strokes = 3 as const;
    const out = mapWasmMatches(
      [
        { hanzi: '三', score: 2.03 },
        { hanzi: '士', score: 1.48 },
      ],
      (c) => (c === '三' ? 3 : 3),
      strokes,
    );
    expect(out).toHaveLength(2);
    expect(out[0].char).toBe('三');
    expect(out[0].rank).toBe(0);
    expect(out[0].strokeCount).toBe(3);
    expect(out[0].provider).toBe('wasm-hanzi-lookup');
    // margin (2.03-1.48)/2.03 ≈ 0.27 → confident
    expect(out[0].margin).toBeCloseTo(0.271, 2);
    expect(out[0].confidence).toBeGreaterThan(0.8);
    expect(out[0].uncertain).toBe(false);
    // runner-up (last candidate): no margin exists → solo confidence, not uncertain
    expect(out[1].rank).toBe(1);
    expect(out[1].uncertain).toBe(false);
  });

  it('flags near-ties as uncertain (人 vs 入) and weak matches too', () => {
    const nearTie = mapWasmMatches(
      [
        { hanzi: '入', score: 1.837 },
        { hanzi: '人', score: 1.799 },
      ],
      () => 2,
      2,
    );
    expect(nearTie[0].margin).toBeLessThan(WEAK_MARGIN);
    expect(nearTie[0].uncertain).toBe(true);
    expect(nearTie[0].confidence).toBeLessThan(0.45 + 0.05); // low confidence region

    // absolute-score floor: 0.2 score against 4 drawn strokes → too weak
    const weak = mapWasmMatches([{ hanzi: '口', score: 0.2 }], () => 3, 4);
    expect(weak[0].uncertain).toBe(true);
  });

  it('a single returned candidate gets the documented solo confidence', () => {
    const solo = mapWasmMatches([{ hanzi: '一', score: 1.02 }], () => 1, 1);
    expect(solo[0].confidence).toBe(SOLO_CONFIDENCE);
    expect(solo[0].margin).toBeUndefined();
  });

  it('marks stroke counts missing until the index resolves them', () => {
    const out = mapWasmMatches([{ hanzi: '夔', score: 1.0 }], () => undefined, 5);
    expect(out[0].strokeCountMissing).toBe(true);
    expect(out[0].strokeCount).toBe(0);
  });

  it('marginToConfidence anchors: 0.72 → ~1.0, 0.02 → low', () => {
    expect(marginToConfidence(0.72)).toBeGreaterThan(0.95);
    expect(marginToConfidence(0.02)).toBeLessThan(0.4);
  });
});

// ---------------------------------------------------------------------------
// Provider seam: selection + fallback
// ---------------------------------------------------------------------------

type FakeWasm = { isReady: () => boolean; recognize: (s: RawPoint[][], l: number, r?: (c: string) => number | undefined) => Promise<HwCandidate[]> };

describe('provider seam (§1, §7 fallback behavior)', () => {
  const oneStroke = [[{ x: 0, y: 210 }, { x: 420, y: 210 }]] as StrokePoint[][];

  it('uses the wasm provider when ready and stamps provider on rows', async () => {
    const fake: FakeWasm = {
      isReady: () => true,
      recognize: async () => [
        { char: '一', score: 1.02, strokeCount: 1, rank: 0, confidence: 0.9, provider: 'wasm-hanzi-lookup' },
      ],
    };
    const out = await rankWithProviders(oneStroke as RawPoint[][], fake);
    expect(out).toHaveLength(1);
    expect(out[0].provider).toBe('wasm-hanzi-lookup');
  });

  it('falls back to the geometric matcher when the wasm provider is not ready', async () => {
    const fake: FakeWasm = { isReady: () => false, recognize: async () => [] };
    const out = await rankWithProviders(oneStroke as RawPoint[][], fake);
    // geometric v2 over the real template pack must rank 一 top-1 (identity input)
    expect(out[0]?.char).toBe('一');
    expect(out[0]?.provider).toBe('geometric-v2');
  });

  it('falls back when the wasm provider throws mid-session (worker crash path)', async () => {
    const fake: FakeWasm = {
      isReady: () => true,
      recognize: async () => {
        throw new Error('worker crashed');
      },
    };
    const out = await rankWithProviders(oneStroke as RawPoint[][], fake);
    expect(out[0]?.provider).toBe('geometric-v2');
  });

  it('falls back when the wasm provider answers zero candidates', async () => {
    const fake: FakeWasm = { isReady: () => true, recognize: async () => [] };
    const out = await rankWithProviders(oneStroke as RawPoint[][], fake);
    expect(out[0]?.provider).toBe('geometric-v2');
  });

  it('returns [] for empty input without touching any provider', async () => {
    const out = await rankWithProviders([], { isReady: () => true, recognize: async () => [] });
    expect(out).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Recognition ledger statistics (real top-1 / top-5 computation)
// ---------------------------------------------------------------------------

describe('recognition ledger stats (§1 real-performance measurement)', () => {
  const compute = computeRealStats;

  const row = (over: Partial<HwCorrectionRow>): HwCorrectionRow =>
    ({
      id: 'x',
      ts: 1,
      drawnAs: '入',
      correctedTo: '人',
      correctedRank: 2,
      strokeCount: 2,
      surface: 'free-draw',
      ...over,
    }) as HwCorrectionRow;

  it('computes real top-1 / top-5 from full-protocol rows only', () => {
    const rows = [
      row({ full: true, correctedRank: 1 }),
      row({ full: true, correctedRank: 1 }),
      row({ full: true, correctedRank: 3 }),
      row({ full: true, correctedRank: 0 }),
      row({ correctedRank: 4 }), // legacy — corrections-only era
    ];
    const stats = compute(rows);
    expect(stats.fullRows).toBe(4);
    expect(stats.legacyRows).toBe(1);
    expect(stats.top1).toBe(2);
    expect(stats.top5).toBe(1);
    expect(stats.typedMiss).toBe(1);
    expect(stats.corrections).toBe(3); // full rows: rank3 + rank0 · legacy: 1
  });

  it('aggregates provider split and median duration', () => {
    const rows = [
      row({ full: true, correctedRank: 1, provider: 'wasm-hanzi-lookup', durationMs: 3000 }),
      row({ full: true, correctedRank: 2, provider: 'wasm-hanzi-lookup', durationMs: 5000 }),
      row({ full: true, correctedRank: 1, provider: 'geometric-v2', durationMs: 7000 }),
    ];
    const stats = compute(rows);
    expect(stats.byProvider['wasm-hanzi-lookup']).toBe(2);
    expect(stats.byProvider['geometric-v2']).toBe(1);
    expect(stats.medianDurationMs).toBe(5000);
  });

  it('empty ledger yields zeroed stats', () => {
    const stats = compute([]);
    expect(stats.fullRows).toBe(0);
    expect(stats.top1).toBe(0);
    expect(stats.medianDurationMs).toBeNull();
  });
});
