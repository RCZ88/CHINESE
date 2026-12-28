/**
 * reference-audio — a listen-and-repeat anchor: the Chinese line (`.zh-example`)
 * with an inline SpeakerButton (Web Speech synthesis), pinyin and a note.
 */
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SectionLabel } from '@/components/ui/controls';
import type { z } from 'zod';
import type { referenceAudioBlockSchema } from '@/lib/lessons/v2/schema';

type AudioBlock = z.infer<typeof referenceAudioBlockSchema>;

export function ReferenceAudioBlock({ block }: { block: AudioBlock }) {
  return (
    <div className="space-y-2">
      <SectionLabel>reference audio</SectionLabel>
      <div className="flex items-start gap-2.5 rounded-card border border-hairline bg-inspector px-3 py-2.5">
        <SpeakerButton text={block.text} label={`Play ${block.text}`} />
        <div className="min-w-0 flex-1">
          <p className="zh-example text-ink">{block.text}</p>
          {block.pinyin ? (
            <p className="mt-1 font-mono text-[12px] leading-relaxed text-ink-3">{block.pinyin}</p>
          ) : null}
        </div>
      </div>
      {block.note ? <p className="text-[12px] leading-relaxed text-ink-2">{block.note}</p> : null}
    </div>
  );
}
