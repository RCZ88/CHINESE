'use client';

/**
 * HANZI LAB V4 — Stream F — TutorInlineRenderer.
 *
 * Renders a TutorAnswer (the inline teaching artifact for quick-answer /
 * explanation depths): the prose lead first (`.zh-example` styling when the
 * lead is predominantly Chinese), then each typed presentation block with
 * the app's existing CSS contract classes (.frame-double, .hl-frame,
 * .zh-example, .micro-label …). Interactions are local and self-contained:
 * the micro-exercise is a self-check MCQ (click → correct/incorrect + why),
 * knowledge-link chips delegate to `onOpenEntity`, and each clippable block
 * exposes a "Save" chip through `onSaveClip`. No lesson renderer is reused —
 * Stream B owns full-lesson rendering.
 */
import * as React from 'react';
import { BookmarkPlus, Check, CornerDownRight, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import type { SaveToNotesPayload } from '@/lib/notes/clips';
import { clipFromBlock } from './logic';
import { chineseShare } from './answer';
import type { AnswerExample, TutorAnswer, TutorAnswerBlock } from './answer';

export type OpenEntityRef = { kind?: string; key: string };

export function TutorInlineRenderer({
  answer,
  onOpenEntity,
  onSaveClip,
}: {
  answer: TutorAnswer;
  /** wired by the page — opens the dictionary/inspector for a knowledge chip */
  onOpenEntity?: (ref: OpenEntityRef) => void;
  /** wired by the page — saves the block's representative clip to notes */
  onSaveClip?: (clip: SaveToNotesPayload) => void;
}) {
  const leadIsChinese = chineseShare(answer.answer) > 0.5;
  return (
    <div className="space-y-4">
      <article className="sheet-tactile rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-label="Tutor answer">
        <SectionLabel className="mb-2">Answer</SectionLabel>
        {leadIsChinese ? (
          <p className="zh-example text-ink">{answer.answer}</p>
        ) : (
          <p className="text-[15px] leading-relaxed text-ink">{answer.answer}</p>
        )}
      </article>
      {answer.blocks.map((block, i) => (
        <AnswerBlockView
          key={i}
          block={block}
          index={i}
          onOpenEntity={onOpenEntity}
          onSaveClip={onSaveClip}
        />
      ))}
      {/* root-level natural-Mandarin rescue sections (translation /
          mixed-language intents carry these alongside the blocks) */}
      {answer.naturalMandarinSuggestions?.length ? (
        <article
          className="rounded-card border border-hairline bg-surface p-4"
          aria-label="Natural Mandarin suggestions"
        >
          <header className="mb-3 flex flex-wrap items-center gap-2">
            <span className="seal-label text-ink-3">natural-mandarin</span>
            <span className="text-[13px] font-semibold text-ink">How a native speaker would say it</span>
          </header>
          <ul className="space-y-2">
            {answer.naturalMandarinSuggestions.map((s, i) => (
              <li key={i} className="rounded-card border border-jade/40 bg-jade-soft px-3 py-2">
                <p className="zh-example text-ink">{s.zh}</p>
                {s.pinyin ? <p className="font-mono text-[11px] text-ink-3">{s.pinyin}</p> : null}
                {s.en ? <p className="text-[13px] leading-relaxed text-ink-2">{s.en}</p> : null}
              </li>
            ))}
          </ul>
        </article>
      ) : null}
      {answer.corrections?.length ? (
        <article className="rounded-card border border-hairline bg-surface p-4" aria-label="Corrections">
          <header className="mb-3 flex flex-wrap items-center gap-2">
            <span className="seal-label text-ink-3">corrections</span>
            <span className="text-[13px] font-semibold text-ink">Your attempt, fixed</span>
          </header>
          <ul className="space-y-2">
            {answer.corrections.map((c, i) => (
              <li key={i} className="rounded-card border border-hairline bg-subtle px-3 py-2">
                <p className="flex items-start gap-1.5 text-[14px] text-cinnabar">
                  <X size={14} className="mt-0.5 shrink-0" aria-hidden />
                  <span className="font-hanzi">{c.wrong}</span>
                </p>
                <p className="mt-1 flex items-start gap-1.5 text-[14px] text-jade">
                  <Check size={14} className="mt-0.5 shrink-0" aria-hidden />
                  <span className="font-hanzi">{c.right}</span>
                </p>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{c.why}</p>
              </li>
            ))}
          </ul>
        </article>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Block shell — header + body + the optional inline Save chip
// ---------------------------------------------------------------------------

function AnswerBlockView({
  block,
  index,
  onOpenEntity,
  onSaveClip,
}: {
  block: TutorAnswerBlock;
  index: number;
  onOpenEntity?: (ref: OpenEntityRef) => void;
  onSaveClip?: (clip: SaveToNotesPayload) => void;
}) {
  const clip = onSaveClip ? clipFromBlock(block) : null;
  return (
    <article className="rounded-card border border-hairline bg-surface p-4" aria-label={`Block ${index + 1} — ${block.type}`}>
      <header className="mb-3 flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px] text-ink-3">{index + 1}</span>
        <span className="seal-label text-ink-3">{block.type}</span>
        {'title' in block && block.title ? <span className="text-[13px] font-semibold text-ink">{block.title}</span> : null}
        {clip ? (
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto"
            title="Save this block's key content to your notes"
            onClick={() => onSaveClip?.(clip)}
          >
            <BookmarkPlus size={12} /> Save
          </Button>
        ) : null}
      </header>
      {block.type === 'word-definition' ? <WordDefinitionBlock block={block} /> : null}
      {block.type === 'grammar-rule' ? <GrammarRuleBlock block={block} /> : null}
      {block.type === 'synonym-comparison' ? <SynonymComparisonBlock block={block} /> : null}
      {block.type === 'common-mistakes' ? <CommonMistakesBlock block={block} /> : null}
      {block.type === 'examples' ? <ExamplesBlock block={block} /> : null}
      {block.type === 'micro-exercise' ? <MicroExerciseBlock block={block} /> : null}
      {block.type === 'knowledge-link' ? <KnowledgeLinkBlock block={block} onOpenEntity={onOpenEntity} /> : null}
      {block.type === 'translation-suggestion' ? <TranslationSuggestionBlock block={block} /> : null}
      {block.type === 'correction' ? <CorrectionBlock block={block} /> : null}
    </article>
  );
}

/** A zh / pinyin / en example row — the recurring presentation atom. */
function ExampleRow({ ex }: { ex: AnswerExample }) {
  return (
    <li className="rounded-card border border-hairline bg-subtle px-3 py-2">
      <p className="zh-example text-ink">{ex.zh}</p>
      {ex.pinyin ? <p className="font-mono text-[11px] text-ink-3">{ex.pinyin}</p> : null}
      {ex.en ? <p className="text-[13px] leading-relaxed text-ink-2">{ex.en}</p> : null}
      {ex.note ? <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">{ex.note}</p> : null}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Per-kind block renderers
// ---------------------------------------------------------------------------

function WordDefinitionBlock({ block }: { block: Extract<TutorAnswerBlock, { type: 'word-definition' }> }) {
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-hanzi text-[24px] font-semibold text-ink">{block.headword}</span>
        {block.pinyin ? <span className="font-mono text-[12px] text-ink-3">{block.pinyin}</span> : null}
        {block.pos ? <span className="hl-frame" title="part of speech">{block.pos}</span> : null}
      </div>
      <ol className="space-y-2">
        {block.senses.map((sense, i) => (
          <li key={i} className="rounded-card border border-hairline bg-subtle px-3 py-2">
            <p className="text-[13px] leading-relaxed text-ink">
              <span className="mr-1.5 font-mono text-[10px] text-ink-3">{i + 1}</span>
              {sense.gloss}
            </p>
            {sense.examples?.length ? (
              <ul className="mt-1.5 space-y-1.5">
                {sense.examples.map((ex, j) => (
                  <ExampleRow key={j} ex={ex} />
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
      {block.note ? <p className="text-[12px] leading-relaxed text-ink-2">{block.note}</p> : null}
    </div>
  );
}

function GrammarRuleBlock({ block }: { block: Extract<TutorAnswerBlock, { type: 'grammar-rule' }> }) {
  return (
    <div className="space-y-3">
      <div className="frame-double rounded-card bg-subtle px-4 py-3">
        <p className="text-[15px] font-semibold leading-relaxed text-ink">{block.statement}</p>
        {block.formula ? (
          <p className="mt-1.5 font-mono text-[12px] text-ink-2">{block.formula}</p>
        ) : null}
      </div>
      {block.explanation ? <p className="text-[13px] leading-relaxed text-ink-2">{block.explanation}</p> : null}
      {block.example ? (
        <ul className="space-y-1.5">
          <ExampleRow ex={block.example} />
        </ul>
      ) : null}
      {block.exceptions?.length ? (
        <div>
          <span className="micro-label text-ink-3">Exceptions</span>
          <ul className="mt-1 space-y-1">
            {block.exceptions.map((ex, i) => (
              <li key={i} className="text-[12px] leading-relaxed text-ink-2">
                <CornerDownRight size={11} className="mr-1 inline shrink-0 text-ochre" />
                {ex}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function SynonymWordColumn({
  word,
}: {
  word: Extract<TutorAnswerBlock, { type: 'synonym-comparison' }>['words'][number];
}) {
  return (
    <div className="min-w-0 rounded-card border border-hairline bg-subtle p-3">
      <p className="font-hanzi text-[18px] font-semibold text-ink">{word.word}</p>
      <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
        <span className="micro-label mr-1 text-ink-3">core</span> {word.core}
      </p>
      {word.syntax ? (
        <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
          <span className="micro-label mr-1 text-ink-3">syntax</span> {word.syntax}
        </p>
      ) : null}
      {word.contexts ? (
        <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
          <span className="micro-label mr-1 text-ink-3">contexts</span> {word.contexts}
        </p>
      ) : null}
      {word.examples?.length ? (
        <ul className="mt-2 space-y-1.5">
          {word.examples.map((ex, i) => (
            <ExampleRow key={i} ex={ex} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function SynonymComparisonBlock({ block }: { block: Extract<TutorAnswerBlock, { type: 'synonym-comparison' }> }) {
  return (
    <div className="space-y-3">
      <div className="frame-double rounded-card p-2 sm:p-3">
        <div className="grid gap-2 sm:grid-cols-2">
          {block.words.map((w, i) => (
            <SynonymWordColumn key={i} word={w} />
          ))}
        </div>
      </div>
      {block.ruleOfThumb ? (
        <div className="rounded-card border border-ochre/40 bg-ochre-soft px-3 py-2">
          <span className="micro-label text-ochre">Rule of thumb</span>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{block.ruleOfThumb}</p>
        </div>
      ) : null}
    </div>
  );
}

function CommonMistakesBlock({ block }: { block: Extract<TutorAnswerBlock, { type: 'common-mistakes' }> }) {
  return (
    <ul className="space-y-2">
      {block.rows.map((row, i) => (
        <li key={i} className="rounded-card border border-hairline bg-subtle px-3 py-2">
          <div className="flex flex-col gap-0.5">
            <p className="flex items-start gap-1.5 text-[14px] text-cinnabar">
              <X size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span className="font-hanzi">{row.wrong}</span>
            </p>
            <p className="flex items-start gap-1.5 text-[14px] text-jade">
              <Check size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span className="font-hanzi">{row.right}</span>
            </p>
          </div>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{row.why}</p>
        </li>
      ))}
    </ul>
  );
}

function ExamplesBlock({ block }: { block: Extract<TutorAnswerBlock, { type: 'examples' }> }) {
  return (
    <ul className="space-y-2">
      {block.items.map((ex, i) => (
        <ExampleRow key={i} ex={ex} />
      ))}
    </ul>
  );
}

function MicroExerciseBlock({ block }: { block: Extract<TutorAnswerBlock, { type: 'micro-exercise' }> }) {
  const [picked, setPicked] = React.useState<number | null>(null);
  const answerIndex = Math.min(Math.max(block.answerIndex, 0), block.options.length - 1);
  const keyOutOfRange = block.answerIndex !== answerIndex;
  const revealed = picked !== null;
  return (
    <div className="space-y-2">
      <p className="text-[14px] font-medium leading-relaxed text-ink">{block.prompt}</p>
      <div className="grid gap-1.5">
        {block.options.map((option, i) => {
          const isPicked = picked === i;
          const isCorrect = i === answerIndex;
          const tone = !revealed
            ? 'border-hairline bg-surface text-ink hover:bg-subtle'
            : isCorrect
              ? 'border-jade/50 bg-jade-soft text-jade'
              : isPicked
                ? 'border-cinnabar/50 bg-cinnabar-soft text-cinnabar'
                : 'border-hairline bg-surface text-ink-3';
          return (
            <button
              key={i}
              type="button"
              disabled={revealed}
              onClick={() => setPicked(i)}
              className={`state-change rounded-card border px-3 py-2 text-left font-hanzi text-[14px] ${tone}`}
            >
              <span className="mr-2 font-mono text-[11px] text-ink-3">{String.fromCharCode(65 + i)}</span>
              {option}
            </button>
          );
        })}
      </div>
      {revealed ? (
        <div
          role="status"
          className={`rounded-card border px-3 py-2 ${
            picked === answerIndex ? 'border-jade/40 bg-jade-soft' : 'border-cinnabar/40 bg-cinnabar-soft'
          }`}
        >
          <p className={`text-[13px] font-semibold ${picked === answerIndex ? 'text-jade' : 'text-cinnabar'}`}>
            {picked === answerIndex ? 'Correct' : 'Not quite — the answer is highlighted above'}
            {keyOutOfRange ? ' (the exercise key was out of range and has been clamped)' : ''}
          </p>
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{block.explanation}</p>
          <Button variant="ghost" size="xs" className="mt-1.5" onClick={() => setPicked(null)}>
            Try again
          </Button>
        </div>
      ) : (
        <p className="text-[11px] text-ink-3">Self-check — pick an answer to reveal the explanation. Nothing is recorded.</p>
      )}
    </div>
  );
}

function KnowledgeLinkBlock({
  block,
  onOpenEntity,
}: {
  block: Extract<TutorAnswerBlock, { type: 'knowledge-link' }>;
  onOpenEntity?: (ref: OpenEntityRef) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {block.links.map((link, i) =>
        onOpenEntity ? (
          <button
            key={i}
            type="button"
            title={link.why ?? `Open ${link.kind ?? 'this item'} in the dictionary`}
            onClick={() => onOpenEntity({ kind: link.kind, key: link.key })}
            className="hl-frame hl-hover state-change rounded-card border border-hairline bg-surface px-2 py-1 text-left"
          >
            <span className="font-hanzi text-[14px]">{link.label}</span>
            {link.kind ? <span className="ml-1.5 font-mono text-[10px] text-ink-3">{link.kind}</span> : null}
            {link.why ? <span className="block text-[10px] leading-snug text-ink-3">{link.why}</span> : null}
          </button>
        ) : (
          <span key={i} className="hl-frame rounded-card border border-hairline bg-surface px-2 py-1" title={link.why}>
            <span className="font-hanzi text-[14px]">{link.label}</span>
            {link.kind ? <span className="ml-1.5 font-mono text-[10px] text-ink-3">{link.kind}</span> : null}
          </span>
        ),
      )}
    </div>
  );
}

function TranslationSuggestionBlock({
  block,
}: {
  block: Extract<TutorAnswerBlock, { type: 'translation-suggestion' }>;
}) {
  return (
    <div className="space-y-2">
      <div className="rounded-card border border-jade/40 bg-jade-soft px-3 py-2.5">
        <span className="micro-label text-jade">Natural Mandarin</span>
        <p className="zh-example mt-1 text-ink">{block.natural}</p>
        {block.pinyin ? <p className="mt-1 font-mono text-[11px] text-ink-3">{block.pinyin}</p> : null}
        {block.literal ? (
          <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
            <span className="micro-label mr-1 text-ink-3">literal</span> {block.literal}
          </p>
        ) : null}
      </div>
      {block.why ? <p className="text-[12px] leading-relaxed text-ink-2">{block.why}</p> : null}
    </div>
  );
}

function CorrectionBlock({ block }: { block: Extract<TutorAnswerBlock, { type: 'correction' }> }) {
  return (
    <div className="space-y-2">
      <div className="rounded-card border border-hairline bg-subtle px-3 py-2.5">
        <p className="flex items-start gap-1.5 text-[14px] text-cinnabar">
          <X size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span className="font-hanzi">{block.original}</span>
        </p>
        <p className="mt-1 flex items-start gap-1.5 text-[14px] text-jade">
          <Check size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span className="font-hanzi">{block.corrected}</span>
        </p>
      </div>
      {block.why ? <p className="text-[12px] leading-relaxed text-ink-2">{block.why}</p> : null}
      {block.notes?.length ? (
        <ul className="space-y-1">
          {block.notes.map((note, i) => (
            <li key={i} className="text-[12px] leading-relaxed text-ink-2">
              <CornerDownRight size={11} className="mr-1 inline shrink-0 text-ochre" />
              {note}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
