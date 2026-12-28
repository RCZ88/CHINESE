# Stream A — AI Request Interpreter & Learning Planner — Work Record

Task ID: STREAM-A (HANZI LAB V4 parallel upgrade)
Project root: /home/z/my-project/work/hanzi-lab
Status: COMPLETE — all owned files tsc-clean, 100/100 mandated tests green.

## Files created (owned by Stream A)

1. **src/lib/planner/classify.ts** — 100% offline heuristic interpreter.
   - `interpretRequest(text, opts) → InterpretationResult` (validated through
     interpretationResultSchema before return; honest safe-degrade fallback).
   - `detectZhWords(text)` — Chinese-run extraction: segmentit when warm, else
     CJK runs chunked bigram-style (naiveSplit fallback semantics); function
     characters filtered, grammar particles tracked separately.
   - All 17 TUTOR_INTENTS with bilingual keyword triggers, evaluated in a
     strict priority order (source → translation → comparison → correction →
     mixed-language → pronunciation → continuation → curriculum-plan →
     conversation → quick-practice → targeted-revision → chapter → masterclass
     → single-lesson → grammar → vocab → general-question).
   - All 10 TEACHING_MODES detected from signals (source-based, pronunciation,
     comparison, conversation, writing-clinic, masterclass, technical,
     practical-examples, concise, auto); learner-selected mode overrides.
   - Depth/destination defaults per intent (see rules table in the final report).
   - chapterOutline skeletons built from segmented vocab chunks (≤6/section) +
     detected grammar structures; always schema-valid (min 2, max 12).
   - avoidReteaching from opts.knownVocab (≤60); continuationOf = most recent
     lesson id; targetVocab word-only or via opts.lookupWord resolver;
     topicKeys = zh words + grammar particles + English topic terms; confidence
     honest (low on ambiguous fallbacks); signals + openQuestions arrays.

2. **src/lib/planner/prompts.ts**
   - `compileInterpretationPrompt(request, packet?)` — taxonomy docs, plan
     contract as compact JSON example, contextPacketLines (reused from
     aibridge/tasks), raw request block.
   - `compileTutorLessonPrompt(plan, ctx)` — honors depth/teachingMode/
     destination/avoidReteaching/presentationHints/prefs. Lesson-family depths
     (lesson/multi-lesson/chapter + masterclass intent) embed the LessonV2
     contract summary (root fields, nested sections ≤3, V2 block kinds grouped
     into 6 categories + legacy V1 kinds; chapter → "FIRST child lesson NOW"
     with the outline listed; masterclass → 4-8 section deep-dive contract).
     Explanation/quick-answer/activity depths request a TutorAnswer JSON.
   - `tutorAnswerSchema` + `parseTutorAnswer()` — 9 block kinds (word-definition,
     grammar-rule, synonym-comparison, common-mistakes, examples,
     micro-exercise, knowledge-link + translation-suggestion, correction).
     Field shapes deliberately aligned with Stream F's rendering contract
     (components/tutor/answer.ts) so validation and rendering agree — F's
     header states validation authority is Stream A's schema. Root-level
     `naturalMandarinSuggestions` + `corrections` kept per mandate (mandatory
     in the prompt for translation/mixed-language intents).
   - `v2BlockKindCatalog()` — V2_BLOCK_KINDS grouped by category (own map; B's
     registry.ts did not exist at time of writing).

3. **src/lib/planner/index.ts** — public surface + `planForRequest(request,
   opts)`: builds the tutor context packet (buildTutorPlanPacket), reads recent
   lessons (continuity), prefetches dictionary entries for detected words,
   returns `{...interpretation, interpretation, prompt, estimatedTokens}` (a
   superset so both `out.interpretation` and `out.plan` access styles work —
   Stream F's page uses the spread form). Also re-exports the taxonomy
   constants (TEACHING_MODES, TUTOR_INTENTS, PLAN_DEPTHS, …) for other streams.

4. **src/app/api/ai/interpret/route.ts** — Mode B. POST {request, teachingMode?,
   contextPacket?, plan?, prefs?, sourceText?, spendCapUsd?, model?}.
   - plan given → parseTutorPlan (400 + issues on invalid) → teaching prompt →
     provider → depth-aware validation (LessonV2 for lesson-family,
     TutorAnswer otherwise) → one repair retry fed the ACTUAL Zod issues →
     `{artifact, usage, transport}` (422 after failed repair).
   - no plan → interpretation prompt → parseTutorPlan → repair retry →
     `{plan, usage, transport}`.
   - Same plumbing as ai/generate: OPENAI_API_KEY|HANZI_LAB_AI_KEY, base URL,
     model, in-memory $2.5/1M-token monthly spend cap, 503 no-key honest,
     429 cap, 502 provider/network, response shapes mirrored.

## Files modified (append-only)

5. **src/lib/aibridge/types.ts** — `'tutor-plan'` added to AiTaskType union;
   `'tutorPlans'` added to UndoOp delete-row table union (needed for the apply
   undo op); `PLANNER_TASKS` const exported.
6. **src/lib/aibridge/tasks.ts** — TASK_SCHEMAS['tutor-plan'] = tutorPlanSchema
   (as `tutorPlanTaskSchema`); jsonContractFor case (full TutorPlan JSON
   contract); compileBridgePrompt branch embedding the RAW LEARNER REQUEST;
   diffForTask case (zero deletions); `TUTOR_PLAN_INTENT` label;
   `applyTutorPlan()` — persists TutorPlanRow (status 'interpreted') +
   undoable AiActionBatch (delete-row tutorPlans inverse), lazy db/audit
   imports so the server route never instantiates Dexie;
   `applyTutorPlanChangeset(id)` — staged-changeset wiring drop-in.
7. **src/lib/aibridge/packets.ts** — `buildTutorPlanPacket(request, opts)`:
   knownVocab/weakItems/masteredGrammar + recent lesson titles (reuses the
   file's bounded helpers) + request focus line.
8. **src/app/api/ai/task/route.ts** — one-line INTENTS entry for 'tutor-plan'
   (without it Mode B POST /api/ai/task would 400 the task; cannot break
   existing tasks — pure additive map line).

## Tests

**tests/planner.test.ts** — 55 behavioral tests: one per each of the 17 intents
(+ particle-as-grammar, code-fence source, honest continue-without-history),
mixed-language vs question-about disambiguation (2), teaching-mode detection +
override (4), avoidReteaching + targetVocab resolver (3), parseTutorPlan
failure messages + 17-intent validity sweep (3), interpretation/teaching
prompt compilers (6), TutorAnswer contract (5), tutor-plan aibridge task
registration/validation/apply roundtrip (6), planForRequest db-backed flows
(4), detectZhWords fallback (2).

## Results

- `npx tsc --noEmit`: ZERO errors in Stream A files. Remaining errors are in
  other streams' in-progress files (see report).
- `npx vitest run tests/planner.test.ts tests/aibridge-tasks.test.ts
  tests/aibridge.guardrails.test.ts`: **100/100 passed** (55 + 37 + 8).
- Full suite at time of writing: 434 passed; only tests/tutor-ui.test.ts
  fails (Stream F mid-edit: imports parseTutorAnswerFallback/
  tutorAnswerUiSchema from their own answer.ts which currently lacks those
  exports — not caused by Stream A).

## Contract gaps / integration notes for the lead

1. **bridge.ts applyChangeset/undoBatch (lead-owned)**: the generic approve
   flow has no `tutor-plan` case (falls through → empty batch, nothing
   persisted) and undoBatch has no `tutorPlans` delete branch. Use my
   `applyTutorPlanChangeset(id)` in the switch, and add
   `else if (op.table === 'tutorPlans') await db.tutorPlans.delete(op.id);`
   to undoBatch (UndoOp union already extended).
2. **TutorAnswer block shapes** were unspecified by the contract; I aligned
   them with Stream F's answer.ts rendering mirror (F's file says validation
   authority = Stream A). If F's shapes change again, prompts.ts + the
   contract text must move together.
3. **planForRequest** returns an InterpretationResult superset
   ({plan, confidence, signals, …, interpretation, prompt}) so Stream F's
   `out.plan` usage compiles; documented in index.ts.
4. **BridgeDrawer task list** (components/aibridge/BridgeDrawer.tsx) may want
   a `tutor-plan` entry in its task picker for Mode A parity (UI, not owned
   by A).
5. compileInterpretationPrompt's packet param is optional (defaults to
   {version: 2}) because Stream F's page passes a possibly-undefined packet.
