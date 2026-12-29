'use client';

/**
 * ReadingBars — proportional jade/ochre/indigo composition of the most
 * recent passages (v5.5 dashboard). Every bar is REAL: the passage's own
 * segmented words joined against db.learnerItems overall states —
 * jade (mastered / familiar / dormant), ochre (learning / encountered),
 * indigo (unseen, at 50% opacity). No passages → the honest quiet state.
 */
import * as React from 'react';
import Link from 'next/link';
import { BookOpenText } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import type { PassageRow } from '@/lib/domain/types';

/** Local truncation (graphModel's truncateLabel, kept folder-local). */
function trunc(s: string, max: number): string {
  const t = s.trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

type BarRow = {
  id: string;
  title: string;
  jade: number;
  ochre: number;
  indigo: number;
  total: number;
};

const MAX_PASSAGES = 5;

function wordsOf(p: PassageRow): string[] {
  const set = new Set<string>();
  for (const s of p.sentences ?? []) {
    for (const seg of s.segments ?? []) {
      if (!seg.isPunct && seg.text.trim()) set.add(seg.text);
    }
  }
  return [...set];
}

export function ReadingBars() {
  const rows = useLiveQuery(async (): Promise<BarRow[] | null> => {
    const passages = await db.passages.orderBy('createdAt').reverse().limit(MAX_PASSAGES).toArray();
    if (!passages.length) return null;

    const perPassage = passages.map((p) => ({ p, words: wordsOf(p) }));
    const allWords = [...new Set(perPassage.flatMap((x) => x.words))];
    const items = allWords.length
      ? await db.learnerItems.where('key').anyOf(allWords).toArray()
      : [];
    const stateByWord = new Map<string, string>();
    for (const it of items) {
      if (it.type === 'word') stateByWord.set(it.key, it.dimensions.overall?.state ?? 'unseen');
    }

    return perPassage.map(({ p, words }) => {
      let jade = 0;
      let ochre = 0;
      let indigo = 0;
      for (const w of words) {
        const state = stateByWord.get(w);
        if (state === 'mastered' || state === 'familiar' || state === 'dormant') jade++;
        else if (state === 'learning' || state === 'encountered') ochre++;
        else indigo++;
      }
      return { id: p.id, title: p.title || trunc(p.text, 24), jade, ochre, indigo, total: words.length };
    });
  }, []);

  if (rows === undefined) {
    return (
      <section aria-label="Recent passages" className="sheet rounded-card p-6">
        <div className="skeleton mb-3 h-3 w-40" />
        <div className="flex flex-col gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="skeleton h-4 w-full" />
          ))}
        </div>
      </section>
    );
  }

  return (
    <section aria-label="Recent passages" className="sheet rounded-card p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          Reading Composition · 阅卷比例
        </div>
        {rows !== null ? (
          <span className="font-mono text-[10px] text-ink-3">latest {rows.length}</span>
        ) : null}
      </div>
      <h2 className="mt-1.5 text-[15px] font-semibold leading-tight text-ink">Recent passages, word by word</h2>

      {rows === null ? (
        <div className="recessed mt-3 flex min-h-[96px] items-center justify-center p-4">
          <p className="max-w-sm text-center font-mono text-[11.5px] leading-relaxed text-ink-3">
            No passages yet — paste one in the Reader and its composition fills in here.
          </p>
        </div>
      ) : (
        <>
          <ul className="mt-3.5 flex flex-col gap-3.5">
            {rows.map((r) => {
              const denom = Math.max(r.total, 1);
              return (
                <li key={r.id}>
                  <Link
                    href="/reader"
                    className="group block rounded-chip state-change focus-visible:outline-2 focus-visible:outline-cinnabar"
                    title={`Open the Reader — ${r.title}`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="min-w-0 truncate text-[12.5px] font-medium text-ink group-hover:text-cinnabar">
                        {trunc(r.title, 30)}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] tabular-nums text-ink-3">
                        {r.total} words
                      </span>
                    </div>
                    {/* 6px stacked proportion bar — jade known · ochre learning · indigo unseen @50% */}
                    <div
                      className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-chip border border-hairline bg-subtle"
                      role="img"
                      aria-label={`${r.title}: ${r.jade} known, ${r.ochre} learning, ${r.indigo} unseen of ${r.total} words`}
                    >
                      <span className="bg-jade" style={{ width: `${(r.jade / denom) * 100}%` }} />
                      <span className="bg-ochre" style={{ width: `${(r.ochre / denom) * 100}%` }} />
                      <span className="bg-indigo/50" style={{ width: `${(r.indigo / denom) * 100}%` }} />
                    </div>
                    <div className="mt-1 flex flex-wrap gap-x-2.5 gap-y-0.5 font-mono text-[9.5px] tabular-nums">
                      <span className="text-jade">known {r.jade}</span>
                      <span className="text-ochre">learning {r.ochre}</span>
                      <span className="text-ink-3">unseen {r.indigo}</span>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Link
            href="/reader"
            className="mt-3 inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-2 underline-offset-2 state-change hover:text-cinnabar hover:underline"
          >
            <BookOpenText size={13} />
            Open the Reader
          </Link>
        </>
      )}
    </section>
  );
}
