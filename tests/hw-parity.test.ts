/**
 * WS1 — Y-flip + recognizer coordinate parity tests.
 *
 * Root cause fixed by WS1: Make-Me-A-Hanzi geometry (db.charGraphics st
 * paths + md medians, 1024×1024 space) is Y-UP (origin bottom-left,
 * baseline y=900) while SVG/canvas input is Y-DOWN. Four proofs:
 *
 *  1. CharGraphicsSvg wraps raw st paths in the shared MMAH_TRANSFORM
 *     group (renderToStaticMarkup — the upside-down-hanzi fix).
 *  2. buildTemplates/buildTemplatesV1 convert medians Y-up → Y-down at
 *     ingestion: for 二 the long BOTTOM stroke lands at HIGHER y than the
 *     short top stroke (canvas orientation), not mirrored.
 *  3. Geometric v2 matcher recognizes Y-DOWN "drawn" strokes (medians
 *     flipped like a real canvas draw + σ=2% jitter): right char in
 *     top-3 for ≥ 8/10 canonical chars; mirrored Y-up input ranks worse.
 *  4. WASM matcher parity: the vendored hanzi_lookup wasm instantiated
 *     directly under Node (self shim + WebAssembly.instantiate bytes)
 *     recognizes the same Y-down strokes fed through src/lib/hw/hw-input
 *     toRecognitionSpace — the app pipeline — right char in top-3.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as React from 'react';
import * as ReactDOMServer from 'react-dom/server';
import { CharGraphicsSvg, MMAH_TRANSFORM } from '@/components/hwshared/CharSvg';
import {
  buildTemplates,
  buildTemplatesV1,
  rankCandidates,
  type StrokePoint,
} from '@/lib/hw-recognizer';
import { toRecognitionSpace, type RawPoint } from '@/lib/hw/hw-input';
import { CONDITIONS, hashSeed, mulberry32 } from '../scripts/hw-benchmark';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.resolve(SCRIPT_DIR, '..', 'public', 'data', 'characters.json');

/** The 10 canonical WS1 chars (same set as scripts/hw-wasm-check.mjs). */
const CANONICAL = [...'一人大学中国说对着模'];

/** Load the full MMaH pack {c, md} (medians are Y-up, 1024×1024 space). */
function loadChars(): { c: string; md: number[][][] }[] {
  const raw = JSON.parse(readFileSync(DATA_PATH, 'utf8'));
  const chars = raw.chars ?? raw;
  if (!Array.isArray(chars) || !chars.length) throw new Error('bad characters.json');
  return chars;
}

/** medians (Y-up) → Y-down "drawn" strokes — what a canvas draw of the char looks like. */
function mediansToYDown(md: number[][][]): StrokePoint[][] {
  return md.map((m) => m.map((p) => ({ x: p[0], y: 900 - p[1] })));
}

// ---------------------------------------------------------------------------
// 1. CharGraphicsSvg — the upside-down-hanzi fix
// ---------------------------------------------------------------------------

describe('WS1 · CharGraphicsSvg Y-flip', () => {
  it('exports the canonical MMAH → SVG transform (y → 900−y)', () => {
    expect(MMAH_TRANSFORM).toBe('scale(1, -1) translate(0, -900)');
  });

  it('wraps raw st paths in the MMAH_TRANSFORM group in static markup', () => {
    const graphic = {
      c: '二',
      char: '二',
      st: ['M 487 128 Q 488 111 512 110 Q 536 109 551 121'],
      md: [] as number[][][],
    };
    const markup = ReactDOMServer.renderToStaticMarkup(
      React.createElement(CharGraphicsSvg, { graphic, size: 48 }),
    );
    expect(markup).toContain('viewBox="0 0 1024 1024"');
    expect(markup).toContain(`<g transform="${MMAH_TRANSFORM}">`);
    // the path must sit INSIDE the transform group (flip before the path)
    const gIdx = markup.indexOf(`<g transform="${MMAH_TRANSFORM}">`);
    const pathIdx = markup.indexOf('<path');
    expect(gIdx).toBeGreaterThanOrEqual(0);
    expect(pathIdx).toBeGreaterThan(gIdx);
  });
});

// ---------------------------------------------------------------------------
// 2. buildTemplates Y-conversion at ingestion
// ---------------------------------------------------------------------------

describe('WS1 · buildTemplates Y-up → Y-down conversion', () => {
  const chars = loadChars();
  const er = chars.find((c) => c.c === '二');

  it('fixture sanity: 二 median[0] is the short TOP stroke (Y-up y≈600), median[1] the long BOTTOM (y≈200)', () => {
    expect(er).toBeDefined();
    const meanY = (m: number[][]) => m.reduce((a, p) => a + p[1], 0) / m.length;
    // Y-up frame: top stroke has HIGHER y than bottom stroke, well separated
    expect(meanY(er!.md[0])).toBeGreaterThan(meanY(er!.md[1]));
    expect(Math.abs(meanY(er!.md[0]) - meanY(er!.md[1]))).toBeGreaterThan(100);
  });

  it('v2 template for 二: long BOTTOM stroke at HIGHER y than the short top stroke (canvas frame)', () => {
    const templates = buildTemplates([er!]);
    expect(templates).toHaveLength(1);
    expect(templates[0].strokes).toHaveLength(2);
    const t0 = templates[0].strokes[0]; // short top stroke (median index 0)
    const t1 = templates[0].strokes[1]; // long bottom stroke (median index 1)
    const y = (st: StrokePoint[]) => st.reduce((a, p) => a + p.y, 0) / st.length;
    // canvas (Y-down) orientation: top stroke above bottom stroke → smaller y
    expect(y(t0)).toBeLessThan(y(t1));
    // the flip separated them (not a no-op transform)
    expect(y(t1) - y(t0)).toBeGreaterThan(0.1);
  });

  it('v1 templates flip with the same parity (Y-down ingestion)', () => {
    // v1 per-stroke normalization centers every stroke on its own box (that is
    // v1's known flaw), so INTER-stroke y-order carries no signal — but the
    // flip parity is still observable INSIDE one stroke: the sign of the
    // y-travel along the stroke must be negated (y → 900 − y) while x is kept.
    const ren = chars.find((c) => c.c === '人');
    expect(ren).toBeDefined();
    const m = ren!.md[0]; // 丿 — a long descending stroke in Y-up
    const rawDy = m[m.length - 1][1] - m[0][1];
    const tpl = buildTemplatesV1([ren!])[0].strokes[0];
    const tplDy = tpl[tpl.length - 1].y - tpl[0].y;
    expect(Math.sign(tplDy)).toBe(-Math.sign(rawDy)); // flipped at ingestion
    const tplDx = tpl[tpl.length - 1].x - tpl[0].x;
    const rawDx = m[m.length - 1][0] - m[0][0];
    expect(Math.sign(tplDx)).toBe(Math.sign(rawDx)); // x untouched
  });
});

// ---------------------------------------------------------------------------
// 3. Geometric v2 matcher — Y-down "drawn" strokes rank the truth
// ---------------------------------------------------------------------------

describe('WS1 · geometric v2 recognizes Y-down canvas-space strokes', () => {
  const chars = loadChars();
  const templates = buildTemplates(chars); // full library, Y-down templates
  const medians = new Map<string, number[][][]>(chars.map((c) => [c.c, c.md]));
  const jitter2 = CONDITIONS.find((c) => c.name === 'jitter2');

  it('medians drawn Y-down + σ=2% jitter: right char in top-3 for ≥ 8/10 canonical chars', () => {
    expect(jitter2).toBeDefined();
    const hits: string[] = [];
    for (const ch of CANONICAL) {
      const md = medians.get(ch);
      if (!md) throw new Error(`char ${ch} missing from pack`);
      const rng = mulberry32(hashSeed(`ws1-parity:${ch}`));
      const drawn = jitter2!.apply(mediansToYDown(md), rng);
      const ranked = rankCandidates(drawn, templates, 8);
      if (ranked.slice(0, 3).some((c) => c.char === ch)) hits.push(ch);
    }
    expect(hits.length).toBeGreaterThanOrEqual(8);
  });

  it('raw Y-UP medians (the OLD mismatched orientation) rank the truth worse — parity matters', () => {
    const md = medians.get('中');
    if (!md) throw new Error('char 中 missing from pack');
    const yUp = md.map((m) => m.map((p) => ({ x: p[0], y: p[1] })));
    const yDown = mediansToYDown(md);
    const rankedUp = rankCandidates(yUp, templates, 8);
    const rankedDown = rankCandidates(yDown, templates, 8);
    const rankUp = rankedUp.findIndex((c) => c.char === '中');
    const rankDown = rankedDown.findIndex((c) => c.char === '中');
    expect(rankDown).toBe(0); // proper orientation → top-1
    // mirrored input: either pushed down the list (rankUp > 0) or pushed OUT
    // of the top-8 entirely (rankUp = −1) — it must NOT be top-1
    expect(rankUp, 'mirrored (Y-up) input must not rank 中 top-1').not.toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 4. WASM matcher parity — the vendored hanzi_lookup runs under Node/vitest
// ---------------------------------------------------------------------------

describe('WS1 · hanzi_lookup WASM parity (real wasm under vitest)', () => {
  const VENDOR_JS = path.resolve(SCRIPT_DIR, '..', 'public', 'vendor', 'hanzi-lookup', 'hanzi_lookup.js');
  const VENDOR_WASM = path.resolve(SCRIPT_DIR, '..', 'public', 'vendor', 'hanzi-lookup', 'hanzi_lookup_bg.wasm');

  // browser-build shims (see scripts/hw-wasm-check.mjs for the standalone probe)
  (globalThis as { self?: unknown }).self ??= globalThis;
  if (typeof (globalThis as { importScripts?: unknown }).importScripts !== 'function') {
    (globalThis as { importScripts?: unknown }).importScripts = () => {
      throw new Error('importScripts is a no-op shim in Node');
    };
  }
  (0, eval)(readFileSync(VENDOR_JS, 'utf8'));
  const wasmBindgen = (globalThis as { wasm_bindgen?: unknown }).wasm_bindgen as unknown as {
    (bytes: Buffer): Promise<unknown>;
    lookup: (strokes: number[][][], limit: number) => string;
  };

  const init = async () => {
    await wasmBindgen(readFileSync(VENDOR_WASM));
  };

  it('instantiates from the raw wasm bytes (WebAssembly.instantiate path)', async () => {
    await init();
    expect(typeof wasmBindgen.lookup).toBe('function');
  });

  it('Y-down strokes through the app pipeline (toRecognitionSpace): right char in top-3 for ≥ 8/10, top-1 for ≥ 9/10', async () => {
    await init();
    const medians = new Map<string, number[][][]>(loadChars().map((c) => [c.c, c.md]));
    let top3 = 0;
    let top1 = 0;
    for (const ch of CANONICAL) {
      const md = medians.get(ch);
      if (!md) throw new Error(`char ${ch} missing from pack`);
      const { strokes } = toRecognitionSpace(mediansToYDown(md) as RawPoint[][]); // the app's own u8 scaling
      const matches = JSON.parse(wasmBindgen.lookup(strokes, 8)) as { hanzi: string }[];
      if (matches.slice(0, 3).some((m) => m.hanzi === ch)) top3++;
      if (matches[0]?.hanzi === ch) top1++;
    }
    expect(top3).toBeGreaterThanOrEqual(8);
    // standalone probe (scripts/hw-wasm-check.mjs) measured 10/10 top-1 under
    // Y-down; ≥ 9 keeps the assertion robust without hiding a real regression.
    expect(top1).toBeGreaterThanOrEqual(9);
  });

  it('Y-UP strokes (the mirrored bug orientation) rank the truth far worse — orientation matters', async () => {
    await init();
    const medians = new Map<string, number[][][]>(loadChars().map((c) => [c.c, c.md]));
    let top1 = 0;
    for (const ch of CANONICAL) {
      const md = medians.get(ch);
      if (!md) throw new Error(`char ${ch} missing from pack`);
      const yUp: RawPoint[][] = md.map((m) => m.map((p) => ({ x: p[0], y: p[1] })));
      const { strokes } = toRecognitionSpace(yUp);
      const matches = JSON.parse(wasmBindgen.lookup(strokes, 8)) as { hanzi: string }[];
      if (matches[0]?.hanzi === ch) top1++;
    }
    // standalone probe measured 1/10 top-1 for Y-up; allow ≤ 2 so a single
    // borderline char cannot mask the effect, but the gap to Y-down is huge.
    expect(top1).toBeLessThanOrEqual(2);
  });
});
