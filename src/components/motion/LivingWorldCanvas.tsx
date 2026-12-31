'use client';

/**
 * LivingWorldCanvas — V5 §2.1 procedural living-world engine.
 *
 * Contract (AppShell mounts exactly ONE instance):
 *   - renders <canvas id="living-world-canvas"> fixed behind the app shell
 *     (zIndex 1, pointer-events none on the canvas itself); all interaction
 *     is document-level so the app shell never needs pointer plumbing.
 *   - v1: nothing is rendered at all (the html[data-variant='v1'] CSS hiding
 *     in globals.css stays compatible with any external mount).
 *   - v2: ONE static ink-wash frame (mountains + bamboo + koi mid-pose) at
 *     12% opacity — inline opacity agrees with the html[data-variant='v2']
 *     CSS rule; the rAF loop is NEVER scheduled (repaint only on resize or
 *     theme flip).
 *   - v3: full delta-time rAF loop — 3-layer parallax Karst mountains,
 *     spring-physics bamboo groves, articulated steering koi + concentric
 *     click ripples that scatter them, gliding cranes, lantern embers /
 *     ginkgo petals, 3-tier focus-calibrated dimming.
 *   - Pauses with ZERO cpu when document.hidden or reducedMotion (the last
 *     painted frame stays on the canvas; rAF cancelled).
 *   - Palette recomputed when html[data-theme] flips (MutationObserver, data-
 *     theme only) so Day 宣纸 / Night 漆夜 polarity repaints even while paused.
 *
 * All browser APIs live inside the effect — the module is import-safe on the
 * server. Entity state persists in a ref across pause/resume so unpausing
 * continues the world instead of resetting it.
 */
import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { useChrome } from '@/components/shell/ChromeProvider';

export type WorldTier = 1 | 2 | 3;

/** Tier 1 Atmospheric (atlas, dashboard) · Tier 2 Curated Craft (learn,
 *  dictionary, reader, AI bridge) · Tier 3 Serene Focus (review, handwriting,
 *  locked exam). */
export function worldTierForPathname(pathname: string | null): WorldTier {
  const p = pathname ?? '';
  if (p.startsWith('/review') || p.startsWith('/handwriting') || p.startsWith('/exams/run')) return 3;
  if (p.startsWith('/learn') || p.startsWith('/dictionary') || p.startsWith('/reader') || p.startsWith('/bridge')) return 2;
  return 1;
}

/* ============================== palette =================================== */

type WorldPalette = {
  night: boolean;
  /** far / mid / near karst silhouette fills + alphas */
  layers: readonly [string, string, string];
  layerAlpha: readonly [number, number, number];
  /** middle stop of the valley mist gradient */
  mist: string;
  bamboo: string;
  crane: string;
  koiVermilion: string;
  koiGold: string;
  koiSumi: string;
  /** 'r,g,b' triplet — ripple rings compose rgba(r,g,b,a) per frame */
  ripple: string;
  ember: string;
  petal: string;
};

/** Day 宣纸素笺 — ink-wash jade/indigo on warm stone paper. */
const DAY: WorldPalette = {
  night: false,
  layers: ['#3A5472', '#3D6B5F', '#2E6B5B'],
  layerAlpha: [0.08, 0.1, 0.12],
  mist: 'rgba(253, 251, 247, 0.36)',
  bamboo: 'rgba(46, 107, 91, 0.2)',
  crane: 'rgba(26, 29, 33, 0.3)',
  koiVermilion: 'rgba(168, 50, 45, 0.38)',
  koiGold: 'rgba(166, 124, 50, 0.42)',
  koiSumi: 'rgba(26, 29, 33, 0.25)',
  ripple: '46,107,91',
  ember: 'rgba(226, 179, 90, 0.4)',
  petal: 'rgba(176, 120, 44, 0.34)',
};

/** Night 漆夜华灯 — sumi silhouettes under lantern gold. */
const NIGHT: WorldPalette = {
  night: true,
  layers: ['#2B2220', '#1E1817', '#171312'],
  layerAlpha: [0.26, 0.36, 0.44],
  mist: 'rgba(198, 151, 66, 0.05)',
  bamboo: 'rgba(207, 188, 162, 0.2)',
  crane: 'rgba(242, 234, 224, 0.3)',
  koiVermilion: 'rgba(201, 70, 62, 0.5)',
  koiGold: 'rgba(198, 151, 66, 0.45)',
  koiSumi: 'rgba(242, 234, 224, 0.28)',
  ripple: '198,151,66',
  ember: 'rgba(226, 179, 90, 0.4)',
  petal: 'rgba(176, 120, 44, 0.34)',
};

/** Theme polarity from html[data-theme] (ThemeProvider paints it; the .dark
 *  class mirror is the fallback when the attribute is missing). */
function readPalette(): WorldPalette {
  const root = document.documentElement;
  const theme = root.getAttribute('data-theme');
  const night = theme === 'night' || (theme === null && root.classList.contains('dark'));
  return night ? NIGHT : DAY;
}

/* ============================== entities ================================== */

type KoiColor = 'vermilion' | 'gold' | 'sumi';
type Koi = { x: number; y: number; vx: number; vy: number; phase: number; size: number; color: KoiColor };
type Crane = { x: number; y: number; vx: number; phase: number; scale: number };
type Mote = { x: number; y: number; vx: number; vy: number; r: number; phase: number };
type Ripple = { x: number; y: number; r: number; a: number };
type BambooNode = { x: number; y: number; vx: number; restX: number };
type Stalk = { dir: 1 | -1; phase: number; leafFrom: number; nodes: BambooNode[] };

type WorldState = {
  time: number;
  /** raw pointer target (normalized 0..1) and smoothed value for parallax */
  mouseT: { x: number; y: number };
  mouseS: { x: number; y: number };
  /** raw + smoothed normalized scroll depth */
  scrollT: number;
  scrollS: number;
  kois: Koi[];
  cranes: Crane[];
  motes: Mote[];
  ripples: Ripple[];
};

const MOTE_CAP = 26;
const RIPPLE_CAP = 36;
const KOI_SPINE = 10;
const POND_TOP = 0.74;
const POND_BOTTOM = 0.965;

function createWorldState(): WorldState {
  const kois: Koi[] = [
    { x: 0.22, y: 0.88, vx: 0.03, vy: 0.003, phase: 0.0, size: 0.95, color: 'vermilion' },
    { x: 0.68, y: 0.91, vx: -0.026, vy: -0.003, phase: 2.2, size: 0.88, color: 'sumi' },
    { x: 0.48, y: 0.85, vx: 0.024, vy: 0.004, phase: 4.1, size: 0.82, color: 'gold' },
    { x: 0.84, y: 0.87, vx: -0.022, vy: -0.002, phase: 1.1, size: 0.7, color: 'vermilion' },
    { x: 0.33, y: 0.93, vx: 0.028, vy: 0.002, phase: 3.3, size: 0.78, color: 'gold' },
    { x: 0.58, y: 0.95, vx: -0.025, vy: 0.003, phase: 5.2, size: 0.72, color: 'sumi' },
  ];
  const cranes: Crane[] = [
    { x: 0.14, y: 0.16, vx: 0.01, phase: 0.0, scale: 0.85 },
    { x: 0.38, y: 0.2, vx: 0.008, phase: 1.5, scale: 0.66 },
    { x: 0.74, y: 0.12, vx: 0.009, phase: 3.1, scale: 0.72 },
  ];
  const motes: Mote[] = Array.from({ length: MOTE_CAP }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1.2 + Math.random() * 2.0,
    vy: 0.008 + Math.random() * 0.016,
    vx: (Math.random() - 0.5) * 0.011,
    phase: Math.random() * Math.PI * 2,
  }));
  return {
    time: 0,
    mouseT: { x: 0.5, y: 0.5 },
    mouseS: { x: 0.5, y: 0.5 },
    scrollT: 0,
    scrollS: 0,
    kois,
    cranes,
    motes,
    ripples: [],
  };
}

/** Bamboo segment count per stalk (fixed-length node chains, allocated once). */
const BAMBOO_SEGS = 7;

function buildStalks(w: number, h: number): Stalk[] {
  const defs = [
    { side: 'l' as const, inset: 14, height: 0.74, phase: 0.0, leafFrom: 3 },
    { side: 'l' as const, inset: 38, height: 0.58, phase: 1.7, leafFrom: 4 },
    { side: 'r' as const, inset: 14, height: 0.7, phase: 2.9, leafFrom: 3 },
    { side: 'r' as const, inset: 40, height: 0.52, phase: 4.4, leafFrom: 4 },
  ];
  return defs.map((d) => {
    const baseX = d.side === 'l' ? d.inset : Math.max(8, w - d.inset);
    const segH = (h * d.height) / BAMBOO_SEGS;
    const nodes: BambooNode[] = [];
    for (let i = 0; i <= BAMBOO_SEGS; i++) {
      nodes.push({ x: baseX, y: h + 12 - i * segH, vx: 0, restX: baseX });
    }
    return { dir: d.side === 'l' ? 1 : -1, phase: d.phase, leafFrom: d.leafFrom, nodes };
  });
}

/* ============================== component ================================ */

export function LivingWorldCanvas() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef<WorldState | null>(null);
  const pathname = usePathname();
  const { variant, reducedMotion } = useChrome();
  const tier = worldTierForPathname(pathname);

  useEffect(() => {
    const canvas = canvasRef.current;
    // v1 renders nothing; reducedMotion keeps the last frame at zero CPU.
    if (!canvas || variant === 'v1' || reducedMotion) return;
    const ctx0 = canvas.getContext('2d');
    if (!ctx0) return;
    const ctx: CanvasRenderingContext2D = ctx0;

    const isV3 = variant === 'v3';
    const st = stateRef.current ?? (stateRef.current = createWorldState());
    const { kois, cranes, motes, ripples } = st;

    let W = 0;
    let H = 0;
    let palette = readPalette();
    let stalks: Stalk[] = [];
    let raf = 0;
    let lastNow = 0;

    /* ---------------------------- simulation ------------------------------ */

    function updateBamboo(dt: number) {
      const t = st.time;
      const cursorX = st.mouseS.x * W;
      const cursorY = st.mouseS.y * H;
      const kSpring = 8; // spring stiffness toward the vertical rest line
      const damping = 2.2; // underdamped — organic residual sway
      for (let s = 0; s < stalks.length; s++) {
        const stalk = stalks[s];
        const n = stalk.nodes;
        for (let i = 1; i < n.length; i++) {
          const node = n[i];
          const hFrac = i / (n.length - 1); // sway grows toward the crown
          // base breeze + slow gust envelope
          const gust = 0.55 + 0.45 * Math.sin(t * 0.23 + stalk.phase * 0.7);
          const breeze =
            (Math.sin(t * 0.9 + stalk.phase + i * 0.35) * 6 + Math.sin(t * 2.1 + i * 0.8) * 2.2) *
            gust * (0.35 + hFrac);
          let ax = breeze - kSpring * (node.x - node.restX) - damping * node.vx;
          // cursor-proximity sway — push away from the pointer
          const dx = node.x - cursorX;
          const dy = node.y - cursorY;
          const d2 = dx * dx + dy * dy;
          if (d2 < 14400 && d2 > 1) {
            const d = Math.sqrt(d2);
            ax += (dx >= 0 ? 1 : -1) * (1 - d / 120) * 200 * hFrac;
          }
          node.vx += ax * dt;
          node.x += node.vx * dt;
        }
      }
    }

    function updateKoi(dt: number) {
      const decay = Math.pow(0.992, dt * 60);
      const minS = 0.022;
      const maxS = 0.16;
      for (let i = 0; i < kois.length; i++) {
        const k = kois[i];
        // gentle wander steering
        k.vx += Math.cos(st.time * 0.5 + k.phase) * 0.006 * dt;
        k.vy += Math.sin(st.time * 0.6 + k.phase * 1.3) * 0.008 * dt;
        // soft steering back into the pond band
        if (k.y > POND_BOTTOM - 0.05) k.vy -= 0.05 * dt;
        if (k.y < POND_TOP + 0.05) k.vy += 0.05 * dt;
        k.vx *= decay;
        k.vy *= decay;
        // speed clamp — keeps idle drift slow, ripple darts fast
        const sp = Math.hypot(k.vx, k.vy);
        if (sp < 1e-6) {
          k.vx = minS;
          k.vy = 0;
        } else if (sp < minS) {
          k.vx *= minS / sp;
          k.vy *= minS / sp;
        } else if (sp > maxS) {
          k.vx *= maxS / sp;
          k.vy *= maxS / sp;
        }
        k.x += k.vx * dt;
        k.y += k.vy * dt;
        if (k.x > 1.06) k.x = -0.06;
        if (k.x < -0.06) k.x = 1.06;
        if (k.y > POND_BOTTOM) {
          k.y = POND_BOTTOM;
          if (k.vy > 0) k.vy = -k.vy;
        }
        if (k.y < POND_TOP) {
          k.y = POND_TOP;
          if (k.vy < 0) k.vy = -k.vy;
        }
      }
    }

    function updateRipples(dt: number) {
      const fade = Math.pow(0.965, dt * 60);
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += 90 * dt;
        rp.a *= fade;
        if (rp.a < 0.02) ripples.splice(i, 1);
      }
    }

    function updateMotes(dt: number) {
      const night = palette.night;
      for (let i = 0; i < motes.length; i++) {
        const p = motes[i];
        // sinusoidal turbulence on x, buoyant rise (night) or fall (day)
        p.x += (p.vx + Math.sin(st.time * 0.9 + p.phase) * 0.011) * dt;
        p.y += (night ? -p.vy : p.vy) * dt;
        if (p.y < -0.04) p.y = 1.04;
        if (p.y > 1.04) p.y = -0.04;
        if (p.x < -0.04) p.x = 1.04;
        if (p.x > 1.04) p.x = -0.04;
      }
    }

    function update(dt: number) {
      st.time += dt;
      updateBamboo(dt);
      updateKoi(dt);
      updateRipples(dt);
      updateMotes(dt);
      for (let i = 0; i < cranes.length; i++) {
        const c = cranes[i];
        c.x += c.vx * dt;
        if (c.x > 1.12) c.x = -0.12;
      }
    }

    /* ------------------------------ painting ------------------------------ */

    function drawMountainLayer(
      baseY: number,
      amp: number,
      freq: number,
      parallax: number,
      alpha: number,
      color: string,
    ) {
      const shiftX = ((st.mouseS.x - 0.5) * 28 + st.scrollS * 46) * parallax;
      const shiftY = st.scrollS * 18 * parallax;
      ctx.beginPath();
      ctx.moveTo(0, H + 4);
      for (let x = 0; x <= W + 24; x += 24) {
        const nx = (x + shiftX) * freq;
        const y =
          baseY -
          shiftY -
          Math.sin(nx) * amp -
          Math.sin(nx * 2.2 + 1) * (amp * 0.4) -
          Math.cos(nx * 0.5) * (amp * 0.25);
        ctx.lineTo(x, y);
      }
      ctx.lineTo(W, H + 4);
      ctx.closePath();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    function drawMist() {
      const g = ctx.createLinearGradient(0, H * 0.52, 0, H * 0.86);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.5, palette.mist);
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, H * 0.52, W, H * 0.34);
    }

    function drawCranes() {
      ctx.strokeStyle = palette.crane;
      ctx.lineCap = 'round';
      for (let i = 0; i < cranes.length; i++) {
        const c = cranes[i];
        const x = c.x * W;
        const y = c.y * H + Math.sin(st.time + c.phase) * 7;
        const flap = Math.sin(st.time * 4.2 + c.phase) * 9 * c.scale;
        ctx.save();
        ctx.translate(x, y);
        // gliding wings
        ctx.lineWidth = 1.5 * c.scale;
        ctx.beginPath();
        ctx.moveTo(-12 * c.scale, flap);
        ctx.quadraticCurveTo(-3 * c.scale, -5 * c.scale, 0, 0);
        ctx.quadraticCurveTo(5 * c.scale, -5 * c.scale, 12 * c.scale, flap * 0.8);
        ctx.stroke();
        // neck + beak
        ctx.lineWidth = 1.1 * c.scale;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(7 * c.scale, -4 * c.scale);
        ctx.lineTo(12 * c.scale, -3.2 * c.scale);
        ctx.stroke();
        ctx.restore();
      }
    }

    function drawBamboo() {
      ctx.lineCap = 'round';
      ctx.strokeStyle = palette.bamboo;
      ctx.fillStyle = palette.bamboo;
      for (let s = 0; s < stalks.length; s++) {
        const stalk = stalks[s];
        const n = stalk.nodes;
        for (let i = 1; i < n.length; i++) {
          const from = n[i - 1];
          const to = n[i];
          const wSeg = Math.max(1.2, 4.4 * (1 - (i - 1) * 0.09));
          ctx.beginPath();
          ctx.moveTo(from.x, from.y);
          ctx.lineTo(to.x, to.y);
          ctx.lineWidth = wSeg;
          ctx.stroke();
          if (i < n.length - 1) {
            ctx.beginPath();
            ctx.arc(to.x, to.y, Math.max(1.4, wSeg * 0.62), 0, Math.PI * 2);
            ctx.fill();
          }
        }
        // tapered calligraphic leaves on the upper joints
        for (let i = stalk.leafFrom; i < n.length; i++) {
          const node = n[i];
          const ang =
            (stalk.dir > 0 ? -0.4 : Math.PI + 0.4) + Math.sin(st.time * 2 + i + stalk.phase) * 0.12;
          ctx.save();
          ctx.translate(node.x, node.y);
          ctx.rotate(ang);
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.quadraticCurveTo(13, -5, 27, -0.5);
          ctx.quadraticCurveTo(13, 4.5, 0, 0);
          ctx.fill();
          ctx.restore();
        }
      }
    }

    function drawKoi() {
      // A TRUE koi silhouette: an undulating fish body (nose → shoulder →
      // tail base) drawn as ONE smooth closed outline over a travelling-wave
      // spine, with a forked flowing tail, fluttering pectoral fins, a dorsal
      // fin, kohaku patches clipped to the body, and an eye. Never a chain of
      // beads — each joint only STEERS the spine it belongs to.
      for (let i = 0; i < kois.length; i++) {
        const k = kois[i];
        const cx = k.x * W;
        const cy = k.y * H;
        const ang = Math.atan2(k.vy * H, k.vx * W);
        const s = k.size * 1.3;
        const night = palette.night;
        const patch =
          k.color === 'vermilion'
            ? palette.koiVermilion
            : k.color === 'gold'
              ? palette.koiGold
              : palette.koiSumi;
        // platinum-white koi body that reads on both polarities
        const body = night ? 'rgba(244, 238, 226, 0.9)' : 'rgba(250, 247, 240, 0.86)';
        const ink = night ? 'rgba(18, 16, 15, 0.5)' : 'rgba(26, 29, 33, 0.38)';

        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(ang);
        if (night) {
          // the VLM audit asked for a soft lantern glow so night koi stay visible
          ctx.shadowColor = 'rgba(226, 179, 90, 0.3)';
          ctx.shadowBlur = 9 * s;
        }

        // ---- undulating spine (t = 0 head → 1 tail base) --------------------
        const N = 6;
        const spine: { x: number; y: number }[] = [];
        for (let j = 0; j <= N; j++) {
          const t = j / N;
          const x = (9 - 26 * t) * s;
          const y = Math.sin(st.time * 6 + k.phase - t * 2.6) * 3.4 * s * t * t;
          spine.push({ x, y });
        }
        // body half-width profile — nose 2.8s → shoulder 6.6s → tail base 0.8s
        const hw = (t: number) => {
          if (t < 0.3) return s * (2.8 + 3.8 * Math.sin((t / 0.3) * Math.PI * 0.5));
          const c = Math.cos(((t - 0.3) / 0.7) * Math.PI * 0.5);
          return s * (6.6 * Math.pow(c, 1.6) + 0.8);
        };
        // smooth outline samples (top edge → nose → bottom edge)
        const SAMPLES = 26;
        const outline: { x: number; y: number }[] = [];
        const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
        const spineAt = (t: number) => {
          const f = t * N;
          const j = Math.min(N - 1, Math.floor(f));
          const u = f - j;
          return { x: lerp(spine[j].x, spine[j + 1].x, u), y: lerp(spine[j].y, spine[j + 1].y, u) };
        };
        for (let i2 = 0; i2 <= SAMPLES; i2++) {
          const t = i2 / SAMPLES;
          const pnt = spineAt(t);
          outline.push({ x: pnt.x, y: pnt.y - hw(t) });
        }
        for (let i2 = SAMPLES; i2 >= 0; i2--) {
          const t = i2 / SAMPLES;
          const pnt = spineAt(t);
          outline.push({ x: pnt.x, y: pnt.y + hw(t) });
        }

        // ---- forked flowing tail --------------------------------------------
        const tail = spine[N];
        const wag = Math.sin(st.time * 6 + k.phase - 3.0);
        const tailLobe = (dir: number) => {
          ctx.beginPath();
          ctx.moveTo(tail.x + 1.5 * s, tail.y);
          ctx.quadraticCurveTo(
            tail.x - 8 * s,
            tail.y + wag * 2.0 * s + dir * 1.4 * s,
            tail.x - 15 * s,
            tail.y + wag * 3.4 * s + dir * 5.2 * s,
          );
          ctx.quadraticCurveTo(
            tail.x - 7.5 * s,
            tail.y + wag * 1.0 * s + dir * 0.4 * s,
            tail.x + 1.5 * s,
            tail.y + dir * 0.2 * s,
          );
          ctx.closePath();
          ctx.fill();
        };
        ctx.fillStyle = night ? 'rgba(238, 230, 214, 0.8)' : 'rgba(246, 242, 232, 0.75)';
        tailLobe(1);
        tailLobe(-1);

        // ---- body: one smooth closed path -----------------------------------
        const bodyPath = new Path2D();
        bodyPath.moveTo(outline[0].x, outline[0].y);
        for (let i2 = 1; i2 < outline.length; i2++) bodyPath.lineTo(outline[i2].x, outline[i2].y);
        bodyPath.closePath();
        ctx.fillStyle = body;
        ctx.fill(bodyPath);

        // kohaku patches clipped inside the body
        ctx.save();
        ctx.clip(bodyPath);
        const p1 = spineAt(0.18);
        const p2 = spineAt(0.5);
        ctx.fillStyle = patch;
        ctx.beginPath();
        ctx.ellipse(p1.x + 1.2 * s, p1.y - 1.0 * s, 5.2 * s, 3.6 * s, -0.28, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.ellipse(p2.x, p2.y + 2.2 * s, 3.4 * s, 2.4 * s, 0.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        // calligraphic ink outline — the hand-drawn hairline
        ctx.strokeStyle = ink;
        ctx.lineWidth = 0.9 * s;
        ctx.stroke(bodyPath);

        // ---- fins -------------------------------------------------------------
        const fin = Math.sin(st.time * 5 + k.phase) * 0.35;
        // pectorals (behind the head, fluttering)
        const ph = spineAt(0.12);
        ctx.strokeStyle = night ? 'rgba(238, 230, 214, 0.85)' : 'rgba(246, 242, 232, 0.8)';
        ctx.lineWidth = 1.3 * s;
        for (const dir of [1, -1]) {
          ctx.beginPath();
          ctx.moveTo(ph.x, ph.y + dir * hw(0.12) * 0.8);
          ctx.quadraticCurveTo(
            ph.x - 5 * s,
            ph.y + dir * (10 + fin * 4) * s,
            ph.x - 12 * s,
            ph.y + dir * (11 + fin * 5) * s,
          );
          ctx.stroke();
        }
        // dorsal (top mid-body, swaying)
        const dm = spineAt(0.42);
        ctx.fillStyle = night ? 'rgba(238, 230, 214, 0.66)' : 'rgba(246, 242, 232, 0.6)';
        ctx.beginPath();
        ctx.moveTo(dm.x - 3.4 * s, dm.y - hw(0.42) * 0.9);
        ctx.quadraticCurveTo(dm.x - 0.6 * s, dm.y - hw(0.42) - 4.4 * s + fin * s, dm.x + 3.6 * s, dm.y - hw(0.42) * 0.9);
        ctx.closePath();
        ctx.fill();

        // ---- eye ---------------------------------------------------------------
        ctx.beginPath();
        ctx.arc(spineAt(0.05).x + 0.4 * s, spineAt(0.05).y - 1.2 * s, Math.max(0.7, 0.95 * s), 0, Math.PI * 2);
        ctx.fillStyle = night ? 'rgba(12, 10, 10, 0.9)' : 'rgba(20, 16, 16, 0.8)';
        ctx.fill();

        ctx.restore();
      }
    }

    function drawRipples() {
      ctx.lineWidth = 1.15;
      for (let i = 0; i < ripples.length; i++) {
        const rp = ripples[i];
        ctx.beginPath();
        ctx.arc(rp.x, rp.y, rp.r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${palette.ripple},${rp.a.toFixed(3)})`;
        ctx.stroke();
      }
    }

    function drawMotes() {
      const night = palette.night;
      for (let i = 0; i < motes.length; i++) {
        const p = motes[i];
        ctx.beginPath();
        if (night) {
          // lantern embers — soft flicker
          ctx.globalAlpha = 0.7 + 0.3 * Math.sin(st.time * 2.6 + p.phase);
          ctx.arc(p.x * W, p.y * H, p.r, 0, Math.PI * 2);
          ctx.fillStyle = palette.ember;
        } else {
          // ginkgo petals — slow tumbling fans
          ctx.globalAlpha = 1;
          ctx.ellipse(p.x * W, p.y * H, p.r * 1.8, p.r * 0.85, st.time * 0.9 + p.phase, 0, Math.PI * 2);
          ctx.fillStyle = palette.petal;
        }
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    }

    /** One full frame: advance the world by dt (0 = repaint), then paint. */
    function drawFrame(dt: number) {
      if (W < 2 || H < 2) return;
      if (dt > 0) update(dt);
      // smooth pointer + scroll depth so parallax eases instead of snapping
      const eM = Math.min(1, dt * 4);
      st.mouseS.x += (st.mouseT.x - st.mouseS.x) * eM;
      st.mouseS.y += (st.mouseT.y - st.mouseS.y) * eM;
      st.scrollS += (st.scrollT - st.scrollS) * Math.min(1, dt * 3);

      ctx.clearRect(0, 0, W, H);
      drawMountainLayer(H * 0.52, 46, 0.0036, 0.35, palette.layerAlpha[0], palette.layers[0]);
      drawMountainLayer(H * 0.64, 34, 0.0048, 0.6, palette.layerAlpha[1], palette.layers[1]);
      drawMist();
      drawCranes();
      drawMountainLayer(H * 0.78, 22, 0.0062, 0.9, palette.layerAlpha[2], palette.layers[2]);
      drawBamboo();
      drawKoi();
      drawRipples();
      drawMotes();
    }

    /* ------------------------- interaction / ripple ------------------------ */

    function spawnRipple(px: number, py: number) {
      if (ripples.length > RIPPLE_CAP) ripples.splice(0, ripples.length - RIPPLE_CAP);
      ripples.push({ x: px, y: py, r: 4, a: 0.55 });
      ripples.push({ x: px, y: py, r: 14, a: 0.38 });
      ripples.push({ x: px, y: py, r: 24, a: 0.24 });
      // physically scatter nearby koi away from the impact point
      for (let i = 0; i < kois.length; i++) {
        const k = kois[i];
        const dx = k.x * W - px;
        const dy = k.y * H - py;
        const d = Math.hypot(dx, dy);
        if (d < 200 && d > 1) {
          const f = (1 - d / 200) * 0.16;
          k.vx += (dx / d) * f;
          k.vy += (dy / d) * f * 0.6;
        }
      }
    }

    const INTERACTIVE =
      'button, a, input, select, textarea, [role="button"], svg, canvas, label';
    const onDocClick = (e: MouseEvent) => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (typeof target.closest !== 'function') return;
      if (target.closest(INTERACTIVE)) return;
      spawnRipple(e.clientX, e.clientY);
    };
    const onPointer = (e: PointerEvent) => {
      st.mouseT.x = e.clientX / Math.max(1, W);
      st.mouseT.y = e.clientY / Math.max(1, H);
    };
    const onScroll = () => {
      const doc = document.documentElement;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      st.scrollT = Math.min(1, Math.max(0, window.scrollY / max));
    };
    const onVisibility = () => {
      if (document.hidden) {
        // pause: keep the last frame on the canvas, zero CPU
        if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      } else if (isV3 && !raf) {
        lastNow = performance.now();
        raf = requestAnimationFrame(loop);
      }
    };
    const onThemeRecord = (records: MutationRecord[]) => {
      if (!records.some((r) => r.attributeName === 'data-theme')) return;
      palette = readPalette();
      // repaint the static frame if the loop is not running (v2 / paused)
      if (!raf) drawFrame(0);
    };

    /* ------------------------------ lifecycle ----------------------------- */

    function loop(now: number) {
      raf = requestAnimationFrame(loop);
      let dt = (now - lastNow) / 1000;
      lastNow = now;
      if (!(dt > 0)) dt = 0;
      if (dt > 0.05) dt = 0.05;
      drawFrame(dt);
    }

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      stalks = buildStalks(W, H);
      if (!raf) drawFrame(0); // v2 / paused: keep the frame in sync with size
    };
    resize();

    const themeObserver = new MutationObserver(onThemeRecord);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(document.documentElement);
    window.addEventListener('resize', resize);

    if (isV3) {
      document.addEventListener('pointermove', onPointer, { passive: true });
      window.addEventListener('scroll', onScroll, { passive: true });
      document.addEventListener('click', onDocClick);
      document.addEventListener('visibilitychange', onVisibility);
      onScroll();
      lastNow = performance.now();
      raf = requestAnimationFrame(loop);
    } else {
      // v2 — settle the springs into a natural mid-pose, paint ONE static
      // frame (mountains + bamboo + koi), never schedule the rAF loop.
      for (let i = 0; i < 44; i++) update(0.05);
      drawFrame(0);
    }

    return () => {
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      themeObserver.disconnect();
      resizeObserver.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('pointermove', onPointer);
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('click', onDocClick);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [variant, reducedMotion]);

  // v1 renders nothing at all (html[data-variant='v1'] CSS hiding stays
  // compatible for any external mount that bypasses this guard).
  if (variant === 'v1') return null;

  return (
    <canvas
      ref={canvasRef}
      id="living-world-canvas"
      aria-hidden
      style={{
        position: 'fixed',
        inset: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 1,
        // 3-tier focus-calibrated dimming; v2 agrees with the CSS 12% veil.
        opacity: variant === 'v2' ? 0.12 : tier === 3 ? 0.04 : tier === 2 ? 0.2 : 1,
        transition: 'opacity 0.6s cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    />
  );
}
