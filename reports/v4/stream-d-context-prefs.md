# Task v4-d — Stream D: Learner Context, Continuity & Preferences

Project root: `/home/z/my-project/work/hanzi-lab`
Agent: Stream D ("Context & prefs") of the 7-stream V4 parallel upgrade.
Status: COMPLETE. `npx tsc --noEmit` — ZERO errors in my files (13 remaining errors are all other
streams' in-flight files: `src/app/(app)/tutor/page.tsx` + `src/components/tutor/PlanActions.tsx`
(F, mid-edit), `src/components/learn/blocks/v2/dispatch.tsx` (B), `src/lib/planner/prompts.ts` (A),
`tests/lesson-v2.test.ts` (B) — reported, not fixed, per boundaries). ESLint clean on all my files.
`npx vitest run tests/context-v2.test.ts tests/context.test.ts` — 25/25 green (15 new + 10 existing;
the existing context suite stays green).

## Files created / extended (ONLY these — nothing else touched)

1. **`src/lib/learner/summary.ts`** (NEW) — completion summaries:
   - `buildCompletionSummary(lessonId): Promise<LessonCompletionSummaryRow | null>` — reads the
     lesson row + lessonProgress + its attempts (`db.attempts.where('lessonId')`, capped 600;
     progress `exerciseResults` fill in exercises that have no attempt row). Evidence-derived:
     `conceptsIntroduced` = objectives + word-order-formula/contrast-table block titles;
     `wordsEncountered` = targetVocab; `wordsDemonstrated` = target words whose exercise
     (matched heuristically: word appears in any learner-visible string of the exercise) was
     answered correctly at least once; `unresolved` = wrong words with NO later-or-equal correct
     attempt; `exerciseStats {total, correct, byDimension}`; `errors` = wrong attempts (bounded
     20) with the real exercise prompt (`kind · exerciseId` fallback);
     `recommendedNextSteps` = deterministic (chapter continuation via curriculumChapters
     wordlist, wrong-dimension practice suggestions, unresolved re-test, ≤5);
     `narrative` = 2–3 sentence English summary. Returns null for an unknown lesson.
   - `saveCompletionSummary(lessonId)` — builds + upserts `db.completionSummaries` (pk lessonId,
     generatedAt now) + one audit row (category 'learner-state', action
     'completion-summary-saved').
   - `completionSummariesFor({topicKeys?, vocab?, lessonIds?}, limit = 6)` — bounded retrieval
     (200-row recency window, orderBy generatedAt desc), filtered by vocab/topic overlap when
     given (concepts/structures contains-match + exact word match).
   - `recentCompletionSummaries(limit = 6)`.
2. **`src/lib/context/packet-v2.ts`** (NEW) — tutor context packet:
   - `TutorContextPacket` type exactly per spec: version 2, generatedAt, knownVocab
     ({word, meaning?, state?}[]|'missing'), weakItems ({word, dimension, state}[]|'missing'),
     recentMistakes ({prompt, response, expected}[]|'missing'), masteredGrammar (string[]|
     'missing'), dimensionCounts (`${dimension}:${state}` → count, flattened 11-dim snapshot),
     recentLessons ({id,title,completed,updatedAt,narrative?}[]|'missing', joined with
     lessonProgress + completionSummaries), completionSummaries ({lessonTitle, concepts,
     errors? compact}[]|'missing'), curriculumIndex? ({chapterTitle, lessonTitles}[]|'missing'),
     tutorPreferences? (only when configured), requestTopicKeys.
   - `buildTutorContextPacket(request, opts?)` — request is `string | TutorPacketRequest`
     ({text?, topicKeys?, vocab?}); the second arg accepts `TutorPacketOpts` **or a TutorPlan
     directly** (doc signature `buildTutorContextPacket(request, plan?)` — discriminated by
     schemaVersion+intent) so Stream F/A callers compile either way. Bounded: known 120 / weak
     24 / mistakes 12 / grammar 40 / recentLessons 8 / summaries 6 / chapters 20 / 12 titles per
     chapter. Every empty/unavailable collection is marked `'missing'` — NEVER fabricated.
     Summaries are matching-first (request topic keys), falling back to most-recent.
   - `packetLines(packet, budget = 2400)` — token-budgeted plain-text rendering: compact labeled
     sections (KNOWN VOCABULARY (N): … / WEAK ITEMS / RECENT MISTAKES / MASTERED GRAMMAR /
     DIMENSION SNAPSHOT / RECENT LESSONS / COMPLETION SUMMARIES / CURRICULUM INDEX /
     TUTOR PREFERENCES / REQUEST TOPIC KEYS), truncated values, `+N more` elision, sections
     skipped past budget; the header + REQUEST TOPIC KEYS line always render.
   - All bounded db lookups are LOCAL re-implementations (packets.ts untouched, per ownership).
     NOTE: `lessons` has no `updatedAt` INDEX — use toArray()+sort (Dexie orderBy on
     non-indexed fields throws), mirroring packets.ts.
3. **`src/components/settings/TutorPrefsTab.tsx`** (NEW, 'use client', default export) — full
   TutorPreferences editor: explanationLanguage (Segmented en/zh/mixed),
   chineseToEnglishRatio (0–1 range slider + % label + qualitative label), pinyinVisibility
   (always/new-only/hover/never), charBreakdown (Toggle), newVocabDensity, exerciseDifficulty,
   exampleDomain, explanationDepth, responseLength (Segmented), pronunciationEmphasis (Toggle),
   preferredModalities (multi-chip visual/auditory/reading/writing/kinesthetic). Reads via
   `getSetting()` (cancelled-guarded effect, load-error retry banner), saves the whole object
   via `saveSetting({ tutor })` in try/catch with busy state + inline "Saved" / error
   FeedbackLine. Exports `DEFAULT_TUTOR_PREFERENCES`. Styling matched to StudyTab
   (SettingsCard/FieldRow/MonoNote/FeedbackLine, stone-paper classes, .sheet-tactile chips).
   The lead wires the tab into settings/page.tsx (not edited by me).
4. **`src/lib/context/schema.ts`** (EXTENDED, additive) — new backup format pair following the
   CONTEXT_FORMAT/CONTEXT_SCHEMA_VERSION pattern: `BACKUP_FORMAT = 'HANZI_LAB_BACKUP'`,
   `BACKUP_SCHEMA_VERSION = 2` (v1 = the legacy unmarked Data & Backup payload),
   `BACKUP_TABLES` (the v1 twenty + sessions + the six db-v8 tables:
   curriculumNodes/lessonRelations/knowledgeEdges/tutorPlans/completionSummaries/
   practiceSessions), `BackupTable`, `FullArchivePayload` (marker keys optional; every table key
   PARTIAL so older backups stay valid), tolerant `fullArchiveSchema`
   (z.record(z.string(), z.unknown()) + refine ≥1 whitelisted table array). The CONTEXT pack
   (v1) is unchanged — the version bump applies to the backup format the extension defines.
5. **`src/lib/context/export.ts`** (EXTENDED, additive) — `exportFullArchive(opts?)`
   (serializes every BACKUP_TABLES table, rows as-stored so lessons `sections` round-trips
   intact; carries the v2 marker) + `fullArchiveJsonSize(payload)`. Existing exports untouched.
6. **`src/lib/context/import.ts`** (EXTENDED, additive) — `planFullArchiveImport(string | unknown)`
   (parse + table inventory, NEVER writes; detects 'full-archive' vs 'legacy-backup' vs
   'unknown'; notes unknown table keys; warns on newer schemaVersion), `applyFullArchiveImport(plan,
   {label?})` (NON-DESTRUCTIVE get→put upsert via bulkPut — same-primary-key rows overwrite,
   local rows not in the payload are kept, nothing cleared; idempotent; one audit row
   'full-archive-import'; throws with partial-restore honesty on per-table failure).
   Also appended the six db-v8 table names to `BACKUP_TABLE_HINTS` (wider detection). Existing
   context-pack import path untouched.
7. **`tests/context-v2.test.ts`** (NEW) — 15 tests, all green: summary from seeded
   lesson+progress+attempts (concepts/demonstrated/unresolved/byDimension/errors/next steps/
   narrative), unknown lesson → null, progress-only fallback, wrong-then-correct redemption,
   upsert overwrites stale row, completionSummariesFor vocab/topic/lessonIds filtering + recency,
   fresh-db packet marks every collection 'missing' + CJK-run topic extraction, seeded packet
   (known/weak/mistakes/masteredGrammar/dimensionCounts/recentLessons joined with narrative/
   matching summaries/curriculumIndex/tutorPreferences), packetLines labeled sections + missing
   rendering + char budget, full-archive round-trip (export → reset → import → sections + six
   new tables restored; re-apply idempotent), legacy v1 payload imports cleanly (new tables
   untouched), unrecognized payloads report issues.

## How missing collections are marked

Every collection field is a union with the literal `'missing'`. Each builder returns `[]` on
empty result OR db failure, and `buildTutorContextPacket` maps `length ? data : 'missing'` —
so an empty table, an unavailable table, and a bounded scan that found nothing all honestly
render `'missing'` (a count is never proof). `dimensionCounts` is `{}` when nothing is tracked;
`tutorPreferences`/`curriculumIndex` are simply omitted/`'missing'` when unconfigured/absent.

## Notes for other streams / gaps

- **Stream F (tutor UI)**: already calls `buildTutorContextPacket(text, plan)` + `packetLines(packet)`
  — both signatures work (string|object request; opts object OR TutorPlan as 2nd arg; packetLines
  accepts the packet + optional budget). Their remaining tsc errors (ModeBError import, `{}`
  placeholder packet state at page.tsx:242, LearnerContextPacket mismatch with A's
  compileInterpretationPrompt at :330) are theirs/inter-stream, not mine.
- **Stream C**: `curriculumIndex` is derived locally from `db.curriculumChapters` + lessons'
  `chapterId` (bounded) because `src/lib/curriculum/index-builder.ts` didn't exist while I built
  this. If C's `buildCurriculumIndex` lands, the lead may swap the local derivation for C's
  (shape `{chapterTitle, lessonTitles}[]` preserved) — my packet-v2 makes no other stream's import.
- **settings/page.tsx**: the lead wires `TutorPrefsTab` (default export, named export also
  available) — e.g. `{tab === 'tutor' ? <TutorPrefsTab /> : null}`.
- **DataBackupTab.tsx**: still exports its own v1 20-table archive (REPLACE semantics). My v2
  archive pipeline (exportFullArchive/planFullArchiveImport/applyFullArchiveImport) is additive
  and shape-compatible (marker keys are ignored by the v1 importer's table whitelist). The lead
  may point DataBackupTab at `BACKUP_TABLES`/`exportFullArchive` for the six new tables.
- Full-suite status at time of finishing: my 25 context tests green; other streams' suites
  (knowledge, hierarchy, aibridge-tasks, db-v7, practice, lesson-v2) red/in-flight —
  db-v7.test.ts asserts `db.verno === 7` (lead's v8 bump), the rest are C/B/A mid-edit files.
