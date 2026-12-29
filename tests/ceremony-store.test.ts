/**
 * Ceremony store contract (V5 spec §2.3) — the fire/dismiss lifecycle that
 * DragonCeremony renders. zustand works in plain node; no jsdom needed.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { fireCeremony, useCeremony } from '@/lib/motion/ceremony';

const FIRST = {
  kind: 'lesson-complete' as const,
  title: '课业圆满 · Lesson Complete',
  subtitle: '第一课 · First lesson sealed',
};

const SECOND = {
  kind: 'milestone-mastery' as const,
  title: '境界突破 · Milestone Reached',
};

describe('ceremony store', () => {
  beforeEach(() => {
    useCeremony.setState({ active: false, payload: null });
  });

  it('starts inactive with no payload', () => {
    const s = useCeremony.getState();
    expect(s.active).toBe(false);
    expect(s.payload).toBeNull();
  });

  it('fire() sets active and stores the payload', () => {
    useCeremony.getState().fire(FIRST);
    const s = useCeremony.getState();
    expect(s.active).toBe(true);
    expect(s.payload).toEqual(FIRST);
  });

  it('fire() while active is ignored — payload unchanged', () => {
    useCeremony.getState().fire(FIRST);
    useCeremony.getState().fire(SECOND);
    const s = useCeremony.getState();
    expect(s.active).toBe(true);
    expect(s.payload).toEqual(FIRST);
    expect(s.payload?.title).not.toBe(SECOND.title);
  });

  it('fireCeremony() imperative helper activates the store', () => {
    fireCeremony(SECOND);
    const s = useCeremony.getState();
    expect(s.active).toBe(true);
    expect(s.payload).toEqual(SECOND);
  });

  it('dismiss() resets active and payload', () => {
    fireCeremony(FIRST);
    useCeremony.getState().dismiss();
    const s = useCeremony.getState();
    expect(s.active).toBe(false);
    expect(s.payload).toBeNull();
  });

  it('a new fire after dismiss replaces the payload', () => {
    useCeremony.getState().fire(FIRST);
    useCeremony.getState().dismiss();
    useCeremony.getState().fire(SECOND);
    const s = useCeremony.getState();
    expect(s.active).toBe(true);
    expect(s.payload).toEqual(SECOND);
  });
});
