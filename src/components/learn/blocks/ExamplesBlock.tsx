'use client';

/**
 * ExamplesBlock (WS2) — structure-first example rendering:
 *  - hanzi as `.zh-example` (Noto Serif SC 22–24px) role-colored span chips
 *    (`spans` when authored, else the deterministic `fallbackSpans` map),
 *  - pinyin aligned via `pinyinSpans`, English via `enSpans`,
 *  - every span hover/tap-linked to the lesson focus (formula stage answers
 *    back — matching underlines, the rest dims),
 *  - inline SpeakerButton + clean per-block translation toggle,
 *  - hover-revealed "Pin to Notes" per line via SaveToNotesPopover.
 *
 * WS5 (difficulty): pinyin/English visibility adapts to the live tier —
 * foundational/standard keep the full pinyin row (foundational = "full ruby
 * support"), challenging/stretch hide it behind a per-item 「显示 pinyin」toggle
 * and start the English toggle hidden. Only VISIBILITY changes — the span
 * data + LessonFocusProvider linking is untouched at every tier. Without a
 * provider the tier falls back to 'standard' (the pre-v5 rendering).
 */
import * as React from 'react';
import { Eye, EyeOff, Languages } from 'lucide-react';
import { SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SaveToNotesPopover } from '@/components/notes/SaveToNotesPopover';
import { RoleSpanText } from './LessonFocus';
import { scaffoldingFor, useLessonDifficulty } from '@/lib/lessons/difficulty';
import { fallbackKey, type FallbackSpan } from '@/lib/lessons/highlight';
import type { LessonBlockType } from '@/lib/lessons/schema';

type ExamplesBlockData = Extract<LessonBlockType, { type: 'examples' }>;

export function ExamplesBlock({
  block,
  fallback,
  sourceLessonId,
}: {
  block: ExamplesBlockData;
  fallback?: Map<string, FallbackSpan[]>;
  sourceLessonId?: string;
}) {
  // WS5 — live tier (fallback 'standard' without a provider: pre-v5 behavior)
  const { difficulty } = useLessonDifficulty();
  const sc = scaffoldingFor(difficulty);
  // challenging/stretch start with the English support hidden (still available
  // behind the toggle — hidden ≠ removed)
  const [showEn, setShowEn] = React.useState(() => !sc.hidePinyinByDefault);
  // per-item pinyin reveals (challenging/stretch only — a Set of item indices)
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

      <ul className="space-y-2.5">
        {block.items.map((it, i) => {
          const spans = it.spans?.length ? it.spans : fallback?.get(fallbackKey(block.id, i));
          return (
            <li
              key={i}
              className="group sheet-tactile rounded-card border border-hairline bg-surface px-3 py-2.5"
            >
              <div className="flex items-start gap-2">
                <SpeakerButton text={it.hanzi} label={`Play ${it.hanzi}`} />
                <div className="min-w-0 flex-1">
                  <RoleSpanText className="zh-example block text-ink" spans={spans} text={it.hanzi} />
                  {it.pinyin ? (
                    sc.hidePinyinByDefault ? (
                      <div className="mt-0.5">
                        {pinyinShown.has(i) ? (
                          <RoleSpanText
                            className="block font-mono text-[11px] leading-relaxed text-ink-3"
                            spans={it.pinyinSpans}
                            text={it.pinyin}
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
                        className="pinyin-line mt-0.5 block font-mono text-[11px] leading-relaxed text-ink-3"
                        spans={it.pinyinSpans}
                        text={it.pinyin}
                      />
                    )
                  ) : null}
                  {showEn ? (
                    <RoleSpanText
                      className="mt-1 block text-[13px] leading-relaxed text-ink-2"
                      spans={it.enSpans}
                      text={it.translation}
                    />
                  ) : null}
                  {it.note ? <p className="mt-1 text-[11px] leading-relaxed text-ink-3">{it.note}</p> : null}
                </div>
                <div className="ml-auto shrink-0 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
                  <SaveToNotesPopover
                    payload={{ kind: 'example', zh: it.hanzi, pinyin: it.pinyin, en: it.translation }}
                    sourceLessonId={sourceLessonId}
                    triggerLabel="Pin to Notes"
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
