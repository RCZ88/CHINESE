'use client';

/**
 * CharResultsGrid — character results as 56px Tian-Zi-Ge mini plates with
 * stroke count + HSK caption; click opens the character detail.
 */
import { TianZiGe } from '@/components/ui/TianZiGe';
import { HskBadge } from '@/components/ui/SealBadge';
import type { CharSearchHit } from '@/lib/dictionary/dictionary';

export function CharResultsGrid({ hits, onOpen }: { hits: CharSearchHit[]; onOpen: (char: string) => void }) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(88px,1fr))] gap-2" aria-label="Character results">
      {hits.map((c) => (
        <button
          key={c.char}
          onClick={() => onOpen(c.char)}
          aria-label={`Open character ${c.char}`}
          className="state-change flex flex-col items-center gap-1.5 rounded-card border border-hairline bg-surface p-2 hover:border-strong"
        >
          <TianZiGe char={c.char} size={56} />
          {c.hsk ? <HskBadge level={c.hsk} /> : null}
          <span className="font-mono text-[10px] text-ink-3">{c.meta?.strokeCount != null ? `${c.meta.strokeCount} strokes` : '—'}</span>
        </button>
      ))}
    </div>
  );
}
