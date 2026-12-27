# HANZI LAB — Full Recognition, AI, and UI/UX Refinement Prompt

You are implementing a production-quality refinement pass for HANZI LAB. Work directly in the existing repository and preserve the project’s offline-first, privacy-conscious architecture.

Before changing code:

1. Read `AGENTS.md` completely.
2. Read the relevant installed Next.js guidance under `node_modules/next/dist/docs/` before writing Next.js code.
3. Inspect the current implementation instead of assuming the feature is missing. Reuse existing domain types, persistence, provider registries, components, and design tokens where possible.
4. Do not fake capabilities. If an external model, browser API, permission, or provider is unavailable, show a useful state and an actionable recovery path.

## 1. Replace the free-draw Hanzi recognizer

The current free-draw recognizer is not accurate enough for real handwriting. It compares user strokes against clean Make-Me-A-Hanzi font medians with a geometric matcher. Its current benchmark is synthetic and must not be treated as real-world handwriting accuracy.

Do not try to fix this only by adjusting arbitrary distance thresholds.

Implement a recognizer-provider seam behind the existing `rankDrawnStrokes()` interface and add a real online Chinese handwriting provider based on `hanzi_lookup` compiled to WebAssembly:

- Use the browser-compatible WASM/JavaScript build if available; do not require users to install Rust.
- Run recognition in a Web Worker where practical so the UI remains responsive.
- Preserve the existing candidate result shape: character, score, confidence, rank, stroke count, and uncertainty.
- Keep the current geometric matcher as a fallback provider, not the primary provider.
- Verify and document the exact code and bundled-data licenses before shipping. Do not silently introduce an incompatible license.
- Do not use PaddleOCR for this feature. PaddleOCR is image OCR; this feature receives online pen-stroke vectors.

Improve input handling:

- Smooth noisy pointer input.
- Remove accidental tiny strokes and duplicate points.
- Preserve stroke order and direction for the primary recognizer.
- Capture pressure and timing when the browser/device exposes them, while remaining functional without them.
- Normalize the character consistently without destroying relative stroke position.
- Keep recognition responsive after every completed stroke.
- Display a clear “uncertain” state when the recognizer has a weak margin rather than presenting a bad guess as fact.

Use the existing local correction ledger to measure real performance. Record when the user chooses a non-top candidate or manually enters a character. Add an evaluation/debug view or developer-only report showing real top-1 and top-5 accuracy from collected examples. Clearly distinguish real user samples from synthetic tests.

## 2. Improve the free-draw UI/UX

Refine the handwriting workspace so it feels like a reliable lookup tool:

- Make the candidate strip easy to scan and touch-friendly.
- Show why a candidate is uncertain in plain language.
- Allow keyboard, mouse, touch, and stylus interaction.
- Make undo, clear, candidate selection, and manual character lookup obvious.
- Add loading, WASM initialization, worker failure, and fallback states.
- Do not block the canvas while the recognizer initializes.
- Make selected candidate details update predictably.
- Keep the visual style consistent with the existing HANZI LAB design system.

## 3. Improve AI-generated result editing

Audit every AI result surface and make generated content usable rather than read-only output:

- Add a clearly labeled editable text area or structured editor for AI-generated lesson, exercise, translation, and speech-practice content.
- Provide actions such as Edit, Regenerate, Copy, Save, Discard, and Retry when appropriate.
- Preserve the raw generated result separately from user edits where the existing data model supports it.
- Validate generated JSON against the existing schemas before rendering it.
- Show useful validation errors next to the relevant field.
- Never silently discard a user’s edited content.
- Make empty, loading, provider-unavailable, malformed-result, and network-error states distinct and actionable.
- Keep manual/offline workflows available when AI credentials are absent.

## 4. Add AI speech practice and connect it to lesson generation

The application should have an actual AI-assisted speaking workflow, not only generic speech capability reporting.

Implement or complete a speech-practice flow that can:

- Generate a short Chinese speaking exercise from the learner’s level, target vocabulary, grammar, and weaknesses.
- Produce structured practice content: prompt, model Chinese sentence, pinyin, translation, vocabulary notes, tone focus, and optional follow-up prompts.
- Let the learner generate a new exercise, edit the prompt, replay reference audio, record an answer, and receive feedback.
- Use browser speech APIs where available and clearly report when they are unavailable.
- Separate speech synthesis, speech recognition, microphone permission, and pitch analysis states.
- Provide a real button to request microphone permission.
- Explain exactly how to grant permission and what to do if permission was previously denied.
- Include a button/link to browser permission settings or a concise browser-specific recovery message when the browser does not expose a direct settings link.
- Never report “permission required” without an action the user can take.
- If AI feedback is unavailable, provide a manual self-assessment fallback instead of a fake score.

Connect this capability to AI lesson generation:

- Lesson generation should be able to include speaking exercises when appropriate.
- The learner should be able to turn a generated lesson sentence into a speaking drill.
- Generated speaking content should use the same vocabulary, grammar, and learner context as the lesson.
- Reuse existing AI provider configuration and guardrails rather than creating an unrelated AI system.
- Add tests for schema validation, provider absence, malformed AI output, and the manual fallback.

## 5. Fix the Notes / Scholar UI

Investigate the Notes Scholar screen, especially the top navigation/header section. The top navigation currently has an abnormally large vertical height.

- Find the actual CSS/layout cause rather than adding a one-off negative margin.
- Compare it with the other dense application routes.
- Fix excessive padding, min-height, line-height, flex alignment, or nested header sizing as appropriate.
- Verify the result at desktop and mobile widths.
- Make sure the fix does not break sticky positioning, scrolling, keyboard navigation, or responsive layout.

## 6. Perform a whole-product UI/UX audit

Do not limit the work to the explicitly listed bugs. Evaluate the entire UI/UX system and find related problems across the application.

Audit all major routes, including dashboard, reader, dictionary, review, lessons, handwriting, handwriting OCR, speaking, notes, progress, settings, exams, and AI flows.

Look specifically for:

- Dead buttons or buttons that do not explain why they are disabled.
- Errors without a recovery action.
- Permission warnings without a permission/request button.
- Loading states that look frozen.
- Empty states that do not explain what to do next.
- Inconsistent navigation/header heights.
- Broken mobile layouts and horizontal overflow.
- Text that is too small or low contrast.
- Missing focus states and keyboard accessibility issues.
- Inconsistent labels, terminology, spacing, and button hierarchy.
- Destructive actions without confirmation or undo.
- AI output that cannot be edited, copied, saved, retried, or rejected.
- Provider failures that are shown as generic errors instead of actionable states.
- Places where the learner model could be changed without confirmation.

Create a short audit document listing findings by severity, then fix the high- and medium-severity issues that are in scope for this pass. Do not hide unresolved issues; document them clearly.

## 7. Engineering requirements

- Preserve existing data and migrations.
- Keep offline/manual flows working with zero API keys.
- Do not upload handwriting or correction data without an explicit user-facing configuration and explanation.
- Use existing design tokens and shared components instead of introducing duplicate styling systems.
- Add focused tests for recognizer provider selection, fallback behavior, speech permission states, AI result validation, and the most important UI state transitions.
- Run `npm test`, `npx tsc --noEmit`, and the project lint command.
- If existing unrelated lint failures remain, report them separately and do not misrepresent the project as clean.
- Verify the important routes in a real browser at desktop and mobile widths.
- End with a concise implementation report containing changed files, behavior changes, test results, known limitations, and license decisions.

The goal is a refined, honest, usable learning product: accurate handwriting candidates, actionable speech and AI workflows, editable generated content, consistent responsive UI, and no dead-end error states.
