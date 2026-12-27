'use client';

/**
 * Shared review-session fragments: track/exercise-kind chips, explainability
 * strip, session progress header, keycap hint rows, and the generic verdict
 * panel (your answer vs accepted answer).
 */
import * as React from 'react';
import Link from 'next/link';
import { State } from 'ts-fsrs';
import type { DueCard } from '@/lib/fsrs/fsrs';
import { dueReasonText } from '@/lib/fsrs/fsrs';
import { TRACK_LABELS } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

export function TrackChip({ track, className }: { track: string; className?: string }) {
  return (
    <span
      title={TRACK_LABELS[track as keyof typeof TRACK_LABELS] ?? track}
      className={cn(
        'inline-flex shrink-0 items-center rounded-chip border border-hairline bg-subtle px-2 py-0.5 font-mono text-[11px] whitespace-nowrap text-ink-2',
        className,
      )}
    >
      {TRACK_LABELS[track as keyof typeof TRACK_LABELS] ?? track}
    </span>
  );
}

export function KindChip({ kind, className }: { kind: string; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-chip border border-hairline bg-inspector px-2 py-0.5 font-mono text-[11px] whitespace-nowrap uppercase text-ink-3',
        className,
      )}
    >
      {kind}
    </span>
  );
}

const STATE_LABEL: Record<number, string> = {
  [State.New]: 'new',
  [State.Learning]: 'learning',
  [State.Review]: 'review',
  [State.Relearning]: 'relearning',
};

/** Explainability strip — why this card is due, its stability + state, track. */
export function ExplainStrip({ card }: { card: DueCard }) {
  const state = STATE_LABEL[card.card.state] ?? String(card.card.state);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-card border border-hairline bg-inspector px-3 py-2">
      <span className="min-w-0 flex-1 font-mono text-[12px] text-ink-2">
        {card.dueReason ?? dueReasonText(card.card)}
      </span>
      <span className="shrink-0 font-mono text-[12px] text-ink-3 tabular-nums">
        stability {card.card.stability.toFixed(2)}d · {state}
      </span>
      <TrackChip track={card.track} className="ml-auto" />
    </div>
  );
}

/** Session progress header — "i / N" + jade bar + exit link. */
export function SessionHeader({ index, total }: { index: number; total: number }) {
  const pct = total > 0 ? (index / total) * 100 : 0;
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-hairline bg-surface px-4 py-2 sm:px-6">
      <span className="shrink-0 font-mono text-[13px] font-medium text-ink tabular-nums">
        {index} / {total}
      </span>
      <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-chip bg-subtle" role="progressbar" aria-valuenow={index} aria-valuemin={0} aria-valuemax={total} aria-label="Session progress">
        <div className="h-full bg-jade state-change" style={{ width: `${pct}%` }} />
      </div>
      <Link
        href="/"
        className="shrink-0 text-[13px] text-ink-2 underline-offset-2 state-change hover:text-cinnabar hover:underline"
      >
        Exit session
      </Link>
    </div>
  );
}

/** Visible keycap hints row (contextual). */
export function KeyHintsRow({ keys, className }: { keys: { label: string; hint: string }[]; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-1.5', className)} aria-hidden>
      {keys.map((k, i) => (
        <span key={`${k.label}-${k.hint}-${i}`} className="inline-flex items-center gap-1.5">
          <kbd className="keycap">{k.label}</kbd>
          <span className="text-[12px] text-ink-3">{k.hint}</span>
        </span>
      ))}
    </div>
  );
}

/** Generic verdict panel — your answer vs accepted answer. */
export function VerdictPanel({
  correct,
  response,
  expected,
  extra,
}: {
  correct: boolean;
  response: string;
  expected: string;
  extra?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-t border-hairline pt-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div
          className={cn(
            'rounded-chip border p-3',
            correct ? 'border-hairline bg-subtle' : 'border-cinnabar/40 bg-cinnabar-soft',
          )}
        >
          <div className={cn('seal-label mb-1', correct ? 'text-ink-3' : 'text-cinnabar')}>Your answer</div>
          <div className={cn('break-words font-mono text-[14px]', correct ? 'text-ink' : 'text-cinnabar')}>
            {response || '(blank)'}
          </div>
        </div>
        <div className="rounded-chip border border-jade/40 bg-jade-soft p-3">
          <div className="seal-label mb-1 text-jade">Accepted answer</div>
          <div className="break-words font-mono text-[14px] text-jade">{expected || '—'}</div>
        </div>
      </div>
      {extra}
    </div>
  );
}

/** Hint panel (H key). */
export function HintPanel({ text }: { text: string }) {
  return (
    <div className="rounded-chip border border-ochre/40 bg-ochre-soft px-3 py-2" role="status">
      <div className="seal-label mb-0.5 text-ochre">Hint</div>
      <p className="text-[13px] leading-relaxed text-ink-2">{text}</p>
    </div>
  );
}
