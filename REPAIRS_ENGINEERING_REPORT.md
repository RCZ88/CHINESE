# HANZI LAB — Repair Engineering Report (2026-12-25)

Second engineering pass: audit-driven repair of six confirmed failure paths. This report
distinguishes **working implementations** (verified by tests/browser) from adapters and
planned capability. Companion to `FINAL_ENGINEERING_REPORT.md` (first pass).

## 1. Root causes found and fixed

| # | Confirmed root cause (file:line) | Fix shipped |
| --- | --- | --- |
| 1 | Learner context sent to AI as counts only (`ai/handoff.ts currentProfile`; `aibridge/types.ts knownVocabCount`) | Item-level knowledge report `lib/context/report.ts` embedded in every handoff; real known-item lists in the API packet and bridge compiler |
| 2 | `offlineBuilder.buildLessonFromHskBand` deterministic top-10 → identical lessons forever; no history, no dedupe | Rotation-aware catalogue generation + `db.lessonGenHistory` + similarity dedupe (§3 below) |
| 3 | Flat `db.lessons`, no chapter membership/version/kind | Curriculum catalogue + lesson identity fields + Dexie v5 migration (§3) |
| 4 | Three inconsistent prompt contracts; exercise schemas literally specified as "…kind-specific fields" | Single versioned generation spec `lib/lessons/genspec.ts` v2 rendered from the live Zod schemas (§4) |
| 5 | No 离合词 ontology, no comparison structures, no curated lessons | Pedagogy module with 20 separable verbs + 11 grammar patterns + 2 validated curated lessons (§5) |
| 6 | Handwriting matcher normalized each stroke to its OWN box → 一/二/三 collapse; rigid index-aligned matching; no direction tolerance; no evaluation | Recognizer v2: global normalization + order-invariant assignment + merge moves + direction invariance + 22-char × 10-condition benchmark (§6) |

## 2. Context Management (new subsystem) — WORKING

- **`HANZI_LAB_CONTEXT` interchange format v1** (`src/lib/context/schema.ts`, Zod):
  format literal, schemaVersion, exportedAt, source/origin (app-export | ai-chat | notes |
  external), scope (complete | curriculum | collection | weak-skills | session), learner
  profile (level, hskTrack, curriculumPosition, per-dimension proficiencySummary), items[]
  (type, canonical key, traditional, hsk, pinyin+meaning resolution aids, dimensions map),
  bounded history digest. **Score semantics documented and stable**: 0..1 = estimated
  probability of a correct answer for that dimension; `scoreKind` = measured |
  self-assessed | imported-estimate | ai-suggested; confidence = evidence strength;
  missing scores stay missing.
- **Export** (`context/export.ts`): full pack from live DB with dictionary enrichment,
  evidence-derived scoreKind (attempt-evidenced → 'measured'), 11-dimension round-trip;
  downloads `hanzi-lab-context-YYYYMMDD.json`; `ContextExported` event logged.
- **Import** (`context/import.ts`): THREE distinct input kinds auto-detected — context
  pack JSON, the app's own backup-JSON (learnerItems conversion with updatedBy→scoreKind
  mapping), pasted AI tutoring session reports (tolerant line parser, `ai-suggested`).
  Dry-run planning (never writes), per-item resolution (add/update/unchanged/conflict/
  unresolved), conflict policies keep-local (default) / prefer-import / max-merge / ask,
  SHA-256 pack-hash idempotency (identical re-import = all unchanged, zero writes),
  unresolved items surfaced for manual confirmation, `capAtEncountered` option.
  Imports NEVER create attempt rows — states land via `setDimensionState(…, 'import', …)`;
  evidence-backed mastery is never silently downgraded. One `ContextImported` event +
  audit row per apply.
- **`/context` screen** (new route, Workbench nav): Knowledge inspector (search/filter
  by type/dimension/state, needs-practice filter, distinction banner tracked /
  encountered / demonstrated mastery / estimated / evidenced), 4-step Import wizard
  (input → parse → preview with per-conflict selectors + unresolved checkboxes →
  explicit confirm), Export with scope picker + Copy-AI-context, History ledger.

## 3. Curriculum, lesson identity, repetition prevention — WORKING

- **Dexie v5** (additive migration, no data move): tables `curriculumChapters`
  ('id, track, number, [track+number]'), `lessonGenHistory` ('id, lessonId, chapterId,
  at'), `hwCorrections` ('id, ts, correctedTo'); `lessons` gains chapterId/kind indexes.
  `LessonRow` gains optional chapterId, kind (curriculum | practice | standalone),
  version, variationOf, promptVersion — all back-compatible, existing rows unaffected.
- **Catalogue** (`curriculum/catalogue.ts`): HSK 1–6 bands sliced into ≤24-word chapters
  (deterministic, zh-sorted) + curated grammar chapters from the pedagogy module —
  **227 chapters seeded idempotently** from the 10,946-word HSK pack. Builder actions
  with distinct semantics: `buildStaticLesson` (stable id `ch_{chapter}_l01`,
  byte-identical rebuild — verified in test), `generatePracticeLesson` (rotation-aware:
  excludes every word in `lessonGenHistory.targets` for the chapter; wraps to
  oldest-taught only when <4 fresh remain), `generateFromGrammar` (curated structures),
  `targetedReviewLesson`, `createVariation` (next untaught slice + variationOf),
  `editLessonDraft` (updates one row, bumps version), `duplicateLesson`. Every generation
  writes a history row (targets, grammarRefs, promptVersion, seed, SHA-256 content
  fingerprint) + a `LessonGenerated` event.
- **Dedupe** (`curriculum/dedupe.ts`): similarity = 0.5·target-Jaccard + 0.3·grammar-
  Jaccard + 0.2·title-match; duplicate when >0.75 or target-Jaccard >0.7 → save blocked
  with an actionable message naming the duplicate; override is explicit. Wired into the
  practice builder and the AI studio store path.
- **UI**: `/learn` Offline Curriculum mode now shows the track→chapter catalogue
  (progress bars from generation history: "0/24 words taught") with labeled actions
  ("Generate practice lesson — next untaught words", "Open static lesson — identical
  rebuild"); library rows grouped by kind with chapter/version/variationOf badges.
  AI Lesson Studio gains a **Curriculum anchor** select — anchoring posts the chapter's
  grammar focus + objective + the last 8 stored lessons as `priorLessons` so the model
  avoids re-teaching.
- **Browser-verified live**: lesson 1 from HSK1-Ch1 taught 爱好/八/爸爸/白天/百/班/半年…;
  the second generation picked the completely disjoint slice 帮忙/包子/杯子/北边/北京…

## 4. Lesson-generation contract — WORKING (single source)

`src/lib/lessons/genspec.ts` v2 (`LESSON_GEN_SPEC_VERSION = 2`): the root contract, all
11 block types, and **all 8 exercise kinds are rendered from the live Zod schemas**
(introspected via zod v4 `_zod.def` — field tables list every required/optional field
with its type). Each exercise kind carries a validating JSON example + explanation,
naming the four confirmed failure modes (mcq `answerIndex` NUMBER; cloze
`sentence`+`accepted` ARRAY; sentence-order `english`/`tokens`/`answer` same multiset;
grammar-correction `wrong`/`correct`). Coverage self-check + parity test: **8/8 exercise
kinds and 11/11 block types covered with validating examples.** Used by exactly three
call sites — `/api/ai/generate` system prompt, the bridge `jsonContractFor('lesson')`,
and the session handoff — replacing the three drifted copies. The API route now also
does **one repair retry fed the actual Zod issues** (not a generic "try again") and
stamps `promptVersion` + contextPacketVersion 2 into lesson provenance. Teaching-quality
requirements (one principal grammar objective, tight target cluster, separable-verb
teaching guidance, natural examples, honest dimension mapping) are embedded in the spec.

## 5. Pedagogy — WORKING (curated data)

`src/lib/curriculum/pedagogy.ts` (2,074 lines of curated data):
- **20 separable verbs (离合词)**: 帮忙 洗澡 见面 跳舞 睡觉 起床 吃饭 上课 下课 毕业
  请假 聊天 唱歌 拍照 游泳 跑步 开会 打电话 结婚 生气 — each with verb/object split,
  3–4 verified transforms (aspect insertion 了/过/着, measure words 帮个忙/睡个好觉/
  见过一次面/跳了一会儿舞, complements 洗完澡/没睡好觉/帮不上忙, preposed-PP people
  跟朋友见面/给他打电话, VV reduplication 聊聊天, nominal use), real-trap constraints
  (*帮忙他, *帮忙了-as-verb, measure licensing per lexeme), and contrasts
  (帮忙 vs 帮助 vs 帮个忙).
- **11 grammar patterns**: 更+adj, 对……来说, 对……有帮助, 对……感兴趣, 对……负责,
  对……有影响, 和/跟……相比, 比……(更)……, 越来越……, 与……不同, 除了……(以外) — structure
  formulas, ≥3 natural examples each (conversation/school/tech-AI register), real
  near-miss errors (*更比他高, *很感兴趣中国历史, *对我来说很感兴趣 stacking), honesty
  notes (更 optional after 比; 越来越 vs 渐渐; 除了…还/都 scope).
- **Two complete curated lessons** (14 and 16 blocks), both passing `lessonSchema`
  validation: "Separable Verbs Ⅰ" (contrast-table 帮忙 vs 帮助 vs 帮个忙, transformer
  steps for 帮了一个忙/跳了一会儿舞, cloze 我要请你帮一个_。, grammar-correction
  我帮忙了他→我帮了他一个忙, sentence-order 我起床以后洗了个澡, listening/mcq/
  free-writing/recap) and "Perspective and comparison — 对 family + 更".
- 19 pedagogy tests: verb+object===word, transforms contain both halves, curated
  lessons schema-validate, chapter↔lesson ids match, multisets correct.

## 6. Handwriting recognition — WORKING (v2, benchmarked)

Root cause was fundamental (per-stroke self-normalization), so the algorithm was
rebuilt (`src/lib/hw-recognizer.ts`, v1 kept as `rankCandidatesV1` for comparison):
1. **Global normalization**: union bounding box, aspect-preserving 1/max(w,h) scale,
   centered, $1-resample N=16 — inter-stroke geometry preserved.
2. **Direction-invariant stroke distance**: min(forward, reversed).
3. **Order-invariant matching**: exact min-cost assignment (bitmask DP ≤10 strokes,
   Hungarian fallback) with NULL matches at P_NULL=0.35 — plus **merge moves**
   (adjacent template pair consumed by one input stroke): a dev ablation showed
   nulls-only merge handling reached only 0.48 top-1, so the merge extension was added
   and merge top-1 reached 1.00 (documented as benchmark-forced in
   `HANDWRITING_BENCHMARK.md`).
4. **Logistic confidence** anchored f(0.10)=0.90 / f(0.35)=0.30 + margin-based
   `uncertain` flag (rendered as a 4px cinnabar dot + dashed outline, ≤5% area).
5. **Corrections, privacy-first**: selecting a non-top-1 candidate or a typed char
   writes a local-only `db.hwCorrections` row (drawnAs/correctedTo/rank/strokeCount/
   surface); the studio shows "corrections recorded: N (local only)" + Clear. Never
   uploaded, no telemetry.
6. **Model selection** (documented in the benchmark MD): HanziLookupJS is GPL-3
   (license-forbidden); the MIT Rust `hanzi_lookup` needs an offline Rust→WASM
   toolchain unavailable in this sandbox; PaddleOCR-class models are server-side
   image OCR, not online stroke recognition. The template-structural matcher with
   correct geometry is the chosen offline engine; a provider-swap adapter plan for a
   future WASM model is documented.

**Benchmark (real, reproducible — `npx tsx scripts/hw-benchmark.ts`)**, full 9,574-char
library, 22-char set incl. 一二三十人入日目大太木本土士, seeded perturbations of Make-Me-a-Hanzi
medians:

| condition | v2 top-1 | v1 top-1 |
| --- | --- | --- |
| identity / jitter2% / scale+shift / rot±6° / shuffle / merge2 / reversal / wobble | **100% each** | 100 / 77 / 100 / 82·64 / 23 / 19 / **0** / 77 |
| jitter4% | 91% (top-8 100%) | 68% |
| drop1 | 52% | 76% |

The historical failure is provably fixed: on shuffled 二, v1 ranks 一 above 二; v2 ranks
二 top-1. The regression test asserts v1's reversal failure (0/22) while v2 is perfect.
Honest caveats: drop-one is genuinely ambiguous (multiple legal chars match a 3-stroke
input drawn as 2), and inputs are perturbed template medians — synthetic robustness,
not human handwriting (no public dataset, e.g. CASIA-OLHWDB, was available in this
offline sandbox).

## 7. Tests and verification (all run, actual numbers)

- `npx tsc --noEmit` → **0 errors** (whole project).
- `npm test` → **9 files / 94 tests, all passing** (~6.7 s): 36 pre-existing (FSRS,
  grading, AI-bridge/MCP guardrails, effectiveness) + 10 context + 13 curriculum + 19
  pedagogy + 16 handwriting. No existing test was weakened; all 36 original tests pass
  unchanged.
- `npm run build` → green, 26/26 static pages, `/context` route included.
- Production smoke (`npm start`): HTTP 200 on /, /context, /learn, /handwriting,
  /reader, /review, /dictionary, /progress, /settings.
- Browser verification (headless Chrome): /context tabs render; /learn catalogue shows
  227 chapters with live progress; two successive chapter lessons produced **disjoint
  target slices**; AI Studio curriculum anchor present; handwriting corrections line
  present. Screenshots: tool-results/repair-context.png, repair-learn-catalogue.png.

## 8. Known limitations (honest)

- `editLessonDraft` has an API + tests but no dedicated editor UI panel yet (lessons
  can still be edited via Manual Import JSON path); noted by AGENT-CURR.
- Handwriting benchmark is synthetic (perturbed medians), not human-script; drop-stroke
  inputs are inherently ambiguous; a human-labeled dataset evaluation remains future
  work and is documented as such.
- Photo OCR remains the sidecar adapter (PaddleOCR-class engines are Python/GPU
  runtimes outside the browser); the manual-paste mode stays always-available. No OCR
  model benchmark was run in this offline sandbox and none is claimed.
- Imported proficiency initializes states and never fabricates quiz evidence by design;
  imported 'measured' scores carry their kind so analytics can distinguish them.
- Curated lessons teach from the curated dataset; more grammar strands (resultative
  complements, direction complements, 把/被) are the natural next expansion.

## 9. Run commands

```bash
cd hanzi-lab
npm install
npm run dev                 # http://localhost:3000
npm test                    # 94 tests
npm run build && npm start
npx tsx scripts/hw-benchmark.ts   # writes HANDWRITING_BENCHMARK.md
node scripts/prepare-data.mjs     # rebuild data packs from ../data-raw (optional)
```

Provider setup is unchanged: optional `OPENAI_API_KEY` / `HANZI_LAB_AI_KEY` (+ optional
base URL/model) for Mode B; everything else works with zero keys.

— End of repair engineering report —
