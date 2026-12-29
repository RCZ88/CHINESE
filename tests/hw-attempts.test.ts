/**
 * v5.5 Handwriting desk (书法台) — quantitative per-attempt scoring tests.
 *
 * Covers exactly what the scoring ledger spec asks for:
 *  - scoreAttempt determinism (same input → identical scores)
 *  - clamp bounds (garbage/degenerate input → integers within 0..100, no NaN)
 *  - orderScore proportional penalty when stroke counts differ (fewer AND extra)
 *  - coverage radius behavior (start within 350 units covered, beyond not)
 *  - persistence: 5 attempts for one char land in db.hwAttempts and the
 *    last-5 query (char index → sortBy timestamp) returns them newest-first
 *
 * No WASM needed — canonical glyph geometry is passed inline. fake-indexeddb
 * is provided globally by tests/setup.ts (same convention as hw-refinement).
 */
import { describe, it, expect } from 'vitest';
import { ulid } from 'ulid';
import {
  scoreAttempt,
  normalizeStrokes,
  deriveCoverage,
  COVERAGE_START_RADIUS,
  type CanonicalGlyph,
} from '@/lib/hw/scoring';
import { db } from '@/lib/db/db';
import type { HwAttemptRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Fixtures — synthetic canonical glyphs in the RAW MMAH shape (Y-up, 1024
// space, baseline y=900) exactly as db.charGraphics.md stores them.
// ---------------------------------------------------------------------------

/** 三-like glyph: 3 stacked horizontal strokes, Y-UP medians. */
const THREE_MEDIANS: number[][][] = [
  [
    [100, 800],
    [300, 800],
  ],
  [
    [100, 500],
    [300, 500],
  ],
  [
    [100, 200],
    [300, 200],
  ],
];

const THREE: CanonicalGlyph = { medians: THREE_MEDIANS, strokes: 3 };

/** Flipped to the Y-DOWN canvas frame — what a pixel-perfect draw looks like. */
const THREE_DRAWN_IDENTITY = THREE_MEDIANS.map((m) => m.map((p) => ({ x: p[0], y: 900 - p[1] })));

const attempt = (over: Partial<Parameters<typeof scoreAttempt>[0]> = {}) =>
  ({
    char: '三',
    drawn: THREE_DRAWN_IDENTITY,
    canonical: THREE,
    durationMs: 4200,
    mode: 'free' as const,
    ...over,
  }) satisfies Parameters<typeof scoreAttempt>[0];

// ---------------------------------------------------------------------------
// Determinism
// ---------------------------------------------------------------------------

describe('scoreAttempt determinism', () => {
  it('same input object → identical scores', () => {
    const a = scoreAttempt(attempt());
    const b = scoreAttempt(attempt());
    expect(a).toEqual(b);
  });

  it('structurally identical fresh input → identical scores', () => {
    const a = scoreAttempt(attempt());
    const b = scoreAttempt(
      attempt({
        drawn: THREE_MEDIANS.map((m) => m.map((p) => ({ x: p[0], y: 900 - p[1] }))),
      }),
    );
    expect(a).toEqual(b);
  });

  it('a pixel-perfect copy of the glyph scores the maximum on all three axes', () => {
    const s = scoreAttempt(attempt());
    expect(s).toEqual({ accuracyScore: 100, orderScore: 100, shapeScore: 100 });
  });
});

// ---------------------------------------------------------------------------
// Clamp bounds — garbage and degenerate input
// ---------------------------------------------------------------------------

describe('clamp bounds (garbage input → integers in 0..100)', () => {
  const GARBAGE = [
    [[{ x: 700, y: 100 }, { x: 900, y: 300 }]],
    [[{ x: 210, y: 210 }]], // a tap (single point)
    [
      [{ x: 0, y: 420 }, { x: 420, y: 0 }],
      [{ x: 0, y: 0 }],
      [{ x: 90, y: 90 }, { x: 91, y: 91 }, { x: 92, y: 92 }],
    ],
    [], // nothing drawn at all
  ];

  it.each(GARBAGE.map((drawn, i) => [i, drawn] as const))('garbage case %i stays inside 0..100 without NaN', (_i, drawn) => {
    const s = scoreAttempt(attempt({ drawn }));
    for (const v of [s.accuracyScore, s.orderScore, s.shapeScore]) {
      expect(Number.isInteger(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
      expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('an empty canonical glyph scores all zeros', () => {
    const s = scoreAttempt(attempt({ canonical: { medians: [], strokes: 0 } }));
    expect(s).toEqual({ accuracyScore: 0, orderScore: 0, shapeScore: 0 });
  });
});

// ---------------------------------------------------------------------------
// Order score — proportional stroke-count penalty
// ---------------------------------------------------------------------------

describe('orderScore stroke-count penalty', () => {
  it('drawing only 2 of 3 strokes: 100 × min/max = 67 with perfect direction', () => {
    const drawn = THREE_DRAWN_IDENTITY.slice(0, 2); // top two strokes, identity
    const s = scoreAttempt(attempt({ drawn }));
    expect(s.orderScore).toBe(Math.round(100 * (2 / 3))); // 67
    expect(s.shapeScore).toBe(100); // matched strokes are identical
    // coverage: only canonical strokes with a drawn start within the radius
    const expectedAccuracy = Math.round(0.5 * 100 + 0.3 * s.orderScore + 0.2 * (1 / 3) * 100);
    expect(s.accuracyScore).toBe(expectedAccuracy);
  });

  it('drawing 4 strokes for a 3-stroke glyph: 100 × 3/4 = 75', () => {
    // extra stroke kept INSIDE the existing union bbox → the 3 identity
    // strokes stay normalized identically to the perfect copy
    const drawn = [
      ...THREE_DRAWN_IDENTITY,
      [
        { x: 150, y: 400 },
        { x: 250, y: 450 },
      ],
    ];
    const s = scoreAttempt(attempt({ drawn }));
    expect(s.orderScore).toBe(75);
    expect(s.shapeScore).toBe(100);
  });

  it('reversed stroke direction contributes 0 to the order score', () => {
    const drawn = THREE_DRAWN_IDENTITY.map((s) => [...s].reverse()); // every stroke backwards
    const s = scoreAttempt(attempt({ drawn }));
    expect(s.orderScore).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Coverage radius behavior (350-unit start proximity, 1024-space)
// ---------------------------------------------------------------------------

describe('coverage radius behavior', () => {
  const TWO: CanonicalGlyph = {
    medians: [
      [
        [100, 800],
        [300, 800],
      ],
      [
        [100, 200],
        [300, 200],
      ],
    ],
    strokes: 2,
  };
  const twoDrawn = TWO.medians.map((m) => m.map((p) => ({ x: p[0], y: 900 - p[1] })));

  it('COVERAGE_START_RADIUS is the documented 350 MMAH units', () => {
    expect(COVERAGE_START_RADIUS).toBe(350);
  });

  it('starts at the canonical positions → full coverage', () => {
    const s = scoreAttempt(attempt({ canonical: TWO, drawn: twoDrawn }));
    expect(s.orderScore).toBe(100);
    expect(s.shapeScore).toBe(100);
    expect(deriveCoverage(s)).toBe(100);
  });

  it('one start beyond the radius, one within → half coverage (order/shape intact)', () => {
    // stroke 0 shifted +600 in x (start lands ~768 units from the canonical
    // start after normalization → OUTSIDE the 350 radius), stroke 1 untouched
    // (start ~256 units away → INSIDE). Directions and per-stroke shapes stay
    // perfect, so the coverage drop is observable in the blend.
    const drawn = [
      [
        { x: 700, y: 100 },
        { x: 900, y: 100 },
      ],
      twoDrawn[1],
    ];
    const s = scoreAttempt(attempt({ canonical: TWO, drawn }));
    expect(s.orderScore).toBe(100);
    expect(s.shapeScore).toBe(100);
    expect(s.accuracyScore).toBe(90); // 50 + 30 + 0.2×50
    expect(deriveCoverage(s)).toBe(50);
  });

  it('drawing from the wrong end of the glyph → start far outside the radius, coverage 0', () => {
    const ONE: CanonicalGlyph = {
      medians: [
        [
          [100, 450],
          [300, 450],
        ],
      ],
      strokes: 1,
    };
    const drawn = [
      [
        { x: 300, y: 450 },
        { x: 100, y: 450 },
      ], // right → left: start mirrors to the far corner
    ];
    const s = scoreAttempt(attempt({ canonical: ONE, drawn }));
    expect(s.orderScore).toBe(0);
    expect(s.shapeScore).toBe(0);
    expect(s.accuracyScore).toBe(0);
    expect(deriveCoverage(s)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// normalizeStrokes — screen → 1024 MMAH space
// ---------------------------------------------------------------------------

describe('normalizeStrokes', () => {
  it('maps any screen scale into 0..1024 preserving relative geometry', () => {
    // 420-px canvas: a half-width stroke and a quarter-width stroke
    const drawn = [
      [
        { x: 0, y: 100 },
        { x: 210, y: 100 },
      ],
      [
        { x: 0, y: 300 },
        { x: 105, y: 300 },
      ],
    ];
    const out = normalizeStrokes(drawn);
    expect(out).toHaveLength(2);
    const len = (s: number[][]) =>
      Math.hypot(s[s.length - 1][0] - s[0][0], s[s.length - 1][1] - s[0][1]);
    // relative 2:1 length ratio survives the single union-bbox scale
    expect(len(out[0]) / len(out[1])).toBeCloseTo(2, 1);
    for (const s of out) {
      for (const p of s) {
        expect(p[0]).toBeGreaterThanOrEqual(0);
        expect(p[0]).toBeLessThanOrEqual(1024);
        expect(p[1]).toBeGreaterThanOrEqual(0);
        expect(p[1]).toBeLessThanOrEqual(1024);
      }
    }
  });

  it('drops empty strokes and returns [] for empty input', () => {
    expect(normalizeStrokes([])).toEqual([]);
    expect(normalizeStrokes([[]])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Persistence — real rows in db.hwAttempts, last-5 query newest-first
// ---------------------------------------------------------------------------

describe('hwAttempts persistence + last-5 query', () => {
  it('5 attempts for one char: char-indexed query returns them timestamp-desc', async () => {
    const base = Date.now() - 60_000;
    const row = (char: string, i: number, accuracyScore: number): HwAttemptRow => ({
      id: ulid(),
      char,
      timestamp: base + i * 1000,
      accuracyScore,
      orderScore: Math.min(100, accuracyScore + 5),
      shapeScore: Math.max(0, accuracyScore - 5),
      durationMs: 3000 + i * 250,
      mode: i % 2 === 0 ? 'free' : 'guided',
      strokes: 3,
    });
    // 5 real attempts for 三, interleaved with 2 attempts for another char —
    // the query must isolate by char AND order by timestamp.
    const sanRows = [0, 1, 2, 3, 4].map((i) => row('三', i * 2, 40 + i * 12));
    const otherRows = [row('人', 1, 50), row('人', 7, 60)];
    for (const r of [...sanRows, ...otherRows]) {
      await db.hwAttempts.add(r);
    }
    expect(await db.hwAttempts.count()).toBe(7);

    // the last-5 query the sparkline uses: char index filter → sort by
    // timestamp ascending → take the last 5 → newest-first.
    const all = await db.hwAttempts.where('char').equals('三').sortBy('timestamp');
    expect(all).toHaveLength(5);
    const last5 = all.slice(-5).reverse();
    expect(last5.map((r) => r.timestamp)).toEqual([...sanRows].reverse().map((r) => r.timestamp));
    expect(last5[0].accuracyScore).toBe(88); // newest attempt first
    expect(last5[4].accuracyScore).toBe(40); // oldest attempt last
    // every row carries the full ledger shape
    for (const r of last5) {
      expect(r.id).toBeTruthy();
      expect(['free', 'guided', 'memory']).toContain(r.mode);
      expect(Number.isInteger(r.strokes)).toBe(true);
    }
  });
});
