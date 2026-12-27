# WS-3 — AI Studio 3-Step Revamp (subagent 2E) — report

Date: 2026-12-26 · Project: HANZI LAB (`/home/z/my-project/hanzi-lab`)
Status: **DONE** — `npx tsc --noEmit` clean, `npx vitest run tests/lesson-save.test.ts tests/aibridge-tasks.test.ts` green (17 + 37 tests), full suite green (19 files / 258 tests), ESLint clean on all touched files, browser smoke-tested end-to-end on the running dev server (port 3100).

---

## 1. Files changed

| File | Change |
|---|---|
| `src/lib/lessons/save.ts` | **NEW** — the ONE shared save path + paste-exchange helpers |
| `src/components/learn/AiStudio.tsx` | Complete revamp → Rich 3-Step Split Workspace (+ exports `LessonVisualPreview`, `TaskArtifactSummary`, `AiStudioPrefill`) |
| `src/components/learn/ManualImport.tsx` | Refactored to shared save path + live validation + preview + dual save buttons |
| `src/components/learn/LessonLibrary.tsx` | Newest-first sort + “just saved” chip (+ ticking clock) |
| `src/components/aibridge/BridgeDrawer.tsx` | Task selection + live validation + Fix-JSON prompt + per-task previews |
| `src/app/(app)/learn/page.tsx` | `?prefill=` contract (guarded JSON parse → AiStudio) |
| `src/lib/aibridge/bridge.ts` | **Surgical**: the 3 lesson apply-paths now route through `saveLessonArtifact` |
| `tests/lesson-save.test.ts` | **NEW** — 17 tests (round trip, extractor, fix hints) |
| `tests/aibridge-tasks.test.ts` | Minimal surgical update: the hsk-assignment apply test now asserts the fresh-uuid save contract (content-based, not artifact-id based) |

Untouched (as instructed): `blocks/**`, `learn/[id]/page.tsx`, `LessonDraftEditor.tsx` (reused as-is), wave-1 lib files except the bridge apply-path, reader/dictionary/inspector.

## 2. Lifecycle fixes (saving & immediate display)

- **ONE shared save helper** — `saveLessonArtifact(lesson, source)` in `src/lib/lessons/save.ts`:
  - validates via `lessonSchema` (through `validateLessonArtifact` → friendly, path-tagged issues; never throws),
  - assigns a **fresh uuid** (`crypto.randomUUID`, ulid fallback) + `createdAt`/`updatedAt = Date.now()` (re-pasting the same artifact can never overwrite a row — verified by a test),
  - **normalizes blocks** through the Zod parse (unknown keys stripped at every level — root, blocks, spans; verified by a test),
  - writes exactly one `db.lessons` row, defaults `kind: 'standalone'`, stamps `provenance.importedBy` (`manual-paste` for manual imports) and `provenance.provider: 'mcp'` for MCP,
  - returns `{ ok: true; id; lesson } | { ok: false; issues }` (result object instead of a bare `Promise<string>` so the UI can render rejected saves honestly — deviation noted for the lead).
  - **Source labels preserved**: `LessonSaveSource = 'manual' | 'api' | 'mcp' | 'offline-curriculum' | 'ai-generated' | 'manual-import'`; transports map onto the schema enum — `manual → manual-import`, `api/mcp → ai-generated`; raw lesson sources pass through.
- **Save paths refactored onto it**: AiStudio (Mode A paste + Mode B server result), ManualImport, and the **MCP staged-queue apply path** in `bridge.ts` (`lesson`, `note-lesson`, and the `hsk-assignment` attached-lesson — undo ops now carry the returned fresh id; apply fails honestly with `lesson_save_failed:<issue>` if re-validation ever rejects).
- **Immediate display**: `LessonLibrary` keeps `useLiveQuery(db.lessons.toArray())` and now sorts **newest-first by `max(updatedAt, createdAt)` desc** (previously the progress row's `updatedAt` could pin old lessons on top); new lessons appear instantly on save with a **“just saved”** jade chip (lessons < 2 min old; a 30 s ticking clock removes the chip).
- **No dead ends**: every save surface has the dual buttons — primary **“Save & Open Lesson”** (`router.push('/learn/<fresh-uuid>')`) + secondary **“Save to Library”** (stays in place + explicit toast naming where the lesson landed). Browser-verified: paste → preview → “Save to Library” → chip appears immediately; “Save & Open” → landed on `/learn/e1b51175-…` and the runner rendered the lesson.

## 3. The 3-Step studio (AiStudio + BridgeDrawer)

**AiStudio** (Mode A primary — zero API keys, always works; Mode B kept as a secondary click):
- **Step 1 — Copy Prompt**: human summary of the *real* packet (built live by `buildLessonPacket` / `buildHskAssignmentPacket` from packets.ts — learner level, known/weak/mistakes/prior-lessons counts, HSK readiness, **DO-NOT-RETEACH mastered-grammar chips**, target focus, requested structures), one-click **“Copy Complete Prompt”** (uses the codebase's `copyText` clipboard helper with textarea fallback), collapsible raw-prompt inspector (full compiled prompt).
- **Step 2 — Paste AI Output**: smart textarea with **live auto-extraction** (`extractJsonCandidate`: fenced ```json blocks first, then every *balanced* `{…}`/`[…]` substring — string/escape aware, prose-wrapped, multi-object, trailing garbage all handled; largest parsed candidate wins; null when nothing findable) → **instant validation** (`validateLessonArtifact` for lesson; `TASK_SCHEMAS` via `parseTaskArtifact` for hsk-assignment) → **friendly fix hints** (field path + expected + suggestion, e.g. “Wrap this value in quotes”), plus **“Copy Fix-JSON Prompt”** (`buildFixJsonPrompt`: issue list + `jsonContractFor(task)` + the broken reply + no-prose/no-fences instruction).
- **Step 3 — Live Visual Lesson Preview BEFORE saving**: rendered with the **real components** — `BlockRenderer` block stream, color-coded formulas (`hl-frame/hl-slotA/B/C`), target words, example sentences (`zh-example`), exercise count & type census, core intuition; **inline quick-edit** (title/level inputs, per-block move-up/down/remove, key text fields per block type + per exercise kind) + collapsible reuse of the existing `LessonDraftEditor` for deep edits; keyed pane — a new artifact remounts it, edits persist while the artifact is unchanged; semantic warnings (dictionary-backed) stay non-blocking.
- **Mode B**: “Generate with server AI” posts the packet to `/api/ai/task`; the returned artifact flows into the SAME paste→validate→preview pipeline. **Five states, all actionable**: empty guide, loading (packet build + generating), provider-unavailable (503/no key → banner guides to Mode A + Manual Import), malformed-result (issues + Fix-JSON prompt), network-error (Retry). Spend-cap 429 surfaced honestly.
- **hsk-assignment task**: structured summary card (level/topic, rationale, structure chips, vocabulary chips, textbook ref, lesson plan outline) + **Apply** through the staged two-phase commit (`stageValidated` → `applyChangeset`, undoable batch).

**BridgeDrawer** (all 11 AI tasks, same 3-step pattern):
- **Task selection** (select over all `AiTaskType`s; packets built via the per-task builders — lesson/note-lesson/hsk-assignment/notes-organize/word-enrichment/passage-analysis, generic `{version:1}` for the rest) + advanced **task-parameters JSON** textarea (`{"word":"帮忙"}` / `{"passageId":…}`) with “Apply parameters & rebuild prompt”.
- Step 1: packet summary chips (level/known/weak/mistakes/DO-NOT-RETEACH/readiness/notes) + **“Copy Complete Prompt”** + raw prompt inspector (now the FULL prompt, uncapped).
- Step 2: smart textarea with **live** extraction + Zod validation + friendly hints + **“Copy Fix-JSON Prompt”**; “Validate & stage” enabled only when the artifact passes.
- Step 3 + pending queue: **per-task previews** — the full `LessonVisualPreview` for lesson/note-lesson, structured `TaskArtifactSummary` cards for every other task (never raw JSON as the only view); Edit-before-approve, Approve & Apply / Reject, guardrails, action history with 1-click undo all preserved. Restructured so closing the drawer unmounts it (fresh state per open — replaced the flagged reset-effect).

## 4. Prefill contract (for agent F) — implemented & browser-verified

`/learn?prefill=<encodeURIComponent(JSON.stringify({ task?: 'lesson'|'hsk-assignment', focus?: string, structures?: string[], vocabulary?: string[] }))>`

- On mount the page reads the param (`useSearchParams`, inside the existing `(app)/layout.tsx` Suspense boundary — Next 16 docs checked), parses it **guarded** (`try/catch`, non-object/garbage ignored with a console warn — never crashes), switches the mode to **AI Lesson Studio**, and passes the typed `AiStudioPrefill` down.
- AiStudio pre-fills: `task` → the studio task selector (`hsk-assignment` or `lesson`), `focus` → the *target focus* input, `structures` → the *grammar structures* input (joined `, `), `vocabulary` → the *vocabulary* input (travels in the task params). A dismissible prefill notice states what was applied.
- Verified in-browser: `?prefill={"task":"hsk-assignment","focus":"travel talk","structures":["对…来说"],"vocabulary":["来说"]}` → AI mode + HSK-next-step + prefilled inputs.

## 5. Tests

- **`tests/lesson-save.test.ts`** (new, 17 tests, all green): save round trip (fresh uuid, timestamps, db row, **blocks normalized — unknown keys stripped**), source-label preservation (`manual→manual-import`, `api→ai-generated`, `mcp→ai-generated+provider:'mcp'`, raw passthrough), re-paste-creates-new-row (never overwrite), invalid rejected with issues + **nothing written**, non-object junk rejected without throwing; extractor (fenced, prose-wrapped, trailing garbage, largest-of-many, top-level array, braces-in-strings, fence-with-prose, nothing-findable); fix hints (message→suggestion mapping, `path: message — hint` lines, malformed lesson issues contain `blocks[0].items[0].spans[0].end`-style paths); `buildFixJsonPrompt` (issues + contract + broken reply + output rules).
- **`tests/aibridge-tasks.test.ts`**: still 37 green. One surgical change — the hsk-assignment apply test now matches the WS-3 fresh-uuid contract (finds the row by content, asserts `id !== 'lesson_legacy_1'`, count 1→0 on undo). All other wave-1 assertions untouched.
- Full suite: **19 files / 258 tests green** (`lesson-render.test.ts` was agent D's mid-write file during my run; it passes now).
- `npx tsc --noEmit`: **0 errors**. ESLint on every touched file: **0 errors, 0 warnings** (incl. the new `react-hooks/set-state-in-effect` rules — the drawer/studio were restructured to reset-by-unmount / derive-during-render patterns).

## 6. Browser smoke test (running dev server, port 3100)

- `/learn` renders; AI Lesson Studio tab → 3 steps render; Step 1 packet summary with real data + Copy Complete Prompt enabled.
- Pasted prose-wrapped lesson JSON → live validation ✓ → Step 3 real preview (color-coded formula incl. agent D's upgraded structure-formula renderer cooperating with my usage, target words, exercise census, full block stream, quick-edit disclosure, semantic warnings) → **“Save to Library”** → toast + LessonLibrary row with **JUST SAVED** chip + source MANUAL IMPORT → **“Save & Open Lesson”** → `/learn/<uuid>` runner rendered the lesson.
- hsk-assignment prefill URL ✓; too-short vocabulary rejected with friendly hints + Fix-JSON button ✓; valid artifact → structured summary + Apply → toast + no page errors.
- AI Bridge drawer: task selector with all 11 tasks, word-enrichment packet built (315 tokens, real context summary), Copy Complete Prompt ✓.

## 7. Honest deviations / unresolved items (for the lead)

1. **`saveLessonArtifact` returns a result object** (`{ok:true,id,lesson}|{ok:false,issues}`) rather than a bare `Promise<string>` — rejected saves must surface their issues in the UI; a thrown error would force every caller into try/catch for an expected path. The success path still yields the id as `out.id`.
2. **AiStudio revamp removed the old Mode-B-only surfaces**: the curriculum-anchor select + `storeAiLesson` catalogue bookkeeping (chapter history/kind/version/dedupe gate) are gone from this surface — studio saves are plain standalone rows through the shared helper. Anchored/deduped/catalogue-tracked generation still lives in the Offline Curriculum tab (LessonLibrary → catalogue functions, untouched). Tradeoff accepted to make the studio a clean 3-step paste workspace; flag if the anchor flow should return.
3. **`bridge.ts` + `tests/aibridge-tasks.test.ts` were touched** (explicitly required by the mission's MCP-apply-path instruction; the test change is the minimal consequence of the fresh-uuid contract). `bridge.ts`'s `stageManualPasted` still uses the wave-1 `extractJsonFromText` — my more robust extractor powers the UI surfaces; swapping the lib-internal one was out of scope.
4. `LessonDraftEditor.tsx` intentionally unchanged (reused by LessonLibrary + the studio's “full draft editor” affordance).
5. The drawer's non-lesson previews are **structured summary cards**, not full component previews (per mission: “show a structured summary card … do not build full previews for all”).

— subagent 2E, workstream 3
