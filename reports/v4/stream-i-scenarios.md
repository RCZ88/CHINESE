# V4 Stream I — Regression scenario suite — plus lead fixes it triggered

tests/scenarios.test.ts — 37 tests driving the mission's §10 requests through
the REAL pipeline (interpretRequest -> plan shape -> artifact validation ->
routing), plus the §11 systemic invariants.

## Coverage

- 12 real-request scenarios: 另 explanation (with a realistic 5-block
  TutorAnswer), 当前 vs 目前, 方法/方式/办法 + the 数量+种+noun pattern, the
  想到 masterclass (hand-written LessonV2 artifact with separable-verb +
  morph-transforms + nested edge-case section — validates with ZERO semantic
  issues and flattens in exact depth-first order), mistake-verbs, about-to-go-
  home (快要…了 vs 回去/回来/到家), 到 vs 至, a 200+ character source-analysis
  engineering log (chapter job -> 3 SEPARATE stored lessons, resume after
  partial kill, never-merge invariant), continue-previous (continuationOf +
  avoidReteaching from packet), comparisons-and-examples teaching mode,
  multiple-lessons -> chapter (never one oversized lesson), and the
  mixed-language rescue for 我弄错他了 (naturalMandarinSuggestions: 把他弄错了 /
  认错人了 / 误会).
- Invariants: small questions stay inline (no studio prefill, never a permanent
  lesson); broad requests produce chapters with one row per outline entry;
  completion summaries flow into context packets; empty-db honesty
  ('missing', never fabricated aggregates); TutorAnswer paste-back parity
  (fenced + prose = raw JSON); explanation->lesson conversion validates
  against V1.

## Defects found -> lead fixes applied

The suite initially documented four interpreter gaps with FIXME comments
(asserting actual behavior). The lead fixed all four in classify.ts and the
suite now asserts the CORRECT behavior:

1. "Teach me to say X" now reads as translation / inline (was forced into a
   permanent lesson) — RE.translation trigger added.
2. The 数量 + 种 + noun pattern is now detected in grammarStructures.
3. Plural "comparisons" / "and examples" now fire the comparison /
   practical-examples teaching-mode signals.
4. English-only chapter topics now plan a 3-entry understand -> apply ->
   produce outline (was the schema-minimum 2).

It also surfaced the pre-existing practice-suite flake (root-caused by the
lead: same-millisecond ULID primary-key order nondeterminism) — fixed with a
deterministic tie-break + ladder-precise assertions; 24 consecutive green runs.
