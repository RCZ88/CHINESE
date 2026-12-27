# HANZI LAB — Full Product UI/UX Audit (v2.0 pass)

Scope: all 15 screen groups of `src/app/(app)/*` plus the shell, shared UI, AI-bridge flows and lesson blocks.
Method: full read of every page + primary components; targeted greps for `TODO|FIXME`, `catch`, `disabled`, `isLoading/loading`, `onError`, `.then(`, `.catch(() => …)`; every finding below was verified by reading the actual code path. Read-only audit — no files were modified.

Global pattern (applies to many findings below): async user actions invoked as `void fn()` / bare `async onClick` with **no try/catch**, so an IndexedDB/network rejection becomes an unhandled promise rejection with zero user feedback. Per finding we cite the highest-signal instances. No `TODO`/`FIXME` markers exist anywhere in `src/` — dead code was not found; the defects are behavioral.

---

## 1. Dashboard (`page.tsx` + `dashboard/*`)

**No verified defects.** Undefined-guard skeletons (`page.tsx:58-77`), honest empty state (`SkillMatrix.tsx:45-48`), honest Day-1 onboarding with error text and re-usable buttons (`Day1Onboarding.tsx:39-122`), loading states on every `useLiveQuery` (`ActivityLedger.tsx:45`, `SidePanels.tsx:35-46`). This screen is the reference standard for the rest of the app.

## 2. Reader (`reader/page.tsx` + `reader/*`, shared `WordInspector`)

- **MEDIUM — Silent failure of a destructive action (passage delete).**
  Location: `src/components/reader/ReaderWorkspace.tsx:222-226`, invoked fire-and-forget from `src/components/reader/PassageSwitcher.tsx:99`.
  What: `deletePassage` has no try/catch; if `db.passages.delete` rejects, the user gets no toast, no error, and the passage stays (looks like a dead button).
  Recovery: wrap in try/catch; on failure show a toast and keep the confirm state open.

- **MEDIUM — Stuck loading skeleton on inspector lookup failure (fake pending).**
  Location: `src/components/inspector/WordInspector.tsx:57-63` (`.then` with no `.catch`), skeleton at `:233-235`.
  What: if `lookupWord`/`getExamples` reject, `dictWord` stays `undefined` — the "Dictionary lookup loading" skeleton renders forever with no error state.
  Recovery: add `.catch(() => setDictWord(null))` so the honest "Not in the local CC-CEDICT index" branch renders.

- **MEDIUM — Study actions (`Add to FSRS review`, learner-state override) fail silently.**
  Location: `src/components/inspector/WordInspector.tsx:85-89` (`addToReview`), `:91-99` (`changeState`) — no try/catch, called directly from onClick (`:168`, `:194`).
  What: a Dexie failure (quota, locked DB) leaves the user with no feedback on the two primary study actions of the inspector.
  Recovery: try/catch with an inline error line/toast; mirror the pattern already used in `learn/blocks/BlockRenderer.tsx:222-224`.

- **LOW — Dictionary-index readiness promise never resets on failure.**
  Location: `src/components/reader/ReaderWorkspace.tsx:74-76` (`ensureIndex().then(...)` no catch), banner at `:387-390`.
  What: if the index build rejects, the "building dictionary index…" banner is shown forever (fake pending).
  Recovery: `.catch(() => setDictIndexReady(true))` (or a distinct error line) so the banner cannot stick.

- **LOW — Boundary edit ops can fail silently.**
  Location: `src/components/reader/ReaderWorkspace.tsx:229-251` (`boundaryOp`, no try/catch; `db.passages.update` + `logEvents` awaited).
  What: a persistence failure during merge/split leaves the tokens unchanged with no feedback (merge/split buttons appear dead).
  Recovery: catch + toast, keep selection.

## 3. Dictionary (`dictionary/page.tsx` + `dictionary/*`)

- **LOW — Index build failure leaves "building index…" forever.**
  Location: `src/components/dictionary/DictionaryWorkspace.tsx:39-41` (no `.catch`); blocking card at `:138-142` and caption at `:120-124`.
  What: same fake-pending class as the Reader: `indexCount` never becomes non-null on rejection.
  Recovery: `.catch` → set an error caption and un-block search (raw table lookups still work, per the banner's own text).

- **LOW — "Add char to FSRS review" tracks fail silently.**
  Location: `src/components/dictionary/CharDetailCore.tsx:70-86` (`addToReview`: try/finally, **no catch**).
  What: `busyTrack` resets but the user sees nothing on failure; the track buttons appear dead.
  Recovery: catch → toast/inline error (the codebase already does this correctly in `notes/ConfirmedWordInspector.tsx:54-63`).

## 4. Review (`review/page.tsx` + `review/*`)

- **HIGH — Exercise-generation error state is a dead end; the on-screen instruction is impossible to follow.**
  Location: `src/app/(app)/review/page.tsx:418-423` (error message: "Rate the card below to continue — or reload the page"), dock rendering `:442-451`, `rate()` guard `:219-221` (`ex.status !== 'ready'` returns), `canSubmit` `:139-154`, keyboard rating path `:303-311` (gated on `ans.submitted`).
  What: when `buildExercise` fails (`:131-133` sets `{status:'error'}`), `ans.submitted` is false, so the bottom dock renders the **disabled** "Submit answer" button and *never* renders `RatingBar` (it requires `ans.submitted`). There is no skip/next, no dismiss, and no error retry; keys 1–4 and Enter are all gated. The only exit is a full page reload — the state cannot resolve by any in-app path.
  Recovery: in the `ex.status === 'error'` state, render the RatingBar (or a "Skip this card" / "Retry exercise" action) so the promised continuation actually exists.

- **MEDIUM — Queue-load failure is completely silent.**
  Location: `src/app/(app)/review/page.tsx:102-114` (`start()`: try/**finally** without catch; invoked `void start()` at `:273` and via SessionIntro button `:330`).
  What: if `dueCards()` rejects, the intro stays up with no error state; the Start button just re-enables.
  Recovery: catch → error banner on the intro with retry.

- **MEDIUM — FSRS rating failure is swallowed (console only); session continues as if persisted.**
  Location: `src/app/(app)/review/page.tsx:238-245` — `catch (e) { console.error('rateCard failed', e); }`.
  What: the user's rating is not written to the scheduler, the summary still counts it, and no warning is shown (data-integrity silent failure).
  Recovery: surface a non-blocking toast ("rating not saved — it will reappear as due") or a retry.

- **LOW — Replay button is a silent no-op without speechSynthesis.**
  Location: `src/components/review/exercise-data.ts:267-274` (`speakChinese` returns silently), Replay button `src/app/(app)/review/page.tsx:386-394`.
  What: on browsers without `speechSynthesis`, clicking Replay gives zero feedback (unlike `SpeakerButton`, which honestly disables itself with a title — `src/components/ui/SpeakerButton.tsx:43-44`).
  Recovery: detect and disable/title the Replay button, or toast once.

## 5. Lessons (`learn/page.tsx`, `learn/[id]/page.tsx` + `learn/*`, `learn/blocks/*`)

- **MEDIUM — Storing a generated/edited lesson fails silently (storePreview / storeAnyway).**
  Location: `src/components/learn/AiStudio.tsx:275-300` (`storePreview`) and `:308-325` (`storeAnyway`) — try/finally **without catch**, invoked as `void storePreview(draft)` (`:531`, `:537`) and `void storeAnyway()` (`:510`).
  What: a thrown `storeAiLesson` (DB error) leaves the draft on screen with no toast/error card — the user believes the store flow simply did nothing.
  Recovery: catch → reuse the existing `error` state (`GenerateError`) + toast.

- **MEDIUM — Duplicate-override regeneration has no error handling.**
  Location: `src/components/learn/LessonLibrary.tsx:236-242` (`retryWithOverride` — no try/catch; the warning card is already dismissed at `:239` when it runs).
  What: if the forced regeneration throws, the warning is gone and nothing happens — silent no-op on a primary action.
  Recovery: catch → re-show the warning with the error, or toast.

- **LOW — `applyRowEdit` (structured lesson edit) silently fails.**
  Location: `src/components/learn/LessonLibrary.tsx:264-284` — try/finally, no catch.
  Recovery: catch → toast (the non-throw failure branch at `:278-280` already toasts correctly).

- **LOW — Lesson exercise persistence is fire-and-forget with no error surface.**
  Location: `src/app/(app)/learn/[id]/page.tsx:183-214` (`onExerciseResult`, awaited DB writes, no catch) invoked as `void onResult(...)` from `src/components/learn/blocks/ExerciseRunner.tsx:141` (and rubric path `:638`).
  What: the verdict UI is set locally *before* persistence (`ExerciseRunner.tsx:134-144`), so a DB failure still shows a graded verdict that was never recorded.
  Recovery: await + catch with a warning toast; disable retry/persist conflicts.

- **LOW — free-writing submit ignores the minimum-character rule.**
  Location: `src/components/learn/blocks/ExerciseRunner.tsx:543-551` — the char counter (`:544-546`) shows "0/30 chars (minimum)" while the Submit button stays enabled; grading then marks it wrong for length with no way to know beforehand.
  Recovery: disable Submit until `displayText.trim()` length ≥ `ex.minChars` (or a title explaining the rule).

- **LOW — Guided-Practice quiz completion records silently fail.**
  Location: `src/components/handwriting/GuidedPractice.tsx:184-204` (`recordQuizComplete`: `await db.attempts.put` + `applyAttemptEvidence` with no catch, invoked `void recordQuizComplete(...)` at `:218`).
  What: on failure the promised "attempt recorded" toast never appears and nothing else is shown.
  Recovery: catch → toast.

## 6. Handwriting (`handwriting/page.tsx` + `handwriting/*`)

- **MEDIUM — "Add to review (handwriting track)" fails silently.**
  Location: `src/components/handwriting/FreeDrawStudio.tsx:259-266` (`addHandwritingTrack` — no try/catch; success toast is *after* the await so on failure nothing shows), button at `src/components/handwriting/CandidateStrip.tsx:56-64` wired via `void addHandwritingTrack(c)` (`FreeDrawStudio.tsx:311`).
  Recovery: catch → toast (compare `learn/blocks/BlockRenderer.tsx:212-225` which handles the same call correctly).

- **LOW — Character detail panel: lookup failure fakes "not in dictionary" and add-to-track is unprotected — 2 instances.**
  Location: `src/components/handwriting/CharDetailPanel.tsx:41-58` (`void load.then(...)` — no catch → `word` stays `undefined` and the panel renders the false verdict "no dictionary entry for this character" at `:102`); `:77-81` (`addToTrack` no catch; buttons `:159-169`).
  Recovery: `.catch` → null the data and show an honest error; wrap `addToTrack`.

- **LOW — Recognition report self-check / ledger clear have no error handling.**
  Location: `src/components/handwriting/RecognitionReportPanel.tsx:49-82` (`runSelfCheck` try/finally without catch), `:84-87` (`clearLedger`, no catch).
  Recovery: catch → inline note in the report panel.

## 7. Handwriting OCR (`handwriting/ocr/page.tsx` + `OcrPipeline.tsx`)

- **MEDIUM — "Send confirmed text" (send-to-Reader) fails silently.**
  Location: `src/components/handwriting-ocr/OcrPipeline.tsx:216-254` (`doSend`: try/**finally** without catch; success toast at `:242-246` only after the awaits), invoked `void doSend(false)` (`:262`) and `void doSend(true)` (`:559`).
  What: if `db.passages.put` or any `recordSighting` throws, rows remain, nothing is sent, and the user gets no error — the primary action of the screen appears dead.
  Recovery: catch → toast + keep rows; consider partial-send reporting.

- **LOW — Manual parse path unprotected.**
  Location: `src/components/handwriting-ocr/OcrPipeline.tsx:183-203` (`parseManual` awaits `ensureSegmenter()` with no catch; invoked `void parseManual()` at `:470`).
  Recovery: catch → inline error under the textarea.

## 8. Speaking (`speaking/page.tsx` + `speaking/*`)

- **MEDIUM — Self-assessment "recorded" UI is set before the DB write (fake success) — 2 instances.**
  Location: `src/components/speaking/SentenceStudio.tsx:428-445` — `setSelfRating(rating)` at `:430` precedes `await db.attempts.put` (`:432-440`); no catch.
  Same pattern: `src/components/speaking/AiSpeakingPractice.tsx:339-357` — `setSelfRating(rating)` at `:342` precedes the awaited `db.attempts.put` (`:343-354`); the confirmation text at `:781-785` renders regardless.
  What: if the write fails, the UI claims the attempt was recorded ("counting as a correct speaking attempt").
  Recovery: await first (or catch → revert the selection + toast).

- **LOW — Copy button fakes success.**
  Location: `src/components/speaking/AiSpeakingPractice.tsx:284-288` — `void navigator.clipboard?.writeText(...)` then unconditional `showToast('Copied the exercise JSON.')`.
  What: no result check, no fallback — the success toast can lie (and there is no manual-copy fallback shown).
  Recovery: use the existing `copyText` helper (`src/components/learn/toast.tsx:62-84`) which returns an honest boolean.

- **LOW — Save-to-library fails silently.**
  Location: `src/components/speaking/AiSpeakingPractice.tsx:260-271` (`saveExercise`: `await db.speakingExercises.put` with no catch; success toast after).
  Recovery: catch → toast.

## 9. Notes (`notes/page.tsx` + `notes/*`)

- **MEDIUM — Extraction-row "Discard" fails silently.**
  Location: `src/components/notes/ExtractionLedger.tsx:167-169` (`onDismiss` — `await db.extractions.update` with no catch, wired directly to the row button at `:368`).
  What: the row stays un-discarded with no feedback. (Confirm/Batch-confirm paths at `:155-189` handle errors correctly — only dismiss is unprotected.)
  Recovery: catch → toast.

- **LOW — Pasted-text ingestion unprotected.**
  Location: `src/components/notes/SourcesPane.tsx:83-96` (`savePaste` — no try/catch; async prop invoked synchronously from `PasteForm` at `:288`).
  Recovery: catch → toast (file ingestion at `:53-81` already models this correctly).

## 10. Progress (`progress/page.tsx` + `progress/*`)

**No verified defects.** KPI strip, matrix, export and baseline import all use try/catch + toasts (`page.tsx:79-119`); `OverrideDrawer` is exemplary (Esc/backdrop close `:56-63`, error toast `:93-97`, busy spinner, pagination guards, empty state `:175-179`).

## 11. Settings (`settings/page.tsx` + `settings/*`)

- **LOW — Onboarding-reset fails silently.**
  Location: `src/components/settings/StudyTab.tsx:53-59` (`resetOnboarding` — no try/catch; `void resetOnboarding()` at `:164`).
  Recovery: catch → inline FeedbackLine error.

SpeechOcrTab and DataBackupTab handle all errors with notes/toasts (`SpeechOcrTab.tsx:86-123`, `DataBackupTab` catch blocks at `:70/131/151`); the mic permission card has a real `request()` button in every state (`SpeechOcrTab.tsx:103-123`, `:218-225`) — the permission-warning-without-request-button class does **not** occur in this app.

## 12. Exams (`exams/page.tsx`, `exams/run/[id]/page.tsx` + `exams/*`)

- **HIGH — Failed grading leaves the runner stuck on "grading…" forever.**
  Location: `src/components/exams/ExamRunner.tsx:115-167` — `finish()` sets `setPhase('finishing')` at `:119` *before* six unguarded awaits (`verificationHashOf` `:143`, `db.examRuns.put` `:144`, `db.attempts.bulkPut` `:156`, `recordAttemptOutcome` loop `:157-159`, `logEvents` `:160`); no try/catch/finally, nothing resets the phase.
  What: on any rejection the bottom dock permanently renders the spinner "grading…" (`:575-579`), the keyboard is gated off (`:389` `phase !== 'run'`), and the page's live query never flips to the results view. No retry, no dismiss, no back — unrecoverable without a reload (and the run stays half-written).
  Recovery: try/catch/finally; on error reset `finishingRef/phase`, show an error banner with Retry, and keep the partially graded row consistent.

- **MEDIUM — "Finish & grade" is unreachable when items are unanswered in the final section.**
  Location: `src/components/exams/ExamRunner.tsx:560-564` — button rendered only when `lastSection && answeredCount === items.length && phase === 'run'`.
  What: the section copy explicitly promises "unanswered items count as incorrect" (`:182`, `:473`), but with blanks in the last section the only exits are Abandon (no score — data loss of the attempt) or waiting for the timer. `nextItem`'s auto-finish (`:208-210`) requires submitting the very last item first.
  Recovery: render "Finish & grade (blanks marked incorrect)" whenever `lastSection` holds, matching the stated contract.

- **MEDIUM — Run preparation errors are swallowed by `.catch(() => undefined)`.**
  Location: `src/components/exams/ExamRunner.tsx:286-301` (mount effect; covers shuffle persistence, `sectionTimes` init, grading-context build).
  What: silent — a failed grading context means items grade with `?? false` defaults with no notice.
  Recovery: catch → examToast error; the toast infrastructure already exists (`:35`).

- **MEDIUM — Submit / abandon have no error handling (silent failures of primary actions).**
  Location: `src/components/exams/ExamRunner.tsx:236-258` (`submit()` — `await db.examRuns.update` after the verdict UI is already shown, no catch, invoked `void submit()` at `:396/566`), `:260-269` (`abandon()` — no catch; invoked `void abandon()` at `:548` so on failure the promised toast + `router.push('/exams')` never happen and the button looks dead).
  Recovery: catch → examToast; for submit, surface "answer not saved".

- **LOW — Readiness hints silently missing.**
  Location: `src/components/exams/ExamComposer.tsx:82-93` — `readinessForTrack(...).catch(() => undefined)`; the readiness line simply never renders.
  Recovery: catch → show "readiness unavailable" caption. (The analogous `ExamResults.tsx:187-195` `.catch(() => undefined)` only degrades an optional verdict line — acceptable.)

## 13. Context (`context/page.tsx` + `context/*`)

**No verified defects.** ImportTab/ExportTab catch every stage with `OfflineBanner`/toasts (`ImportTab.tsx:64-105`, `ExportTab.tsx:73-101`), dry-run-first wizard, reset actions, and KnowledgeTab's per-key enrichment catch (`:54-60`) is honest (absent enrichment is a valid state).

## 14. AI flows (`aibridge/*`, `learn/AiStudio.tsx`, `learn/blocks/*`, translation)

- **MEDIUM — Bridge drawer: validate-and-stage fails silently.**
  Location: `src/components/aibridge/BridgeDrawer.tsx:170-180` (`importPasted` — `await stageManualPasted` with no try/catch, wired directly at `:244`).
  What: a thrown error produces no `issues` and no feedback; step 2 just sits there.
  Recovery: catch → set `issues` with the error message.

- **MEDIUM — Approve/Reject/Undo lack error handling and busy states.**
  Location: `src/components/aibridge/BridgeDrawer.tsx:268-284` (inline `async` onClick for Approve & apply / Reject), `:309-310` (pending-queue Approve/Reject: `onClick={() => applyChangeset(cs.id)}` — async, unguarded, no disable/dedupe → double-click double-apply risk), `:348-357` (Undo batch — same).
  What: any rejection is an unhandled promise rejection with the drawer left open and no feedback on a data-mutating primary action.
  Recovery: try/catch + busy/disabled state per changeset; toast on failure.

(AiStudio's *generation* path is well covered — 503/422/429 branches with actionable copy and the manual fallback at `AiStudio.tsx:447-482`; `SentenceTranslation` has distinct loading/error/empty states with Retry/Translate buttons — `SentenceTranslation.tsx:74-100`.)

## 15. Shell (`shell/*`)

- **MEDIUM — IngestOverlay error state can never be dismissed, retried, or resolved — and points at a nonexistent settings tab.**
  Location: `src/components/shell/IngestOverlay.tsx:23-27` — on any pack/ingest failure it renders a fixed bottom-left "Local index error · Data packs unavailable — check Settings → Offline & Sync" banner (`:36-52`) that stays forever (no dismiss, no retry, `ensureDataPacks` is never re-run).
  What: (a) stuck error surface; (b) "Offline & Sync" is not a settings tab — the settings nav is Study / AI Providers / Speech & OCR / Data & Backup / Licenses / Diagnostics (`src/app/(app)/settings/page.tsx:20-29`), so the recovery instruction is unactionable.
  Recovery: add dismiss + retry, and point at the real tab (Data & Backup / Diagnostics).

- **LOW — CommandPalette empty state references the same nonexistent settings tab.**
  Location: `src/components/shell/CommandPalette.tsx:125-127` — "Settings → Offline & Sync" does not exist.
  Recovery: update the copy to the actual tab name.

AppShell itself is clean: due badge, staged-AI badge with actionable title, MCP pump failure is a documented quiet background catch (`AppShell.tsx:158-160`), mobile drawer/backdrop close correctly.

---

## Summary table

| Screen | HIGH | MEDIUM | LOW |
|---|---|---|---|
| Dashboard | 0 | 0 | 0 |
| Reader (incl. WordInspector) | 0 | 3 | 2 |
| Dictionary | 0 | 0 | 2 |
| Review | 1 | 2 | 1 |
| Lessons (learn + AiStudio + blocks) | 0 | 2 | 4 |
| Handwriting | 0 | 1 | 3 |
| Handwriting OCR | 0 | 1 | 1 |
| Speaking | 0 | 2 | 2 |
| Notes | 0 | 1 | 1 |
| Progress | 0 | 0 | 0 |
| Settings | 0 | 0 | 1 |
| Exams | 1 | 3 | 1 |
| Context | 0 | 0 | 0 |
| AI flows (aibridge) | 0 | 2 | 0 |
| Shell | 0 | 1 | 1 |
| **Total** | **2** | **18** | **19** |

## TOP-10 prioritized fixes

1. **Review dead-end error state** (`review/page.tsx:418-451`) — render RatingBar/Skip/Retry when `ex.status==='error'`; today the promised "rate the card below" cannot exist. (HIGH)
2. **ExamRunner stuck "grading…"** (`ExamRunner.tsx:115-167`) — try/catch/finally around `finish()`, reset phase on failure, error banner with Retry. (HIGH)
3. **ExamRunner "Finish & grade" gating** (`ExamRunner.tsx:560-564`) — allow finishing with unanswered items (blanks marked incorrect) per the stated contract. (HIGH-adjacent MEDIUM)
4. **Review `start()` silent failure** (`review/page.tsx:102-114`) — catch + error state with retry on the intro card.
5. **WordInspector study actions + stuck skeleton** (`WordInspector.tsx:57-99`) — `.catch` for lookups; try/catch + inline error for Add-to-Review / state override.
6. **BridgeDrawer Approve/Reject/Undo/Import** (`BridgeDrawer.tsx:170-357`) — busy states + try/catch; prevent double-apply on the pending queue.
7. **ExamRunner swallowed preparation errors** (`ExamRunner.tsx:286-301`) — replace `.catch(() => undefined)` with an examToast error path.
8. **Reader passage delete + boundary ops** (`ReaderWorkspace.tsx:222-251`) — catch + toast so destructive/edits cannot fail silently.
9. **Speaking self-assessment fake success** (`SentenceStudio.tsx:428-445`, `AiSpeakingPractice.tsx:339-357`) — persist first, then set the UI; catch with a toast.
10. **Silent primary-action persistence across OCR/Learn/Speaking** (`OcrPipeline.tsx:216-254`, `AiStudio.tsx:275-325`, `AiSpeakingPractice.tsx:260-271`, `LessonLibrary.tsx:236-242`) — add catch + toast to every `void fn()` store/send path.

Honorable mentions: IngestOverlay's permanent, mis-labeled error banner (`IngestOverlay.tsx:23-27`) and the stale "Settings → Offline & Sync" references (`CommandPalette.tsx:126`), plus the codebase-wide `void async-handler` pattern that produced most MEDIUM/LOW findings — a shared `guarded()` wrapper or `useAsyncAction` hook would eliminate the class in one pass.

---

### Cross-cutting observations (verified, not defects)

- **Positive standards worth copying everywhere**: mic-permission handling in `useSpeakingRecorder.ts` / `AiSpeakingPractice.tsx:689-719` (request button in unknown/prompt/denied states + browser-specific recovery text) and `SpeechOcrTab.tsx:103-123`; `SliceStatus`/`EmptyStateCard` honest states; `copyText`'s never-fake-success clipboard fallback; `ExerciseRunner`'s stored-result re-display and retry.
- The historical `ensureItem` re-insert ConstraintError (documented in `reader/learnerCompat.ts:7-15` and `CharDetailCore.tsx:29-31`) is **fixed** in the lib (`learner/model.ts:26-28` now uses the compound `[type+key]` index added in `db.ts:119-122`); the compat shims remain as harmless dead weight.
