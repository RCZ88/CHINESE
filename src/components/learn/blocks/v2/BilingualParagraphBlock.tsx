/**
 * bilingual-paragraph — one paragraph pair: Chinese on top (`.zh-example`),
 * English beneath, optional note; the reading-comprehension building block.
 */
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import type { z } from 'zod';
import type { bilingualParagraphBlockSchema } from '@/lib/lessons/v2/schema';
import { PinyinRuby } from '../../PinyinRuby';

type BilingualBlock = z.infer<typeof bilingualParagraphBlockSchema>;

export function BilingualParagraphBlock({ block }: { block: BilingualBlock }) {
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-2">
        <SpeakerButton text={block.zh} label="Play the Chinese paragraph" />
        <PinyinRuby as="p" text={block.zh} className="zh-example min-w-0 flex-1 text-ink" />
      </div>
      <p className="border-l-2 border-hairline pl-3 text-[13px] leading-[1.75] text-ink-2">{block.en}</p>
      {block.note ? <p className="text-[11px] leading-relaxed text-ink-3">{block.note}</p> : null}
    </div>
  );
}
