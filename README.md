# HANZI LAB — Adaptive, Offline-First Chinese Learning Environment

An adaptive Chinese-learning PWA in the "Archaic Bronze & Xuan Studio" visual
language: an intelligent reader, FSRS-6 spaced review, a learner model with 11
independently-tracked proficiency dimensions, a dictionary/character lab, a
handwriting practice lab (free-draw lookup + guided strokes), a speaking & tone
studio with a tone-pair confusion matrix, structured lessons, HSK textbook
indexing, dynamic self-proctored exams with shareable certificates, a
multi-variable effectiveness analytics engine — and a **Universal AI Bridge**
that works with zero API keys (manual web-chat exchange), direct API/local LLM
endpoints, and a hardened MCP server.

**Data sovereignty: everything is local-first.** All learner data lives in the
browser's IndexedDB (Dexie). Cloud sync (Supabase) is optional and not enabled
by default. Zero telemetry.

## v5 — Autonomous AI orchestration & Lesson Network (Dec 2026)

`/learn` is now the **Lesson Explorer** — a live Lesson Network Graph (circular
nodes with progress rings + typed directional edges), a Duolingo-style Branching
Skill Tree, and an All-Lessons database ledger; generation lives in a compact
side drawer. The **AI Copilot** lets one AI response autonomously execute
multiple tasks and multiple lessons at once (create/link/organize lessons,
update do-not-reteach exclusions, stage practice/exams/notes, set the next
recommended lesson, or ask for more local context first) — with a checkbox on
every action and 1-click undo for the whole bundle. Difficulty is per-lesson
(AI-decided by default) and adapts exercises live inside the runner. AI chat
profiles support lean continuation prompts and one-click cross-AI context
transfer. See `V5_ENGINEERING_REPORT.md` + `reports/v5-ws*.md`.

## Quick start

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # vitest — guardrail + engine tests
npm run build      # production build
node scripts/prepare-data.mjs   # rebuild local data packs from data-raw/
```

On first boot the app ingests the local data packs (CC-CEDICT 121k words,
9,574 character stroke graphics + metadata, HSK 2.0/3.0/2026 tracks, Tatoeba
example sentences, frequency lists) into IndexedDB — a one-time local load with
an honest progress toast.

## Architecture map

| Layer | Where | What |
| --- | --- | --- |
| Domain contracts | `src/lib/domain/types.ts` | 11 dimensions, 6-state ladder, 4 FSRS tracks, event types, exam/textbook/OCR types |
| Persistence | `src/lib/db/db.ts` | Dexie schema v4 (append-only event log `events`, `stagedChangesets`, `aiActions`, `examRuns`, `hskTracks`) |
| Learner model | `src/lib/learner/model.ts` | Only graded attempts advance state; imports/sightings cap at Encountered; audited manual overrides |
| FSRS scheduling | `src/lib/fsrs/fsrs.ts` | ts-fsrs (FSRS-6), 4 schedulable tracks, **sibling burying** (max 1 track/item/day), evidence propagation |
| Event sourcing | `src/lib/events/events.ts` | Immutable ULID events + deterministic `projectLearnerState` rebuild — conflict-free offline sync substrate |
| Dictionary | `src/lib/dictionary/dictionary.ts` | 121k-word offline search (frequency-ranked), character constellation (prefix/suffix/inner/reversed), Tatoeba examples, CC-CEDICT-derived t→s map |
| Reader stack | `segmentation/`, `pinyin/`, `analysis/` | jieba-style segmentation with editable boundaries, polyphone/sandhi-aware pinyin, passage analysis |
| Grading | `src/lib/lessons/grading.ts` | 3-tier: deterministic (OpenCC-normalized, accepted-alternatives) / self-assessment rubric / advisory AI rubric |
| AI bridge | `src/lib/aibridge/` | Universal 3-mode transport + task registry (lesson/exam/grouping/feedback/extractions), staged changesets, undo ledger |
| Effectiveness | `src/lib/analytics/effectiveness.ts` | Active-focus tracking (visibility+idle), DailyStudyMetric rollups, memory ROI, diminishing-returns detector |
| Certificates | `src/lib/certs/renderer.ts` | Deterministic Canvas-2D PNG cards (Xuan paper style, SHA-256 verification) |
| MCP server | `src/app/api/mcp/route.ts` | Streamable HTTP MCP (stateless) with Origin-403, scoped bearer token, rate limit, read + `stage_*` tools |
| HSK tracks | `src/lib/hsk/tracks.ts` | HSK 2.0 / 3.0 / 2026-syllabus readiness per level with official cumulative counts |

## The Universal AI Bridge (three modes, same schemas)

1. **Mode A — Manual web-chat exchange (zero keys, always available).** Every
   AI button can open the **Bridge Exchange drawer**: copy the compiled
   token-budgeted prompt (learner context packet + strict JSON contract + prior
   artifact fingerprints), paste into any ChatGPT/Claude/Gemini web chat, paste
   the JSON reply back — Zod-validated, human-readable diff, **staged for your
   approval** (Inspect Diff → Approve & Apply / Reject).
2. **Mode B — Direct API / local LLM.** Configure `OPENAI_API_KEY` /
   `HANZI_LAB_AI_KEY` (or an OpenAI-compatible local endpoint via
   `OPENAI_BASE_URL` / `HANZI_LAB_AI_BASE_URL` + `HANZI_LAB_AI_MODEL`). One
   click executes via `/api/ai/generate` and `/api/ai/task` with JSON
   schema-repair retry (max 1), usage logging, and hard monthly spend caps.
3. **Mode C — MCP server.** `POST /api/mcp` exposes read-only tools
   (learner context, dictionary search, due summary, textbook references, prior
   exam fingerprints, effectiveness metrics, note search) and staged write
   tools (`stage_generated_lesson`, `stage_dynamic_exam`,
   `stage_curriculum_grouping`, `stage_exercise_feedback`,
   `stage_note_extractions`). MCP clients authenticate with the scoped bearer
   token in `.mcp-store/token.txt`; the client app pushes a privacy-scoped
   snapshot (`/api/mcp/snapshot`) and drains the staged queue
   (`/api/mcp/staged`) into the same approval UI.

**Security guardrails (structural, not advisory):** no hard deletes by AI; all
mutations go through two-phase staged changesets; every applied batch writes an
undoable `mutationBatchId` with inverse ops (1-click rollback in AI Action
History — FSRS history untouched); Origin validation returns 403 on
cross-origin MCP requests; per-minute rate limiting; credential redaction in
tool responses.

## Tests

```bash
npm test
```

36 tests cover the acceptance criteria: malformed JSON rejection without state
mutation, deletions blocked in staged diffs, MCP origin/token/rate guardrails,
undo restoring exact prior state, FSRS sibling burying + evidence bounds, tone
sandhi rules, exam pinyin progression, effectiveness math (memory ROI
distinguishes focused vs. crammed sessions), and the handwriting matcher.

## Data sources & licenses

See `DATA_SOURCES_AND_LICENSES.md` — CC-CEDICT (CC BY-SA 4.0), Make Me a Hanzi
(Arphic PL / LGPL 3.0), HSK lists (CC BY 4.0 / MIT), Jun Da character
frequency, SUBTLEX-CH (cite Cai & Brysbaert 2010), Tatoeba (CC BY 2.0 FR/CC0).

## Notes on honest limitations

- `window.speechSynthesis` audio cannot be pitch-analyzed in any browser — the
  Speaking Studio compares YOUR recording's F0 contour against tone reference
  contours, and says so.
- PaddleOCR-class engines are Python/GPU runtimes that cannot run inside a web
  app; the OCR pipeline uses a clean HTTP sidecar adapter (Settings → Speech &
  OCR) with honest unavailability states, plus an always-available manual paste
  mode.
- The offline translation tier is a deterministic dictionary gloss — it is
  labeled as such, not as a natural translation.
- Exams are branded "HANZI LAB Self-Proctored Proficiency Assessment" — never
  an official Hanban/CTI credential — with transparent integrity metadata
  (timed, tab switches, paste events, dictionary locked) and a SHA-256
  verification hash of the attempt record.
