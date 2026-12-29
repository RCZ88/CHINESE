'use client';

/**
 * 问师 Session list — this session only, component state only.
 *
 * The light keep-alive of asked questions: every rendered exchange is kept in
 * the workspace's state (NO new tables — closing the page forgets, honestly).
 * Clicking an entry restores its question, compiled prompt snapshot and pasted
 * answer; the clear button wipes the list. Bounded and quiet by design.
 */

import { Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { TutorExchange } from './tutorModel';

function timeLabel(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function SessionList({
  sessions,
  activeQuestion,
  onRestore,
  onClear,
}: {
  sessions: TutorExchange[];
  activeQuestion: string;
  onRestore: (s: TutorExchange) => void;
  onClear: () => void;
}) {
  if (!sessions.length) return null;

  return (
    <section className="recessed px-3.5 py-3 sm:px-4" aria-label="This session">
      <div className="flex items-center justify-between gap-2">
        <span className="micro-label text-ink-3">this session · 本节 — {sessions.length}</span>
        <button
          type="button"
          onClick={onClear}
          className="inline-flex items-center gap-1 font-mono text-[10px] tracking-[0.06em] text-ink-3 state-change hover:text-cinnabar"
          aria-label="Clear this session's history"
        >
          <Trash2 size={11} /> CLEAR
        </button>
      </div>
      <ul className="mt-2 max-h-44 space-y-1 overflow-y-auto pr-1">
        {sessions.map((s) => {
          const active = s.question === activeQuestion;
          return (
            <li key={s.id}>
              <button
                type="button"
                onClick={() => onRestore(s)}
                title={s.question}
                className={cn(
                  'w-full rounded-card border px-2.5 py-1.5 text-left state-change',
                  active ? 'border-strong bg-surface' : 'border-transparent hover:border-hairline hover:bg-surface',
                )}
              >
                <span className="line-clamp-1 text-[12px] leading-snug text-ink-2">{s.question}</span>
                <span className="mt-0.5 block font-mono text-[9.5px] tracking-[0.04em] text-ink-3">
                  {timeLabel(s.askedAt)} · {s.answerRaw.length.toLocaleString()} chars
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
