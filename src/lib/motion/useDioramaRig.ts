'use client';

/**
 * useDioramaRig — the ONE shared rAF rig behind all four 2.5D dioramas.
 *
 * Contract (V5.8 §1.1):
 *  - pointer parallax: normalized (-1..1) pointer offset inside the stage,
 *    spring-smoothed with the critically damped solver (no snap, no overshoot)
 *  - gust impulses: every 'hanzi:gust' event injects wind velocity; the gust
 *    magnitude itself decays through an underdamped spring so a single click
 *    produces one natural swell, then settles
 *  - dt clamped to <= 0.05s (tab-background resume can never teleport a rig)
 *  - paused on document.hidden
 *  - frozen (no loop, no transforms) under the master Motion toggle or
 *    prefers-reduced-motion — the diorama then simply renders its static art
 *
 * The consumer supplies `onFrame({ px, py, gust, dt, t })` and drives its own
 * DOM (SVG groups by prefixed id). All loop state lives in refs; React never
 * re-renders from pointer movement.
 */
import * as React from 'react';
import { criticalStep, underdampedStep, type Spring1D } from './springs';
import { motionDisabled, onGust } from './gust';

export type DioramaFrame = {
  /** normalized pointer offset, spring-smoothed, -1..1 */
  px: number;
  py: number;
  /** decaying wind impulse, ~0 at rest, ~strength right after a Gust */
  gust: number;
  /** clamped frame delta seconds (0..0.05) */
  dt: number;
  /** total loop time seconds (for phase-locked sways) */
  t: number;
};

export function useDioramaRig(opts: {
  stageRef: React.RefObject<HTMLElement | null>;
  onFrame: (frame: DioramaFrame) => void;
  /** parallax smoothing frequency (Hz) */
  freqHz?: number;
  /** gust decay frequency (Hz) */
  gustHz?: number;
  gustZeta?: number;
  gustStrength?: number;
}) {
  const {
    stageRef,
    freqHz = 2.4,
    gustHz = 0.55,
    gustZeta = 0.16,
    gustStrength = 1,
  } = opts;

  const onFrameRef = React.useRef(opts.onFrame);
  onFrameRef.current = opts.onFrame;

  React.useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    // ---- static under reduced motion / master Motion toggle ---------------
    if (motionDisabled()) {
      onFrameRef.current({ px: 0, py: 0, gust: 0, dt: 0, t: 0 });
      return;
    }

    let pxS: Spring1D = { pos: 0, vel: 0 };
    let pyS: Spring1D = { pos: 0, vel: 0 };
    let gustS: Spring1D = { pos: 0, vel: 0 };
    let targetX = 0;
    let targetY = 0;
    let raf = 0;
    let last = performance.now();
    let t0 = last;
    let running = true;

    const tick = (now: number) => {
      if (!running) return;
      const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05);
      last = now;
      if (!document.hidden) {
        pxS = criticalStep(pxS, targetX, freqHz, dt);
        pyS = criticalStep(pyS, targetY, freqHz, dt);
        gustS = underdampedStep(gustS, 0, gustHz, gustZeta, dt);
        onFrameRef.current({ px: pxS.pos, py: pyS.pos, gust: gustS.pos, dt, t: (now - t0) / 1000 });
      }
      raf = requestAnimationFrame(tick);
    };

    const onPointer = (e: PointerEvent) => {
      const rect = stage.getBoundingClientRect();
      const x = rect.width > 0 ? ((e.clientX - rect.left) / rect.width) * 2 - 1 : 0;
      const y = rect.height > 0 ? ((e.clientY - rect.top) / rect.height) * 2 - 1 : 0;
      targetX = Math.min(Math.max(x, -1), 1);
      targetY = Math.min(Math.max(y, -1), 1);
    };
    const onLeave = () => {
      targetX = 0;
      targetY = 0;
    };
    // a click on the diorama stage is also a local gust (design-studio parity:
    // "Click any stage to send a wind impulse")
    const onClick = (e: MouseEvent) => {
      if (e.target instanceof Element && e.target.closest('button, a')) return;
      gustS = { pos: gustS.pos, vel: gustS.vel + gustStrength * 2.2 };
    };
    const offGust = onGust((g) => {
      gustS = { pos: gustS.pos, vel: gustS.vel + g.strength * gustStrength * 2.6 };
    });
    const onVis = () => {
      last = performance.now();
    };

    stage.addEventListener('pointermove', onPointer);
    stage.addEventListener('pointerleave', onLeave);
    stage.addEventListener('click', onClick);
    document.addEventListener('visibilitychange', onVis);
    raf = requestAnimationFrame(tick);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      stage.removeEventListener('pointermove', onPointer);
      stage.removeEventListener('pointerleave', onLeave);
      stage.removeEventListener('click', onClick);
      document.removeEventListener('visibilitychange', onVis);
      offGust();
    };
  }, [stageRef, freqHz, gustHz, gustZeta, gustStrength]);
}

/**
 * Depth-plane parallax helper — translate an SVG <g> by (px, py) * depth.
 * data-depth is read from the element's dataset. Returns the depth value.
 */
export function applyDepthParallax(
  groups: { el: SVGGElement; depth: number }[],
  px: number,
  py: number,
  maxShiftX = 10,
  maxShiftY = 6,
): void {
  for (const g of groups) {
    const tx = (px * g.depth * maxShiftX).toFixed(2);
    const ty = (py * g.depth * maxShiftY).toFixed(2);
    g.el.setAttribute('transform', `translate(${tx} ${ty})`);
  }
}
