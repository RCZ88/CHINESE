/**
 * V5.8 motion core — exact closed-form spring solvers ported 1:1 from the
 * design studio (hanzi_lab_v5_8_living_2_5d_design_studio.html) so the
 * dioramas, lanterns, wind-bells and koi pond all share ONE physics contract:
 *
 *  - critically damped: no overshoot (door swing targets, parallax planes)
 *  - underdamped:  natural sway with configurable zeta (lanterns, bells,
 *                   bamboo) — the same solver, just zeta < 1
 *  - dt is clamped to [0, 0.05]s so a background tab that resumes with a
 *    giant frame delta can never teleport a rig across the screen
 *
 * Pure functions only — no DOM, no rAF — so they are unit-testable and can be
 * driven from any loop (canvas world, diorama rig, motif ticker).
 */

/** Clamp a raw frame delta into the safe integration range. */
export function clampDt(dtSec: number): number {
  return Math.min(Math.max(dtSec, 0), 0.05);
}

/**
 * Closed-form critically damped spring step.
 * Returns [nextPos, nextVel] — critically damped: converges with NO overshoot.
 */
export function stepCriticalSpring(
  pos: number,
  vel: number,
  target: number,
  freqHz: number,
  dtSec: number,
): [number, number] {
  const omega = 2 * Math.PI * Math.max(freqHz, 0.05);
  const dt = clampDt(dtSec);
  const y0 = pos - target;
  const term = vel + omega * y0;
  const decay = Math.exp(-omega * dt);
  return [
    target + (y0 + term * dt) * decay,
    (vel - omega * term * dt) * decay,
  ];
}

/**
 * Semi-implicit Euler underdamped spring step (the studio's sway solver).
 * zeta < 1 gives the lively overshoot (palace lanterns, wind-bells, bamboo);
 * zeta >= 1 degenerates gracefully toward the damped case.
 */
export function stepUnderdampedSpring(
  pos: number,
  vel: number,
  target: number,
  freqHz: number,
  zeta: number,
  dtSec: number,
): [number, number] {
  const dt = clampDt(dtSec);
  const omega = 2 * Math.PI * Math.max(freqHz, 0.05);
  const acc = -omega * omega * (pos - target) - 2 * zeta * omega * vel;
  const nextVel = vel + acc * dt;
  return [pos + nextVel * dt, nextVel];
}

/** Spring state bundle used by every rig (position + velocity). */
export type Spring1D = { pos: number; vel: number };

export function criticalStep(s: Spring1D, target: number, freqHz: number, dt: number): Spring1D {
  const [pos, vel] = stepCriticalSpring(s.pos, s.vel, target, freqHz, dt);
  return { pos, vel };
}

export function underdampedStep(s: Spring1D, target: number, freqHz: number, zeta: number, dt: number): Spring1D {
  const [pos, vel] = stepUnderdampedSpring(s.pos, s.vel, target, freqHz, zeta, dt);
  return { pos, vel };
}

/** At-rest predicate: close enough to target to skip writing styles this frame. */
export function settled(s: Spring1D, target: number, epsilon = 0.0004): boolean {
  return Math.abs(s.pos - target) < epsilon && Math.abs(s.vel) < epsilon;
}
