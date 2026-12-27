# HANZI LAB — Final Engineering Report

**Deliverable:** Adaptive, offline-first Chinese-learning PWA ("Archaic Bronze & Xuan Studio" design system)
**Status:** Complete — production build green, 36/36 tests passing, 13 screens verified in-browser, real datasets ingested (no mock data anywhere).

---

## 1. Executive summary

HANZI LAB was built as a real product, not a prototype: every feature renders from real datasets (CC-CEDICT, Make Me a Hanzi stroke graphics, Tatoeba sentences, HSK 2.0/3.0/2026 syllabus tracks, Jun Da + SUBTLEX-CH frequency lists), every learning claim is backed by an auditable event log, and every AI capability degrades honestly to a zero-key manual exchange mode instead of faking success.

The six-engineer swarm (A Dashboard/Review · B Reader/Dictionary · C Learn Studio/Runner · D Notes/Progress · E Handwriting/OCR/Speaking · F Exams/Certificates · G Settings/Curriculum) delivered all twelve design-reference screens plus the exam studio, each verified in a real headless-Chrome session at 1280 and 390 widths with console, typecheck (`tsc --noEmit` exit 0) and eslint clean.

## 2. Verification snapshot (final run, 2026-12-25)

| Gate | Result |
| --- | --- |
| `npx tsc --noEmit` | exit 0, whole project |
| `npm test` (vitest) | **36/36 passed** across 5 suites (AI-bridge guardrails, grading/pinyin recognizer, effectiveness math, FSRS engine, MCP guardrails) |
| `npm run build` (Next.js 16, Turbopack) | compiled in 11.7s; 25/25 static pages generated; 13 screens + 7 API routes |
| `npm run start` + route smoke test | HTTP 200 on `/`, `/reader`, `/dictionary`, `/review`, `/learn`, `/handwriting`, `/handwriting/ocr`, `/speaking`, `/notes`, `/progress`, `/settings`, `/exams`, `/manifest.webmanifest`, `/api/providers` |
| Data packs served | `/data/manifest.json` → dictionary 121,863 headwords / 125,640 readings, 9,574 character graphics, HSK tracks, Tatoeba examples — built 2026-12-24 |
| Layout acceptance | No horizontal overflow at 1280 and 390 on every screen; dark-mode token flip verified; all interactive controls show `:focus-visible` rings |

## 3. Architecture as built

**Domain & persistence.** `src/lib/domain/types.ts` fixes the contracts: 11 independently-tracked proficiency dimensions, the 6-state ladder (unseen → encountered → learning → familiar → mastered → dormant), and the 4 FSRS card tracks (recognition-recall, recall-pinyin-tones, contextual-cloze, handwriting). Persistence is Dexie (IndexedDB) schema v4 — 24 tables including the append-only `events` log, `stagedChangesets`, `aiActions`, `examRuns`, `hskTracks`. Cloud sync is optional and off by default; the event-sourced `projectLearnerState` rebuild makes any future sync conflict-free (no last-write-wins).

**Learner model integrity.** Only graded attempts advance state; imports/sightings cap at Encountered; every manual override writes an audit event. All state is rebuildable from the immutable ULID event stream.

**FSRS-6 anti-avalanche.** `src/lib/fsrs/fsrs.ts` wraps ts-fsrs with sibling burying (max 1 track per item per day) and evidence propagation, so importing an HSK band can never generate 4× the review load.

**Dictionary & reader stack.** Offline search over 121k words frequency-ranked by SUBTLEX-CH; jieba-style segmentation with user-editable word boundaries (persisted as `WordBoundaryEdited` events); polyphone/sandhi-aware pinyin via `pinyin-pro` with CC-CEDICT `u:` normalization; per-sentence translation via the honest two-tier adapter (offline deterministic gloss, labeled as such, vs. natural online translation).

**AI bridge (3 modes, same Zod schemas).** Mode A: manual web-chat exchange with copy-prompt/paste-reply, staged for approval — zero keys, always available. Mode B: direct API/local LLM with JSON-repair retry, usage logging, server-side monthly spend cap. Mode C: hardened MCP server (Origin-403, scoped bearer token, rate limit, credential redaction, staged write tools only, one-click undo with inverse ops). Structural guardrails: no hard deletes by AI, two-phase changesets, every applied batch recorded in `aiActions` with `mutationBatchId`.

**Exams & certificates.** Self-proctored assessments with integrity metadata (timed, tab switches, paste events, dictionary locked), Canvas-2D PNG certificates in Xuan-paper style with SHA-256 verification hash, explicitly never an official Hanban/CTI credential.

## 4. The six audit-patch features — all implemented

1. **Export Next-Chat Prompt Pack** — "Copy AI Handoff Prompt" on the review summary, the lesson completion summary, the Writing Clinic, and Manual Import (`src/lib/ai/handoff.ts`); clipboard failure falls back to a selectable textarea.
2. **20 tone-pair trainer + Tone Confusion Matrix** — `src/components/speaking/TonePairTrainer.tsx` renders the full pair grid colored by live per-pair accuracy, drills record `toneObservation` per syllable, and the 5×5 heatmap (heard × actual) with worst-confusion coaching lines lives beside it.
3. **Character Constellation** — `src/components/dictionary/CharacterConstellation.tsx`: prefix/suffix/inner/reversed-order word families per character, colored by live learner state.
4. **Guided Writing Clinic** — `src/components/learn/WritingClinic.tsx`: 2–4 enforced target words, live length counter, rubric self-assessment, recorded production attempts, and a copy-clinic-prompt-to-AI loop with advisory-only paste-back feedback.
5. **WordOrderTransformer + CharacterAnatomy blocks** — step-through transformer with per-character staggered assembly (reduced-motion safe); anatomy tree rendering authored components or deriving the decomposition tree from Make Me a Hanzi metadata when a block ships no array.
6. **Honest tiered translation adapter** — `src/lib/translation/translation.ts` + reader `SentenceTranslation.tsx`: offline token/pinyin/gloss tables with tier badges; never presented as natural translation.

## 5. Sidecar boundaries (the honest limits)

- **OCR:** PaddleOCR-class engines are Python/GPU runtimes — the photo-OCR pipeline uses an HTTP sidecar adapter (contract: `POST {url}/ocr` with `imageBase64`, validated against a real mock) with honest unavailability states, low-confidence quarantine before anything touches the learner model, and an always-available manual paste mode.
- **Pitch:** `window.speechSynthesis` audio cannot be pitch-analyzed in any browser; the Speaking Studio records the learner's mic, runs the F0 pipeline (extractF0 → Chao scale → smoothing) and overlays it against reference tone contours, with a caption stating the even-time-split assumption (no forced alignment).
- **ASR:** gated on provider availability, honest error surfaces, self-assessment fallback that never fakes a transcript.

## 6. Data provenance & licenses

Full ledger in `DATA_SOURCES_AND_LICENSES.md`, mirrored in Settings → Licenses with per-pack counts and source hashes: CC-CEDICT (CC BY-SA 4.0), Make Me a Hanzi graphics (Arphic PL) + dictionary (LGPL 3.0), HSK lists (CC BY 4.0 / MIT), Jun Da list (© MTSU, cite), SUBTLEX-CH (cite Cai & Brysbaert 2010), Tatoeba (CC BY 2.0 FR / CC0). All five datasets ship pre-built in `public/data/`; `scripts/prepare-data.mjs` regenerates them from `data-raw/`.

## 7. Known limitations (honest, by design)

- Sibling-burying and event-sourced sync mean the first sync target (Supabase) is wired as an adapter surface but cloud sync ships disabled — no accounts, no telemetry.
- Forced alignment for the tone contour overlay is not implemented; syllable windows use even time splits and say so.
- The handwriting free-draw matcher is a local template scorer over Make Me a Hanzi strokes — real recognition quality, but not a neural IME; guided practice uses HanziWriter with a strictly local charDataLoader.
- Browser TTS voice quality varies by platform; the app counts and surfaces what is actually installed.

## 8. How to run

```bash
npm install
npm run dev            # http://localhost:3000
npm test               # 36 guardrail tests
npm run build && npm start
node scripts/prepare-data.mjs   # optional: rebuild packs from ../data-raw
```

First boot ingests the local data packs into IndexedDB once, with an honest progress indicator. To enable AI Mode B, set `OPENAI_API_KEY` (or the `HANZI_LAB_*` equivalents); everything else works with zero keys.

— End of engineering report —
