'use client';

/**
 * HanziVisualizer + SideDictDrawer + SelectionChrome (V5.8 §1.3).
 *
 * SelectionChrome is mounted once in the AppShell. On document mouseup it
 * checks the current Selection: when it lives inside a
 * `[data-hanzi-selectable]` container (lesson runner, reader passages,
 * dictionary, notes — any host opted in), is not inside an interactive
 * control, and contains a CJK run, the floating Hanzi Visualizer popover
 * opens anchored under the selection rect with:
 *   Hanzi · HSK badge · Pinyin · concise gloss · Open Side Dictionary → ·
 *   Copy · + Note
 * The optional Auto-open Side Dict preference (settings.autoSideDict)
 * skips the click for power users. The Side Dictionary drawer shows the
 * full phrase + per-character breakdown chips (radical · strokes ·
 * definitions) and clickable related compounds — all from the local
 * CC-CEDICT index, never a network call.
 */
import * as React from 'react';
import { BookOpenText, Copy, Plus, X, Volume2 } from 'lucide-react';
import { useChrome } from '@/lib/hanzi-chrome/chromeStore';
import { extractCjk, lookupPhrase, selectionInsideInteractive, type PhraseLookup } from '@/lib/hanzi-chrome/selection';
import { useSettings } from '@/lib/settings/store';
import { createNote } from '@/lib/notes/clips';
import { speakChinese } from '@/components/review/exercise-data';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Global listener (mounted by the AppShell)
// ---------------------------------------------------------------------------

export function SelectionChrome() {
  const setPopover = useChrome((s) => s.setPopover);
  const openSideDict = useChrome((s) => s.openSideDict);
  const { settings } = useSettings();

  React.useEffect(() => {
    const onUp = () => {
      // slight delay: let the browser finalize the selection geometry
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed) return;
        const text = sel.toString();
        const cjk = extractCjk(text);
        if (!cjk) return;
        const anchor = sel.anchorNode;
        if (!anchor) return;
        // must live inside an opted-in container (lesson / reader / passage)
        const anchorEl = anchor instanceof Element ? anchor : anchor.parentElement;
        if (!anchorEl || !anchorEl.closest('[data-hanzi-selectable]')) return;
        if (selectionInsideInteractive(anchor)) return;
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (!rect || (rect.width === 0 && rect.height === 0)) return;
        setPopover({
          text: cjk,
          x: rect.left + rect.width / 2,
          y: rect.bottom,
        });
        if (settings?.autoSideDict) openSideDict(cjk);
      }, 10);
    };
    document.addEventListener('mouseup', onUp);
    return () => document.removeEventListener('mouseup', onUp);
  }, [setPopover, openSideDict, settings?.autoSideDict]);

  return null;
}

// ---------------------------------------------------------------------------
// Hanzi Visualizer popover
// ---------------------------------------------------------------------------

export function HanziVisualizer() {
  const popover = useChrome((s) => s.popover);
  const setPopover = useChrome((s) => s.setPopover);
  const openSideDict = useChrome((s) => s.openSideDict);
  const [lookup, setLookup] = React.useState<PhraseLookup | null>(null);
  const [copied, setCopied] = React.useState(false);
  const [noted, setNoted] = React.useState(false);

  React.useEffect(() => {
    setLookup(null);
    setCopied(false);
    setNoted(false);
    if (popover) void lookupPhrase(popover.text).then(setLookup);
  }, [popover]);

  if (!popover) return null;

  const left = Math.min(Math.max(popover.x - 130, 12), window.innerWidth - 290);
  const top = Math.min(popover.y + 12, window.innerHeight - 210);

  return (
    <div className="sel-popover p-3" role="dialog" aria-label={`Hanzi visualizer for ${popover.text}`} data-testid="hz-visualizer" style={{ left, top }}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="font-hanzi text-[26px] font-semibold leading-tight text-ink">{popover.text}</span>
          {lookup?.hsk && (
            <span className="shrink-0 rounded-chip border border-ochre/40 bg-ochre-soft px-1.5 py-0.5 font-mono text-[10px] text-ochre">
              HSK {lookup.hsk}
            </span>
          )}
        </div>
        <button onClick={() => setPopover(null)} className="shrink-0 rounded-chip p-0.5 text-ink-3 hover:text-ink" aria-label="Close visualizer">
          <X size={13} />
        </button>
      </div>

      <div className="mt-1 font-mono text-[12px] text-ink-2">{lookup?.pinyin ?? '…'}</div>
      <p className="mt-1 line-clamp-2 text-[12px] leading-relaxed text-ink-2">{lookup?.gloss ?? 'looking up…'}</p>

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => openSideDict(popover.text)}
          className="state-change inline-flex items-center gap-1 rounded-chip border border-jade/50 bg-jade-soft px-2 py-1 text-[11px] font-medium text-jade"
        >
          <BookOpenText size={11} /> Open Side Dictionary →
        </button>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard?.writeText(popover.text).then(() => setCopied(true));
          }}
          className="state-change inline-flex items-center gap-1 rounded-chip border border-hairline px-2 py-1 text-[11px] text-ink-2 hover:border-strong hover:text-ink"
          aria-label="Copy hanzi"
        >
          <Copy size={11} /> {copied ? 'Copied!' : 'Copy'}
        </button>
        <button
          type="button"
          onClick={() => {
            void createNote({
              title: `字 · ${popover.text}`,
              body: `${popover.text}${lookup?.pinyin ? ` (${lookup.pinyin})` : ''}\n\n${lookup?.gloss ?? ''}\n\n(Saved from text selection)`,
              tags: ['hanzi', 'selection'],
            }).then(() => setNoted(true));
          }}
          className="state-change inline-flex items-center gap-1 rounded-chip border border-hairline px-2 py-1 text-[11px] text-ink-2 hover:border-strong hover:text-ink"
          aria-label="Save to notes"
        >
          <Plus size={11} /> {noted ? 'Noted!' : 'Note'}
        </button>
        {typeof window !== 'undefined' && 'speechSynthesis' in window && (
          <button
            type="button"
            onClick={() => speakChinese(popover.text)}
            className="state-change inline-flex items-center gap-1 rounded-chip border border-hairline px-2 py-1 text-[11px] text-ink-2 hover:border-strong hover:text-ink"
            aria-label="Hear it spoken"
          >
            <Volume2 size={11} /> Hear
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Side Dictionary drawer
// ---------------------------------------------------------------------------

export function SideDictDrawer() {
  const drawerText = useChrome((s) => s.drawerText);
  const closeSideDict = useChrome((s) => s.closeSideDict);
  const [lookup, setLookup] = React.useState<PhraseLookup | null>(null);
  const [activeChip, setActiveChip] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!drawerText) return;
    setLookup(null);
    setActiveChip(null);
    void lookupPhrase(drawerText).then(setLookup);
  }, [drawerText]);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeSideDict();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [closeSideDict]);

  if (!drawerText) return null;

  return (
    <>
      <div className="fixed inset-0 z-[65] bg-black/15" onClick={closeSideDict} aria-hidden />
      <aside
        className="side-drawer drawer-enter flex flex-col"
        role="dialog"
        aria-label={`Side dictionary for ${drawerText}`}
        data-testid="side-dict-drawer"
      >
        <header className="flex items-start justify-between gap-2 border-b border-hairline p-4">
          <div className="min-w-0">
            <div className="seal-label text-ink-3">Side Dictionary · 字海</div>
            <div className="mt-0.5 font-hanzi text-[30px] font-semibold leading-tight text-ink">{drawerText}</div>
            <div className="mt-0.5 font-mono text-[12px] text-ink-2">{lookup?.pinyin ?? '…'}</div>
          </div>
          <button onClick={closeSideDict} className="shrink-0 rounded-chip border border-hairline p-1 text-ink-3 hover:text-ink" aria-label="Close side dictionary">
            <X size={15} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-4">
          {/* whole-phrase gloss */}
          <section className="glass-static p-3" aria-label="Phrase gloss">
            <p className="text-[13px] leading-relaxed text-ink">{lookup?.gloss ?? 'looking up…'}</p>
            {lookup?.hsk && (
              <span className="mt-2 inline-flex rounded-chip border border-ochre/40 bg-ochre-soft px-1.5 py-0.5 font-mono text-[10px] text-ochre">
                HSK {lookup.hsk}
              </span>
            )}
          </section>

          {/* phrase + character breakdown chips */}
          <section className="mt-4" aria-label="Breakdown chips">
            <div className="seal-label mb-2 text-ink-3">Breakdown · 字词分解</div>
            <div className="flex flex-wrap gap-1.5">
              <ChipButton active={activeChip === null} onClick={() => setActiveChip(null)} primary>
                {drawerText}
              </ChipButton>
              {(lookup?.chars ?? []).map((c) => (
                <ChipButton key={c.char} active={activeChip === c.char} onClick={() => setActiveChip(c.char)}>
                  {c.char}
                </ChipButton>
              ))}
            </div>
          </section>

          {/* active entry detail */}
          {lookup && (
            <section className="glass-static mt-4 p-3" aria-label="Entry details">
              {activeChip === null ? (
                <>
                  <div className="seal-label mb-1 text-jade">Whole phrase</div>
                  <ul className="flex flex-col gap-1">
                    {lookup.gloss.split(' · ').map((g, i) => (
                      <li key={i} className="text-[13px] leading-relaxed text-ink-2">
                        · {g}
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                (() => {
                  const c = lookup.chars.find((x) => x.char === activeChip);
                  if (!c) return null;
                  return (
                    <>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-hanzi text-[22px] font-semibold text-ink">{c.char}</span>
                        <span className="font-mono text-[11px] text-ink-3">
                          {c.radical ? `${c.radical} radical` : ''} {c.strokeCount ? `· ${c.strokeCount} strokes` : ''}
                          {c.hsk ? ` · HSK ${c.hsk}` : ''}
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[12px] text-ink-2">{c.pinyin}</div>
                      <ul className="mt-1.5 flex flex-col gap-1">
                        {c.definitions.length > 0 ? (
                          c.definitions.map((d, i) => (
                            <li key={i} className="text-[13px] leading-relaxed text-ink-2">
                              · {d}
                            </li>
                          ))
                        ) : (
                          <li className="text-[12px] text-ink-3">No single-character entry in CC-CEDICT.</li>
                        )}
                      </ul>
                    </>
                  );
                })()
              )}
            </section>
          )}

          {/* related compounds */}
          <section className="mt-4" aria-label="Related compounds">
            <div className="seal-label mb-2 text-ink-3">Related compounds · 相关词</div>
            {lookup && lookup.compounds.length > 0 ? (
              <div className="flex flex-col gap-1">
                {lookup.compounds.map((c) => (
                  <button
                    key={c.word}
                    type="button"
                    onClick={() => {
                      void lookupPhrase(c.word).then(setLookup);
                    }}
                    className="state-change flex items-baseline gap-2 rounded-chip border border-transparent px-2 py-1 text-left hover:border-hairline hover:bg-subtle"
                  >
                    <span className="font-hanzi text-[16px] text-ink">{c.word}</span>
                    <span className="font-mono text-[11px] text-ink-3">{c.pinyin}</span>
                    <span className="min-w-0 flex-1 truncate text-[12px] text-ink-2">{c.definition}</span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-[12px] text-ink-3">
                {lookup ? 'No related compounds indexed yet — build the dictionary index from Settings → Data & Backup.' : '…'}
              </p>
            )}
          </section>
        </div>
      </aside>
    </>
  );
}

function ChipButton({
  children,
  active,
  onClick,
  primary,
}: {
  children: React.ReactNode;
  active: boolean;
  onClick: () => void;
  primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'state-change rounded-chip border px-2.5 py-1 font-hanzi text-[14px]',
        active === Boolean(primary) && primary
          ? 'border-cinnabar bg-cinnabar-soft text-cinnabar'
          : active
            ? 'border-ochre/60 bg-ochre-soft text-ochre'
            : 'border-hairline text-ink-2 hover:border-strong hover:text-ink',
      )}
    >
      {children}
    </button>
  );
}
