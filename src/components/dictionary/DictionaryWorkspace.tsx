'use client';

/**
 * DictionaryWorkspace — Character Lab 字海 (62/38 split).
 *
 * Left: large autofocus search (hanzi / numbered or tone-marked pinyin /
 * English), the v5.5 multi-hanzi breakdown strip (per-WORD segmentation — one
 * chip per dictionary-verified word segment of the query, e.g. 我想学习中文 →
 * 我 · 想 · 学习 · 中文 — plus per-character chips, mastery dots, click to
 * search), All|Words|Characters mode segments, index status caption, word
 * result rows + Tian-Zi-Ge character grid. Right dock: word/character detail
 * with in-panel navigation history (back button) — the deep-dive (深究) lives
 * there, never on the rows. ?q= and ?grammar= URL params from the
 * CommandPalette are honored (grammar patterns get an honest notice — the
 * grammar bank ships with lessons, not the dictionary).
 *
 * §5.1 breakdown fix: `sentenceQuery` (the full typed input driving the strip)
 * is DECOUPLED from `activeSearchTerm` (the term queried against the offline
 * index). Typing updates both; clicking a chip updates ONLY activeSearchTerm —
 * the chip click runs the exact same full search pipeline as typing the term
 * manually (exact entry + prefix words + every compound containing the term),
 * while the strip stays visible with the active chip highlighted. A reset
 * chip restores the full-sentence view.
 *
 * §V5.7 phrase words: in the full-sentence view (no chip focused) the
 * dictionary-verified word SEGMENTS of the phrase render as first-class word
 * rows ("Phrase words · 词组") — typing 我想学习中文 surfaces 学习 and 中文
 * entries directly instead of "No CC-CEDICT match".
 */
import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Search, Undo2 } from 'lucide-react';
import { ensureIndex, getExamples, indexSize, lookupWord, search, type CharSearchHit } from '@/lib/dictionary/dictionary';
import {
  breakdownChipsFor,
  extractBreakdownChips,
  resolveBreakdownFocus,
  uniqueHanzi,
  type BreakdownChip,
} from '@/lib/dictionary/breakdown';
import { UI_LEXICON_CHARS } from '@/lib/hanzi-chrome/lexicon';
import { numberedToMarked, pinyinForText } from '@/lib/pinyin/pinyin';
import { Segmented, SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { DockedInspector } from '@/components/ui/DockedInspector';
import { EmptyStateCard, OfflineBanner } from '@/components/ui/StateCards';
import { WordResultsList, type WordHit } from '@/components/dictionary/WordResultsList';
import { CharResultsGrid } from '@/components/dictionary/CharResultsGrid';
import { WordDetail } from '@/components/dictionary/WordDetail';
import { CharDetailCore } from '@/components/dictionary/CharDetailCore';
import {
  learnerStateDotColor,
  useCharStates,
  useLearnerStates,
} from '@/components/dictionary/dictShared';
import { cn } from '@/lib/utils';

type DetailTarget = { kind: 'word' | 'char'; value: string };
type SearchModeLocal = 'all' | 'words' | 'characters';

/** chip-focus state: the sentence it belongs to + the focused term (null = full sentence) */
type BreakdownFocus = { for: string; term: string | null };

export function DictionaryWorkspace() {
  const sp = useSearchParams();

  const [debounced, setDebounced] = React.useState('');
  const [mode, setMode] = React.useState<SearchModeLocal>('all');

  // dictionary index readiness + entry count (catch: the "building index…"
  // banner must never stick on a rejected build — raw table lookups still work)
  const [indexCount, setIndexCount] = React.useState<number | null>(null);
  const [indexError, setIndexError] = React.useState<string | null>(null);
  const [indexAttempt, setIndexAttempt] = React.useState(0);
  // adjust-state-during-render: a new retry attempt clears the error BEFORE the
  // effect re-runs (no synchronous setState inside the effect body)
  const [lastAttempt, setLastAttempt] = React.useState(indexAttempt);
  if (lastAttempt !== indexAttempt) {
    setLastAttempt(indexAttempt);
    setIndexError(null);
  }
  React.useEffect(() => {
    let alive = true;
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

  // debounced search input (150ms)
  React.useEffect(() => {
    const id = window.setTimeout(() => setDebounced(query.trim()), 150);
    return () => window.clearTimeout(id);
  }, [query]);

  // ------------------------------------------------- §5.1 breakdown focus state
  // `debounced` (the sentenceQuery) is the FULL typed input; a chip focus is
  // recorded against it, so typing a new sentence resets the focus for free
  // (a focus for a different sentence can never apply).
  const [focus, setFocus] = React.useState<BreakdownFocus>({ for: '', term: null });
  const focusedTerm = focus.for === debounced ? focus.term : null;
  const { activeSearchTerm, stripVisible, activeChip } = resolveBreakdownFocus(debounced, focusedTerm);

  // results run against activeSearchTerm — a chip click queries the term
  // through the exact same full search pipeline as typing it manually
  const results = useLiveQuery(
    async (): Promise<{ words: WordHit[]; chars: CharSearchHit[] } | null> => {
      if (!activeSearchTerm) return null;
      const r = await search(activeSearchTerm, mode, 40);
      const counts = await Promise.all(r.words.map(async (w) => (await getExamples(w.word.s)).length));
      return { words: r.words.map((w, i) => ({ ...w, exampleCount: counts[i] })), chars: r.chars };
    },
    [activeSearchTerm, mode],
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

  // ------------------------------------------------ §5.1 breakdown strip chips
  // Per-WORD segmentation (segmentit) with CC-CEDICT verification: word
  // segments stay whole chips (学习, 中文), everything else falls back to
  // per-character chips. The per-char fallback is DERIVED (renders instantly,
  // zero state) while the segmented chips land asynchronously.
  const [chipsState, setChipsState] = React.useState<{ for: string; chips: BreakdownChip[] }>({ for: '', chips: [] });
  const fallbackChips = React.useMemo(
    () => (debounced ? extractBreakdownChips(uniqueHanzi(debounced)) : []),
    [debounced],
  );
  React.useEffect(() => {
    let alive = true;
    const q = debounced;
    if (!q) return; // the derived fallback already renders no chips
    breakdownChipsFor(q)
      .then((chips) => {
        if (alive) setChipsState({ for: q, chips });
      })
      .catch(() => {
        /* fallback chips stay — segmentation is best-effort */
      });
    return () => {
      alive = false;
    };
  }, [debounced]);
  const chips = chipsState.for === debounced ? chipsState.chips : fallbackChips;

  // mastery dots: learner states of the single characters + the word chips
  const charStates = useCharStates(chips.filter((c) => !c.word).map((c) => c.term));
  const wordStates = useLearnerStates(chips.filter((c) => c.word).map((c) => c.term));

  // ------------------------------------------------ §V5.7 phrase words
  // FULL-SENTENCE view only (no chip focused): the dictionary-verified word
  // segments of the typed phrase render as first-class word rows — typing
  // 我想学习中文 surfaces 我 / 想 / 学习 / 中文 entries directly instead of
  // "No CC-CEDICT match". A chip focus keeps the focused term's own results.
  const phraseKey = chips.filter((c) => c.word).map((c) => c.term).join('\u0001');
  const phraseWords = useLiveQuery(
    async (): Promise<WordHit[]> => {
      if (!stripVisible || activeChip !== null) return [];
      const terms = phraseKey ? phraseKey.split('\u0001') : [];
      if (!terms.length) return [];
      const rows = await Promise.all(terms.map((t) => lookupWord(t)));
      const hits: WordHit[] = [];
      for (let i = 0; i < rows.length; i++) {
        const w = rows[i];
        if (!w) continue;
        hits.push({
          word: w,
          pinyinMarked: w.r.map((r) => numberedToMarked(r.p)).join(' / '),
          firstDef: w.r[0]?.d[0] ?? '',
          score: 100 - i,
          matched: 'hanzi',
          exampleCount: (await getExamples(w.s)).length,
        });
      }
      return hits;
    },
    [phraseKey, stripVisible, activeChip],
  );

  const showWords = mode !== 'characters';
  const showChars = mode !== 'words';
  const phrase = phraseWords ?? [];
  // skip when the "phrase" IS the query (typing 学习 shows its own word row
  // already — no duplicated section)
  const phraseActive = stripVisible && activeChip === null && phrase.length > 0 && phraseKey !== activeSearchTerm;
  const hasContent = (showWords && words.length > 0) || (showChars && chars.length > 0) || (showWords && phraseActive);

  /** chip click — PRIMARY: focus the term's full search; SECONDARY (kept from
   * the old strip): a single-character chip also opens the char detail panel */
  function focusChip(chip: BreakdownChip) {
    setFocus({ for: debounced, term: chip.term });
    if (!chip.word) openChar(chip.term);
  }
  function resetFocus() {
    setFocus({ for: debounced, term: null });
  }

  return (
    <div className="flex h-full flex-col" data-hanzi-selectable>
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
        {/* 拆字 breakdown strip — per-word chips of the typed sentence. Clicking
         * a chip runs the FULL search for that term (same as typing it); the
         * strip stays up with the active chip highlighted. */}
        {stripVisible && (
          <div
            className="mt-2 flex flex-wrap items-center gap-1.5"
            aria-label="Query breakdown — one chip per word or character"
          >
            <span className="micro-label text-ink-3">拆字 · Breakdown</span>
            {chips.map((chip) => {
              // render-cheap chip pinyin: curated chrome lexicon first for
              // chars, pinyin-pro for word chips — no async lookups here
              const py = chip.word
                ? pinyinForText(chip.term, 'tone').join(' ')
                : (UI_LEXICON_CHARS[chip.term]?.py ?? pinyinForText(chip.term, 'tone').join(' '));
              const active = activeChip === chip.term;
              const state = chip.word ? wordStates.get(chip.term)?.state : charStates.get(chip.term);
              return (
                <button
                  key={chip.term}
                  type="button"
                  onClick={() => focusChip(chip)}
                  aria-pressed={active}
                  aria-label={`Search ${chip.term}${py ? ` (${py})` : ''}`}
                  title={
                    chip.word
                      ? `Search everything for the word ${chip.term} — the full entry list plus compounds`
                      : `Search everything for ${chip.term} and open its character detail`
                  }
                  className={cn(
                    'state-change inline-flex cursor-pointer items-center gap-[5px] rounded-[3px] border bg-subtle px-2 py-1',
                    active ? 'border-cinnabar' : 'border-hairline hover:border-cinnabar',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: learnerStateDotColor(state) }}
                    title={`learner state: ${state ?? 'unseen'}`}
                  />
                  <span className="font-hanzi text-[16px] font-semibold leading-none text-ink">{chip.term}</span>
                  <span className="font-mono text-[9.5px] text-ink-3">{py || '·'}</span>
                </button>
              );
            })}
            {/* reset chip — restore the full-sentence results (only when a chip
             * is focused; subtle, same rhythm as the chips) */}
            {activeChip !== null && debounced ? (
              <button
                type="button"
                onClick={resetFocus}
                aria-label={`Show all results for the full sentence “${debounced}”`}
                title={`Restore the full-sentence results for “${debounced}”`}
                className={cn(
                  'state-change inline-flex cursor-pointer items-center gap-1 rounded-[3px] border border-hairline/70 bg-transparent px-2 py-1 text-[11px] text-ink-3 hover:border-cinnabar hover:text-ink',
                )}
              >
                <Undo2 size={11} aria-hidden />
                <span className="max-w-[16ch] truncate">Show all for “{debounced}”</span>
                <span className="font-hanzi text-[11px]">显示全部</span>
              </button>
            ) : null}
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
              No match for “{activeSearchTerm}” — try fewer syllables, drop tone marks, or search the English keyword
              instead.
            </EmptyStateCard>
          ) : (
            <div className="space-y-5">
              {showWords && phraseActive && (
                <section aria-label="Phrase words">
                  <SectionLabel>Phrase words · 词组</SectionLabel>
                  <div className="mt-2">
                    <WordResultsList hits={phrase} onOpen={openWord} />
                  </div>
                </section>
              )}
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
