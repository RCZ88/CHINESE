# Stream G — Targeted Practice System (V4 workstream)

Task ID: v4-g · Agent: Stream G (Targeted Practice) · Status: COMPLETE

## Files created (all mine — no other stream's files touched)

- `src/lib/practice/builder.ts` — queue builder for all 9 PracticeKinds
- `src/lib/practice/session.ts` — session lifecycle + deep-link parser
- `src/app/(app)/practice/page.tsx` — launcher / config / runner / summary flow
- `src/components/practice/LauncherGrid.tsx` — launcher cards w/ live counts
- `src/components/practice/PracticeRunner.tsx` — item-by-item runner (8 exercise UIs)
- `src/components/practice/HandwritingQuizCard.tsx` — hanzi-writer quiz (local charGraphics only)
- `src/components/practice/PracticeSummary.tsx` — per-concept outcome table + weak-key chips
- `tests/practice.test.ts` — 32 vitest tests (fake-indexeddb)

## API surface

**builder.ts**
- `buildPractice(kind, opts?) → Promise<PracticeQueue>` — `{kind, items: PracticeItem[]}`;
  `opts = {length? (1..40, default 12), focusKeys?, dimension?, track?, lessonId?, seed?}`.
- `PracticeItem = {key, dimension, exercise, itemId?, grader, meta?}` — key is the concept key
  (`word:学习` / `character:学` / `grammar:G-geng` / `tone:2-3` / `tone:sandhi-yi` / `passage:<id>`).
- `validateQueue(queue) → string[]` — safeParse of every non-handwriting exercise against
  `exerciseSchema` + answerIndex range check. Used by tests; `buildPractice` warns in dev.
- `practiceCounts() → Record<PracticeKind, number>` — bounded live counts for launcher cards.
- `PRACTICE_KINDS`, `PRACTICE_LABELS`, `wordOfKey`, `MAX_QUEUE`, `DEFAULT_QUEUE`.
- Handwriting items are `{kind:'handwriting', char}` pseudo-exercises — deliberately skip zod;
  the runner renders the writing quiz directly.

**session.ts**
- `startPractice(kind, opts?, origin?) → PracticeSessionRow` (ulid id, human title w/ focus, config,
  results [], persisted to `db.practiceSessions`).
- `recordPracticeResult(sessionId, item, correct, detail?)` — appends `{itemId, key, dimension,
  exerciseId, correct, at}`, writes an AttemptRow (kind mapped: tones→tone-drill,
  handwriting→handwriting-quiz, speaking→speaking-practice, else review), and applies
  `applyAttemptEvidence(item.itemId, item.dimension, correct)`.
  **FSRS cards are deliberately NOT rated** (practice ≠ review; no card due/lastResult/reviewLog
  changes — test asserts this).
- `finishPractice(sessionId) → {sessionId, kind, title, total, correct, byConcept[{key,correct,total}], weakKeys (<50%)}`.
- `practiceFromSearchParams(URLSearchParams|string) → {kind, focusKeys, lessonId?, origin?, length?} | null`
  — zod-validated; invalid known params reject the whole link.
- `sessionTitle(kind, focusKeys)`.

**/practice page** — phases: launch (LauncherGrid, live counts via useLiveQuery) → config
(length 8/12/20 Segmented + removable focus chips) → run (PracticeRunner) → done (PracticeSummaryView)
/ empty (per-kind honest guidance). Deep link `?kind=&keys=a,b&lessonId=&origin=&length=` starts
immediately (deferred one microtask; runs once). All async awaited; failures → inline retry banners
+ Toast; skip records nothing and is counted separately.

## Queue-building rules per kind

- **weak-vocab** — learnerItems with ANY dimension learning/dormant (stale-first, cap 60; focus
  keys accept raw/prefixed). Rotating kinds per word considered (livelock-safe fall-through):
  meaning MCQ (distractors from other items' meanings → HSK-band fallback) → pinyin cloze
  (grader `gradePinyinTyped`) → en-zh translation → sentence-order (real Tatoeba example,
  segmentit tokens). Concepts link via `learnerItemKey(type,key)` + itemId.
- **mistakes** — last 100 attempts !correct, grouped by concept (itemId; tone-drill attempts
  without itemId group by confusion cell `tone:heard-actual`). Rebuilds by attempt.kind:
  review/lesson-exercise/reader-quiz → dimension-appropriate MCQ/cloze/translation; tone-drill →
  tone MCQ; handwriting-quiz → handwriting pseudo-item; speaking-practice → speaking item.
  `lessonId` opt prefers that lesson's mistakes.
- **tones** — worstConfusions(6) → tone-discrimination MCQ ("which pinyin matches the FIRST
  syllable of <word>?", 4 retoneSyllable variants, correct = actual tone; drill words via
  wordsForPair on the confusion's tone pair in both orders) + sandhi MCQs via wordsForSandhi
  (realized tone computed with the codebase's applyToneSandhi). Empty db → empty queue, no crash.
- **grammar** — focus keys → weak grammar learnerItems → bounded rotation of GRAMMAR_PATTERNS.
  Near-miss matched to a real pattern example by CJK-overlap ≥ 0.6 → grammar-correction
  (wrong = documented mistake, correct = that example, explanation = the `why`); no usable pair →
  formula MCQ (this pattern's structure + 3 other patterns' structures).
- **listening** — example sentences of weak (then all tracked) words → listening MCQ
  (audioText = zh sentence, options = correct translation + 2-3 other examples' translations).
- **reading** — recent 3 db.passages → 2-3 literal-comprehension MCQs each ("Which sentence
  appears in 'title'?", distractors from other passages); single/absent passages → fallback
  example-sentence comprehension MCQs from weak words.
- **production** — weak words paired → free-writing prompts (minChars 30, sampleAnswer from a
  real example, self-assessed).
- **handwriting** — dueCards('handwriting') → per-CJK-char items; itemId = character item when
  tracked (GuidedPractice precedent) else the card's word item; correct = zero quiz mistakes.
- **mixed-review** — builds each other kind with per=ceil(len/8) (min 2), round-robin interleave, cap len.

## Handwriting / speaking handling

- Handwriting: HandwritingQuizCard follows GuidedPractice exactly — local `db.charGraphics`
  via charDataLoader (never network), quiz mode, Peek toggle, theme-aware rebuild, missing
  stroke data → honest message + runner Skip (no evidence). Recording only after quiz completes.
- Speaking: phrase + pinyin + translation + SpeakerButton + coaching; self-assessment buttons
  record the learner's own verdict (no fabricated grading), attempt kind `speaking-practice`.

## Gates

- `npx tsc --noEmit`: ZERO errors in Stream G files (remaining repo errors are in-flight
  streams B/F files: `src/components/learn/blocks/v2/dispatch.tsx`, `src/components/tutor/*`,
  `src/app/(app)/tutor/page.tsx`, `tests/lesson-v2.test.ts`, `tests/tutor-ui.test.ts`, plus a
  transient `src/lib/aibridge/tasks.ts` syntax error earlier in the run).
- `npx vitest run tests/practice.test.ts tests/fsrs.test.ts`: 37/37 GREEN (32 practice + 5 fsrs).
- Full suite at time of writing: 462 passed; 6 failures all in tests/planner.test.ts (Stream A)
  and tests/tutor-ui.test.ts (Stream F) — not mine.
- `npx eslint` on my files: clean. `/practice` smoke-tested via a temp dev server: HTTP 200,
  launcher grid SSR-renders.

## Notes for other streams / LEAD

- Deep-link contract: `/practice?kind=<PracticeKind>&keys=a,b&lessonId=…&origin=inspector|tutor|review|curriculum&originKey=…&length=1..40`.
  Tutor (F) can link `responseRef: {kind:'practice'}` sessions via this.
- Practice attempts land in db.attempts with kind review/tone-drill/handwriting-quiz/speaking-practice —
  the mistakes queue closes the feedback loop on wrong practice answers.
- No nav link to /practice was added (shell nav is LEAD-owned).
