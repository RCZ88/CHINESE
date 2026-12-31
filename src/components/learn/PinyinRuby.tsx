'use client';

/**
 * PinyinRuby + section pinyin chrome (V5.8 §1.2).
 *
 * <PinyinRuby text="坚持" /> renders the hanzi with per-character ruby
 * pinyin (pinyin-pro via the shared pinyinForText helper). The <rt> line is
 * ALWAYS in the layout; visibility is driven purely by CSS
 * (.pinyin-hidden / .section-pinyin-off), so toggling fades rt opacity to 0
 * with zero layout shift and no text-selection breakage.
 *
 * <PinyinSectionHeader> is the per-section "Pinyin: ON/OFF" toggle row used
 * by SectionRenderer; <MasterPinyinToggle> is the sticky lesson/reader
 * "All Pinyin" control.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { pinyinForText } from '@/lib/pinyin/pinyin';
import { usePinyinPrefs } from '@/lib/pinyin/prefs';

// per-text pinyin cache — segments of a lesson re-render often
const pinyinCache = new Map<string, string[]>();

/** Per-character ruby pinyin for any hanzi string (cached, SSR-safe). */
export function rubyParts(text: string): string[] {
  const hit = pinyinCache.get(text);
  if (hit) return hit;
  const parts = Array.from(text).map((ch) => (isHan(ch) ? pinyinForText(ch, 'tone')[0] ?? '' : ''));
  pinyinCache.set(text, parts);
  return parts;
}

function isHan(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x4e00 && code <= 0x9fff;
}

export function PinyinRuby({
  text,
  className,
  as = 'span',
}: {
  text: string;
  className?: string;
  as?: 'span' | 'div' | 'p';
}) {
  const parts = rubyParts(text);
  const Tag = as;
  return (
    <Tag className={cn('inline', className)} lang="zh">
      {Array.from(text).map((ch, i) => (
        <ruby key={`${ch}-${i}`} className="ruby-word">
          {ch}
          {parts[i] ? <rt>{parts[i]}</rt> : null}
        </ruby>
      ))}
    </Tag>
  );
}

/** Section-level "Pinyin: ON/OFF" toggle (renders inside section headers). */
export function PinyinSectionToggle({ sectionId }: { sectionId: string }) {
  const effective = usePinyinPrefs((s) => s.sections[sectionId] ?? s.master);
  const master = usePinyinPrefs((s) => s.master);
  const toggleSection = usePinyinPrefs((s) => s.toggleSection);
  const on = effective;
  return (
    <button
      type="button"
      onClick={() => toggleSection(sectionId)}
      aria-pressed={on}
      title={on ? 'Hide pinyin for this section' : 'Show pinyin for this section'}
      className={cn(
        'state-change shrink-0 rounded-chip border px-2 py-0.5 font-mono text-[10px]',
        on ? 'border-gold/50 bg-ochre-soft text-ochre' : 'border-hairline text-ink-3 hover:border-strong hover:text-ink-2',
      )}
      data-section-pinyin={on ? 'on' : 'off'}
    >
      Pinyin: {on ? 'ON' : 'OFF'}
      {effective !== master && <span className="ml-1 opacity-60">·</span>}
    </button>
  );
}

/** Sticky master "All Pinyin: ON/OFF" control (lesson/reader header). */
export function MasterPinyinToggle({ className }: { className?: string }) {
  const master = usePinyinPrefs((s) => s.master);
  const toggleMaster = usePinyinPrefs((s) => s.toggleMaster);
  return (
    <button
      type="button"
      onClick={toggleMaster}
      aria-pressed={master}
      title={master ? 'Hide ALL pinyin across this lesson' : 'Show ALL pinyin across this lesson'}
      className={cn(
        'state-change rounded-chip border px-2.5 py-1 text-[11px] font-semibold',
        master ? 'border-gold/60 bg-ochre-soft text-ochre' : 'border-hairline bg-subtle text-ink-2 hover:border-strong',
        className,
      )}
      data-master-pinyin={master ? 'on' : 'off'}
    >
      All Pinyin: {master ? 'ON' : 'OFF'}
    </button>
  );
}
