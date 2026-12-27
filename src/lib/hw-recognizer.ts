/**
 * HANZI LAB — handwriting recognizer v2 (repair WS-4).
 *
 * v1 flaw (root cause, diagnosed by the lead): normalizeStroke scaled EACH stroke
 * to its OWN bounding box — inter-stroke geometry (relative size / position) was
 * destroyed, so 一/二/三 collapsed to identical unit lines and the off-by-one skip
 * let 一 tie or beat 二. v1 also had rigid index-aligned matching (no order
 * tolerance), no reversed-direction tolerance, single-skip merge handling and an
 * arbitrary 1 − score/0.6 confidence map.
 *
 * v2 architecture (exactly as specified by WS-4, one empirically-forced extension):
 *   1. GLOBAL normalization: union bounding box over ALL input strokes,
 *      aspect-preserving scale 1/max(w,h) (floor 1e-6), character center at
 *      origin, THEN $1-style resampling of each stroke to N=16 points. Strokes
 *      keep their relative size and position inside the character. Templates are
 *      pre-normalized identically from the Make-Me-A-Hanzi medians.
 *   2. Direction-invariant stroke distance: d(a,b) = min(meanPointDist(a,b),
 *      meanPointDist(a, reverse(b))) — catches mirror-drawn strokes.
 *   3. Order-invariant matching: exact min-cost assignment between input and
 *      template strokes, with NULL matches allowed on either side at a fixed
 *      penalty P_NULL = 0.35 per unmatched stroke; score = (Σ matched distances
 *      + P_NULL × unmatched) / max(n_input, n_template). Small inputs (n ≤ 10)
 *      use an exhaustive memoized DP over (template index, used-input bitmask)
 *      — branch-and-bound with memo, exact for n ≤ 10; larger inputs fall back
 *      to a compact Kuhn–Munkres (Hungarian) assignment over the padded
 *      (n+m)×(n+m) null-augmented matrix.
 *   4. EMPIRICAL EXTENSION (documented deviation): the spec expected nulls alone
 *      to subsume cursive merges ("merged input stroke = one input assigned +
 *      one template null, penalized"). The benchmark proved that false — merge
 *      top-1 was 0.48 with nulls only. The DP therefore also considers MERGE
 *      MOVES: an adjacent template stroke pair (j, j+1) may be consumed by a
 *      single input stroke at distance d(input, resample(concat(t_j, t_{j+1})))
 *      (both concatenation orders tried, direction-invariant), which repairs the
 *      merge condition to 1.00 top-1. Merge moves are only enabled when the
 *      input has FEWER strokes than the template (they can never help otherwise).
 *   5. Hard stroke-count gate |template − input| ≤ 2, ascending sort, top limit.
 *   6. Logistic confidence scoreToConfidenceV2 (anchors: 0.10 → 0.9, 0.35 → 0.3),
 *      per-candidate margin vs the next candidate, uncertain flag
 *      (confidence < 0.45 || margin < 0.06).
 *
 * v1 is kept (renamed, still exported) for benchmark comparison: normalizeStrokeV1
 * + rankCandidatesV1 + buildTemplatesV1. Pure functions — fully unit-testable.
 */

export type StrokePoint = { x: number; y: number };
export type Stroke = StrokePoint[]; // normalized stroke (resampled to a fixed N)

const RESAMPLE_N_V1 = 24; // v1 per-stroke resample count (unchanged for comparison)
const RESAMPLE_N_V2 = 16; // v2 global-space resample count (spec)

/** Max template strokes per unmatched stroke when assignment allows NULLs. */
export const P_NULL = 0.35; // spec value; empirically validated by scripts/hw-benchmark.ts
/** Input strokes above this use the Hungarian fallback (DP is exponential in n). */
const MAX_DP_INPUT = 10;
/** Hard gate on |template strokeCount − input strokeCount|. */
const STROKE_COUNT_GATE = 2;

// Logistic confidence: 1/(1+exp((score−c)/k)), anchored at f(0.10)=0.90 and
// f(0.35)=0.30 → k = 0.25/(ln(1/9·)+ln(7/3)) = 0.08211, c = 0.10 + ln(9)·k = 0.28043.
export const CONF_K = 0.08211;
export const CONF_C = 0.28043;
export const UNCERTAIN_CONFIDENCE = 0.45;
export const UNCERTAIN_MARGIN = 0.06;

// ---------------------------------------------------------------------------
// Geometric primitives (shared by v1 and v2)
// ---------------------------------------------------------------------------

function dist(a: StrokePoint, b: StrokePoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pathLength(points: StrokePoint[]): number {
  let d = 0;
  for (let i = 1; i < points.length; i++) d += dist(points[i - 1], points[i]);
  return d;
}

/** Resample a raw stroke to exactly n equidistant points ($1 resampling). */
export function resample(points: StrokePoint[], n = RESAMPLE_N_V1): StrokePoint[] {
  if (points.length === 0) return [];
  if (points.length === 1) return Array.from({ length: n }, () => ({ ...points[0] }));
  const plen = pathLength(points);
  if (plen === 0) return Array.from({ length: n }, () => ({ ...points[0] }));
  const interval = plen / (n - 1);
  let acc = 0;
  const out: StrokePoint[] = [{ ...points[0] }];
  const src = points.map((p) => ({ ...p }));
  for (let i = 1; i < src.length; i++) {
    const d = dist(src[i - 1], src[i]);
    if (acc + d >= interval && d > 0) {
      const t = (interval - acc) / d;
      const nx = src[i - 1].x + t * (src[i].x - src[i - 1].x);
      const ny = src[i - 1].y + t * (src[i].y - src[i - 1].y);
      out.push({ x: nx, y: ny });
      src.splice(i, 0, { x: nx, y: ny });
      acc = 0;
    } else {
      acc += d;
    }
  }
  while (out.length < n) out.push({ ...src[src.length - 1] });
  return out.slice(0, n);
}

/** Average point distance between two NORMALIZED strokes (same resample count). */
export function strokeDistance(a: Stroke, b: Stroke): number {
  if (!a.length || !b.length) return 10;
  const n = Math.min(a.length, b.length);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += dist(a[i], b[i]);
  return sum / n;
}

/**
 * Direction-invariant stroke distance: min over forward / reversed template.
 * Allocation-free two-accumulator loop — result identical to
 * min(strokeDistance(a, b), strokeDistance(a, reverse(b))).
 */
export function strokeDistanceDir(a: Stroke, b: Stroke): number {
  if (!a.length || !b.length) return 10;
  const n = Math.min(a.length, b.length);
  const L = b.length;
  let sumF = 0;
  let sumR = 0;
  for (let i = 0; i < n; i++) {
    const p = a[i];
    const q = b[i];
    const r = b[L - 1 - i];
    sumF += Math.sqrt((p.x - q.x) * (p.x - q.x) + (p.y - q.y) * (p.y - q.y));
    sumR += Math.sqrt((p.x - r.x) * (p.x - r.x) + (p.y - r.y) * (p.y - r.y));
  }
  return sumF <= sumR ? sumF / n : sumR / n;
}

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

/**
 * v1 normalizer (KEPT for benchmark comparison — the flawed path): resample,
 * then scale EACH stroke to its own unit box. Destroys inter-stroke geometry.
 */
export function normalizeStrokeV1(points: StrokePoint[]): Stroke {
  const n = resample(points, RESAMPLE_N_V1);
  const xs = n.map((p) => p.x);
  const ys = n.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const w = maxX - minX || 1;
  const h = maxY - minY || 1;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return n.map((p) => ({ x: (p.x - cx) / w, y: (p.y - cy) / h }));
}

/**
 * v2 GLOBAL normalizer: union bounding box over ALL strokes, aspect-preserving
 * scale 1/max(w,h) (floor 1e-6), character center moved to origin, then $1
 * resample of each stroke to N=16. Strokes keep their relative size AND
 * position inside the character — 一/二/三 stay distinguishable.
 */
export function normalizeCharacter(rawStrokes: StrokePoint[][]): Stroke[] {
  const strokes = rawStrokes.filter((s) => s.length > 0);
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
  const scale = 1 / Math.max(maxX - minX, maxY - minY, 1e-6);
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return strokes.map((st) =>
    resample(
      st.map((p) => ({ x: (p.x - cx) * scale, y: (p.y - cy) * scale })),
      RESAMPLE_N_V2,
    ),
  );
}

// ---------------------------------------------------------------------------
// Matching (v2)
// ---------------------------------------------------------------------------

/**
 * Compact Kuhn–Munkres (Hungarian) assignment, O(n³), exact. Used as the
 * fallback for inputs with more than MAX_DP_INPUT strokes, where the bitmask DP
 * would be exponential. Matrix must be square; costs ≥ 0.
 */
function hungarianTotal(a: number[][]): number {
  const n = a.length;
  if (n === 0) return 0;
  const m = a[0].length;
  const BIG = 1e18;
  const u = new Float64Array(n + 1);
  const v = new Float64Array(m + 1);
  const p = new Int32Array(m + 1); // p[j] = row assigned to column j (0 = none)
  const way = new Int32Array(m + 1);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Float64Array(m + 1).fill(BIG);
    const used = new Uint8Array(m + 1);
    do {
      used[j0] = 1;
      const i0 = p[j0];
      let delta = BIG;
      let j1 = 0;
      for (let j = 1; j <= m; j++) {
        if (used[j]) continue;
        const cur = a[i0 - 1][j - 1] - u[i0] - v[j];
        if (cur < minv[j]) {
          minv[j] = cur;
          way[j] = j0;
        }
        if (minv[j] < delta) {
          delta = minv[j];
          j1 = j;
        }
      }
      for (let j = 0; j <= m; j++) {
        if (used[j]) {
          u[p[j]] += delta;
          v[j] -= delta;
        } else {
          minv[j] -= delta;
        }
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do {
      const j1 = way[j0];
      p[j0] = p[j1];
      j0 = j1;
    } while (j0 !== 0);
  }
  let total = 0;
  for (let j = 1; j <= m; j++) if (p[j] > 0) total += a[p[j] - 1][j - 1];
  return total;
}

/**
 * Cached adjacent-pair concatenations per template (merge-move geometry is a
 * pure function of the template, so resamples are computed once and reused
 * across queries). WeakMap — entries die with the template library; capped to
 * bound memory in the browser.
 */
const pairCache = new WeakMap<Stroke[], Stroke[]>();
let pairCacheEntries = 0;
const PAIR_CACHE_CAP = 3000;

function templatePairs(template: Stroke[]): Stroke[] {
  const cached = pairCache.get(template);
  if (cached) return cached;
  const pairs: Stroke[] = [];
  for (let j = 0; j + 1 < template.length; j++) {
    pairs.push(resample([...template[j], ...template[j + 1]], RESAMPLE_N_V2));
    pairs.push(resample([...template[j + 1], ...template[j]], RESAMPLE_N_V2));
  }
  if (pairCacheEntries < PAIR_CACHE_CAP) {
    pairCache.set(template, pairs);
    pairCacheEntries++;
  }
  return pairs;
}

/**
 * Exact assignment cost between normalized input and template strokes with
 * NULL matches on either side at P_NULL each:
 *   score = (Σ matched strokeDistanceDir + P_NULL × unmatched) / max(n, m)
 *
 * For n ≤ MAX_DP_INPUT an exhaustive memoized DP over (template index,
 * used-input bitmask) is used — the spec's "branch-and-bound with memo" —
 * extended with MERGE MOVES (see file header §4) when the input has fewer
 * strokes than the template. For larger inputs the DP degrades to the padded
 * null-augmented square matrix solved by the Hungarian algorithm above.
 */
export function matchScore(input: Stroke[], template: Stroke[]): number {
  const n = input.length;
  const m = template.length;
  if (!n || !m) return 0;

  if (n > MAX_DP_INPUT) {
    // Hungarian fallback over the (n+m)² null-augmented matrix (no merge moves).
    const N = n + m;
    const cost: number[][] = [];
    for (let i = 0; i < N; i++) cost.push(new Array<number>(N).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < m; j++) cost[i][j] = strokeDistanceDir(input[i], template[j]);
      for (let j = m; j < N; j++) cost[i][j] = P_NULL; // input stroke i unmatched
    }
    for (let i = n; i < N; i++) {
      for (let j = 0; j < m; j++) cost[i][j] = P_NULL; // template stroke j unmatched
      // dummy-dummy cells stay 0
    }
    return hungarianTotal(cost) / Math.max(n, m);
  }

  // pairwise input×template distances
  const d = input.map((ip) => template.map((t) => strokeDistanceDir(ip, t)));

  // merge-move distances: input stroke vs resampled concatenation of an
  // adjacent template pair (both orders) — only when input is stroke-starved.
  let dm: number[][] | null = null;
  if (n < m) {
    const pairs = templatePairs(template); // [fwd₀, bwd₀, fwd₁, bwd₁, …]
    dm = input.map((ip) => {
      const row: number[] = [];
      for (let j = 0; j + 1 < m; j++) {
        row.push(Math.min(strokeDistanceDir(ip, pairs[2 * j]), strokeDistanceDir(ip, pairs[2 * j + 1])));
      }
      return row;
    });
  }

  // dp[j][mask] = min cost covering template strokes 0..j-1 using the input
  // strokes in `mask` (bitmask over input strokes).
  const BIG = 1e18;
  const dp: Float64Array[] = Array.from({ length: m + 1 }, () =>
    new Float64Array(1 << n).fill(BIG),
  );
  dp[0][0] = 0;
  for (let j = 0; j < m; j++) {
    for (let mask = 0; mask < 1 << n; mask++) {
      const base = dp[j][mask];
      if (base >= BIG) continue;
      // template stroke j unmatched (null)
      if (base + P_NULL < dp[j + 1][mask]) dp[j + 1][mask] = base + P_NULL;
      // template stroke j matched to input stroke i (order-invariant)
      for (let i = 0; i < n; i++) {
        if (mask & (1 << i)) continue;
        const v = base + d[i][j];
        if (v < dp[j + 1][mask | (1 << i)]) dp[j + 1][mask | (1 << i)] = v;
      }
      // merge move: adjacent template pair j, j+1 consumed by ONE input stroke
      if (dm && j + 1 < m) {
        for (let i = 0; i < n; i++) {
          if (mask & (1 << i)) continue;
          const v = base + dm[i][j];
          if (v < dp[j + 2][mask | (1 << i)]) dp[j + 2][mask | (1 << i)] = v;
        }
      }
    }
  }
  let best = BIG;
  for (let mask = 0; mask < 1 << n; mask++) {
    if (dp[m][mask] >= BIG) continue;
    let unused = 0;
    for (let i = 0; i < n; i++) if (!(mask & (1 << i))) unused++;
    const v = dp[m][mask] + P_NULL * unused; // starved input strokes go null
    if (v < best) best = v;
  }
  return best / Math.max(n, m);
}

// ---------------------------------------------------------------------------
// Candidate ranking
// ---------------------------------------------------------------------------

export type HwCandidate = {
  char: string;
  /** Provider-specific: geometric v2 = normalized cost (lower = better);
   * hanzi_lookup wasm = matched-substroke weight (higher = better).
   * Always present, but sort/compare via `rank`, not via this field. */
  score: number;
  strokeCount: number;
  /** 0-based rank in the returned list. */
  rank?: number;
  /** logistic confidence 0..1 (margin-calibrated on both providers). */
  confidence?: number;
  /** score gap to the next candidate (last candidate: undefined). */
  margin?: number;
  /** low confidence OR thin margin — render as a quiet hint, never a flood. */
  uncertain?: boolean;
  /** which recognizer produced this row (refinement pass §1 seam). */
  provider?: 'wasm-hanzi-lookup' | 'geometric-v2';
  /** true when the stroke-count index has not loaded for this char yet. */
  strokeCountMissing?: boolean;
};

/** Logistic confidence mapping: f(0.10) ≈ 0.90, f(0.35) ≈ 0.30 (documented anchors). */
export function scoreToConfidenceV2(score: number): number {
  return 1 / (1 + Math.exp((score - CONF_C) / CONF_K));
}

/** Build v2 (globally-normalized) templates from makemeahanzi medians (1024×1024).
 *
 * MMAH medians are Y-UP (origin bottom-left, baseline y=900); real canvas
 * input is Y-DOWN (origin top-left). The y of every median point is flipped
 * at ingestion (y → 900 − y) so templates live in the SAME Y-down frame as
 * the input strokes — without this the matcher compares an input against its
 * own vertical mirror and every real drawn stroke scores ~0. */
export function buildTemplates(
  chars: { c: string; md: number[][][] }[],
): { char: string; strokes: Stroke[] }[] {
  return chars
    .map((c) => ({
      char: c.c,
      strokes: normalizeCharacter(c.md.map((m) => m.map((p) => ({ x: p[0], y: 900 - p[1] })))),
    }))
    .filter((t) => t.strokes.length > 0);
}

/** Build v1 (per-stroke-normalized) templates — benchmark comparison only.
 * Same Y-up → Y-down ingestion flip as buildTemplates (parity with canvas input). */
export function buildTemplatesV1(
  chars: { c: string; md: number[][][] }[],
): { char: string; strokes: Stroke[] }[] {
  return chars
    .map((c) => ({
      char: c.c,
      strokes: c.md.map((m) => normalizeStrokeV1(m.map((p) => ({ x: p[0], y: 900 - p[1] })))),
    }))
    .filter((t) => t.strokes.length > 0);
}

/**
 * v2 ranking: global normalization, order/direction/merge-invariant matching,
 * hard ±2 stroke-count gate, deterministic sort, logistic confidence + margin.
 */
export function rankCandidates(
  rawInput: StrokePoint[][],
  templates: { char: string; strokes: Stroke[] }[],
  limit = 8,
): HwCandidate[] {
  if (!rawInput.length) return [];
  const input = normalizeCharacter(rawInput);
  const n = input.length;
  if (!n) return [];

  const scored: { char: string; score: number; strokeCount: number }[] = [];
  for (const t of templates) {
    const m = t.strokes.length;
    if (!m || Math.abs(m - n) > STROKE_COUNT_GATE) continue;
    scored.push({ char: t.char, score: matchScore(input, t.strokes), strokeCount: m });
  }
  scored.sort(
    (a, b) =>
      a.score - b.score ||
      Math.abs(a.strokeCount - n) - Math.abs(b.strokeCount - n) ||
      (a.char < b.char ? -1 : a.char > b.char ? 1 : 0),
  );
  const top = scored.slice(0, Math.max(1, limit));
  return top.map((c, i) => {
    const confidence = scoreToConfidenceV2(c.score);
    const next = top[i + 1];
    const margin = next ? next.score - c.score : undefined;
    const uncertain = confidence < UNCERTAIN_CONFIDENCE || (margin !== undefined && margin < UNCERTAIN_MARGIN);
    const cand: HwCandidate = { ...c, rank: i, confidence, uncertain };
    if (margin !== undefined) cand.margin = margin;
    return cand;
  });
}

// ---------------------------------------------------------------------------
// v1 path (kept verbatim in behavior, for benchmark comparison)
// ---------------------------------------------------------------------------

/** v1 off-by-one alignment: skip ONE stroke on the longer side, index-aligned. */
function bestOffByOne(a: Stroke[], b: Stroke[]): number | null {
  const longer = a.length > b.length ? a : b;
  const shorter = a.length > b.length ? b : a;
  let best: number | null = null;
  for (let skip = 0; skip < longer.length; skip++) {
    const trimmed = longer.filter((_, i) => i !== skip);
    let d = 0;
    for (let i = 0; i < trimmed.length; i++) {
      d += strokeDistance(trimmed[i], shorter[i]);
    }
    const avg = d / trimmed.length;
    if (best === null || avg < best) best = avg;
  }
  return best;
}

/**
 * v1 per-template score (exported for the benchmark's true-char mean score):
 * index-aligned mean distance at equal stroke counts, bestOffByOne + 0.06
 * at ±1, null outside the ±1 gate (v1 considered nothing else).
 */
export function matchScoreV1(input: Stroke[], template: Stroke[]): number {
  const n = input.length;
  const m = template.length;
  if (!n || !m) return Number.NaN;
  if (Math.abs(m - n) > 1) return Number.NaN;
  if (m === n) {
    let d = 0;
    for (let i = 0; i < n; i++) d += strokeDistance(input[i], template[i]);
    return d / n;
  }
  const best = bestOffByOne(input, template);
  return best === null ? Number.NaN : best + 0.06;
}

/**
 * v1 ranking (the flawed path): per-stroke normalization, ±1 stroke-count gate,
 * rigid index-aligned matching, +0.06 off-by-one surcharge. No order tolerance,
 * no direction tolerance, no real merge handling. Exported for the benchmark.
 */
export function rankCandidatesV1(
  rawInput: StrokePoint[][],
  templates: { char: string; strokes: Stroke[] }[],
  limit = 8,
): HwCandidate[] {
  if (!rawInput.length) return [];
  const input: Stroke[] = rawInput.map(normalizeStrokeV1);
  const inputCount = input.length;
  const results: { char: string; score: number; strokeCount: number }[] = [];

  for (const t of templates) {
    const tCount = t.strokes.length;
    if (Math.abs(tCount - inputCount) > 1) continue; // near-exact stroke count only
    const score = matchScoreV1(input, t.strokes);
    if (!Number.isNaN(score)) results.push({ char: t.char, score, strokeCount: tCount });
  }
  return results.sort((a, b) => a.score - b.score).slice(0, limit);
}
