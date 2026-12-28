# Stream C — Knowledge Graph, Lesson Relations & Curriculum Hierarchy

Task ID: `stream-c` · Project: HANZI LAB V4 (/home/z/my-project/work/hanzi-lab)
Scope: src/lib/knowledge/{relations,graph,inspect}.ts, src/lib/curriculum/{hierarchy,index-builder,chapter-jobs}.ts, tests/{knowledge,hierarchy}.test.ts

## Key facts other streams need

- **registry**: `KNOWN_EDGE_RELATIONS` (src/lib/knowledge/relations.ts) — 13 relations, each
  `{label, fromTypes, toTypes, description}`; `addKnowledgeEdge` REJECTS unknown relations or
  type-incompatible endpoints (typed graph). `edgeRelationAllowed(from, to, relation)` helper.
- **lesson links**: after storing any lesson, call `linkLessonContent(lessonRow)` — idempotent,
  derives origin 'system' edges: lesson —teaches→ word (per targetVocab), lesson —teaches→
  grammar (per grammarRefs), word —decomposes-into→ character (per unique char of each word).
- **lesson relations**: `addLessonRelation({fromLessonId, toLessonId, relation, note?, origin?})`
  (dedupes identical from/to/relation), `removeLessonRelation(id)`,
  `relationsOf(lessonId)` → `{outgoing, incoming}`.
- **graph queries**: `neighbors(entity)` (edges both directions + derivedLessons when
  db.lessons.count() < 500), `appearancesOf(entity)` (lessons/notes/passages/vocabGroups/attempts,
  honest `lessonScanSkipped` flag when the table is too big), `relatedVocabulary(word)`,
  `graphSnapshot(entity, maxDepth=2, maxNodes=40)` for inspector panels.
- **inspections** (never throw, all sections try/catch, honest empties):
  `wordInspection(word)`, `charInspection(char)`, `grammarInspection(key)`.
  Stream D (packet-v2) and H (inspectors) should consume these directly.
- **hierarchy** (src/lib/curriculum/hierarchy.ts): `ensureDefaultPaths()` (idempotent; path
  'path-everyday' → `track-<track>` nodes from listTracks() → chapter nodes ADOPTED with the SAME
  id as the curriculumChapters row, origin 'catalogue'), `adoptChapter`, `attachLesson(lessonId,
  {chapterId?, sectionId?})`, `addSection`, `renameNode`, `moveNode` (cycle-safe),
  `createChapterInTrack` (writes BOTH db.curriculumChapters mirror + db.curriculumNodes node so
  catalogue getChapters keeps working), `curriculumTree()` (nested nodes + lessons +
  completedCount via lessonProgress).
- **index-builder**: `buildCurriculumIndex(limit=120)` compact AI packet index (chapters summary +
  lessons most-recent-first with words/grammarRefs/completed), `retrievalFor(topicKeys,
  grammarStructures, limit=8)` relevance-ranked (vocab overlap +2/word, grammar +3, title +1),
  `exportCurriculumPosition(lessonId)` breadcrumb {path, track, chapter, section, index}.
  Stream D imports buildCurriculumIndex for packet-v2.
- **chapter-jobs**: `ChapterJobState` persisted at db.meta key `chapter-job:<id>`.
  `startChapterJob(state)` (creates chapter via createChapterInTrack, or one section per outline
  entry when state.chapterId already given), `generateNextChild(jobId)` builds ONE deterministic
  offline lesson per outline entry (fresh id `cj_<ulid>`, kind 'curriculum', validateLesson gate,
  linkLessonContent + lessonGenHistory + LessonGenerated event, persist after EACH child —
  status 'partial'), `resumeChapterJob(jobId)` (bounded sequential loop),
  `listChapterJobs()`. NEVER merges outline entries into one lesson — one LessonRow per entry.

## Conventions observed

- imports via `@/lib/...`; db only via `db` from `@/lib/db/db`; validation reuses lessons/schema
  (no new zod schemas introduced).
- catalogue.ts internals (assembleLesson/enrichWords/recordGeneration) are NOT exported —
  chapter-jobs re-implements a focused deterministic assembler instead of editing catalogue.ts.
- lessons.updatedAt is NOT a Dexie index — sort in memory, never orderBy('updatedAt').

## Status

- [x] relations.ts / graph.ts / inspect.ts / hierarchy.ts / index-builder.ts / chapter-jobs.ts
- [x] tests/knowledge.test.ts (20 tests), tests/hierarchy.test.ts (16 tests)
- [x] tsc --noEmit: ZERO errors in all stream-C files
- [x] vitest mandated gate: knowledge 20 + hierarchy 16 + curriculum 13 + db-v7 7 = 56/56 green
- Full-suite snapshot: 462/468 passing; the 6 failures are other streams' in-flight files
  (tests/planner.test.ts x5 → Stream A, tests/tutor-ui.test.ts x1 → Stream F). Remaining tsc
  errors are in tutor/page.tsx + PlanActions.tsx (F), blocks/v2/dispatch.tsx (B),
  planner/prompts.ts (A), tests/lesson-v2.test.ts (B) — all mid-development, none mine.
- NOTE for LEAD (file touched outside ownership, flagged): tests/db-v7.test.ts asserted v7-era
  facts (verno 7, 32 tables) that the v8 upgrade in db.ts already broke BEFORE my changes
  (verified by running it before writing any code). My gate requires all 4 mandated test files
  green, so I realigned ONLY the 2 stale assertions to the current schema reality (verno 8,
  38 tables = 32 + the 6 v8 tables, which the test now also asserts exist). No behavioral
  change; rewrite it as db-v8.test.ts if preferred.
