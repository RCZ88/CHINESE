'use client';

/**
 * PracticeSummary — end screen of a targeted-practice session: total/correct,
 * per-concept outcome table (results stay linked to the concepts exercised),
 * the "still weak — review these" chip list (word/char concepts link to the
 * Dictionary inspector), plus Practice-again / Back-to-launchers actions.
 */
import * as React from 'react';
import Link from 'next/link';
import { Check, Home, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PRACTICE_LABELS, wordOfKey, type PracticeItem } from '@/lib/practice/builder';
import type { PracticeSummary as Summary } from '@/lib/practice/session';
import { cn } from '@/lib/utils';

/** Display info for a concept key, joined from the queue items' meta. */
function conceptDisplay(key: string, items: PracticeItem[]): { label: string; word: string | null; note?: string } {
  const item = items.find((it) => it.key === key);
  const word = wordOfKey(key);
  if (word) {
    const pinyin = item?.meta?.pinyin ? ` · ${item.meta.pinyin}` : '';
    const meaning = item?.meta?.meaning ? ` — ${item.meta.meaning}` : '';
    return { label: `${word}${pinyin}${meaning}`, word };
  }
  if (key.startsWith('grammar:')) {
    const pattern = key.slice('grammar:'.length);
    return { label: item?.meta?.hanzi ? `${item.meta.hanzi} (${pattern})` : pattern, word: null };
  }
  if (key.startsWith('tone:')) {
    return { label: `Tones ${key.slice('tone:'.length)}`, word: null };
  }
  if (key.startsWith('passage:')) {
    return { label: item?.meta?.hanzi ? `Passage sentence` : `Passage`, word: null, note: item?.meta?.hanzi };
  }
  return { label: key, word: null };
}

export function PracticeSummaryView({
  summary,
  items,
  skipped,
  onPracticeAgain,
  onBack,
}: {
  summary: Summary;
  items: PracticeItem[];
  skipped: number;
  onPracticeAgain: () => void;
  onBack: () => void;
}) {
  const pct = summary.total > 0 ? Math.round((summary.correct / summary.total) * 100) : 0;
  return (
    <div className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-6">
      <article className="focal-frame rounded-card bg-surface p-2">
        <div className="flex flex-col gap-5 rounded-chip border border-hairline p-5 sm:p-6">
          <div>
            <div className="seal-label text-jade">Practice complete</div>
            <h1 className="mt-1 text-[18px] font-semibold text-ink">
              {PRACTICE_LABELS[summary.kind]} — {summary.correct}/{summary.total} correct ({pct}%)
            </h1>
            <p className="mt-1 text-[13px] text-ink-2">
              {summary.title}
              {skipped > 0
                ? ` · ${skipped} skipped (no evidence recorded — they will still be here next time)`
                : ''}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 border-y border-hairline py-3 sm:grid-cols-2">
            <div className="rounded-card border border-jade/40 bg-jade-soft px-3 py-2">
              <div className="seal-label text-jade">Correct</div>
              <div className="font-mono text-[22px] font-medium text-jade tabular-nums">{summary.correct}</div>
            </div>
            <div className="rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2">
              <div className="seal-label text-cinnabar">Missed</div>
              <div className="font-mono text-[22px] font-medium text-cinnabar tabular-nums">
                {summary.total - summary.correct}
              </div>
            </div>
          </div>

          {/* per-concept outcomes — the concept linkage contract made visible */}
          {summary.byConcept.length > 0 ? (
            <div>
              <div className="seal-label mb-2 text-ink-3">Per-concept outcomes</div>
              <ul className="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-1">
                {summary.byConcept.map((c) => {
                  const disp = conceptDisplay(c.key, items);
                  const ratio = c.total > 0 ? c.correct / c.total : 0;
                  const row = (
                    <li
                      key={c.key}
                      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-card border border-hairline bg-surface px-3 py-2"
                    >
                      <span
                        className={cn(
                          'inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-chip border',
                          ratio >= 0.5 ? 'border-jade/40 bg-jade-soft text-jade' : 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar',
                        )}
                        aria-hidden
                      >
                        {ratio >= 0.5 ? <Check size={12} /> : <span className="text-[11px] font-bold">!</span>}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] text-ink" title={disp.note ?? disp.label}>
                        {disp.label}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-ink-2 tabular-nums">
                        {c.correct}/{c.total}
                      </span>
                      <span
                        className="h-1.5 w-16 shrink-0 overflow-hidden rounded-chip bg-subtle"
                        role="img"
                        aria-label={`${Math.round(ratio * 100)}% correct`}
                      >
                        <span
                          className={cn('block h-full', ratio >= 0.5 ? 'bg-jade' : 'bg-cinnabar')}
                          style={{ width: `${ratio * 100}%` }}
                        />
                      </span>
                    </li>
                  );
                  return row;
                })}
              </ul>
            </div>
          ) : (
            <p className="text-[13px] text-ink-2">
              No graded answers were recorded in this session.
            </p>
          )}

          {/* still-weak concepts */}
          {summary.weakKeys.length > 0 ? (
            <div>
              <div className="seal-label mb-2 text-cinnabar">Still weak — review these</div>
              <div className="flex flex-wrap gap-2">
                {summary.weakKeys.map((key) => {
                  const disp = conceptDisplay(key, items);
                  const chip = (href?: string) => (
                    <span
                      className={cn(
                        'inline-flex items-center rounded-chip border px-2.5 py-1 text-[12px]',
                        href
                          ? 'border-cinnabar/40 bg-cinnabar-soft text-ink state-change hover:border-cinnabar'
                          : 'border-hairline bg-subtle text-ink-2',
                      )}
                    >
                      {disp.label}
                    </span>
                  );
                  return disp.word ? (
                    <Link key={key} href={`/dictionary?word=${encodeURIComponent(disp.word)}`} className="state-change">
                      {chip()}
                    </Link>
                  ) : (
                    <span key={key}>{chip()}</span>
                  );
                })}
              </div>
              <p className="mt-2 text-[12px] leading-relaxed text-ink-3">
                Chips link to the Dictionary inspector. Practice passes are NOT FSRS ratings — if
                these words have review cards, they will still come due on schedule.
              </p>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" onClick={onPracticeAgain}>
              <RefreshCw size={14} />
              Practice again
            </Button>
            <Button variant="outline" onClick={onBack}>
              <Home size={14} />
              Back to launchers
            </Button>
          </div>
        </div>
      </article>
    </div>
  );
}
