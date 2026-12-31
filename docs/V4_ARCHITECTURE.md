# HANZI LAB V4 — Intelligent Learning Environment — Architecture & Workstream Spec

Lead architect writes and owns: `src/lib/domain/types.ts` (V4 additions), `src/lib/db/db.ts` (v8),
`src/lib/planner/types.ts`, `src/lib/lessons/v2/schema.ts`, this doc, and the final integration pass.
**Workstreams must not modify files owned by another stream** (see ownership table).

## Product principle

**The AI decides what to teach, why, how to explain it, how to organize it. HANZI LAB provides
reliable data, typed contracts, interactive rendering, curriculum storage, learner tracking and
continuity.** The AI is NOT a fixed-JSON-lesson generator: a question gets an interactive answer;
a broad request becomes a chapter of separate lessons; mastered material is deepened, not retaught.

## Existing foundation (do not rebuild)

Next.js 16.5.3 + React 19 + Dexie v4 (24 tables, schema v8 now) + Zod 4.6.7 + ts-fsrs + segmentit
+ pinyin-pro + hanzi-writer + offline CC-CEDICT/HSK/Tatoeba packs. Event-sourced learner state,
11 proficiency dimensions, 4 FSRS tracks, AI bridge with 3 modes (A zero-key prompt copy, B
`/api/ai/task` provider, C MCP staged), curriculum catalogue with duplicate detection. Existing
engineering reports live in `reports/` and the repo root — read `reports/audit-uiux.md` for the
known-defect list (39 items) being fixed by stream E.

## New contracts (already written — import, never re-declare)

1. **`src/lib/planner/types.ts`** — `TUTOR_INTENTS` (17 intents), `TEACHING_MODES` (10),
   `PLAN_DEPTHS` (6), `PRESENTATION_BLOCK_KINDS`, `PRACTICE_MODALITIES`, `tutorPlanSchema`
   (`TutorPlan`), `interpretationResultSchema` (`InterpretationResult`), `parseTutorPlan()`.
2. **`src/lib/lessons/v2/schema.ts`** — `LESSON_V2_SCHEMA_VERSION = 2`, 27 new block schemas
   (`v2NewBlockSchemas`), `V2_BLOCK_KINDS`, `v2SimpleBlockSchema`, `v2BlockSchema` (all V1 kinds +
   new kinds), `lessonSectionV2Schema` (`LessonSectionV2`, nested ≤ 3), `lessonV2Schema`
   (`LessonV2` artifact), `flattenSections`, `sectionDepth`, `toLessonRow`, `upgradeLessonV1ToSections`,
   `isV2Lesson`, `semanticValidateV2`, `validateLessonV2Artifact`, `SentenceTreeNode`.
3. **DB v8 tables** (all additive): `curriculumNodes`, `lessonRelations`, `knowledgeEdges`,
   `tutorPlans`, `completionSummaries` (pk `lessonId`), `practiceSessions`; `lessons` gained a
   `sectionId` index; `LessonRow` gained optional `sections?: LessonSectionNode[]` + `sectionId?`.
4. **Domain types** (types.ts): `KnowledgeEntityRef`, `LessonRelationType` (+Row),
   `KnowledgeEdgeRow`, `CurriculumNodeRow`, `LessonCompletionSummaryRow`, `TutorPlanRow`,
   `PracticeKind`, `PracticeSessionRow`, `TutorPreferences` (stored at `AppSettings.tutor`),
   `LessonSectionNode`.

## Ownership map (hard boundaries)

| Stream | Files owned (create/modify) |
|---|---|
| A — Planner | `src/lib/planner/classify.ts`, `src/lib/planner/prompts.ts`, `src/lib/planner/index.ts`, `src/app/api/ai/interpret/route.ts`, append `tutor-plan` task to `src/lib/aibridge/tasks.ts` + its packet builder to `src/lib/aibridge/packets.ts` (append-only edits), `tests/planner.test.ts` |
| B — V2 renderer | `src/lib/lessons/v2/registry.ts`, `src/components/learn/sections/*`, `src/components/learn/blocks/v2/*`, `tests/lesson-v2.test.ts` |
| C — Knowledge & curriculum | `src/lib/knowledge/relations.ts`, `src/lib/knowledge/graph.ts`, `src/lib/knowledge/inspect.ts`, `src/lib/curriculum/hierarchy.ts`, `src/lib/curriculum/index-builder.ts`, `src/lib/curriculum/chapter-jobs.ts`, `tests/knowledge.test.ts`, `tests/hierarchy.test.ts` |
| D — Context & prefs | `src/lib/learner/summary.ts`, `src/lib/context/packet-v2.ts`, `src/components/settings/TutorPrefsTab.tsx`, extend `src/lib/context/export.ts` + `import.ts` (backup whitelist for the 6 new tables + sections field), `tests/context-v2.test.ts` |
| E — UI defects | The ~25 existing files listed in `reports/audit-uiux.md` findings 1–15 (error handling only; no feature files) |
| F — Tutor UI | `src/app/(app)/tutor/page.tsx`, `src/components/tutor/*` (new only) |
| G — Practice | `src/lib/practice/*.ts`, `src/app/(app)/practice/page.tsx`, `src/components/practice/*`, `tests/practice.test.ts` |
| H — Inspectors & multimodal (wave 2) | `src/components/inspector/GrammarInspector.tsx`, extend `src/components/inspector/WordInspector.tsx` + `src/components/dictionary/CharDetailCore.tsx` (practise-this + grammar), `src/components/speaking/*` multi-syllable tone drills |
| I — Regression (wave 2) | `tests/scenarios.test.ts` |
| LEAD (me) | domain/types.ts, db.ts, planner/types.ts, lessons/v2/schema.ts, `learn/[id]/page.tsx` V2 wiring, shell nav, settings page tab wiring, AiStudio V2 artifact support, genspec V2 prompt spec, final tsc/vitest/build |

## Non-negotiable engineering rules

1. **TypeScript strict**: `npx tsc --noEmit` must pass with ZERO errors in your stream's files.
   Before claiming done: run `npx tsc --noEmit` and `npx vitest run <your test files>` — both green.
2. **Zod v4** (not v3): `z.record(k, v)` two-arg, `z.ZodType` (not `ZodTypeAny`), discriminated
   unions need literal discriminators. Look at `src/lib/lessons/schema.ts` for house style.
3. **Next.js 16**: client components need `'use client'`. App-router file conventions under
   `src/app/(app)/`. Read an existing page (e.g. `src/app/(app)/review/page.tsx`) before writing one.
4. **Dexie access only via `db` from `@/lib/db/db`**; all writes wrapped in try/catch with honest
   user feedback (see the codebase's `toast` helpers, e.g. `src/components/learn/toast.tsx`).
   NEVER fire-and-forget an async action (`void fn()` without catch) — that's the defect class
   stream E is eliminating.
5. **No AI-generated HTML/JS executes** — every AI artifact passes a Zod schema and renders through
   allowlisted React components only.
6. **V1 compatibility**: never break `lessonSchema` (V1) validation of existing rows; V2 lessons
   store BOTH `sections` and flattened `blocks` (use `toLessonRow`).
7. **Tests**: vitest with `fake-indexeddb` (see `tests/setup.ts` + any existing test for the
   pattern, e.g. `tests/db-v7.test.ts`). Write meaningful behavioral tests, not snapshot noise.
8. **UI style**: warm stone-paper design system (`#F2EDE4` canvas, ivory `#FDFBF7` sheets, cinnabar
   `#B83B32` accents, `.sheet-tactile`, `.frame-double`, `.divider-classical`, `.micro-label`,
   `.zh-example` classes in `globals.css`) — reuse existing CSS contract classes, extend — don't
   redesign. All UI text in English (matches existing app).
9. **Import paths**: use `@/lib/...` alias. Keep files focused; export small, typed surfaces.

## Key behavioral contracts each stream must implement

### Stream A — Request interpreter & planner
- `interpretRequest(text, opts)` → `InterpretationResult` OFFLINE (no provider): heuristic rules —
  detect Chinese runs (segmentation via `@/lib/segmentation/segment` `ensureSegmenter` when
  available, else `naiveSplit`), comparison keywords ("difference between", 区别, vs),
  continuation ("continue", 接着上次), chapter ("multiple lessons", "chapter", 一章), practice
  ("quiz me", 练习), source (long text paste > 300 chars or code-fence), mixed-language (en+zh in
  one sentence attempting usage), teaching-mode signals, etc. Produce a full TutorPlan (defaults
  per intent — e.g. vocab-question ⇒ depth 'explanation', placement 'inline').
- `compileInterpretationPrompt(request, contextPacket)` — Mode A prompt asking the provider to
  return a TutorPlan JSON (embed the taxonomy + plan schema + learner context), and
  `compileTutorLessonPrompt(plan, ...)` — the teaching prompt honoring the plan (depth, mode,
  destination, avoidReteaching, presentationHints, prefs). Include the V2 lesson JSON contract
  when depth ∈ lesson/chapter (point at `V2_BLOCK_KINDS`).
- `POST /api/ai/interpret` — Mode B: same provider plumbing as `/api/ai/task` (env
  `HANZI_LAB_AI_KEY`/`OPENAI_API_KEY`, base URL, model; one JSON-repair retry; 503 no-key honest).
  Validate with `parseTutorPlan`, return `{plan, signals}`.
- Persist interpretations to `db.tutorPlans` (status 'interpreted') — caller updates status later.
- Appending to aibridge `tasks.ts`: add `tutor-plan` task type (schema = tutorPlanSchema) so Mode A
  drawer + MCP can stage it; keep every existing task intact (run existing tests!).

### Stream B — V2 renderer & registry
- `registry.ts`: `BLOCK_V2_REGISTRY: Record<V2BlockKind, { category, label, description }>` —
  category ∈ explanatory | analysis | reading | practice | visual | multimodal. Include every kind
  from `V2_BLOCK_KINDS`. Export `blockCategory(kind)`, `isV2BlockKind(type)`.
- `src/components/learn/blocks/v2/`: one component per NEW kind (27). Styling: use existing CSS
  contract classes; interactive kinds (tabbed, expandable, draggable-order, comprehension) are
  client components with real state; `draggable-order` reuses the token-drag pattern from
  `src/components/learn/blocks/ExerciseRunner.tsx` (sentence-order) but non-graded with
  self-check reveal; `comprehension-questions` graded client-side (correct/incorrect + why,
  call `onResult` callback when provided); `char-sequence-demo` renders a horizontal gallery of
  `CharacterDemo`-style stroke players — reuse `src/components/learn/blocks/CharacterDemo.tsx`
  internals (db.charGraphics + MMAH_TRANSFORM via `@/components/hwshared/CharSvg`); 
  `tone-contour` renders tone-shape glyphs (simple SVG curves per tone 0-5) + per-syllable chips;
  `reference-audio` uses the existing `SpeakerButton` (`@/components/ui/SpeakerButton`);
  `knowledge-link` renders a preview card and calls `onOpenEntity(ref)` prop when provided;
  `handwriting-exercise` embeds `GuidedPractice`-style quiz for one char (reuse
  `@/components/handwriting` internals if straightforward, else link to `/handwriting?char=`);
  `sentence-tree` renders indented labeled tree rows; `segmentation-view`/`annotated-sentence`
  render tokens/spans with the `.hl-frame`/`.hl-slotA/B/C` highlight classes.
- `src/components/learn/sections/SectionRenderer.tsx`: renders `LessonSectionV2[]` (nested ≤ 3) —
  section headers with `.micro-label` + classical divider, then blocks. Delegates each block:
  V1 kinds → existing `BlockRenderer` (import from `../blocks/BlockRenderer`), new kinds → the v2
  component map. Props mirror BlockRenderer's (simplify, storedResult, sourceLessonId,
  onExerciseResult, onCompleteLesson, onOpenEntity).
- Unknown V2 kind → the existing red "registry out of sync" card pattern.

### Stream C — Knowledge graph, relations, curriculum
- `relations.ts`: `KNOWN_EDGE_RELATIONS` registry + `addLessonRelation`, `removeLessonRelation`,
  `relationsOf(lessonId)` (both directions, typed), `linkLessonContent(lessonRow)` — derives
  `teaches`/`uses` edges from a stored lesson's targetVocab + grammarRefs automatically
  (origin 'system'), idempotent (skip existing edge).
- `graph.ts`: `neighbors(entity: KnowledgeEntityRef)` → typed neighborhood (uses knowledgeEdges
  both directions + derives on the fly from lessons' targetVocab/grammarRefs — do a bounded scan
  of db.lessons via `where('chapterId')`/full table only when < 500 rows, else index-based), 
  `appearancesOf(entity)` — which lessons/notes/exercises contain the entity,
  `relatedVocabulary(word)` — character-sharing compounds (reuse `constellationFor` from
  `@/lib/dictionary/dictionary`), `graphSnapshot(entity, depth ≤ 2)` for inspector panels.
- `inspect.ts`: `wordInspection(word)` — merges dictionary entry (lookupWord), examples,
  learner item state + review cards (recognition/recall/pronounce dims), mistake history
  (db.attempts where itemId matches), appearances (lessons + notes), related (graph), saved
  enrichments (aiEnrichments), collocations; `charInspection(char)` — charMeta + charGraphics
  existence + family + appearances + learner state; `grammarInspection(key)` — matching
  GRAMMAR_PATTERNS (from `@/lib/curriculum/pedagogy` — search by pattern/id/name), lessons
  teaching it (grammarRefs scan), prerequisite edges, worked examples from those lessons.
- `hierarchy.ts`: `ensureDefaultPaths()` — idempotent seed: one path "Everyday Mandarin" →
  tracks from existing catalogue (`listTracks()`); adapt existing `curriculumChapters` rows into
  `curriculumNodes` (nodeType 'chapter', origin 'catalogue') lazily; `attachLesson(lessonId,
  {chapterId|sectionId})`; `moveNode/renameNode/addSection/createChapterInTrack`; `curriculumTree()`
  → nested tree with per-node lesson counts + completion (via lessonProgress). NEVER delete
  existing data; adoption is additive.
- `index-builder.ts`: `buildCurriculumIndex()` — the COMPACT index the AI receives: for each
  lesson {id, title, level, chapter, objectives, vocab words, grammarRefs, completed, updatedAt}
  bounded to ~120 lessons (most recent first) + chapter summaries; `retrievalFor(plan)` — given a
  TutorPlan's topicKeys/grammarStructures, pick the relevant lessons (title/vocab/grammar match)
  for continuation and dedupe.
- `chapter-jobs.ts`: `ChapterJob` — plan chapter outline (from TutorPlan.chapterOutline or AI
  later) → create chapter node → generate each child lesson as a SEPARATE stored lesson via
  `buildStaticLesson`-style deterministic assembly OR (provider mode) staged lesson artifacts;
  per-lesson: validate (`validateLesson`), store with fresh uuid, `chapterId` set, distinct ids,
  recordGeneration + knowledge links. `resumeChapterJob(jobId)` — job state persisted in
  db.meta (`chapter-job:<id>`); partial completion allowed; `listChapterJobs()`. Deterministic
  local generation must work OFFLINE (no provider) — reuse catalogue's assembly patterns.

### Stream D — Continuity & preferences
- `summary.ts`: `buildCompletionSummary(lessonId)` → `LessonCompletionSummaryRow` from
  lessonProgress + attempts + lesson row (conceptsIntroduced = objectives + formula/contrast
  block titles; wordsDemonstrated = targetVocab answered correctly in exercises;
  errors from wrong attempts; narrative = 2-3 sentences); `saveCompletionSummary` upserts to
  db.completionSummaries; `completionSummariesFor(keys, limit)` compact retrieval for packets.
- `packet-v2.ts`: `buildTutorContextPacket(request, plan?)` — bounded itemized context: known
  vocab (word + meaning + state) capped 120, weak items 24, recent mistakes 12 (with expected),
  grammar mastered 40, relevant completion summaries (≤ 6, matching topicKeys/vocab),
  curriculum index (≤ 120 lessons via C's buildCurriculumIndex — import from
  `@/lib/curriculum/index-builder`), 11-dimension snapshot (dimensionStateCounts), tutor
  preferences. Mark any missing collection as `'missing'` honestly (never fabricate).
  `packetLines(packet)` — token-budgeted plain-text embedding for prompts.
- `TutorPrefsTab.tsx`: full preference editor (every TutorPreferences field) with honest
  save feedback (try/catch + inline success/error line), values read/write via
  `saveSetting({tutor})`. Match settings-tab styling (see existing StudyTab).
- export.ts/import.ts: add the 6 new tables + `sections` field of lessons to the backup
  whitelist/export; import must be idempotent (get→put) — extend the existing context schema
  (context/schema.ts is lead-approved for D to extend additively with a new optional version bump).

### Stream E — UI defect fixes
Fix every finding in `reports/audit-uiux.md` (39 items, 2 HIGH: review dead-end error state;
ExamRunner stuck grading). Read the audit file FIRST. Use the existing toast/inline-error
patterns. Do not change feature behavior beyond honest error states + recoverability (retry,
dismiss, un-stick). Every fix: try/catch + user-visible feedback + busy/disabled states where
double-click is possible. Also fix the two "Offline & Sync" copy references → real tab names
(Data & Backup). Create a shared `useAsyncAction` hook in `src/components/ui/useAsyncAction.ts`
(owned by E) and use it where it simplifies; do NOT refactor files beyond the finding list.

### Stream F — Tutor UI (`/tutor`)
The front door for every learner request. A single input + teaching-mode chips
(TEACHING_MODES minus 'auto' + "Auto" default) + interpretation transparency.
Flow: user types → `interpretRequest` (A's offline heuristic) instantly shows the read
(intent, depth, destination, topicKeys as chips, signals, confidence) with "Not what I meant?
Adjust" controls (depth override dropdown, destination override, intent override) →
actions by depth:
- quick-answer/explanation: "Get answer" → Mode A (Copy Complete Prompt via A's
  compileInterpretationPrompt → then paste-back pane parsing a TutorAnswer) + Mode B
  (POST /api/ai/interpret then the teaching prompt via /api/ai/generate V2) — render inline via
  your `TutorInlineRenderer` (own presentational components for: short answer text, grammar-rule,
  word-definition, synonym-comparison, common-mistakes, examples list, micro-exercise (simple
  self-check MCQ), knowledge-link chips) — NO full lesson renderer (B owns that).
  Save actions: "Save as note" (createNote from `@/lib/notes/clips`), "Save as knowledge" (vocab
  group add), "Save as lesson" for explanations (wrap content in a V1-compatible lesson artifact
  with core-intuition + examples blocks via a mapping function you own, then saveLessonArtifact
  from `@/lib/lessons/save`), "Turn into full lesson" → `/learn?prefill=...` with topicKeys.
- activity: launch PracticeSession via G's practice lib (link `/practice?kind=...&keys=...`).
- lesson/chapter: prefill `/learn?prefill=` (existing flow) for lessons; chapters route to the
  learn library chapter UI after C's chapter job is enqueued — link with plan summary + status.
Persist every exchange to db.tutorPlans (status transitions) — recent requests list in a
left/side rail (reuse SliceStatus patterns). Handle mixed-language requests (heuristic labels
intent mixed-language): show "natural Mandarin suggestions" section in the inline renderer.
ALSO: the page must work with zero provider key (Mode A) — states degrade honestly like AiStudio.

### Stream G — Targeted practice
- `src/lib/practice/builder.ts`: `buildPractice(kind, opts)` → exercise queue (reuse
  `@/components/review/exercise-data` buildExercise patterns + `@/lib/curriculum/catalogue`
  weakWordPool/targetedReviewLesson internals where possible):
  weak-vocab (learning/dormant learnerItems by dimension), mistakes (recent wrong attempts'
  items), tones (tone-pairs lib wordsForPair/worstConfusions → tone-discrimination MCQs
  "which tone is X?" audio via speakChinese pattern), grammar (mistaken grammar dimensions +
  GRAMMAR_PATTERNS → grammar-correction exercises), mixed-review (interleaved all sources),
  production (free-writing prompts from weak items), listening (examples→listening MCQs),
  reading (passage + comprehension from db.passages or dictionary examples), handwriting
  (handwriting-quiz via hanzi-writer quiz pattern for due handwriting-track cards).
  Each queue item carries `{ key, dimension, exercise }` linking results to concepts.
- Session lifecycle: create PracticeSessionRow on start, append results, complete with
  endedAt + counts; ALSO apply learner evidence via `applyAttemptEvidence` (dimension-appropriate)
  and FSRS where a review card exists (reuse `rateCard`? No — practice records attempts;
  credit via applyAttemptEvidence only, review cards get buried not rated — simpler: leave cards
  untouched, attempts still count as evidence).
- `/practice` page: launcher cards per PracticeKind (counts from live queries: "18 weak words",
  "6 recent mistakes"…), start screen → runner (reuse review runner patterns/components where
  practical — import RatingBar etc. only if it fits; else minimal own runner), summary with
  per-concept outcomes + "these words are still weak — review them" links to inspectors.
  Accept `?kind=&keys=&lessonId=` deep links (origin inspector/tutor/curriculum).

## Final gates (lead runs, streams must self-check before finishing)

`npx tsc --noEmit` 0 errors · `npx vitest run` all green (existing 258+ tests MUST stay green) ·
`next build` succeeds. Honest error handling everywhere — zero new fire-and-forget async paths.
