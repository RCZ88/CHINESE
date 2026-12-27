# HANZI LAB — v3.0 Critical Fix, AI-Everywhere & UI/Pedagogy Revamp — Engineering Report

Date: 2026-12-26 · Lead integration pass over a 7-workstream multi-agent swarm
(wave 1: WS1/WS2-schema/data-layer/WS5/WS6 in parallel on disjoint files; wave
2: WS2-renderer/WS3/WS4 in parallel; wave 3: integration + real-browser gates).

**Final gates: `tsc --noEmit` 0 errors · vitest 258/258 · `next build` 26/26
routes · 12-screen smoke 0 page/console errors · responsive 1440/1280/390 ·
live Chrome verification of every critical path — evidence in
`reports/ws7-verification.md` + `reports/evidence/`.**

---

## WS1 — Upside-down hanzi & stroke-recognizer parity (CRITICAL — FIXED & PROVEN)

- **Root cause (empirical)**: Make-Me-A-Hanzi data is Y-up (origin
  bottom-left, baseline y=900; for 二 the top short stroke sits at HIGHER y
  than the bottom long stroke). Every SVG renderer drew raw `st` paths into
  Y-down SVG ⇒ characters upside-down; the geometric matcher compared Y-up
  medians to Y-down canvas input ⇒ mirrored comparison ⇒ near-0% real-stroke
  accuracy, masked by a synthetic benchmark generated in the same Y-up space.
- **Fixes**: canonical `MMAH_TRANSFORM = 'scale(1, -1) translate(0, -900)'`
  exported once and wrapped into every charGraphics renderer
  (CharGraphicsSvg/CharPlate/StrokeRevealPlate/DrawCanvas ghost/CharacterDemo;
  HanziWriter verified NOT double-flipped); `buildTemplates` now ingests
  medians as `y: 900 − y`; benchmark synthetic input converted to canvas
  orientation; WASM orientation probed empirically — **Y-down input wins
  10/10 top-1 vs 1/10 for Y-up** ⇒ app pipeline (Y-down) left correct.
- **Proof**: live mouse-drawn strokes recognized in the real app (一 #1 from
  one real stroke; 人 #1 from two real strokes); real vendored WASM runs under
  vitest (10/10 canonical chars top-3; mirrored input ≤2/10); 二-ghost
  geometric orientation test; upright 对 in Dictionary (vision-verified).
  Details: `reports/ws1.md`.

## WS2 — Structure-first lesson pedagogy + color-coded syntax (BUILT)

- Lesson generation prompts (Mode A/B/C — one source of truth) now enforce:
  reusable functional structures default (着/了/过/起来/下去,
  对…来说/当…的时候/把/被/连…都/除了…以外, 更/越…越/既然…就/不管…都/
  之所以…是因为/虽然…但是 + daily-life patterns), **DO-NOT-RETEACH exclusion
  list** packed from the learner's mastered grammar/words, and six mandatory
  sections (Core Intuition, Color-Coded Formula with named slots, span-aligned
  Annotated Examples, ❌/✅ contrast, dialogue/mini-passage, active production
  exercises).
- Schema extended backwards-compatibly (`SlotRole`, `segments`/`slots` on
  formulas, `spans`/`pinyinSpans`/`enSpans` on examples, `spans` on dialogue,
  `{left,right,why}` contrast rows, root `pedagogy`) — legacy lessons still
  validate (tested).
- Renderer: elevated **formula stage** with color-coded tiles + slot legend;
  **interactive linked highlighting** (hover/tap a slot chip ⇒ matching spans
  across zh/pinyin/en intensify while others dim — verified live: 6 active /
  40 dimmed); **deterministic fallback highlighter** for old lessons (tested:
  substring frame markers + sandwich slot roles); distinct visual treatment
  per pedagogical block; lesson **hero masthead** (pattern pill, structure
  tags, est. time, save-all-structures-to-notes). Details:
  `reports/ws-aibridge.md`, `reports/ws2-renderer.md`.

## WS3 — AI lesson lifecycle + paste studio revamp (FIXED & REVAMPED)

- ONE shared save path (`lib/lessons/save.ts`): schema-validated, fresh uuid,
  normalized blocks — used by AiStudio, ManualImport, MCP staged apply.
  Library updates reactively (useLiveQuery), newest-first, "just saved" chip
  (verified: 2 chips measured right after save); **Save & Open Lesson**
  navigates straight to `/learn/<id>` (verified), Save to Library stays with a
  toast.
- **Rich 3-step split studio**: Step 1 real packet summary + Copy Complete
  Prompt + collapsible raw inspector; Step 2 smart textarea (extracts JSON
  from prose/fences — verified with a wrapped paste) + instant Zod validation
  with friendly fix hints + "Copy Fix-JSON Prompt"; Step 3 **live visual
  preview with the real UI components** before saving (formula tiles, span
  chips, exercise census) + quick-edit. Five actionable states; zero-key Mode
  A is the primary path. Details: `reports/ws3-aistudio.md`.

## WS4 — Native AI prompt-copy/paste-back everywhere (BUILT)

- **Reader "AI Passage Mode"**: persisted sentence-by-sentence translations
  + color-coded grammar-structure spans inside the live passage + click-to-
  inspect explanations + vocab/culture notes; survives reload (verified);
  1-click "Turn This Passage Into a Structure Lesson" → `/learn?prefill=…`
  with structures+vocab (all four generator inputs verified pre-filled).
- **Dictionary "AI Deep Dive"** on every word/character entry: usage guide,
  near-synonym comparison (更 vs 很 vs 最), collocations, mistakes,
  personalized examples; persisted per `[targetType+targetKey]` (verified
  across reload with zero AI calls); WordInspector gained Save-to-Notes.
- **HSK Curriculum Advisor** ("AI: Recommend & Assign Next HSK Lesson" on
  dashboard + /progress): packs real readiness/known/weak/mastered evidence;
  validates strictly (an under-length paste was rejected with a friendly
  hint during live verification); recommendation persisted in db.meta;
  Accept & Start opens the generated lesson immediately (accept-path id bug
  found by live verification and fixed to mint fresh uuids) or prefills the
  generator from the lesson plan. Details: `reports/ws4-ai-surfaces.md`.

## WS5 — Notes revamp: personal study hub (BUILT)

`/notes` is now the Master Study Board — five tabs (All / My Notes & Sections
/ Hanzi & Vocab Groups / Saved From Lessons / Imported Docs / Textbooks),
custom Sections/Notebooks with counts + color accents + search + tags,
multiple free-form Markdown notes, user-created Hanzi/Vocab/Structure groups
(manual items, personal notes, reorder, move, practice-in-review, AI lesson),
and the shared **SaveToNotesPopover** (Note append / Section / Group with
`sourceLessonId` backlink / create-new) consumed by lesson blocks and the
WordInspector. OCR/PDF ingestion demoted to one import source among others.
Dexie v7 adds `noteSections`, `vocabGroups`, `aiEnrichments`,
`passageAnalyses` (backup whitelist extended). Full live round-trip verified
including reload persistence. Details: `reports/ws5-notes.md`,
`reports/ws-data-layer.md`.

## WS6 — Visual revamp (BUILT)

- Materiality system: warm stone-paper canvas `#F2EDE4`, ivory sheets
  `#FDFBF7`, recessed ink-wash wells `#E9E3D7`, micro-elevation on tactile
  cards, Deep Lacquer Ink `#1A1D21` hero ribbons, carved cinnabar `#B83B32`
  seal badges, classical dividers + double-hairline framing.
- Wave-2 CSS contract classes (`.hl-frame/.hl-slotA/.hl-slotB/.hl-slotC`,
  underline/hover/dim variants, `.sheet-tactile`, `.frame-double`,
  `.divider-classical`, `.page-display`, `.hanzi-focal`, `.micro-label`,
  `.zh-example`) — consumed by the lesson renderer, reader, dictionary.
- Dashboard: lacquer hero ribbon (carved 汉 stamp + classical divider) →
  tactile ivory sheets → recessed wells. Nav metrics unchanged (no tall-header
  regression). Typography scale enforced (26–32px display, 44–64px hanzi
  focal, 11px tracked micro-labels, 22–24px Noto Serif SC examples).
  Details: `reports/ws6-visual.md`.

## Integration-pass defects found by real-browser verification (fixed)

1. HSK accept lesson kept the payload placeholder id `ai_lesson` → now mints
   a fresh uuid (`aibridge/stores.ts`, test updated — 258/258).
2. Mobile shell: MobileNav rendered as a right-side flex sibling (squeezed
   191px) → shell now `flex-col md:flex-row`; verified full-width 390px
   bottom bar, five evenly-spread tabs.
3. Stale `#F7F5F0` in `manifest.ts`/`certs/renderer.ts` → `#F2EDE4`.

## Not verified / known limits (honest)

- Pen-pressure capture (no physical pen); Mode B with a real provider key
  (none exists in this environment — Mode B states degrade honestly);
  long-term real-handwriting accuracy is delegated to the local-only
  correction ledger; voice/tone paths unit-tested only this round.
- In the shipped build the Notes tab "just saved" style niceties and the
  sticky-lesson-footer overlap while scrolling is standard sticky behavior
  (verified no clipping at rest).
