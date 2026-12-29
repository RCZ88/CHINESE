/**
 * Ceremony store — the ONE trigger API for the Procedural Celebration
 * Ceremony (V5 spec §2.3).
 *
 * Any surface can fire a ceremony without importing the canvas engine:
 *   const { fire } = useCeremony();
 *   fire({ kind: 'lesson-complete', title: '课业圆满 · Lesson Complete' });
 *
 * Kinds (spec): lesson completion, milestone mastery, high calligraphy
 * score (≥ 82/100), and a manual preview from the top bar / dashboard.
 * DragonCeremony.tsx subscribes and runs the 42-segment dragon sweep,
 * silk fireworks and the stone-seal slam; clicking anywhere dismisses.
 */
import { create } from 'zustand';

export type CeremonyKind = 'lesson-complete' | 'milestone-mastery' | 'calligraphy-high' | 'preview';

export type CeremonyPayload = {
  kind: CeremonyKind;
  /** Bilingual plaque title, e.g. 课业圆满 · Lesson Complete */
  title: string;
  /** Optional subtitle shown under the seal stamp. */
  subtitle?: string;
};

type CeremonyState = {
  active: boolean;
  payload: CeremonyPayload | null;
  /** Fire the ceremony (ignored when one is already running). */
  fire: (payload: CeremonyPayload) => void;
  /** Dismiss cleanly (click anywhere / Escape). */
  dismiss: () => void;
};

export const useCeremony = create<CeremonyState>((set, get) => ({
  active: false,
  payload: null,
  fire: (payload) => {
    if (get().active) return;
    set({ active: true, payload });
  },
  dismiss: () => set({ active: false, payload: null }),
}));

/** Imperative helper for non-hook call sites (event handlers in libs). */
export function fireCeremony(payload: CeremonyPayload) {
  useCeremony.getState().fire(payload);
}
