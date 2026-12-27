'use client';

/**
 * DialogueBlock (WS2) — dialogue lines with role-colored span chips on the
 * hanzi (authored `spans` else deterministic fallback), inline SpeakerButton,
 * a clean per-block translation toggle, and a hover-revealed "Pin to Notes"
 * per line (SaveToNotesPopover — the speaker travels with the clip).
 */
import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { SealBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SaveToNotesPopover } from '@/components/notes/SaveToNotesPopover';
import { RoleSpanText } from './LessonFocus';
import { fallbackKey, type FallbackSpan } from '@/lib/lessons/highlight';
import type { LessonBlockType } from '@/lib/lessons/schema';

type DialogueBlockData = Extract<LessonBlockType, { type: 'dialogue' }>;

export function DialogueBlock({
  block,
  fallback,
  sourceLessonId,
}: {
  block: DialogueBlockData;
  fallback?: Map<string, FallbackSpan[]>;
  sourceLessonId?: string;
}) {
  const [showEn, setShowEn] = React.useState(true);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <SectionLabel>{block.title}</SectionLabel>
        <Button
          variant="ghost"
          size="xs"
          onClick={() => setShowEn((v) => !v)}
          aria-pressed={showEn}
          title={showEn ? 'Hide the English translations' : 'Show the English translations'}
        >
          {showEn ? <EyeOff size={11} /> : <Eye size={11} />}
          {showEn ? 'Hide' : 'Show'} EN
        </Button>
      </div>

      <ul className="space-y-2">
        {block.lines.map((l, i) => {
          const spans = l.spans?.length ? l.spans : fallback?.get(fallbackKey(block.id, i));
          return (
            <li
              key={i}
              className="group sheet-tactile rounded-card border border-hairline bg-surface px-3 py-2.5"
            >
              <div className="flex items-start gap-2">
                <SealBadge tone="outline" mono>
                  {l.speaker}
                </SealBadge>
                <div className="min-w-0 flex-1">
                  <RoleSpanText
                    className="block font-hanzi text-[18px] leading-[1.8] text-ink"
                    spans={spans}
                    text={l.hanzi}
                  />
                  <RoleSpanText
                    className="mt-0.5 block font-mono text-[11px] text-ink-3"
                    text={l.pinyin}
                  />
                  {showEn ? (
                    <p className="mt-0.5 block text-[13px] leading-relaxed text-ink-2">{l.translation}</p>
                  ) : null}
                </div>
                <div className="ml-auto shrink-0 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                  <SaveToNotesPopover
                    payload={{ kind: 'dialogue-line', speaker: l.speaker, zh: l.hanzi, en: l.translation }}
                    sourceLessonId={sourceLessonId}
                    triggerLabel="Pin to Notes"
                  />
                </div>
                <SpeakerButton text={l.hanzi} label={`Play ${l.speaker} line`} />
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
