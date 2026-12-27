# WS4 — AI Everywhere Surfaces (Reader · Dictionary · HSK assignment)

Sub-agent 2F · 2026-12-26 · project root `/home/z/my-project/hanzi-lab`

Mission accomplished: native AI (Mode A manual copy-paste with ZERO keys — always functional,
Mode B direct API 1-click when a server provider is configured) on the Intelligent Reader, the
Dictionary/Word Inspector, and the HSK Curriculum Advisor, each with local persistence so results
survive reload without a new AI call.

## Files changed

**New**
| File | Role |
|---|---|
| `src/components/aibridge/ManualTaskPanel.tsx` | Generic self-contained AI task exchange panel (Mode A + Mode B), 6 distinct actionable states |
| `src/components/aibridge/prefill.ts` | `/learn?prefill=` JSON contract builder + href encoder (agent E consumes it) |
| `src/components/aibridge/stores.ts` | Persistence for all three surfaces + the HSK "Accept & Start" lesson write (`validateLessonArtifact` gate) |
| `src/components/aibridge/HskAssignmentAdvisor.tsx` | The HSK Curriculum Advisor UI (recommendation view + accept flow + re-run) |
| `src/components/dictionary/AiDeepDive.tsx` | "AI Deep Dive" for word AND character entries (persisted enrichment rendering + re-run) |
| `src/components/reader/passageAnalysis.ts` | Pure span-application helpers: raw-text char offsets → sentence offsets → token ranges → structure hits; translation matching; sanitizer; notable vocab |
| `tests/ws4-surfaces.test.ts` | 19 tests: persistence round-trips, prefill contract, pure helpers, lesson accept gate |

**Edited**
- `src/components/reader/ReaderWorkspace.tsx` — AI Passage Mode button (toolbar, primary), exchange panel mount, persisted-analysis live query, `AI analysis` toggle, notes strip + "Turn This Passage Into a Structure Lesson"
- `src/components/reader/PassageBody.tsx` — per-sentence persisted AI translations, `.hl-*` color-coded structure highlights (pill wraps the ruby), per-sentence structure chips with click-to-inspect explanation popover
- `src/components/dictionary/WordDetail.tsx` — mounts `AiDeepDive` for the word (+ `autoDeepDive` from results list)
- `src/components/dictionary/CharDetailCore.tsx` — mounts `AiDeepDive` in the full character view
- `src/components/dictionary/WordResultsList.tsx` — per-row "AI" deep-dive button (sibling of the row button, never nested)
- `src/components/dictionary/DictionaryWorkspace.tsx` — `openWord(w, {deepDive})` wiring through the detail stack
- `src/components/inspector/WordInspector.tsx` — `SaveToNotesPopover` with the real payload contract (`kind:'vocab'`, word/pinyin/meaning)
- `src/app/(app)/progress/page.tsx` — advisor entry button near `HskReadinessPanel` + `?hsk-advisor=1` deep-link handling (hydration-safe browser read, param stripped after consume)
- `src/app/(app)/page.tsx` — dashboard HSK action card ONLY (tactile `focal-frame sheet-tactile` card consistent with the wave-1 restyle → `/progress?hsk-advisor=1`)

Not touched (per rules): `learn/**`, `notes/**`, `blocks/**`, `lib/**`, `globals.css`.

## The three surfaces

### 1. Intelligent Reader — "AI Passage Mode"
- Prominent **AI Passage Mode** button in the reader toolbar (cinnabar primary; "Generate lesson" demoted to outline so one primary stays per row). Opens `ManualTaskPanel` for `passage-analysis` with `buildPassageAnalysisPacket(passageId)` learner context and `{passageId, title, text}` task params.
- On apply → `sanitizePassageAnalysis()` (drops off-passage translations/vocab notes and out-of-range spans, every drop reported) → **persisted to `db.passageAnalyses` keyed by passageId, replace-on-re-analysis** (`updatedAt` fresh, same row id).
- Rendered on the passage (live from db — survives reload, no AI call):
  - **Sentence-by-sentence natural English translations** alongside each sentence (matched verbatim with punctuation-tolerant normalization), styled after `SentenceTranslation`'s result card, badged "AI passage mode · persisted".
  - **Reusable grammar structures**: tokens covered by a structure's char-index spans get `.hl-frame/.hl-slotA/.hl-slotB/.hl-slotC` pills (color cycled by structure index) + `hl-underline`; each sentence lists its structures as color-coded `micro-label` chips; chip or token click opens the **click-to-inspect explanation popover** (pattern chip + explanation + span count).
  - **Vocabulary nuances / cultural notes**: collapsible notes strip under the passage (vocabNotes cards).
- **"Turn This Passage Into a Structure Lesson"** (1-click, on the notes strip): `router.push('/learn?prefill=' + encodeURIComponent(JSON.stringify({task:'lesson', focus: passage title, structures: detected patterns, vocabulary: unseen+learning+noted words, deduped, cap 24})))` — agent E's /learn consumes it.
- An `AI analysis` toggle in the reader controls row switches all AI rendering on/off (only present when an analysis exists).

### 2. Dictionary & Word Inspector — "AI Deep Dive"
- Entry points: **per-row "AI" button in WordResultsList** (opens the word detail dock with the exchange auto-opened), the **word entry** (`WordDetail`) and the **character entry** (`CharDetailCore` full view). The word/char inspector keeps all existing study actions.
- Task `word-enrichment` with `buildWordEnrichmentPacket(word)`; params `{word, kind: word|character}`.
- On apply → **persisted to `db.aiEnrichments` keyed `[targetType+targetKey]`** (re-run replaces; `word`/`character` rows stay distinct even for the same hanzi). Rendered on the entry: nuanced usage guide, **Near-Synonym Comparison table** (a/b/when-to-use), high-frequency **collocation chips**, **❌/✅ common-mistake pairs** with the "why", **personalized example sentences with SpeakerButton**. On reload it renders from db with "generated … · persisted — survives reload" and a **Re-run** button.
- No local editing is faked: the payload's `edited` flag is displayed honestly ("as generated") — the mission's "light local edits" clause was skipped rather than faked.
- **WordInspector** additionally gained the real `SaveToNotesPopover` (payload `{kind:'vocab', word, pinyin, meaning}` from the CC-CEDICT lookup) so any inspected word can be saved to a Note / Section / Vocab group.

### 3. HSK Curriculum Advisor — "AI: Recommend & Assign Next HSK Lesson"
- Entry points: **tactile action card on the dashboard** (`focal-frame sheet-tactile`, wave-1-consistent, links to `/progress?hsk-advisor=1`) and an entry button on `/progress` right above `HskReadinessPanel` (the deep-link auto-opens the exchange once, then the param is stripped).
- Track picker (HSK 2.0 / 3.0 / 2026) → `buildHskAssignmentPacket({hskTrack})` (real readiness line, verified known vocab, weak items, mastered-grammar DO-NOT-RETEACH list, prior lessons) → `ManualTaskPanel` for `hsk-assignment`.
- Result view: recommended HSK level + unit/topic + concrete rationale, 2–3 core structures, 6–10 vocab (pinyin + meaning), optional textbook ref, lessonPlan outline when present.
- **Persisted to `db.meta` under `hsk-assignment:current`** (`{artifact, track, transport, createdAt}`) — survives reload with zero AI calls; **re-run always available** (replaces).
- **"Accept & Start Assigned Lesson"**:
  - full `lesson` → `validateLessonArtifact` (lessonSchema) FIRST; on success writes a `db.lessons` row (`kind:'standalone'`, provenance `{provider:'hsk-assignment', importedBy: api|manual-paste}`, updatedAt now) and `router.push('/learn/<id>')`; on failure the zod issues are surfaced inline and nothing is written.
  - `lessonPlan` only → `router.push('/learn?prefill=' + …{task:'lesson', focus: unitTopic + rationale, structures, vocabulary}…)`.
  - **Deviation (documented)**: the mission asked for `source: 'hsk-assignment'` on the stored lesson, but the frozen `LessonSourceKind` union and `lessonSchema`'s enum (`offline-curriculum | ai-generated | manual-import`) do not include that literal — writing it would break every later schema round-trip of the row. The assignment origin is recorded instead via `kind:'standalone'` + `provenance.provider:'hsk-assignment'` (+ `importedBy` transport).

## ManualTaskPanel (the shared exchange)
Self-contained (no dependency on BridgeDrawer / staged-changeset queue, which agent E revamps in
parallel). Mode B: one-click `/api/ai/task` POST `{task, intent, contextPacket, params,
spendCapUsd}` with client-side re-validation via `parseTaskArtifact`; 503 → provider-unavailable
banner. Mode A (zero keys, always available in EVERY state): Step 1 copy the compiled
`compileBridgePrompt` prompt (clipboard API with execCommand fallback), Step 2 paste the AI reply —
`extractJsonFromText` handles markdown fences — → Zod-validated with friendly issue hints →
`onResult(artifact, {transport})`. **Six distinct actionable states**: empty / loading /
provider-unavailable / malformed (issue list + retry + manual path) / network (retry) /
api-error (e.g. 429 spend cap, retry) — plus a validated hand-off confirmation.

## Persistence decisions
- `db.passageAnalyses` — one row per passage, replace on re-analysis (mission contract), payload sanitized against the actual passage text/segments before the write.
- `db.aiEnrichments` — one row per `[targetType+targetKey]`, replace on re-run; `word` and `character` rows independent for the same hanzi.
- HSK recommendation — single `db.meta` key `hsk-assignment:current` (the same getMeta/setMeta pattern the notes layer uses), replace on re-run.
- Accepted lessons — `db.lessons` through the `validateLessonArtifact` gate only (see deviation note above).

## Prefill navigation usage (contract for agent E)
`buildLearnPrefillPayload({focus, structures, vocabulary})` produces exactly
`{task:'lesson', focus, structures, vocabulary}` (trimmed + deduped);
`learnPrefillHref(payload)` → `/learn?prefill=<encodeURIComponent(JSON.stringify(payload))>`.
Used by: Reader "Turn This Passage Into a Structure Lesson" and the HSK advisor's lessonPlan path.
`/learn` page does not read the param yet — that is agent E's workstream per the split.

## Tests — `tests/ws4-surfaces.test.ts` (19 tests, all green)
- fixture schema-gate (parseTaskArtifact accepts the ws4 fixtures; rejects an invalid hsk-assignment)
- persistence round-trips: `passageAnalyses` keyed by passageId (replace semantics, updatedAt), `aiEnrichments` by `[targetType+targetKey]` (replace + word/char distinctness), HSK recommendation via `db.meta` (replace, single row)
- prefill payload shape + href encode/decode round-trip
- pure helpers: `sentenceOffsets` (mirrors the lib's sequential indexOf), `computeTokenCharRanges`, `computeStructureSpans` (token hits, overlapping structures, out-of-range drop + warnings), `hlClassFor` cycle, `matchTranslations` (verbatim + punctuation drift), `notableVocabulary` (dedup, mastered excluded, cap), `sanitizePassageAnalysis` (off-passage drops + warnings)
- HSK accept gate: lessonPlan-only refused honestly; valid full lesson written to `db.lessons` with provenance; invalid lesson refused with nothing written

`npx tsc --noEmit`: **zero errors in my files** (transient errors from agents D/E's in-flight
`learn/**` edits were observed mid-session and resolved on their own; final full-repo run during
report writing was clean). `npx vitest run`: **whole suite 19 files / 258 tests green**, including
`tests/ws4-surfaces.test.ts` (19/19).

## Unresolved / notes for the lead
- `/learn?prefill=` consumption is agent E's deliverable; my two entry points navigate there now.
- The `source: 'hsk-assignment'` literal deviation is documented above (frozen union); origin is in provenance instead.
- The reader AI translations coexist with the tier-based `T` translation toggle — the AI strip is controlled by its own `AI analysis` toggle so both systems stay honest and independently switchable.
- `hl-*` pills wrap the ruby inside the token button (the contract's `display:inline` target), so learner-state text colors and structure pills compose cleanly.
