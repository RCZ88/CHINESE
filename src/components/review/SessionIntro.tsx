'use client';

/**
 * Session intro — N cards ready, by-track breakdown, explicit Start button
 * (the queue is loaded ONCE per session, user-initiated — no autoplay).
 * Zero-due state is an honest EmptyStateCard with sibling-burying note.
 */
import * as React from 'react';
import Link from 'next/link';
import { Play } from 'lucide-react';
import { TRACK_LABELS, TRACKS, type Track } from '@/lib/domain/types';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { Button } from '@/components/ui/button';
import { PageMotif } from '@/components/art/PageMotif';
import { KeyHintsRow } from './ReviewBits';
import { cn } from '@/lib/utils';

export function SessionIntro({
  due,
  byTrack,
  sessionLength,
  loading,
  onStart,
}: {
  due: number | null;
  byTrack: Record<string, number>;
  sessionLength: number;
  loading: boolean;
  onStart: () => void;
}) {
  if (due === null) {
    // hydration guard — Dexie answers client-side only
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6" aria-label="Loading review state">
        <div className="skeleton h-56 w-full rounded-card" />
      </div>
    );
  }

  if (due === 0) {
    return (
      <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6">
        <EmptyStateCard title="No cards due">
          <p>
            FSRS has nothing scheduled for you right now. Add words from the Dictionary or meet
            them in a Reader passage — they become review cards when you track them.
          </p>
          <p className="mt-2 font-mono text-[12px] text-ink-3">
            Sibling burying: at most one track per word is served per day — sibling tracks return
            tomorrow.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Link
              href="/dictionary"
              className="inline-flex h-9 items-center justify-center rounded-card border border-strong bg-surface px-3.5 text-sm font-medium text-ink state-change hover:bg-subtle"
            >
              Open Dictionary
            </Link>
            <Link
              href="/reader"
              className="inline-flex h-9 items-center justify-center rounded-card border border-strong bg-surface px-3.5 text-sm font-medium text-ink state-change hover:bg-subtle"
            >
              Open Reader
            </Link>
          </div>
        </EmptyStateCard>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[720px] px-4 py-8 sm:px-6">
      <article className="glass-card p-2">
        <div className="flex flex-col gap-5 rounded-chip border border-hairline p-5 sm:p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="seal-label text-cinnabar">Review session · 温故</div>
              <div className="mt-1.5 flex items-baseline gap-3">
                <span className="font-mono text-[28px] font-medium leading-none text-ink tabular-nums">
                  {due}
                </span>
                <span className="text-sm text-ink-2">cards ready · capped at {sessionLength} per session</span>
              </div>
            </div>
            <PageMotif page="review" size={56} showLabel={false} />
          </div>

          <div className="flex flex-wrap gap-2 border-y border-hairline py-3">
            {TRACKS.map((track: Track) => {
              const count = byTrack[track] ?? 0;
              return (
                <span
                  key={track}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-chip border px-2 py-1 font-mono text-[11px] whitespace-nowrap',
                    count > 0
                      ? 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar'
                      : 'border-hairline bg-subtle text-ink-3',
                  )}
                >
                  {TRACK_LABELS[track]}
                  <span className="tabular-nums">{count}</span>
                </span>
              );
            })}
          </div>

          <p className="text-[13px] leading-relaxed text-ink-2">
            Sessions are user-initiated — the queue loads once when you press start. One track per
            word per day; exercise kinds are generated from the dictionary (CC-CEDICT + Tatoeba).
          </p>

          <div className="flex flex-wrap items-center gap-4">
            <Button variant="primary" onClick={onStart} disabled={loading}>
              <Play size={14} />
              {loading ? 'Loading queue…' : 'Start session'}
            </Button>
            <KeyHintsRow keys={[{ label: 'Enter', hint: 'start session' }]} />
          </div>
        </div>
      </article>
    </div>
  );
}
