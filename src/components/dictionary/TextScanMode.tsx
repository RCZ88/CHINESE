'use client';

/**
 * TextScanMode — "paste a string of hanzi, get the vocabulary inside it".
 *
 * Fixes the dictionary complaint: you could only search ONE word; now any blob
 * of Chinese text (a sentence, a paragraph from a chat, lines from your
 * notebook) is segmented offline (segmentit), every token is looked up against
 * CC-CEDICT, and each hit shows pinyin + meaning + HSK band + whether it is
 * already in your learner model. Multi-select chips feed three actions:
 *  - Save to Notes → a new markdown note with a vocab table
 *  - Send to Lesson Studio → /learn?prefill= with the selected words as targets
 *  - Add to review → FSRS review cards for each selected word
 * Honest: tokens with no dictionary entry are listed as unmatched (never faked).
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { ensureSegmenter, segmentSentence } from '@/lib/segmentation/segment';
import { lookupWord } from '@/lib/dictionary/dictionary';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import { addWordToReview } from '@/lib/fsrs/fsrs';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { Toast } from '@/components/hwshared/bits';
import { ScanText, NotebookPen, GraduationCap, RotateCw, BookMarked, ChevronDown } from 'lucide-react';

export type ScanHit = {
  token: string;
  pinyin?: string;
  meaning?: string;
  hsk?: number;
  traditional?: string;
  /** learner-model state when this word is already tracked */
  known?: 'mastered' | 'familiar' | 'learning' | 'dormant' | 'new';
  matched: boolean;
};

const CJK_RE = /[\u4e00-\u9fff]/;

export function TextScanMode({ onOpenWord }: { onOpenWord: (word: string) => void }) {
  const router = useRouter();
  const [text, setText] = React.useState('');
  const [scanning, setScanning] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [hits, setHits] = React.useState<ScanHit[] | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [toast, setToast] = React.useState<string | null>(null);
  const [onlyNew, setOnlyNew] = React.useState(false);

  const scan = React.useCallback(async () => {
    const input = text.trim();
    if (!input) return;
    setScanning(true);
    setError(null);
    setHits(null);
    setSelected(new Set());
    try {
      await ensureSegmenter();
      const tokens = segmentSentence(input)
        .map((t) => ({ text: t.text, isPunct: t.isPunct }))
        .filter((t) => !t.isPunct && CJK_RE.test(t.text));
      // learner model state lookup (bounded to the tokens we have)
      const items = await db.learnerItems.toArray();
      const stateOf = new Map(items.map((i) => [i.key, i.dimensions.overall?.state]));
      const out: ScanHit[] = [];
      const seen = new Set<string>();
      for (const t of tokens) {
        if (seen.has(t.text)) continue;
        seen.add(t.text);
        const w = await lookupWord(t.text);
        const st = stateOf.get(t.text);
        out.push(
          w
            ? {
                token: t.text,
                pinyin: w.r[0] ? numberedToMarked(w.r[0].p) : undefined,
                meaning: w.r[0]?.d?.[0],
                hsk: w.h ?? w.r[0]?.h,
                traditional: w.t,
                known:
                  st === 'mastered' || st === 'familiar' || st === 'learning' || st === 'dormant' ? st : 'new',
                matched: true,
              }
            : { token: t.text, matched: false, known: 'new' },
        );
      }
      setHits(out);
      // default selection: matched words that are NEW (the study-worthy ones)
      setSelected(new Set(out.filter((h) => h.matched && h.known === 'new').map((h) => h.token)));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The offline segmenter failed to load.');
    } finally {
      setScanning(false);
    }
  }, [text]);

  const toggle = (token: string) => {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(token)) next.delete(token);
      else next.add(token);
      return next;
    });
  };

  const visible = React.useMemo(() => {
    if (!hits) return null;
    return onlyNew ? hits.filter((h) => h.matched && h.known === 'new') : hits;
  }, [hits, onlyNew]);

  const matchedCount = hits?.filter((h) => h.matched).length ?? 0;
  const newCount = hits?.filter((h) => h.matched && h.known === 'new').length ?? 0;
  const selectedList = hits ? [...selected].filter((t) => hits.some((h) => h.token === t && h.matched)) : [];

  async function saveToNotes() {
    if (!hits || !selectedList.length) return;
    const chosen = hits.filter((h) => selected.has(h.token) && h.matched);
    const lines = [
      `# Vocab scan — ${new Date().toLocaleDateString()}`,
      '',
      `Extracted from: ${text.trim().slice(0, 120)}${text.trim().length > 120 ? '…' : ''}`,
      '',
      '| word | pinyin | meaning | HSK | status |',
      '| --- | --- | --- | --- | --- |',
      ...chosen.map(
        (h) => `| ${h.token} | ${h.pinyin ?? '—'} | ${(h.meaning ?? '—').replace(/\|/g, '/')} | ${h.hsk ?? '—'} | ${h.known ?? 'new'} |`,
      ),
      '',
    ].join('\n');
    const row = {
      id: ulid(),
      title: `Vocab scan (${chosen.length} words)`,
      body: lines,
      tags: ['vocab-scan'],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    try {
      await db.notes.put(row);
      setToast(`Saved “${row.title}” to Notes (local only).`);
    } catch (e) {
      setToast(`Could NOT save the note — ${e instanceof Error ? e.message : String(e)}`);
    }
    window.setTimeout(() => setToast(null), 4500);
  }

  function sendToLesson() {
    if (!selectedList.length) return;
    const prefill = encodeURIComponent(JSON.stringify({ task: 'lesson', vocabulary: selectedList }));
    router.push(`/learn?prefill=${prefill}`);
  }

  async function addToReview() {
    if (!hits || !selectedList.length) return;
    let ok = 0;
    let fail = 0;
    for (const token of selectedList) {
      const h = hits.find((x) => x.token === token);
      try {
        await addWordToReview(token, {
          type: token.length === 1 ? 'character' : 'word',
          traditional: h?.traditional,
          hsk: h?.hsk,
        });
        ok += 1;
      } catch {
        fail += 1;
      }
    }
    setToast(
      `${ok} word${ok === 1 ? '' : 's'} added to review${fail ? ` — ${fail} failed (click again to retry just those)` : '.'}`,
    );
    window.setTimeout(() => setToast(null), 4500);
  }

  return (
    <div className="flex flex-col gap-3">
      {toast ? <Toast message={toast} onDismiss={() => setToast(null)} /> : null}

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        placeholder="Paste any Chinese text — a sentence, a paragraph, lines from your notebook… every word inside gets detected."
        aria-label="Chinese text to scan for vocabulary"
        className="w-full rounded-card border border-strong bg-canvas px-3 py-2 font-hanzi text-[15px] leading-relaxed text-ink placeholder:font-sans placeholder:text-[13px] placeholder:text-ink-3 focus:border-strong focus:outline-none"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="primary" onClick={() => void scan()} disabled={!text.trim() || scanning}>
          {scanning ? 'Scanning…' : 'Scan text for vocabulary'}
        </Button>
        {hits ? (
          <>
            <span className="text-[11px] text-ink-3">
              {matchedCount} matched · {newCount} new · {selected.size} selected
            </span>
            <label className="ml-auto inline-flex cursor-pointer select-none items-center gap-1.5 text-[11px] text-ink-2">
              <input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} className="accent-[var(--cinnabar)]" />
              new words only
            </label>
          </>
        ) : null}
      </div>

      {error ? (
        <div role="alert" className="rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-xs leading-relaxed text-cinnabar">
          Scan failed — {error}. The segmenter runs fully offline; reload the page and try again.
        </div>
      ) : null}

      {hits ? (
        <div className="rounded-card border border-hairline bg-surface p-3">
          <SectionLabel className="mb-2">Detected vocabulary — click to select</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            {(visible ?? []).map((h) => {
              const sel = selected.has(h.token);
              const stateChip =
                h.known === 'mastered' || h.known === 'familiar'
                  ? 'border-jade/50 bg-jade-soft text-jade'
                  : h.known === 'learning' || h.known === 'dormant'
                    ? 'border-ochre/50 bg-ochre-soft text-ochre'
                    : 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar';
              return (
                <button
                  key={h.token}
                  type="button"
                  onClick={() => (h.matched ? toggle(h.token) : undefined)}
                  onDoubleClick={() => h.matched && onOpenWord(h.token)}
                  aria-pressed={sel}
                  title={
                    h.matched
                      ? `${h.pinyin ?? ''} — ${h.meaning ?? ''}${h.hsk ? ` · HSK ${h.hsk}` : ''} (${h.known ?? 'new'}) · double-click to open details`
                      : 'no dictionary entry — nothing faked'
                  }
                  className={`flex items-center gap-1.5 rounded-card border px-2.5 py-1.5 text-left state-change ${
                    h.matched
                      ? sel
                        ? 'border-cinnabar bg-cinnabar-soft'
                        : 'border-hairline bg-inspector hover:border-strong'
                      : 'border-dashed border-hairline opacity-50'
                  }`}
                >
                  <span className="font-hanzi text-[16px] leading-none text-ink">{h.token}</span>
                  {h.matched && h.pinyin ? <span className="font-mono text-[10px] text-ink-3">{h.pinyin}</span> : null}
                  {h.matched ? <span className={`rounded-chip border px-1 font-mono text-[9px] leading-4 ${stateChip}`}>{h.known ?? 'new'}</span> : null}
                </button>
              );
            })}
          </div>

          {/* selection actions */}
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-hairline pt-3">
            <Button size="xs" variant="outline" onClick={() => setSelected(new Set(hits.filter((h) => h.matched).map((h) => h.token)))}>
              Select all
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
            <span className="flex items-center gap-1 text-[10px] text-ink-3">
              <ChevronDown size={10} /> double-click a chip to open its full dictionary entry
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant="outline" onClick={() => void saveToNotes()} disabled={!selectedList.length} title="Create a Notes entry with a vocab table of the selected words">
                <NotebookPen size={13} /> Save to Notes
              </Button>
              <Button size="sm" variant="outline" onClick={sendToLesson} disabled={!selectedList.length} title="Open the AI Lesson Studio with these words as vocabulary targets">
                <GraduationCap size={13} /> Use in a lesson
              </Button>
              <Button size="sm" variant="subtle" onClick={() => void addToReview()} disabled={!selectedList.length} title="Add each selected word to your FSRS review deck">
                <BookMarked size={13} /> Add to review
              </Button>
            </div>
          </div>
        </div>
      ) : !error ? (
        <EmptyStateCard title="Text scan — vocabulary detection">
          <p>
            <span className="inline-flex items-center gap-1.5">
              <ScanText size={13} /> Paste any string of hanzi above — a sentence from a chat, a line from your notebook, a
              whole paragraph. Every word inside it is detected (offline segmentation + CC-CEDICT), marked by status, and
              selectable for notes, lesson targets or review.
            </span>
          </p>
        </EmptyStateCard>
      ) : null}
    </div>
  );
}
