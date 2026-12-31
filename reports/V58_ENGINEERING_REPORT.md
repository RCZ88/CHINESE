# HANZI LAB V5.8 — LIVING 2.5D UX ENGINEERING REPORT

**Date:** 2026-12-30 · **Baseline:** hanzi-lab (work/hanzi-lab, 267 src files, 526 tests) · **North star:** `hanzi_lab_v5_8_living_2_5d_design_studio.html` (uploaded design studio)

---

## 0. Verification summary (the honest ledger)

| Gate | Result | Evidence |
| --- | --- | --- |
| `npx tsc -p tsconfig.json --noEmit` | **0 errors** | run 3× during the pass, clean at the end |
| `npx vitest run` | **35 files / 596 tests passed** (526 pre-existing + 70 new; zero regressions) | full-suite output |
| `npx next build` | **compiled successfully** (static + PPR routes) | build log |
| Playwright DOM audit (`scripts/v58-dom-audit.mjs`) | **54/54 checks passed** | both themes, all 16 routes |
| Console errors (both themes, every route) | **zero** | audit pass 1 |
| Theme flip (Twilight/Dawn) | **pixel diff 0.9994** between themed renders | `v58-motion-theme-probe.mjs` |
| Buildings animate | rAF **80–300 ticks/1.5s** on /atlas; parallax transforms respond to pointer; gust keeps rigs alive | audit pass 2 |
| Reduced-motion pause | rAF **0** in 1.5s; consecutive screenshots **identical (diff = 0)**; koi pond still renders one static frame; zero page errors | audit pass 3 + probes |
| Koi pond alive | canvas pixels change **0.48%/2.4s** (three koi + drifting caustics) live vs **exactly 0** frozen | `v58-canvas-motion.mjs` |

**Not verified / honestly out of scope this round:**
- **Handwriting recognition quality** (the earlier "DRAW recognition is poor" request) is NOT part of the V5.8 problem log; the existing hw-recognizer is unchanged. Its 22 tests still pass (`hw-recognition`, `hw-parity`, `hw-refinement`).
- No vision model was available this session — the visual audit is **programmatic**: DOM assertions + pixel forensics (non-blank ratios, color richness, frame diffs). Screenshots are in `/tmp/v58-shots/` and copied into this report's ZIP.
- The `hanzi-lab-v5/` directory in the workspace is an empty directory skeleton from a previous session (zero files) — it was ignored; the real codebase is `work/hanzi-lab`. A stale nested copy at `work/hanzi-lab/hanzi-lab/` (Dec-27 backup, different lineage) polluted `tsc`'s `**/*.ts` include and was moved to `work/stale-hanzi-lab-nested-backup/` (root-cause fix, not an exclude).

---

## 1. What was implemented (V5.8 §0 problem log → code)

### 1.1 Upgraded 2.5D kinetic buildings — `src/components/art/WingLandmarks.tsx`
- All four 185px dioramas ported from the studio: **Beijing siheyuan** (3 depth planes `data-depth 0.25/0.6/1.0`, articulated double doors swinging on hinge transforms, volumetric courtyard beam that expands 0.18→0.62 opacity as doors open, twin underdamped-spring palace lanterns), **Suzhou pavilion** (counter-parallax moon gate — `#sz-inner-scene` translates OPPOSITE the pointer inside a `clipPath`, shimmering reflections, endlessly expanding ripples, spring bamboo, bobbing lotus), **Huizhou horse-head gable** (5-step 马头墙, flickering scholar lamp that brightens on hover, spring corner lantern, 4 drifting petals, ink-wash cloud), **Chang'an bell tower** (3 breathing beacons, 4 independent wind-bells at different freq/ζ, counter-rotating armillary that accelerates on hover).
- ONE shared rAF rig (`src/lib/motion/useDioramaRig.ts`) with the studio's **exact closed-form solvers** (`springs.ts`: critically damped + underdamped, dt clamped to ≤0.05s), paused on `document.hidden`, frozen under the Motion toggle / `prefers-reduced-motion`.
- **Gust 阵风** bus (`src/lib/motion/gust.ts`): one window event kicks every rig (lanterns, bells, bamboo, pond shimmer); button on /atlas + click-any-stage.
- All SVG ids strictly `bj- sz- hz- xa-` prefixed — zero collisions (asserted by test).

### 1.2 Universal pinyin toggles — `src/lib/pinyin/prefs.ts` + `PinyinRuby.tsx`
- Sticky **All Pinyin: ON/OFF** master chip in the lesson runner header + the reader toolbar (synced both directions with the reader's fine-grained modes).
- **Independent per-section Pinyin toggle** in every lesson section header (`SectionRenderer` → `SectionPinyinGate`).
- Pinyin renders as `<ruby><rt>`; toggling fades `rt` opacity to 0 with **zero layout shift** (`.pinyin-hidden` / `.section-pinyin-off`); authored standalone pinyin lines (V1 examples/dialogue) collapse via `.pinyin-line`.
- Ruby applied to the text-bearing blocks: passage, bilingual paragraph, mini-story, worked-example, annotated-sentence (ruby inside the color-coded annotation pills).

### 1.3 Mouse text-selection → Hanzi Visualizer + Side Dictionary — `src/lib/hanzi-chrome/*`, `SelectionChrome.tsx`
- Document-level `mouseup` listener; opens only inside `[data-hanzi-selectable]` containers (lesson runner, reader, dictionary, notes, tutor, review, atlas, context, practice), never inside buttons/inputs.
- `extractCjk` pulls the first CJK run (≤40 chars); popover shows **Hanzi · HSK badge · pinyin · gloss · Open Side Dictionary → · Copy · + Note · Hear**.
- **Side Dictionary drawer**: whole-phrase gloss + per-character breakdown chips (radical · stroke count · definitions, honest empties when CC-CEDICT lacks the char) + clickable related compounds — all from the existing local index (constellation), no network.
- **Auto-open Side Dict** preference (`settings.autoSideDict`, Settings → Living Sanctuary).

### 1.4 Per-page motifs + site-wide glass + koi pond
- `LivingWorldCanvas` (fixed z-0): pond gradient, drifting caustics, three koi (chain-of-segments spines, tail flap, kohaku/orin/platinum, drop shadows), bobbing lotus pads, click ripples, gust shimmer; DPR-aware; one static frame when motion is off.
- **Glass Sanctuary**: `.glass-card` (blur 12px, top-edge specular hairline, pointer-tracked gold rim light via `--mx/--my`, restrained hover lift). **177 card recipes converted site-wide** across 78 files + targeted glass-nav/glass-strong conversions for docks, drawers, panes and popovers.
- **12+ per-page living motifs** (`PageMotif.tsx`) wired into the headers of Dashboard, Learn, Reader, Dictionary, Handwriting, Speaking, Photo OCR, AI Tutor, AI Bridge Relay (drawer), Practice, Progress, Notes + Atlas/Review/Exams/Context/Settings.

### 1.5 Transparent Sanctuary audit
- Shell root transparent; rail/TopBar/toolbars → `glass-nav`; review page surfaces (focal card, session header, dock) translucent — **koi pond visible on every route** (audit-verified on all 16).

### 1.6 Review blind front (zero spoilers)
- Front face renders ONLY the hanzi (+ optional user-toggled **Front Pinyin, default OFF**); senses/pinyin/examples strictly hidden until reveal; **FSRS ExplainStrip gated behind reveal** (`revealsMetadata`); dock label "Reveal Answer · 显示释义" for self-assessed kinds; **cinnabar wax-seal stamp (印证, sealSlam)** on reveal; blind-front badge chip.

### 1.7 Navigation cleanup + editable pinned shortcuts
- No duplicate Secondary Hall exists/added; the rail now derives from **NAV_WINGS** (`src/lib/nav/wings.ts`) — one source for rail, Atlas and ⌘K.
- Top bar carries an explicit **"Pinned Shortcuts:"** row: chips (zh + label) with inline ✕ unpin, curated from **inline Pin/Pinned toggles on the Atlas wing routes**, persisted in `settings.pinnedRoutes` (Dexie) with normalize/cap(6)/dedupe algebra.

### 1.8 Ctrl+K navigation-first — `src/lib/nav/paletteSearch.ts`
- **Pages & Navigation (页面导航)** always the first group while typing (matches English label, Chinese title, pinyin — spaces/diacritics-insensitive — and aliases); **Vocabulary & Lessons** group beneath; grammar + notes follow. Full keyboard nav kept; **Esc now closes the palette** (found by the audit, fixed).

### 1.9 Replayable spotlight tour — `TourOverlay.tsx` + `lib/tour/steps.ts`
- Six steps (Pinned Shortcuts → Ctrl+K → 2.5D Wings → Spoiler-Free Review → Lesson Pinyin & highlight-to-dictionary → Copy AI Spec & Relay), spotlight cutout with auto-scroll, Prev/Next/Skip/Esc, route navigation per step; launches from the top bar + Settings; `tourDone` persisted.

### 1.10 Copy AI Spec + hanzi.plan.v1 relay
- **`/api/relay`** (POST): validates a `hanzi.plan.v1` plan (zod: 5 ops, ≤20 rounds, ≤12 ops/round); READ ops answer in-band from the privacy-scoped snapshot (`query_lessons` now fed by the AppShell pump's compact lesson index); WRITE ops stage into the SAME queue MCP uses → the client pump imports them into the Dexie review queue → **Inspect → Approve & Apply** (nothing auto-applied). `ask_human` stops the round. GET returns the machine-readable manifest. Guardrails mirror /api/mcp (origin allowlist, scoped bearer token, 30 req/min).
- **End-to-end create_passage**: new bridge task types `passage` / `lesson-link` / `ask-human` (zod schemas, diff previews, apply cases writing `db.passages` via the same `analyzePassage` the composer uses, `db.lessonRelations`, and an ask-human note), each with 1-click undo rows.
- **Copy AI Spec modal**: full manifest (all routes + docs, READ→WRITE→STOP workflow, valid JSON payloads for all five ops — the examples themselves round-trip parse against the schema in tests) with one-click copy.

### Other fixes surfaced by the audit (root causes, not symptoms)
- **Duplicate AppShell ghost** on the two `useSearchParams` pages (/learn, /practice) — client-bailout remount artifact; fixed with the documented Suspense boundaries.
- **`backdrop-filter` collapse**: manual `-webkit-` + standard declarations got deduped to the prefixed form by the CSS bundler; removed the manual prefixes so the standard property survives.
- `normalizePinned`'s pinyin matching now normalizes the query itself (was comparing raw vs normalized).

---

## 2. Test additions (70 new, 596 total)

| File | Pins |
| --- | --- |
| `tests/cmdk-ranking.test.ts` | "rev"/"dic" rank the pages at index 0; pinyin ("zihai", "wēn gù"), Chinese titles, aliases; blank query → full list; nonsense query → renderer falls back to all pages |
| `tests/review-blind-front.test.ts` | front markup contains ONLY hanzi (no senses/pinyin/印证); Front Pinyin default OFF + opt-in; reveal stamps the seal + shows back face; writing front never contains the target hanzi; dock-gating regression |
| `tests/pinned-shortcuts.test.ts` | NAV_WINGS coverage (every route once, id===href, all 16 routes); pin algebra (defaults, unknown-id filtering, dedupe, cap 6); **Dexie persistence round-trips** incl. motion/frontPinyin/autoSideDict |
| `tests/selection-cjk.test.ts` | extractCjk gate (empty/punct/over-length/interpunct); interactive-control guard; lookupPhrase full breakdown (phrase entry, unique char chips, radicals/strokes, compounds, honest degradation); **multi-word dictionary input regression** ("人工智能" resolves exactly) |
| `tests/wings-nav.test.ts` | every diorama id strictly prefixed + zero cross-diorama collisions; 3 depth planes + all rig targets present; WingCard compact route rows + pin toggles |
| `tests/relay-plan.test.ts` | all 5 spec examples parse against the real schema; rejections (wrong id, unknown op, empty rounds, oversize text, bad relation); bridge staging schemas + honest diffs; manifest completeness (every route documented, workflow + auth + all ops) |

## 3. Audit tooling shipped
- `scripts/v58-dom-audit.mjs` — 54-check production audit (both themes × all routes, console errors, atlas rigs, reduced motion, ⌘K, pinned bar, tour, AI spec, review glass).
- `scripts/v58-motion-theme-probe.mjs`, `scripts/v58-canvas-motion.mjs`, `scripts/v58-shot-forensics.mjs` — pixel-level theme/motion forensics.

## 4. Deliberate non-goals this round
- Handwriting-recognizer replacement (outside the V5.8 log; unchanged, all its tests pass).
- The mobile "More" drawer keeps listing all routes (standard mobile pattern, not a duplicate Secondary Hall).
- Dashboard QuickLinks kept — a curated launcher with descriptions, not a nav duplicate.
