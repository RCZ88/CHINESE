# Stream H — Knowledge Inspectors & Multimodal Wiring (V4 wave 2)

Task ID: `v4-h` · Project: HANZI LAB V4 (/home/z/my-project/work/hanzi-lab) · Status: COMPLETE

## Files created (mine)

- `src/components/inspector/GrammarInspector.tsx` — full grammar-pattern inspector (see below).
- `src/components/inspector/practice-links.ts` — PURE deep-link route builders, no React/db:
  `practiceRouteFor(kind: PracticeKind, keys: string|string[])`, `speakingCharsHref(chars[])`,
  `handwritingCharHref(char)`, `learnLessonHref(lessonId)`, `normalizePracticeKeys`,
  `PRACTICE_KEYS_CAP = 40` (mirrors practice page split/cap). Safe to import from ANY
  component (inspectors + learn blocks already do).
- `tests/inspectors.test.ts` — 18 vitest tests (fake-indexeddb).

## Files modified (owned edits)

- `src/components/inspector/WordInspector.tsx` — added: optional `onNavigateWord` prop
  (additive — existing mounts untouched), "Practise this word" → `/practice?kind=weak-vocab&keys=<word>`
  (ONLY when the word is tracked or has review cards; otherwise a muted honest note),
  "Appearances" section (liveQuery `appearancesOf({type:'word'})`, lessons clickable → `/learn/<id>`,
  notes/passages/groups counted honestly, `lessonScanSkipped` disclosed), "Related vocabulary"
  chips (liveQuery `relatedVocabulary`, learner-state colored via dictShared `learnerStateChipClass`/
  `useLearnerStates`, click → `onNavigateWord` when provided else Link to `/dictionary?q=<w>`).
  All previous behavior preserved.
- `src/components/dictionary/CharDetailCore.tsx` — added: "Practise writing this character"
  button → `/practice?kind=handwriting&keys=<char>` (in the tracks block, both variants) and an
  "Appearances" mini-section (lessons whose vocab contains the char, clickable → `/learn/<id>`,
  full variant only). All previous features kept.
- `src/components/dictionary/DictionaryWorkspace.tsx` — `?grammar=<key>` now RENDERS
  GrammarInspector in the existing DockedInspector (replaces the old OfflineBanner notice).
  DetailTarget gained `kind:'grammar'`; the deep link seeds the navigation stack (initial load)
  and later `?grammar=` changes PUSH entries (Back works); related-pattern chips navigate
  in-dock via `openGrammar`. The old "grammar ships with lessons" banner became a small
  role=status caption shown only while the grammar target is open.
- `src/app/(app)/speaking/page.tsx` — `?chars=回,家,To` deep link: `charsParamToText` splits on
  `,，\s+`, keeps CJK chars, joins with spaces → fed to SentenceStudio as `initialText` through
  the SAME `?q=` flow (`initialText = q ?? charsText`, studio auto-selects 'sentence'). Non-CJK /
  empty lists → null (no fabricated session). Documented in the page header comment.
- `src/app/(app)/handwriting/page.tsx` — `?char=永` deep link: validated to first CJK char,
  selects the Guided tab, pre-loads the char, seeds the right detail panel; page restructured
  into a Suspense-wrapped `HandwritingWorkspace` (dictionary/speaking pattern) because
  useSearchParams needs the boundary.
- `src/components/handwriting/GuidedPractice.tsx` — ADDITIVE optional prop `initialChar?: string |
  null` (NOT in my original owned list but required by deliverable 5c's "set the guided-practice
  char state when provided"): validated to first CJK char; when present the component starts on
  the 'input' source with that char as target + inputText; absent/invalid leaves every default
  untouched. No other behavior changed.
- `src/components/learn/blocks/v2/ToneContourBlock.tsx` + `CharSequenceDemoBlock.tsx` — small
  "Practice these in the Speaking Studio" Link under the block (next/link, AudioLines icon,
  house chip styling) → `speakingCharsHref(block chars/syllable chars)` = `/speaking?chars=…`.
  Additive only; shell contract untouched (blocks still render standalone).

## GrammarInspector surface

Props: `{ patternKey: string; onOpenPattern?: (key: string) => void }`. Renders `grammarInspection(key)`
(C's lib, imported only): matched pattern header (pattern/pinyin/meaning/category badge; honest
"no pattern record" card when matchedBy 'none' — teaching lessons for the RAW key still list),
fuzzy-match ochre note, Formula card with near-miss notes, prominent **Practise this**
(primary button, `router.push(practiceRouteFor('grammar', canonicalKey))`, canonical =
`pattern.id ?? raw key`), **Add pattern to review** track picker shown ONLY when a grammar
learnerItem exists ([type+key] lookup on canonical AND raw key; `ensureReviewCard(item.id, track)`
duplicate-safe, WordInspector track-action pattern: busy guard + try/catch + inline error +
Dismiss), "Save pattern" SaveToNotesPopover (kind 'structure' payload), Lessons teaching it
(clickable `/learn/<id>`), Prerequisites & thread (lessonRelations via inspection data,
relation labels), Related patterns (chip → onOpenPattern, else Link `/dictionary?grammar=<id>`),
Worked examples (zh `.zh-example` + pinyin mono + en + SpeakerButton). Loading = skeleton,
load failure = role=alert + Retry, every empty section states its emptiness honestly.

## Practise-this actions shipped (where → route)

1. GrammarInspector "Practise this" → `/practice?kind=grammar&keys=<patternId>`
2. WordInspector "Practise this word" → `/practice?kind=weak-vocab&keys=<word>` (tracked only)
3. CharDetailCore "Practise writing this character" → `/practice?kind=handwriting&keys=<char>`
4. ToneContourBlock / CharSequenceDemoBlock links → `/speaking?chars=<chars>` (Sentence Studio)
5. HandwritingExerciseBlock's existing `/handwriting?char=` link now actually preloads (verified +
   wired, was previously ignored by the page).

## Verification

- `npx tsc --noEmit` — ZERO errors (whole repo).
- `npx vitest run tests/inspectors.test.ts tests/knowledge.test.ts` — 38/38 green.
- Full suite `npx vitest run` — 490/490 green (29 files), no regressions in other streams' tests.
- eslint on my files: clean, EXCEPT 3 pre-existing errors on lines I did not author
  (WordInspector.tsx:78 setAdded-in-effect + :167 Date.now purity — both original code;
  DictionaryWorkspace.tsx:48 setIndexError-in-effect — original code). These are the same
  react-hooks v6 compiler findings stream E is sweeping (22 app-wide); I introduced none.

## Skipped / notes for other streams

- **Skipped the "Grammar" search-mode chip** in the dictionary: the search box queries the
  CC-CEDICT in-memory index (words/characters only) — a grammar mode would need index
  integration outside my ownership. The `?grammar=` deep link is the wiring.
- Stream G's practice builder accepts bare focus keys (`学生`, `G-geng`, `学`) AND prefixed
  (`word:学习`, `grammar:G-geng`) — my bare-key routes verified against `focusPairs`.
- Stream LEAD: if you want WordDetail's related-vocab chips to navigate in-dock, pass
  `onNavigateWord={onOpenWord}` to WordInspector in WordDetail.tsx (I own WordInspector, not
  WordDetail — left unwired to respect boundaries).
