'use client';

/**
 * LessonFocus — the shared focus context for INTERACTIVE LINKED HIGHLIGHTING
 * (WS2). One active SlotRole per lesson: hovering / tapping a formula tile,
 * slot-legend chip, or a colored span in any example sets it; leaving resets.
 * Every role-matching span in every example / dialogue below then
 * intensifies (`.hl-underline`) while non-matching text dims (`.hl-dim`).
 *
 * Blocks render fine WITHOUT a provider (static, hover-only-tooltips mode) —
 * tests and standalone previews rely on that.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { sliceBySpans } from '@/lib/lessons/highlight';
import type { SlotRole } from '@/lib/lessons/schema';

// ---------------------------------------------------------------------------
// Context
// ---------------------------------------------------------------------------

export type LessonFocusValue = {
  activeRole: SlotRole | null;
  setActiveRole: (role: SlotRole | null) => void;
};

const LessonFocusContext = React.createContext<LessonFocusValue | null>(null);

export function LessonFocusProvider({ value, children }: { value: LessonFocusValue; children: React.ReactNode }) {
  return <LessonFocusContext.Provider value={value}>{children}</LessonFocusContext.Provider>;
}

/** null when no provider is mounted — callers degrade to static rendering. */
export function useLessonFocus(): LessonFocusValue | null {
  return React.useContext(LessonFocusContext);
}

// ---------------------------------------------------------------------------
// Role constants (class contract → globals.css)
// ---------------------------------------------------------------------------

export const ROLE_CLASS: Record<SlotRole, string> = {
  frame: 'hl-frame',
  slotA: 'hl-slotA',
  slotB: 'hl-slotB',
  slotC: 'hl-slotC',
};

export const ROLE_LABEL: Record<SlotRole, string> = {
  frame: 'frame 框',
  slotA: 'slot A 槽一',
  slotB: 'slot B 槽二',
  slotC: 'slot C 槽三',
};

export function spanTooltip(role: SlotRole, label?: string): string {
  return label ? `${label} · ${ROLE_LABEL[role]}` : ROLE_LABEL[role];
}

// ---------------------------------------------------------------------------
// RoleSpanText — one line of text cut into role-colored chips
// ---------------------------------------------------------------------------

/**
 * Renders a string + (optional) spans as color-coded chips. When a role is
 * active in the lesson: matching chips underline+bold, everything else dims.
 * Each chip is hover/tap linked back into the shared focus (and to the
 * formula stage tiles in return).
 */
export function RoleSpanText({
  text,
  spans,
  className,
  spanClassName,
}: {
  text: string;
  spans?: readonly { start: number; end: number; role: SlotRole; label?: string }[] | null;
  className?: string;
  spanClassName?: string;
}) {
  const focus = useLessonFocus();
  const activeRole = focus?.activeRole ?? null;
  const pieces = sliceBySpans(text, spans);

  return (
    <span className={className}>
      {pieces.map((p, i) => {
        if (!p.role) {
          return (
            <span key={i} className={cn(activeRole && 'hl-dim')}>
              {p.text}
            </span>
          );
        }
        const matching = activeRole === p.role;
        return (
          <span
            key={i}
            className={cn(ROLE_CLASS[p.role], 'hl-hover', spanClassName, matching && 'hl-underline font-semibold', activeRole && !matching && 'hl-dim')}
            title={spanTooltip(p.role, p.label)}
            aria-label={spanTooltip(p.role, p.label)}
            onMouseEnter={focus ? () => focus.setActiveRole(p.role!) : undefined}
            onMouseLeave={focus ? () => focus.setActiveRole(null) : undefined}
            onClick={
              focus
                ? (e) => {
                    e.stopPropagation();
                    focus.setActiveRole(focus.activeRole === p.role ? null : p.role!);
                  }
                : undefined
            }
          >
            {p.text}
          </span>
        );
      })}
    </span>
  );
}
