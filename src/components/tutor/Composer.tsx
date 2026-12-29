'use client';

/**
 * 问师 Composer — the calm single input.
 *
 * One large quiet textarea + the single cinnabar primary action (问师 · Ask
 * the Teacher) + example question chips. No modes, no side panels, no
 * streaming: the AI-ness lives in the workflow, not the chrome. Chinese runs
 * inside the example chips render in the hanzi serif face.
 */

import * as React from 'react';
import { GraduationCap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SectionLabel, Textarea } from '@/components/ui/controls';

export const EXAMPLE_QUESTIONS = [
  '「着」 vs 「过」 aspect difference',
  '「对…来说」 vs 「就…而言」',
  'tone pairs I keep confusing',
  '「实现」 vs 「现实」',
  '「把」 sentence word order',
  "how do I say 'to make matters worse'?",
] as const;

/** Split a mixed label into CJK and latin runs so hanzi can use the serif face. */
function HanziAwareLabel({ text }: { text: string }) {
  const parts = text.split(/([\u4e00-\u9fff…]+)/g);
  return (
    <>
      {parts.map((part, i) =>
        part && /^[\u4e00-\u9fff…]+$/.test(part) ? (
          <span key={i} className="font-hanzi">
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export function Composer({
  value,
  onChange,
  onAsk,
}: {
  value: string;
  onChange: (v: string) => void;
  onAsk: () => void;
}) {
  const canAsk = value.trim().length > 0;

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (canAsk) onAsk();
    }
  }

  return (
    <section className="sheet p-4 sm:p-5" aria-labelledby="tutor-composer-label">
      <SectionLabel id="tutor-composer-label">ask · 问</SectionLabel>
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        rows={4}
        placeholder="Ask anything about Mandarin — nuance, grammar, usage, pronunciation…"
        aria-label="Your question for the teacher"
        className="mt-2 min-h-28 px-3 py-2.5 border-transparent bg-transparent text-[15px] leading-relaxed focus:border-hairline focus:bg-surface"
      />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <Button variant="primary" onClick={onAsk} disabled={!canAsk}>
          <GraduationCap size={14} /> 问师 · Ask the Teacher
        </Button>
        <span className="font-mono text-[10px] tracking-[0.06em] text-ink-3">⌘/Ctrl + ↵</span>
      </div>

      {/* example question chips */}
      <div className="mt-4 border-t border-hairline pt-3.5">
        <span className="micro-label text-ink-3">try one · 示例</span>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {EXAMPLE_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => onChange(q)}
              className="rounded-chip border border-hairline bg-subtle px-2.5 py-1.5 text-[12px] leading-snug text-ink-2 state-change hover:border-strong hover:text-ink"
            >
              <HanziAwareLabel text={q} />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
