# Stream E — UI Defect Elimination (audit-uiux.md v2.0 pass)

Task ID: `E-ui-defects` · Project root: `/home/z/my-project/work/hanzi-lab`
Prior records: `agent-ctx/2-a-notes-boards.md`, `agent-ctx/2-d-wiring.md` (wave 2 already shipped an
"audit hardening" pass — see "Survey result" below; this stream verified every finding, closed the
remaining gaps, extracted the testable predicates and added the shared guard hook).

## Survey result (IMPORTANT for other streams)

All 39 findings from `reports/audit-uiux.md` were re-verified against the current code. The wave-2
commit `9c72838` ("audit hardening") had already implemented the audit recoveries for **all 15 screen
groups** (review dead-end, ExamRunner grading/finish gating/prep/submit/abandon, Reader
delete/boundary/dict-index, WordInspector, Dictionary index/track, AiStudio saveLesson, LessonLibrary,
learn/[id] persistence, free-writing gating, GuidedPractice, handwriting trio, OCR send/parse,
speaking self-assessment/copy/save, notes dismiss/paste, StudyTab, ExamComposer readiness,
BridgeDrawer busy+catch, IngestOverlay dismiss/retry, CommandPalette copy). This stream:

1. created the mandated shared hook (`useAsyncAction`) that eliminates the fire-and-forget class,
2. closed the two gaps that remained (AiSpeakingPractice "Copy prompt" fire-and-forget clipboard;
   the review dock still rendered a lone disabled Submit in the `ex.status === 'error'` state — the
   audit §4 HIGH recovery now also lives in the sticky dock),
3. extracted the audit's gating logic as pure, exported, unit-tested predicates,
4. proved everything with tests + tsc.

## Files changed (defect files + new hook/test files only)

| File | Change |
|---|---|
| `src/components/ui/useAsyncAction.ts` | NEW — shared guarded-async hook (API below) |
| `src/app/(app)/review/page.tsx` | NEW exported `reviewDockAction()` predicate; the fixed bottom dock now renders Retry exercise / Skip this card when `ex.status === 'error'` (recovery is reachable even when the error card is scrolled away) instead of a lone disabled Submit |
| `src/components/exams/ExamRunner.tsx` | NEW exported `finishEligible(lastSection, phase)` predicate, used by the "Finish & grade" dock button (documents + enforces the blanks-are-incorrect contract) |
| `src/components/learn/blocks/ExerciseRunner.tsx` | NEW exported `freeWritingCharCount()` / `freeWritingSubmitReady()` predicates; counter, `disabled` and `title` all route through them (behavior unchanged: Submit disabled until trimmed code-point count ≥ minChars) |
| `src/components/speaking/AiSpeakingPractice.tsx` | `saveExercise` rewritten on `useAsyncAction` (`runSave`/`saveBusy`/`saveError`/`resetSave`) — busy now also disables the Save button (correct double-click semantics), error banner + Retry preserved verbatim; the manual-paste "Copy prompt" button now uses the honest `copyText` helper with a real success/failure toast (was `void navigator.clipboard?.writeText(...)` with zero feedback) |
| `tests/ui-defects.test.ts` | NEW — 16 pure-logic tests (no @testing-library installed → no render tests, per brief) |

Untouched (per constraints): `src/lib/planner`, `src/lib/lessons/v2`, `src/lib/knowledge`,
`src/lib/practice`, `src/components/tutor`, `src/components/practice`,
`src/lib/learner/summary.ts`, `src/lib/context/packet-v2.ts`, `src/components/settings/TutorPrefsTab.tsx`.

## Audit § → status checklist (all 39 findings)

- §2 Reader — deletePassage catch+opError+Retry ✓ (wave 2) · WordInspector lookup/study actions ✓
  (wave 2) · dict-index banner catch+Retry ✓ · boundaryOp catch+selection kept ✓
- §3 Dictionary — index build catch+Retry+unblocked search ✓ · CharDetailCore addToReview catch ✓
- §4 Review — HIGH dead-end: error card Retry/Skip (wave 2) **plus** dock recovery via
  `reviewDockAction` (this stream) · start() catch+intro banner ✓ · FSRS rating non-blocking notice ✓
  · Replay disabled+title without speechSynthesis ✓
- §5 Lessons — AiStudio saveLesson catch+toast+issues ✓ · retryWithOverride catch restores warning ✓
  · applyRowEdit catch+toast ✓ · learn/[id] onExerciseResult catch+persistence-warning toast ✓
  · free-writing minChars gating (now `freeWritingSubmitReady`) ✓ · GuidedPractice catch+toast ✓
- §6 Handwriting — FreeDrawStudio catch+toast ✓ · CharDetailPanel lookup catch+honest error+Retry,
  addToTrack wrap ✓ · RecognitionReportPanel self-check/ledger-clear opError ✓
- §7 OCR — doSend catch+sendError+Retry+partial-send sighting report ✓ · parseManual catch+inline
  error under the textarea ✓
- §8 Speaking — SentenceStudio persist-first + revert+Retry ✓ · AiSpeakingPractice persist-first ✓,
  Copy uses copyText ✓, save catch+Retry (now via useAsyncAction, plus busy-disabled Save) ✓,
  Copy-prompt honest clipboard (this stream)
- §9 Notes — ExtractionLedger onDismiss catch+toast ✓ · SourcesPane savePaste catch+toast+form stays ✓
- §11 Settings — resetOnboarding catch+inline FeedbackLine error ✓
- §12 Exams — HIGH finish() try/catch/finally + phase reset + finishError banner+Retry ✓ · Finish &
  grade reachable with blanks (now `finishEligible`) ✓ · prep errors surfaced (prepError banner+Retry,
  not `.catch(() => undefined)`) ✓ · submit/abandon catch+examToast ✓ · ExamComposer readiness
  error caption ✓
- §14 AIBridge — importPasted catch+actionError ✓ · approve/reject/undo try/catch + single-flight
  busy + disabled buttons + pending-status re-check (no double-apply) ✓
- §15 Shell — IngestOverlay dismiss+Retry+real tab ("Data & Backup") ✓ · CommandPalette real tab ✓

## useAsyncAction API

```ts
const { run, busy, error, reset } = useAsyncAction(fn, opts?);
//   fn:   (...args) => Promise<void>       the action to guard
//   opts: { onError?(err), toast?(message), message?: string }
//   run(...args): Promise<boolean>  — never rejects; true = success, false = failed/ignored
//   busy: boolean                   — true exactly during a flight (drives disabled)
//   error: string | null            — the caught error's message (render inline + Retry)
//   reset(): void                   — clears error, never clears an in-flight busy flag
```

Single-flight: a second `run` while busy is a no-op (double-apply prevention). The state machine
lives in the exported, framework-free `runGuardedAction()` / `asyncActionReset()` ( +
`ASYNC_ACTION_IDLE`), which is what the unit tests exercise in Node without a React renderer.
Callers wire their workspace toast via `opts.toast`, e.g. `(m) => examToast(m, 'error')`.

## Verification

- `npx vitest run tests/ui-defects.test.ts` → **16/16 pass** (hook engine ×6, reset ×1, review dock
  gating ×3, exam finish gating ×3, free-writing gating ×3).
- `npx vitest run tests/lesson-save.test.ts tests/notes-groups.test.ts` → **29/29 pass** (no
  regressions in touched areas). Extra: `tests/speaking-practice.test.ts` + `tests/ws4-surfaces.test.ts`
  → 30/30 pass.
- `npx tsc --noEmit` → **zero errors in this stream's files**. Remaining errors are other streams'
  in-progress files (reported, not fixed, per brief): `src/lib/context/packet-v2.ts` (7 errors),
  `src/lib/practice/builder.ts:534` (TS18048), `src/components/learn/blocks/v2/TabbedExplanationBlock.tsx:12`
  (TS2307 missing './dispatch').
- `npx eslint <my files>` → no new findings; 3 pre-existing `react-hooks/set-state-in-effect` errors
  and 3 pre-existing warnings from the wave-2 code (review/page.tsx:127, ExamRunner.tsx:348,
  AiSpeakingPractice.tsx:147 set-state-in-effect; ExerciseRunner window.location.href warning;
  AiSpeakingPractice unused pinyinForText import; showToast exhaustive-deps warning) — outside this
  stream's audit scope, left untouched.

## Not fixed (and why)

- Nothing from the audit remains unfixed. Deliberately NOT adopted: rewriting the already-correct
  BridgeDrawer approve/reject/undo guards and OcrPipeline doSend on top of useAsyncAction (they were
  fixed in wave 2 with correct per-action busy/error semantics; a rewrite would be churn with
  regression risk and no UX gain). The hook was adopted where it genuinely simplified a multi-state
  action (AiSpeakingPractice save) and is the standard primitive for future work.
