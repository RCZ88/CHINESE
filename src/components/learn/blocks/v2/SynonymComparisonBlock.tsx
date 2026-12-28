/**
 * synonym-comparison — THE flagship comparison block. Near-synonyms side by
 * side: each word card carries pinyin, part of speech, the core sense, the
 * syntax it fits, context chips and examples; a classical-divider
 * "rule of thumb" footer tells the learner how to choose.
 */
import { cn } from '@/lib/utils';
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SealBadge } from '@/components/ui/SealBadge';
import { Lightbulb } from 'lucide-react';
import type { z } from 'zod';
import type { synonymComparisonBlockSchema } from '@/lib/lessons/v2/schema';

type ComparisonBlock = z.infer<typeof synonymComparisonBlockSchema>;

const CARD_ACCENTS = ['hl-frame', 'hl-slotA', 'hl-slotB', 'hl-slotC'] as const;

export function SynonymComparisonBlock({ block }: { block: ComparisonBlock }) {
  const cols =
    block.words.length <= 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-2 xl:grid-cols-3';

  return (
    <div className="space-y-3">
      <SectionLabel>{block.title ?? 'Synonym comparison'}</SectionLabel>
      <p className="text-[14px] font-medium leading-relaxed text-ink">
        <span className="seal-label mr-2 text-ink-3">focus</span>
        {block.focus}
      </p>

      {/* side-by-side word cards */}
      <div className={cn('grid gap-3', cols)}>
        {block.words.map((w, i) => (
          <div
            key={i}
            className="sheet-tactile rounded-card border border-hairline bg-surface p-3.5"
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-hanzi text-[24px] font-medium leading-[1.3] text-ink">{w.word}</p>
                {w.pinyin ? <p className="mt-0.5 font-mono text-[12px] text-ink-3">{w.pinyin}</p> : null}
              </div>
              {w.partOfSpeech ? (
                <SealBadge tone="indigo" className="shrink-0">
                  {w.partOfSpeech}
                </SealBadge>
              ) : null}
              <SpeakerButton text={w.word} label={`Play ${w.word}`} />
            </div>

            <div className="mt-2.5 space-y-2">
              <div>
                <p className="seal-label text-ink-3">core</p>
                <p className="mt-0.5 text-[13px] leading-[1.65] text-ink">{w.core}</p>
              </div>
              {w.syntax ? (
                <div>
                  <p className="seal-label text-ink-3">syntax</p>
                  <p className="mt-0.5 font-mono text-[12px] leading-relaxed text-ink-2">{w.syntax}</p>
                </div>
              ) : null}
              {w.contexts?.length ? (
                <div>
                  <p className="seal-label text-ink-3">contexts</p>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {w.contexts.map((c, j) => (
                      <li key={j}>
                        <span className={cn(CARD_ACCENTS[i % CARD_ACCENTS.length], 'rounded-chip px-1.5 py-0.5 text-[12px]')}>
                          {c}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {w.examples?.length ? (
                <div>
                  <p className="seal-label text-ink-3">examples</p>
                  <ul className="mt-1 space-y-1.5">
                    {w.examples.map((ex, j) => (
                      <li key={j} className="rounded-chip bg-inspector px-2.5 py-1.5">
                        <p className="font-hanzi text-[15px] leading-[1.7] text-ink">{ex.zh}</p>
                        {ex.en ? <p className="mt-0.5 text-[11px] leading-relaxed text-ink-3">{ex.en}</p> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>

      {block.ruleOfThumb ? (
        <div>
          <div className="divider-classical" aria-hidden />
          <p className="mt-2 flex items-start gap-2 rounded-card border border-ochre/30 bg-ochre-soft px-3 py-2.5 text-[13px] leading-relaxed text-ink-2">
            <Lightbulb size={14} className="mt-0.5 shrink-0 text-ochre" aria-hidden />
            <span>
              <span className="seal-label mr-1.5 text-ochre">rule of thumb</span>
              {block.ruleOfThumb}
            </span>
          </p>
        </div>
      ) : null}
    </div>
  );
}
