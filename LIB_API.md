# HANZI LAB — Library API Reference (for screen builders)

Read this BEFORE writing any page. All lib modules compile clean and are live.
Full signatures are in the source; this is the contract cheat-sheet.

## Design tokens (globals.css — DO NOT redefine)

- Light "Xuan Paper": canvas `#F7F5F0`, surface `#FFFFFF`, rail `#F1EEE6`, subtle `#ECE8DE`, inspector `#FAF8F3`, hairline `#E3DFD6`, strong `#C9C3B6`, ink `#1A1D21`. Dark "Inkstone": canvas `#141618`, surface `#1C1F22`, border `#2C3035`, on-surface `#F1EEE6`.
- Semantic: jade `#2F6F5E` (mastered, soft `#E7F1EE`), ochre `#B57B2E` (learning, soft `#F8F0E2`), indigo `#3E5676` (new, soft `#EAEFF5`), cinnabar `#B83B32` (due/weak, soft `#F7EAE8`, ≤5% of screen area).
- Tailwind classes already exist: `bg-canvas`, `bg-surface`, `bg-rail`, `bg-subtle`, `bg-inspector`, `border-hairline`, `border-strong`, `text-ink`, `text-ink-2`, `text-ink-3`, `text-jade`, `bg-jade-soft`, `text-ochre`, `bg-ochre-soft`, `text-indigo`, `bg-indigo-soft`, `text-cinnabar`, `bg-cinnabar-soft`, `rounded-card` (4px), `rounded-chip` (2px), `font-hanzi`, `font-mono`, `state-change` (100ms), `drawer-enter` (180ms), `hanzi-reader` (22px/2.25 ruby), `.keycap`, `.hw-canvas`, `.focal-frame`, `.focus-ring`.
- NO box-shadows. NO rounded-full (except circular audio buttons). NO gradients/glassmorphism/mascots/XP. Inter for UI labels, Noto Serif SC for hanzi, JetBrains Mono for pinyin/FSRS numbers.

## Existing shared components (src/components/)

- `ui/TianZiGe.tsx` — `<TianZiGe char size showGuides/>`, `<TianZiGeRow chars onSelect/>` (multi-char tabs, stroke SVG from charGraphics via HanziWriter loadCharacterMedia or manual SVG).
- `ui/SealBadge.tsx` — `<SealBadge tone="solid|outline|jade|ochre|indigo|cinnabar">`, `<HskBadge level/>`, `<LearnerStateBadge state/>`, `<PosBadge/>`, `<ProvenanceBadge provenance/>`, `<ConfidenceBadge value/>`.
- `ui/StateProgressBar.tsx` — stacked jade/ochre/indigo segments.
- `ui/StateCards.tsx` — `<SliceStatus/>`, `<EmptyStateCard/>`, `<ProviderStatusBanner/>`, `<OfflineBanner/>`.
- `ui/DockedInspector.tsx` — desktop right dock ≥1024px, bottom-sheet below.
- `ui/controls.tsx` — `<SectionLabel>`, `<Segmented>`, `<Toggle>`, `<KeycapHint>`, `<NumberStat>`.
- `ui/SpeakerButton.tsx` — circular TTS button (speechSynthesis zh-CN).
- `ui/button.tsx` — `<Button variant="primary|outline|subtle|ghost|danger" size="sm|md">`.
- `inspector/WordInspector.tsx` — COMPLETE word inspector: dictionary senses, Tatoeba examples, track picker (4 FSRS tracks), learner-state dropdown (audited), constituent char TianZiGe row, context sentence, frequency badge. Props: `{ word, contextSentence?, onNavigateChar?, compact? }`. Use it in Reader dock and Dictionary entry.
- `shell/AppShell.tsx` — already handles nav/collapse/⌘K/mobile. Pages render inside it.

## db (lib/db/db.ts) — Dexie `db`

Tables: `dictionaryWords` (key `s`), `charMeta` (key `char`, fields `{radical, decomposition, strokeCount, fr}`), `charGraphics` (`char`, `st[]` SVG paths, `md` medians), `hskWords`, `examples` (`word`, `pairs: [zh,en][]`), `learnerItems` (id ulid; natural key `word:<key>`/`character:<char>`), `reviewCards` (id `<itemId>:<track>`), `reviewLogs`, `attempts`, `auditEvents`, `events`, `passages`, `documents`, `notes`, `extractions`, `lessons`, `lessonProgress`, `sessions`, `settings`, `meta`.

## Learner model (lib/learner/model.ts)

- `ensureItem(type:'word'|'character'|'grammar', key, {traditional?, hsk?, source?})` → `LearnerItem`
- `getItem(type, key)`, `recordSighting(type, key, source, {traditional?, hsk?})` — caps at Encountered.
- `setDimensionState(itemId, dim, state, updatedBy, ref?)`, `overrideDimension(type, key, dim, state)` — audited + event.
- `applyAttemptEvidence(itemId, dim, correct)`, `importBaseline(words, label)`, `decayStaleDimensions(days=90)`.
- `dimensionStateCounts()`, `countTrackedItems()`.
- 11 DIMENSIONS (`overall, recognition, meaning, pinyin, tones, listening, pronunciation, handwriting, reading, grammar, production`), states `unseen→encountered→learning→familiar→mastered (→dormant)`.

## FSRS (lib/fsrs/fsrs.ts) — anti-burnout track model

- `TRACKS`: `'recognition-listening' | 'recall-pinyin-tones' | 'production-cloze' | 'handwriting'`; `TRACK_LABELS`, `TRACK_DIMENSION` (primary dimension fed).
- `ensureReviewCard(itemId, track, {exerciseKind?})`, `addWordToReview(key, {track?, type?, traditional?, hsk?})`.
- `rateCard(cardRow, rating: 1..4|Grade, {exerciseKind?, response?})` → advances FSRS, writes attempt + event + audit, applies evidence + soft credit, buries siblings.
- `dueCards(track?, limit)` → ONE track per item per day (sibling burying), sorted by due. Returns `{...card, itemKey, itemType, traditional?}`.
- `dueCount()`, `dueByTrack()`, `tracksOfItem(itemId)`, `dueReasonText(card)`, `formatInterval(card)`, `RATING_LABELS`.

## Dictionary (lib/dictionary/dictionary.ts)

- `ensureIndex()` (121k entries in-memory), `lookupWord(s)`, `lookupCharMeta(char)`, `hskBandOf(word)`, `splitChars(word)`, `relatedCompounds(word, limit)`.
- `search(query, mode:'all'|'words'|'characters'|'radical'|'strokes', limit)` → `{words: SearchHit[], chars: CharSearchHit[]}` — frequency-ranked (SUBTLEX `word.f`, char `charMeta.fr`).
- `getExamples(word)` → Tatoeba `[zh,en][]` (max 6).
- `constellationFor(char, limitPerGroup=10)` → `[{kind:'prefix'|'suffix'|'inner'|'reversed', words: DictionaryWord[], partners?: Map<word,DictionaryWord>}]` — the Character Constellation.
- `reversedPartner(word)`, `buildSimplificationMap()`, `toSimplified(text)` (CC-CEDICT-derived trad→simp map — use for grading normalization).

## Segmentation & pinyin

- `segment.ts`: `ensureSegmenter()`, `segmentSentence(text)` → `SegToken[{text,isPunct,start,end}]`, `splitSentences(text)`, `mergeTokens(tokens,i)`, `splitToken(tokens,i,at)`.
- `pinyin.ts`: `numberedToMarked('zhu4 yi4')`, `syllableTone`, `toneSequence`, `pinyinForText(text, 'num'|'tone')`, `TONE_DESCRIPTIONS` (Chao), `applyToneSandhi(syls)` → per-syllable `{spokenTone, rule:'none'|'yi'|'bu'|'third-third'}`, `spokenPinyinString`.

## Analysis (lib/analysis/analyze.ts)

`analyzePassage(text, {recordSightings})` → sentences with tokens joined to dictionary + learner states + due set + counts (`known/learning/new`). Also exports `mergeTokens`/`splitToken` re-exports and `tokenStateColor`.

## Lessons (lib/lessons/schema.ts + grading.ts)

- Zod schema; `validateLesson(input, {dictionaryHas})` → `{ok, zodIssues, semanticIssues, lesson}`; `extractJsonFromText(text)`.
- Block types (allowlisted): `core-intuition, word-order-formula, word-order-transformer (steps[{en,zh,note?}], explanation), contrast-table, vocab-cards, examples, character-demo, character-anatomy (char, components[{char,role:'semantic'|'phonetic'|'component'}]), dialogue, exercise, recap`.
- `gradeExercise(ex, response, ctx?{simplify})` → `{tier:'deterministic'|'self-assessed'|'ai-rubric', correct, verdict, explanation, expected, response, rubric?}`. Load ctx: `const map = await buildSimplificationMap(); ctx = { simplify: (s) => ... }` — or just pass `{ simplify: (s)=>manualMap }`. Simplest: `const simp = await toSimplified.bind(null)` — see translation.ts usage.

## AI & translation (lib/ai/handoff.ts, lib/translation/translation.ts, /api/*)

- `buildHandoffFromState({sessionKind:'lesson'|'review'|'reader', errors[{prompt,response,expected}], targets[{word,pinyin?,meaning?}], focusNote?})` → copy-paste prompt string (includes strict JSON schema).
- `importHandoffResponse(pastedText, {dictionaryHas?})` → `{ok, lessonId?, zodIssues, semanticIssues}` — stores lesson.
- `translateWithTier(text, 'zh-en'|'en-zh')` → `{tier, translation?, gloss[{text,pinyin,gloss,isPunct}], note}` — offline gloss always; online via `/api/translate` (503 without key).
- `/api/providers` → AI server status; `/api/ai/generate` → lesson generation (POST contextPacket+request).

## Tone trainer (lib/tone-pairs/tone-pairs.ts)

- `TONE_PAIRS` (all 20), `SANDHI_DRILLS`, `drillFor(kind, label)` → `{kind, label, words[{word,pinyin,en,tones}]}` (real dictionary words).
- `recordToneObservation(heard, actual, pair)` → updates persisted confusion matrix + attempt + event. `getToneConfusion()`, `worstConfusions(n)`, `confusionTotal()`.

## OCR (registry + types)

`getOcrSidecarUrl()/setOcrSidecarUrl(url)` (localStorage `hanziLab.ocrSidecarUrl`). Sidecar contract: POST `{imageBase64}` to `<url>/ocr` → `OcrResult {engine, words: OcrWord[{text, confidence, box{x,y,w,h}, lowConfidence}], fullText}`. Unconfigured → honest unavailable; manual paste always available.

## Providers (lib/providers/registry.ts)

`allProviders()` → ProviderStatus[] (ai/asr/tts/pitch/ocr×2/translation×2/sync). `ProviderStatusBanner` consumes this. `useSettings()` (lib/settings/store.ts) — zustand w/ Dexie persistence: theme, sessionLength, aiSpendCapUsd, etc.

## Event log (lib/events/events.ts)

`logEvents(...events)`, `listEvents({limit, since})`, `eventsBySubject(itemKey)`, `projectLearnerState(events)` (deterministic rebuild), `eventLogStats()`.

## Ingestion (lib/data/ingest.ts)

`ensureDataPacks(onProgress)` — auto-runs at boot via IngestOverlay; `dataPackStats()`, `resetDataPacks()`, `isIngesting()`.

## Patterns to follow

1. `'use client'` at top of every page component; pages are client components (Dexie is client-only).
2. Hydration guards: anything random/Date-based must render after mount (`useEffect` + state).
3. `useLiveQuery` from dexie-react-hooks for reactive DB reads; pass a default value `[] as T[]` when shape needs it.
4. Keyboard: global `useEffect` key handlers with `e.target instanceof HTMLInputElement` guards; show `.keycap` hints.
5. Empty states: use `<EmptyStateCard/>`, never fake data. New library = Day-1 onboarding card.
6. Loading states for pack ingestion: check `dataPackStats()` / indexReady() and show honest "building index…" states.

## AIBridge (src/lib/aibridge/*) — universal 3-mode AI transport (expansion §1)

- `types.ts`: AiTaskType = 'lesson'|'dynamic-exam'|'curriculum-grouping'|'exercise-feedback'|'note-extractions'; transports 'manual'|'api'|'mcp'.
- `tasks.ts`: `compileBridgePrompt({task, intent, context, params})` → {prompt, estimatedTokens} (embeds learner context + strict JSON contract + anti-repeat fingerprints); `parseTaskArtifact(task, json)` → {ok, data, issues}; `diffForTask(task, artifact)` → {summary, additions, changes, deletions (always empty)}; `jsonContractFor(task)`.
- `bridge.ts`: `stageManualPasted(task, pastedText)` → {ok, changeset, issues} — Zod-validated + STAGED (never auto-applied); `stageValidated(task, json, transport)`; `runViaApi({task, intent, context, params}, {spendCapUsd})` → stages via /api/ai/task (503 = no key → open the manual drawer instead); `pendingChangesets()`; `applyChangeset(id)` → two-phase commit, returns batchId; `rejectChangeset(id)`; `listAppliedBatches()`; `undoBatch(batchId)` → 1-click rollback (inverse ops).
- UI: `src/components/aibridge/BridgeDrawer.tsx` — `<BridgeExchangeDrawer open setOpen request/>` + `useBridgeDrawer()` hook; `usePendingChangesetCount()`.
- Learner Context Packet helpers: `src/lib/ai/handoff.ts` `currentProfile()` for level/weak words; AppShell exposes `useAIBridgeAction().openBridge(task, intent, params)` which opens the drawer with a compiled prompt (Mode A ALWAYS available).

## Exams (src/lib/certs/renderer.ts) — Canvas 2D PNG cards (expansion §3.2)

- `renderCard(data: CertificateData, {aspect:'landscape'(1200×675)|'portrait'(1080×1350), privacy:{showName,showBreakdown,showHash}})` → HTMLCanvasElement (Xuan paper bg, double-hairline frame, corner ticks, cinnabar 汉 seal, integrity badge, SHA-256 hash footer).
- `exportCardPng(data, opts)` → dataURL; `downloadCardPng(data, filename, opts)`.
- `verificationHashOf(run: ExamRunRow)` → SHA-256 of canonical attempt JSON; `certificateFromRun(run, hash)` → CertificateData.
- ExamRunRow (db.examRuns): items[] with kind/section/prompt/options/answer/dimension/response/correct + integrity {timed, tabSwitches, pasteEvents, dictionaryDisabled} + verificationHash. pinyinRule: 'full'|'reading-only'|'writing-blanks-only'|'none' (HSK 3.0 L1 full → L2 reading sentences → L3 writing blanks → L4+ none).

## HSK tracks (src/lib/hsk/tracks.ts)

- `HSK_TRACK_LABELS`, `SYLLABUS_CUMULATIVE` (2: 150..5000; 3: 300..11092; 26: 300..11000), `trackWords(track, band?)`, `readinessForTrack(track)` → per-level {level, syllabusSize, covered, mastered, encountered}.

## Effectiveness (src/lib/analytics/effectiveness.ts)

- `startStudy(modality)`/`stopStudy()`/`markActivity()` — active focus tracking with visibility+idle heartbeats (60s idle timeout).
- `recordAttemptOutcome(correct, stabilityDeltaDays)`, `recordVerifiedPromotion()`, `recordNewItem()`.
- `effectivenessSnapshot(windowDays=30)` → {memoryRoiDaysPer15, memoryRoiDelta, inputOutputRatio, cognitiveLoad, diminishingReturns, modalityBalance, fatigueBuckets via last14, activeMinutes30, weightedAccuracy}.

## MCP (server routes)

- `/api/mcp` POST — Streamable HTTP MCP server (Origin 403, bearer token in `.mcp-store/token.txt`, 60/min rate limit, read tools + stage_* tools that queue changesets). GET/DELETE → 405.
- `/api/mcp/snapshot` POST/GET — client pushes privacy-scoped learner snapshot (read tools source data).
- `/api/mcp/staged` GET — drains MCP-staged artifacts; the AppShell pump imports them into the local staged queue automatically (every 120s).
- `/api/ai/task` POST — Mode B generic task generation {task, intent, contextPacket, params, spendCapUsd} → {artifact} (1 schema-repair retry; 503 without key).

## DB v4 tables

`stagedChangesets` (id, createdAt, task, status), `aiActions` (undo ledger: mutationBatchId, undoOps), `examRuns`, `hskTracks` (word, track '2'|'3'|'26', band), plus textbook meta stored under db.meta keys 'textbook:<docId>' / 'textbookChapters:<docId>'.
