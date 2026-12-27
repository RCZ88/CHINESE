'use client';

/**
 * CharacterConstellation (F3) — the Character Lab's compound map: Prefix
 * (学_), Suffix (_学), Inner, and Reversed-Order pairs (现实 ↔ 实现), each
 * word chip colored by the LIVE learner state of that word (click to inspect).
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { constellationFor, type ConstellationGroup } from '@/lib/dictionary/dictionary';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import { LEARNER_STATE_LABELS } from '@/lib/domain/types';
import { SectionLabel } from '@/components/ui/controls';
import { learnerStateChipClass, useLearnerStates } from '@/components/dictionary/dictShared';
import { cn } from '@/lib/utils';

const GROUP_TITLES: Record<ConstellationGroup['kind'], (char: string) => string> = {
  prefix: (c) => `Prefix · ${c}_`,
  suffix: (c) => `Suffix · _${c}`,
  inner: (c) => `Inner · _${c}_`,
  reversed: () => 'Reversed-order pairs',
};

export function CharacterConstellation({ char, onOpenWord }: { char: string; onOpenWord: (word: string) => void }) {
  const groups = useLiveQuery(() => constellationFor(char, 10), [char]);

  const allWords = React.useMemo(() => {
    const set = new Set<string>();
    for (const g of groups ?? []) {
      for (const w of g.words) {
        set.add(w.s);
        const partner = g.partners?.get(w.s);
        if (partner) set.add(partner.s);
      }
    }
    return [...set];
  }, [groups]);
  const states = useLearnerStates(allWords);

  if (!groups) {
    return <div className="skeleton h-24 rounded-card" aria-label="Constellation loading" />;
  }
  const visible = groups.filter((g) => g.words.length > 0);
  if (visible.length === 0) {
    return <p className="text-xs text-ink-3">No compounds of {char} found in the local CC-CEDICT index.</p>;
  }

  return (
    <div className="space-y-3">
      {visible.map((g) => (
        <div key={g.kind}>
          <SectionLabel>{GROUP_TITLES[g.kind](char)}</SectionLabel>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {g.kind === 'reversed'
              ? g.words.map((w) => {
                  const partner = g.partners?.get(w.s);
                  const ws = states.get(w.s);
                  return (
                    <button
                      key={w.s}
                      onClick={() => onOpenWord(w.s)}
                      title={`${w.s} ↔ ${partner?.s ?? '?'} — ${LEARNER_STATE_LABELS[ws?.state ?? 'unseen']}${ws?.due ? ' · due' : ''}`}
                      className={cn('state-change rounded-chip border px-1.5 py-1', learnerStateChipClass(ws))}
                    >
                      <span className="font-hanzi text-[14px]">
                        {w.s} ↔ {partner?.s ?? '?'}
                      </span>
                    </button>
                  );
                })
              : g.words.map((w) => {
                  const ws = states.get(w.s);
                  const py = w.r[0]?.p ? numberedToMarked(w.r[0].p) : '';
                  return (
                    <button
                      key={w.s}
                      onClick={() => onOpenWord(w.s)}
                      title={`${w.s} ${py ? `· ${py} · ` : ''}${LEARNER_STATE_LABELS[ws?.state ?? 'unseen']}${ws?.due ? ' · due' : ''}`}
                      className={cn('state-change rounded-chip border px-1.5 py-1', learnerStateChipClass(ws))}
                    >
                      <span className="font-hanzi text-[14px]">{w.s}</span>
                      {py && <span className="ml-1 font-mono text-[10px] opacity-80">{py}</span>}
                    </button>
                  );
                })}
          </div>
        </div>
      ))}
      <p className="text-[11px] leading-relaxed text-ink-3">
        Chips are colored by your live learner state — jade mastered, ochre learning/encountered, indigo new, cinnabar
        due. Click any chip to inspect that word in this panel.
      </p>
    </div>
  );
}
