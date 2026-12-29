# HANZI LAB — v5.5 Pan-Chinese Sanctuary + V5 Relay Architecture
## Final Engineering Report

**Date:** 2026-12-28 · **Build:** v5.5.0 · **Status:** All verification gates passed

---

## 1. Executive Summary

Two major tracks were delivered in this release:

**Track A — v5.5 Pan-Chinese Sanctuary & Living Hanzi Chrome** (the UI design system): the exact Day/Night token set (`宣纸素笺` / `漆夜华灯`), the Living Hanzi Chrome (`<HanziChrome />` with the 字词浮窗 scholar popover), the six regional architectural monuments, the Architectural Atlas (`行图`) with dual navigation, the multi-hanzi dictionary breakdown, quantitative handwriting scoring, and the full 16-page title matrix — all layered ON TOP of the existing app so the **traditional UI remains fully toggleable** (`uiSkin: 'classic'`).

**Track B — V5 Scalable AI Relay Architecture** (`hanzi.plan.v1` / `hanzi.report.v1`): a 31-op registry built on a single generated Zod v4 source of truth, an isomorphic `RelayStore` (browser Dexie / Node MCP bridge split-brain fix), the seven-layer safety pipeline (L0–L7) with the Chinese pedagogical compiler, two-phase atomic Dexie commits, the 12,000-char tiered report ladder, and three transports (prompt compiler, Mode B bounded loop, MCP 3-tool server) culminating in the Unified Paste Door inside the `+ AI Copilot` drawer.

**Final gates:** `tsc --noEmit` → **0 errors** · `vitest run` → **30 files, 508/508 tests passed** (119 of them new relay tests) · `next build` → all 22 routes compile · visual verification at 1440px & 390px in both Day and Night polarities with 14 evidence screenshots (one real interaction bug found and fixed by the gate — see §5.4).

---

## 2. Track A — v5.5 Pan-Chinese Sanctuary

### 2.1 Phase 1 — Theme foundation
- `globals.css` carries the exact masterplan token set as `html[data-theme="day"|"night"]` blocks, plus **canonical v5.5 names** (`--bg-canvas`, `--bg-sheet`, `--accent-cinnabar/-gold/-jade/-ochre/-indigo/-plum` + softs, `--arch-*` elevations, `--shadow-card/-float`, `--grid-dot`).
- **Coexistence model:** the legacy token names (`--canvas`, `--surface`, `--cinnabar` …) are repainted in-place under the sanctuary blocks, so every pre-existing component adopted the new palette without a single file touched; `html[data-ui="classic"]` restores the original Stone-Paper/Inkstone values verbatim (cascade-order guaranteed). The user can flip between the traditional UI and the sanctuary design system at any time (top bar + 工坊 Settings).
- 2.5% `feTurbulence` paper grain overlay (`PaperGrain`, `pointer-events:none`, `aria-hidden`).
- `ThemeProvider` rewritten to the day/night model with legacy `light|dark` migration and a no-flash inline bootstrap script; `.dark` class stays mirrored for every pre-existing `.dark …` rule.
- `ChromeProvider` persists the three v5.5 prefs (`uiSkin`, `navMode`, `chromePinyinMode`) to localStorage (instant paint) **and** the Dexie settings row (sovereign archive) — `useSettings()` persists `theme:'day'|'night'`, `navMode`, `chromePinyinMode` per the directive.
- Emoji audit: the codebase was already emoji-free in chrome (only legitimate ✓/✗ study marks in content); nav/buttons/badges use crisp SVG (lucide) icons.

### 2.2 Phase 2 — Living Hanzi Chrome & Atlas
- `src/components/ui/HanziChrome.tsx` — 3-tier lockup (micro-pinyin `JetBrains Mono 8.5px` · `Noto Serif SC` hanzi with gold dotted hover underline · English 10.5px), hover scholar popover (字词浮窗) rendered as a body portal with viewport clamping, containing a **clickable pinyin pill** and **clickable constituent-hanzi chips**; either deep-links `/dictionary?q=…`. Data: curated `UI_LEXICON` (ported from the North Star) → local dictionary store → pinyin-pro fallback (`src/lib/hanzi-chrome/lexicon.ts`). Micro-pinyin visibility is the global `data-pinyin` attribute.
- `src/components/art/monuments/` — six bespoke token-aware SVG elevations (Beijing 重檐歇山顶, Suzhou 月亮门+花窗, Xiamen 燕尾脊, Huizhou 马头墙+ink pine, Xi'an 大雁塔, Chongqing 吊脚楼), all fills/strokes via CSS custom properties so Day/Night repaints with zero JS.
- `/atlas` — the Architectural Atlas (行图) Tier-1 page: monument grid with **live honest badges** (real due count, real staged-changeset count, real dictionary size), Secondary Halls strip, all plaques as living `HanziChrome`.
- AppShell dual navigation: `navMode: 'atlas'` hides the rail and surfaces the four primary view tabs in the top bar (行图/书院总览/经络课图/字海); `navMode: 'sidebar'` shows the classic rail — now with HanziChrome lockups in sanctuary skin (original icon+label in classic skin). Top bar gains the nav toggle (行图/侧栏), the pinyin toggle (Micro/Hover Only), and the single quiet gold `+ AI Copilot` entry point.

### 2.3 Phase 3 — Quiet AI & multi-hanzi 字海
- **Purged** every per-row AI affordance: word-result row AI buttons (WordResultsList), Reader's "AI Passage Mode"/"Generate lesson" toolbars and machinery, per-sentence sparkle chips (PassageBody), per-group/per-note AI-lesson buttons (GroupsBoard/SectionsBoard), Notes overview loud AI CTA → one quiet 整理 plum link. AI now lives in exactly two places: the top-bar `+ AI Copilot` drawer and one 深究 · Deep Dive link per inspector.
- **Multi-Hanzi String Breakdown Strip:** typing e.g. 我想学习中文 extracts + dedupes all CJK chars into clickable tiles (mastery dots jade/ochre/indigo from live learner state, per-char pinyin) → inspects that character on the upright gold Tian-Zi-Ge specimen plate (`.tianzige-gold`).
- Verified live in-browser (see §5): tiles render with correct pinyin and open the character inspector.

### 2.4 Phase 4 — Dashboard, Network, Handwriting
- **Dashboard 书院总览** (Tier 1): restrained Beijing-eave hero with ink-wash watermark + live due CTA; AI-Recommended Milestone card with **hover-linked syntax formula chips** (`.syn-frame/.syn-a/.syn-b` cross-highlighting via `data-syn`); **Memory ROI scatter** computed from real sessions × reviewLogs FSRS stability deltas (honest "not enough history" empty state); proportional jade/ochre/indigo reading bars from real passage×learner states; 11-dimension proficiency matrix mirroring /progress math. Day-1 onboarding logic preserved.
- **Lesson Network 经络课图** (Tier 2): ≥80% canvas layout (compact header, 420px floor), dotted-grid canvas, docked 320px **Node Inspector** (difficulty segmented control persisted via `setLessonDifficulty` with AI-Orig label, Resume/Replay/Reset-0%/Complete via the real lifecycle functions, connected-node jumps, archive/delete kept), `+ AI Copilot` trigger + staged-batch pill.
- **Handwriting 书法台** (Tier 3): candidate strip verified ABOVE the canvas; `src/lib/hw/scoring.ts` pure quantitative scoring (order = stroke-count penalty × cosine of start→end vectors; shape = Procrustes-lite resampled median distance, K=140 calibrated; accuracy = 0.5·shape + 0.3·order + 0.2·coverage@350u); every finished attempt persists a real `HwAttemptRow` (db v10 `hwAttempts`); `HwScorePanel` renders the 0–100 breakdown + Last-5 sparkline.

### 2.5 Phase 5 — 16-page matrix
Every page carries the bilingual lockup (micro-label + HanziChrome): 行图 Atlas, 书院总览 Dashboard, 问师 Tutor, 经络课图 Network, 课室 Runner, 温故 Review, 演练 Practice, 阅卷 Reader, 字海 Dictionary, 藏书阁 Notes, 书法台 Handwriting, 拓印 OCR, 音律 Speaking, 考场 Exams, 考工记 Progress, 灵枢 AI Bridge, 工坊 Settings. New routes built this release: `/atlas`, `/practice` (9 live-count drill cards + runner + summary), `/tutor` (calm composer, transparent Intent Read, modular answer blocks, zero-key copy/paste, notes save). 工坊 Settings gained the Appearance tab: Sanctuary↔Classic skin swatches, Atlas↔Sidebar nav, Micro↔Hover pinyin, Day/Night/System theme.

---

## 3. Track B — V5 Scalable AI Relay Architecture

### 3.1 The 8 self-audit findings vs. this codebase (honest disposition)
| # | Claimed flaw | Reality found | Action taken |
|---|---|---|---|
| 1 | Non-existent Zod APIs | Zod **4.6.7** installed; `z.registry`, `z.toJSONSchema`, `z.prettifyError`, `z.discriminatedUnion` all verified present | Registry built exactly on these |
| 2 | Browser/Node Dexie split-brain | Confirmed — `/api/ai/task` & `/api/mcp` run in Node while Dexie lives in IndexedDB | Isomorphic `RelayStore`: `DexieRelayStore` (browser) + `McpBridgeStore` (snapshot reads, stages writes via `stageFn`) |
| 3 | `TransactionInactiveError` | Real risk for async-in-transaction | Two-phase discipline: all precompute (ULIDs, hashes, before-snapshots) OUTSIDE; `commitAtomic` runs ONE `db.transaction('rw', tables, …)` with zero non-Dexie awaits |
| 4 | LLMs can't count CJK offsets | — | Anchored substring selectors `{parts, occurrence?}` + `resolveAnchorSpan`/`verifyIndexSpan`; explicit indices still verified against real text |
| 5 | CC-CEDICT false failures | — | Segmentable check: exact hit → PASS; compound with all chars known → PASS(note); unknown → WARN + Levenshtein did-you-mean; non-Hanzi → FAIL |
| 6 | READ/WRITE races & cascades | — | READs execute immediately; per-round atomicity; `planStepDependencies` powers dependency-cascade checkboxes; `hanzi.report.v1` is the single post-commit truth with `skipped-by-user` states |
| 7 | Approval friction | — | Selective staging is the default; opt-in Fast Relay auto-commits ONLY additive drafts; replace/set_note/archive ALWAYS pause |
| 8 | `lesson-v2` silent drop in `applyChangeset` | **Already resolved** by the v5.0 restructure — verified 12/12 `AiTaskType`s have `applyChangeset` cases; `lesson-v2` no longer exists anywhere | No fix needed; documented honestly. MCP SDK v1.32.3 kept (no v1/v2 mixing); Paste Door auto-detects `hanzi.plan.v1` AND legacy bundle JSON |

### 3.2 What shipped (`src/lib/relay/`, ~4,600 lines + transports)
- **contracts.ts** — `hanzi.plan.v1` / `hanzi.report.v1` / `RelayUndoOp` schemas (`.strictObject` everywhere).
- **registry.ts** — 31 ops (3 FLOW · 11 READ · 15 WRITE · 2 STOP) as ONE `z.discriminatedUnion` + `z.registry` metadata + `opListSummary()` + `opJsonSchemas()` (MCP-ready). Verified 31 = 31 in tests.
- **store.ts** — `RelayStore` interface; `DexieRelayStore` (lazy db import, Node-safe module); `McpBridgeStore`; pure shared filters (`filterLessons`, `graphNeighborhood`, `weakClusters` view math).
- **compiler.ts** — L0–L3: plan validation with `z.prettifyError` fix-hints; $ref resolution; anchor-to-span; pinyin↔Hanzi parity (儿 tolerated, punctuation ignored); segmentable dictionary verdicts; anti-repeat overlap advisories.
- **policy.ts** — structural gates: zero hard deletes, zero mastery mutation, exclusion enforcement only when `enabled`, merge/replace explicit, archive requires approved `ask_human` destructive-confirm.
- **executor.ts** — the step walk (FLOW/READ/STOP/WRITE), per-round commit policy, Phase-1 materialization (all 15 write ops → `RelayWriteOp[]` + exact-inverse `RelayUndoOp[]` + before-snapshots), Phase-2 single `commitAtomic`, L6 idempotence (canonical SHA-256 of `taskGroupId+steps` — verbatim replay), cascade skipping, staged previews + `commitStagedPreview`.
- **report.ts** — 4-tier compression ladder, 12,000-char cap, **compress success, never failure**: every step detail (≤220 chars with first-3 errors), `sessionHistory`, `stateBlock`, `escapeHatches` pinned at Tier 0.
- **prompt.ts** — Session Init (lean header + registry summary + rules), Continuation packet, Transfer-to-Fresh-Chat prompt.
- **loop.ts** — Mode B bounded autonomous loop with all 5 halt rules (complete / ask-human / approval-needed / max-rounds 6 / spend-cap).
- **MCP route** — 3 registry-backed tools (`get_op_registry`, `run_relay_plan`, `get_relay_session`) on McpBridgeStore, keeping every legacy tool and the guardrails (localhost binding, host/origin validation) intact — `tests/mcp.guardrails.test.ts` still passes.
- **RelayPasteDoor.tsx** — the Unified Paste Door in BridgeDrawer: one paste box + Run Plan; auto-detect relay vs legacy; read-only runs + Copy Report; staged selective-checkbox diff with dependency cascade + Fast Relay toggle + Approve & Commit; ask_human inline answers; taskGroupId switcher + Transfer to Fresh Chat; Mode B loop runner.
- **Dexie v10 (additive):** `aiRelaySessions` (taskGroupId key, refMap, stepHashes, verbatim round log) + `hwAttempts`; full backup whitelist extended (incl. 4 legacy user-data tables that were missing).
- **Legacy coexistence:** all 12 v5.0 task types, the autonomous bundle, chat sessions, exclusions and their tests untouched and passing; the relay protocol layers ON TOP.

### 3.3 Relay test suite (119 new tests)
- L0 rejects bad plans; canonical hashing is key-order-insensitive; anchor resolution (occurrence semantics, exact failure text); pinyin parity counts; Levenshtein hints; policy gates (mode/archive/sandbox/delete-keys); report ladder never elides Tier 0.
- **1,200-lesson pagination** under the 12k cap with escape hatches; **one-round atomic multi-write** (3 lessons + 2 $ref edges + note + recommended) with exact-state **1-click undo**; **L2 fails before any write**; **cascade unchecking leaves zero dangling edges**; **idempotent re-paste returns the verbatim report**; replace-mode drop lists; archive gating incl. ask_human answer flow; ask_human halt→resume; legacy bundle still stages/applies; `commitStagedPreview` flips staged→committed and registers L6.

---

## 4. Design-vs-reality reconciliation (per the directive's instruction)

Where the two tracks could have collided, the resolutions were:
1. **v5.0 autonomous bundle vs `hanzi.plan.v1`** — the bundle remains the "legacy" wire format the Paste Door auto-detects and normalizes through the existing staged path; the relay executor reuses the same row shapes/undo ledger (`AiActionBatch`, 1-click Undo Ledger UI unchanged).
2. **Relay UI vs Quiet AI** — the Paste Door lives inside the single `+ AI Copilot` drawer; zero per-row AI anywhere; drawer styling follows the existing Tier-2 conventions.
3. **HanziChrome in the drawer/legacy components** — the drawer keeps its established conventions (pre-v5.5 component); HanziChrome is used on pages/shell, not retrofitted into every legacy panel.
4. **`RelayUndoOp.restore-row` vs legacy `UndoOp` union** — the batch carries the widened list (cast at the boundary, documented); execution goes through `RelayStore.applyUndoOp` which understands the full set; the legacy bridge undo path is untouched.
5. **The `lesson-v2` fix requested in Phase 1 was a no-op** (already restructured away) — reported honestly instead of inventing work.

---

## 5. Verification evidence

### 5.1 Static gates
- `npx tsc --noEmit` → **0 errors** (final).
- `npx vitest run` → **30 files, 508/508 passed** (from 26/389 at baseline: +4 test files, +119 tests).

### 5.2 Production build
`npx next build` → success; all routes compile incl. the new `/atlas`, `/practice`, `/tutor`; PPR/static output as before.

### 5.3 Visual verification (`reports/evidence-v55/`, 15 screenshots)
Programmatic checks on every shot: expected token background sampled from corners (±30/255), content density, distinct-color count — **all PASS**:
atlas-day-1440 (bg #F3EFE7 ✓), atlas-night-1440 (#121010 ✓), atlas-mobile-390, dashboard-day, dashboard-classic (#F2EDE4 Stone-Paper ✓ — the traditional skin verified separately), dictionary-day + breakdown state, network-day, practice-day, handwriting-day, popover states, deep-link result.

### 5.4 Live interaction findings (the gate caught a real bug)
1. **Popover deep-link hijack (found & fixed):** clicking a 字词浮窗 chip inside a top-bar nav Link navigated to the LINK's target instead of `/dictionary?q=…` — React portal events bubble through the React tree and the enclosing `<Link>`'s `router.push` ran last. Fixed with `stopPropagation()` on the pinyin pill + char chips; re-verified: URL → `/dictionary?q=%E8%A1%8C` (行) and the inspector opens.
2. Multi-hanzi strip verified live: 我想学习中文 → six tiles with correct pinyin (wǒ/xiǎng/xué/xí/zhōng/wén); tile click → character inspector with stroke counts.
3. Hover popover verified live: full scholar card content in the DOM (`.hz-popover.visible`), mastery dot, chips with per-char pinyin/meaning.

### 5.5 Honest notes & residual limitations
- The dictionary empty state (fresh browser, no data packs ingested) is intentionally sparse — the honest empty path; ingest flows unchanged.
- Mode B loop and MCP relay tools are wired end-to-end but require a configured provider/MCP client to exercise in production; all logic is covered by unit tests with the same contracts.
- `NextActionCard` was superseded by the hero/milestone/QuickLinks (its `pickRecommendation` export retained); `LessonActionsPopover` is now a shim re-exporting the docked inspector.
- Sandbox agent outages killed two subagents mid-run; their partial work was audited, completed, and re-verified by the lead (executor.ts written + fixed to green by lead; both interrupted transport/test agents' outputs validated by tsc + full suite).

---

## 6. File inventory (this release)

**New:** `src/lib/relay/*` (10 files) · `src/lib/hanzi-chrome/lexicon.ts` · `src/components/art/monuments/*` (7) · `src/components/ui/HanziChrome.tsx` · `src/components/shell/{ChromeProvider,PaperGrain}.tsx` · `src/app/(app)/{atlas,practice,tutor}/page.tsx` · `src/components/{practice,tutor}/*` (14) · `src/components/dashboard/{MilestoneCard,RoiScatter,ReadingBars,AdvisorCard}.tsx` · `src/components/learn/network/{NetworkHeader,LessonInspector}.tsx` · `src/components/handwriting/HwScorePanel.tsx` · `src/lib/hw/scoring.ts` · `src/components/aibridge/RelayPasteDoor.tsx` · `src/components/settings/AppearanceTab.tsx` · `tests/relay-*.test.ts` (3) + `tests/hw-attempts.test.ts`

**Evolved:** globals.css · layout.tsx · ThemeProvider · AppShell (dual nav + sanctuary top bar) · db.ts (v10 + backup) · domain/types.ts (relay + hw types) · dictionary/reader/notes components (quiet-AI + strip + lockups) · dashboard + learn network · handwriting studio · six remaining page lockups · settings page · aibridge drawer + MCP route

**Untouched & still green:** FSRS-6 scheduling, offline CC-CEDICT/Make-Me-A-Hanzi lookup, all v5.0 task types, local data sovereignty (all data stays in IndexedDB; no new network calls except the user-configured Mode B/MCP paths).
