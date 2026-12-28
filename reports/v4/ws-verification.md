# V4 Verification Report — final gates

Run by the lead after the wave-2 fixes and full integration pass.

## Commands and results

| Gate | Command | Result |
|---|---|---|
| Types | `npx tsc --noEmit` (strict) | **0 errors** |
| Unit/behavioral tests | `npx vitest run` | **29 files, 526/526 passed** |
| Flake check | `npx vitest run tests/practice.test.ts` × 12 consecutive | 12× 32/32 (flake root-caused & fixed: same-millisecond ULID primary-key order) |
| Production build | `npx next build` | **29 routes** (+`/tutor`, +`/practice`, +`/api/ai/interpret` vs v3's 26) |
| Server smoke | `next start` + HTTP checks | 14/14 pages **200** (`/ /tutor /practice /learn /review /dictionary /settings /speaking /handwriting /progress /notes /reader /exams /context`) |
| API honesty | `POST /api/ai/interpret` (no key) | Honest provider_not_configured JSON pointing at Mode A — no silent failure |
| SSR content | `/tutor` HTML | Nav (Tutor, Practice) + full tutor workspace text present |
| Server log | `next start` log | Clean (one cosmetic workspace-root warning) |

## Test inventory (new in v4)

planner 55 · lesson-v2 22 · knowledge 20 · hierarchy 16 · context-v2 15 ·
ui-defects 16 · tutor-ui 37 · practice 32 · inspectors 18 · scenarios 37 =
**268 new tests** on top of the 258 pre-existing v3 tests (all still green).

## Post-build fixes found by verification and applied

1. Stream F context-deadline leftovers (missing `ModeBError` export; 503
   response missing its honest message) — completed by the lead.
2. Four interpreter gaps surfaced by the scenario suite, fixed in
   `classify.ts`: "teach me to say X" → translation (inline, not a forced
   lesson); 数量+种+noun structure detection; plural "comparisons"/"and
   examples" mode signals; ≥3-entry fallback chapter outline for topic-only
   requests. The scenario tests were updated from FIXME-documented behavior
   to assert the fixed behavior.
3. Practice-suite flake — deterministic tie-break in `weakLearnerItems` +
   ladder-precise state assertions (no circular before/after reads).

## Honest limits re-verified

- No provider key exists in this environment: Mode B routes are
  unit/route-tested and respond honestly; not live-verified against a real
  provider.
- All AI artifact paths remain schema-gated and allowlisted — no
  model-generated markup executes anywhere.
