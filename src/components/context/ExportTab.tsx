'use client';

/**
 * EXPORT tab — scope picker (complete profile / weak skills / a collection via
 * dictionary search-select / current curriculum) and the two outputs: download
 * the JSON pack, or copy the paste-anywhere AI context text. Item counts and
 * byte sizes come from the real built pack — never estimated, never faked.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Copy, Download, FileJson, Loader2, X } from 'lucide-react';
import { db } from '@/lib/db/db';
import { search as dictionarySearch } from '@/lib/dictionary/dictionary';
import { buildAiContextText, downloadContextPack, exportContextPack, packJsonSize, scopeName, type ExportScope } from '@/lib/context/export';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel, Segmented } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { StatChip, copyText } from '@/components/learn/toast';
import { SealBadge } from '@/components/ui/SealBadge';
import { fmtBytes } from '@/lib/utils';
import { toast } from '@/components/notes/toast';

type ScopeKind = 'complete' | 'weak-skills' | 'collection' | 'curriculum';

type Hit = { word: string; pinyin: string; def: string };

export function ExportTab() {
  const [scopeKind, setScopeKind] = React.useState<ScopeKind>('complete');
  const [collectionKeys, setCollectionKeys] = React.useState<string[]>([]);
  const [query, setQuery] = React.useState('');
  const [hits, setHits] = React.useState<Hit[]>([]);
  const [busy, setBusy] = React.useState<'pack' | 'ai' | null>(null);
  const [stats, setStats] = React.useState<{ scope: string; items: number; bytes: number; origin: 'pack' | 'ai' } | null>(null);

  const tracked = useLiveQuery(() => db.learnerItems.count(), [], 0);

  // dictionary search-select for the collection scope (offline CC-CEDICT index)
  React.useEffect(() => {
    const q = query.trim();
    let cancelled = false;
    (async () => {
      if (!q) {
        if (!cancelled) setHits([]);
        return;
      }
      try {
        const { words } = await dictionarySearch(q, 'words', 8);
        if (!cancelled) setHits(words.map((w) => ({ word: w.word.s, pinyin: w.pinyinMarked, def: w.firstDef })));
      } catch {
        if (!cancelled) setHits([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [query]);

  const scope: ExportScope = React.useMemo(() => {
    switch (scopeKind) {
      case 'complete':
        return { kind: 'complete' };
      case 'weak-skills':
        return { kind: 'weak-skills' };
      case 'curriculum':
        return { kind: 'curriculum' };
      case 'collection':
        return { kind: 'collection', keys: collectionKeys };
    }
  }, [scopeKind, collectionKeys]);

  const collectionReady = scopeKind !== 'collection' || collectionKeys.length > 0;

  async function downloadPack() {
    if (!collectionReady || busy) return;
    setBusy('pack');
    try {
      const pack = await exportContextPack(scope);
      downloadContextPack(pack);
      setStats({ scope: scopeName(scope), items: pack.items.length, bytes: packJsonSize(pack), origin: 'pack' });
      toast(`Context pack downloaded — ${pack.items.length} items, ${fmtBytes(packJsonSize(pack))}.`, 'success');
    } catch (e) {
      toast(`Export failed: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  }

  async function copyAiContext() {
    if (!collectionReady || busy) return;
    setBusy('ai');
    try {
      const text = await buildAiContextText(scope);
      const ok = await copyText(text);
      setStats({ scope: scopeName(scope), items: 0, bytes: new TextEncoder().encode(text).length, origin: 'ai' });
      if (ok) {
        toast(`AI context copied to clipboard (${fmtBytes(new TextEncoder().encode(text).length)}).`, 'success');
      } else {
        toast('Clipboard copy failed — the browser blocked it. Select the text manually instead.', 'error');
      }
    } catch (e) {
      toast(`Export failed: ${e instanceof Error ? e.message : String(e)}`, 'error');
    } finally {
      setBusy(null);
    }
  }

  if (tracked === 0) {
    return (
      <EmptyStateCard title="Nothing to export yet">
        Packs are built from tracked items — words, characters and grammar patterns you actually study. Track items
        first (Reader, notes, a baseline import or an AI tutoring report import), then export the complete profile,
        weak skills, a collection, or the current curriculum.
      </EmptyStateCard>
    );
  }

  return (
    <div className="space-y-4">
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-6">
        <SectionLabel>Scope</SectionLabel>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Segmented
            value={scopeKind}
            onChange={setScopeKind}
            options={[
              { value: 'complete', label: 'Complete profile', title: 'every tracked item + learner profile + history digest' },
              { value: 'weak-skills', label: 'Weak skills', title: 'items with learning or dormant dimensions' },
              { value: 'collection', label: 'Collection', title: 'hand-picked keys via dictionary search' },
              { value: 'curriculum', label: 'Current curriculum', title: 'items introduced by catalogue lessons' },
            ]}
          />
          <span className="text-xs text-ink-3">{tracked.toLocaleString()} tracked items live</span>
        </div>

        {scopeKind === 'collection' ? (
          <div className="mt-3">
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="search the dictionary to add keys…"
              aria-label="Dictionary search for the collection scope"
              className="w-64"
            />
            {hits.length ? (
              <ul className="mt-2 divide-y divide-hairline rounded-card border border-hairline">
                {hits.map((h) => {
                  const added = collectionKeys.includes(h.word);
                  return (
                    <li key={h.word} className="flex items-center gap-2 px-3 py-1.5">
                      <span className="font-hanzi text-[14px] text-ink">{h.word}</span>
                      <span className="font-mono text-[11px] text-ink-3">{h.pinyin}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-ink-2">{h.def.slice(0, 40)}</span>
                      <Button
                        variant={added ? 'ghost' : 'subtle'}
                        size="xs"
                        disabled={added}
                        onClick={() => setCollectionKeys((k) => [...k, h.word])}
                      >
                        {added ? 'added' : 'add'}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {collectionKeys.length ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {collectionKeys.map((k) => (
                  <button
                    key={k}
                    onClick={() => setCollectionKeys((keys) => keys.filter((x) => x !== k))}
                    title="remove from collection"
                    className="flex items-center gap-1 rounded-chip border border-hairline bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-ink-2 state-change hover:border-strong hover:text-ink"
                  >
                    <span className="font-hanzi">{k}</span>
                    <X size={10} aria-hidden />
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-1.5 text-xs text-ink-3">A collection export needs at least one key — search and add words above.</p>
            )}
          </div>
        ) : null}

        <p className="mt-3 text-xs leading-relaxed text-ink-3">
          Packs carry the HANZI_LAB_CONTEXT v1 contract: per-dimension states with documented score semantics
          (measured / self-assessed / imported-estimate), dictionary resolution aids, the learner profile, and a
          bounded history digest. Each export logs one ContextExported event.
        </p>
      </section>

      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-6">
        <SectionLabel>Output</SectionLabel>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" onClick={() => void downloadPack()} disabled={!collectionReady || busy !== null}>
            {busy === 'pack' ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
            Download JSON pack
          </Button>
          <Button variant="outline" size="sm" onClick={() => void copyAiContext()} disabled={!collectionReady || busy !== null}>
            {busy === 'ai' ? <Loader2 size={13} className="animate-spin" /> : <Copy size={13} />}
            Copy AI context
          </Button>
        </div>

        {stats ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <SealBadge tone="jade" mono>
              <FileJson size={10} className="mr-1 inline" aria-hidden />
              {stats.origin === 'pack' ? 'pack json' : 'ai context text'}
            </SealBadge>
            <StatChip label="scope" value={stats.scope} />
            {stats.items ? <StatChip label="items" value={stats.items} /> : null}
            <StatChip label="size" value={fmtBytes(stats.bytes)} />
          </div>
        ) : (
          <p className="mt-2 text-xs text-ink-3">
            “Copy AI context” produces the item-level knowledge report plus a compact pack header — paste it into any
            AI chat. Both buttons build the pack live from the database.
          </p>
        )}
      </section>
    </div>
  );
}
