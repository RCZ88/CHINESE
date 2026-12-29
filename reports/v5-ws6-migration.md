# WS6 — Dexie v8→v9 migration, swarm execution & data layer (lead)

## Migration (additive only — nothing moved, nothing dropped)
- **version(8)**: `curriculumNodes` (id, parentId, kind, track, order) +
  `lessonRelations` (id, fromLessonId, toLessonId, relationType,
  [fromLessonId+toLessonId]) + new `lessons` indexes (difficulty, batchId)
  for the Network Graph filters.
- **version(9)**: `aiChatSessions` (id, providerLabel, lastSyncedAt,
  createdAt — isActive/isInitialized stay boolean ROW fields since IndexedDB
  cannot index booleans; active lookups filter in JS, documented in-schema) +
  `exclusionConfig` (keyed 'do-not-reteach').
- Backup v2 whitelist extended (DataBackupTab + context/import.ts) with
  curriculumNodes, lessonRelations, aiChatSessions, exclusionConfig; the
  v1–v7 tables, V1/V2 lessons and FSRS data are untouched (db-schema test
  asserts all 36 tables and the v1..v8 survival).
- Domain types (types.ts): CurriculumNodeRow, LessonRelationType (6 kinds) +
  labels, LessonRelationRow, AiChatSessionRow, AiChatProviderLabel,
  ExclusionConfig/Item/Kind, LESSON_DIFFICULTIES/LABELS, LessonRow v5 fields
  (difficulty, difficultySource, batchId, networkHint).

## Swarm execution
- Wave 1 (lead): every shared contract file — domain/types.ts, db.ts (v8+v9),
  bundle-schema.ts, bundle.ts (stage/apply/undo engine), manifest.ts,
  exclusions/store.ts, bridge.ts wiring, tasks.ts registration, backup lists,
  db schema tests. Gates green before dispatch.
- Wave 2 (parallel, disjoint ownership): S1 aibridge orchestrator · S2 /learn
  explorer · S3 exclusions UI · S4 difficulty. Each stream ran tsc + its own
  vitest files before reporting.
- Wave 3 (lead): integration review — found and fixed the cross-stream gaps
  (missing `BridgeCopilotPanel` export, AiStudio's leftover static strip,
  the too-strict bundle-lesson contract, the duplicated manifest in prompts,
  the `undoBatch(mutationBatchId)` lookup) + the full verification battery.

## Lead-owned files
types.ts · db.ts · bundle-schema.ts · bundle.ts · manifest.ts ·
exclusions/store.ts · bridge.ts apply/undo wiring · tasks.ts registration ·
V5_ENGINEERING_REPORT.md · reports/v5-ws*.md
