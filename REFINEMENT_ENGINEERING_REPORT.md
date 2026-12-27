# HANZI LAB — Refinement Engineering Report (v2.0, 2026-12-26)

Third engineering pass: the seven-section refinement specification (recognizer provider
seam, free-draw UX, editable AI results, AI speaking practice, Notes/Scholar navigation,
full-product UI/UX audit, engineering gates). This report is the companion to
`FINAL_ENGINEERING_REPORT.md` (first pass) and `REPAIRS_ENGINEERING_REPORT.md` (second
pass); it is the source-of-truth document referenced by the vendored-recognizer license
ledger (`public/vendor/hanzi-lookup/README.md`) and `DATA_SOURCES_AND_LICENSES.md`.

Method: audit-then-fix. Every fix names a verified root cause; nothing is claimed that
was not run. Work was parallelized across sub-agents (audit pass A/B/C; fix waves
D–K) with `tsc --noEmit` + the vitest suite re-run after every wave.

---

## §1 — Free-draw recognizer: provider seam, WASM primary, honest fallback

**Provider seam (WORKING, live-verified in browser).** `src/lib/hw/recognizer.ts` keeps
the stable `rankDrawnStrokes()` interface; behind it a provider chain:

- **Primary — `hanzi_lookup` WASM**: the Rust crate's official wasm-pack build vendored
  unmodified at `public/vendor/hanzi-lookup/` (`hanzi_lookup.js` 5,166 B +
  `hanzi_lookup_bg.wasm` 740,534 B, sha256-hashed in the vendor README), loaded in a
  **Web Worker** (`public/workers/hanzi-recognizer.worker.js`) with init/loading/timeout/
  error status, a 15 s boot timeout, and per-candidate `provider` stamping. Live
  browser verification during this pass: *"Recognizer: hanzi_lookup (WASM) — ready ·
  fallback matcher built"* (desktop and 390 px mobile).
- **Fallback — geometric matcher v2** (`src/lib/hw-recognizer.ts`): answers during
  WASM load, on worker failure, on zero-candidate results. Failed state surfaces an
  explicit Retry that disposes and re-inits the worker. The canvas is never blocked by
  recognizer boot (prewarm is fire-and-forget; fallback answers immediately).
- **Candidate shape preserved**: character, score, confidence, rank, stroke count,
  uncertainty (+ margin, provider, strokeCountMissing).

**Input conditioning** (`src/lib/hw/hw-input.ts`): 3-point moving-average smoothing
(endpoints fixed), duplicate-point dedup, stray-tiny-stroke rejection with user
feedback, stroke order + direction preserved, single union-bbox normalization that
keeps relative stroke positions (test-locked), and incremental re-ranking after every
completed stroke (also on undo/clear). Pointer metadata (type/pressure/timing) carried
through when present, never required.

**Real-accuracy measurement (not synthetic).** `src/lib/hw/ledger.ts` + the corrections
ledger (Dexie `hwCorrections`): every candidate selection and every typed lookup writes
a full-protocol row (including accepted top-1, so denominators are real). The
Recognition Report panel (`src/components/handwriting/RecognitionReportPanel.tsx`)
computes **top-1 / top-5 from real ledger rows only**, and renders two strictly
separated sections: "Real user samples (local ledger, never uploaded)" vs "Synthetic
self-check (font medians — NOT human handwriting)". Rows are local-only; nothing is
uploaded. Tests cover seam selection, fallback, conditioning, ledger math
(`tests/hw-refinement.test.ts`, 20 tests).

**License compliance (fixed this pass).** The vendored build is **code: GNU LGPL-3.0**
+ **embedded stroke data: Arphic Public License** (9,507 chars, Make-Me-a-Hanzi
`graphics.txt`), both license texts shipped, upstream commit + sha256 hashes recorded.
This pass added the missing central-ledger entries: `DATA_SOURCES_AND_LICENSES.md`
(row + honest two-provider architecture statement), Settings → Licenses (8th row; the
"7 datasets" badge corrected to 8), corrected the stale "(MIT) — Not used" claim in
`HANDWRITING_BENCHMARK.md` (which now also states all its numbers measure the
fallback matcher), and repointed the vendor README to this report.

**Scope honesty.** PaddleOCR-class engines are image OCR for the photo-OCR sidecar,
not online stroke recognition — not used, not claimed.

## §2 — Free-draw UX (verified item-by-item)

A read-back audit confirmed every requirement with file:line evidence; the one gap
found (no explicit rank numeral) was fixed this pass (mono rank digit in each
candidate tile). Current state: candidate strip with 76 px touch targets, per-candidate
confidence %, stroke count, uncertain-dot + dashed outline and plain-language tooltip;
plain-Chinese uncertainty paragraph ("Too close to call between X and Y — add another
stroke, or pick the right one below"); pointer-events-only canvas (mouse/touch/stylus,
`touch-action:none`, pointer capture, pressure when present); Undo/Clear/candidate
selection/typed lookup all visible with keycap hints and keyboard operation (Z/X,
arrows+Enter, sr-only live region); five distinct recognizer status lines (ready /
loading-with-fallback-note / failed+Retry / idle / fallback) plus strip-level
"Ranking…" vs "Loading the recognizer module — keep drawing"; non-blocking init;
detail panel updates in place with a fixed-size skeleton (stale-metadata flash only,
no layout jumps); built entirely on the app's design tokens.

## §3 — AI results are editable; raw vs edited separation; five states

- **Lessons**: AiStudio preview-before-store (Store as-is / Store lesson /
  Regenerate / Discard) with an explicit empty-state card; LessonDraftEditor
  (structured + JSON + live Zod validation with field-adjacent issues for
  title/subtitle/objectives/targetVocab and blocks); LessonLibrary in-place edit
  ("Save edits (v+1)", Regenerate, New variation, Duplicate); pristine AI output
  preserved in `db.meta` under `ai-original-lesson-<id>` ("Show original generated
  JSON (preserved)"); BridgeDrawer edit-before-approve + Approve/Reject/Undo; the
  runner now **really re-validates on open** (`lessonSchema.safeParse` + persistent
  issue banner listing concrete paths) — a previously false claim, made true.
- **Translation (new this pass)**: `aiOriginal` preserves the raw AI output under a
  user edit; **Revert to AI** restores it; Retry re-fetches **without discarding the
  edit** (fresh output refreshes the preserved original, the edit stays displayed);
  the inaccurate "stays in the cache below" note replaced with accurate copy. The
  online tier now reports a three-class failure taxonomy — **provider / network /
  malformed** (`translateOnlineOutcome` in `src/lib/translation/translation.ts`) with
  distinct UI states and notes; 8 new tests (`tests/translation.test.ts`). Raw-vs-
  edited lives in the per-sentence in-memory cache by design (session-scoped surface);
  lessons/speaking persist both (below).
- **Speaking**: `SpeakingExerciseRow.originalJson` + `editedAt` separate raw and
  edited in Dexie v6.
- **Manual/offline flows** remain fully usable with zero AI keys (handoff prompt copy,
  Manual Import, offline gloss tier, bridge Mode A).

## §4 — AI speaking practice (real workflow, honest capabilities)

`speakingPracticeSchema` (Zod): prompt, chinese, pinyin, translation, vocabularyNotes
(1–8), toneFocus (1–5), optional grammarFocus/followUps, dimension, source. The
learner can regenerate, edit the prompt (editable structured editor), replay
reference audio, record an answer, and get feedback (ASR char-diff, advisory F0
sparkline + coaching cue, self-assessment). **Four separately reported capabilities**
(TTS / ASR / F0 / mic permission) with real availability probing — verified live
(two banners + studio gate). Permission flow: real request button with in-flight
state, prior-denial detection via the Permissions API, browser-specific recovery text
(Firefox/Safari/Chrome-Edge), Try-again, and a non-dead-end "unavailable" path (replay,
read aloud, self-assess). Manual self-assessment never fabricates scores; this pass
also fixed the optimistic "recorded" UI — persistence now completes **before** the
recorded state renders, with retry banners on failure (both studios), and the
SentenceStudio mic gate now shares the same browser-specific recovery helper.
Curriculum integration: lesson generation can embed one speaking exercise
(`genspec.ts`), lesson pages deep-link `/speaking?lesson=<id>`, exercise blocks link
`/speaking?q=…` "Practise in Speaking Studio", lesson anchors drive
grammarTargets/knownVocab, and generation goes through the same provider config,
spend cap, one repair retry, staged apply/undo as every other task. 11 tests.

## §5 — Notes/Scholar top navigation (root cause, fixed)

Root cause: the `/notes` page is the only full-height grid route with a spanning
header and **no explicit row template** — CSS Grid's default stretch distributed
leftover viewport height equally across the two implicit auto rows, so the header
band ballooned (~320 px on short content) while sibling routes' headers stayed
content-sized. Fix (one class, no negative margin, no hard-coded height):
`lg:grid-rows-[auto_minmax(0,1fr)]` — header back to content height, panes absorb the
rest via their existing `min-h-0` scroll discipline. **Live measurement this pass:
47.5 px header band** (shell TopBar: 52 px), mobile unaffected. No other route had
the defect (verified across all `(app)` routes).

## §6 — Full-product UI/UX audit + fixes (39/39 closed)

Read-only audit (`reports/audit-uiux.md`, 269 lines): every page + primary component
read; every finding verified in code with file:line. Totals: **2 HIGH, 18 MEDIUM,
19 LOW — all 39 now fixed** across waves D–K:

| Wave | Closed |
| --- | --- |
| D — review dead ends | exercise-error dead end (HIGH: Retry/Skip, honest keycaps), session-start catch + retry |
| E — exam runner | finish() stuck-spinner (HIGH: try/catch/finally + banner + Retry), finish-with-blanks gating per contract, mount-error surfacing |
| F — inspector/reader/bridge | WordInspector stuck skeleton + guarded study actions, Reader destructive-op catches, BridgeDrawer busy/disabled/single-flight + pending pre-checks |
| G — license ledger | DATA_SOURCES_AND_LICENSES row + architecture text, LicensesTab 8th row + badge, HANDWRITING_BENCHMARK status correction, vendor README pointer |
| H — speaking persistence | persist-before-UI (both studios), SentenceStudio mic recovery parity, saveExercise guard |
| I — learn/OCR polish | candidate rank numerals, AiStudio explicit empty state + store catches, LessonLibrary catches, **real runner re-validation**, OcrPipeline send errors + per-word best-effort sightings |
| J — remaining mediums | rateCard unsaved-rating notice, handwriting add-track catch, notes discard catch, exam submit/abandon catches, IngestOverlay Retry/Dismiss + real tab name, CommandPalette copy fix |
| K — LOW sweep (14) | honest lookup failures (CharDetailPanel/DictionaryWorkspace/ReaderWorkspace), honest clipboard, report-panel catches, paste/onboarding/reset catches, free-writing min-chars gate, readiness captions, attempt-not-recorded warnings, Replay honesty on no-speechSynthesis |

Positive standards confirmed app-wide: the mic-permission class
(request-button + browser-specific recovery) exists everywhere — the audit found **zero**
permission-warnings-without-request-buttons; Dashboard/Progress/Context are
defect-free reference screens.

## §7 — Gates (all run, actual numbers)

- `npx tsc --noEmit` → **0 errors** (whole project), re-run after every wave.
- `npm test` → **12 files / 133 tests, all passing** (~9.5 s): 36 original → 94 (pass 2)
  → **133** (this pass added 39: 20 hw-refinement, 11 speaking, 8 translation
  taxonomy). No existing test weakened.
- `npm run build` → green, **26/26 static/partial pages**.
- Production smoke (`npm start`): HTTP 200 on `/`, `/learn`, `/handwriting`,
  `/handwriting/ocr`, `/reader`, `/review`, `/dictionary`, `/progress`, `/settings`,
  `/exams`, `/speaking`, `/notes`, `/context`, `/api/providers`.
- Browser verification (headless Chrome, desktop 1440 px + mobile 390 px): WASM
  recognizer ready; notes header 47.5 px; speaking capability banners distinct;
  review/exams render with no dead ends; **zero page errors, zero console errors**;
  no horizontal overflow at mobile widths.
- `npm run lint` note: the project's `next lint`-era script is superseded by
  `eslint.config.mjs`; targeted `eslint <file>` runs on every touched file this pass
  show no new findings (a handful of pre-existing repo-wide warnings remain, unchanged,
  reported honestly).

## Known limitations (honest)

1. `HANDWRITING_BENCHMARK.md` numbers measure the **fallback geometric matcher**
   (synthetic perturbations of font medians). The WASM provider's real accuracy is
   measured only by the local corrections ledger as real samples accumulate; no
   human-labeled dataset (e.g. CASIA-OLHWDB) was available offline.
2. Translation raw-vs-edited lives in the per-sentence in-memory cache (session scope);
  it is not persisted across reloads — by design for a reader translation line, and
  the UI says so.
3. Photo OCR remains the manual/sidecar path; no OCR model benchmark is claimed.
4. Number-key (1–8) direct candidate selection is not implemented (arrows + Enter are;
  the spec listed number keys as optional).
5. Mid-session worker hiccups are visible per-candidate (provider tooltip) but not in
  the status line.

## Run commands

```bash
cd hanzi-lab
npm ci
npm run dev                     # http://localhost:3000
npm test                        # 133 tests
npx tsc --noEmit
npm run build && npm start
npx tsx scripts/hw-benchmark.ts # fallback-matcher synthetic benchmark
```

Provider setup unchanged: optional `OPENAI_API_KEY` / `HANZI_LAB_AI_KEY` (base
URL/model optional) for online tiers; everything else works with zero keys.

— End of refinement engineering report —
