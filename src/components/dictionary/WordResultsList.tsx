'use client';

/**
 * WordResultsList — dictionary word rows: hanzi headword (18px Noto Serif SC),
 * marked pinyin (mono), first definition, HSK badge, SUBTLEX frequency seal,
 * matched-mode chip and Tatoeba example count. WS4: each row also carries a
 * separate "AI Deep Dive" action (Sparkles) that opens the entry in the detail
 * dock with the word-enrichment exchange auto-opened — it is a sibling of the
 * row button, never nested inside it.
 */
import { Sparkles } from 'lucide-react';
import { HskBadge, SealBadge } from '@/components/ui/SealBadge';
import { Button } from '@/components/ui/button';
import { freqLabel } from '@/components/dictionary/dictShared';
import type { SearchHit } from '@/lib/dictionary/dictionary';

export type WordHit = SearchHit & { exampleCount: number };

export function WordResultsList({
  hits,
  onOpen,
  onDeepDive,
}: {
  hits: WordHit[];
  onOpen: (word: string) => void;
  /** WS4: open the word's detail with the AI Deep Dive exchange auto-opened */
  onDeepDive?: (word: string) => void;
}) {
  return (
    <ul className="space-y-2" aria-label="Word results">
      {hits.map((h) => {
        const hsk = h.word.h ?? h.word.r.find((r) => r.h)?.h;
        return (
          <li key={h.word.s} className="flex items-stretch gap-1.5">
            <button
              onClick={() => onOpen(h.word.s)}
              className="state-change min-w-0 flex-1 rounded-card border border-hairline bg-surface p-3 text-left hover:border-strong"
              aria-label={`Open ${h.word.s} in the detail panel`}
            >
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                <span className="font-hanzi text-[18px] font-medium text-ink">{h.word.s}</span>
                <span className="font-mono text-[12px] text-ink-2">{h.pinyinMarked}</span>
                <HskBadge level={hsk} />
                {h.word.f ? (
                  <SealBadge tone="outline" mono title={`SUBTLEX-CH ${h.word.f.toFixed(1)} per million`}>
                    {freqLabel(h.word.f)}
                  </SealBadge>
                ) : null}
                <SealBadge tone="neutral" mono title={`matched by ${h.matched}`}>
                  {h.matched}
                </SealBadge>
                {h.exampleCount > 0 ? (
                  <SealBadge tone="jade" mono title="Tatoeba example sentences indexed">
                    {h.exampleCount} ex.
                  </SealBadge>
                ) : null}
              </div>
              <div className="mt-1 line-clamp-2 text-[13px] leading-snug text-ink-2">{h.firstDef || '—'}</div>
            </button>
            {onDeepDive ? (
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 self-center"
                onClick={() => onDeepDive(h.word.s)}
                title={`AI Deep Dive — nuanced usage, near-synonyms, collocations, mistakes and personalized examples for ${h.word.s}`}
                aria-label={`AI Deep Dive for ${h.word.s}`}
              >
                <Sparkles size={13} /> AI
              </Button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
