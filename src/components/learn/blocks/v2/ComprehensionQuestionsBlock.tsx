'use client';

/**
 * comprehension-questions — reading checks graded client-side per question:
 * pick an option, Check reveals correct/incorrect with the explanation. Calls
 * the optional `onResult(question, correct)` hook (host decides whether to
 * persist; by default nothing is recorded).
 */
import * as React from 'react';
import { Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import type { z } from 'zod';
import type { comprehensionQuestionsBlockSchema } from '@/lib/lessons/v2/schema';

type QuestionsBlock = z.infer<typeof comprehensionQuestionsBlockSchema>;
type Question = QuestionsBlock['questions'][number];

export function ComprehensionQuestionsBlock({
  block,
  onResult,
}: {
  block: QuestionsBlock;
  onResult?: (question: Question, correct: boolean) => void;
}) {
  // per-question state: selected option + whether it has been checked
  const [selected, setSelected] = React.useState<Record<number, number>>({});
  const [checked, setChecked] = React.useState<Record<number, boolean>>({});

  const correctCount = React.useMemo(
    () => block.questions.filter((q, i) => checked[i] && selected[i] === q.answerIndex).length,
    [block.questions, checked, selected],
  );

  const checkQuestion = (i: number, q: Question) => {
    const pick = selected[i];
    if (pick === undefined) return;
    setChecked((c) => ({ ...c, [i]: true }));
    onResult?.(q, pick === q.answerIndex);
  };

  const resetQuestion = (i: number) => {
    setSelected((s) => {
      const next = { ...s };
      delete next[i];
      return next;
    });
    setChecked((c) => {
      const next = { ...c };
      delete next[i];
      return next;
    });
  };

  const allChecked = block.questions.every((_, i) => checked[i]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionLabel>{block.title ?? 'Comprehension'}</SectionLabel>
        <SealBadge tone={allChecked ? 'jade' : 'outline'} mono>
          {correctCount}/{block.questions.length} correct
        </SealBadge>
      </div>

      <ol className="space-y-3">
        {block.questions.map((q, i) => {
          const isDone = Boolean(checked[i]);
          const picked = selected[i];
          const isAnswer = isDone && picked === q.answerIndex;
          return (
            <li key={i} className="rounded-card border border-hairline bg-surface px-3 py-2.5">
              <div className="flex items-start gap-2">
                <span className="mt-0.5 shrink-0 font-mono text-[11px] text-ink-3">{i + 1}</span>
                <p className="min-w-0 flex-1 text-[14px] font-medium leading-relaxed text-ink">{q.prompt}</p>
                {q.dimension ? (
                  <SealBadge tone="outline" mono>
                    {q.dimension}
                  </SealBadge>
                ) : null}
              </div>

              <div role="radiogroup" aria-label={`Question ${i + 1} options`} className="mt-2 flex flex-col gap-1.5">
                {q.options.map((opt, j) => {
                  const isSelected = picked === j;
                  const showAnswer = isDone && j === q.answerIndex;
                  const showWrong = isDone && isSelected && j !== q.answerIndex;
                  return (
                    <button
                      key={j}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      disabled={isDone}
                      onClick={() => setSelected((s) => ({ ...s, [i]: j }))}
                      className={cn(
                        'state-change sheet-tactile flex min-h-[44px] items-start gap-2 rounded-card border px-3 py-2 text-left text-sm',
                        !isDone &&
                          (isSelected
                            ? 'border-jade bg-jade-soft text-ink'
                            : 'border-hairline bg-surface text-ink-2 hover:border-strong hover:bg-rail'),
                        showAnswer && 'border-jade bg-jade-soft text-ink',
                        showWrong && 'border-cinnabar bg-cinnabar-soft text-ink',
                        isDone && !showAnswer && !showWrong && 'border-hairline bg-surface text-ink-2 opacity-60',
                      )}
                    >
                      <span className="mt-0.5 shrink-0 font-mono text-[11px] text-ink-3">{j + 1}</span>
                      <span className={cn('min-w-0 flex-1', /[\u4e00-\u9fff]/.test(opt) && 'font-hanzi text-[16px]')}>
                        {opt}
                      </span>
                      {showAnswer ? (
                        <Check size={14} className="mt-0.5 shrink-0 text-jade" aria-label="Correct answer" />
                      ) : null}
                      {showWrong ? (
                        <X size={14} className="mt-0.5 shrink-0 text-cinnabar" aria-label="Your pick — incorrect" />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {isDone ? (
                <div
                  role="status"
                  className={cn(
                    'mt-2 rounded-chip border px-2.5 py-1.5',
                    isAnswer ? 'border-jade/40 bg-jade-soft' : 'border-cinnabar/40 bg-cinnabar-soft',
                  )}
                >
                  <p className={cn('text-[12px] font-semibold', isAnswer ? 'text-jade' : 'text-cinnabar')}>
                    {isAnswer ? '✓ Correct' : '✗ Not quite'}
                  </p>
                  <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{q.explanation}</p>
                </div>
              ) : (
                <div className="mt-2 flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    disabled={picked === undefined}
                    onClick={() => checkQuestion(i, q)}
                  >
                    Check
                  </Button>
                </div>
              )}

              {isDone ? (
                <Button variant="ghost" size="xs" className="mt-1.5" onClick={() => resetQuestion(i)}>
                  Try again
                </Button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
