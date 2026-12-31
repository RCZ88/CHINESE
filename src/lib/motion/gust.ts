'use client';

/**
 * Gust bus — a tiny window-event wind impulse channel shared by every living
 * surface (koi pond ripples, diorama doors/lanterns/bells, bamboo, petals).
 *
 * `triggerGust(strength)` dispatches 'hanzi:gust'; rigs subscribe with
 * `onGust(cb)` and kick their springs with the impulse. Pure scheduling —
 * no React state, so a gust costs one event, zero re-renders.
 */

export type GustEvent = { strength: number; at: number };

const GUST_EVENT = 'hanzi:gust';

export function triggerGust(strength = 1): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<GustEvent>(GUST_EVENT, { detail: { strength, at: Date.now() } }));
}

export function onGust(cb: (g: GustEvent) => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handler = (e: Event) => cb((e as CustomEvent<GustEvent>).detail);
  window.addEventListener(GUST_EVENT, handler as EventListener);
  return () => window.removeEventListener(GUST_EVENT, handler as EventListener);
}

/**
 * Global motion gate — ONE predicate every animated surface checks before
 * running its loop: the master Motion toggle (html[data-motion="off"|"reduced"]
 * — both the V5.7 ChromeProvider and the V5.8 wiring values) OR the OS-level
 * prefers-reduced-motion both freeze to a static frame.
 */
export function motionDisabled(): boolean {
  if (typeof document === 'undefined') return true;
  const m = document.documentElement.dataset.motion;
  if (m === 'off' || m === 'reduced') return true;
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
