'use client';

/**
 * LessonHero (WS2) — the lesson masthead: a lacquer ribbon with the
 * `.page-display` title, a bilingual micro-label, the lesson's structure
 * tags, a color-coded PATTERN PREVIEW pill (the first structure formula,
 * compressed — e.g. `对 [A] 来说` with role-colored pieces), a deterministic
 * estimated-time chip (documented formula below), the mastery status derived
 * from lessonProgress (completed + recorded score — never faked), and the
 * "Save all key structures to Notes" bulk action (handler provided by the
 * runner; hidden when the lesson has no structures — no dead buttons).
 */
import * as React from 'react';
import { Clock, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { parseFormula, parseSegments, type FormulaPiece } from '@/lib/lessons/highlight';
import { useLessonFocus, ROLE_CLASS, spanTooltip } from './LessonFocus';
import type { Lesson, LessonBlockType, SlotRole } from '@/lib/lessons/schema';

type FormulaBlock = Extract<LessonBlockType, { type: 'word-order-formula' }>;

/**
 * Estimated study time — DETERMINISTIC formula (documented contract):
 *   minutes ≈ max(3, nonExerciseBlocks × 1 + exercises × 2)
 * reading/rule blocks cost a minute, exercises cost two.
 */
export function estimatedMinutes(blocks: readonly LessonBlockType[]): number {
  const exercises = blocks.filter((b) => b.type === 'exercise').length;
  return Math.max(3, (blocks.length - exercises) * 1 + exercises * 2);
}

/** The first structure formula of the lesson (block order), parsed to pieces. */
export function firstFormulaPieces(lesson: Lesson): FormulaPiece[] | null {
  const block = lesson.blocks.find((b): b is FormulaBlock => b.type === 'word-order-formula');
  if (!block) return null;
  const pieces = block.segments?.length ? parseSegments(block.segments) : parseFormula(block.formula);
  return pieces.length ? pieces : null;
}

export function LessonHero({
  lesson,
  completed,
  correctCount,
  exercisesTotal,
  onSaveAll,
}: {
  lesson: Lesson;
  completed: boolean;
  correctCount: number;
  exercisesTotal: number;
  onSaveAll?: () => void;
}) {
  const focus = useLessonFocus();
  const activeRole = focus?.activeRole ?? null;
  const pieces = React.useMemo(() => firstFormulaPieces(lesson), [lesson]);
  const est = estimatedMinutes(lesson.blocks);
  // structure tags — block types in first-appearance order
  const tags = React.useMemo(() => {
    const seen = new Set<string>();
    for (const b of lesson.blocks) seen.add(b.type);
    return [...seen];
  }, [lesson]);

  return (
    <section className="lacquer sheet-tactile breathe-sm rounded-card" aria-label="Lesson overview">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="micro-label opacity-70">课程 · lesson</p>
          <h1 className="page-display mt-1 text-lacquer-ink">{lesson.title}</h1>
          {lesson.subtitle ? (
            <p className="mt-1.5 text-[13px] leading-relaxed opacity-80 text-lacquer-ink">{lesson.subtitle}</p>
          ) : null}
        </div>
        {lesson.targetVocab.length ? (
          <span className="hanzi-focal shrink-0 select-none opacity-90" aria-hidden>
            {[...lesson.targetVocab[0].word][0]}
          </span>
        ) : null}
      </div>

      <div className="divider-classical my-3" aria-hidden />

      <div className="flex flex-wrap items-center gap-1.5">
        {/* structure tags */}
        {tags.map((t) => (
          <span key={t} className="micro-label rounded-chip border border-lacquer-ink/20 px-1.5 py-0.5 text-lacquer-ink/70">
            {t}
          </span>
        ))}

        {/* color-coded pattern preview pill */}
        {pieces ? (
          <span className="inline-flex flex-wrap items-center gap-1 rounded-chip border border-lacquer-ink/25 px-2 py-1">
            <span className="micro-label text-lacquer-ink/60">pattern</span>
            {pieces.map((piece, i) => {
              if (piece.kind === 'text') {
                return (
                  <span key={i} className="font-mono text-[12px] text-lacquer-ink/80">
                    {piece.text}
                  </span>
                );
              }
              const role: SlotRole = piece.kind === 'frame' ? 'frame' : piece.role;
              const matching = activeRole === role;
              return (
                <span
                  key={i}
                  className={cn(ROLE_CLASS[role], 'hl-hover', matching && 'hl-underline font-semibold', activeRole && !matching && 'hl-dim')}
                  title={spanTooltip(role, piece.kind === 'slot' ? piece.label : undefined)}
                  onMouseEnter={focus ? () => focus.setActiveRole(role) : undefined}
                  onMouseLeave={focus ? () => focus.setActiveRole(null) : undefined}
                >
                  {piece.text}
                </span>
              );
            })}
          </span>
        ) : null}

        {/* deterministic estimated time */}
        <span
          className="inline-flex items-center gap-1 rounded-chip border border-lacquer-ink/20 px-1.5 py-0.5 text-[11px] text-lacquer-ink/80"
          title="Estimated study time — reading blocks ≈ 1 min, exercises ≈ 2 min (deterministic from block count)"
        >
          <Clock size={11} /> ~{est} min
        </span>

        {/* mastery status from lessonProgress — completed + recorded score only */}
        {completed ? (
          <span
            className="inline-flex items-center gap-1 rounded-chip border border-jade/40 bg-jade-soft px-1.5 py-0.5 text-[11px] text-jade"
            title="lessonProgress.completed + recorded exercise results"
          >
            ✓ completed{exercisesTotal > 0 ? ` · ${correctCount}/${exercisesTotal}` : ''}
          </span>
        ) : null}
      </div>

      {onSaveAll ? (
        <div className="mt-2.5">
          <Button variant="outline" size="sm" onClick={onSaveAll} title="Create a new note holding every formula and contrast structure from this lesson">
            <Save size={13} /> Save all key structures to Notes
          </Button>
        </div>
      ) : null}
    </section>
  );
}
