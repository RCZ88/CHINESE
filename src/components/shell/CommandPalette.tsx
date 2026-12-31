'use client';

/**
 * Global command palette (cmdk) — V5.8 §1.7 NAVIGATION-FIRST ranking.
 *
 * While typing, "Pages & Navigation (页面导航)" is ALWAYS the first rendered
 * group (ranked by the pure rankNavResults helper: English label, Chinese
 * title, pinyin and aliases all match). "Vocabulary & Lessons (词条与课程)"
 * (dictionary + notes + grammar patterns) renders strictly underneath.
 * Full keyboard navigation (↑ ↓ Enter Esc) is cmdk's own.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { Command } from 'cmdk';
import { db } from '@/lib/db/db';
import { search as dictionarySearch } from '@/lib/dictionary/dictionary';
import { useUi } from '@/lib/settings/store';
import { navGroupItems } from '@/lib/nav/paletteSearch';

const GRAMMAR_PATTERNS = [
  { id: 'gp-ba', label: '把 sentence (把字句)', href: '/dictionary?grammar=gp-ba' },
  { id: 'gp-bei', label: '被 passive (被字句)', href: '/dictionary?grammar=gp-bei' },
  { id: 'gp-bi', label: 'comparing with 比', href: '/dictionary?grammar=gp-bi' },
  { id: 'gp-yinwei', label: '因为 … 所以 … (cause–effect)', href: '/dictionary?grammar=gp-yinwei' },
  { id: 'gp-suiran', label: '虽然 … 但是 … (concession)', href: '/dictionary?grammar=gp-suiran' },
  { id: 'gp-de', label: '的 possessive / modification', href: '/dictionary?grammar=gp-de' },
  { id: 'gp-le', label: '了 change of state', href: '/dictionary?grammar=gp-le' },
  { id: 'gp-guo', label: '过 experiential aspect', href: '/dictionary?grammar=gp-guo' },
];

const GROUP_HEADING_CLASS =
  '[&_[cmdk-group-heading]]:seal-label [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-ink-3';

export function CommandPalette() {
  const router = useRouter();
  const open = useUi((s) => s.commandPaletteOpen);
  const setOpen = useUi((s) => s.setCommandPalette);
  const [query, setQuery] = React.useState('');
  const [dictHits, setDictHits] = React.useState<{ s: string; pinyin: string; def: string; hsk?: number }[]>([]);
  const [noteHits, setNoteHits] = React.useState<{ id: string; title: string }[]>([]);
  const notes = useLiveQuery(() => db.notes.toArray(), []);

  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(!open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, setOpen]);

  React.useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  // offline dictionary search (debounced)
  React.useEffect(() => {
    const q = query.trim();
    if (!q || q.length < 1) {
      setDictHits([]);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const { words } = await dictionarySearch(q, 'all', 6);
        setDictHits(
          words.map((w) => ({
            s: w.word.s,
            pinyin: w.pinyinMarked,
            def: w.firstDef,
            hsk: w.word.h ?? w.word.r.find((r) => r.h)?.h,
          })),
        );
      } catch {
        setDictHits([]);
      }
    }, 120);
    return () => clearTimeout(t);
  }, [query]);

  React.useEffect(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      setNoteHits([]);
      return;
    }
    setNoteHits(
      (notes ?? [])
        .filter((n) => n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q))
        .slice(0, 4)
        .map((n) => ({ id: n.id, title: n.title })),
    );
  }, [query, notes]);

  const go = (href: string) => {
    setOpen(false);
    router.push(href);
  };

  // pages group is ALWAYS first — the palette's navigation-first contract
  const pageItems = React.useMemo(() => navGroupItems(query), [query]);
  const grammarItems = React.useMemo(
    () => GRAMMAR_PATTERNS.filter((g) => !query.trim() || g.label.toLowerCase().includes(query.toLowerCase())).slice(0, 5),
    [query],
  );

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center pt-[12vh]" role="dialog" aria-label="Command palette">
      <div className="absolute inset-0 bg-black/25" onClick={() => setOpen(false)} />
      <div className="glass-strong relative z-10 w-full max-w-lg overflow-hidden rounded-card border border-strong" data-testid="cmdk-palette">
        <Command
          label="Global search"
          loop
          shouldFilter={false}
          className="[&_[cmdk-input]]:outline-none"
          onKeyDown={(e: React.KeyboardEvent) => {
            // full keyboard navigation: ↑ ↓ Enter are cmdk's own; Esc closes
            if (e.key === 'Escape') {
              e.preventDefault();
              setOpen(false);
            }
          }}
        >
          <div className="flex items-center gap-2 border-b border-hairline px-3">
            <span className="keycap">⌘K</span>
            <Command.Input
              autoFocus
              value={query}
              onValueChange={setQuery}
              placeholder="Search pages, hanzi, words, pinyin, grammar, notes…"
              className="h-12 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-3 focus:outline-none"
            />
          </div>
          <Command.List className="max-h-[56vh] overflow-y-auto p-1.5">
            <Command.Empty className="px-3 py-6 text-center text-xs text-ink-3">
              No matches — the local dictionary index builds on first launch (Settings → Data &amp; Backup).
            </Command.Empty>

            {/* GROUP 1 — Pages & Navigation (页面导航) — always rendered first */}
            <Command.Group
              heading="Pages & Navigation · 页面导航"
              className={GROUP_HEADING_CLASS}
              data-testid="cmdk-pages-group"
            >
              {pageItems.map((n) => (
                <Command.Item
                  key={n.href}
                  value={`nav ${n.label} ${n.zh} ${n.py} ${n.aliases.join(' ')}`}
                  onSelect={() => go(n.href)}
                  className="flex cursor-pointer items-center gap-3 rounded-card px-2 py-1.5 text-[13px] text-ink-2 data-[selected=true]:bg-subtle"
                >
                  <n.icon size={14} className="shrink-0 text-ink-3" />
                  <span className="shrink-0 font-hanzi text-[13px] font-semibold text-ink">{n.zh}</span>
                  <span className="min-w-0 flex-1 truncate">{n.label}</span>
                  <span className="shrink-0 font-mono text-[10px] text-ink-3">{n.href}</span>
                </Command.Item>
              ))}
            </Command.Group>

            {/* GROUP 2 — Vocabulary & Lessons (词条与课程) */}
            {dictHits.length > 0 && (
              <Command.Group heading="Vocabulary & Lessons · 词条与课程" className={GROUP_HEADING_CLASS}>
                {dictHits.map((h) => (
                  <Command.Item
                    key={`dict-${h.s}`}
                    value={`dict ${h.s} ${h.pinyin}`}
                    onSelect={() => go(`/dictionary?q=${encodeURIComponent(h.s)}`)}
                    className="flex cursor-pointer items-center gap-3 rounded-card px-2 py-1.5 text-sm data-[selected=true]:bg-subtle"
                  >
                    <span className="font-hanzi text-[17px] text-ink">{h.s}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] text-ink-2">{h.pinyin}</span>
                      <span className="block truncate text-[11px] text-ink-3">{h.def}</span>
                    </span>
                    {h.hsk && <span className="rounded-chip border border-hairline px-1 font-mono text-[10px] text-ink-3">HSK {h.hsk}</span>}
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {grammarItems.length > 0 && (
              <Command.Group heading="Grammar patterns" className={GROUP_HEADING_CLASS}>
                {grammarItems.map((g) => (
                  <Command.Item
                    key={g.id}
                    value={`grammar ${g.label}`}
                    onSelect={() => go(g.href)}
                    className="flex cursor-pointer items-center gap-3 rounded-card px-2 py-1.5 text-[13px] text-ink-2 data-[selected=true]:bg-subtle"
                  >
                    {g.label}
                    <span className="ml-auto font-mono text-[10px] text-ink-3">grammar</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}

            {noteHits.length > 0 && (
              <Command.Group heading="Saved notes" className={GROUP_HEADING_CLASS}>
                {noteHits.map((n) => (
                  <Command.Item
                    key={n.id}
                    value={`note ${n.title}`}
                    onSelect={() => go('/notes')}
                    className="flex cursor-pointer items-center gap-3 rounded-card px-2 py-1.5 text-[13px] text-ink-2 data-[selected=true]:bg-subtle"
                  >
                    {n.title}
                    <span className="ml-auto font-mono text-[10px] text-ink-3">note</span>
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>
        </Command>
      </div>
    </div>
  );
}
