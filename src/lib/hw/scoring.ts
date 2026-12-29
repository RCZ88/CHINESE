/**
 * HANZI LAB — quantitative per-attempt handwriting scoring (v5.5 书法台).
 *
 * Pure, deterministic geometry scoring of ONE finished writing attempt against
 * the canonical Make-Me-A-Hanzi glyph of the target character. No database
 * imports, no randomness, no clock — same input always yields the same scores
 * (unit-tested). The studio components call `scoreAttempt()` right after the
 * existing recognition flow finishes an attempt, then persist ONE HwAttemptRow
 * (db v10 `hwAttempts`) per finished attempt.
 *
 * Coordinate contract (parity with the recognizer stack, see hw-input.ts and
 * hw-recognizer.ts):
 *  - DRAWN strokes arrive in screen space (Y-DOWN, origin top-left; free-draw
 *    canvas 0..420, guided writer container pixels — any uniform scale works).
 *    `normalizeStrokes()` maps them into the canonical 1024-unit MMAH space
 *    with a SINGLE union-bbox scale (aspect-preserving, min-corner at 0) —
 *    the same global-normalization discipline as toRecognitionSpace(), so
 *    relative stroke sizes/positions survive.
 *  - CANONICAL medians (db.charGraphics.md) are Y-UP (origin bottom-left,
 *    baseline y=900). They are flipped to the Y-down frame (y → 900 − y) at
 *    ingestion inside scoreAttempt — the exact parity flip buildTemplates()
 *    applies — then normalized through the same union-bbox transform.
 *
 * Score definitions (all clamped to integers 0–100):
 *
 *  orderScore   = countFactor × directionFactor
 *    countFactor   = min(drawn, canonical) / max(drawn, canonical)   — a
 *    proportional penalty whenever the stroke count differs from the glyph.
 *    directionFactor = mean over matched index-aligned strokes of the cosine
 *    similarity between the drawn start→end vector and the canonical
 *    start→end vector (per-stroke cosine clamped to [0, 1]: a reversed or
 *    perpendicular stroke contributes 0 — reversal additionally destroys the
 *    shape score below, so it is never rewarded).
 *
 *  shapeScore   = mean over matched strokes of clamp(100 − dist × K), K = 140.
 *    dist = mean Euclidean distance between the two medians resampled to
 *    N = 16 points after Procrustes-lite normalization: each stroke is
 *    translated to its own centroid and scaled to unit RMS (sqrt of the mean
 *    squared distance from the centroid). CALIBRATION: in unit-RMS space a
 *    careful near-copy sits around dist 0.05–0.15 → 79–93, ordinary honest
 *    writing 0.15–0.28 → 61–79, and sloppy/badly proportioned writing
 *    0.3–0.45 → 37–58; K = 140 lands those bands where the spec wants them
 *    (near-copy 80–95, sloppy 40–60) and pushes garbage (dist ≥ 0.72) to 0.
 *
 *  accuracyScore = round(0.5 × shapeScore + 0.3 × orderScore + 0.2 × coverage×100)
 *    coverage = fraction of canonical strokes that have a drawn counterpart
 *    (index i < min(drawn, canonical)) whose START point lies within
 *    COVERAGE_START_RADIUS = 350 units (1024-space, ≈ one third of the glyph)
 *    of the canonical stroke's start point — placement fidelity.
 *    accuracyScore is blended from the ROUNDED order/shape scores so the
 *    persisted row is self-consistent: `deriveCoverage()` recovers coverage
 *    from the three persisted integers to within ±2.5 points (the rounding
 *    noise of the blend divided by the 0.2 weight).
 */

import { resample } from '@/lib/hw-recognizer';

// ---------------------------------------------------------------------------
// Public types & constants
// ---------------------------------------------------------------------------

/** A drawn stroke as captured from a pointer device (screen space, Y-down). */
export type DrawnPoint = { x: number; y: number };
export type DrawnStroke = DrawnPoint[];

/** Canonical glyph geometry — the raw db.charGraphics fields of the target. */
export type CanonicalGlyph = {
  /** MMAH medians, Y-UP 1024-space, [stroke][point][x, y] (charGraphics.md). */
  medians: number[][][];
  /** canonical stroke count (charGraphics.st.length). */
  strokes: number;
};

export type HwMode = 'free' | 'guided' | 'memory';

export type ScoreAttemptInput = {
  char: string;
  /** drawn strokes (any uniform screen scale; Y-down). */
  drawn: DrawnStroke[];
  /** canonical reference glyph (from db.charGraphics.get(char)). */
  canonical: CanonicalGlyph;
  /** wall-clock attempt duration (carried for ledger symmetry; not used by the geometry). */
  durationMs: number;
  /** studio mode (carried for ledger symmetry; not used by the geometry). */
  mode: HwMode;
};

export type HwScores = {
  accuracyScore: number;
  orderScore: number;
  shapeScore: number;
};

/** accuracy blend weights (sum = 1). */
export const SHAPE_WEIGHT = 0.5;
export const ORDER_WEIGHT = 0.3;
export const COVERAGE_WEIGHT = 0.2;
/** per-stroke resample count for the Procrustes-lite shape comparison. */
export const SHAPE_RESAMPLE_N = 16;
/** shape score slope — see calibration note in the file header. */
export const SHAPE_DISTANCE_K = 140;
/** coverage radius in 1024-space MMAH units (≈ one third of the glyph). */
export const COVERAGE_START_RADIUS = 350;
/** canonical MMAH space size; also the Y-flip baseline (y → 900 − y). */
const MMAH_SPACE = 1024;
const MMAH_BASELINE_Y = 900;
/** magnitude below which a start→end vector counts as degenerate (a tap). */
const DEGENERATE_EPS = 1e-9;

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

/**
 * Map drawn strokes (screen space, any uniform scale) into the canonical
 * 1024-unit MMAH space with a SINGLE union-bounding-box scale (aspect
 * preserving via max(w, h), min-corner at 0) — the same global-normalization
 * discipline as hw-input's toRecognitionSpace(), so relative stroke sizes and
 * positions survive. Empty strokes and empty input yield []. Pure.
 */
export function normalizeStrokes(strokes: DrawnStroke[]): number[][][] {
  const kept = strokes.filter((s) => s.length > 0);
  if (!kept.length) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of kept) {
    for (const p of s) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  const scale = MMAH_SPACE / Math.max(maxX - minX, maxY - minY, 1e-6);
  return kept.map((s) => s.map((p) => [(p.x - minX) * scale, (p.y - minY) * scale]));
}

/** MMAH medians (Y-up, baseline 900) → Y-down strokes — the buildTemplates parity flip. */
function mediansToYDown(medians: number[][][]): DrawnStroke[] {
  return medians.map((m) => m.map((p) => ({ x: p[0], y: MMAH_BASELINE_Y - p[1] })));
}

// ---------------------------------------------------------------------------
// Geometry primitives
// ---------------------------------------------------------------------------

/** Clamp to 0..100 and round to an integer; NaN/Infinity collapse to 0. */
function clampScore(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n)));
}

/** One normalized stroke ([x,y] pairs) → the {x,y} point objects resample() expects. */
function asPoints(s: number[][]): DrawnStroke {
  return s.map((p) => ({ x: p[0], y: p[1] }));
}

/**
 * Cosine similarity of two strokes' start→end vectors, clamped to [0, 1].
 * Degenerate (zero-length) vectors contribute 0 — direction unverifiable.
 */
function directionCosine(a: number[][], b: number[][]): number {
  const a0 = a[0];
  const a1 = a[a.length - 1];
  const b0 = b[0];
  const b1 = b[b.length - 1];
  if (!a0 || !a1 || !b0 || !b1) return 0;
  const ax = a1[0] - a0[0];
  const ay = a1[1] - a0[1];
  const bx = b1[0] - b0[0];
  const by = b1[1] - b0[1];
  const na = Math.hypot(ax, ay);
  const nb = Math.hypot(bx, by);
  if (na < DEGENERATE_EPS || nb < DEGENERATE_EPS) return 0;
  return Math.max(0, Math.min(1, (ax * bx + ay * by) / (na * nb)));
}

/**
 * Procrustes-lite distance between one drawn and one canonical stroke: resample
 * both to N points ($1 resampling — endpoints pinned), translate each to its
 * own centroid, scale each to unit RMS, then the mean point-to-point distance.
 * Returns 0..~2 (0 = identical path; 2 = maximally opposed).
 */
function procrustesDistance(a: number[][], b: number[][]): number {
  const n = SHAPE_RESAMPLE_N;
  const ra = resample(asPoints(a), n);
  const rb = resample(asPoints(b), n);
  if (ra.length !== n || rb.length !== n) return 2;
  // translate to own centroid
  let cax = 0;
  let cay = 0;
  let cbx = 0;
  let cby = 0;
  for (let i = 0; i < n; i++) {
    cax += ra[i].x;
    cay += ra[i].y;
    cbx += rb[i].x;
    cby += rb[i].y;
  }
  cax /= n;
  cay /= n;
  cbx /= n;
  cby /= n;
  // scale to unit RMS (sqrt of mean squared distance from the centroid)
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) {
    sa += (ra[i].x - cax) ** 2 + (ra[i].y - cay) ** 2;
    sb += (rb[i].x - cbx) ** 2 + (rb[i].y - cby) ** 2;
  }
  const rmsA = Math.sqrt(sa / n);
  const rmsB = Math.sqrt(sb / n);
  if (rmsA < DEGENERATE_EPS && rmsB < DEGENERATE_EPS) return 0; // two dots — same shape
  if (rmsA < DEGENERATE_EPS || rmsB < DEGENERATE_EPS) return 2; // dot vs path — no fit
  const ka = 1 / rmsA;
  const kb = 1 / rmsB;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const dx = (ra[i].x - cax) * ka - (rb[i].x - cbx) * kb;
    const dy = (ra[i].y - cay) * ka - (rb[i].y - cby) * kb;
    sum += Math.hypot(dx, dy);
  }
  return sum / n;
}

// ---------------------------------------------------------------------------
// The seam
// ---------------------------------------------------------------------------

/**
 * Quantitatively score one finished writing attempt against the canonical
 * glyph (see the file header for the full formula documentation). Pure and
 * deterministic — `char`, `durationMs` and `mode` are accepted for call-site
 * symmetry with the persisted HwAttemptRow and are not used by the geometry.
 */
export function scoreAttempt(input: ScoreAttemptInput): HwScores {
  const drawn = normalizeStrokes(input.drawn);
  const canon = normalizeStrokes(mediansToYDown(input.canonical.medians));
  const canonicalCount = input.canonical.strokes > 0 ? input.canonical.strokes : input.canonical.medians.length;

  const dn = drawn.length;
  // canonical count for ratios + the coverage denominator: the authoritative
  // `strokes` field (medians.length as fallback). 0 when there is no geometry.
  const cn = canon.length > 0 ? canonicalCount : 0;
  if (!dn || !cn || !canon.length) {
    return { accuracyScore: 0, orderScore: 0, shapeScore: 0 };
  }

  const matched = Math.min(dn, canon.length);

  // --- order: count factor × mean start→end direction cosine -------------
  const countFactor = Math.min(dn, cn) / Math.max(dn, cn);
  let cosSum = 0;
  for (let i = 0; i < matched; i++) cosSum += directionCosine(drawn[i], canon[i]);
  const directionFactor = matched > 0 ? cosSum / matched : 0;
  const orderScore = clampScore(100 * countFactor * directionFactor);

  // --- shape: per matched stroke Procrustes-lite distance → clamp(100−140d)
  let shapeSum = 0;
  for (let i = 0; i < matched; i++) {
    const d = procrustesDistance(drawn[i], canon[i]);
    shapeSum += Math.max(0, Math.min(100, 100 - d * SHAPE_DISTANCE_K));
  }
  const shapeScore = clampScore(shapeSum / matched);

  // --- placement coverage: canonical strokes with a drawn start nearby ----
  let covered = 0;
  for (let i = 0; i < matched; i++) {
    const a0 = drawn[i][0];
    const b0 = canon[i][0];
    if (!a0 || !b0) continue;
    if (Math.hypot(a0[0] - b0[0], a0[1] - b0[1]) <= COVERAGE_START_RADIUS) covered++;
  }
  const coverage = covered / cn; // fraction of CANONICAL strokes placed right

  // --- accuracy: the documented blend of the three components -------------
  const accuracyScore = clampScore(
    SHAPE_WEIGHT * shapeScore + ORDER_WEIGHT * orderScore + COVERAGE_WEIGHT * coverage * 100,
  );

  return { accuracyScore, orderScore, shapeScore };
}

/**
 * Recover the placement-coverage component (0–100) from the three persisted
 * integers of an HwAttemptRow: coverage = (accuracy − 0.5·shape − 0.3·order)
 * / 0.2, clamped. Exact to within ±2.5 (the blend's rounding noise divided
 * by the 0.2 weight) — used by the score breakdown panel for the placement
 * bar; it is labeled as derived, never persisted as a separate column.
 */
export function deriveCoverage(scores: HwScores): number {
  const raw =
    (scores.accuracyScore - SHAPE_WEIGHT * scores.shapeScore - ORDER_WEIGHT * scores.orderScore) / COVERAGE_WEIGHT;
  return clampScore(raw);
}
