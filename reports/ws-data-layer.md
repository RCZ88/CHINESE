# WS-DATA-LAYER — Dexie v7 data layer (subagent 1B)

Date: 2026-12-26 · Scope: `src/lib/db/db.ts`, `src/lib/domain/types.ts` (additive), backup/export whitelists, `tests/db-v7.test.ts`.

## 1. What was added

### New Dexie `version(7)` block (append-only upgrade)

`src/lib/db/db.ts` — v1..v6 declarations are byte-identical to before (verified via `git diff`: the diff contains only 4 new type imports, 4 new `Table` properties, and the new `version(7)` block). No existing table, index, or data move was touched.

```ts
this.version(7).stores({
  // v7 (knowledge layer): note sections, curated vocab groups, cached AI
  // enrichments + passage analyses. Additive — new tables only.
  noteSections: 'id, updatedAt',
  vocabGroups: 'id, sectionId, updatedAt',
  aiEnrichments: 'id, [targetType+targetKey], updatedAt',
  passageAnalyses: 'id, passageId, updatedAt',
});
```

Typed accessors added to `HanziLabDB` (same `Table<T, string>` pattern as existing tables):

```ts
noteSections!: Table<NoteSectionRow, string>;
vocabGroups!: Table<VocabGroupRow, string>;
aiEnrichments!: Table<AiEnrichmentRow, string>;
passageAnalyses!: Table<PassageAnalysisRow, string>;
```

Table count: 28 (after v6) → **32** (after v7).

### New exported types in `src/lib/domain/types.ts` (appended at end of file — purely additive, no existing type altered)

| Exported type | Kind |
| --- | --- |
| `NoteSectionRow` | table row — `{ id (uuid), name, description?, colorAccent?, createdAt, updatedAt }` |
| `VocabGroupItem` | nested item — `{ entityType: 'character' \| 'word' \| 'structure'; key; personalNote?; sourceLessonId?; addedAt }` |
| `VocabGroupRow` | table row — `{ id (uuid), name, sectionId?: string \| null, description?, colorAccent?, items: VocabGroupItem[], createdAt, updatedAt }` |
| `AiEnrichmentPayload` | payload — `{ usageGuide?, synonymComparison?: { focus; pairs: { a; b; whenToUse }[] }, collocations?: string[], commonMistakes?: { wrong; right; why }[], personalizedExamples?: { zh; pinyin?; en? }[], generatedAt, edited? }` |
| `AiEnrichmentRow` | table row — `{ id (uuid), targetType: 'word' \| 'character', targetKey, payload: AiEnrichmentPayload, createdAt, updatedAt }` |
| `PassageAnalysisPayload` | payload — `{ sentenceTranslations: { zh; en }[], grammarStructures: { pattern; spans: { start; end }[]; explanation }[], vocabNotes: { word; note }[], generatedAt, edited? }` (spans = char index ranges into the passage text) |
| `PassageAnalysisRow` | table row — `{ id (uuid), passageId, payload: PassageAnalysisPayload, createdAt, updatedAt }` |

**Contract for other agents:** table names `noteSections`, `vocabGroups`, `aiEnrichments`, `passageAnalyses`; row types above; access via `db.noteSections`, `db.vocabGroups`, `db.aiEnrichments`, `db.passageAnalyses`; indexed lookups: `updatedAt`, `sectionId`, `[targetType+targetKey]` (equals `['word','学习']` style), `passageId`. All ids are uuid strings; primary key `id` everywhere.

## 2. Upgrade strategy

Dexie upgrades are append-only: every existing version declaration (v1..v6) was kept EXACTLY as-is; `version(7).stores({...})` declares ONLY the 4 new tables. On an existing v6 database, IndexedDB adds the 4 new object stores + indexes and touches nothing else; on a fresh install the DB is created directly at v7. Proven additive by `git diff src/lib/db/db.ts` (imports + properties + one new block, zero deletions/modifications elsewhere).

## 3. Backup / export coverage decision + evidence

- `src/components/settings/DataBackupTab.tsx` keeps an **explicit whitelist** `BACKUP_TABLES` (was 16 tables) used for BOTH full-archive export (`db.table(t).toArray()`) and import-REPLACE (clear + bulkPut). **Added the 4 new tables** → exports now include note sections, vocab groups, AI enrichments, passage analyses; import-replace covers them. Evidence: diff hunk appends `'noteSections','vocabGroups','aiEnrichments','passageAnalyses'` (16 → 20 entries).
- `src/lib/context/import.ts` keeps an explicit table list `BACKUP_TABLE_HINTS` used to *detect* app-backup JSON (`isBackupPayload`) and to report "other table(s) ignored" in the non-destructive context import. **Added the 4 new table names** so post-v7 backup files (which always carry the new keys, even if empty arrays) stay recognized and reported accurately. Existing test expectations unaffected (verified: `tests/context.test.ts` 10/10 green — it only asserts the "other table(s)" issue text shape).
- `src/lib/context/export.ts` — **no table whitelist exists there** (it exports a `HANZI_LAB_CONTEXT` learner pack built from learnerItems/attempts/events/meta, not a table dump). Nothing to change — stated per mission.
- Table-count constant / meta manifest: **none exists in code.** The only "24 tables" mention is `FINAL_ENGINEERING_REPORT.md` line 27 — a stale historical report that already predates v5/v6 (it describes schema v4 with 24 tables; the codebase was at 28 before my change). It is a frozen doc outside my allowed file set → not touched, flagged to lead instead.
- `src/components/settings/DiagnosticsTab.tsx` has a display-only `ALL_TABLES` list (row-count panel) that does not yet include the 4 new tables. It is NOT a backup whitelist and the file is owned by parallel agents → left untouched, flagged to lead as an optional cosmetic follow-up. The tables exist and function in the DB regardless.

## 4. Tests — `tests/db-v7.test.ts` (7 tests, all green)

Follows existing conventions (`tests/context.test.ts` style; `fake-indexeddb/auto` + `window` global from `tests/setup.ts`; vitest `describe/it/expect`).

1. opens at version 7 (`db.verno === 7`)
2. creates the 4 new tables AND drops none of the 28 v1..v6 tables (append-only check; total = 32)
3. contracted indexes asserted per table (incl. compound `[targetType+targetKey]` keyPath `['targetType','targetKey']`)
4. `noteSections` round-trip + `updatedAt` index query
5. `vocabGroups` round-trip (mixed `character|word|structure` items, `sectionId: null` case) + `sectionId` index query
6. `aiEnrichments` round-trip (full payload incl. synonymComparison/collocations/commonMistakes/personalizedExamples) + compound-index lookups for both a word and a character target
7. `passageAnalyses` round-trip (spans, translations, vocabNotes) + `passageId`/`updatedAt` index queries

### Test output

```
$ npx vitest run tests/db-v7.test.ts
 ✓ tests/db-v7.test.ts (7 tests) 37ms
 Test Files  1 passed (1)      Tests  7 passed (7)

$ npx vitest run tests/context.test.ts tests/db-v7.test.ts
 ✓ tests/context.test.ts (10 tests) ✓ tests/db-v7.test.ts (7 tests)
 Test Files  2 passed (2)      Tests  17 passed (17)
```

### `npx tsc --noEmit`

Two runs (fresh, `--incremental false`): **zero errors in any of my files** (`db.ts`, `types.ts`, `DataBackupTab.tsx`, `import.ts`, `tests/db-v7.test.ts`). The only errors observed were in parallel-agent-owned files mid-edit (`src/components/handwriting/StrokeRevealPlate.tsx`, then `src/lib/lessons/schema.ts`) — not touched by me, not fixed by me per file-ownership rules.

### Full-suite regression check (informational)

`npx vitest run` (whole suite, parallel agents actively editing): 12/13 files green including mine; 1 pre-existing/in-flight failure in `tests/curriculum.test.ts > generatePracticeLesson rotation` ("expected 3 to be 2") — the lessons domain (`src/lib/lessons/genspec.ts`, `schema.ts` show as modified by other agents in `git status`). That path does not touch any v7 table and my diff is provably additive, so it is unrelated to this workstream. Earlier flapping failures (`scripts/hw-benchmark.ts` parse error) were also other agents' in-flight edits and disappeared on later runs.

## 5. Files changed

| File | Change |
| --- | --- |
| `src/lib/domain/types.ts` | +83 lines appended (7 exported types, db v7 knowledge layer) |
| `src/lib/db/db.ts` | +4 type imports, +4 `Table` props, +`version(7).stores` block |
| `src/components/settings/DataBackupTab.tsx` | `BACKUP_TABLES` 16 → 20 (4 new tables) |
| `src/lib/context/import.ts` | `BACKUP_TABLE_HINTS` 16 → 20 (4 new table keys) |
| `tests/db-v7.test.ts` | new file, 7 tests |
| `reports/ws-data-layer.md` | this report |

## 6. Unresolved / flagged for lead

- `DiagnosticsTab.tsx` `ALL_TABLES` display list lacks the 4 new tables (cosmetic; owned by another agent).
- `FINAL_ENGINEERING_REPORT.md` "24 tables" line is historical (v4 era) and stale — intentionally untouched.
- 1 curriculum test failure is in another agent's active workstream (lessons lib), not the data layer.
