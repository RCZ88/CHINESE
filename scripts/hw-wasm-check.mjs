#!/usr/bin/env node
/**
 * HANZI LAB — hanzi_lookup WASM orientation probe (WS1 step E).
 *
 * Empirically answers ONE question: does the vendored gugray/hanzi_lookup WASM
 * expect strokes in Y-DOWN (canvas/SVG, origin top-left) or Y-UP
 * (Make-Me-A-Hanzi median, origin bottom-left) orientation?
 *
 * Method: load public/vendor/hanzi-lookup/hanzi_lookup.js in Node (the script
 * only needs `self` + WebAssembly; the file:// wasm bytes are passed directly
 * so its internal `fetch` branch is never taken), then feed TWO variants of
 * synthetic strokes for the 10 canonical chars 一 人 大 学 中 国 说 对 着 模:
 *   (i)  Y-DOWN — medians flipped with y → 900 − y (what a real canvas draw
 *        of the character looks like, matching src/lib/hw/hw-input.ts
 *        toRecognitionSpace input), then scaled to 0..255 integers with the
 *        SAME union-bbox aspect-preserving logic as toRecognitionSpace;
 *   (ii) Y-UP — raw medians scaled the same way (vertical mirror of (i)).
 *
 * Record top-1/top-5 of wasm_bindgen.lookup(strokes, 8) for both variants.
 * Whichever orientation wins decides whether toRecognitionSpace must flip y.
 *
 * Run: node scripts/hw-wasm-check.mjs
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const VENDOR_JS = path.resolve(SCRIPT_DIR, '..', 'public', 'vendor', 'hanzi-lookup', 'hanzi_lookup.js');
const VENDOR_WASM = path.resolve(SCRIPT_DIR, '..', 'public', 'vendor', 'hanzi-lookup', 'hanzi_lookup_bg.wasm');
const DATA_PATH = path.resolve(SCRIPT_DIR, '..', 'public', 'data', 'characters.json');

const CANONICAL = [...'一人大学中国说对着模'];

// --- shims so the wasm-bindgen browser build runs under Node 18+ -------------
globalThis.self = globalThis;
if (typeof globalThis.importScripts !== 'function') {
  globalThis.importScripts = () => {
    throw new Error('importScripts is a no-op shim in Node');
  };
}

// Load the vendored script (sets self.wasm_bindgen = init + exports).
(0, eval)(readFileSync(VENDOR_JS, 'utf8'));
const wasmBindgen = globalThis.wasm_bindgen;
if (typeof wasmBindgen !== 'function') throw new Error('wasm_bindgen did not load');

// Instantiate with the raw wasm bytes — the script's non-URL branch calls
// WebAssembly.instantiate(bytes, imports) directly (no fetch needed).
await wasmBindgen(readFileSync(VENDOR_WASM));

// --- data -------------------------------------------------------------------
const raw = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
const chars = raw.chars ?? raw;
const medians = new Map(chars.map((c) => [c.c, c.md]));

/** Minimal replica of src/lib/hw/hw-input.ts toRecognitionSpace. */
function toRecognitionSpace(strokes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s) {
      if (p[0] < minX) minX = p[0];
      if (p[0] > maxX) maxX = p[0];
      if (p[1] < minY) minY = p[1];
      if (p[1] > maxY) maxY = p[1];
    }
  }
  const scale = 255 / Math.max(maxX - minX, maxY - minY, 1e-6);
  return strokes.map((s) =>
    s.map((p) => [
      Math.max(0, Math.min(255, Math.round((p[0] - minX) * scale))),
      Math.max(0, Math.min(255, Math.round((p[1] - minY) * scale))),
    ]),
  );
}

/** medians (1024×1024, Y-up) → u8 strokes, optionally flipped to Y-down. */
function synthStrokes(md, yDown) {
  const strokes = md.map((m) =>
    m.map((p) => (yDown ? [p[0], 900 - p[1]] : [p[0], p[1]])),
  );
  return toRecognitionSpace(strokes);
}

function lookup(strokes) {
  const json = wasmBindgen.lookup(strokes, 8);
  return JSON.parse(json); // [{ hanzi, score }] sorted by score DESC
}

function evaluate(yDown) {
  let top1 = 0;
  let top5 = 0;
  const misses = [];
  for (const ch of CANONICAL) {
    const md = medians.get(ch);
    if (!md) throw new Error(`char ${ch} missing from pack`);
    const matches = lookup(synthStrokes(md, yDown));
    const idx = matches.findIndex((m) => m.hanzi === ch);
    if (idx === 0) top1++;
    else if (idx > 0 && idx < 5) top5++;
    else if (idx < 0) misses.push(`${ch}→${matches[0]?.hanzi ?? '?'}`);
    if (idx !== 0 && idx >= 0) misses.push(`${ch}→#${idx + 1}`);
  }
  return { top1, top5, n: CANONICAL.length, misses };
}

const down = evaluate(true);
const up = evaluate(false);
const pct = (n, d) => `${((n / d) * 100).toFixed(0)}%`;

console.log(`hanzi_lookup WASM orientation probe — ${CANONICAL.join(' ')} × ${CANONICAL.length} chars, wasm_bindgen.lookup(strokes, 8)`);
console.log(`  Y-DOWN (canvas orientation, y → 900−y): top-1 ${down.top1}/${down.n} (${pct(down.top1, down.n)}) · top-5 ${(down.top1 + down.top5)}/${down.n} (${pct(down.top1 + down.top5, down.n)})`);
if (down.misses.length) console.log(`    misses: ${down.misses.join(' · ')}`);
console.log(`  Y-UP   (raw medians):                      top-1 ${up.top1}/${up.n} (${pct(up.top1, up.n)}) · top-5 ${(up.top1 + up.top5)}/${up.n} (${pct(up.top1 + up.top5, up.n)})`);
if (up.misses.length) console.log(`    misses: ${up.misses.join(' · ')}`);
const verdict =
  down.top1 > up.top1
    ? 'VERDICT: Y-DOWN wins — hanzi_lookup expects canvas-style strokes; toRecognitionSpace needs NO flip.'
    : up.top1 > down.top1
      ? 'VERDICT: Y-UP wins — hanzi_lookup expects Y-up strokes; toRecognitionSpace MUST flip y (y\' = 255 − y after scaling).'
      : 'VERDICT: tie — inconclusive, investigate further.';
console.log(verdict);
