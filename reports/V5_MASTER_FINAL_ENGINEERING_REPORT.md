# HANZI LAB — V5 Master Implementation: Final Engineering Report

**Date:** 2026-12-30 · **Codebase:** `hanzi-lab@5.0.0+master` (Next 16.5.3 · React 19.3.1 · Zod 4.6.7 · Dexie 4.4.7 · MCP SDK 1.32.3 v1-only · Vitest 5.1.2)
**Scope:** The V5 Master Implementation Prompt & Engineering Specification — all five phases, executed phase-by-phase against the two reference prototypes (`hanzi_lab_sanctuary.html` / `hanzi_lab_v3_upgrade.html`).

---

## 0. Verification Summary (the proof, up front)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **36 files / 590 tests — all passed** |
| `npx next build` (Turbopack, production) | **✓ Compiled · 30/30 routes generated** |
| Production-server DOM audit (seeded IndexedDB, Playwright) | **22/22 assertions passed** |
| Screenshot matrix 1440×900 + 1280×800 × day/night × v1/v2/v3 | **12/12 correct chrome state, ZERO console errors** |
| MCP guardrails (`tests/mcp.guardrails.test.ts`) | green (v1 SDK only — no v2 imports anywhere) |

New/updated test suites this pass: `relay-{contracts,compiler,executor}.test.ts` (102 its), `relay-timeline.test.ts` (17), `learn-meridian.test.ts` (37), `learn-explorer.test.ts` (45, still green), `dictionary-breakdown.test.ts` (14), `nav-wings.test.ts` (5), `lesson-v2-changeset.test.ts` (3), `hw-attempts.test.ts` (14), `exclusions.test.ts` (12), `ceremony-store.test.ts` (6).

---

## 1. Phase 1 — Foundation, Legacy Fix & Relay Core

### 1.1 The `lesson-v2` bug fix (spec §4.2, "Immediate v4 Bug Fix")
The staged-queue apply path (`applyChangeset`) had no `case 'lesson-v2':` branch — a staged V2 lesson would fall through the switch, be marked applied with **empty undoOps**, a silent no-op. Fix (root-cause, not symptom):
- `src/lib/aibridge/types.ts` — `AiTaskType` gains `'lesson-v2'`.
- `src/lib/aibridge/tasks.ts` — `TASK_SCHEMAS['lesson-v2'] = lessonSchema` (the ONE unified contract; its optional `version` field accepts version-2 payloads), plus the two exhaustive maps (`jsonContractFor`, `diffForTask`).
- `src/lib/aibridge/bridge.ts` — `case 'lesson': case 'lesson-v2':` share the single shared save path (`saveLessonArtifact` → fresh uuid → `db.lessons`) and record a REAL undo op.
- `tests/lesson-v2-changeset.test.ts` — regression pin: staging validates the version-2 payload; apply **persists a real row** (count +1, fresh uuid, changeset → applied); the batch carries `{op:'delete-row', table:'lessons'}` (pre-fix it was empty); `undoBatch` removes the row and a second undo is honestly rejected.

### 1.2 Additive Dexie migration (v10 — no re-migrations needed this pass)
`aiRelaySessions` (v10), `hwAttempts` (v10), `exclusionConfig` (v9), `aiChatSessions` (v9) all present. Additive JSON settings this pass: `AppSettings.reducedMotion?: boolean`, `AppSettings.difficultyDefault?: 'auto'|'foundational'|'standard'|'challenging'|'stretch'`, `uiSkin` widened to `'v1'|'v2'|'v3'` (legacy `'classic'`→v1 / `'sanctuary'`→v3 migrate on read, in ChromeProvider + the no-flash bootstrap).

### 1.3 Relay engine (`src/lib/relay/*`, 10 files, ~4,100 lines — carried from the relay pass, re-verified)
`contracts.ts` (254) · `registry.ts` (665 — 26+ ops in ONE `z.discriminatedUnion('op', …)` + `.strict()`, runtime validation, prompt contracts and MCP schemas all derived from it) · `store.ts` (1,351 — isomorphic `DexieRelayStore` / `McpBridgeStore`; the Node store never imports IndexedDB) · `compiler.ts` (635 — L0 strict Zod v4 (`z.prettifyError()`), L1 `$ref` resolution with per-item partial resolution on batch writes, L2 Pedagogical Compiler: anchor→span resolver, pinyin/hanzi syllable parity, CC-CEDICT segmentability with Levenshtein hints, L3–L7 hard-delete block, mastery-mutation block, merge/replace drop lists, `archive_lesson` ask-gate, L6 idempotence, L7 atomic undo) · `policy.ts` (281) · `executor.ts` (1,245 — **two-phase atomic commit**: all ULIDs/$refs/hashes/before-snapshots precomputed outside the transaction, then ONE `db.transaction('rw', …)` with zero non-Dexie awaits; per-round atomicity; ALWAYS_PAUSE for replace/set_note/archive_lesson/ask_human; cascade `skipped-by-user`; `StagedPreview`/`commitStagedPreview`) · `report.ts` (372 — 12,000-char compression ladder, success-only compression, verbatim Tier-0 failure detail) · `hash.ts` · `prompt.ts` (217) · `loop.ts` (226 — bounded Mode B).

MCP transport: `/api/mcp` (streamable HTTP, SDK v1 only) registers `get_op_registry` / `run_relay_plan` / `get_relay_session` behind the existing origin/token/rate guardrails — guardrail tests green.

### 1.4 Server defect found & fixed during final audit
`POST /api/mcp/snapshot` hardcoded an origin allowlist of `localhost:3000` only — every other port (dev 3001+, `next start -p …`, containers) 403'd the client's own snapshot pump, one console error per page. Root fix: **same-host-any-port origin guard** (`sameHostOrigin(origin, host)`) — non-browser clients pass, cross-site origins still 403 (both curl-verified: same-origin → 200, evil origin → 403).

---

## 2. Phase 2 — Variant System, Living World & Kinetic Wings

### 2.1 V1 / V2 / V3 variant switcher
- `ChromeProvider` — canonical `variant: 'v1'|'v2'|'v3'` (+ derived `uiSkin` compatibility mirror), `navMode`, `pinyinMode`, `reducedMotion`; persisted localStorage **and** Dexie settings; legacy values migrate.
- No-flash bootstrap (`src/app/layout.tsx`) paints `data-variant` / `data-ui` / `data-pinyin` / `data-motion` pre-paint.
- Top bar: compact V1/V2/V3 segmented control + **Reduced Motion 动静 toggle**. Settings → Appearance 工坊: three variant cards + Motion 生/静 group.
- CSS discipline: `html[data-variant='v1'] #living-world-canvas{display:none}` (zero overhead), `v2` → 12% static, `v3` → full living world. The `html[data-ui="classic"]` Stone-Paper restore block is untouched — **the traditional UI remains one click away at any time** (hard requirement honored).
- Dual themes re-tuned to spec: night `#141112/#1E1918/#27201E`, ink `#F2EAE0/#B9AC9C/#847669`, gold `#C69742/#E2B35A`, cinnabar `#C9463E`; day `#F2EDE4/#FDFBF7/#EAE3D5`, ink `#1A1D21/#575B62/#84888E`, gold `#B08230/#C69742`, cinnabar `#A8322D`.
- Global Reduced Motion: `html[data-motion='reduced'] *` pauses ALL animation + transitions without layout breakage; canvas engines read `useChrome().reducedMotion` and stop scheduling frames; `prefers-reduced-motion` honored automatically unless the user chose explicitly.

### 2.2 `LivingWorldCanvas` (60fps engine — not CSS glows)
Single delta-time `requestAnimationFrame` loop, DPR ≤ 2, on `<canvas id="living-world-canvas">` behind the shell: 3-layer smoothed-parallax Karst mountains (mouse + scroll), spring-physics segmented bamboo with gusts/cursor push/tapered calligraphy leaves, 4 spine-animated koi (vermilion/gold/sumi) with wander steering, document-level click (v3, non-interactive targets only) spawning concentric ripples that impulse-scatter nearby koi, gliding cranes, capped embers/petals. Pauses at zero CPU on `visibilitychange`/reduced-motion; **v2 draws one static frame and never schedules the loop**; v1 renders nothing. Theme swap via a `data-theme`-only MutationObserver.

### 2.3 `WingLandmarks` — the 4 kinetic buildings
`src/components/chrome/WingLandmarks.tsx` ports the reference SVGs into ONE unified grammar (`viewBox="0 0 280 124"`, 1.5px primary contours, 0.9px lattice, y=106 baseline, token colors): Beijing gate (pendulum lanterns + breathing glow + drifting mist + hover golden seam), Suzhou pavilion (expanding ripples + shimmer + swaying bamboo in the Moon Gate + hover rim), Huizhou hall (mist + flickering scholar lamp brightening on hover + petals), Xi'an tower (counter-rotating armillary accelerating on hover + swaying wind-bells + breathing lantern points). All keyframes hex-free (token-driven), both themes verified.

### 2.4 `DragonCeremony` + trigger wiring
42-segment ink-and-gold dragon on a parametric S-curve, staggered silk fireworks with gravity/drag (gold/cinnabar/celadon), stone seal slam 学成印证 at 1.75s with layer-local micro-shake, click/Escape dismiss, 9s fallback. Trigger API: `useCeremony()/fireCeremony()` (zustand) wired to **lesson completion** (`课业圆满`), **milestone mastery** (recommended lesson completed → `龙腾印成`), **calligraphy ≥ 82/100** (`书法印成`, once per attempt id), and the manual **preview** on /atlas.

### 2.5 `NAV_WINGS` single source of truth
`src/lib/nav/wings.ts` — 4 wings (日常庭院/经史阅览/演武修习/器物枢纽) × 16 flattened paths, ZERO duplicates, exactly the non-dynamic routes under `src/app/(app)`; drives the classic sidebar rail, the atlas-mode top tabs, and the mobile nav. The AI Bridge drawer entry is labeled **灵枢 AI Bridge** (drifted 语境库 labels fixed). `tests/nav-wings.test.ts` pins route uniqueness + zero forbidden spec strings (`TIER|FOCUS|SCHEMA|CHANGESET`) in user-facing labels.

---

## 3. Phase 3 — Meridian Neuron Network & Round-by-Round Relay

### 3.1 `/learn` — Categorized Meridian Neuron Network
Rebuilt from topological columns into the 5-territory network: deterministic `classifyLessonCategory` (aspect/frames/connectors/applied/checkpoints with keyword tables + fallback), 5 painted territory hulls with bilingual headers + live counts, **6 archetype medallions** (`archetypeForLesson`: grammar double-ring, vocab rounded-square + word-count badge, reading scroll pill, speaking pitch-wave, tutor diamond, checkpoint octagonal gold seal — each with focal glyph, interior micro-icon, radial mastery ring, cinnabar seal tick at 100%, bilingual micro-label, 1–4 difficulty dots), staged marching-ants and recommended pulsing-halo overlays, 5 typed directional edges (`prerequisite` solid ink / `continuation` celadon / `deepens` thick indigo / `contrasts` dashed cinnabar / `branch` dotted gold), **hover synapse firing** (unrelated dim to 0.22, golden energy pulses along the transitive upstream chain + downstream unlock tree), **3 animated layouts** (经域 Islands / 考级 HSK / 修为 Rings — interpolated CSS transforms, deterministic), filter pills + search + pan/zoom/fit, Skill Tree + All-Lessons ledger (100% of `db.lessons` visible), docked LessonInspector retained. `tests/learn-meridian.test.ts` (37 its) covers classifier/archetypes/edges/layouts/synapse chains; the 45 legacy explorer tests stay green.

### 3.2 AI Bridge — chronological Round-by-Round timeline
`RelayPasteDoor` reworked from the single replacing box into: completed rounds stacked intact (Round N · READ/WRITE/STOP badge, summary pills per op, **Copy Report R{N}**, **Inspect Full JSON** toggle, **Undo Round N** for committed writes — per-round undo resolves the round's `AiActionBatch` and replays its full `RelayUndoOp` set incl. `restore-row`), **automatic next empty slot** (fresh `ROUND N+1 · ACTIVE` card, scrolled + focused, with 1-click Copy Round N Report at its top; a pending ask_human or unapproved staged write blocks auto-advance honestly), and the left rail: thread switcher over `db.aiRelaySessions`, + New Thread, **Transfer to Fresh Chat** (now always visible — disabled with an honest hint until a session has history), Fast Relay 快传 (auto-commits purely additive drafts; NEVER replace/set_note/archive_lesson/ask_human), chronological Atomic Undo Ledger. State renders from the session so reloads reconstruct the full timeline. `$ref` dependency cascade retained. `tests/relay-timeline.test.ts` (17 its) pins the pure timeline model; relay core trio (102 its) green.

---

## 4. Phase 4 — Dictionary Fix & Feature Elevations

### 4.1 Multi-Hanzi breakdown click-to-full-search (spec §5.1 CRITICAL)
`sentenceQuery` (strip driver) fully decoupled from `activeSearchTerm` (index query) via pure `resolveBreakdownFocus`. Typing 我想学习中文 renders the strip with **every word AND constituent character** — 我 想 学习 学 习 中文 中 文 — mastery-colored. Clicking the exact `学` chip runs the **identical search pipeline as typing 学**: the results list populates 学, 学习, 学生, 大学, 学校, 同学 (a new CJK contains-pass surfaces words containing the term in any position, frequency-ranked). The strip stays visible with the active chip highlighted (`aria-pressed`), the `Show all for "我想学习中文"` reset restores the full-sentence view, single-char chips still open the detail panel as a secondary effect, `?q=` deep links and the Quiet-AI rule (one 深究 Deep Dive in the detail sheet) are untouched. 14 unit tests + browser-verified end-to-end in the DOM audit.

### 4.2 Elevations
- **In-lesson difficulty** — bilingual segmented control (基础/标准/挑战/拔高) in the runner header; pinyin/gloss/word-bank-vs-free-typed adapt instantly via the existing `scaffoldingFor`; precedence live override > per-lesson choice > **Settings default (Auto AI Decides 智能默认)** > AI tier.
- **ExclusionConfig** — `/progress` ExclusionsPanel confirmed as the full editable manager (master ON/OFF, autoIncludeMastered, add/remove chips); prompts compile from the store — zero hardcoded static defaults remain.
- **Velocity-sensitive brush** — `DrawCanvas` computes per-segment speed from RawPoint timestamps, EMA-smooths (α 0.35), maps slow ≤0.18 px/ms → 9px pooling and fast ≥1.6 → 2px crisp tapers (pen-pressure modulation), merges into single-width ink runs with round caps; props contract + RawPoint capture unchanged (parity tests green).
- **Speaking** — `MicRecoveryCard` (browser-specific cause, 3 numbered fix steps, Retry, offline self-assess jump 自评) used in SentenceStudio + AiSpeakingPractice denied/unavailable states.
- **Calligraphy scoring** — 0–100 advisory score with order/shape/placement breakdown, per-attempt `hwAttempts` ledger, last-5 sparkline; candidates ranked ABOVE the Tian-Zi-Ge canvas (geometry-verified).

---

## 5. Phase 5 — Tests & Visual Self-Audit (evidence)

- **Vitest gates** — all spec-mandated scenarios exist and pass: NAV_WINGS route uniqueness + zero jargon; dictionary multi-hanzi (type → click 学 → 学+学习+学生+… with strip intact); relay scale & safety (1,200-lesson pagination under 12,000 chars in `relay-contracts` tier-ladder describe; atomic multi-step commit/rollback; L2 verbatim Tier-0; `$ref` cascade; `lesson-v2` save & undo; ExclusionConfig master-OFF bypass in `exclusions.test.ts`).
- **DOM structural audit** (`reports/evidence-v5-master/`, 22/22): seeded a fresh browser's IndexedDB with 13 categorized lessons + 9 typed relations + 16 dictionary words, then asserted: zero empty white nodes, glyphs in every medallion, territory headers, layout-switch movement, synapse dimming, dictionary chip flow end-to-end, candidates-above-canvas, relay rail controls, kinetic classes on /atlas, zero page errors.
- **Screenshot matrix** (`reports/evidence-v5-master/*.jpg`): 1440×900 + 1280×800, night + day, v1 + v2 + v3 — `data-variant`/`data-theme`/`data-ui` correct on every shot, canvas present in v2/v3 and absent in v1, **zero console errors** after the snapshot-guard fix.

### Production-incident note (honest record)
Mid-audit the sandbox recycled and wiped `node_modules` **plus 80 files** (11 `src/lib` module files incl. `audit/audit.ts`, `events/events.ts`, `learner/model.ts`; 63 more src components; 6 `public/data` packs incl. `dictionary.json`). All were reconciled from the v5 delivery zip with copy-if-missing (no newer file was overwritten), then the full gate re-run green (tsc 0 / 590 / build / audits). The two audit scripts (`visual-audit.mjs`, `dom-audit.mjs`) are archived in `reports/evidence-v5-master/` so the matrix is re-runnable: `npx next build && npx next start -p 3457 & node scripts/visual-audit.mjs`.

---

## 6. Known honest limits
- Dragon ceremony + living world are visual-canvas features; their *aesthetics* are verified structurally (classes, canvas ops, pause semantics) — not by human eye in this environment.
- Round-by-round undo resolves the batch bound to a round by summary/report-id overlap (`resolveRoundBatch`) because the relay session does not persist an explicit round↔batch binding; adding that index to `aiRelaySessions` is a clean future additive migration.
- Mode B bounded autonomy loop ships as the loop engine + relay door affordances; the AI-side auto-run toggle is exercised through the same executor as Mode A (tests), not against a live model.
