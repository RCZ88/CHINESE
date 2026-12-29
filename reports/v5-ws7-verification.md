# WS7 — Verification gates & live-browser evidence (v5)

All gates run by the LEAD after swarm integration, on the final code state
(`tsc` 0 errors, vitest 389/389, build green, THEN live Chrome).

## Gate results

| Gate | Command | Result |
| --- | --- | --- |
| Types | `npx tsc --noEmit` | **0 errors** |
| Tests | `npx vitest run` | **26 files, 389/389 passed** (259 pre-v5 + 130 new) |
| Build | `npm run build` | **27/27 routes, 0 errors** |
| Live browser | headless Chrome via agent-browser @ 1440/1280/390 | **0 console errors, 0 page errors, no horizontal overflow at any width** |

## New behavioral tests (130)

| File | Covers |
| --- | --- |
| `tests/autonomous-bundle.test.ts` (7) | Multi-lesson + `link_lessons` bundle parsing, selective checkbox application, immediate `db.lessons` + `db.lessonRelations` persistence, 1-click undo rollback, bare-lesson auto-detect, `request_more_context` → local Dexie query → Step-2 prompt |
| `tests/chat-sessions.test.ts` (8) | Registry invariants (exactly-one-active, last-session guard), sync cursor, lean "No state changes" + lesson delta, transfer briefing (topology + manifest + exclusions), master-OFF reteaching line |
| `tests/exclusions.test.ts` (12) | Fresh store yields EMPTY list (regression: zero hardcoded `着/对…来说/当…的时候/更` defaults), master OFF toggle, custom add/remove/pause, AI-proposed update, auto-include-mastered, `detectKind` heuristics, persistence |
| `tests/difficulty.test.ts` (25) | Exact scaffolding flag matrix ×4 tiers, legacy backfill, persistence + audit, deterministic word bank, re-adapt prompt contract (contains `contrasts`/`deepens` + bundle root keys), preference round-trip |
| `tests/lesson-lifecycle.test.ts` | First-incomplete-block resolution, connection degree counts, replay (progress cleared, attempts survive), reset (audit-logged), delete (row+progress+edges), archive/unarchive, completion math, NEW-highlight threshold |
| `tests/learn-explorer.test.ts` (45) | Node status mapping, edge style encoding per relation type, source badge mapping (AI Batch via `batchId`), filter predicates, zone clustering |
| `tests/ai-prompts.test.ts` (5) | Full prompt embeds the capability manifest EXACTLY once (dedup regression), carries context/topology/request, lean prompt is delta-only, no-changes honesty, contract completeness |
| `tests/db-v7.test.ts` (extended) | Dexie v9: opens at version 9, 36 tables, all v1–v8 tables preserved, new indexes, v8/v9 row round-trips |

Plus 259 pre-existing tests — all still green (zero regressions; the runner's
`standard` rendering is asserted byte-identical by the lesson-render smoke
tests).

## Live headless-Chrome verification (the real autonomous flow)

Server: production build (`next start -p 3100`), viewport 1440×900 → 1280×800 → 390×844.
Fixture: a 3-lesson + 3-edge + 1-exclusion + 1-practice + recommended-next
`ai-autonomous-bundle` JSON (kept at `scripts/bundle-fixture.json` for replay).

1. `/learn` loads: **Lesson Explorer** with view switcher (Network · Skill Tree ·
   Database), count chips, compact `+ AI Copilot · Generate` button, honest
   empty state — the generator no longer dominates. (`learn-1440-initial.png`)
2. Copilot drawer: Active-Chat switcher ("ChatGPT · My AI Chat — Not
   initialized"), Transfer Context to New AI, Mark Chat Synced (honestly
   disabled until a briefing is copied), **Let AI Decide Next Step** (0
   typing), Lean/Full toggle, optional request box, collapsed "Optional
   Structural Guide (Not Required)", paste-back area, embedded interactive
   exclusions panel with master switch.
3. Paste-back live validation: the first paste attempt FAILED with 12
   human-readable Zod issues — a genuine contract defect (id/source/timestamps
   wrongly required from the AI), fixed in the lead pass, then re-verified:
   "Valid bundle — 9 action(s)".
4. **Visual Bundle Review Card**: rationale, count badges (9 ACTIONS · 3
   LESSONS · 3 LINKS · 1 EXCLUSIONS · 1 PRACTICE · 1 RECOMMENDED NEXT), mini
   SVG topology preview with typed arrows + legend, and an individual
   checkbox on every single action.
5. **Selective apply**: unchecked lesson `ref_3` and its `related` link →
   Apply Selected & Open Network → the graph rendered exactly 3 nodes
   (2 lessons + 1 practice drill; the unchecked lesson absent) and exactly ONE
   edge (`url(#net-arrow-prerequisite)`) — the still-checked `continuation`
   link to the unselected lesson was honestly skipped. (`network-1440.png`)
6. Network Graph visual grammar verified in the DOM: circular nodes with
   labels + difficulty pills ("Asking Directions… / Standard"), the
   STANDALONE LESSONS zone label, track/status/source filter chips,
   fit-to-view. The recommended lesson's node carries
   `aria-label="… recommended next"` (cinnabar pulse ring). Screenshot
   non-blank at all three widths.
7. Skill Tree: stepping-stone buttons with "current" marker on the
   recommended lesson. (`skilltree-1440.png`)
8. Database view: every lesson row with Title · Source · Level · Difficulty
   (AI marker) · Chapter · Links · Progress · Last studied · Created · row
   actions; sortable headers; search box.
9. Lesson Action Popover: Start / Replay / Reset progress / Archive / Delete /
   Connections + the 4-tier difficulty segmented control ("AI CHOSE
   STANDARD").
10. Difficulty switch → **CHALLENGING (YOU)** persisted on the row → Start
    navigated to `/learn/<id>` → runner shows the segmented control + "Ask AI
    to re-adapt"; toggling back to Standard made the cloze word bank appear
    immediately (live client-side adaptation, no reload).
11. **1-click Undo entire bundle** (drawer → Undo batch): lessons 3→0,
    relations 1→0 — clean multi-lesson rollback, confirmed by direct
    IndexedDB query.
12. Exclusions: added `越…越…` through the add-input → chip rendered live with
    the AI badge present for the bundle-added `对…来说` item.
13. Full autonomy prompt inspection: capability manifest + learner context +
    network topology (3 lessons + 1 edge with ids) + request + output
    contract, manifest embedded exactly once (post-fix).
14. MCP over the wire (`tools/list` + `tools/call` with the scoped bearer
    token): `get_capability_manifest` (3766 chars) and `stage_autonomous_bundle`
    (staged a real changeset into the pending queue) both confirmed.
15. Responsive: 1280/1280 and 390/390 — zero horizontal overflow; the graph
    pans/zooms internally; console error count 0 across the whole session.

## Evidence files

- `reports/evidence-v5/learn-1440-initial.png` — the inverted /learn empty state
- `reports/evidence-v5/network-1440.png` — the lesson network after applying the bundle
- `reports/evidence-v5/skilltree-1440.png` — the branching skill tree
- `reports/evidence-v5/learn-1280.png` / `learn-390.png` — responsive gates
- `scripts/bundle-fixture.json` — the exact multi-lesson bundle used (replayable)

## Honest limits

- Mode B (direct provider API) was not exercised against a real provider key
  (none exists here); its request/parse/validation contract is unit-tested and
  it degrades honestly (503 + UI states).
- Only one agentic context round was exercised live; the loop bound (3 turns)
  and turn counter are unit-tested.
- No physical pen/mic — the handwriting/ASR subsystems are unchanged from v3
  and covered by their pre-existing tests only.
