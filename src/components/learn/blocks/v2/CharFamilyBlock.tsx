/**
 * char-family — one character focal plate + the grid of common words built
 * on it, each with pinyin, meaning and a relation badge.
 */
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SealBadge } from '@/components/ui/SealBadge';
import type { z } from 'zod';
import type { charFamilyBlockSchema } from '@/lib/lessons/v2/schema';

type FamilyBlock = z.infer<typeof charFamilyBlockSchema>;

export function CharFamilyBlock({ block }: { block: FamilyBlock }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <span className="hanzi-focal min-w-0 leading-none text-ink">{block.char}</span>
        <div className="min-w-0">
          <SectionLabel>{block.title ?? `Character family of ${block.char}`}</SectionLabel>
          <p className="mt-0.5 text-[12px] leading-relaxed text-ink-3">
            {block.family.length} related word{block.family.length === 1 ? '' : 's'} share this character
          </p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        {block.family.map((member, i) => (
          <div
            key={i}
            className="sheet-tactile rounded-card border border-hairline bg-surface p-3"
          >
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-1.5">
                  <p className="font-hanzi text-[18px] font-medium leading-[1.4] text-ink">{member.word}</p>
                  {member.relation ? <SealBadge tone="outline">{member.relation}</SealBadge> : null}
                </div>
                {member.pinyin ? <p className="font-mono text-[11px] text-ink-3">{member.pinyin}</p> : null}
                {member.meaning ? (
                  <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{member.meaning}</p>
                ) : null}
              </div>
              <SpeakerButton text={member.word} label={`Play ${member.word}`} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
