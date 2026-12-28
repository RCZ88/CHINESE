# HANZI LAB — v4.0 Intelligent Learning Environment & Adaptive AI Tutor — Engineering Report

Date: 2026-12-28 · Lead-architect integration pass over a 9-stream multi-agent swarm
(wave 0: lead contracts; wave 1: streams A/B/C/D/E/F/G in parallel on disjoint
directories; wave 2: streams H/I + lead fixes; lead integration throughout).

**Final gates: `tsc --noEmit` 0 errors · vitest 526/526 across 29 files ·
`next build` 29/29 routes · live-server smoke: 14 pages HTTP 200, honest
no-key provider responses. Per-stream work records in `reports/v4/`.**

---

## 0. What this upgrade is

The product principle, implemented end-to-end:

> **The AI decides what to teach, why, how to explain it and how to organize it.
> HANZI LAB provides the reliable data, interactive rendering, curriculum
> storage, learner tracking and continuity.**

v3 treated nearly every request as a lesson-generation command with one fixed
block format. v4 adds: a typed **request interpreter and learning planner**
(the AI understands first, then teaches); a **versioned, composable
content system** (LessonV2: sections + 27 new block kinds, all allowlisted
rendering); a **persistent curriculum hierarchy + knowledge graph** (path →
track → chapter → section → lesson with typed relationships); **interconnected
knowledge** (character/word/grammar inspectors with graph traversal);
**continuity** (completion summaries, itemized context packets, precise
continuation); **targeted practice** independent of the curriculum path; and
the elimination of every defect class documented in the v2 UI audit
(silent failures / fake-pending states).

All 24 existing Dexie tables, event-sourced learner state, FSRS-6 scheduling,
offline dictionary packs, the three AI-bridge modes and every V1 lesson are
preserved — **all v4 migrations are additive** (schema v8).

## 1. Audit (§1 of the mission) — what existed, what was broken

Code-path audit (lead + Explore agent) established: pipeline
`request → aibridge task compile → (Mode A copy / Mode B /api/ai/task / Mode C
MCP staging) → Zod validation → single save path → block registry render →
gradeExercise → attempts → applyAttemptEvidence/FSRS` was sound in shape but
closed-ended: 11 block kinds, one prompt shape, intent = "lesson". Known-defect
backlog (`reports/audit-uiux.md`): 2 HIGH, 18 MEDIUM, 19 LOW silent-failure /
stuck-state defects. Architectural blockers for the mission: no intent
taxonomy; lessons had no sections, no relationships, no knowledge-graph
storage; context packets carried aggregates, not itemized knowledge; no
targeted-practice subsystem; `SessionRow`/`ModulesPanel` dead code paths.

**Preserved as-is:** the aibridge staged-changeset/undo machinery, catalogue
+ dedupe, FSRS engine, segmentation, handwriting recognizers (incl. the
Y-up/Y-down fix), tone-pair drills, offline data packs, backup pipeline.

## 2. Contracts first (lead-architect wave 0)

Before any stream wrote code, the lead wrote and owned the shared spine:

- **`src/lib/domain/types.ts`** — V4 rows: `KnowledgeEntityRef`,
  `LessonRelationRow` (10 relation types), `KnowledgeEdgeRow`,
  `CurriculumNodeRow` (path/track/chapter/section), `LessonCompletionSummaryRow`,
  `TutorPlanRow`, `PracticeSessionRow`, `TutorPreferences` (on `AppSettings.tutor`),
  `LessonSectionNode` (+ `sections`/`sectionId` on `LessonRow`).
- **`src/lib/db/db.ts` v8** — six additive tables (`curriculumNodes`,
  `lessonRelations`, `knowledgeEdges`, `tutorPlans`, `completionSummaries`,
  `practiceSessions`) + one index (`lessons.sectionId`). No data moves; v1–v7
  rows untouched.
- **`src/lib/planner/types.ts`** — the TutorPlan contract: 17 intents
  (`TUTOR_INTENTS`), 10 teaching modes, 6 plan depths, presentation hints over
  the V2 block registry, practice specs, chapter outlines, curriculum
  destination, prerequisite/continuation/avoidReteaching lists; Zod-validated
  with `parseTutorPlan` + `interpretationResultSchema`.
- **`src/lib/lessons/v2/schema.ts`** — LessonV2: 27 new block schemas across
  six categories (explanatory, structured analysis, reading, visual/interactive,
  multimodal; practice reuses V1 exercise blocks), nested `LessonSectionV2`
  (≤ 3 levels), `lessonV2Schema` artifact contract, semantic validation
  (span bounds, token slices, edge node references, permutation answers,
  duplicate ids, depth), and the compatibility adapter: `toLessonRow` stores
  BOTH `sections` and a flattened `blocks` array so every V1 consumer keeps
  working.
- **`docs/V4_ARCHITECTURE.md`** — ownership map + engineering rules every
  stream built against (hard file boundaries, zod v4 style, no fire-and-forget
  async, honest states, V1 compatibility, test gates).

## 3. Stream A — AI request interpreter & learning planner

`src/lib/planner/` (classify.ts, prompts.ts, index.ts) +
`POST /api/ai/interpret` + the `tutor-plan` aibridge task (Mode A/B/C parity,
staged + undoable, lazy Dexie imports so server routes stay clean).

- **Offline heuristic interpreter** — 17-intent priority-ordered rule engine
  (English + Chinese triggers), segmentation-backed Chinese-run extraction
  (segmentit when warm, naive-bigram fallback), teaching-mode signals, honest
  confidence/signals/openQuestions, plan re-validated through the Zod schema
  with a safe-degrade fallback (never throws). A narrow question is never a
  lesson; a study command with embedded Chinese is a topic, not code-switching.
- **Prompt compilers** — `compileInterpretationPrompt` (taxonomy + TutorPlan
  JSON contract + learner context), `compileTutorLessonPrompt` (honors depth /
  mode / destination / avoidReteaching / presentationHints / preferences;
  embeds the LessonV2 contract for lesson depths; mandates natural-Mandarin
  suggestions + corrections for translation/mixed-language), plus
  `tutorAnswerSchema`/`parseTutorAnswer` for inline answers.
- **Mode B** — same provider plumbing as `/api/ai/generate` (env, base URL,
  model, in-memory monthly spend cap, one JSON-repair retry fed actual Zod
  issues), depth-aware validation (LessonV2/TutorAnswer), honest 503/429/502.
- 55 tests; existing aibridge suites stay green (task registry appended,
  nothing removed).

**Lead fixes after Stream I's regression findings** (documented then fixed):
`teach me to say X` now reads as translation (inline answer, not a forced
lesson); the 数量+种+noun pattern is detected; plural "comparisons"/"and
examples" mode signals fire; English-only chapter topics now plan a 3-entry
understand → apply → produce outline instead of the schema-minimum 2.

## 4. Stream B — flexible content renderer & registry

`src/lib/lessons/v2/registry.ts` (kind → category/label/prompt-facing
description — the registry the prompt compiler and renderer share) +
`src/components/learn/blocks/v2/` (27 components + dispatcher + shell) +
`src/components/learn/sections/SectionRenderer.tsx`.

Highlights: `synonym-comparison` (flagship side-by-side: POS/core/syntax/
contexts/examples + rule-of-thumb), `separable-verb` (✅ vs ❌ patterns),
`sentence-tree` (pure-CSS rails), `draggable-order` (click/drag/keyboard token
ordering with self-check reveal), `tabbed-explanation` (nested blocks, depth
guarded), `char-sequence-demo` (multi-character stroke gallery with stepped
reveal — multi-character lessons are first-class), `tone-contour` (SVG tone
curves 0–5 + tap-to-pin), `expandable-comparison`, `flow-diagram`/`timeline`/
`concept-map` (structured CSS layouts), `comprehension-questions` (client
grading + explanation reveal), `reference-audio` (SpeakerButton),
`handwriting-exercise` (stroke plate + `/handwriting?char=` deep link). The
dispatcher sends V1 kinds to the existing BlockRenderer unchanged and
unknown kinds to the red out-of-sync card. 22 tests including V1
non-regression proof.

## 5. Stream C — knowledge graph, lesson relations & curriculum hierarchy

`src/lib/knowledge/` (relations, graph, inspect) + `src/lib/curriculum/`
(hierarchy, index-builder, chapter-jobs).

- **Relations** — 13-relation typed registry with from/to type validation,
  idempotent edge CRUD, `linkLessonContent` deriving system edges from every
  stored lesson (teaches word/grammar, word decomposes-into characters).
- **Graph** — bidirectional `neighbors`, `appearancesOf` (lessons + notes +
  passages + vocab groups + attempts, bounded with an honest
  `lessonScanSkipped` flag above the 500-lesson scan bound), `graphSnapshot`
  BFS, `relatedVocabulary` (constellation + shared-character learner words).
- **Inspectors** — `wordInspection` (dictionary + examples + per-dimension
  learner state + review tracks + mistakes + appearances + related +
  enrichments), `charInspection`, `grammarInspection` (id/pattern/fuzzy match,
  teaching lessons, prerequisites, worked examples). Graph traversal runs on
  stable DB ids, never ad-hoc lesson-JSON scans (bounded scan only as a
  derived fallback).
- **Hierarchy** — idempotent `ensureDefaultPaths` (path ← catalogue tracks ←
  adopted chapters — chapter nodes KEEP their catalogue ids so existing
  `chapterId` references stay valid), `attachLesson`, `addSection`, cycle-safe
  `moveNode`, `createChapterInTrack` (writes both the node and a
  `CurriculumChapterRow` mirror so untouched catalogue code keeps working),
  `curriculumTree` with per-node completion.
- **Curriculum index** — `buildCurriculumIndex` (compact ≤ 120-lesson AI
  view: ids, titles, objectives, vocab, grammar, completion) +
  `retrievalFor` (relevance-ranked continuation candidates).
- **Chapter jobs** — resumable `startChapterJob`/`generateNextChild`/
  `resumeChapterJob` persisted in `db.meta`; each outline entry becomes ONE
  deterministic offline lesson (dictionary-enriched vocab, examples, formula,
  cloze/mcq/sentence-order, recap), validated, stored with a fresh id,
  linked into the graph, generation history recorded. **Never merges lessons.**
  56 tests including resume-after-partial and the never-merge invariant.

## 6. Stream D — continuity & learner context v2

`src/lib/learner/summary.ts` + `src/lib/context/packet-v2.ts` +
`TutorPrefsTab` + the backup-pipeline v2 (format version 2, additive).

- **Completion summaries** — concepts/words/structures, per-dimension stats,
  errors, unresolved, deterministic next-step recommendations and a 2–3
  sentence narrative; upserted per lesson; `completionSummariesFor` does
  vocab/topic-filtered retrieval for packets.
- **Context packet v2** — itemized known vocab (word + meaning + state),
  weak items, recent mistakes with expected answers, mastered grammar,
  11-dimension counts, recent lessons JOINED with their summaries, curriculum
  index, tutor preferences. **Every collection is `| 'missing'`** — an empty
  collection is reported as missing, never fabricated; an aggregate count is
  never treated as proof. Token-budgeted `packetLines` for prompt embedding.
- **Preferences** — full TutorPreferences editor (explanation language,
  zh:en ratio, pinyin visibility, char breakdown, vocab density, difficulty,
  example domain, depth, pronunciation emphasis, response length,
  modalities), honest save feedback.
- **Backup v2** — the 6 new tables + lesson `sections` round-trip; imports
  stay idempotent (get→put) and tolerate v1 archives. 15 tests.

## 7. Stream E — UI-defect elimination

The v2 audit's 39 findings were re-verified against the tree: the prior wave-2
hardening had already implemented the audit's recoveries (verified
file-by-file). Stream E closed the remaining gaps: the sticky review dock now
renders Retry/Skip when the exercise errors (HIGH #1 reachable even when the
error card is scrolled away), `finishEligible` allows finishing exams with
blanks per the stated contract (HIGH-adjacent), free-writing Submit gates on
`minChars`, and a new shared **`useAsyncAction``** hook (single-flight,
busy/error/reset, never swallows rejections) adopted where it simplifies
multi-state actions. All gating predicates extracted as pure, tested
functions. 16 tests.

## 8. Stream F — the Tutor (front door)

`/tutor` — ask anything. Offline interpretation appears instantly with full
transparency (intent, depth, destination, topic chips, confidence, signals,
open questions) and adjustment controls; then the right surface per depth:
**quick-answer/explanation** → Mode A copy-prompt + paste-back parsing
(prose-wrapped JSON handled) + Mode B (POST /api/ai/interpret; honest
no-key/spend-cap/provider/network states exactly mirroring AiStudio), rendered
inline via `TutorInlineRenderer` (word-definition, grammar-rule,
synonym-comparison, common-mistakes, examples, self-check micro-exercise,
knowledge links, natural-Mandarin suggestions + corrections for
translation/mixed-language requests) with **save-as** note / knowledge /
lesson (V1-compatible artifact via the shared save path) and turn-into-lesson
(prefill `/learn`); **activity** → `/practice` deep link; **lesson** → studio
prefill; **chapter** → outline review + honest queued state. Every exchange
persists to `db.tutorPlans` with status transitions; a recent-requests rail
restores exchanges. Mixed-language requests get the code-switching rescue
flow — never penalized.

*(The Stream F agent hit its context deadline mid-run; the lead finished the
integration — the missing `ModeBError` contract type and the API no-key
message — and verified its 37 tests green.)*

## 9. Stream G — targeted practice

`src/lib/practice/` (builder + session) + `/practice` + runner/summary
components. Nine kinds — weak-vocab (livelock-safe rotating builders: meaning
MCQ → pinyin cloze → translation → sentence-order from real examples),
mistakes (rebuilds the exercise kind that failed, from `attempt.kind`),
tones (confusion-matrix-driven tone-discrimination MCQs with retone-syllable
distractors + sandhi), grammar (near-miss-matched grammar-correction else
formula MCQ), listening (Tatoeba examples), reading (passage comprehension
with cross-passage distractors), production (free-writing with sample
answers), handwriting (due handwriting-track cards), mixed-review
(interleaved). Every queue item carries its concept key; results append to a
`PracticeSessionRow` AND apply learner evidence via `applyAttemptEvidence`
(FSRS cards deliberately not rated — practice ≠ review; the attempt row is
the durable evidence). Deep links `?kind=&keys=&lessonId=` power
practise-this actions everywhere. 32 tests. **The lead fixed the one flaky
test** (same-millisecond ULID primary-key order flipping the exercise
rotation — deterministic tie-break in the builder + ladder-precise
assertions; 24 consecutive green runs).

## 10. Stream H — inspectors & multimodal wiring

`GrammarInspector` (pattern/prerequisites/related patterns/worked examples +
practise-this → `/practice?kind=grammar`), wired into the dictionary via the
existing `DockedInspector` (`?grammar=` deep link, navigation-stack
integrated). `WordInspector` gained Appearances + Practise-this (tracked
items only, honest note otherwise) + related-vocabulary chips;
`CharDetailCore` gained write-practice and appearances. `/speaking` accepts
`?chars=` multi-character sequences; `/handwriting` accepts `?char=`;
the tone/char-sequence V2 blocks link to the speaking studio. 18 tests.

## 11. Lead integration pass

Shell nav + command palette entries for Tutor and Practice; settings "AI
Tutor" tab wired; the lesson runner renders V2 sections through
`SectionRenderer` (V1 flat stream untouched for legacy rows); `SectionRenderer`
wires `onOpenEntity` to stable deep links; the ONE save path
(`saveLessonArtifact`) and the studios' live validation are version-aware
(V1 or V2 artifact — V2 normalized through `toLessonRow`, flattened blocks
preserve every legacy consumer); the aibridge `lesson-v2` task (registry
schema, generation spec `buildGenerationSpecV2`, prompt, diff, DO-NOT-RETEACH
wiring, Mode-B route) with the AiStudio "Lesson V2" selector + `/learn`
prefill parity; `bridge.ts` applies/undoes `tutor-plan` changesets; MCP guard
parity maintained.

## 12. Testing, safety & migration — actual results

- **526 tests / 29 files, all green** (`npx vitest run`), including the 258
  pre-existing v3 tests (zero regressions) and the new suites: planner 55,
  lesson-v2 22, knowledge 20, hierarchy 16, context-v2 15, ui-defects 16,
  tutor-ui 37, practice 32, inspectors 18, scenarios 37.
- **`tests/scenarios.test.ts`** drives the mission's §10 requests end-to-end:
  all 12 scenarios (另 explanation, 当前 vs 目前, 方法/方式/办法 + 种-pattern,
  想到 masterclass, mistake-verbs, about-to-go-home, 到 vs 至, source
  analysis → 3 separate chapter lessons, continue-previous, comparisons-and-
  examples, multiple-lessons → chapter, mixed-language 我弄错他了 rescue) plus
  the §11 invariants: small questions stay inline (no permanent lesson, no
  studio prefill); broad requests never collapse into one lesson (one row per
  outline entry); completion-summary continuity flows into packets;
  empty-db honesty ('missing', never fabricated); TutorAnswer paste-back
  parity (fenced+prose ≡ raw); explanation→lesson conversion validates
  against V1.
- **`tsc --noEmit` 0 errors** (strict) · **`next build` 29 routes** (from 26:
  +/tutor, +/practice, +/api/ai/interpret) · live-server smoke: 14 pages
  HTTP 200, `/api/ai/interpret` returns the honest no-key 503-class response
  with Mode-A guidance, provider registry honest.
- **Migrations**: Dexie v1→v8 chain preserved; v8 additive-only; V1 lessons
  validate today (tested); V2 rows carry both sections and flattened blocks;
  backup format v2 imports v1 archives; no model-generated markup executes —
  every artifact passes a Zod schema and renders through the allowlisted
  component registry.

## 13. Honest limitations (do not over-claim)

- **Provider-dependent features**: everything Mode B (`/api/ai/interpret`,
  `/api/ai/generate`, `/api/ai/task`) requires an `OPENAI_API_KEY` /
  `HANZI_LAB_AI_KEY`; with no key every surface degrades honestly to Mode A
  (copy prompt → paste back). No key existed in this environment, so Mode B
  paths are unit/route-tested but not live-verified against a real provider.
- The offline interpreter is heuristic — it plans sensibly and reports
  confidence honestly, but a provider interpretation (or the learner's own
  adjustment controls) will outperform it on ambiguous requests.
- Chapter jobs generate deterministic offline lessons (catalogue-grade);
  provider-grade chapter content follows the same job skeleton through the
  `lesson-v2` task when a key is configured.
- Pen-pressure, real-handwriting long-term accuracy and ASR remain bounded by
  the v1–v3 reports' hardware caveats.
- `ModulesPanel`/`precluster` (orphaned v2 code) remains unmounted by design —
  the v4 hierarchy supersedes it.
- Live-browser screenshots this round are SSR-level (HTTP 200 + rendered HTML
  content checks); the v3 evidence gallery in `reports/evidence/` remains the
  visual baseline for unchanged screens.

## 14. Feature → implementation map (what is REAL)

| Mission § | Requirement | Where |
|---|---|---|
| 1 | Audit + architecture | §1–2 above, docs/V4_ARCHITECTURE.md |
| 2 | Request interpreter + planner | lib/planner + /api/ai/interpret + tutor-plan task |
| 3 | Flexible content system | lessons/v2 (schema+registry+genspec-v2) + 27 renderers + SectionRenderer + version-aware save/studio |
| 4 | Curriculum hierarchy + relations | lib/curriculum/hierarchy + relations + chapter-jobs + curriculum index |
| 5 | Interconnected knowledge base | lib/knowledge graph/inspect + GrammarInspector + WordInspector/CharDetail extensions |
| 6 | AI-designed sequencing | planner depth/continuation/avoidReteaching + DO-NOT-RETEACH prompt wiring + chapter outlines |
| 7 | Continuity + learner context | summary.ts + packet-v2 (itemized, 'missing' honesty) + tutorPlans persistence |
| 8 | Customization | TutorPreferences (settings tab) + prompt honors |
| 9 | Multimodal | char-sequence-demo, tone-contour, ?chars= speaking links, ?char= handwriting, practise-this everywhere |
| 10 | Request scenarios | tests/scenarios.test.ts (12/12 + invariants) |
| 11 | Testing/safety/migration | §12 above |
| 12 | Workstreams + reporting | this report + reports/v4/* |

**~23,300 new lines across 61 new files; 9 subagent streams + lead; 526/526
green; 0 tsc errors; production build passing.**
