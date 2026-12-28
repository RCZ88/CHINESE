# Task v4-b — Stream B: Flexible Content Renderer & Registry (V2 blocks, sections, registry)

Repo: `/home/z/my-project/work/hanzi-lab` (work ONLY inside this repo)
Status: COMPLETE. `npx tsc --noEmit` — ZERO errors in my files (1 remaining error is `src/lib/aibridge/tasks.ts(781,1): TS1005 '}' expected` — Stream A's in-progress file, reported not fixed per boundaries). `npx eslint` clean on all my files. `npx vitest run tests/lesson-v2.test.ts tests/lesson-render.test.ts` — 45/45 green (22 + 23; the V1 render suite stays green).

## Files created (ONLY these — nothing else touched)

1. `src/lib/lessons/v2/registry.ts` — BLOCK_V2_REGISTRY + helpers.
2. `src/components/learn/blocks/v2/shell.tsx` — V2BlockShell (card frame: `.sheet-tactile` + `.frame-double`, n/total header, registry label) + UnknownBlockCard (red out-of-sync card).
3. `src/components/learn/blocks/v2/dispatch.tsx` — **the shared dispatcher** `renderV2Block(block, ctx)` + `V2BlockContext`. Exhaustive switch over ALL 38 kinds: 11 V1 kinds → existing BlockRenderer, 27 V2 kinds → my components, unknown → red card. `const kind: never = block.type` in default = compile-time exhaustiveness (a schema kind without a case breaks tsc).
4. `src/components/learn/blocks/v2/` — 27 components (one per new kind; see inventory below).
5. `src/components/learn/sections/SectionRenderer.tsx` — renders LessonSectionV2[] (nested ≤ 3, hairline-rail indent for nested levels, `.micro-label` title + `.divider-classical` + summary headers) + `useSectionAnchors(sectionIds)` helper ({setRef, scrollTo}).
6. `tests/lesson-v2.test.ts` — 22 tests (a)–(f) per spec.

## Registry API (exact signatures)

```ts
V2_REGISTRY_CATEGORIES = ['explanatory','analysis','reading','practice','visual','multimodal'] as const;
type V2BlockCategory = (typeof V2_REGISTRY_CATEGORIES)[number];
type V2BlockMeta = { category: V2BlockCategory; label: string; description: string }; // description doubles as AI prompt doc
BLOCK_V2_REGISTRY: Record<V2BlockKind, V2BlockMeta>;   // exactly V2_BLOCK_KINDS — no gaps (TS + runtime test enforced)
isV2BlockKind(type: string): type is V2BlockKind;       // V1 kinds intentionally FALSE
blockCategory(kind: V2BlockKind): V2BlockCategory;
blockV2Label(kind: V2BlockKind | string): string;       // for card headers; unknown strings pass through
```

Category mapping: explanatory(grammar-rule, word-definition, common-mistakes, worked-example, knowledge-link) · analysis(annotated-sentence, segmentation-view, char-family, collocations, separable-verb, synonym-comparison, sentence-tree, morph-transforms) · reading(mini-story, passage, bilingual-paragraph) · practice(comprehension-questions, draggable-order, handwriting-exercise) · visual(flow-diagram, timeline, expandable-comparison, tabbed-explanation, concept-map, char-sequence-demo) · multimodal(tone-contour, reference-audio).

## Component inventory (kind → component → interactive/'use client'?)

- grammar-rule → GrammarRuleBlock (static)
- word-definition → WordDefinitionBlock (static)
- common-mistakes → CommonMistakesBlock (static)
- worked-example → WorkedExampleBlock (static)
- knowledge-link → KnowledgeLinkBlock (**client** — Open button → `onOpenEntity(target)`; static preview w/o handler, no dead buttons)
- annotated-sentence → AnnotatedSentenceBlock (static; `.hl-frame/.hl-slotA/B/C` by tone bucket, `.hl-hover` CSS emphasis, code-point spans, first-wins overlaps, legend)
- segmentation-view → SegmentationViewBlock (static; cycling slot colors = visible cuts, hover glosses, gloss table)
- char-family → CharFamilyBlock (static)
- collocations → CollocationsBlock (static)
- separable-verb → SeparableVerbBlock (static; components + patterns with ✅ grammatical vs ❌ ungrammatical line-through)
- synonym-comparison → SynonymComparisonBlock (static; FLAGSHIP: word cards w/ POS/core/syntax/context-chips/examples + divider-classical rule-of-thumb footer)
- sentence-tree → SentenceTreeBlock (static; indented labeled rows, pure-CSS connector rails/elbows)
- morph-transforms → MorphTransformsBlock (static)
- mini-story → MiniStoryBlock (static)
- passage → PassageBlock (static)
- bilingual-paragraph → BilingualParagraphBlock (static)
- comprehension-questions → ComprehensionQuestionsBlock (**client** — per-question client-side grading, correct/incorrect + explanation reveal, per-question "Try again", optional `onResult(question, correct)`)
- flow-diagram → FlowDiagramBlock (static; vertical nodes + labeled connector rows, honest "missing node" tint)
- timeline → TimelineBlock (static; rail + dots)
- expandable-comparison → ExpandableComparisonBlock (**client** — accordion + Expand/Collapse all)
- tabbed-explanation → TabbedExplanationBlock (**client** — role=tablist, nested blocks via renderV2Block with depth+1; dispatcher red-cards nested tabbed defensively)
- concept-map → ConceptMapBlock (static; center focal + labeled relation rail + cross-links)
- draggable-order → DraggableOrderBlock (**client** — ExerciseRunner token-chip pattern: click/drag/Space/arrows, hydration-safe deterministic initial pool (reverse), self-check reveal + per-position feedback + Reset shuffle; NOT persisted/graded)
- char-sequence-demo → CharSequenceDemoBlock (**client** — db.charGraphics.bulkGet, MMAH_TRANSFORM stepped 300ms reveal per char, thumbnail strip + prev/next + SpeakerButton, honest missing-pack fallback)
- tone-contour → ToneContourBlock (**client** — SVG tone-shape curves 0–5 w/ pitch guides, pinyin chips + tone numbers, tap-to-pin syllable note; exports toneContourPath/toneName)
- handwriting-exercise → HandwritingExerciseBlock (**client** — GuidedPractice was too coupled (source queues/FSRS) so per spec: TianZiGe + stepped stroke reveal plate (StrokeRevealPlate pattern) + Link to `/handwriting?char=`)
- reference-audio → ReferenceAudioBlock (static; SpeakerButton + zh-example + pinyin)

## SectionRenderer contract (for the LEAD's learn/[id] V2 wiring)

```ts
<SectionRenderer
  sections={LessonSectionV2[]}          // required
  simplify? storedResult? sourceLessonId? onExerciseResult? onCompleteLesson? onOpenEntity?
  completed?                            // recap badge flag (extension of the 7 listed props)
  fallback?                             // Map<string, FallbackSpan[]> for legacy examples/dialogue spans
/>
```
Every block (V1 + V2 kinds) renders inside a V2BlockShell with a global depth-first n/total. onExerciseResult is optional — a no-op is injected for BlockRenderer. onCompleteLesson is passed ONLY to recap blocks (BlockRenderer semantics). Anchors: sections get `id="section-{id}"`; `useSectionAnchors(ids)` → `{ setRef(id), scrollTo(id) }`.

## Tests (tests/lesson-v2.test.ts — 22 passing)

(a) registry keys ≡ V2_BLOCK_KINDS exactly; well-formed meta; isV2BlockKind true for new / false for all 11 V1 kinds + garbage; category spot checks. (b) 3-section (one nested) artifact with 8 new kinds validates + zod parse. (c) all 7 semantic failures caught (OOB span, bad token slice, ghost flow node, answerIndex 5 w/ 2 options, non-permutation, duplicate id, depth-4). (d) toLessonRow depth-first order b1..b8, schemaVersion 2, sections preserved, deterministic timestamps. (e) V1 blocks parse as V2 blocks; V1 row isV2Lesson=false; upgrade → 1 section, order preserved, validates vs lessonSectionV2Schema. (f) legacy V1 fixture still validates vs untouched lessonSchema; the 11 V1 kinds unchanged.

## Known issues / notes for the lead

- `src/lib/aibridge/tasks.ts(781)` has a syntax error (Stream A mid-edit) — cascades into lesson-save/notes-groups/speaking-practice/ws4-surfaces/aibridge guardrails suite import failures + tsc. NOT mine. Other failing suites at snapshot time: context-v2 (D), knowledge/db-v7 (C/lead DB v8) — all other streams' in-flight files; everything else green (216 pass / 10 fail, none in my files).
- ComprehensionQuestionsBlock does not persist by default (self-check practice); wire `onResult` → attempts if wanted.
- `storedResult` in SectionRenderer is a single StoredResult passed through to exercise blocks (mirrors the runner's current-block pattern).
