/**
 * word-definition — a dictionary-style entry for ONE word: hanzi focal header
 * with pinyin + part-of-speech badge, numbered senses with examples, and an
 * optional etymology line.
 */
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SealBadge } from '@/components/ui/SealBadge';
import { History } from 'lucide-react';
import type { z } from 'zod';
import type { wordDefinitionBlockSchema } from '@/lib/lessons/v2/schema';

type DefinitionBlock = z.infer<typeof wordDefinitionBlockSchema>;

export function WordDefinitionBlock({ block }: { block: DefinitionBlock }) {
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-3">
        <span className="hanzi-focal min-w-0 leading-none text-ink">{block.word}</span>
        <SpeakerButton text={block.word} label={`Play ${block.word}`} />
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono text-[13px] text-ink-2">{block.pinyin}</span>
        {block.partOfSpeech ? <SealBadge tone="indigo">{block.partOfSpeech}</SealBadge> : null}
        <SealBadge tone="outline" mono>
          {block.senses.length} sense{block.senses.length === 1 ? '' : 's'}
        </SealBadge>
      </div>

      <ol className="space-y-2">
        {block.senses.map((sense, i) => (
          <li key={i} className="sheet-tactile rounded-card border border-hairline bg-surface px-3 py-2.5">
            <p className="text-[14px] leading-relaxed text-ink">
              <span className="mr-1.5 font-mono text-[11px] text-ink-3">{i + 1}.</span>
              {sense.gloss}
            </p>
            {sense.note ? <p className="mt-1 pl-4 text-[12px] leading-relaxed text-ink-3">{sense.note}</p> : null}
            {sense.example ? (
              <div className="mt-1.5 rounded-chip bg-inspector px-2.5 py-1.5">
                <p className="zh-example text-[19px] leading-[1.8] text-ink sm:text-[20px]">{sense.example.zh}</p>
                {sense.example.pinyin ? (
                  <p className="mt-0.5 font-mono text-[11px] leading-relaxed text-ink-3">{sense.example.pinyin}</p>
                ) : null}
                {sense.example.en ? (
                  <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{sense.example.en}</p>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ol>

      {block.etymology ? (
        <p className="flex items-start gap-1.5 text-[13px] leading-relaxed text-ink-2">
          <History size={13} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <span>{block.etymology}</span>
        </p>
      ) : null}
    </div>
  );
}
