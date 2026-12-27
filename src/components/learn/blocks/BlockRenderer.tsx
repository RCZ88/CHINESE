'use client';

/**
 * Lesson block registry — the runner renders ONLY these allowlisted types.
 * Simple blocks render inline; interactive blocks (transformer, anatomy,
 * character-demo, exercise) delegate to their dedicated components.
 *
 * WS2: block types are the schema's `LessonBlockType` (structure-first
 * fields included). The structure blocks (formula stage, contrast compare,
 * examples, dialogue) delegate to their dedicated WS2 components with the
 * deterministic fallback spans + the lesson id (notes backlink).
 */
import * as React from 'react';
import { Check } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { addWordToReview } from '@/lib/fsrs/fsrs';
import { lookupWord } from '@/lib/dictionary/dictionary';
import { SealBadge } from '@/components/ui/SealBadge';
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { Button } from '@/components/ui/button';
import { useToast } from '@/components/learn/toast';
import { cn } from '@/lib/utils';
import type { LessonBlockType } from '@/lib/lessons/schema';
import type { FallbackSpan } from '@/lib/lessons/highlight';
import { WordOrderTransformer } from './WordOrderTransformer';
import { CharacterDemoBlock } from './CharacterDemo';
import { CharacterAnatomyBlock } from './CharacterAnatomy';
import { FormulaStage } from './FormulaStage';
import { ContrastCompare } from './ContrastCompare';
import { ExamplesBlock } from './ExamplesBlock';
import { DialogueBlock } from './DialogueBlock';
import { ExerciseRunner, type StoredResult, type ExerciseResultHandler } from './ExerciseRunner';

export function BlockRenderer({
  block,
  simplify,
  storedResult,
  onExerciseResult,
  completed,
  onCompleteLesson,
  fallback,
  sourceLessonId,
}: {
  block: LessonBlockType;
  simplify?: (s: string) => string;
  storedResult?: StoredResult;
  onExerciseResult: ExerciseResultHandler;
  completed: boolean;
  onCompleteLesson?: () => void;
  /** deterministic fallback spans (lessons without authored spans) */
  fallback?: Map<string, FallbackSpan[]>;
  /** lesson id — preserved as the notes backlink on Pin-to-Notes clips */
  sourceLessonId?: string;
}) {
  switch (block.type) {
    case 'core-intuition':
      // warm ivory masthead-style card: bold cinnabar accent bar + pull-quote
      return (
        <div className="relative rounded-card border border-hairline bg-inspector px-4 py-3 pl-5">
          <span className="absolute inset-y-0 left-0 w-[3px] rounded-l-card bg-cinnabar" aria-hidden />
          <SectionLabel className="text-cinnabar">{block.title}</SectionLabel>
          <p className="mt-1.5 text-[15px] font-medium leading-[1.75] text-ink">“{block.body}”</p>
        </div>
      );

    case 'word-order-formula':
      return <FormulaStage block={block} />;

    case 'word-order-transformer':
      return <WordOrderTransformer block={block} />;

    case 'contrast-table':
      return <ContrastCompare block={block} />;

    case 'vocab-cards':
      return <VocabCardsBlock block={block} />;

    case 'examples':
      return <ExamplesBlock block={block} fallback={fallback} sourceLessonId={sourceLessonId} />;

    case 'character-demo':
      return <CharacterDemoBlock block={block} />;

    case 'character-anatomy':
      return <CharacterAnatomyBlock block={block} />;

    case 'dialogue':
      return <DialogueBlock block={block} fallback={fallback} sourceLessonId={sourceLessonId} />;

    case 'exercise':
      return (
        <ExerciseRunner
          block={block}
          simplify={simplify}
          stored={storedResult}
          onResult={onExerciseResult}
        />
      );

    case 'recap':
      return (
        <div className="space-y-3">
          <SectionLabel>{block.title}</SectionLabel>
          <p className="text-[14px] leading-[1.65] text-ink-2">{block.body}</p>
          <div className="flex flex-wrap items-center gap-2">
            {completed ? (
              <SealBadge tone="jade" mono>
                <Check size={11} className="mr-1" /> lesson complete
              </SealBadge>
            ) : null}
            {onCompleteLesson ? (
              <Button variant="primary" size="sm" onClick={onCompleteLesson}>
                Complete lesson
              </Button>
            ) : null}
          </div>
        </div>
      );

    default:
      // unreachable in practice — the schema allowlist is the single source of truth
      return <p className="text-xs text-cinnabar">Unknown block type — the renderer registry and lesson schema are out of sync.</p>;
  }
}

// ---------------------------------------------------------------------------
// vocab-cards — grid of word cards with per-word "add to review" (FSRS track)
// ---------------------------------------------------------------------------

type VocabBlock = Extract<LessonBlockType, { type: 'vocab-cards' }>;

function VocabCardsBlock({ block }: { block: VocabBlock }) {
  const toast = useToast();
  const [added, setAdded] = React.useState<string[]>([]);

  // live: which of these words already have any FSRS review card?
  const tracked = useLiveQuery(
    async () => {
      const keys = block.items.map((i) => i.word);
      const rows = await db.reviewCards.toArray();
      const withCards = new Set<string>();
      for (const row of rows) {
        const item = await db.learnerItems.get(row.itemId);
        if (item && keys.includes(item.key)) withCards.add(item.key);
      }
      return withCards;
    },
    [block],
    new Set<string>(),
  );

  async function add(word: string) {
    const dict = await lookupWord(word);
    try {
      await addWordToReview(word, {
        track: 'recall-pinyin-tones',
        traditional: dict?.t,
        hsk: dict?.h ?? dict?.r.find((r) => r.h)?.h,
      });
      setAdded((a) => [...a, word]);
      toast(`“${word}” added to review — Recall / Pinyin + Tones track`, 'jade');
    } catch {
      toast('Could not create the review card — check the console for the Dexie error.', 'cinnabar');
    }
  }

  return (
    <div className="space-y-2">
      <SectionLabel>{block.title}</SectionLabel>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {block.items.map((item) => {
          const inReview = added.includes(item.word) || tracked?.has(item.word);
          return (
            <div key={item.word} className="sheet-tactile rounded-card border border-hairline bg-surface p-3">
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1">
                  <p className="font-hanzi text-[18px] font-medium leading-[1.4] text-ink">{item.word}</p>
                  <p className="font-mono text-[11px] text-ink-3">{item.pinyin}</p>
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{item.meaning}</p>
                </div>
                <SpeakerButton text={item.word} label={`Play ${item.word}`} />
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                {inReview ? (
                  <Button variant="subtle" size="xs" disabled className="ml-auto border-jade/40 bg-jade-soft text-jade" title="Already has an FSRS review card">
                    <Check size={10} /> Added to review
                  </Button>
                ) : (
                  <Button variant="outline" size="xs" className="ml-auto" onClick={() => void add(item.word)}>
                    Add to review
                  </Button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-ink-3">
        “Add to review” creates an FSRS card on the Recall / Pinyin + Tones track. Cards never change mastery directly — only graded reviews do.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// card wrapper used by the runner stream
// ---------------------------------------------------------------------------

export function BlockCard({
  block,
  index,
  total,
  completed,
  current,
  simplify,
  storedResult,
  onExerciseResult,
  onCompleteLesson,
  setRef,
  fallback,
  sourceLessonId,
}: {
  block: LessonBlockType;
  index: number;
  total: number;
  completed: boolean;
  current: boolean;
  simplify?: (s: string) => string;
  storedResult?: StoredResult;
  onExerciseResult: ExerciseResultHandler;
  onCompleteLesson?: () => void;
  setRef?: (el: HTMLDivElement | null) => void;
  fallback?: Map<string, FallbackSpan[]>;
  sourceLessonId?: string;
}) {
  return (
    <article
      ref={setRef}
      id={`block-${block.id}`}
      aria-current={current ? 'step' : undefined}
      className={cn(
        'state-change rounded-card border bg-surface p-4 sm:p-5',
        completed ? 'border-hairline border-l-2 border-l-jade' : 'border-hairline',
        current && 'focal-frame',
      )}
    >
      <header className="mb-3 flex items-center gap-2">
        <span className="font-mono text-[11px] text-ink-3">
          {index + 1}/{total}
        </span>
        <span className="seal-label text-ink-3">{block.type}</span>
        {completed ? <Check size={13} className="text-jade" aria-label="Completed" /> : null}
      </header>
      <BlockRenderer
        block={block}
        simplify={simplify}
        storedResult={storedResult}
        onExerciseResult={onExerciseResult}
        completed={completed}
        onCompleteLesson={block.type === 'recap' ? onCompleteLesson : undefined}
        fallback={fallback}
        sourceLessonId={sourceLessonId}
      />
    </article>
  );
}
