# V4 Stream F — Tutor UI (front door) — lead-completed

**Status: complete.** The stream agent hit its context deadline mid-run with
~3,700 lines already written; the lead architect finished the integration and
verified the full suite.

## Delivered

- `src/app/(app)/tutor/page.tsx` — the Tutor workspace: ask-anything input
  (Cmd/Ctrl+Enter), teaching-mode chips (Auto + 9 modes), example prompts,
  offline interpretation card with adjustment controls (intent/depth/
  destination overrides + re-interpretation), left rail of recent requests
  (useLiveQuery over db.tutorPlans, restore-on-click, status transitions
  interpreted -> answered / saved-lesson / saved-note / saved-practice /
  discarded), provider-availability states mirroring AiStudio exactly.
- `src/components/tutor/InterpretationCard.tsx` — transparent reading display
  (intent label, depth, destination, topic chips, confidence, signals).
- `src/components/tutor/PlanActions.tsx` — per-depth actions: Mode A
  (Copy Complete Prompt + paste-back pane with friendly issue hints),
  Mode B (Ask the AI -> /api/ai/interpret; 503/429/502/network states with
  honest fallbacks), practice launch, studio prefill (/learn?prefill=),
  chapter outline view with honest queued state.
- `src/components/tutor/TutorInlineRenderer.tsx` — inline rendering of
  TutorAnswers: prose lead, word-definition, grammar-rule, synonym-comparison,
  common-mistakes, examples, self-check micro-exercise, knowledge links,
  natural-Mandarin suggestions + corrections (code-switching rescue).
- `src/components/tutor/logic.ts` — routing/persistence/parsing spine:
  routeForPlan, buildPrefillPayload, tutorAnswerToLesson (explanation ->
  V1-valid lesson artifact), parseTutorPasteBack (fenced/prose JSON
  extraction), save/update status helpers, ModeBError contract (added by the
  lead during completion).
- `tests/tutor-ui.test.ts` — 37 tests: routing, prefill shape, paste-back
  parity, plan-row lifecycle, answer->lesson conversion, knowledge-word
  extraction.

## Lead completion notes

- Added the ModeBError type (kind: no-key | spend-cap | provider | network |
  invalid | other, message, issues) that the page and PlanActions import.
- Gave the 503 no-key branch its honest user-facing message pointing at Mode A.
- Verified with the full suite: 526/526 green, tsc 0 errors.
