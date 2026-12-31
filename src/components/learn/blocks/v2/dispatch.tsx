'use client';

/**
 * V2 block dispatcher (Stream B) — the allowlisted component map for EVERY
 * lesson block kind: the 11 V1 kinds delegate to the existing BlockRenderer
 * registry, the 27 new V2 kinds render through their dedicated v2 components,
 * and an unknown kind renders the red "registry and lesson schema are out of
 * sync" card. No AI-generated HTML/JS ever executes — only these components.
 *
 * The dispatcher is shared by SectionRenderer (section stream) and
 * TabbedExplanationBlock (nested tab content), so tabs can hold any block
 * kind except tabbed-explanation itself (schema-enforced; corrupt data hits
 * the red card defensively).
 */
import type { ReactElement } from 'react';
import { BlockRenderer } from '../BlockRenderer';
import type { StoredResult, ExerciseResultHandler } from '../ExerciseRunner';
import type { LessonBlockType } from '@/lib/lessons/schema';
import type { FallbackSpan } from '@/lib/lessons/highlight';
import type { KnowledgeEntityRef } from '@/lib/domain/types';
import type { V2Block } from '@/lib/lessons/v2/schema';
import { UnknownBlockCard } from './shell';
import { GrammarRuleBlock } from './GrammarRuleBlock';
import { WordDefinitionBlock } from './WordDefinitionBlock';
import { CommonMistakesBlock } from './CommonMistakesBlock';
import { WorkedExampleBlock } from './WorkedExampleBlock';
import { KnowledgeLinkBlock } from './KnowledgeLinkBlock';
import { AnnotatedSentenceBlock } from './AnnotatedSentenceBlock';
import { SegmentationViewBlock } from './SegmentationViewBlock';
import { CharFamilyBlock } from './CharFamilyBlock';
import { CollocationsBlock } from './CollocationsBlock';
import { SeparableVerbBlock } from './SeparableVerbBlock';
import { SynonymComparisonBlock } from './SynonymComparisonBlock';
import { SentenceTreeBlock } from './SentenceTreeBlock';
import { MorphTransformsBlock } from './MorphTransformsBlock';
import { MiniStoryBlock } from './MiniStoryBlock';
import { PassageBlock } from './PassageBlock';
import { BilingualParagraphBlock } from './BilingualParagraphBlock';
import { ComprehensionQuestionsBlock } from './ComprehensionQuestionsBlock';
import { FlowDiagramBlock } from './FlowDiagramBlock';
import { TimelineBlock } from './TimelineBlock';
import { ExpandableComparisonBlock } from './ExpandableComparisonBlock';
import { TabbedExplanationBlock } from './TabbedExplanationBlock';
import { ConceptMapBlock } from './ConceptMapBlock';
import { DraggableOrderBlock } from './DraggableOrderBlock';
import { CharSequenceDemoBlock } from './CharSequenceDemoBlock';
import { ToneContourBlock } from './ToneContourBlock';
import { HandwritingExerciseBlock } from './HandwritingExerciseBlock';
import { ReferenceAudioBlock } from './ReferenceAudioBlock';

/** Everything a block renderer may need from its host (mirrors BlockRenderer's props). */
export type V2BlockContext = {
  simplify?: (s: string) => string;
  storedResult?: StoredResult;
  sourceLessonId?: string;
  onExerciseResult?: ExerciseResultHandler;
  onCompleteLesson?: () => void;
  /** opens a knowledge entity (inspector navigation) */
  onOpenEntity?: (ref: KnowledgeEntityRef) => void;
  /** lesson-completion flag for the recap badge */
  completed?: boolean;
  /** deterministic fallback spans for legacy examples/dialogue blocks */
  fallback?: Map<string, FallbackSpan[]>;
  /** nesting depth (tab content is depth ≥ 1) — guards runaway recursion */
  depth?: number;
};

const noopResult: ExerciseResultHandler = () => undefined;

/** Render ONE block (V1 or V2 kind) through the allowlisted registries. */
export function renderV2Block(block: V2Block, ctx: V2BlockContext): ReactElement {
  switch (block.type) {
    // ---- V1 kinds → the existing registry (unchanged behavior) ----------------
    case 'core-intuition':
    case 'word-order-formula':
    case 'word-order-transformer':
    case 'contrast-table':
    case 'vocab-cards':
    case 'examples':
    case 'character-demo':
    case 'character-anatomy':
    case 'dialogue':
    case 'exercise':
    case 'recap':
      return (
        <BlockRenderer
          block={block as LessonBlockType}
          simplify={ctx.simplify}
          storedResult={ctx.storedResult}
          onExerciseResult={ctx.onExerciseResult ?? noopResult}
          completed={ctx.completed ?? false}
          onCompleteLesson={block.type === 'recap' ? ctx.onCompleteLesson : undefined}
          fallback={ctx.fallback}
          sourceLessonId={ctx.sourceLessonId}
        />
      );

    // ---- new V2 kinds → the v2 component map ---------------------------------
    case 'grammar-rule':
      return <GrammarRuleBlock block={block} />;
    case 'word-definition':
      return <WordDefinitionBlock block={block} />;
    case 'common-mistakes':
      return <CommonMistakesBlock block={block} />;
    case 'worked-example':
      return <WorkedExampleBlock block={block} />;
    case 'knowledge-link':
      return <KnowledgeLinkBlock block={block} onOpenEntity={ctx.onOpenEntity} />;
    case 'annotated-sentence':
      return <AnnotatedSentenceBlock block={block} />;
    case 'segmentation-view':
      return <SegmentationViewBlock block={block} />;
    case 'char-family':
      return <CharFamilyBlock block={block} />;
    case 'collocations':
      return <CollocationsBlock block={block} />;
    case 'separable-verb':
      return <SeparableVerbBlock block={block} />;
    case 'synonym-comparison':
      return <SynonymComparisonBlock block={block} />;
    case 'sentence-tree':
      return <SentenceTreeBlock block={block} />;
    case 'morph-transforms':
      return <MorphTransformsBlock block={block} />;
    case 'mini-story':
      return <MiniStoryBlock block={block} />;
    case 'passage':
      return <PassageBlock block={block} />;
    case 'bilingual-paragraph':
      return <BilingualParagraphBlock block={block} />;
    case 'comprehension-questions':
      return <ComprehensionQuestionsBlock block={block} />;
    case 'flow-diagram':
      return <FlowDiagramBlock block={block} />;
    case 'timeline':
      return <TimelineBlock block={block} />;
    case 'expandable-comparison':
      return <ExpandableComparisonBlock block={block} />;
    case 'tabbed-explanation':
      // depth guard: schema forbids tabs-in-tabs; corrupt data still renders
      return (ctx.depth ?? 0) >= 1 ? (
        <UnknownBlockCard kind="tabbed-explanation (nested)" />
      ) : (
        <TabbedExplanationBlock block={block} ctx={ctx} />
      );
    case 'concept-map':
      return <ConceptMapBlock block={block} />;
    case 'draggable-order':
      return <DraggableOrderBlock block={block} />;
    case 'char-sequence-demo':
      return <CharSequenceDemoBlock block={block} />;
    case 'tone-contour':
      return <ToneContourBlock block={block} />;
    case 'handwriting-exercise':
      return <HandwritingExerciseBlock block={block} />;
    case 'reference-audio':
      return <ReferenceAudioBlock block={block} />;
    default: {
      // exhaustiveness net — every known kind has a case above; an unknown
      // kind (schema/renderer drift) lands here in the red card at runtime.
      const kind = (block as { type?: string } | null)?.type ?? 'unknown';
      return <UnknownBlockCard kind={kind} />;
    }
  }
}
