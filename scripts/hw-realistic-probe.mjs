#!/usr/bin/env node
/**
 * HANZI LAB — realistic-input recognition stress probe (aesthetic round).
 *
 * Question: with REALISTIC human-style perturbations (wobble, wrong stroke
 * order, merged strokes, dropped strokes, aspect distortion), how do the two
 * providers rank — and does an ensemble beat both?
 *
 * Variants (all deterministic, seeded):
 *   clean      — perfect medians (control)
 *   jitter     — Gaussian point noise σ=14px in 1024-space (hand wobble)
 *   aspect     — non-uniform squash (x0.78/y1.0) + 6% offset shift
 *   order      — strokes shuffled (learner draws out of order)
 *   merge      — two adjacent strokes concatenated into one (cursive join)
 *   drop       — one stroke omitted (missed dot / hook)
 *
 * Engines:  wasm   = hanzi_lookup lookup(strokes, 8)
 *           geo    = geometric matcher v2 (order-invariant, merge-tolerant)
 *           fused  = reciprocal-rank fusion (k=60) of both lists
 *
 * Run: node scripts/hw-realistic-probe.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '..');
const VENDOR_JS = path.join(ROOT, 'public', 'vendor', 'hanzi-lookup', 'hanzi_lookup.js');
const VENDOR_WASM = path.join(ROOT, 'public', 'vendor', 'hanzi-lookup', 'hanzi_lookup_bg.wasm');
const DATA_PATH = path.join(ROOT, 'public', 'data', 'characters.json');

// deterministic PRNG (mulberry32) — reproducible runs
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const gauss = (r) => {
  let u = 0, v = 0;
  while (u === 0) u = r();
  while (v === 0) v = r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

// --- wasm shim ---------------------------------------------------------------
globalThis.self = globalThis;
if (typeof globalThis.importScripts !== 'function') {
  globalThis.importScripts = () => { throw new Error('no-op'); };
}
(0, eval)(readFileSync(VENDOR_JS, 'utf8'));
const wasmBindgen = globalThis.wasm_bindgen;
await wasmBindgen(readFileSync(VENDOR_WASM));

const raw = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
const chars = raw.chars ?? raw;
const byChar = new Map(chars.map((c) => [c.c, c]));
const CHARS = [...'一人大小中文学说对看着想好明天时来往里后出见问们本体去工下不之也长都和高起可'.slice(0, 40)];
// keep only chars present in the pack with medians
const SET = CHARS.filter((c) => byChar.has(c) && byChar.get(c).md?.length);
const r = rng(20261230);

// --- geometric v2 (inline port of hw-recognizer essentials) -------------------
function resample(points, n) {
  if (points.length === 0) return [];
  if (points.length === 1) return Array.from({ length: n }, () => ({ ...points[0] }));
  let plen = 0;
  for (let i = 1; i < points.length; i++) plen += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  if (plen === 0) return Array.from({ length: n }, () => ({ ...points[0] }));
  const interval = plen / (n - 1);
  let acc = 0;
  const out = [{ ...points[0] }];
  const src = points.map((p) => ({ ...p }));
  for (let i = 1; i < src.length; i++) {
    const d = Math.hypot(src[i].x - src[i - 1].x, src[i].y - src[i - 1].y);
    if (acc + d >= interval && d > 0) {
      const t = (interval - acc) / d;
      const nx = src[i - 1].x + t * (src[i].x - src[i - 1].x);
      const ny = src[i - 1].y + t * (src[i].y - src[i - 1].y);
      out.push({ x: nx, y: ny });
      src.splice(i, 0, { x: nx, y: ny });
      acc = 0;
    } else acc += d;
  }
  while (out.length < n) out.push({ ...src[src.length - 1] });
  return out.slice(0, n);
}
function normalizeCharacter(rawStrokes) {
  const strokes = rawStrokes.filter((s) => s.length > 0);
  if (!strokes.length) return [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) for (const p of s) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const scale = 1 / Math.max(maxX - minX, maxY - minY, 1e-6);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  return strokes.map((st) => resample(st.map((p) => ({ x: (p.x - cx) * scale, y: (p.y - cy) * scale })), 16));
}
function strokeDistanceDir(a, b) {
  if (!a.length || !b.length) return 10;
  const n = Math.min(a.length, b.length);
  const L = b.length;
  let sumF = 0, sumR = 0;
  for (let i = 0; i < n; i++) {
    const p = a[i], q = b[i], rr = b[L - 1 - i];
    sumF += Math.hypot(p.x - q.x, p.y - q.y);
    sumR += Math.hypot(p.x - rr.x, p.y - rr.y);
  }
  return sumF <= sumR ? sumF / n : sumR / n;
}
const P_NULL = 0.35;
function matchScore(input, template) {
  const n = input.length, m = template.length;
  if (!n || !m) return 0;
  const d = input.map((ip) => template.map((t) => strokeDistanceDir(ip, t)));
  let dm = null;
  if (n < m) {
    dm = input.map((ip) => {
      const row = [];
      for (let j = 0; j + 1 < m; j++) {
        const f = resample([...template[j], ...template[j + 1]], 16);
        const b = resample([...template[j + 1], ...template[j]], 16);
        row.push(Math.min(strokeDistanceDir(ip, f), strokeDistanceDir(ip, b)));
      }
      return row;
    });
  }
  const BIG = 1e18;
  const dp = Array.from({ length: m + 1 }, () => new Float64Array(1 << n).fill(BIG));
  dp[0][0] = 0;
  for (let j = 0; j < m; j++) {
    for (let mask = 0; mask < 1 << n; mask++) {
      const base = dp[j][mask];
      if (base >= BIG) continue;
      if (base + P_NULL < dp[j + 1][mask]) dp[j + 1][mask] = base + P_NULL;
      for (let i = 0; i < n; i++) {
        if (mask & (1 << i)) continue;
        const v = base + d[i][j];
        if (v < dp[j + 1][mask | (1 << i)]) dp[j + 1][mask | (1 << i)] = v;
      }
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
    const v = dp[m][mask] + P_NULL * unused;
    if (v < best) best = v;
  }
  return best / Math.max(n, m);
}
// template library (all chars in the pack — the real app loads ~10k; probe uses
// a 1200-char slice to keep the runtime sane while staying representative)
const TEMPLATES = chars.slice(0, 1200)
  .filter((c) => c.md?.length)
  .map((c) => ({ char: c.c, strokes: normalizeCharacter(c.md.map((m) => m.map((p) => ({ x: p[0], y: 900 - p[1] })))) }))
  .filter((t) => t.strokes.length > 0);

function geoRank(inputRaw) {
  const input = normalizeCharacter(inputRaw);
  const n = input.length;
  if (!n) return [];
  const scored = [];
  for (const t of TEMPLATES) {
    const m = t.strokes.length;
    if (!m || Math.abs(m - n) > 2) continue;
    scored.push({ char: t.char, score: matchScore(input, t.strokes) });
  }
  scored.sort((a, b) => a.score - b.score);
  return scored.slice(0, 8).map((s) => s.char);
}

// --- perturbations (operate on Y-down 1024 medians) --------------------------
const toYDown = (md) => md.map((m) => m.map((p) => ({ x: p[0], y: 900 - p[1] })));
function perturbJitter(strokes) {
  return strokes.map((s) => s.map((p) => ({ x: p.x + gauss(r) * 14, y: p.y + gauss(r) * 14 })));
}
function perturbAspect(strokes) {
  return strokes.map((s) => s.map((p) => ({ x: 112 + (p.x - 512) * 0.78 + gauss(r) * 4, y: 512 + (p.y - 512) * 1.0 + gauss(r) * 4 })));
}
function perturbOrder(strokes) {
  const a = strokes.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function perturbMerge(strokes) {
  if (strokes.length < 3) return strokes;
  const at = 1 + Math.floor(r() * (strokes.length - 2));
  const out = strokes.slice(0, at);
  out.push([...strokes[at], ...strokes[at + 1]]);
  return [...out, ...strokes.slice(at + 2)];
}
function perturbDrop(strokes) {
  if (strokes.length < 3) return strokes;
  const at = Math.floor(r() * strokes.length);
  return strokes.filter((_, i) => i !== at);
}
const VARIANTS = {
  clean: (s) => s,
  jitter: perturbJitter,
  aspect: perturbAspect,
  order: perturbOrder,
  merge: perturbMerge,
  drop: perturbDrop,
};

// --- engines -----------------------------------------------------------------
function toRecognitionSpace(strokes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) for (const p of s) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const scale = 255 / Math.max(maxX - minX, maxY - minY, 1e-6);
  return strokes.map((s) => s.map((p) => [
    Math.max(0, Math.min(255, Math.round((p.x - minX) * scale))),
    Math.max(0, Math.min(255, Math.round((p.y - minY) * scale))),
  ]));
}
function wasmRank(strokes) {
  const json = wasmBindgen.lookup(toRecognitionSpace(strokes), 8);
  return JSON.parse(json).map((m) => m.hanzi);
}
function fuse(wasmList, geoList, k = 60) {
  const scores = new Map();
  wasmList.forEach((c, i) => scores.set(c, (scores.get(c) ?? 0) + 1 / (k + i + 1)));
  geoList.forEach((c, i) => scores.set(c, (scores.get(c) ?? 0) + 1 / (k + i + 1)));
  return [...scores.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

// --- run ---------------------------------------------------------------------
const engines = { wasm: wasmRank, geo: geoRank };
console.log(`realistic-input probe — ${SET.length} chars × ${Object.keys(VARIANTS).length} variants · template slice ${TEMPLATES.length} chars`);
console.log('engine        clean        jitter       aspect       order        merge       drop');
for (const [name, engine] of Object.entries(engines)) {
  const cells = [];
  for (const [vname, fn] of Object.entries(VARIANTS)) {
    let top1 = 0, top5 = 0;
    for (const ch of SET) {
      const strokes = fn(toYDown(byChar.get(ch).md));
      const ranked = engine(strokes);
      const idx = ranked.indexOf(ch);
      if (idx === 0) top1++;
      if (idx >= 0 && idx < 5) top5++;
    }
    cells.push(`${top1}/${SET.length} t5 ${(100 * top5 / SET.length).toFixed(0)}%`);
  }
  console.log(`${name.padEnd(12)} ${cells.join('  ')}`);
}
// fused
{
  const cells = [];
  for (const [vname, fn] of Object.entries(VARIANTS)) {
    let top1 = 0, top5 = 0;
    for (const ch of SET) {
      const strokes = fn(toYDown(byChar.get(ch).md));
      const ranked = fuse(wasmRank(strokes), geoRank(strokes));
      const idx = ranked.indexOf(ch);
      if (idx === 0) top1++;
      if (idx >= 0 && idx < 5) top5++;
    }
    cells.push(`${top1}/${SET.length} t5 ${(100 * top5 / SET.length).toFixed(0)}%`);
  }
  console.log(`${'fused'.padEnd(12)} ${cells.join('  ')}`);
}
// per-variant geo quality when order is right (diagnostic for geo strength)

// --- part 2: point density + conditioning diagnostic -------------------------
// A real pointer draw produces dense strokes (~1 point per 2-4px); medians are
// sparse (8-10 pts/stroke). Test whether density / jitter / conditioning (smooth
// + uniform resample) changes wasm accuracy.
function densify(strokes, step = 3) {
  return strokes.map((s) => {
    const out = [s[0]];
    for (let i = 1; i < s.length; i++) {
      const a = s[i - 1], b = s[i];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      const n = Math.max(1, Math.round(d / step));
      for (let k = 1; k <= n; k++) out.push({ x: a.x + (b.x - a.x) * k / n, y: a.y + (b.y - a.y) * k / n });
    }
    return out;
  });
}
function smooth(strokes) {
  return strokes.map((s) => {
    if (s.length <= 2) return s;
    const out = [s[0]];
    for (let i = 1; i < s.length - 1; i++) {
      const a = s[i - 1], b = s[i], c = s[i + 1];
      out.push({ x: (a.x + 2 * b.x + c.x) / 4, y: (a.y + 2 * b.y + c.y) / 4 });
    }
    out.push(s[s.length - 1]);
    return out;
  });
}
console.log('\nwasm conditioning diagnostic (top-1/top-5):');
const DENS = {
  'sparse+jitter': (s) => perturbJitter(s),
  'dense': (s) => densify(s),
  'dense+jitter': (s) => densify(perturbJitter(s)),
  'dense+jitter+smooth1': (s) => smooth(densify(perturbJitter(s))),
  'dense+jitter+smooth3': (s) => { let x = densify(perturbJitter(s)); for (let i = 0; i < 3; i++) x = smooth(x); return x; },
  'dense+jitter2x': (s) => densify(s.map((st) => st.map((p) => ({ x: p.x + gauss(r) * 28, y: p.y + gauss(r) * 28 })))),
};
for (const [name, fn] of Object.entries(DENS)) {
  let top1 = 0, top5 = 0;
  for (const ch of SET) {
    const strokes = fn(toYDown(byChar.get(ch).md));
    const ranked = wasmRank(strokes);
    const idx = ranked.indexOf(ch);
    if (idx === 0) top1++;
    if (idx >= 0 && idx < 5) top5++;
  }
  console.log(`  ${name.padEnd(22)} top1 ${top1}/${SET.length} (${(100 * top1 / SET.length).toFixed(0)}%) · top5 ${(100 * top5 / SET.length).toFixed(0)}%`);
}

// --- part 3: conditioning schemes to rescue the dense path -------------------
function dpSimplify(points, eps) {
  // Douglas-Peucker, iterative
  if (points.length < 3) return points.slice();
  const keep = new Array(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack = [[0, points.length - 1]];
  const sqEps = eps * eps;
  while (stack.length) {
    const [i, j] = stack.pop();
    let maxD = -1, idx = -1;
    const a = points[i], b = points[j];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1e-9;
    for (let k = i + 1; k < j; k++) {
      const p = points[k];
      let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const px = a.x + t * dx - p.x, py = a.y + t * dy - p.y;
      const d2 = px * px + py * py;
      if (d2 > maxD) { maxD = d2; idx = k; }
    }
    if (maxD > sqEps && idx > 0) {
      keep[idx] = true;
      stack.push([i, idx], [idx, j]);
    }
  }
  return points.filter((_, i) => keep[i]);
}
function resampleN(strokes, n) {
  return strokes.map((s) => resample(s, n));
}
function spacedResample(strokes, spacing) {
  return strokes.map((s) => {
    let plen = 0;
    for (let i = 1; i < s.length; i++) plen += Math.hypot(s[i].x - s[i - 1].x, s[i].y - s[i - 1].y);
    const n = Math.max(2, Math.round(plen / spacing) + 1);
    return resample(s, n);
  });
}
function dpCond(strokes, eps) {
  return strokes.map((s) => dpSimplify(s, eps));
}
function smoothN(strokes, passes) {
  let x = strokes;
  for (let i = 0; i < passes; i++) x = smooth(x);
  return x;
}

console.log('\nwasm conditioning rescue (input = dense+jitter, the real app case):');
const CASES = {
  'raw (control)': (s) => densify(perturbJitter(s)),
  'dp8': (s) => dpCond(densify(perturbJitter(s)), 8),
  'dp16': (s) => dpCond(densify(perturbJitter(s)), 16),
  'dp32': (s) => dpCond(densify(perturbJitter(s)), 32),
  'rN16': (s) => resampleN(densify(perturbJitter(s)), 16),
  'rN24': (s) => resampleN(densify(perturbJitter(s)), 24),
  'rN32': (s) => resampleN(densify(perturbJitter(s)), 32),
  'spaced40': (s) => spacedResample(densify(perturbJitter(s)), 40),
  'spaced60': (s) => spacedResample(densify(perturbJitter(s)), 60),
  'dp16+rN24': (s) => resampleN(dpCond(densify(perturbJitter(s)), 16), 24),
  'sm3+dp16': (s) => dpCond(smoothN(densify(perturbJitter(s)), 3), 16),
  'sm3+rN24': (s) => resampleN(smoothN(densify(perturbJitter(s)), 3), 24),
};
for (const [name, fn] of Object.entries(CASES)) {
  let top1 = 0, top5 = 0;
  for (const ch of SET) {
    const strokes = fn(toYDown(byChar.get(ch).md));
    const ranked = wasmRank(strokes);
    const idx = ranked.indexOf(ch);
    if (idx === 0) top1++;
    if (idx >= 0 && idx < 5) top5++;
  }
  console.log(`  ${name.padEnd(12)} top1 ${top1}/${SET.length} (${(100 * top1 / SET.length).toFixed(0)}%) · top5 ${(100 * top5 / SET.length).toFixed(0)}%`);
}
// sanity: what does wasm return for one dense stroke (garbage or empty)?
{
  const strokes = densify(perturbJitter(toYDown(byChar.get('学').md)));
  console.log('\nwasm output for dense 学 draw:', JSON.stringify(wasmRank(strokes)));
  console.log('wasm output for sparse 学 (medians):', JSON.stringify(wasmRank(toYDown(byChar.get('学').md))));
}

// --- part 4: coarser DP sweep + point-count limit probe ----------------------
console.log('\nfiner sweep (dense+jitter):');
const SWEEP = {
  'dp40': 40, 'dp48': 48, 'dp56': 56, 'dp64': 64,
};
for (const [name, eps] of Object.entries(SWEEP)) {
  let top1 = 0, top5 = 0;
  for (const ch of SET) {
    const strokes = dpCond(densify(perturbJitter(toYDown(byChar.get(ch).md))), eps);
    const ranked = wasmRank(strokes);
    const idx = ranked.indexOf(ch);
    if (idx === 0) top1++;
    if (idx >= 0 && idx < 5) top5++;
  }
  console.log(`  ${name.padEnd(12)} top1 ${top1}/${SET.length} (${(100 * top1 / SET.length).toFixed(0)}%) · top5 ${(100 * top5 / SET.length).toFixed(0)}%`);
}
// dp40 but fraction-of-bbox (scale invariant): eps = 4% of union max side
function dpFrac(strokes, frac) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) for (const p of s) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  const eps = frac * Math.max(maxX - minX, maxY - minY);
  return dpCond(strokes, eps);
}
for (const frac of [0.035, 0.045, 0.055]) {
  let top1 = 0, top5 = 0;
  for (const ch of SET) {
    const strokes = dpFrac(densify(perturbJitter(toYDown(byChar.get(ch).md))), frac);
    const ranked = wasmRank(strokes);
    const idx = ranked.indexOf(ch);
    if (idx === 0) top1++;
    if (idx >= 0 && idx < 5) top5++;
  }
  console.log(`  ${(`dp~${(frac * 100).toFixed(1)}%bbox`).padEnd(12)} top1 ${top1}/${SET.length} (${(100 * top1 / SET.length).toFixed(0)}%) · top5 ${(100 * top5 / SET.length).toFixed(0)}%`);
}
// clean dense (no jitter) with dp40 — make sure conditioning doesn't hurt
{
  let top1 = 0, top5 = 0;
  for (const ch of SET) {
    const strokes = dpCond(densify(toYDown(byChar.get(ch).md)), 40);
    const ranked = wasmRank(strokes);
    const idx = ranked.indexOf(ch);
    if (idx === 0) top1++;
    if (idx >= 0 && idx < 5) top5++;
  }
  console.log(`  ${'dp40 clean'.padEnd(12)} top1 ${top1}/${SET.length} (${(100 * top1 / SET.length).toFixed(0)}%) · top5 ${(100 * top5 / SET.length).toFixed(0)}%`);
}
// heavy jitter (σ=28) with dp40 — robustness check
{
  let top1 = 0, top5 = 0;
  for (const ch of SET) {
    const strokes = dpCond(densify(toYDown(byChar.get(ch).md).map((st) => st.map((p) => ({ x: p.x + gauss(r) * 28, y: p.y + gauss(r) * 28 })))), 40);
    const ranked = wasmRank(strokes);
    const idx = ranked.indexOf(ch);
    if (idx === 0) top1++;
    if (idx >= 0 && idx < 5) top5++;
  }
  console.log(`  ${'dp40 jit28'.padEnd(12)} top1 ${top1}/${SET.length} (${(100 * top1 / SET.length).toFixed(0)}%) · top5 ${(100 * top5 / SET.length).toFixed(0)}%`);
}

// --- part 5: final profile of the conditioned chain --------------------------
function condDp(strokes, eps) { return dpCond(strokes, eps); }
console.log('\nfinal chain profile (all variants, dp56-conditioned wasm vs conditional fusion):');
function wasmRankScored(strokes) {
  const json = wasmBindgen.lookup(toRecognitionSpace(condDp(strokes, 56)), 8);
  return JSON.parse(json); // [{hanzi, score}]
}
function evalVariant(name, fn) {
  let w1 = 0, w5 = 0, f1 = 0, f5 = 0, g5 = 0;
  for (const ch of SET) {
    const strokes = fn(toYDown(byChar.get(ch).md));
    const matches = wasmRankScored(strokes);
    const ranked = matches.map((m) => m.hanzi);
    let idx = ranked.indexOf(ch);
    if (idx === 0) w1++; if (idx >= 0 && idx < 5) w5++;
    // conditional fusion: wasm list purity when top score strong; fuse when weak
    const s1 = matches[0]?.score ?? 0;
    const s2 = matches[1]?.score ?? 0;
    const weak = !matches.length || s1 < 0.25 * Math.max(1, strokes.length) || (s1 > 0 && (s1 - s2) / s1 < 0.1);
    let fusedList = ranked;
    if (weak) fusedList = fuse(ranked, geoRank(condDp(strokes, 56)));
    idx = fusedList.indexOf(ch);
    if (idx === 0) f1++; if (idx >= 0 && idx < 5) f5++;
    const g = geoRank(condDp(strokes, 56));
    const gi = g.indexOf(ch);
    if (gi >= 0 && gi < 5) g5++;
  }
  console.log(`  ${name.padEnd(9)} wasm ${w1}/${SET.length}·t5${(100 * w5 / SET.length).toFixed(0)}%  |  condFused ${f1}/${SET.length}·t5${(100 * f5 / SET.length).toFixed(0)}%  |  geo t5${(100 * g5 / SET.length).toFixed(0)}%`);
}
evalVariant('clean', (s) => s);
evalVariant('jitter', perturbJitter);
evalVariant('jit28', (s) => s.map((st) => st.map((p) => ({ x: p.x + gauss(r) * 28, y: p.y + gauss(r) * 28 }))));
evalVariant('aspect', perturbAspect);
evalVariant('order', perturbOrder);
evalVariant('merge', perturbMerge);
evalVariant('drop', perturbDrop);
