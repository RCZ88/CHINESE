'use client';

/**
 * dictShared — small shared helpers for the Dictionary screen: SUBTLEX
 * frequency label, live learner-state lookup hook for word lists, and the
 * learner-state chip color mapping (jade/ochre/indigo/cinnabar).
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import type { LearnerItem, LearnerState } from '@/lib/domain/types';

/** "common · 123/M" — SUBTLEX-CH per-million frequency tier label. */
export function freqLabel(f: number): string {
  const tier = f >= 100 ? 'common' : f >= 10 ? 'frequent' : f >= 1 ? 'mid' : 'rare';
  return `${tier} · ${f.toFixed(0)}/M`;
}

export type WordState = { state: LearnerState; due: boolean };

/** Live learner states (overall dimension) + FSRS due flags for a list of words. */
export function useLearnerStates(words: string[]): Map<string, WordState> {
  const key = words.join('\u0000');
  const data = useLiveQuery(
    async () => {
      // NOTE (lib gap): learnerItems rows are ULID-keyed with a unique `key`
      // index — `bulkGet("word:<w>")` by primary key never matches. Query the
      // indexed raw key instead.
      const items = words.length
        ? await db.learnerItems.where('key').anyOf(words).toArray()
        : [];
      const byWord = new Map<string, LearnerItem>();
      items.forEach((it) => {
        if (it.type === 'word') byWord.set(it.key, it);
      });
      const dueRows = await db.reviewCards.toArray();
      const now = Date.now();
      const dueIds = new Set<string>(
        dueRows.filter((r) => !r.suspended && new Date(r.card.due).getTime() <= now).map((r) => r.itemId),
      );
      const out = new Map<string, WordState>();
      words.forEach((w) => {
        const it = byWord.get(w);
        if (it) out.set(w, { state: it.dimensions.overall?.state ?? 'unseen', due: dueIds.has(it.id) });
      });
      return out;
    },
    [key],
  );
  return data ?? new Map<string, WordState>();
}

/**
 * Live learner states (overall dimension) for a list of single CHARACTERS —
 * same indexed-raw-`key` workaround as useLearnerStates, typed 'character'.
 * Characters with no learner item yet are simply absent → callers render
 * 'unseen'. Used by the 字海 query breakdown strip.
 */
export function useCharStates(chars: string[]): Map<string, LearnerState> {
  const key = chars.join('\u0000');
  const data = useLiveQuery(
    async () => {
      if (!chars.length) return new Map<string, LearnerState>();
      const items = await db.learnerItems.where('key').anyOf(chars).toArray();
      const out = new Map<string, LearnerState>();
      items.forEach((it) => {
        if (it.type === 'character') out.set(it.key, it.dimensions.overall?.state ?? 'unseen');
      });
      return out;
    },
    [key],
  );
  return data ?? new Map<string, LearnerState>();
}

/**
 * Learner-state → mastery dot color (v5.5 chrome): mastered/familiar/dormant
 * → jade, learning/encountered → ochre, unseen → indigo.
 */
export function learnerStateDotColor(state: LearnerState | undefined): string {
  switch (state) {
    case 'mastered':
    case 'familiar':
    case 'dormant':
      return 'var(--accent-jade)';
    case 'learning':
    case 'encountered':
      return 'var(--accent-ochre)';
    default:
      return 'var(--accent-indigo)';
  }
}

/** Learner-state → chip classes (soft tints; cinnabar strictly for due). */
export function learnerStateChipClass(ws: WordState | undefined): string {
  if (ws?.due) return 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar';
  switch (ws?.state) {
    case 'mastered':
    case 'familiar':
    case 'dormant':
      return 'border-jade/40 bg-jade-soft text-jade';
    case 'learning':
    case 'encountered':
      return 'border-ochre/40 bg-ochre-soft text-ochre';
    default:
      return 'border-indigo/30 bg-indigo-soft text-indigo';
  }
}
