'use client';

/**
 * Universal pinyin toggles (V5.8 §1.2).
 *
 * One zustand store behind BOTH toggle levels:
 *  - master  "All Pinyin: ON/OFF"  — sticky in the lesson/reader header,
 *    defaults from settings.pinyinDefault (persisted on first flip)
 *  - section "Pinyin: ON/OFF"       — independent per-section override in
 *    every lesson section header (passage / grammar / examples / drills)
 *
 * Resolution: effective(sectionId) = sectionOverride ?? master — a section
 * toggle flips ONLY its own visibility; flipping master back on clears the
 * record of section overrides that agree with it (no sticky surprises).
 * Rendering is CSS-driven (.pinyin-hidden / .section-pinyin-off fade <rt>
 * opacity to 0 with no layout shift).
 */
import { create } from 'zustand';

type PinyinStore = {
  master: boolean;
  /** sectionId → explicit visibility override */
  sections: Record<string, boolean>;
  setMaster: (on: boolean) => void;
  toggleMaster: () => void;
  setSection: (sectionId: string, on: boolean) => void;
  toggleSection: (sectionId: string) => boolean;
  /** resolved visibility for a section (section override ?? master) */
  effective: (sectionId: string) => boolean;
  /** reset section overrides (new lesson / leaving the runner) */
  reset: (masterDefault?: boolean) => void;
};

export const usePinyinPrefs = create<PinyinStore>((set, get) => ({
  master: true,
  sections: {},
  setMaster: (on) =>
    set((s) => ({
      master: on,
      // drop section overrides that now agree with master — they are noise
      sections: Object.fromEntries(Object.entries(s.sections).filter(([, v]) => v !== on)),
    })),
  toggleMaster: () => get().setMaster(!get().master),
  setSection: (sectionId, on) =>
    set((s) => {
      const sections = { ...s.sections };
      if (on === s.master) delete sections[sectionId];
      else sections[sectionId] = on;
      return { sections };
    }),
  toggleSection: (sectionId) => {
    const next = !get().effective(sectionId);
    get().setSection(sectionId, next);
    return next;
  },
  effective: (sectionId) => {
    const s = get();
    return s.sections[sectionId] ?? s.master;
  },
  reset: (masterDefault) => set({ sections: {}, master: masterDefault ?? get().master }),
}));
