# WS5 — Difficulty moved into the lesson (Stream 4)

## Model
`src/lib/lessons/difficulty.ts` (323): `LessonDifficulty`
(foundational|standard|challenging|stretch) with `LESSON_DIFFICULTIES` +
labels (domain/types.ts, lead-authored); LessonRow `difficulty` +
`difficultySource` ('ai' default, 'user' override), legacy rows backfill to
'standard'; `scaffoldingFor(tier)` — the exact flag matrix (full-ruby pinyin /
word-bank cloze / clickable glosses / structural hints → free-typed cloze /
pinyin hidden behind toggles / no hints / model answers behind post-submit
reveal); `setLessonDifficulty` (audited); deterministic `wordBankFor`;
`buildReAdaptPrompt` (companion-variant request via contrasts/deepens links);
preference helpers (`db.meta prefs:defaultLessonDifficulty`, 'auto' default).

## Runner integration (`/learn/[id]`)
Inline 4-tier segmented control under the masthead with the "AI chose X" /
"your choice" badge; `LessonDifficultyProvider` makes every block react
instantly (pure client state + a Dexie write — zero latency, offline-safe);
"Ask AI to re-adapt" opens the bridge drawer with the compiled request AND
copies it to the clipboard; `?resume=1` scrolls to the first incomplete
exercise with a flash ring. In-flight answers survive tier toggles.

## Block adaptation
ExerciseRunner: word bank + hint + gloss at foundational/standard;
challenging/stretch convert cloze to free-typed Chinese input and move English
support behind explicit reveals; stretch hides free-writing model answers
until after submission. ExamplesBlock/DialogueBlock: pinyin visibility by
tier (challenging+ behind per-item 「显示 pinyin」 toggles) with the
LessonFocusProvider span-linking fully intact. Standard-mode rendering is
byte-identical to v4 (lesson-render smoke tests).

## Settings
StudyTab "Lesson difficulty" card: `Auto (AI Decides)` default + tier options
with the caption that difficulty is chosen per lesson by the AI and adjustable
inside any lesson.

## Tests
`tests/difficulty.test.ts` (25). Live proof: verification steps 10 (popover
switch → CHALLENGING YOU persisted → runner header control → word bank
appearing live on Standard).
