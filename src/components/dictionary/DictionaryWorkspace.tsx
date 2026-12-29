'use client';

/**
 * DictionaryWorkspace — Character Lab 字海 (62/38 split).
 *
 * Left: large autofocus search (hanzi / numbered or tone-marked pinyin /
 * English), the v5.5 multi-hanzi breakdown strip (one tile per unique CJK
 * character of the query — mastery dot + char + pinyin, click to inspect),
 * All|Words|Characters mode segments, index status caption, word result rows
 * + Tian-Zi-Ge character grid. Right dock: word/character detail with in-panel
 * navigation history (back button) — the deep-dive (深究) lives there, never
 * on the rows. ?q= and ?grammar= URL params from the CommandPalette are
 * honored (grammar patterns get an honest notice — the grammar bank ships
 * with lessons, not the dictionary).
 */
import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Search } from 'lucide-react';
import { ensureIndex, getExamples, indexSize, search, type CharSearchHit } from '@/lib/dictionary/dictionary';
import { extractHanzi, UI_LEXICON_CHARS } from '@/lib/hanzi-chrome/lexicon';
import { pinyinForText } from '@/lib/pinyin/pinyin';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { DockedInspector } from '@/components/ui/DockedInspector';
import { EmptyStateCard, OfflineBanner } from '@/components/ui/StateCards';
import { WordResultsList, type WordHit } from '@/components/dictionary/WordResultsList';
import { CharResultsGrid } from '@/components/dictionary/CharResultsGrid';
import { WordDetail } from '@/components/dictionary/WordDetail';
import { CharDetailCore } from '@/components/dictionary/CharDetailCore';
import { learnerStateDotColor, useCharStates } from '@/components/dictionary/dictShared';
import { cn } from '@/lib/utils';

type DetailTarget = { kind: 'word' | 'char'; value: string };
type SearchModeLocal = 'all' | 'words' | 'characters';

export function DictionaryWorkspace() {
  const sp = useSearchParams();

  const [debounced, setDebounced] = React.useState('');
  const [mode, setMode] = React.useState<SearchModeLocal>('all');

  // dictionary index readiness + entry count (catch: the "building index…"
  // banner must never stick on a rejected build — raw table lookups still work)
  const [indexCount, setIndexCount] = React.useState<number | null>(null);
  const [indexError, setIndexError] = React.useState<string | null>(null);
  const [indexAttempt, setIndexAttempt] = React.useState(0);
  React.useEffect(() => {
    let alive = true;
    setIndexError(null);
    ensureIndex()
      .then(() => {
        if (alive) setIndexCount(indexSize());
      })
      .catch((err: unknown) => {
        if (alive) setIndexError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [indexAttempt]);

  // URL params (this subtree is Suspense-wrapped → client-rendered, so the
  // first render already has the real URL): ?q= fills the search once and on
  // later navigations; ?grammar= shows an honest notice (grammar bank ships
  // with lessons, not the dictionary index).
  const urlQ = sp.get('q');
  const grammarNotice = sp.get('grammar');
  const [query, setQuery] = React.useState(urlQ ?? '');
  const [seenUrlQ, setSeenUrlQ] = React.useState<string | null>(urlQ);
  if (seenUrlQ !== urlQ) {
    setSeenUrlQ(urlQ);
    setQuery(urlQ ?? '');
  }

  // debounced search (150ms)
  React.useEffect(() => {
    const id = window.setTimeout(() => setDebounced(query.trim()), 150);
    return () => window.clearTimeout(id);
  }, [query]);

  const results = useLiveQuery(
    async (): Promise<{ words: WordHit[]; chars: CharSearchHit[] } | null> => {
      if (!debounced) return null;
      const r = await search(debounced, mode, 40);
      const counts = await Promise.all(r.words.map(async (w) => (await getExamples(w.word.s)).length));
      return { words: r.words.map((w, i) => ({ ...w, exampleCount: counts[i] })), chars: r.chars };
    },
    [debounced, mode],
  );

  // detail navigation stack (in-panel with back)
  const [stack, setStack] = React.useState<DetailTarget[]>([]);
  const target = stack.length ? stack[stack.length - 1] : null;
  function openWord(word: string) {
    setStack((s) => [...s, { kind: 'word', value: word }]);
  }
  function openChar(char: string) {
    setStack((s) => [...s, { kind: 'char', value: char }]);
  }
  function back() {
    setStack((s) => s.slice(0, -1));
  }
  function closeDock() {
    setStack([]);
  }

  const words = results?.words ?? [];
  const chars = results?.chars ?? [];
  const showWords = mode !== 'characters';
  const showChars = mode !== 'words';
  const hasContent = (showWords && words.length > 0) || (showChars && chars.length > 0);

  // v5.5 multi-hanzi breakdown strip — one tile per UNIQUE CJK character of
  // the query, in first-appearance order (我想学习中文 → 6 tiles). Rendered
  // whenever 2+ unique characters are typed, even alongside exact word hits.
  const stripChars = React.useMemo(() => (debounced ? extractHanzi(debounced) : []), [debounced]);
  const charStates = useCharStates(stripChars);

  return (
    <div className="flex h-full flex-col">
      {/* search header */}
      <div className="shrink-0 border-b border-hairline bg-surface px-4 py-3">
        <div className="flex items-center gap-2">
          <Search size={16} className="shrink-0 text-ink-3" aria-hidden />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Dictionary search — hanzi, pinyin, or English"
            placeholder="Search hanzi, pinyin (zhu4yi4 / zhùyì), or English"
            className="h-10 min-w-0 flex-1 rounded-card border border-strong bg-canvas px-3 text-[15px] text-ink placeholder:text-ink-3 focus:border-strong focus:outline-none"
          />
        </div>
        {/* 拆字 breakdown strip — one tile per unique CJK character of the query */}
        {stripChars.length >= 2 && (
          <div
            className="mt-2 flex flex-wrap items-center gap-1.5"
            aria-label="Query breakdown — one tile per character"
          >
            <span className="micro-label text-ink-3">拆字 · Breakdown</span>
            {stripChars.map((c) => {
              // render-cheap per-char pinyin: curated chrome lexicon first,
              // pinyin-pro fallback second — no async lookups on this path
              const py = UI_LEXICON_CHARS[c]?.py ?? pinyinForText(c, 'tone').join(' ');
              const active = target?.kind === 'char' && target.value === c;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => openChar(c)}
                  aria-pressed={active}
                  aria-label={`Inspect character ${c}${py ? ` (${py})` : ''}`}
                  title={`Inspect ${c} in the character detail panel — same as clicking it in the grid`}
                  className={cn(
                    'state-change inline-flex cursor-pointer items-center gap-[5px] rounded-[3px] border bg-subtle px-2 py-1',
                    active ? 'border-cinnabar' : 'border-hairline hover:border-cinnabar',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: learnerStateDotColor(charStates.get(c)) }}
                    title={`learner state: ${charStates.get(c) ?? 'unseen'}`}
                  />
                  <span className="font-hanzi text-[16px] font-semibold leading-none text-ink">{c}</span>
                  <span className="font-mono text-[9.5px] text-ink-3">{py || '·'}</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Segmented
            value={mode}
            onChange={setMode}
            size="sm"
            options={[
              { value: 'all', label: 'All' },
              { value: 'words', label: 'Words' },
              { value: 'characters', label: 'Characters' },
            ]}
          />
          <span className="font-mono text-[11px] text-ink-3">
            {indexError
              ? 'index build failed — retry below'
              : indexCount !== null
                ? `${indexCount.toLocaleString('en-US')} CC-CEDICT entries · frequency-ranked (SUBTLEX-CH)`
                : 'building index…'}
          </span>
        </div>
        {grammarNotice && (
          <div className="mt-2">
            <OfflineBanner
              message={`Grammar pattern: ${grammarNotice} — the grammar bank ships with lessons (Learn), not the dictionary index.`}
            />
          </div>
        )}
      </div>

      {/* 62/38 split: results + detail dock */}
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-y-auto px-4 py-4">
          {indexError ? (
            <div
              role="alert"
              className="mb-4 rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-xs leading-relaxed text-cinnabar"
            >
              <p className="leading-relaxed">
                Dictionary index build failed — {indexError}. Full search needs the index, but word and character detail
                (raw table lookups) still works from other workspaces.
              </p>
              <Button variant="outline" size="xs" className="mt-1.5" onClick={() => setIndexAttempt((n) => n + 1)}>
                Retry index build
              </Button>
            </div>
          ) : null}
          {indexCount === null && !indexError ? (
            <div className="rounded-card border border-hairline bg-subtle px-3 py-2 text-xs text-ink-3" role="status">
              building index… — loading the CC-CEDICT pack into the in-memory index (first launch). Search unlocks
              automatically.
            </div>
          ) : results === null ? (
            <EmptyStateCard title="Dictionary & Character Lab — offline">
              Search hanzi, numbered or tone-marked pinyin (zhu4yi4 / zhùyì), or English definitions against the local
              CC-CEDICT index. Results are frequency-ranked (SUBTLEX-CH); Tatoeba examples ship with the data pack.
            </EmptyStateCard>
          ) : !hasContent ? (
            <EmptyStateCard title="No CC-CEDICT match">
              No match for “{debounced}” — try fewer syllables, drop tone marks, or search the English keyword instead.
            </EmptyStateCard>
          ) : (
            <div className="space-y-5">
              {showWords && words.length > 0 && (
                <section aria-label="Word results">
                  <SectionLabel>Words · {words.length}</SectionLabel>
                  <div className="mt-2">
                    <WordResultsList hits={words} onOpen={openWord} />
                  </div>
                </section>
              )}
              {showChars && chars.length > 0 && (
                <section aria-label="Character results">
                  <SectionLabel>Characters · {chars.length}</SectionLabel>
                  <div className="mt-2">
                    <CharResultsGrid hits={chars} onOpen={openChar} />
                  </div>
                </section>
              )}
            </div>
          )}
        </div>

        {/* desktop right dock (38%) — mobile handled by DockedInspector bottom sheet */}
        <div className={cn('hidden h-full shrink-0 overflow-hidden state-change lg:block', target ? 'w-[38%] min-w-[300px]' : 'w-0')}>
          <DockedInspector
            open={target !== null}
            onClose={closeDock}
            title={target ? `${target.kind === 'word' ? 'Word' : 'Character'} · ${target.value}` : 'Detail'}
            className="h-full w-full"
          >
            {target && (
              <div className="space-y-4">
                {stack.length > 1 && (
                  <div>
                    <Button variant="ghost" size="sm" onClick={back}>
                      <ArrowLeft size={14} /> Back
                    </Button>
                  </div>
                )}
                {target.kind === 'word' && target.value.length > 1 ? (
                  <WordDetail word={target.value} onOpenWord={openWord} onOpenChar={openChar} />
                ) : (
                  <CharDetailCore char={target.value} onOpenWord={openWord} />
                )}
              </div>
            )}
          </DockedInspector>
        </div>
      </div>
    </div>
  );
}
