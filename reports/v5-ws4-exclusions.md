# WS4 — Fully customizable & toggleable DO-NOT-RETEACH (Stream 3)

## The defect (user, verbatim)
"there's this do-not-reteach system in which I can't customize those, and so
those things are static, and that is shit… I want to customize what I don't
want… and AI can be the one that does it as well. And I can turn off the do
not reteach."

## The fix
- `src/lib/exclusions/store.ts` (lead-authored, 188): Dexie v9 `exclusionConfig`
  row ('do-not-reteach') — `enabled` master switch, `autoIncludeMastered`
  toggle (default true), `items[]` (key / word|grammar|topic / enabled /
  addedBy user|ai / reason / addedAt). `effectiveExclusions()` is what every
  prompt builder consumes: OFF → empty list + explicit "reteaching permitted"
  line; ON → enabled custom items + (optionally) mastered grammar items.
  All mutations audited. **The store starts EMPTY — zero hardcoded defaults**
  (`DEFAULT_EXCLUSION_CONFIG.items = []`, regression-tested).
- `src/components/settings/ExclusionsPanel.tsx` (S3, 344): the first-class
  interactive control — master switch, auto-include toggle, grouped chips
  (click = pause/resume with strikethrough, × = remove, cinnabar AI badge),
  `+ Add item to skip…` input with an exported `detectKind` heuristic
  (…-patterns & function particles → grammar; multi-word Latin → topic; else
  word) and a manual 4-way kind selector, counts chip, empty state, compact
  mode for drawers.
- Mounted in THREE places: the AI Copilot drawer (where the static strip sat),
  the AI Studio generator context card (replacing the read-only chip strip),
  and `/progress` (learner-profile area).
- AI proposals: `update_exclusions` bundle actions are previewed with reasons
  in the review card and reversible with the bundle's 1-click undo (verified
  live — the bundle-added `对…来说` chip rendered with the AI badge and rolled
  back with the batch undo).

## Hardcoded-sweep verdict
Zero code paths push the old static strip (着 · 对…来说 · 当…的时候 · 更) as
exclusion defaults. The patterns remain only as GENERATION priority sources
(pedagogy.ts / genspec.ts) — what to teach, not what to exclude.
`tests/exclusions.test.ts` (12) locks the whole contract.
