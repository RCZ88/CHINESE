'use client';

/**
 * FormulaStage (WS2) — the elevated STRUCTURE FORMULA stage: large
 * color-coded syntax tiles (`.hl-frame` / `.hl-slotA/B/C` by role) joined by
 * `+` structural markers, a named slot legend when the block ships `slots`,
 * and the linked-focus behavior — hover / tap any tile (or any matching span
 * in the examples below) and every role-matching span in the lesson
 * underlines while the rest dims.
 *
 * Authored `segments` are used verbatim; lessons saved before the
 * structure-first pass get their tiles DETERMINISTICALLY parsed from the
 * formula string (`parseFormula` — brackets become slots, hanzi runs become
 * frames; a parse note says so honestly).
 */
import * as React from 'react';
import { SectionLabel } from '@/components/ui/controls';
import { cn } from '@/lib/utils';
import { parseFormula, parseSegments, type FormulaPiece } from '@/lib/lessons/highlight';
import { useLessonFocus, ROLE_CLASS, spanTooltip } from './LessonFocus';
import type { LessonBlockType, SlotRole } from '@/lib/lessons/schema';

type FormulaBlock = Extract<LessonBlockType, { type: 'word-order-formula' }>;

export function FormulaStage({ block }: { block: FormulaBlock }) {
  const focus = useLessonFocus();
  const activeRole = focus?.activeRole ?? null;
  const authored = Boolean(block.segments?.length);
  const pieces: FormulaPiece[] = React.useMemo(
    () => (block.segments?.length ? parseSegments(block.segments) : parseFormula(block.formula)),
    [block.segments, block.formula],
  );

  return (
    <div className="space-y-2.5">
      <SectionLabel>{block.title}</SectionLabel>

      {/* ---- elevated stage ---- */}
      <div className="frame-double sheet-tactile breathe-sm rounded-card bg-surface">
        <p className="micro-label mb-2.5 text-center text-ink-3">结构公式 · structure formula</p>
        <div className="flex flex-wrap items-center justify-center gap-x-1.5 gap-y-2">
          {pieces.length ? (
            pieces.map((piece, i) => (
              <React.Fragment key={i}>
                {i > 0 ? (
                  <span className="seal-label px-0.5 text-ink-3" aria-hidden>
                    +
                  </span>
                ) : null}
                <FormulaTile piece={piece} activeRole={activeRole} focus={focus} />
              </React.Fragment>
            ))
          ) : (
            // unparseable formula (e.g. plain English) — keep it readable
            <span className="font-mono text-[15px] text-ink">{block.formula}</span>
          )}
        </div>

        {/* ---- named slot legend ---- */}
        {block.slots?.length ? (
          <div className="mt-3 border-t border-hairline pt-2.5">
            <p className="micro-label mb-1.5 text-ink-3">slots 槽</p>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {block.slots.map((slot, i) => (
                <SlotLegendChip key={i} role={slot.role} label={slot.label} activeRole={activeRole} focus={focus} />
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <p className="font-mono text-[11px] leading-relaxed text-ink-3">
        formula: {block.formula}
        {authored ? '' : ' · tiles parsed deterministically from the formula text'}
      </p>
      <p className="text-[14px] leading-[1.65] text-ink-2">{block.explanation}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// tiles / legend chips — all focus-linked
// ---------------------------------------------------------------------------

function FormulaTile({
  piece,
  activeRole,
  focus,
}: {
  piece: FormulaPiece;
  activeRole: SlotRole | null;
  focus: ReturnType<typeof useLessonFocus>;
}) {
  if (piece.kind === 'text') {
    return <span className="px-1 font-mono text-[14px] text-ink-2">{piece.text}</span>;
  }
  const role: SlotRole = piece.kind === 'frame' ? 'frame' : piece.role;
  const label = piece.kind === 'slot' ? piece.label : undefined;
  const matching = activeRole === role;
  return (
    <button
      type="button"
      className={cn(
        'state-change sheet-tactile inline-flex flex-col items-center rounded-card border px-2.5 py-1.5 font-hanzi text-[24px] leading-[1.35] transition-colors',
        'border-hairline hover:border-strong',
        ROLE_CLASS[role],
        matching && 'hl-underline font-semibold border-strong',
        activeRole && !matching && 'hl-dim',
      )}
      aria-pressed={matching ? true : undefined}
      title={spanTooltip(role, label)}
      aria-label={spanTooltip(role, label)}
      onMouseEnter={focus ? () => focus.setActiveRole(role) : undefined}
      onMouseLeave={focus ? () => focus.setActiveRole(null) : undefined}
      onClick={
        focus
          ? () => focus.setActiveRole(focus.activeRole === role ? null : role)
          : undefined
      }
    >
      <span aria-hidden>{piece.text}</span>
      {label ? <span className="seal-label mt-0.5 text-[9px] text-ink-3">{label}</span> : null}
    </button>
  );
}

function SlotLegendChip({
  role,
  label,
  activeRole,
  focus,
}: {
  role: SlotRole;
  label: string;
  activeRole: SlotRole | null;
  focus: ReturnType<typeof useLessonFocus>;
}) {
  const matching = activeRole === role;
  return (
    <button
      type="button"
      className={cn(
        'state-change inline-flex items-center gap-1.5 rounded-chip px-1.5 py-0.5',
        ROLE_CLASS[role],
        'hl-hover',
        matching && 'hl-underline font-semibold',
        activeRole && !matching && 'hl-dim',
      )}
      aria-pressed={matching ? true : undefined}
      title={spanTooltip(role, label)}
      aria-label={spanTooltip(role, label)}
      onMouseEnter={focus ? () => focus.setActiveRole(role) : undefined}
      onMouseLeave={focus ? () => focus.setActiveRole(null) : undefined}
      onClick={focus ? () => focus.setActiveRole(focus.activeRole === role ? null : role) : undefined}
    >
      <span className="font-mono text-[11px]">{role}</span>
      <span className="seal-label text-[10px] text-ink-3">{label}</span>
    </button>
  );
}
