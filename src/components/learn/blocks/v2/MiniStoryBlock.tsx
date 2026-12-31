/**
 * mini-story — a short narrative: each paragraph renders zh (`.zh-example`),
 * optional pinyin, optional English, and its inline vocab glosses as chips.
 */
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { BookMarked } from 'lucide-react';
import type { z } from 'zod';
import type { miniStoryBlockSchema } from '@/lib/lessons/v2/schema';
import { PinyinRuby } from '../../PinyinRuby';

type StoryBlock = z.infer<typeof miniStoryBlockSchema>;

export function MiniStoryBlock({ block }: { block: StoryBlock }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <BookMarked size={14} className="shrink-0 text-ink-3" aria-hidden />
        <SectionLabel>{block.title}</SectionLabel>
      </div>

      <div className="space-y-3">
        {block.paragraphs.map((p, i) => (
          <article
            key={i}
            className="glass-card px-3.5 py-3"
            aria-label={`Paragraph ${i + 1}`}
          >
            <div className="flex items-start gap-2">
              <SpeakerButton text={p.zh} label={`Play paragraph ${i + 1}`} />
              <div className="min-w-0 flex-1">
                <PinyinRuby as="p" text={p.zh} className="zh-example text-ink" />
                {p.pinyin ? (
                  <p className="pinyin-line mt-1 font-mono text-[11px] leading-relaxed text-ink-3">{p.pinyin}</p>
                ) : null}
                {p.en ? <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{p.en}</p> : null}
                {p.vocabGlosses?.length ? (
                  <ul className="mt-2 flex flex-wrap gap-1 border-t border-hairline pt-2">
                    {p.vocabGlosses.map((g, j) => (
                      <li
                        key={j}
                        className="hl-slotA rounded-chip px-1.5 py-0.5 text-[12px]"
                        title={g.meaning}
                      >
                        <span className="font-hanzi">{g.word}</span>
                        <span className="ml-1 text-[11px] text-ink-2">{g.meaning}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
