# WS2 — Structure-first lesson renderer + interactive linked color-coded syntax (subagent 2D)

Date: 2026-12-26 · Project: hanzi-lab · Status: complete — tsc clean (exit 0, whole project), `tests/lesson-render.test.ts` 23/23 green, full suite 258/258 green (19 files).

## Shipped features

### 1. Interactive linked highlighting (the core feature)

- **`LessonFocusContext`** — `src/components/learn/blocks/LessonFocus.tsx`: `{ activeRole: SlotRole|null, setActiveRole }` created once in the lesson runner and shared across ALL blocks via `LessonFocusProvider` (wraps hero + pedagogy + block stream). Blocks render fine without a provider (static degradation — tested).
- **Formula stage** (`FormulaStage.tsx`): elevated stage (`.frame-double` + `.sheet-tactile` + `.breathe-sm`, centered micro-label 结构公式), large color-coded tiles (`.hl-frame/.hl-slotA/.hl-slotB/.hl-slotC` by role, 24px Noto Serif SC), joined by `+` structural markers, per-tile role label, named **slot legend chips** when the block ships `slots`.
- Hover/tap any tile/legend chip → `setActiveRole(role)` → every matching span in EVERY example sentence + pinyin + English below gets `.hl-underline` + `font-semibold` (intensified) while all non-matching text `.hl-dim`s; leaving resets. Tap toggles (touch-friendly).
- **Reverse linking**: hovering/tapping a colored span in an example sets the same active role → the matching formula tile underlines + `aria-pressed="true"`; the span shows a tooltip (`title`/`aria-label`) with the slot label (`小明 · slot A 槽一`).
- `RoleSpanText` (shared renderer) cuts any string (zh / pinyin / en) into role-colored chips using the contract classes; code-point-safe via `sliceBySpans`.

### 2. Deterministic fallback highlighter — `src/lib/lessons/highlight.ts` (new, pure)

`fallbackSpans(lesson): Map<`${blockId}#${itemIndex}`, FallbackSpan[]>` for lessons WITHOUT authored spans (older saved lessons / simple AI responses). Algorithm — deterministic substring matching ONLY:

1. **Marker pool** = union of (a) hanzi runs extracted from `lesson.grammarRefs` (e.g. `对…来说` → 对, 来说), (b) frame texts of every `word-order-formula` block (segments-preferred, else string-parse), (c) a fixed default list `['对','来说','当','的时候','着','更']`.
2. **Sandwich rule** (slot derivation): for each formula pattern (brackets → ordered slot roles slotA/B/C, hanzi runs → frames), locate the pattern's frame markers in order in the sentence; the hanzi-bounded text between two consecutively-located frames takes the role of the slot piece between them (e.g. `对 [A] 来说` over `对小明来说…` → `小明` = slotA [1,3)). A pattern with any missing frame is aborted (conservative). Leading/trailing slots bound to sentence start/end (hanzi-only region, punctuation auto-trimmed).
3. **Frame pass**: every located marker occurrence becomes a `frame` span (longest-marker-first, overlaps with slot spans skipped).
4. Unmatched text stays neutral — nothing guessed beyond substring search. Items with authored spans are skipped (authored wins). All indices are CODE POINT indices (the schema's charSpan contract). Pure function: same input → identical output (tested).

Also exported: `parseFormula` / `parseSegments` (formula → `FormulaPiece[]`), `sliceBySpans` (string + spans → role-tagged pieces; clamps invalid ranges, first-span-wins on overlaps), `fallbackKey`.

### 3. Distinct card treatments (WS6.2 — no two pedagogical blocks look like plain white rectangles)

| Block | Treatment |
| --- | --- |
| Core Intuition (block `core-intuition` AND root `pedagogy.coreIntuition` masthead in the runner) | warm ivory (`bg-inspector`) card, bold left cinnabar accent bar, pull-quote typography (`“…”`, 15–16px medium), `focusStructure` as an `.hl-frame` pill |
| Structure Formula | elevated stage (above) — tiles + slot legend + `+` markers |
| contrast-table | split 2-column visual comparison: ✗ Avoid side (soft cinnabar tint) vs ✓ Natural side (soft jade tint), **deterministic diff highlighting** (common-prefix/suffix trim — trivially computable only; differing middles underlined + tinted strong), `why` as explanation line; legacy tuple rows keep rendering |
| examples / dialogue | `.zh-example` (Noto Serif SC 22–24px, confirmed loaded via `next/font` `--font-noto-serif-sc`) span chips; pinyin via `pinyinSpans`, English via `enSpans`; inline SpeakerButton; clean per-block **translation toggle** (default on = existing behavior); hover-revealed **Pin to Notes** per line |
| exercise (ExerciseRunner) | tactile workbench: MCQ/listening options are large `.sheet-tactile` tiles with post-submit feedback states (answer = jade + Check icon, wrong pick = cinnabar + X icon, others opacity-60); sentence-order tactile chips + `placed X/Y` rhythm counter; verdict panel tactile. Grading logic untouched (display-only changes) |
| Hero banner | lacquer ribbon: `.page-display` title, micro-label, structure tags (block types), color-coded pattern preview pill, est-time chip, mastery chip, bulk save button |

### 4. Lesson Hero Banner (`LessonHero.tsx`, mounted in the runner)

- structure tags (block types in first-appearance order, micro chips);
- **pattern preview pill** — first formula compressed: frames kept, slots as `[A]/[B]/[C]` with `.hl-*` role colors; the pill's pieces are focus-linked too;
- **estimated time** — deterministic documented formula `max(3, nonExerciseBlocks×1 + exercises×2)` → `~N min` chip;
- **mastery status** only from real `lessonProgress` facts (`completed` + recorded `correct/total` — never faked; hidden when not completed);
- **"Save all key structures to Notes"** — direct bulk save via `clips.ts` (`createNote`): every formula block → `### Structure` markdown, every contrast row → `✗/✓` line (via `payloadToMarkdown`), note titled `Lesson — <title> · key structures`, tags `['lesson','structures','lesson:<id>']`, honest toast on success/failure. Hidden when the lesson has no structures (no dead buttons).

### 5. Legacy compatibility

Lessons saved before the wave (no segments/spans/pedagogy): the runner's zod parse still succeeds; examples/dialogue get fallback spans; formulas parse to tiles deterministically (honest "tiles parsed deterministically from the formula text" note); contrast tuple rows render; plain vocab lessons unchanged (`VocabCardsBlock` logic untouched). Lessons that FAIL re-validation keep the legacy plain header and render the raw blocks (existing behavior, cast-typed).

## Contract usage (read + used as-is)

- `SlotRole`, `segments`, `slots`, `spans`/`pinyinSpans`/`enSpans`, contrast `{left,right,why?}`, `pedagogy{coreIntuition,focusStructure}` — from `src/lib/lessons/schema.ts` (zod-inferred types; the runner now parses the stored row through `lessonSchema` so these fields are fully typed).
- CSS: `.hl-frame/.hl-slotA/.hl-slotB/.hl-slotC` + `.hl-underline`, `.hl-hover`, `.hl-dim`, `.sheet-tactile`, `.frame-double`, `.divider-classical`, `.lacquer`, `.page-display`, `.hanzi-focal`, `.micro-label`, `.zh-example`, `.breathe`, cinnabar/jade/indigo/ochre tokens — all verified present in `globals.css` (lines 447–509).
- **SaveToNotesPopover** — `import { SaveToNotesPopover } from '@/components/notes/SaveToNotesPopover'`; used as `<SaveToNotesPopover payload={...} sourceLessonId={lesson.id} triggerLabel="Pin to Notes" />` with payloads exactly from the exported union: `{kind:'example', zh, pinyin, en}` per example line, `{kind:'dialogue-line', speaker, zh, en}` per dialogue line. Bulk save uses `clips.ts`'s exported `createNote` + `payloadToMarkdown` + `SaveToNotesPayload`.
- `SpeakerButton`, `Button`, `SectionLabel`, `SealBadge`, `KeycapHints`/`StatChip`/`useToast` — existing APIs unchanged.

## Files changed (mine only)

- NEW `src/lib/lessons/highlight.ts` — fallbackSpans + parseFormula/parseSegments + sliceBySpans.
- NEW `src/components/learn/blocks/LessonFocus.tsx` — context + ROLE_CLASS/ROLE_LABEL + RoleSpanText.
- NEW `src/components/learn/blocks/FormulaStage.tsx`, `ExamplesBlock.tsx`, `DialogueBlock.tsx`, `ContrastCompare.tsx`, `LessonHero.tsx`.
- EDIT `src/components/learn/blocks/BlockRenderer.tsx` — schema-typed blocks; new structure-block delegation; `fallback` + `sourceLessonId` props; core-intuition ivory card.
- EDIT `src/components/learn/blocks/ExerciseRunner.tsx` — type swap to schema (`Exercise`/`LessonBlockType` — grading already schema-typed) + visual-only upgrades.
- EDIT `src/app/(app)/learn/[id]/page.tsx` — zod-typed lesson (one safeParse feeds both the §3 warning and the renderer), hero + pedagogy masthead + focus provider + fallback map + bulk save.
- NEW `tests/lesson-render.test.ts` — 23 tests.

Untouched per rules: AiStudio/LessonLibrary/ManualImport/learn/page.tsx, reader/dictionary/inspector, aibridge/db/notes, schema.ts, globals.css, grading.ts.

## Test evidence (`npx vitest run tests/lesson-render.test.ts` — 23/23)

1. **fallbackSpans**: frame spans at exact indices from grammarRefs `对…来说` (`{0,1}` 对, `{2,4}` 来说); no spans when nothing matches (empty map); determinism (two runs → identical serialized maps); sandwich slot rule (formula `对 [A] 来说` → slotA `{1,3}` + frames); authored-spans win (fallback skipped); `parseFormula` bracket/hanzi-run parsing (incl. `[A] 比 [B] 更`); `sliceBySpans` code-point safety + clamping + first-wins overlap.
2. **Component smokes** (renderToStaticMarkup + React.createElement — hw-parity conventions): FormulaStage renders `.hl-frame`/`.hl-slotA` tiles + `frame-double` + legend; with active role → `hl-underline` + `aria-pressed="true"` + `hl-dim`; legacy formula → parsed tiles (honest note). ContrastCompare → `bg-cinnabar-soft`/`bg-jade-soft`, ✗/✓, `<strong` diff middles, why line, legacy tuple rows. ExamplesBlock → `.zh-example`, role chips, `Pin to Notes`, pinyin/en chips, toggle. DialogueBlock → slotB chips + speaker + pin. LessonHero → pattern pill (`hl-frame` + `[A]`), `~5 min`, `Save all key structures`, structure tags; hides save/pattern when no structures; mastery chip only from facts; `estimatedMinutes` documented formula.
3. **Backward compat**: every block type of a legacy lesson (8 blocks, zero new fields) renders through the real `BlockRenderer` registry without error / no "Unknown block type"; legacy examples get deterministic frame chips via the fallback map; renders without a focus provider (no `hl-dim`).

`npx tsc --noEmit` → **exit 0, zero errors project-wide**. Full suite `npx vitest run` → **19 files, 258/258 tests green** (one transient `curriculum.test.ts` failure observed mid-run was another agent editing that file concurrently; it passes in isolation and in the final full run).

## Unresolved / honest notes

- Span hover interactions are pointer/touch only (spans are not tab stops — keyboard users get the equivalent via the formula-stage tiles, which are real `<button aria-pressed>`); tooltips are native `title` attributes.
- `DEFAULT_FRAME_MARKERS` includes unambiguous single-char glue (对 当 着 更) — deterministic but can over-tag common particles in lessons with no lesson-derived markers; authored spans always win, and unmatched text stays neutral.
- Hero "mastery" deliberately reports only `lessonProgress.completed` + recorded exercise scores — no mastery-level invention.
- `window.location.href` navigation in ExerciseRunner's "Practise in Speaking Studio" link is pre-existing code (eslint warning) — left as-is to avoid behavior changes outside my visual-upgrade mandate.
- Dev-server visual verification of the runner route was not performed (no seeded lesson in the local DB in this sandbox); coverage is tsc (compiles the page) + 23 component/registry smoke tests.
