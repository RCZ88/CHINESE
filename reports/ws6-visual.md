# WS6 — Visual Revamp: "Warm Stone-Paper Studio" (globals.css + shell + dashboard)

Date: 2026-12-26 · Agent: 1H · Scope: materiality, Wave-2 class contracts, typography scale, shell/dashboard polish, dark-mode coherence.

**Token names were EVOLVED in value only — no renames.** Every existing Tailwind utility (`bg-canvas`, `text-ink-2`, `border-hairline`, `bg-cinnabar-soft`, …) keeps working and picks up the new values automatically, so parallel agents' components inherit the new palette without any edits on their side.

## 1. Token table (old → new)

### Light mode ("Xuan Paper" → "Warm Stone-Paper Studio")

| Token | Old | New | Role |
|---|---|---|---|
| `--canvas` | `#f7f5f0` | `#f2ede4` | warm stone-paper page ground |
| `--surface` | `#ffffff` | `#fdfbf7` | crisp ivory study sheets (primary cards) |
| `--subtle` | `#ece8de` | `#e9e3d7` | recessed ink-wash wells (secondary panels) |
| `--rail` | `#f1eee6` | `#ece6da` | aged nav board |
| `--inspector` | `#faf8f3` | `#f7f3ea` | secondary ivory pane |
| `--hairline` | `#e3dfd6` | `#ded4c4` | warm hairline |
| `--strong` | `#c9c3b6` | `#c3b8a4` | warm strong border |
| `--ink` | `#1a1d21` | `#1a1d21` (unchanged) | Deep Lacquer Ink — hero ribbons |
| `--ink-2` | `#575b62` | `#59554b` | warm taupe body text |
| `--ink-3` | `#878a8f` | `#8a867a` | warm muted text |
| `--cinnabar` | `#b83b32` | `#b83b32` (unchanged) | Carved Cinnabar — primary action |
| `--cinnabar-soft` | `#f7eae8` | `#fdeceb` | contract pill bg |
| `--jade` | `#2f6f5e` | `#1f6454` | contract slotA text |
| `--jade-soft` | `#e7f1ee` | `#e2f2ed` | contract slotA pill |
| `--indigo` | `#3e5676` | `#2b4d7e` | contract slotB text |
| `--indigo-soft` | `#eaeff5` | `#e6eef8` | contract slotB pill |
| `--ochre` | `#b57b2e` | `#9c6214` | contract slotC text |
| `--ochre-soft` | `#f8f0e2` | `#fbf0dc` | contract slotC pill |
| `--lacquer` *(new)* | — | `#1a1d21` | hero ribbon surface (ink in light) |
| `--lacquer-ink` *(new)* | — | `#fdfbf7` | text on lacquer |

The four accent tokens now equal the Wave-2 contract hexes exactly, so the `.hl-*` contract classes are token-driven (light values verified in compiled CSS: `--cinnabar-soft:#fdeceb`, `--jade:#1f6454`, `--indigo:#2b4d7e`, `--ochre:#9c6214`).

### Dark mode ("Inkstone", warmed to stay coherent with the paper-warm light side)

| Token | Old | New |
|---|---|---|
| `--canvas` | `#141618` | `#161715` |
| `--surface` | `#1c1f22` | `#201f1c` |
| `--subtle` | `#17191b` | `#1a1917` |
| `--rail` | `#101214` | `#121211` |
| `--inspector` | `#1a1d20` | `#1c1b18` |
| `--hairline` | `#2c3035` | `#2e2c27` |
| `--strong` | `#3a3f45` | `#3c3a34` |
| `--ink` | `#ece9e2` | `#ece9e2` (unchanged) |
| `--ink-2` / `--ink-3` | `#a6a9ae` / `#6b6e73` | `#a8a49a` / `#716e66` |
| `--lacquer` / `--lacquer-ink` *(new)* | — | `#ece7db` / `#1a1d21` — hero inverts to an ivory paper sheet on the night desk |
| accents (`--cinnabar`…`--indigo-soft`) | unchanged | unchanged (already the brightened siblings of the new base hues) |

Dark mode is class-based on `<html>` via the existing `ThemeProvider` (light/dark/system) — both sides retuned; **not** light-only.

## 2. Wave-2 contract classes (exact names, all defined in `globals.css` and documented in the header comment block)

- `.hl-frame` — cinnabar slot: text `#B83B32` (via `--cinnabar`), pill bg `#FDECEB` (via `--cinnabar-soft`), line color `#E6A9A4`
- `.hl-slotA` — jade: text `#1F6454`, pill `#E2F2ED`, line `#a5c9ba`
- `.hl-slotB` — indigo: text `#2B4D7E`, pill `#E6EEF8`, line `#a8bcda`
- `.hl-slotC` — ochre: text `#9C6214`, pill `#FBF0DC`, line `#dcc182`
- `.hl-underline` — modifier on any `.hl-*`: 2px underline bar (`box-shadow: inset 0 -2px 0 var(--hl-line)`, no layout shift)
- `.hl-underline-frame` / `.hl-underline-slotA` / `.hl-underline-slotB` / `.hl-underline-slotC` — standalone named underline variants
- `.hl-hover` — add alongside a `.hl-*` span; intensifies pill bg on `:hover` (`--hl-bg-hover`, e.g. `#f9d8d4` for frame)
- `.hl-dim` — de-emphasis for non-matching spans while a slot is focused (`opacity: .38`)
- Dark-mode tuning of `--hl-line` / `--hl-bg-hover` ships for every slot.
- Shared utilities (also names-frozen): `.sheet-tactile`, `.sheet-tactile-hover` (micro-elevation `0 1px 2px rgba(26,29,33,.05)` + hover lift), `.frame-double` (double-hairline frame), `.divider-classical` (hairline—diamond—hairline; recolors inside `.lacquer`), `.lacquer` (hero ribbon surface), `.page-display` (clamp 26→32px), `.hanzi-focal` (Noto Serif SC clamp 44→64px), `.micro-label` (11px / .08em uppercase), `.zh-example` (Noto Serif SC 22–24px), `.breathe` / `.breathe-y` / `.breathe-sm`, `.seal-carved` (inset carved ring via `currentColor`).
- New Tailwind color utilities available to all agents: `bg-lacquer`, `text-lacquer-ink` (registered in `@theme inline`).
- New utility classes live in `@layer components`, so any single property can still be overridden by plain Tailwind utilities.
- All pre-existing classes (`.hanzi-reader`, `.tianzige`, `.focal-frame`, `.corner-ticks`, `.keycap`, `.skeleton`, `.seal-label`, `.hw-canvas`, ruby styles) preserved verbatim.

## 3. Surfaces restyled (files changed)

| File | Change |
|---|---|
| `src/app/globals.css` | full token retune (above), contract comment block, all Wave-2 classes/utilities, dark-mode variants |
| `src/app/layout.tsx` | viewport `themeColor` → `#F2EDE4` / `#161715` (fonts untouched: Inter / JetBrains Mono / Noto Serif SC) |
| `src/components/ui/button.tsx` | `.sheet-tactile` on primary/outline/subtle/danger variants (ghost stays flat) |
| `src/components/ui/SealBadge.tsx` | `.seal-carved` inset ring on every seal tone (API/tones unchanged) |
| `src/components/ui/StateCards.tsx` | `EmptyStateCard` gets `.sheet-tactile` (Day-1 featured card) |
| `src/components/shell/AppShell.tsx` | carved cinnabar 汉 stamp in rail; `.divider-classical` between nav groups; active rail item tactile; due badge carved. **Nav metrics untouched — rail 220/64px, seal row `py-3`, TopBar `h-[52px]` all preserved (no tall-header regression)** |
| `src/components/shell/CommandPalette.tsx` | palette panel `.sheet-tactile` |
| `src/components/dashboard/DashboardHero.tsx` (NEW) | lacquer hero ribbon: `今日 · Study Desk` micro-label, `.page-display` title, status line, carved cinnabar 汉 stamp (`.hanzi-focal`), `.divider-classical` flourish |
| `src/app/(app)/page.tsx` | header block replaced by `<DashboardHero>` (surgical edit; header copy preserved); hydration skeleton resized to match hero |
| `src/components/dashboard/DueStrip.tsx` | due card `.sheet-tactile`; CTA tactile; per-track chips `.seal-carved` (carved due badges) |
| `src/components/dashboard/NextActionCard.tsx` | `focal-frame` + `.sheet-tactile`, breathing bump `p-4→p-5`, CTA tactile |
| `src/components/dashboard/SidePanels.tsx` | LibraryStats/FSRS/LearnerModel → recessed ink-wash wells (`bg-subtle`); QuickLinks → tactile ivory quick-action cards with jade/indigo/ochre icon tints + hover lift |
| `src/components/dashboard/Day1Onboarding.tsx` | secondary outline CTA tactile |

Surface grammar across the dashboard: lacquer hero → tactile ivory sheets (DueStrip, NextActionCard, QuickLinks) → flat ivory data sheets (SkillMatrix, ActivityLedger — token-refreshed automatically) → recessed ink-wash wells (side column).

## 4. Verification evidence

- `npx tsc --noEmit`: **zero errors in WS6 files**. Two pre-existing errors remain in `src/lib/lessons/schema.ts` / `src/lib/notes/clips.ts` — files owned by other agents this wave, not touched by me.
- `npm run dev` → `curl` status codes: **`/` → 200, `/learn` → 200, `/notes` → 200** (server killed after verification).
- Compiled CSS (fetched from the running dev server) verified to contain every contract class and token, e.g.:
  - `.hl-frame { color: var(--cinnabar); background: var(--cinnabar-soft); --hl-line: #e6a9a4; --hl-bg-hover: #f9d8d4; }`
  - `.hl-frame, .hl-slotA, .hl-slotB, .hl-slotC { border-radius: 2px; padding: 1px 3px; … }`
  - `.sheet-tactile { box-shadow: 0 1px 2px #1a1d210d; }` (= rgba(26,29,33,.05) minified) + `.dark .sheet-tactile { box-shadow: 0 1px 2px #0006; }`
  - `.lacquer { background: var(--lacquer); color: var(--lacquer-ink); … }`, `.dark .lacquer { … }`
  - `.divider-classical` (+`:after` diamond, `var(--divider-line/…)`), `.frame-double`, `.page-display` (clamp 26–32px), `.hanzi-focal` (clamp 44–64px), `.micro-label` (11px/.08em), `.zh-example` (22–24px), `.breathe*`, `.seal-carved` (`color-mix(in srgb, currentColor 30%, transparent)` + full-currentColor fallback), `.hl-hover:hover`, `.hl-dim`, `.hl-underline*` incl. dark variants.
  - Light tokens: `--canvas: #f2ede4` / `--cinnabar-soft: #fdeceb` / `--lacquer-ink: #fdfbf7`; dark tokens: `--canvas: #161715` / `--cinnabar-soft: #2a1d1b` / `--lacquer-ink: #1a1d21`.
- Fonts: no new webfonts; existing Inter + JetBrains Mono + Noto Serif SC (400/500/600/700) setup reused via `--font-*` wiring already in `layout.tsx`.

## 5. Notes for the lead / visual verification checklist

- Verify at `/`: lacquer hero ribbon with ivory text + cinnabar 汉 stamp + classical divider; warm paper canvas; tactile due strip + next-action card; recessed side wells; tactile quick-action cards.
- Toggle dark mode (top bar): hero becomes an ivory paper sheet; tokens/contract classes retune automatically.
- Rail: classical diamond dividers between nav groups; carved 汉 stamp; carved due badge. Nav height unchanged.
- Contract classes can be smoke-tested anywhere: `<span class="hl-frame hl-underline hl-hover">…</span>` vs `.hl-slotA/B/C`, plus `.hl-dim` on siblings.
- `src/app/manifest.ts` still declares PWA `background_color: '#F7F5F0'` (not in my allowed file list — optional follow-up to `#F2EDE4`).
- `src/lib/certs/renderer.ts` (certificate canvas) hardcodes `#F7F5F0` — owned by another agent; suggest retuning to `#FDFBF7` for coherence in a later pass.
- tsc errors in `lib/lessons/schema.ts` and `lib/notes/clips.ts` are outside my scope (parallel agents' wave).
