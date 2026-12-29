# WS2 — Autonomous multi-task / multi-step AI orchestrator (Stream 1 + lead)

## The contract (lead-authored)
`src/lib/aibridge/bundle-schema.ts` (334) — the `ai-autonomous-bundle` Zod
schema: create_lessons (1..N, `refId`, AI difficulty; id/source/timestamps
optional — client mints), link_lessons (refs OR existing ids; 6 relation
types), upsert_curriculum_nodes, update_exclusions (with reason),
create_practice (materialized as practice lessons), create_exam,
create_notes_or_groups, set_recommended_next, request_more_context.
`normalizeToBundle` auto-detects bare lesson JSON → 1-lesson bundle.
`BundleSelection` + `defaultSelection` + `selectionHasActions` power the
per-action checkboxes.

## The runtime (lead + S1)
`src/lib/aibridge/bundle.ts` (406) — `stageAutonomousBundle` (never applies on
arrival) + `applyAutonomousBundle(changesetId, selection)` — writes ONLY the
checked actions; links whose endpoint lesson was unselected are skipped
honestly and counted; ONE `mutationBatchId` makes the entire multi-lesson
bundle undoable in one click; undo ops cover lessons, relations, curriculum
nodes (restore-row semantics), exclusion config, exam runs, notes, groups,
recommended-next meta.
`src/lib/aibridge/manifest.ts` (184) — the System Capability Manifest (embedded
exactly once per prompt — dedup regression-tested) + the JSON output contract
+ full/lean prompt compilers.
`src/lib/aibridge/context-fetchers.ts` (353) — the five local fetchers
(lesson details, weak attempts, dictionary entries, notes by tag, HSK gaps) +
`answerContextRequests` + `buildStep2Prompt` for the multi-step loop.
`src/app/api/ai/bundle/route.ts` (198) — Mode B: compiles the full prompt
server-side, provider call with spend cap + one repair retry, normalizeToBundle,
`{needsContext, requests}` loop handoff (bounded 3 turns), never touches Dexie.

## The UI (S1 rewrite of `BridgeDrawer.tsx`, 2285 lines)
Active-Chat switcher; zero-mandatory-inputs bar (Let AI Decide Next Step,
Lean/Full toggle persisted per session, optional request box, collapsed
Optional Structural Guide with every field defaulting to AI Decides); smart
paste-back with friendly Zod issues + Copy Fix-JSON prompt; the multi-step
Step-2 card with turn counter; the Visual Bundle Review Card (mini SVG
topology preview + a checkbox on EVERY action + Apply Selected & Open Network /
Apply & Start First Lesson + batch chip + Undo entire bundle); embedded
ExclusionsPanel; Advanced-tasks accordion preserving the legacy per-task
exchange, edit-before-approve, pending queue and guardrails for all task types.
Exports preserved (`useBridgeDrawer`, `BridgeExchangeDrawer`,
`usePendingChangesetCount`) + the new embedded `BridgeCopilotPanel`.

## MCP (Mode C)
`get_capability_manifest` (verified live: 3766 chars) and
`stage_autonomous_bundle` (schema-validated, queued as task
'autonomous-bundle'; verified live staging a real bundle). Server 1.1.0.

## Tests
`tests/autonomous-bundle.test.ts` (7) + `tests/ai-prompts.test.ts` (5). Live
proof: verification steps 3–5 and 11 (selective apply, honest link skipping,
full-bundle undo to zero rows).
