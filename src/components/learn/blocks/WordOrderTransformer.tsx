'use client';

/**
 * Word-Order Transformer (F5) — step-through contrast of English vs Chinese
 * clause order. The zh line ASSEMBLES token-by-token with a 120ms stagger
 * (state-change transitions + a setTimeout chain); prefers-reduced-motion
 * reveals the line instantly. Each step remounts the reveal sub-component so
 * the animation restarts cleanly without parent state resets.
 */
import * as React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { KeycapHints } from '@/components/learn/toast';
import type { LessonBlock } from '@/lib/domain/types';

type TransformerBlock = Extract<LessonBlock, { type: 'word-order-transformer' }>;

function subscribeReduced(cb: () => void): () => void {
  if (typeof window === 'undefined' || !window.matchMedia) return () => {};
  const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  mq.addEventListener('change', cb);
  return () => mq.removeEventListener('change', cb);
}

function reducedSnapshot(): boolean {
  return typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;
}

export function WordOrderTransformer({ block }: { block: TransformerBlock }) {
  const steps = block.steps;
  const [stepIdx, setStepIdx] = React.useState(0);
  const rootRef = React.useRef<HTMLDivElement | null>(null);

  const reduced = React.useSyncExternalStore(subscribeReduced, reducedSnapshot, () => false);

  const go = (delta: number) => setStepIdx((i) => Math.max(0, Math.min(steps.length - 1, i + delta)));

  const step = steps[stepIdx];
  const at = stepIdx + 1;
  const of = steps.length;
  const tokens = [...step.zh.replace(/\s+/g, '')];

  return (
    <div
      ref={rootRef}
      tabIndex={0}
      aria-label={`${block.title} — step through English to Chinese word order`}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          go(-1);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          go(1);
        }
      }}
      className="space-y-3 outline-none"
    >
      <div className="flex items-center justify-between gap-3">
        <span className="seal-label text-ink-3">
          step {at}/{of} · slot transformer
        </span>
        {/* progress dots — square chips (never rounded-full) */}
        <div className="flex items-center gap-1" role="tablist" aria-label="Transformer steps">
          {steps.map((s, i) => (
            <button
              key={i}
              role="tab"
              aria-selected={i === stepIdx}
              aria-label={`Step ${i + 1}`}
              title={s.note ?? s.en}
              onClick={() => setStepIdx(i)}
              className={`state-change h-2 w-2 rounded-chip border ${
                i === stepIdx ? 'border-jade bg-jade' : i < stepIdx ? 'border-jade/50 bg-jade-soft' : 'border-hairline bg-subtle'
              }`}
            />
          ))}
        </div>
      </div>

      {/* english line (fixed, plain) */}
      <div className="rounded-card border border-hairline bg-rail px-3 py-2 text-sm leading-relaxed text-ink-2">
        <span className="seal-label mr-2 text-ink-3">EN</span>
        {step.en}
      </div>

      {/* zh line — assembles token by token (fresh reveal state per step) */}
      <div
        className="focal-frame rounded-card bg-surface px-3 py-3"
        aria-label={`Chinese line assembles token by token: ${step.zh}`}
      >
        <StepReveal key={stepIdx} tokens={tokens} reduced={reduced} />
      </div>

      {step.note ? (
        <div className="rounded-card border border-hairline bg-inspector px-3 py-2 text-xs leading-relaxed text-ink-2">
          <span className="seal-label mr-2 text-ink-3">note</span>
          {step.note}
        </div>
      ) : null}

      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" disabled={stepIdx === 0} onClick={() => setStepIdx((i) => Math.max(0, i - 1))}>
          <ChevronLeft size={14} /> Prev
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={stepIdx >= steps.length - 1}
          onClick={() => setStepIdx((i) => Math.min(steps.length - 1, i + 1))}
        >
          Next <ChevronRight size={14} />
        </Button>
        <KeycapHints className="ml-auto">
          <span className="keycap">←</span>
          <span className="keycap">→</span> step
        </KeycapHints>
      </div>

      <p className="text-[13px] leading-relaxed text-ink-2">{block.explanation}</p>
    </div>
  );
}

/** The assembling zh line — reveal state lives per step (remount resets it). */
function StepReveal({ tokens, reduced }: { tokens: string[]; reduced: boolean }) {
  const [revealed, setRevealed] = React.useState(0);

  // assemble tokens one at a time, 120ms stagger (skipped for reduced motion)
  React.useEffect(() => {
    if (reduced || typeof window === 'undefined') return;
    const timers: number[] = [];
    for (let i = 1; i <= tokens.length; i++) {
      timers.push(
        window.setTimeout(() => setRevealed(i), i * 120),
      );
    }
    return () => {
      for (const t of timers) window.clearTimeout(t);
    };
  }, [tokens, reduced]);

  const shown = reduced ? tokens.length : revealed;

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5">
        {tokens.map((t, i) => (
          <span
            key={i}
            className={`state-change font-hanzi text-[22px] leading-[1.4] ${
              i < shown ? 'translate-y-0 text-ink opacity-100' : 'translate-y-1 text-hairline opacity-0'
            }`}
            style={{ transitionDuration: '100ms', transitionProperty: 'all' }}
          >
            {t}
          </span>
        ))}
      </div>
      <div className="mt-1.5 font-mono text-[11px] text-ink-3">
        {shown >= tokens.length ? `${tokens.length} tokens assembled` : 'assembling…'}
      </div>
    </>
  );
}
