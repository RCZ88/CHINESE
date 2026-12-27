# WS-AIBRIDGE — 5 new AI tasks + structure-first lesson pedagogy

Agent 1C · 2026-12-26 · files: `src/lib/aibridge/**`, `src/lib/lessons/{schema,genspec}.ts`, `tests/*`

## Part 1 — Five new AiTaskTypes, wired end-to-end

| Task | Zod schema (export) | Context packet builder (`lib/aibridge/packets.ts`) | Apply path (approve) | Undo |
| --- | --- | --- | --- | --- |
| `passage-analysis` | `passageAnalysisSchema` (+ optional `passageId` echo; `generatedAt` defaults to now) | `buildPassageAnalysisPacket(passageId)` — level, knownVocab, masteredGrammar; passage text travels in `params` | meta swap `passageAnalysis:<id>\|last` | `restore-meta` |
| `word-enrichment` | `wordEnrichmentSchema` (usageGuide REQUIRED; synonymComparison/collocations/commonMistakes/personalizedExamples optional) | `buildWordEnrichmentPacket(word)` — level, knownVocab, weakItems, recentMistakes | meta swap `wordEnrichment:<word>\|last` | `restore-meta` |
| `hsk-assignment` | `hskAssignmentSchema` (hskLevel 1..9, 2–3 structures, 6–10 vocabulary, `lesson` ∨ `lessonPlan` enforced via superRefine; `hskLessonPlanSchema` = {title, focus, outline}) | `buildHskAssignmentPacket({hskTrack})` — level, hskTrack, `hskReadiness` line (from `readinessForTrack`), knownVocab, masteredGrammar, priorLessonSummaries | meta swap `hskNextAssignment` + attached `lesson` ⇒ NEW draft `db.lessons` row | `restore-meta` + `delete-row` |
| `notes-organize` | `notesOrganizeSchema` (groups min 1, `{name, description?, itemKeys[]}`; optional `noteEnrichments {noteId, markdownAppend}`) | `buildNotesOrganizePacket()` — noteExcerpts (title+tags+**id**+first line, bounded 40; bodies stay local) | meta swap `noteGroups` + **additive** markdown appends to note bodies (unknown noteIds skipped honestly) | `restore-meta` + NEW `restore-note` op (exact prior NoteRow) |
| `note-lesson` | `noteLessonSchema` = `lessonSchema` (the existing lesson contract, unchanged) | `buildNoteLessonPacket()` — noteExcerpts, knownVocab, masteredGrammar, recentMistakes | ONE additive `db.lessons` row | `delete-row` |

Transports (speaking-practice pattern, no shortcuts):
- **Mode A manual** — `compileManualPrompt`/`compileBridgePrompt`: learner context packet + task params + `jsonContractFor(task)` self-contained JSON contract; hsk-assignment & note-lesson embed the FULL `buildGenerationSpec()` so a paste into any web chat produces a valid lesson. Paste-back via `stageManualPasted` → Zod issues as friendly hints.
- **Mode B API** — existing `/api/ai/task` route: 5 INTENTS entries added (route reuses the shared compilers, so contracts can't drift). Client `runViaApi` unchanged.
- **Mode C MCP** — artifacts flow into the existing staged queue → `stageValidated(task, json, 'mcp')` → same Zod/diff/approve path (tested).

Hard rules honored: no handwriting data is ever packed (packet builders read only learnerItems/attempts/lessons/notes/passages), diffs always have `deletions: []` (notes-organize appends show as `changes`), no mastery mutation.

## Part 2 — Structure-first lesson pedagogy

### `lib/lessons/schema.ts` (backwards compatible — all new fields optional)
- **`export type SlotRole = 'frame' | 'slotA' | 'slotB' | 'slotC'`** (shared contract) + `slotRoleSchema`, `charSpanSchema`, `pinyinSpanSchema`, `enSpanSchema` (+ inferred types `CharSpan/PinyinSpan/EnSpan`).
- `word-order-formula`: optional `segments?: {text, role?, label?}[]` and `slots?: {role, label}[]`.
- `examples` items: optional `spans` (indices into `hanzi`), `pinyinSpans` (into `pinyin`), `enSpans` (into `translation`) — enSpans deliver the "English substring per slot" alignment.
- `dialogue` lines: optional `spans` into the line's `hanzi`.
- `contrast-table` rows: legacy `[a, b]` tuples still validate **and** new `{left, right, why?}` object rows.
- Lesson root: optional `pedagogy?: {coreIntuition, focusStructure?}`.
- **`export function validateLessonArtifact(json)`** → `{ok:true, lesson} | {ok:false, issues}` with bracket-style paths (`blocks[0].items[0].spans[0].end: …`), via exported `formatIssuePath`.

### `lib/lessons/genspec.ts` — `LESSON_GEN_SPEC_VERSION` 2 → 3, single source of truth
`buildGenerationSpec()` (used by Mode A handoff + aibridge compile, `/api/ai/generate` system prompt, and MCP-validated lessonSchema) now embeds, as exported reusable sections:
- `structureFirstSection()` — **STRUCTURE-FIRST REQUIREMENT**: default content = reusable functional structures (aspect/state particles 着 了 过 起来 下去; frames 对…来说 当…的时候 把 被 连…都 除了…以外; connectors 更 越…越 既然…就 不管…都 之所以…是因为 虽然…但是; daily-life/technical patterns), vocab supports the structure; one structure to production depth.
- `doNotReteachInstruction()` — **DO-NOT-RETEACH**: never re-teach mastered patterns except as supporting scaffolding; verified-known words are not teaching targets.
- `mandatorySectionsSection()` — **MANDATORY LESSON SECTIONS (all six)**: Core Linguistic Intuition (+ root `pedagogy`), Color-Coded Structure Formula with named slots (segments/slots + role enum), Annotated Real-Life Examples with EXPLICIT SPAN ALIGNMENT (Chinese + pinyin + English substrings per slot), Common Mistake ❌ vs Natural ✅ contrast-table (with per-row `why`), Contextual Dialogue reusing the structure across multiple vocabularies, Active Production Exercises (cloze / sentence-order / grammar-correction / guided production; ≥4 blocks).
- SPAN ALIGNMENT CONTRACT block (start inclusive / end exclusive, into the exact string) + updated block examples (formula with segments+slots; spanned example/dialogue; object-row contrast table) + root `pedagogy` docs.

### `lib/aibridge/tasks.ts` prompt compiler
- `LearnerContextPacket` gained optional `masteredGrammar?: string[]` and `hskReadiness?: string`; `contextPacketLines` renders both (DO-NOT-RETEACH line in the packet).
- `compileBridgePrompt` adds a `## DO-NOT-RETEACH EXCLUSION LIST (this learner…)` section for `lesson`/`note-lesson` — the actual mastered-structure + verified-known-word list, next to the OUTPUT CONTRACT that carries the full pedagogy text (one source: genspec).

### Bridge
- `types.ts`: 5 task names; `STRUCTURE_FORMULA_TASKS` const (contract); UndoOp + `restore-note`.
- `bridge.ts`: apply/undo cases per the table above (docstring updated).

## Contract summary (exact exported names)
- `AiTaskType` ⊇ `'passage-analysis' | 'word-enrichment' | 'hsk-assignment' | 'notes-organize' | 'note-lesson'`
- schemas: `passageAnalysisSchema`, `wordEnrichmentSchema`, `hskAssignmentSchema`, `hskLessonPlanSchema`, `notesOrganizeSchema`, `noteLessonSchema` (`tasks.ts`)
- packets: `buildLessonPacket`, `buildPassageAnalysisPacket`, `buildWordEnrichmentPacket`, `buildHskAssignmentPacket`, `buildNotesOrganizePacket`, `buildNoteLessonPacket`, `hskReadinessLine` (`packets.ts`)
- pedagogy: `SlotRole`, `slotRoleSchema`, `charSpanSchema`, `pinyinSpanSchema`, `enSpanSchema`, `formatIssuePath`, `validateLessonArtifact` (`schema.ts`); `STRUCTURE_FIRST_MARKER`, `DO_NOT_RETEACH_MARKER`, `structureFirstSection()`, `doNotReteachInstruction()`, `mandatorySectionsSection()` (`genspec.ts`)
- registry: `TASK_SCHEMAS`, `jsonContractFor`, `diffForTask`, `parseTaskArtifact`, `compileBridgePrompt`, `contextPacketLines` (extended); `STRUCTURE_FORMULA_TASKS` (`types.ts`)

## Test evidence
- New `tests/aibridge-tasks.test.ts` — **37 tests**: per-schema valid/malformed-with-issues; registry + contract parity; diff zero-deletions; lesson manual prompt contains DO-NOT-RETEACH list content (对…来说/把-construction/帮忙) + STRUCTURE-FIRST text; note-lesson & hsk-assignment self-contained prompts; lessonSchema accepts segments/spans/pedagogy and **legacy lesson still validates**; `validateLessonArtifact` friendly bracket issues; stage→apply→undo roundtrips for all 5 new apply paths (incl. MCP transport + Mode A fenced paste + additive note-append restore).
- `npx vitest run tests/aibridge.guardrails.test.ts tests/aibridge-tasks.test.ts` → **45/45 green**.
- Full suite `npx vitest run` → **187/187** (15 files).
- `npx tsc --noEmit` → **0 errors in my files**; the only repo error is `src/lib/notes/clips.ts` (untracked in-progress file owned by another agent — not in my allowed file list, left untouched).
- `tests/curriculum.test.ts` updated: hardcoded `promptVersion === 2` → `LESSON_GEN_SPEC_VERSION` (spec bumped 2→3 because the generation contract materially changed; stamping otherwise would lie).

## Notes / unresolved
- `src/app/api/ai/task/route.ts`: added the 5 INTENTS entries (minimal edit outside the letter of my file list, but required for the mission's "API mode via the existing route" and exactly matches how speaking-practice was wired).
- MCP `stage_*` tools in `/api/mcp/route.ts` were NOT extended with new stage tools — the speaking-practice pattern also didn't add one; MCP artifacts arrive via the shared staged queue + `stageValidated('mcp')`, which is tested.
- UI (AiStudio/BridgeDrawer/reader/notes panels) is owned by other agents; all lib-level contracts they need are exported above (`validateLessonArtifact` is ready for the AiStudio preview agent).
- `exercise floor` in the spec bumped 3→4 exercise blocks (mandatory-sections requirement); lessonSchema itself still enforces only what it did before — legacy lessons validate.
