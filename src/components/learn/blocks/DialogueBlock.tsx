'use client';

/**
 * DialogueBlock (WS2) — dialogue lines with role-colored span chips on the
 * hanzi (authored `spans` else deterministic fallback), inline SpeakerButton,
 * a clean per-block translation toggle, and a hover-revealed "Pin to Notes"
 * per line (SaveToNotesPopover — the speaker travels with the clip).
 *
 * WS5 (difficulty): pinyin/English visibility adapts to the live tier —
 * foundational/standard keep the pinyin row, challenging/stretch hide it
 * behind a per-item 「显示 pinyin」toggle and start the English toggle hidden.
 * Only VISIBILITY changes — the span chips + focus linking are untouched.
 * Without a provider the tier falls back to 'standard' (the pre-v5 rendering).
 */
import * as React from 'react';
import { Eye, EyeOff, Languages } from 'lucide-react';
import { SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { SealBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SaveToNotesPopover } from '@/components/notes/SaveToNotesPopover';
import { RoleSpanText } from './LessonFocus';
import { scaffoldingFor, useLessonDifficulty } from '@/lib/lessons/difficulty';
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
  // WS5 — live tier (fallback 'standard' without a provider: pre-v5 behavior)
  const { difficulty } = useLessonDifficulty();
  const sc = scaffoldingFor(difficulty);
  // challenging/stretch start with the English support hidden (still available
  // behind the toggle — hidden ≠ removed)
  const [showEn, setShowEn] = React.useState(() => !sc.hidePinyinByDefault);
  // per-line pinyin reveals (challenging/stretch only — a Set of line indices)
  const [pinyinShown, setPinyinShown] = React.useState<ReadonlySet<number>>(new Set());
  const togglePinyin = (i: number) =>
    setPinyinShown((s) => {
      const next = new Set(s);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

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
                  {sc.hidePinyinByDefault ? (
                    <div className="mt-0.5">
                      {pinyinShown.has(i) ? (
                        <RoleSpanText
                          className="block font-mono text-[11px] text-ink-3"
                          text={l.pinyin}
                        />
                      ) : null}
                      <button
                        type="button"
                        onClick={() => togglePinyin(i)}
                        aria-pressed={pinyinShown.has(i)}
                        className="state-change mt-0.5 inline-flex items-center gap-1 rounded-chip border border-hairline bg-rail px-1.5 py-0.5 text-[10px] text-ink-3 hover:border-strong hover:text-ink-2"
                        title={
                          pinyinShown.has(i)
                            ? 'Hide the pinyin for this line'
                            : 'Reveal the pinyin for this line — harder tiers keep it behind a click'
                        }
                      >
                        <Languages size={10} />
                        {pinyinShown.has(i) ? '隐藏 pinyin' : '显示 pinyin'}
                      </button>
                    </div>
                  ) : (
                    <RoleSpanText
                      className="pinyin-line mt-0.5 block font-mono text-[11px] text-ink-3"
                      text={l.pinyin}
                    />
                  )}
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
