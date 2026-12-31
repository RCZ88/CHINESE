'use client';

/**
 * <HanziChrome /> — the v5.5 Living Interactive Hanzi Chrome.
 *
 * The UI itself becomes a passive Mandarin teacher. Every navigation label,
 * page title, and monument plaque renders in a 3-tier vertical lockup:
 *
 *    xíng tú                       ← micro-pinyin (JetBrains Mono 8.5px, muted)
 *    行图                          ← Noto Serif SC hanzi, gold dotted underline on hover
 *    Atlas                         ← concise English (10.5px, muted)
 *
 * Hovering reveals the floating scholar popover (字词浮窗): the full term,
 * its English meaning, a clickable Pinyin pill, and one chip per constituent
 * Hanzi (own reading + literal meaning). Clicking the Pinyin pill or ANY
 * Hanzi chip deep-links the Dictionary Lab (字海) directly to that entry —
 * /dictionary?q=<char>.
 *
 * Micro-pinyin visibility is global: html[data-pinyin="micro"|"hover"]
 * (toggled in the top bar / 工坊; CSS in globals.css owns the show/hide).
 *
 * Data: curated UI lexicon → local dictionary store → pinyin-pro fallback
 * (see src/lib/hanzi-chrome/lexicon.ts). Fully offline & sovereign.
 */

import * as React from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import {
  UI_LEXICON,
  extractHanzi,
  pinyinFallback,
  resolveChromeEntry,
  resolveCharChip,
  learnerStateToMastery,
  type ChromeEntry,
  type ChromeCharEntry,
} from '@/lib/hanzi-chrome/lexicon';

export type HanziChromeProps = {
  /** the Chinese term, e.g. "经络课图" */
  hanzi: string;
  /** concise English caption; defaults to the curated lexicon meaning */
  en?: string;
  /** compact: hide the English caption tier — for tight chrome contexts
   *  (the 52px top-bar view tabs), where the full 3-tier lockup would clip */
  compact?: boolean;
  /** hanzi font-size (px); default 15 */
  size?: number;
  /** center-align the lockup (nav tabs); default left */
  center?: boolean;
  /** suppress the popover (decorative-only contexts) */
  quiet?: boolean;
  /** extra class on the wrapper */
  className?: string;
};

const MASTER_DOT: Record<string, string> = {
  mastered: 'var(--accent-jade)',
  learning: 'var(--accent-ochre)',
  unseen: 'var(--accent-indigo)',
};

type PopoverState = {
  entry: ChromeEntry | null;
  chars: ChromeCharEntry[];
};

export function HanziChrome({ hanzi, en, size = 15, center = false, quiet = false, compact = false, className }: HanziChromeProps) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [anchor, setAnchor] = React.useState<DOMRect | null>(null);
  const [data, setData] = React.useState<PopoverState>({ entry: null, chars: [] });
  const hideTimer = React.useRef<number | null>(null);
  const wrapperRef = React.useRef<HTMLSpanElement>(null);

  // First-paint pinyin MUST be synchronous (curated lexicon → pinyin-pro) —
  // no async flash, no layout shift.
  const microPy = UI_LEXICON[hanzi]?.py ?? pinyinFallback(hanzi);
  const caption = en ?? UI_LEXICON[hanzi]?.en ?? '';

  const scheduleHide = React.useCallback(() => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setOpen(false), 180);
  }, []);

  const cancelHide = React.useCallback(() => {
    if (hideTimer.current) window.clearTimeout(hideTimer.current);
  }, []);

  const show = React.useCallback(() => {
    if (quiet) return;
    cancelHide();
    const rect = wrapperRef.current?.getBoundingClientRect();
    if (rect) setAnchor(rect);
    setOpen(true);
  }, [cancelHide, quiet]);

  // Resolve popover data whenever it opens (term entry + constituent chars).
  React.useEffect(() => {
    if (!open) return;
    let alive = true;
    (async () => {
      const chars = extractHanzi(hanzi);
      const [entry, chips] = await Promise.all([resolveChromeEntry(hanzi), Promise.all(chars.map(resolveCharChip))]);
      if (alive) setData({ entry, chars: chips });
    })();
    return () => {
      alive = false;
    };
  }, [open, hanzi]);

  React.useEffect(() => () => cancelHide(), [cancelHide]);

  const openDict = React.useCallback(
    (q: string) => {
      setOpen(false);
      router.push(`/dictionary?q=${encodeURIComponent(q)}`);
    },
    [router],
  );

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      openDict(hanzi);
    }
  };

  return (
    <>
      <span
        ref={wrapperRef}
        className={`hz-chrome ${center ? 'hz-center' : ''} ${className ?? ''}`}
        style={{ fontSize: `${size}px` }}
        role="button"
        tabIndex={0}
        aria-label={`${hanzi} — ${microPy}${caption ? `. ${caption}` : ''}. Activate to inspect in the dictionary.`}
        onMouseEnter={show}
        onMouseLeave={scheduleHide}
        onFocus={show}
        onBlur={scheduleHide}
        onKeyDown={handleKey}
      >
        <span className="hz-py">{microPy}</span>
        <span className="hz-zh">{hanzi}</span>
        {caption && !compact ? <span className="hz-en">{caption}</span> : null}
      </span>

      {open && anchor && !quiet && (
        <ScholarPopover
          term={hanzi}
          anchor={anchor}
          data={data}
          onOpenTerm={() => openDict(hanzi)}
          onOpenChar={(ch) => openDict(ch)}
          onMouseEnter={cancelHide}
          onMouseLeave={scheduleHide}
        />
      )}
    </>
  );
}

/**
 * The floating scholar card (字词浮窗). Rendered in a portal on document.body
 * with fixed positioning + viewport clamping, exactly like the North Star.
 */
function ScholarPopover({
  term,
  anchor,
  data,
  onOpenTerm,
  onOpenChar,
  onMouseEnter,
  onMouseLeave,
}: {
  term: string;
  anchor: DOMRect;
  data: PopoverState;
  onOpenTerm: () => void;
  onOpenChar: (ch: string) => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
}) {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const entry = data.entry;
  const py = entry?.py ?? UI_LEXICON[term]?.py ?? pinyinFallback(term);
  const en = entry?.en ?? UI_LEXICON[term]?.en ?? 'Chinese lexical item';
  const mastery = entry?.state ?? 'learning';

  const PW = 312;
  const PH = 196;
  let left = anchor.left;
  let top = anchor.bottom + 8;
  if (typeof window !== 'undefined') {
    if (left + PW > window.innerWidth - 14) left = window.innerWidth - PW - 14;
    if (left < 14) left = 14;
    if (top + PH > window.innerHeight - 14) top = anchor.top - PH - 8;
    if (top < 14) top = 14;
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`hz-popover ${mounted ? 'visible' : ''}`}
      style={{ left: `${left}px`, top: `${top}px` }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      role="tooltip"
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
        <div style={{ minWidth: 0 }}>
          <div className="font-hanzi" style={{ fontSize: 22, fontWeight: 700, lineHeight: 1.1 }}>
            {term}
            <span
              aria-label={`${mastery}`}
              title={mastery}
              style={{
                display: 'inline-block',
                width: 6,
                height: 6,
                borderRadius: '50%',
                background: MASTER_DOT[mastery],
                marginLeft: 7,
                verticalAlign: 'middle',
              }}
            />
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginTop: 4 }}>{en}</div>
        </div>
        {/* stopPropagation: the popover is React-portaled to <body>, but synthetic
            events still bubble through the React tree — without this, an enclosing
            nav <Link> would hijack the dictionary deep-link (last router.push wins). */}
        <button
          type="button"
          className="pop-py-btn"
          onClick={(e) => {
            e.stopPropagation();
            onOpenTerm();
          }}
          title="Open in Dictionary (字海)"
        >
          {py}
        </button>
      </div>
      <div
        className="font-mono"
        style={{ fontSize: 9, color: 'var(--text-muted)', letterSpacing: '0.1em', margin: '10px 0 6px' }}
      >
        CLICK PINYIN OR ANY HANZI TO OPEN 字海
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {extractHanzi(term).map((ch, i) => {
          const chip = data.chars[i];
          return (
            <button
              key={ch}
              type="button"
              className="pop-char-chip"
              onClick={(e) => {
                e.stopPropagation();
                onOpenChar(ch);
              }}
              title={`Inspect ${ch} in 字海`}
            >
              <span className="font-mono" style={{ fontSize: 9, color: 'var(--accent-gold)' }}>
                {chip?.py ?? '·'}
              </span>
              <span className="font-hanzi" style={{ fontSize: 16, fontWeight: 600, color: 'var(--text-ink)' }}>
                {ch}
              </span>
              <span
                style={{
                  fontSize: 9.5,
                  color: 'var(--text-muted)',
                  maxWidth: 64,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {(chip?.en ?? 'char').split(';')[0]}
              </span>
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}

/** Convenience re-export for mastery dot colors in sibling v5.5 components. */
export { learnerStateToMastery };
