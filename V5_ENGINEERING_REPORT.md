# HANZI LAB — v5.0 Autonomous AI Orchestration, Lesson Network Graph & Learn Workspace Overhaul

Date: 2026-12-28 · Lead integration pass over a 5-stream swarm (wave 1: lead-owned
shared contracts — Dexie v8/v9 schema, domain types, the `ai-autonomous-bundle`
contract, the exclusion store; wave 2: S1 orchestrator + S2 /learn inversion +
S3 exclusions + S4 difficulty in parallel; wave 3: lead integration, defect
fixes, and the full verification battery).

**Final gates (all run, all green): `tsc --noEmit` 0 errors · vitest 389/389
(259 pre-existing + 130 new behavioral) · `next build` 27/27 routes · live
headless-Chrome verification of the complete autonomous flow at 1440/1280/390
with ZERO console/page errors — evidence in `reports/evidence-v5/` and
`reports/v5-ws7-verification.md`.**

The two binding v5 product principles, implemented end-to-end:

1. **AI-Driven Autonomy First (zero human micromanagement):** the AI is the
   curriculum director. One response can autonomously select and execute
   multiple tasks and multiple lessons at once — what to teach, how many, how
   they branch and connect, per-lesson difficulty, exclusions, practice, exams,
   notes. The human controls everything through lightweight overrides,
   per-action checkboxes, toggleable exclusions, and 1-click undo.
2. **Lessons & Network First on `/learn`:** the Lesson Explorer (Network Graph
   · Skill Tree · All-Lessons Database) owns ≥80% of the viewport. Generation
   is demoted into a compact side drawer.

---

## WS1 — `/learn` inverted: Lesson Network Graph, Skill Tree, full database view

- **Three primary views** behind a compact header: **Network Graph** (default),
  **Branching Skill Tree**, **All Lessons Database** — with `1/2/3` keyboard
  switching, `/` to focus the database search, and view persistence in
  `db.meta` across reloads.
- **Network Graph** (`src/components/learn/network/NetworkGraph.tsx`):
  every lesson renders as a circular node (52–68 px, recommended-next nodes
  68 px) with a double-ring progress indicator — stone ring (not started),
  ochre completion arc (in progress, % filled), oxidized jade fill + check
  (completed), cinnabar pulse ring (recommended next) — title + difficulty/level
  pill beneath each circle. Typed directional edges from `db.lessonRelations`
  (`prerequisite` solid cinnabar · `continuation` solid jade · `deepens`
  dashed indigo · `contrasts` dotted ochre · `branch` thick lacquer · `related`
  thin stone) with arrowhead markers and a collapsible legend. Track/chapter
  zones with cross-chapter edges allowed; pan (drag/pinch), clamped zoom,
  fit-to-view; filter chips (Track · Status · Source AI/Batch/Catalogue/
  Manual); hover dims the graph and highlights the node's upstream/downstream
  chain. Deterministic layout (topological order + cluster grid, no
  randomness). Honest empty state when no lessons / no relations exist.
- **Skill Tree**: structured top-down path organized by chapter/milestone with
  stepping-stone circles, a marked current node, and side-by-side forking
  branches for elective tracks.
- **All Lessons Database**: a transparent ledger of EVERY `db.lessons` row —
  Title, Source (AI / AI Batch / Catalogue / Manual), Level, Difficulty (with
  AI/user source marker), Chapter, Links count, Progress %, Last Studied,
  Created — sortable columns, search (title/target vocab/grammar), archived
  filter, and row actions. Newly saved lessons are highlighted with a NEW chip
  (cutoff `db.meta learn:lastVisitTs`), newest scrolled into view.
- **Lesson Action Popover** on every node/row: Start / Resume, Replay (fresh
  attempt — historical evidence preserved), Reset Progress (audit-logged,
  FSRS history untouched), inline Difficulty segmented control, Connections
  (upstream/downstream jumps), Archive, Delete (user-only).
- **Generation demoted**: `+ AI Copilot · Generate` opens a compact 480 px
  slide-over with tabs *Copilot · Studio · Clinic · Curriculum · Import*; the
  old four-mode studio hierarchy no longer dominates `/learn`. The `?prefill=`
  contract survives (opens the drawer's Studio tab pre-filled).

## WS2 — Autonomous multi-task, multi-step AI orchestrator

- **`ai-autonomous-bundle` contract** (`src/lib/aibridge/bundle-schema.ts`):
  one AI response may combine `create_lessons` (1..N full lessons, each with a
  temporary `refId` + AI-chosen difficulty; `id`/`source`/timestamps optional —
  the client assigns fresh ones), `link_lessons` (graph edges between new refs
  AND existing lesson ids), `upsert_curriculum_nodes`, `update_exclusions`
  (with reasons), `create_practice` (tones/cloze/mistakes/writing drills,
  materialized as practice lessons), `create_exam`, `create_notes_or_groups`,
  `set_recommended_next`, and `request_more_context` (multi-step agentic loop).
  A bare V1/V2 lesson JSON pasted directly is auto-detected and normalized
  into a 1-lesson bundle.
- **System Capability Manifest** (`src/lib/aibridge/manifest.ts`) embedded in
  every full prompt and exposed as an MCP tool — a crisp catalog telling the
  AI it has FULL authority to choose one or many actions, with design rules
  (AI decides difficulty/progression; link onto existing nodes; respect the
  toggleable DO-NOT-RETEACH list).
- **Multi-step execution**: Mode A (manual) — a `request_more_context` reply
  triggers local Dexie fetchers (`context-fetchers.ts`: lesson details, weak
  attempts, dictionary entries, notes by tag, HSK gaps) and a "Step 2: Copy
  Requested Data Back to AI" button; Mode B (`POST /api/ai/bundle`) — the
  bounded loop runs automatically (max 3 context turns + spend cap, 1 repair
  retry, then stages the final bundle); Mode C (MCP) — `get_capability_manifest`
  + `stage_autonomous_bundle` verified live over the wire.
- **Human control**: the Visual Bundle Review Card shows a mini topology
  preview (circles + typed arrows) and an individual checkbox on EVERY action;
  `applyAutonomousBundle(changesetId, selection)` writes only the checked
  subset, skips links whose endpoint lesson was unselected (reported), and
  records ONE `mutationBatchId` so a single click undoes the entire
  multi-lesson bundle. Verified live: unchecked lesson skipped, its links
  honestly skipped, `Undo batch` rolled 3 lessons + 1 relation to zero.

## WS3 — AI chat sessions, lean continuation prompts, cross-AI transfer

- **`aiChatSessions` registry** (Dexie v9): provider-labelled chat profiles
  (ChatGPT/Claude/Gemini/Local/MCP/Other) with exactly-one-active switching,
  rename/delete, `isInitialized`, `lastSyncedAt/lastSyncedEventId/lastSyncedLessonIds`.
- **Two-tier prompt compilation**: when the active chat is initialized the
  default is the **Lean continuation prompt** (delta only — newly completed
  lessons, new mistakes, exclusion changes, network delta, or "No state changes
  since last sync") with an instant **Lean (Same Chat) / Full** toggle next to
  Copy; the **Master Transfer Briefing** ("Transfer Context to New AI")
  compiles the complete pack — learner profile, itemized known/learning/weak
  vocabulary + mastered grammar honoring the exclusion toggle, the FULL lesson
  network topology (ids + completion + edges so the new AI links instead of
  duplicating), recent completions, preferences, capability manifest + bundle
  contract. "Mark Chat Synced / Initialized" records the event cursor and
  unlocks lean mode (honestly gated until a briefing is copied).

## WS4 — Fully customizable & toggleable do-not-reteach

- The static "着 · 对…来说 · 当…的时候 · 更" strip is GONE. The store
  (`src/lib/exclusions/store.ts`, Dexie v9 `exclusionConfig`) starts EMPTY —
  zero hardcoded defaults (regression-tested). Master ON/OFF switch (OFF →
  prompts explicitly permit reteaching and send an empty list), auto-include-
  mastered toggle (default on, user-toggleable), user- and AI-added items with
  per-item enable/pause, AI badges, reasons, and add/remove/toggle all
  audited. The interactive `ExclusionsPanel` (master switch + chips + add
  input with kind detection) is mounted where the static strip used to sit
  (the AI drawer + AI Studio) AND on `/progress`.
- The v3 defect where "taught once ⇒ excluded forever" (grammarRefs of the 12
  most recent lessons pushed into the exclusion list) is removed —
  anti-duplication now relies on the prior-lesson summaries packet, and the
  exclusion list is 100% user/AI-curated.

## WS5 — Difficulty moved into the lesson (AI-decided default + live toggle)

- `LessonRow.difficulty` ('foundational'|'standard'|'challenging'|'stretch') +
  `difficultySource` ('ai' default, 'user' override), backfilled as
  'standard' for legacy rows; new Dexie indexes. Settings' difficulty
  preference is `Auto (AI Decides)` with a caption noting per-lesson control.
- **In-lesson segmented control** in the runner header with the "AI chose X"
  badge and **Ask AI to re-adapt** (compiles a companion-variant request for
  the `contrasts`/`deepens` link types via the bridge drawer + clipboard).
  Switching tiers adapts exercises IMMEDIATELY, client-side (zero latency,
  offline-safe): foundational — full ruby pinyin, word banks, clickable
  glosses, structural hints; standard — the previous baseline (byte-identical
  rendering, regression-tested); challenging — free-typed cloze, pinyin hidden
  behind per-item toggles, English behind reveal; stretch — no hints, model
  answers behind post-submit reveal. `?resume=1` jumps to the first incomplete
  exercise with a flash ring.

## WS6 — Migration & data layer (Dexie v9, additive)

- v8: `curriculumNodes` + `lessonRelations` tables, new `lessons` indexes
  (difficulty, batchId). v9: `aiChatSessions` + `exclusionConfig`. 100% of
  v1–v7 tables, rows, FSRS data preserved (tested); backup v2 export/import
  whitelist extended for all four new tables. Boolean `isActive`/`isInitialized`
  stay row fields (IndexedDB cannot index booleans — documented in the schema).
- Ownership was enforced across the swarm: the lead authored every shared
  contract file (`domain/types.ts`, `db.ts`, `bundle-schema.ts`, `bundle.ts`,
  `manifest.ts`, `exclusions/store.ts`); streams owned disjoint file sets.

## Integration-pass defects found by real verification (fixed by lead)

1. **Bundle lesson contract too strict** — live paste in the real browser
   failed with 12 Zod issues because `id`/`source`/`createdAt`/`updatedAt` were
   required from the AI; the spec's contract has the client minting them. Fixed
   in `bundle-schema.ts` (fields optional) + `bundle.ts` (placeholder
   injection before the shared validator) + manifest wording.
2. **Manifest duplicated in every full autonomy prompt** — the capability
   manifest was embedded twice (~2K wasted tokens per prompt). Fixed + a
   `split`-count regression test locks it to exactly one.
3. **`BridgeCopilotPanel` never exported** (S1/S2 coordination miss) — added
   the embedded panel variant of the copilot (drawer shell vs panel mode).
4. **AiStudio still rendered the static DO-NOT-RETEACH strip** — replaced with
   the interactive `ExclusionsPanel compact` mount.
5. **`undoBatch(batchId)` unreachable for bundles** — resolved `mutationBatchId`
   → ledger row fallback (found by S1, fixed there; verified live in-browser).
6. **Stale `next-server` process** served the pre-fix build during live
   verification — killed by pid and re-verified against a clean build.

## Not verified / known limits (honest)

- Mode B (`/api/ai/bundle`) end-to-end against a REAL provider key — none
  exists in this environment; the route compiles, is unit-covered for its
  parsing/validation contract, and degrades honestly (503 + drawer states).
  The Mode A (manual paste) and Mode C (MCP) paths were verified live.
- Mode A context-loop turn 2+ (AI asks again) is covered by unit tests and the
  turn counter UI, but only one round was exercised in the live browser.
- True ruby-above-hanzi glyphs: difficulty controls pinyin VISIBILITY
  (foundational shows all, challenging+ hides behind toggles); per-character
  ruby rendering was deferred (span-linking stays intact).
- Handwriting/ASR/tone-trainer subsystems (v3 scope) were not part of this
  upgrade; their 259 pre-existing tests still pass unchanged.
