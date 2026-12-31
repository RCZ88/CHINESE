# WS7 — Real Verification Gates (no rubber-stamping)

Lead integration pass, 2026-12-26. Environment: production build
(`npm run build` → `next start`), real Chromium via agent-browser at
**1440×900, 1280×800, 390×844**, with a real Day-1 browser profile (IndexedDB
`hanzi_lab` at v7, data packs fully ingested: dictionary 121k+, charGraphics).

## Gates

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | **0 errors project-wide** |
| `npx vitest run` | **258/258 tests, 19 files, all green** |
| `npm run build` | **26/26 routes compiled successfully** |
| 12-screen smoke (`/ /learn /reader /dictionary /review /handwriting /notes /progress /speaking /exams /context /settings`) | **0 page errors, 0 console errors** on the final build |
| Responsive 1440 / 1280 / 390 | No horizontal overflow at 390px on dashboard, learn, handwriting |

## 1. Workstream 1 — upright hanzi + recognizer parity (the critical bug)

**Root cause confirmed before fixing**: MMAH data is Y-up (for 二 the top
short stroke sits at y≈600, bottom long stroke y≈200 — top = HIGHER y). Every
renderer drew raw `st` paths into Y-down SVG ⇒ upside-down hanzi. The
geometric matcher compared Y-up medians against Y-down canvas input ⇒ vertical
mirror mismatch ⇒ ~0% real-stroke accuracy, masked by a synthetic benchmark
that generated "human strokes" in the same Y-up space.

**Verified live in Chrome (evidence screenshots in `reports/evidence/`):**
- `02-dictionary-dui-upright.png` — 对 in the Dictionary detail plate renders
  right-side-up (vision-verified; also all word-result glyphs upright).
- DOM proof of the canonical transform: 8 `g[transform]` groups carrying
  `scale(1, -1) translate(0, -900)` in the live handwriting view.
- **Decisive geometric test (二 ghost)**: with the Outline toggle on, ghost
  path[0] (short stroke) centered at screen y=428, path[1] (long stroke) at
  y=582 — short above long = textbook right-side-up 二. Geometry cannot be
  fooled by ink strokes (an initial VLM misread was overruled by this DOM
  measurement).
- **Live mouse-drawn recognition (the "0% accuracy" complaint)**: a real
  horizontal stroke drawn with the mouse on the free-draw canvas → **一 ranked
  #1**; two real strokes drawn as 撇+捺 → **人 ranked #1** (入 #2, correct
  near-confusable). The full pipeline (pointer capture → cleanStroke →
  toRecognitionSpace → WASM worker → candidates) works with real input.
- WASM orientation (Node probe, `scripts/hw-wasm-check.mjs`): Y-down input
  10/10 top-1 vs Y-up 1/10 → the app feeds Y-down correctly (no flip needed
  in `toRecognitionSpace`); mirrored input ≤2/10 top-3 under vitest.
- Vitest: `tests/hw-parity.test.ts` instantiates the **real vendored WASM**
  under vitest: right char top-3 for 10/10 canonical characters; 46/46 across
  the three hw suites. Benchmark rerun: identity/jitter2 100% top-1 (both
  sides now canvas-oriented); jitter4 86% top-1 but 100% top-8 (honest
  chirality note in `reports/ws1.md`).

## 2. End-to-end manual AI round-trips (zero API keys — Mode A only)

All four surfaces verified live with the copy-prompt → paste-JSON → validate →
apply → persist → reload loop; in every paste the JSON was wrapped in
ChatGPT-style prose + ```json fences to exercise the smart extractor.

**a) Structure-based AI lesson (evidence `05`, `06`, `07`):**
- Step 1 prompt verified to contain the LEARNER CONTEXT PACKET, the
  DO-NOT-RETEACH exclusion list and the STRUCTURE-FIRST REQUIREMENT text.
- Step 2 smart-extracted the JSON from the fenced/prose paste; Step 3 rendered
  the live visual preview (editable title/level, color-coded formula tiles,
  span-chipped examples, speaker buttons) BEFORE any save.
- "Save & Open Lesson" navigated directly to `/learn/<fresh-uuid>`; the runner
  renders the hero masthead (pattern pill 对 [A] 来说 … [B], structure tags,
  est. time, "Save all key structures to Notes"), the elevated formula stage
  (cinnabar/jade/indigo tiles + slot legend), trilingual examples with span
  chips, ❌/✅ contrast card, tactile exercises.
- **Interactive linked highlighting**: clicking the [A] tile → 6 matching
  spans active, 40 others dimmed (`.hl-dim`) — measured in the live DOM.
- Lesson library: useLiveQuery updated instantly, newest-first, **"just saved"
  chips: 2** measured immediately after saving (within the 2-minute window).

**b) Reader AI Passage Analysis (evidence `08`):**
- "AI Passage Mode" → prompt with per-word annotated passage → pasted
  analysis JSON → applied: 18 `.hl-*` colored structure spans + structure
  badges rendered inside the live passage (对/来说/虽然/但是/已经…), persisted
  sentence-by-sentence translations (toggle verified), vocab notes.
- **Reload persistence verified**: after refresh + reopening the passage all
  structure highlights + translations render from `db.passageAnalyses`.
- "Turn This Passage Into a Structure Lesson" navigated to
  `/learn?prefill={"task":"lesson","focus":"Morning commute","structures":["对…来说","虽然…但是","已经…了"],"vocabulary":["挤","习惯"]}`
  and **all four generator inputs were pre-filled** (LEVEL/TARGET FOCUS/
  GRAMMAR STRUCTURES/VOCABULARY measured from input values).

**c) Dictionary AI Deep Dive (evidence `09`):**
- "AI Deep Dive" on 更 (word row + detail panel) → pasted enrichment JSON →
  applied and rendered: usage guide, NEAR-SYNONYM COMPARISON table
  (更 VS 很 VS 最 with A/B/WHEN-TO-USE columns), collocation chips, ❌/✅
  mistake pairs, personalized examples with speaker buttons.
- **Reload persistence verified**: re-search + re-open renders the full
  enrichment from `db.aiEnrichments` with zero AI calls.

**d) HSK Next-Lesson Assigner:**
- Advisor on /progress (and dashboard card) → manual exchange → pasted
  assignment JSON. **First paste intentionally under-length (3 vocab) was
  rejected with the friendly hint "vocabulary: Too small: expected array to
  have >=6 items"** — the guardrail itself verified live; fixed to 7 items
  and accepted.
- Recommendation rendered (rationale, structures, vocab) and **persisted in
  `db.meta`** (survived the rebuild restart — "Accept & Start" still present
  after server restart).
- "Accept & Start Assigned Lesson" saved the lesson and opened the runner.
  **Defect found and fixed during this pass**: the accept path kept the
  payload's placeholder id `ai_lesson` (collision risk on repeated accepts) —
  fixed to mint a fresh uuid (`stores.ts`), test updated, re-verified:
  navigated to `/learn/4b76c08a-…` (fresh uuid).

## 3. Notes & Groups round-trip (evidence `10`)

Created Section "Grammar Patterns" → multi-paragraph note "着 particle log"
(tags + date rendered) → group "Particle 着 Examples" → manual item 穿 with
personal note → saved an example from the lesson runner via the
SaveToNotesPopover (DB check: item carries `sourceLessonId` backlink
`7261fb…`) → full page reload → section, note, group, lesson-saved note all
still on the Master Board. Vision check: all five tabs, counts, color
accents, clean layout.

## 4. Defects found by real-browser verification and fixed in this pass

1. **HSK accept lesson id** (see §2d) — placeholder id leaked; now fresh uuid.
2. **Mobile shell layout** — at 390px the MobileNav rendered as a right-side
   flex sibling (nav squeezed to 191px wide at the top; cramped labels
   reported by vision). Fixed the shell to `flex-col md:flex-row` — the nav
   is now a full-width bottom bar (measured: x=0 y=780 w=390 h=64, five
   78px items; vision: "cleanly spaced, no overlap or truncation").
3. Stale `#F7F5F0` canvas color in `manifest.ts` + `certs/renderer.ts` →
   retokened to `#F2EDE4`.

Deliberately NOT "fixed": mid-scroll overlap of the sticky lesson-footer bar
is the standard sticky-bar scroll behavior; at rest the nav is in normal flow
after the content (verified geometrically: nav y=819, content ends above it).

## 5. What was NOT verified (honest)

- Pen-pressure capture (no physical pen in the sandbox — code path unit-
  tested only, `tests/hw-refinement.test.ts`).
- Mode B (direct API) round-trips with a real provider key — no keys exist in
  this environment by design; Mode B UI states verified to degrade honestly
  ("no server AI key — manual Mode A below always works").
- True human handwriting variety beyond the 10 canonical chars — the
  in-app correction ledger (local-only) is the long-term measurement path;
  the parity tests + live mouse-drawn 一/人 are the present evidence.
- Voice/tone exercises were exercised only via unit tests this pass.
