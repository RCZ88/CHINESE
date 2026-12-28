'use client';

/**
 * DictionaryWorkspace — Character Lab (62/38 split).
 *
 * Left: large autofocus search (hanzi / numbered or tone-marked pinyin /
 * English), All|Words|Characters mode segments, index status caption, word
 * result rows + Tian-Zi-Ge character grid. Right dock: word/character detail
 * with in-panel navigation history (back button). ?q= and ?grammar= URL
 * params from the CommandPalette are honored — ?grammar=<key> opens the
 * GrammarInspector for that pattern in the same dock (the grammar bank
 * itself ships with lessons; the inspector assembles it).
 */
import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Search } from 'lucide-react';
import { ensureIndex, getExamples, indexSize, search, type CharSearchHit } from '@/lib/dictionary/dictionary';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { DockedInspector } from '@/components/ui/DockedInspector';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { WordResultsList, type WordHit } from '@/components/dictionary/WordResultsList';
import { CharResultsGrid } from '@/components/dictionary/CharResultsGrid';
import { WordDetail } from '@/components/dictionary/WordDetail';
import { CharDetailCore } from '@/components/dictionary/CharDetailCore';
import { GrammarInspector } from '@/components/inspector/GrammarInspector';
import { cn } from '@/lib/utils';

type DetailTarget =
  | { kind: 'word' | 'char'; value: string; /** WS4: open the entry with the AI Deep Dive exchange auto-opened */ deepDive?: boolean }
  | { kind: 'grammar'; value: string };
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
  // later navigations; ?grammar=<key> opens the GrammarInspector for that
  // pattern in the detail dock (pushed onto the same navigation stack, so a
  // later ?grammar= change adds an entry — Back returns to the previous one).
  const urlQ = sp.get('q');
  const grammarParam = sp.get('grammar');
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

  // detail navigation stack (in-panel with back). A ?grammar= deep link seeds
  // the stack with the grammar target; later grammar-param changes push a new
  // entry (render-phase adjust, the seenUrlQ pattern above).
  const [stack, setStack] = React.useState<DetailTarget[]>(() =>
    grammarParam ? [{ kind: 'grammar', value: grammarParam }] : [],
  );
  const [seenGrammar, setSeenGrammar] = React.useState<string | null>(grammarParam);
  if (seenGrammar !== grammarParam) {
    setSeenGrammar(grammarParam);
    if (grammarParam) setStack((s) => [...s, { kind: 'grammar', value: grammarParam }]);
  }
  const target = stack.length ? stack[stack.length - 1] : null;
  function openWord(word: string, opts: { deepDive?: boolean } = {}) {
    setStack((s) => [...s, { kind: 'word', value: word, deepDive: opts.deepDive }]);
  }
  function openChar(char: string) {
    setStack((s) => [...s, { kind: 'char', value: char }]);
  }
  function openGrammar(key: string) {
    setStack((s) => [...s, { kind: 'grammar', value: key }]);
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
        {grammarParam && target?.kind === 'grammar' && (
          <p className="mt-2 text-[11px] leading-relaxed text-ink-3" role="status">
            Grammar pattern “{grammarParam}” — opened in the detail panel. Grammar records ship with lessons (Learn), not
            the dictionary index.
          </p>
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
                    <WordResultsList hits={words} onOpen={openWord} onDeepDive={(w) => openWord(w, { deepDive: true })} />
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
            title={target ? `${target.kind === 'word' ? 'Word' : target.kind === 'char' ? 'Character' : 'Grammar'} · ${target.value}` : 'Detail'}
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
                {target.kind === 'grammar' ? (
                  <GrammarInspector patternKey={target.value} onOpenPattern={openGrammar} />
                ) : target.kind === 'word' && target.value.length > 1 ? (
                  <WordDetail word={target.value} onOpenWord={openWord} onOpenChar={openChar} autoDeepDive={target.deepDive === true} />
                ) : (
                  <CharDetailCore char={target.value} plateSize={160} onOpenWord={openWord} />
                )}
              </div>
            )}
          </DockedInspector>
        </div>
      </div>
    </div>
  );
}
