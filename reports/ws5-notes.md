# WS5 — Notes Revamp (Master Board, Custom Sections & Hanzi Groups)

> Written by the lead during the integration pass: subagent 1G implemented this
> workstream but exceeded its turn budget after completing the code, tests, and
> contracts; this report documents the delivered state (verified live in Chrome —
> see `reports/ws7-verification.md` §4 for the browser evidence).

## Scope delivered (all verified)

### 1. Master Notes Board (`/notes` default view)
- Master Study Board with five view/filter tabs: **All | My Notes & Sections |
  Hanzi & Vocab Groups | Saved From Lessons | Imported Docs / Textbooks** —
  each tab carries live counts; search across notes/groups/hanzi/tags; tag chips.
- Custom Sections/Notebooks with item counts, color accents, rename/delete.
- OCR/PDF/doc ingestion kept as one import source tab (SourcesPane /
  ExtractionLedger untouched and working) — no longer the entire screen.

### 2. Multiple free-form notes (zero OCR required)
- "+ New Note" creates rich Markdown notes assigned to any Section
  (NoteEditorPane extended, not rebuilt); tags; multi-note switching;
  per-note "Generate AI lesson from …" action; delete.

### 3. Custom Hanzi & Vocab Groups (user-created collections)
- `db.vocabGroups` (Dexie v7 — see `reports/ws-data-layer.md`): create named
  groups, add items manually (character/word/structure + personal memory note),
  reorder (up/down), move between groups, remove.
- Per-group actions: **Practice Group in Review** (honest: disabled at 0 items —
  never a dead button) and **AI lesson** (note-lesson task).

### 4. Shared save-to-notes contract (consumed by the Lesson renderer + WordInspector)
- `src/components/notes/SaveToNotesPopover.tsx`: popover with every destination
  type — existing Note (append Markdown), Section (creates a note inside),
  Custom Vocab Group (appends `VocabGroupItem` with `sourceLessonId` backlink
  preserved), or "+ Create new note/group" inline.
- `src/lib/notes/clips.ts`: testable save logic (`saveToNotes`, `createNote`,
  `payloadToMarkdown`).

### 5. Native AI actions on /notes
- "AI: Organize My Notes & Groups" (`notes-organize`) and "Generate AI Lesson
  From Group/Note" (`note-lesson`) via the aibridge task set (frozen names),
  zero-key manual exchange always available.

## Files (agent 1G)
`src/app/(app)/notes/page.tsx` (rewritten board shell); `src/components/notes/`
(new: GroupsBoard, OverviewBoard, SectionsBoard, SavedFromLessons,
NotesAiPanel, SaveToNotesPopover; extended: NoteEditorPane);
`src/lib/notes/` (new: clips.ts, ai.ts); `tests/notes-groups.test.ts`.

## Test evidence
`npx vitest run tests/notes-groups.test.ts` → **12/12 green**
(section/note/group round-trip, popover save with backlink, item move,
reload persistence). Full suite: 258/258 green (lead's integration run).

## Live verification (lead, Chrome 1440px — detailed log in ws7-verification.md)
Section "Grammar Patterns" created → multi-paragraph note "着 particle log"
(tags rendered) → group "Particle 着 Examples" created → item 穿 added with
personal note → example saved from the lesson runner via SaveToNotesPopover
(DB check: `sourceLessonId` backlink present) → full reload → everything still
on the board. Master board vision-checked: all tabs, counts, accents, no
defects.

## Known limits (honest)
- "Generate AI lesson from note/group" requires the manual AI exchange round
  trip (by design — zero-key Mode A is the primary path).
- The dead subagent left no TODO markers; no dead buttons found in the audit.
