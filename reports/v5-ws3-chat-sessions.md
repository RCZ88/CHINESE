# WS3 — AI chat sessions, lean prompts, cross-AI transfer (Stream 1)

## Registry
`src/lib/aibridge/chat-sessions.ts` (392): `ensureDefaultSession`
(bootstraps 'My AI Chat'), `listSessions`, `createSession`, `switchActiveSession`
(exactly-one-active invariant, tested), `renameSession`, `deleteSession`
(never the last; re-activates), `markChatSynced(id, {lessonIds})` — sets
`isInitialized` + the `lastSyncedEventId` cursor + synced lesson ids.

## Two-tier prompts
- **Lean (default when `isInitialized === true`)**: a short delta continuation —
  newly completed lessons, new wrong attempts, exclusion changes, network
  delta since the cursor, or the honest "No state changes since last sync.";
  a 1-line reminder of the expected JSON root. NO full profile, NO manifest
  wall. Instant `Lean (Same Chat)` / `Full` toggle next to Copy.
- **Full / Master Transfer Briefing** ("Transfer Context to New AI"): learner
  profile + itemized known (150) / learning (40) / weak (24) vocabulary +
  mastered grammar honoring the exclusion toggle (OFF → "reteaching
  permitted"), the COMPLETE lesson network topology (ids + titles + completion
  + every edge, cap 60 — so the new AI links onto existing nodes instead of
  duplicating), recent completion summaries + mistakes, the capability manifest
  + bundle contract, and the user request. Verified live: the briefing embeds
  the real 3-lesson network with edge list.
- `computeNetworkTopology()` (packets.ts) — the compact topology compiler
  shared by the briefing and the full autonomy prompt.
- `masteredGrammarFromDb` is now exclusion-store-driven; the v3
  "taught-once-⇒-excluded" heuristic is gone (anti-duplication stays with
  prior-lesson summaries).

## Tests
`tests/chat-sessions.test.ts` (8): registry invariants, sync cursor, lean
delta vs full briefing content, master-OFF line. UI: Active Chat switcher +
Transfer + gated Mark Synced verified in the live browser (step 2 & 13).
