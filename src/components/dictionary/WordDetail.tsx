'use client';

/**
 * WordDetail — dictionary word entry (multi-char): MANDATORY character tabs row
 * ([模][型]) ABOVE a big focal Tian-Zi-Ge plate; a tab switch moves the plate
 * char and the constituent's mini metadata below the complete WordInspector
 * (which receives the first Tatoeba example as its context sentence).
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowRight } from 'lucide-react';
import { getExamples, lookupWord } from '@/lib/dictionary/dictionary';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import { SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { HskBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { TianZiGe } from '@/components/ui/TianZiGe';
import { WordInspector } from '@/components/inspector/WordInspector';
import { CharDetailCore } from '@/components/dictionary/CharDetailCore';
import { AiDeepDive } from '@/components/dictionary/AiDeepDive';
import { cn } from '@/lib/utils';

export function WordDetail({
  word,
  onOpenWord,
  onOpenChar,
  autoDeepDive,
}: {
  word: string;
  onOpenWord: (word: string) => void;
  onOpenChar: (char: string) => void;
  /** open the AI Deep Dive exchange immediately (results-list AI button) */
  autoDeepDive?: boolean;
}) {
  const chars = [...word];
  const [selected, setSelected] = React.useState(0);
  const [prevWord, setPrevWord] = React.useState(word);
  if (prevWord !== word) {
    setPrevWord(word);
    setSelected(0);
  }
  const selectedChar = chars[Math.min(selected, chars.length - 1)] ?? word;

  const examples = useLiveQuery(() => getExamples(word), [word]) ?? [];
  const contextSentence = examples[0]?.[0];

  const charDict = useLiveQuery(() => lookupWord(selectedChar), [selectedChar]);
  const pinyin = charDict?.r[0] ? numberedToMarked(charDict.r[0].p) : null;
  const hsk = charDict?.h ?? charDict?.r.find((r) => r.h)?.h;

  return (
    <div className="flex flex-col gap-5">
      {/* CHARACTER TABS row ABOVE the big plate — a tab switch moves the plate */}
      <div>
        <SectionLabel>Character tabs · constituents</SectionLabel>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {chars.map((c, i) => (
            <button
              key={`${c}-${i}`}
              onClick={() => setSelected(i)}
              aria-pressed={selected === i}
              aria-label={`Show character ${c}`}
              className={cn(
                'state-change flex h-11 w-11 items-center justify-center rounded-card border font-hanzi text-[20px]',
                selected === i ? 'border-strong bg-subtle text-ink' : 'border-hairline bg-surface text-ink-2 hover:border-strong',
              )}
            >
              {c}
            </button>
          ))}
          <span className="ml-1 font-mono text-[10px] uppercase tracking-wide text-ink-3">
            {selectedChar} · {selected + 1}/{chars.length}
          </span>
        </div>
      </div>

      {/* big focal plate for the selected constituent */}
      <div className="flex flex-wrap items-start gap-4">
        <div className="focal-frame corner-ticks p-2">
          <TianZiGe char={selectedChar} size={160} />
        </div>
        <div className="min-w-[160px] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-hanzi text-[26px] font-semibold leading-tight text-ink">{selectedChar}</span>
            {pinyin && <span className="font-mono text-[13px] text-ink-2">{pinyin}</span>}
            <SpeakerButton text={selectedChar} />
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
            <HskBadge level={hsk} />
            <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">
              constituent {selected + 1} of {chars.length}
            </span>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
            The tabs and the plate share one selection — the WordInspector below covers the whole word, then this
            character&rsquo;s metadata follows underneath.
          </p>
        </div>
      </div>

      {/* the complete word inspector (first Tatoeba example as context) */}
      <div className="border-t border-hairline pt-4">
        <WordInspector
          word={word}
          contextSentence={contextSentence}
          onNavigateChar={(c) => {
            const i = chars.indexOf(c);
            if (i >= 0) setSelected(i);
            else onOpenChar(c);
          }}
        />
      </div>

      {/* the selected constituent's mini metadata + study actions BELOW the inspector */}
      <div className="border-t border-hairline pt-4">
        <CharDetailCore char={selectedChar} variant="inline" onOpenWord={onOpenWord} />
        <div className="mt-4">
          <Button variant="subtle" size="sm" onClick={() => onOpenChar(selectedChar)}>
            Full character detail — constellation &amp; examples <ArrowRight size={14} />
          </Button>
        </div>
      </div>

      {/* WS4: AI Deep Dive — persisted word enrichment for this entry */}
      <div className="border-t border-hairline pt-4">
        <AiDeepDive targetType="word" targetKey={word} autoOpen={autoDeepDive} />
      </div>
    </div>
  );
}
