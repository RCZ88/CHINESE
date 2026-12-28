'use client';

/**
 * draggable-order — a self-check ordering drill reusing the sentence-order
 * token-chip pattern from ExerciseRunner (click-to-place, drag-and-drop,
 * Space/arrows keyboard) but NON-GRADED: Check reveals the answer with
 * per-position feedback, Reset reshuffles. Nothing is persisted.
 */
import * as React from 'react';
import { Check, RotateCcw, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { KeycapHints } from '@/components/learn/toast';
import type { z } from 'zod';
import type { draggableOrderBlockSchema } from '@/lib/lessons/v2/schema';

type OrderBlock = z.infer<typeof draggableOrderBlockSchema>;

type Chip = { uid: string; text: string };

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function DraggableOrderBlock({ block }: { block: OrderBlock }) {
  // hydration-safe: the initial pool is DETERMINISTIC (reverse of the given
  // token order); Reset reshuffles randomly.
  const [pool, setPool] = React.useState<Chip[]>(() =>
    [...block.tokens].reverse().map((t, i) => ({ uid: `t${i}`, text: t })),
  );
  const [answer, setAnswer] = React.useState<Chip[]>([]);
  const [checked, setChecked] = React.useState(false);
  const [correct, setCorrect] = React.useState(false);
  const [dragUid, setDragUid] = React.useState<string | null>(null);

  const done = checked;
  const allPlaced = answer.length === block.tokens.length;

  const placeChip = (uid: string) => {
    if (done) return;
    const chip = pool.find((c) => c.uid === uid);
    if (!chip) return;
    setPool((p) => p.filter((c) => c.uid !== uid));
    setAnswer((a) => [...a, chip]);
  };
  const returnChip = (uid: string) => {
    if (done) return;
    const chip = answer.find((c) => c.uid === uid);
    if (!chip) return;
    setAnswer((a) => a.filter((c) => c.uid !== uid));
    setPool((p) => [...p, chip]);
  };
  const moveChip = (i: number, delta: number) => {
    if (done) return;
    setAnswer((a) => {
      const j = i + delta;
      if (j < 0 || j >= a.length) return a;
      const out = [...a];
      [out[i], out[j]] = [out[j], out[i]];
      return out;
    });
  };

  const chipProps = (uid: string, area: 'pool' | 'answer', idx?: number) => ({
    draggable: !done,
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      setDragUid(uid);
      e.dataTransfer.setData('text/plain', uid);
      e.dataTransfer.effectAllowed = 'move';
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === ' ' || e.key === 'Spacebar') {
        e.preventDefault();
        if (area === 'pool') placeChip(uid);
        else returnChip(uid);
      } else if (area === 'answer' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        e.stopPropagation();
        moveChip(idx ?? 0, e.key === 'ArrowLeft' ? -1 : 1);
      }
    },
  });

  const check = () => {
    if (!allPlaced) return;
    const ok = answer.map((c) => c.text).join('\u0000') === block.answer.join('\u0000');
    setCorrect(ok);
    setChecked(true);
  };

  const reset = () => {
    setChecked(false);
    setCorrect(false);
    setAnswer([]);
    setPool(shuffle(block.tokens).map((t, i) => ({ uid: `t${i}`, text: t })));
  };

  return (
    <div className="space-y-2">
      {block.title ? <p className="seal-label text-ink-3">{block.title}</p> : null}
      <p className="text-sm font-medium leading-relaxed text-ink">{block.prompt}</p>

      {/* answer area */}
      <div
        onDragOver={(e) => {
          if (!done) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const uid = dragUid ?? e.dataTransfer.getData('text/plain');
          if (uid) placeChip(uid);
          setDragUid(null);
        }}
        aria-label="Your ordered answer"
        className={cn(
          'flex min-h-[56px] flex-wrap content-start items-center gap-1.5 rounded-card border border-dashed bg-inspector p-2.5',
          done ? (correct ? 'border-jade/60' : 'border-cinnabar/60') : 'border-strong',
        )}
      >
        {answer.length === 0 ? (
          <span className="text-xs text-ink-3">Drop / click / Space tokens here to build the order…</span>
        ) : (
          answer.map((c, i) => {
            const rightHere = done && c.text === block.answer[i];
            const wrongHere = done && c.text !== block.answer[i];
            return (
              <button
                key={`${c.uid}-${i}`}
                type="button"
                disabled={done}
                {...chipProps(c.uid, 'answer', i)}
                onClick={() => returnChip(c.uid)}
                className={cn(
                  'state-change sheet-tactile rounded-chip border px-2 py-1 font-hanzi text-[17px] text-ink',
                  !done && 'border-jade/40 bg-jade-soft hover:border-jade',
                  rightHere && 'border-jade bg-jade-soft',
                  wrongHere && 'border-cinnabar bg-cinnabar-soft underline decoration-cinnabar/60 underline-offset-4',
                )}
                aria-label={`Token ${c.text}, position ${i + 1} — Space removes, arrows reorder`}
              >
                {c.text}
              </button>
            );
          })
        )}
      </div>

      {/* pool */}
      <div
        onDragOver={(e) => {
          if (!done) e.preventDefault();
        }}
        onDrop={(e) => {
          e.preventDefault();
          const uid = dragUid ?? e.dataTransfer.getData('text/plain');
          if (uid) returnChip(uid);
          setDragUid(null);
        }}
        aria-label="Token pool"
        className="flex min-h-[44px] flex-wrap content-start items-center gap-1.5 rounded-card border border-hairline bg-rail p-2.5"
      >
        {pool.length === 0 ? (
          <span className="text-xs text-ink-3">pool empty — every token is placed</span>
        ) : (
          pool.map((c) => (
            <button
              key={c.uid}
              type="button"
              disabled={done}
              {...chipProps(c.uid, 'pool')}
              onClick={() => placeChip(c.uid)}
              className="state-change sheet-tactile rounded-chip border border-hairline bg-surface px-2 py-1 font-hanzi text-[17px] text-ink hover:border-strong"
              aria-label={`Token ${c.text} — click or Space places it, drag also works`}
            >
              {c.text}
            </button>
          ))
        )}
      </div>

      {/* self-check reveal */}
      {done ? (
        <div
          role="status"
          className={cn(
            'rounded-card border px-3 py-2.5',
            correct ? 'border-jade/40 bg-jade-soft' : 'border-cinnabar/40 bg-cinnabar-soft',
          )}
        >
          <p className={cn('flex items-center gap-1.5 text-[13px] font-semibold', correct ? 'text-jade' : 'text-cinnabar')}>
            {correct ? (
              <>
                <Check size={14} aria-hidden /> Correct order
              </>
            ) : (
              <>
                <X size={14} aria-hidden /> Not quite — the expected order:
              </>
            )}
          </p>
          {!correct ? (
            <p className="mt-1 font-hanzi text-[17px] leading-[1.75] text-ink">{block.answer.join('')}</p>
          ) : null}
          {block.translation ? (
            <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{block.translation}</p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        {!done ? (
          <Button variant="primary" size="sm" disabled={!allPlaced} onClick={check}>
            Check order
          </Button>
        ) : null}
        <Button variant="outline" size="sm" onClick={reset}>
          <RotateCcw size={13} /> Reset
        </Button>
        {!done ? (
          <KeycapHints>
            <span className="keycap">Space</span> place/remove · <span className="keycap">←</span>
            <span className="keycap">→</span> reorder · drag also works
          </KeycapHints>
        ) : null}
      </div>
    </div>
  );
}
