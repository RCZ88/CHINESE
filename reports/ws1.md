# WS1 — Y-flip + recognizer coordinate parity (subagent 1A)

Date: 2026-12-26 · Project: hanzi-lab · Status: complete (all targeted tests green)

## Root cause (confirmed, then fixed — not re-litigated)

Make-Me-A-Hanzi geometry (`db.charGraphics.st` filled stroke paths + `.md` medians,
1024×1024 space) is **Y-UP** (origin bottom-left, baseline y=900; for 二 the top
short stroke sits at y≈600, the bottom long stroke at y≈200). SVG/canvas is
**Y-DOWN** (origin top-left, y grows downward). Consequences:

1. **Upside-down hanzi** — every renderer drawing raw `st` paths inside
   `viewBox="0 0 1024 1024"` with no transform renders the glyph vertically mirrored.
2. **Recognizer parity bug** — the geometric fallback matcher
   (`src/lib/hw-recognizer.ts` `buildTemplates`) built templates from Y-up medians
   but compared them against Y-down canvas input: a vertical-mirror mismatch, so real
   drawn strokes scored ~0. The old synthetic benchmark masked this because it
   generated "human strokes" directly from medians in the SAME Y-up space (both
   sides mirrored → identity still matched).

## Fixes (all implemented)

### A. Canonical transform for every raw MMAH renderer

`src/components/hwshared/CharSvg.tsx` now exports the shared constant:

```ts
export const MMAH_TRANSFORM = 'scale(1, -1) translate(0, -900)'; // y → 900−y, baseline 900→0
```

and every renderer of raw MMAH geometry wraps it in `<g transform={MMAH_TRANSFORM}>`
inside the existing `<svg viewBox="0 0 1024 1024">`:

| File | What renders | Change |
| --- | --- | --- |
| `src/components/hwshared/CharSvg.tsx` | `CharGraphicsSvg` st paths (shared plate; `CharPlate`/`CandidateStrip` inherit) | transform group added |
| `src/components/handwriting/StrokeRevealPlate.tsx` | st paths + **md median polyline** (stroke-reveal animation) | one transform group around st + md |
| `src/components/handwriting/DrawCanvas.tsx` | ghost target char behind free-draw ink (Outline toggle) | transform group added — ghost now aligns with what a correct Y-down drawing looks like |
| `src/components/learn/blocks/CharacterDemo.tsx` | `StrokeOrderPlayer` st paths | **minimal one-line swap**: ad-hoc `scale(1,-1) translate(0,-1024)` → shared `MMAH_TRANSFORM` (the old form was also flipped but sat 124px low: baseline 900 → y=124) |

Inspected and confirmed NOT raw-MMAH renderers (no change needed):
`CharDetailCore.tsx`, `CharacterAnatomy.tsx` (both render `TianZiGe` font plates only),
`CharDetailPanel.tsx` (uses StrokeRevealPlate — inherits the fix),
`CandidateStrip.tsx` (uses CharPlate — inherits the fix).

### B. HanziWriter double-flip check — NO double flip, no change

`GuidedPractice.tsx` feeds HanziWriter raw MMAH via
`charDataLoader: (char, onComplete) => onComplete({ strokes: g.st, medians: g.md })`
— HanziWriter applies its own internal Y-flip, which is correct for raw data. There
is no transform wrapper around the writer's DOM output anywhere, so no double-flip.
`CharacterDemo.tsx` does not use HanziWriter at all (its `StrokeOrderPlayer` is plain
SVG — fixed in A).

### C. Geometric matcher parity — `src/lib/hw-recognizer.ts`

`buildTemplates` AND `buildTemplatesV1` now convert medians at ingestion:
`y: 900 - p[1]` (x untouched), with a doc comment explaining Y-up→Y-down and why
(parity with Y-down canvas input). Both v2 and v1 template libraries now live in the
same Y-down frame as real drawn strokes.

### D. Benchmark parity — `scripts/hw-benchmark.ts`

`toStrokes` (the synthetic-drawing generator, also imported by the vitest suites)
now flips medians to Y-down (`y → 900 − y`) so synthetic input represents REAL
canvas strokes. That was the only place raw medians feed synthetic input (conditions
all operate on `toStrokes` output; `main()` only builds maps). The generated
`HANDWRITING_BENCHMARK.md` documents the conversion.

Also fixed in the same parity family: `RecognitionReportPanel.tsx` synthetic
self-check now converts medians Y-down before `rankDrawnStrokes` (previously it fed
the mirror of the glyph to the provider chain).

### E. WASM orientation — empirical verdict: **Y-DOWN wins**

New `scripts/hw-wasm-check.mjs` (Node): shims `globalThis.self`, `importScripts`
no-op, evals the vendored `hanzi_lookup.js`, instantiates `hanzi_lookup_bg.wasm`
from raw bytes (`WebAssembly.instantiate` path — its `fetch` branch never runs),
feeds `wasm_bindgen.lookup(strokes, 8)` two variants for the 10 canonical chars
一 人 大 学 中 国 说 对 着 模 (medians → Y-down vs raw Y-up, both scaled 0..255 with
the same union-bbox aspect-preserving logic as `toRecognitionSpace`):

| orientation | top-1 | top-5 |
| --- | --- | --- |
| **Y-down (canvas frame, y→900−y)** | **10/10 (100%)** | **10/10 (100%)** |
| Y-up (raw medians) | 1/10 (10%) | 2/10 (20%) |

Y-up misses: 人→#4 · 大→扌 · 学→玮 · 中→巨 · 国→拭 · 说→悫 · 对→冯 · 着→試 · 模→詡.

**Verdict: hanzi_lookup expects Y-DOWN strokes — exactly what the app already feeds**
(canvas Y-down pointer input → `toRecognitionSpace` → worker → wasm). So
`toRecognitionSpace` needs **no flip**; the verdict is documented in its docstring
(`src/lib/hw/hw-input.ts`, comment-only change). The app had a second real-accuracy
bug only if Y-up had won — it did not.

Stroke order/direction preservation verified end-to-end:
`DrawCanvas` → `cleanStroke` (dedupe+smooth, never reorders) → `rankDrawnStrokes`
→ `wasm-provider.recognize` → `toRecognitionSpace` (order-preserving map) → worker
`lookup(strokes)` — ordered, directional strokes reach the wasm unchanged. No changes
needed in `wasm-provider.ts` or the worker.

### G. FreeDrawStudio flow sanity

Confirmed by reading `FreeDrawStudio.tsx` + `DrawCanvas.tsx`: drawn strokes are
captured Y-down (`clientY`-based, y grows downward) and fed to `rankDrawnStrokes`
unchanged; the ghost template plate behind the ink (Outline toggle) now renders
through `MMAH_TRANSFORM`, so ghost and correct ink align. No other behavior changes.

## Benchmark before / after (`npx tsx scripts/hw-benchmark.ts`, full 9,574-char library)

| condition | v2 top-1 before | v2 top-1 after | v2 top-8 before | v2 top-8 after |
| --- | --- | --- | --- | --- |
| identity | 100% | 100% | 100% | 100% |
| jitter2 (σ=2%) | 100% | 100% | 100% | 100% |
| jitter4 (σ=4%) | 91% | 86% | 100% | 100% |
| scaleShift | 100% | 100% | 100% | 100% |
| rot+6 | 100% | 100% | 100% | 100% |
| rot−6 | 100% | 100% | 100% | 100% |
| shuffle | 100% | 100% | 100% | 100% |
| drop1 | 52% | 52% | 57% | 57% |
| merge2 | 100% | 100% | 100% | 100% |
| reversal | 100% | 100% | 100% | 100% |
| wobble | 100% | 100% | 100% | 100% |

Both sides are now Y-down. identity and jitter2 remain perfect (1.00 top-1), the
lead's gate. jitter4 dropped 91%→86% top-1 (top-8 stays 100%): the double flip
mirrors the *chirality* of the synthetic perturbation (y-noise sign / rotation
direction), so borderline near-ties at σ=4% resolve differently — after-fix misses
are `十→子`, `大→火`, `士→出` (shape-smearable confusions at 4% jitter), vs 2 misses
before. Investigated, reported as measured — not fudged. The rot±6 true-scores swap
(0.044/0.043 → 0.043/0.044) is the same chirality-mirror effect; top-1 unaffected.
v1 comparison numbers also moved for the same reason (e.g. rot+6 82%→64%, wobble
77%→86% top-1) — v1 remains the demonstrably-worse path it exists to be.

## Tests

New `tests/hw-parity.test.ts` (10 tests, all passing; style follows
`hw-recognition.test.ts`/`hw-refinement.test.ts`, `tests/setup.ts`):

1. **CharGraphicsSvg transform** — `MMAH_TRANSFORM === 'scale(1, -1) translate(0, -900)'`
   + `renderToStaticMarkup` shows the `<g transform>` wrapping the st path (g index < path index).
2. **buildTemplates Y-conversion** — 二 fixture sanity (median[0] short top Y-up y≈600,
   median[1] long bottom y≈200), then v2 template: long bottom stroke at HIGHER y
   than short top (canvas frame); v1 ingestion flip verified via the negated y-travel
   sign along 人's 丿 (x sign preserved).
3. **Y-down recognition (v2 matcher)** — full 9,574-template library, medians Y-down +
   σ=2% jitter (mulberry32, seeded like the benchmark): right char in top-3 for ≥8/10
   canonical chars (measured 10/10); mirrored Y-up input for 中 does not rank top-1.
4. **WASM matcher parity (the real wasm under vitest)** — vendored wasm instantiated
   via the same self/`WebAssembly.instantiate` shim, strokes through the app's own
   `toRecognitionSpace`: right char in top-3 ≥8/10 and top-1 ≥9/10 (measured 10/10);
   Y-up mirrored input top-1 ≤2/10. The wasm runs under Node/vitest — no fallback to
   `mapWasmMatches`-only testing was needed.

Targeted suite runs:

```
npx vitest run tests/hw-parity.test.ts tests/hw-recognition.test.ts tests/hw-refinement.test.ts
→ Test Files 3 passed · Tests 46 passed (10 + 16 + 20)
```

`npx tsc --noEmit`: **zero errors in every WS1-owned/modified file**. The only
project errors are 11 pre-existing lines in `src/lib/aibridge/tasks.ts` (owned by a
parallel agent; untouched by me, broken before this workstream started).

## Files changed

- `src/components/hwshared/CharSvg.tsx` — export `MMAH_TRANSFORM`; wrap st paths
- `src/components/handwriting/StrokeRevealPlate.tsx` — wrap st + md polyline
- `src/components/handwriting/DrawCanvas.tsx` — wrap ghost outline st paths
- `src/components/handwriting/RecognitionReportPanel.tsx` — self-check Y-down parity
- `src/components/learn/blocks/CharacterDemo.tsx` — minimal: shared transform constant
- `src/lib/hw-recognizer.ts` — buildTemplates/buildTemplatesV1 Y-up→Y-down at ingestion
- `scripts/hw-benchmark.ts` — toStrokes Y-down + report text
- `scripts/hw-wasm-check.mjs` — NEW: WASM orientation probe (the E evidence)
- `tests/hw-parity.test.ts` — NEW: 10 parity tests
- `src/lib/hw/hw-input.ts` — documentation only (orientation verdict, no behavior change)

Also regenerated by the benchmark run: `HANDWRITING_BENCHMARK.md`.

## Unresolved / honest notes

- **jitter4 91%→86% top-1** (top-8 100%): explained above — chirality mirror of the
  synthetic noise; borderline confusions shift. Not hidden, not fudged.
- **drop1 52%** unchanged — genuine shape ambiguity (dropping 人 from 大 leaves 一);
  pre-existing documented limitation.
- Real-world accuracy on actual human handwriting beyond these parity proofs is for
  the lead's integration + the in-app recognition ledger to measure.
- `node_modules` was absent in the sandbox; `npm ci` was run before testing (no
  package.json changes).
- Pre-existing tsc errors in `src/lib/aibridge/tasks.ts` belong to a parallel agent.
