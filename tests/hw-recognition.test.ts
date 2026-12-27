/**
 * Handwriting recognizer v2 — evaluation suite over the SAME pipeline the
 * benchmark script runs (loads public/data/characters.json via fs, builds the
 * template libraries once, applies the identical seeded perturbations from
 * scripts/hw-benchmark.ts). Keeps to a subset of chars/conditions to stay
 * well under ~10s.
 *
 * Required assertions (WS-4 gates):
 *   - v2 top-1 = 1.0 on identity
 *   - v2 top-1 ≥ 0.9 on jitter σ=2%
 *   - 一/二/三/十 top-1 correct under order-shuffle AND merge conditions
 *   - the specific historical failure is FIXED: drawing 二 ranks 二 above 一 and 三
 *   - reversal condition ≥ 0.8
 *   - v1 demonstrably fails ≥1 of these conditions (the fix is provable)
 */
import { describe, it, expect } from 'vitest';
import {
  buildTemplates,
  buildTemplatesV1,
  normalizeCharacter,
  rankCandidates,
  rankCandidatesV1,
  scoreToConfidenceV2,
  type HwCandidate,
  type Stroke,
  type StrokePoint,
} from '@/lib/hw-recognizer';
import { CONDITIONS, loadChars, mulberry32, hashSeed, toStrokes, TEST_CHARS } from '../scripts/hw-benchmark';

type Template = { char: string; strokes: Stroke[] };

// ---------------------------------------------------------------------------
// shared pipeline state — built ONCE for the whole file
// ---------------------------------------------------------------------------

const chars = loadChars(); // full MMaH pack
const medians = new Map<string, number[][][]>(chars.map((c) => [c.c, c.md]));
const templatesV2 = buildTemplates(chars);
const templatesV1 = buildTemplatesV1(chars);
const tplByChar = new Map<string, Template>(
  templatesV2.map((t): [string, Template] => [t.char, { char: t.char, strokes: t.strokes }]),
);

const cond = (name: string) => {
  const c = CONDITIONS.find((x) => x.name === name);
  if (!c) throw new Error(`unknown condition ${name}`);
  return c;
};

/** Deterministically perturb a char's medians into a "drawing". */
function drawAs(ch: string, condition: string): StrokePoint[][] {
  const md = medians.get(ch);
  if (!md) throw new Error(`char ${ch} not in pack`);
  const c = cond(condition);
  const raw = toStrokes(md);
  const rng = mulberry32(hashSeed(`${ch}:${c.name}`)); // same seeding as the benchmark
  return c.apply(raw, rng);
}

function top1(ch: string, condition: string): HwCandidate[] {
  return rankCandidates(drawAs(ch, condition), templatesV2, 8);
}

// full 22-char set for every condition — the suite runs in ~3s, no subset needed
const JITTER_SUBSET = TEST_CHARS;
const REVERSAL_SUBSET = TEST_CHARS;

// ---------------------------------------------------------------------------
// v2 — required gates
// ---------------------------------------------------------------------------

describe('hw-recognizer v2 — identity', () => {
  it('top-1 = 1.0 across the full 22-char test set (exact medians)', () => {
    for (const ch of TEST_CHARS) {
      const ranked = top1(ch, 'identity');
      expect(ranked[0]?.char, `identity top-1 for ${ch}`).toBe(ch);
    }
  });

  it('candidates carry rank/confidence/uncertainty metadata', () => {
    const ranked = top1('二', 'identity');
    expect(ranked[0].rank).toBe(0);
    expect(ranked[0].confidence).toBeGreaterThan(0.9);
    expect(ranked[0].uncertain).toBe(false);
    expect(ranked[0].margin).toBeGreaterThan(0.06);
  });
});

describe('hw-recognizer v2 — jitter', () => {
  it('top-1 ≥ 0.9 on Gaussian jitter σ = 2% of the union box', () => {
    let correct = 0;
    for (const ch of JITTER_SUBSET) {
      const ranked = top1(ch, 'jitter2');
      if (ranked[0]?.char === ch) correct++;
    }
    expect(correct / JITTER_SUBSET.length).toBeGreaterThanOrEqual(0.9);
  });
});

describe('hw-recognizer v2 — stroke-order tolerance', () => {
  it('一/二/三/十 top-1 correct under order-shuffle', () => {
    for (const ch of ['一', '二', '三', '十']) {
      const ranked = top1(ch, 'shuffle');
      expect(ranked[0]?.char, `shuffle top-1 for ${ch}`).toBe(ch);
    }
  });
});

describe('hw-recognizer v2 — cursive merge tolerance', () => {
  it('二/三/十 top-1 correct under adjacent-stroke merge (一 is single-stroke: n/a)', () => {
    // 一 has one stroke — the merge perturbation is a no-op skip; assert the others.
    for (const ch of ['二', '三', '十']) {
      const ranked = top1(ch, 'merge2');
      expect(ranked[0]?.char, `merge2 top-1 for ${ch}`).toBe(ch);
    }
  });

  it('drawing 二 (two strokes) ranks 二 above 一 and 三 — the historical failure is FIXED', () => {
    // identity, jitter2 and shuffle all keep 二 as top-1 with 一 and 三 strictly behind
    for (const condition of ['identity', 'jitter2', 'shuffle']) {
      const ranked = top1('二', condition);
      expect(ranked[0]?.char, `top-1 for 二 under ${condition}`).toBe('二');
      const rankYi = ranked.findIndex((c) => c.char === '一');
      const rankSan = ranked.findIndex((c) => c.char === '三');
      if (rankYi >= 0) expect(rankYi, `rank(二) < rank(一) under ${condition}`).toBeGreaterThan(0);
      if (rankSan >= 0) expect(rankSan, `rank(二) < rank(三) under ${condition}`).toBeGreaterThan(0);
    }
    // and merged-二 (cursive join) still recognizes 二 — 一 either trails 二 or
    // does not even make the top-8 (it scores ~0.38, far behind 二's ~0.0)
    const merged = top1('二', 'merge2');
    expect(merged[0]?.char).toBe('二');
    const yi = merged.findIndex((c) => c.char === '一');
    if (yi >= 0) expect(yi).toBeGreaterThan(0);
  });
});

describe('hw-recognizer v2 — direction reversal', () => {
  it('top-1 ≥ 0.8 when every stroke is drawn backwards', () => {
    let correct = 0;
    for (const ch of REVERSAL_SUBSET) {
      const ranked = top1(ch, 'reversal');
      if (ranked[0]?.char === ch) correct++;
    }
    expect(correct / REVERSAL_SUBSET.length).toBeGreaterThanOrEqual(0.8);
  });
});

// ---------------------------------------------------------------------------
// calibration + architecture units
// ---------------------------------------------------------------------------

describe('hw-recognizer v2 — confidence calibration', () => {
  it('logistic anchors: f(0.10) ≈ 0.90, f(0.35) ≈ 0.30', () => {
    expect(scoreToConfidenceV2(0.1)).toBeCloseTo(0.9, 2);
    expect(scoreToConfidenceV2(0.35)).toBeCloseTo(0.3, 2);
    expect(scoreToConfidenceV2(0)).toBeCloseTo(0.97, 1);
    // monotone decreasing: lower score = higher confidence
    expect(scoreToConfidenceV2(0.05)).toBeGreaterThan(scoreToConfidenceV2(0.2));
  });

  it('uncertain flag fires on thin margins and low confidence', () => {
    // two almost-identical templates → thin margin at the top
    const templates = buildTemplates([
      { c: '一', md: [[[100, 512], [924, 512]]] },
      { c: '一′', md: [[[102, 512], [922, 512]]] },
    ]);
    const ranked = rankCandidates([[{ x: 100, y: 512 }, { x: 924, y: 512 }]], templates, 2);
    expect(ranked.length).toBe(2);
    const gap = (ranked[1]?.score ?? 1) - ranked[0].score;
    if (gap < 0.06) expect(ranked[0].uncertain).toBe(true);
    else expect(ranked[0].uncertain).toBe(false);
  });
});

describe('hw-recognizer v2 — normalization invariants', () => {
  it('global normalization is invariant to uniform scale + translation', () => {
    const raw = toStrokes(medians.get('十')!);
    const moved = raw.map((st) => st.map((p) => ({ x: p.x * 0.37 + 4241, y: p.y * 0.37 - 99 })));
    const a = normalizeCharacter(raw);
    const b = normalizeCharacter(moved);
    expect(a.length).toBe(b.length);
    for (let s = 0; s < a.length; s++) {
      for (let i = 0; i < a[s].length; i++) {
        expect(Math.abs(a[s][i].x - b[s][i].x)).toBeLessThan(1e-9);
        expect(Math.abs(a[s][i].y - b[s][i].y)).toBeLessThan(1e-9);
      }
    }
  });

  it('inter-stroke geometry SURVIVES: 二 keeps two distinct strokes after normalization', () => {
    const norm = normalizeCharacter(toStrokes(medians.get('二')!));
    expect(norm.length).toBe(2);
    // the two strokes must sit at different heights in character space (v1 collapsed both to unit lines)
    const meanY = (st: StrokePoint[]) => st.reduce((acc, p) => acc + p.y, 0) / st.length;
    expect(Math.abs(meanY(norm[0]) - meanY(norm[1]))).toBeGreaterThan(0.1);
  });
});

// ---------------------------------------------------------------------------
// v1 comparison — the fix is provable, not cosmetic
// ---------------------------------------------------------------------------

describe('v1 comparison (the flawed path, kept for the benchmark)', () => {
  it('v1 FAILS stroke-order shuffle: shuffled 十 recognizes as 丄/一-class, not 十', () => {
    const input = drawAs('十', 'shuffle');
    const ranked = rankCandidatesV1(input, templatesV1, 8);
    // the shuffled input draws vertical-first; index-aligned v1 matches H↔V and loses
    expect(ranked[0]?.char, `v1 top-1 for shuffled 十 was ${ranked[0]?.char}`).not.toBe('十');
  });

  it('v1 FAILS the historical 二→一 failure mode (swapped stroke order); v2 fixes it', () => {
    // bottom stroke drawn FIRST (deterministic swap — no seed dependence)
    const swapped = toStrokes(medians.get('二')!).slice().reverse();
    const v1 = rankCandidatesV1(swapped, templatesV1, 8);
    const v2 = rankCandidates(swapped, templatesV2, 8);
    // v1: per-stroke normalization destroys inter-stroke geometry, the ±1 skip lets
    // 一 (0.06 + ~0) beat 二 (~0.17); v2: global normalization keeps 二 top-1.
    const rankYi = v1.findIndex((c) => c.char === '一');
    const rankEr = v1.findIndex((c) => c.char === '二');
    expect(rankYi).toBeGreaterThanOrEqual(0); // 一 IS in v1's top-8…
    if (rankEr >= 0) expect(rankYi, 'v1 ranks 一 above 二 (the bug)').toBeLessThan(rankEr);
    else expect(rankYi).toBeLessThan(8); // …and 二 has been pushed out entirely
    expect(v2[0]?.char, 'v2 ranks swapped 二 first').toBe('二');
  });

  it('v1 FAILS direction reversal catastrophically (0 correct) while v2 is perfect', () => {
    let v1Correct = 0;
    let v2Correct = 0;
    for (const ch of REVERSAL_SUBSET) {
      const input = drawAs(ch, 'reversal');
      if (rankCandidatesV1(input, templatesV1, 8)[0]?.char === ch) v1Correct++;
      if (rankCandidates(input, templatesV2, 8)[0]?.char === ch) v2Correct++;
    }
    expect(v1Correct).toBe(0); // no direction tolerance whatsoever in v1
    expect(v2Correct).toBe(REVERSAL_SUBSET.length);
  });
});

// ---------------------------------------------------------------------------
// matcher internals (small synthetic checks, no pack dependency)
// ---------------------------------------------------------------------------

describe('hw-recognizer v2 — matcher internals', () => {
  it('merged input stroke matches the concatenated template pair at ~0 cost', () => {
    const two = tplByChar.get('二')!;
    const flat = toStrokes(medians.get('二')!).flat(); // cursive join of both strokes
    const score = rankCandidates([flat], [two], 1)[0].score;
    expect(score).toBeLessThan(0.05);
  });

  it('exact identity scores ~0 and a wrong template scores > 0', () => {
    const er = tplByChar.get('二')!;
    const shi = tplByChar.get('十')!;
    const same = rankCandidates(toStrokes(medians.get('二')!), [er], 1);
    const other = rankCandidates(toStrokes(medians.get('二')!), [shi], 1);
    expect(same[0].score).toBeCloseTo(0, 1);
    expect(other[0].score).toBeGreaterThan(0.15);
  });
});
