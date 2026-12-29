# WS1 — `/learn` inversion: Lesson Explorer (Stream 2)

The learner's loudest defect — "why can't I see my generated lessons? why is
the generate form the whole page?" — is inverted: viewing/navigating owns the
canvas, generation is a side drawer.

## Files
- `src/app/(app)/learn/page.tsx` (rewritten, 288 lines) — Lesson Explorer shell:
  compact header + three views + the demoted AiCopilotDrawer; persisted view &
  tab (`db.meta`); `?prefill=` contract preserved (opens the drawer's Studio
  tab); keyboard `1/2/3` view switch + `/` database search; last-visit cutoff
  for NEW-lesson highlighting; fully reactive (useLiveQuery on lessons,
  relations, nodes, progress, recommended-next, archived ids, due count).
- `src/components/learn/network/graphModel.ts` (532) — pure, tested model:
  node statuses, 52–68 px radius rules, edge style tokens per relation type,
  source badges (AI Batch via `batchId`), zone clustering, filter predicates,
  deterministic layer ordering.
- `src/components/learn/network/NetworkGraph.tsx` (771) — the hero view: SVG
  circular nodes with double-ring progress (stone/ochre-arc/jade+check/
  cinnabar-pulse), typed directional bezier edges with arrowheads + legend,
  track zones, pan/clamped-zoom/fit-to-view, filter chips, hover upstream/
  downstream highlight, tooltips, focus requests, empty states.
- `src/components/learn/network/SkillTree.tsx` (314) — Duolingo-style
  top-down branching path with milestone/chapter grouping, current-node
  marker, forking elective branches.
- `src/components/learn/network/LessonsDatabase.tsx` (445) — the complete
  transparent ledger of every db.lessons row: sortable columns, search over
  titles/target vocab/grammar, source/status/archived filters, NEW chips +
  scroll-into-view for just-saved lessons, row actions.
- `src/components/learn/network/LessonActionsPopover.tsx` (454) — the lifecycle
  surface on every node/row: Start/Resume, Replay (history-preserving), Reset
  Progress (audit-logged), inline difficulty segmented control, Connections
  (upstream/downstream jumps), Archive (soft, restorable), Delete (user-only).
- `src/lib/lessons/lifecycle.ts` (315) — the lib behind it:
  getFirstIncompleteBlockId, lessonConnections, replayLesson, resetLessonProgress,
  deleteLesson, archiveLesson/unarchive, completion math, NEW-highlight helper.
- `src/components/learn/AiCopilotDrawer.tsx` (158) — compact 480px slide-over:
  tabs Copilot · Studio · Clinic · Curriculum · Import; the Copilot tab mounts
  Stream 1's embedded `BridgeCopilotPanel`; mount-gated for zero-cost closed
  state; Escape/backdrop close; body scroll lock.

## Tests
`tests/lesson-lifecycle.test.ts` + `tests/learn-explorer.test.ts` (45 graph/
ledger model tests) — replay keeps attempts, reset audits, delete removes
edges, status/edge/badge/filter mappings. All green in the final 389/389 run.
Live-browser proof: see `v5-ws7-verification.md` steps 5–10.
