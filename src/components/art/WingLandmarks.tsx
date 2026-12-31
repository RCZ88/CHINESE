'use client';

/**
 * WingLandmarks (V5.8 §1.1) — the four 185px-tall 2.5D kinetic dioramas
 * ported from the design studio (Tab 1), each behind its regional wing:
 *
 *  beijing  Siheyuan gatehouse — 3 depth planes, articulated double wooden
 *           doors swinging on hinge transforms, volumetric courtyard light
 *           beam that expands as the doors open, twin underdamped-spring
 *           palace lanterns (gust-swung).
 *  suzhou   Garden pavilion — counter-parallax moon gate (inner garden
 *           translates OPPOSITE the pointer inside a clipPath), shimmering
 *           pond reflections, endlessly expanding ripples, spring bamboo,
 *           bobbing lotus.
 *  huizhou  Horse-head gable — 5-step 马头墙 silhouette, flickering scholar
 *           oil-lamp window that brightens on hover, swaying corner lantern,
 *           drifting osmanthus petals.
 *  xian     Bell tower — 3-tier pagoda with breathing beacons, four
 *           independent spring wind-bells, counter-rotating brass armillary
 *           that accelerates while hovered.
 *
 * Every rig runs through the ONE shared useDioramaRig loop (closed-form
 * springs, dt <= 0.05s, paused on document.hidden, frozen under the master
 * Motion toggle / prefers-reduced-motion). All SVG <defs> ids are strictly
 * prefixed bj- / sz- / hz- / xa- so the four can coexist with zero DOM id
 * collisions.
 */
import * as React from 'react';
import Link from 'next/link';
import { Pin, PinOff, Sparkles } from 'lucide-react';
import { useDioramaRig } from '@/lib/motion/useDioramaRig';
import { criticalStep, underdampedStep, type Spring1D } from '@/lib/motion/springs';
import { type NavWing, type NavWingRoute, type WingLandmarkKind } from '@/lib/nav/wings';
import { WingLandmark } from '@/components/chrome/WingLandmarks';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { cn } from '@/lib/utils';

/** City ids the dioramas understand (== WingLandmarkKind of the merged wings). */
export type WingId = WingLandmarkKind;

// ---------------------------------------------------------------------------
// rig helpers
// ---------------------------------------------------------------------------

/** SVG-native rotate around (cx, cy) — no CSS transform-origin pitfalls. */
const rot = (deg: number, cx: number, cy: number) => `rotate(${deg.toFixed(2)} ${cx} ${cy})`;

/** Hinge-flip: scaleX around a vertical hinge at (hx, hy) — for the doors. */
function hingeScaleX(p: number, hx: number, hy: number): string {
  const sx = Math.max(1 - 0.86 * p, 0.14);
  return `translate(${hx} ${hy}) scale(${sx.toFixed(3)} 1) translate(${-hx} ${-hy})`;
}

function useStageHover() {
  const [hover, setHover] = React.useState(false);
  const onEnter = React.useCallback(() => setHover(true), []);
  const onLeave = React.useCallback(() => setHover(false), []);
  return { hover, onEnter, onLeave };
}

// ---------------------------------------------------------------------------
// Beijing · 四合院门楼
// ---------------------------------------------------------------------------

function BeijingDiorama() {
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const { hover, onEnter, onLeave } = useStageHover();
  const hoverRef = React.useRef(false);
  hoverRef.current = hover;
  const rigRef = React.useRef({
    door: { pos: 0, vel: 0 } as Spring1D,
    lanternL: { pos: 0.06, vel: 0 } as Spring1D,
    lanternR: { pos: -0.04, vel: 0 } as Spring1D,
  });

  useDioramaRig({
    stageRef,
    onFrame: ({ px, py, gust, dt, t }) => {
      const stage = stageRef.current;
      if (!stage) return;
      const q = (sel: string) => stage.querySelector(sel) as SVGElement | null;
      // 3-plane parallax
      stage.querySelectorAll<SVGGElement>('[data-depth]').forEach((g) => {
        const d = Number(g.dataset.depth ?? 0.5);
        g.setAttribute('transform', `translate(${(px * d * 9).toFixed(2)} ${(py * d * 5).toFixed(2)})`);
      });
      // doors + volumetric beam (critically damped — no overshoot)
      const r = rigRef.current;
      r.door = criticalStep(r.door, hoverRef.current ? 1 : 0, 2.1, dt);
      const beam = q('#bj-light-beam');
      if (beam) beam.setAttribute('opacity', (0.18 + 0.44 * r.door.pos).toFixed(3));
      const dl = q('#bj-door-left');
      if (dl) dl.setAttribute('transform', hingeScaleX(r.door.pos, 162, 132));
      const dr = q('#bj-door-right');
      if (dr) dr.setAttribute('transform', hingeScaleX(r.door.pos, 218, 132));
      // palace lanterns — underdamped sway, gust kicks velocity
      if (gust > 0.001) {
        r.lanternL = { pos: r.lanternL.pos, vel: r.lanternL.vel + gust * 3.2 };
        r.lanternR = { pos: r.lanternR.pos, vel: r.lanternR.vel - gust * 2.6 };
      }
      r.lanternL = underdampedStep(r.lanternL, 0, 0.85, 0.11, dt);
      r.lanternR = underdampedStep(r.lanternR, 0, 0.78, 0.13, dt);
      const ll = q('#bj-lantern-l');
      if (ll) ll.setAttribute('transform', rot((Math.sin(t * 0.9) * 1.6 + r.lanternL.pos * 22) * 1, 120, 96));
      const lr = q('#bj-lantern-r');
      if (lr) lr.setAttribute('transform', rot((Math.sin(t * 0.9 + 1.3) * 1.6 - r.lanternR.pos * 22) * 1, 260, 96));
      // drifting mist
      const mist = q('#bj-mist');
      if (mist) mist.setAttribute('transform', `translate(${(Math.sin(t * 0.22) * 14).toFixed(2)} 0)`);
    },
  });

  return (
    <div ref={stageRef} className="wing-stage h-[185px]" onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <svg viewBox="0 0 380 185" xmlns="http://www.w3.org/2000/svg" aria-label="Beijing Siheyuan 2.5D diorama">
        <defs>
          <linearGradient id="bj-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--sky-top)" />
            <stop offset="100%" stopColor="var(--sky-bot)" />
          </linearGradient>
          <radialGradient id="bj-moon-halo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--orb-color)" stopOpacity="0.55" />
            <stop offset="100%" stopColor="var(--orb-color)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="bj-beam" x1="0.5" y1="0" x2="0.5" y2="1">
            <stop offset="0%" stopColor="var(--gold-bright)" stopOpacity="0.72" />
            <stop offset="100%" stopColor="var(--gold-bright)" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="bj-lantern-cone" cx="50%" cy="20%" r="70%">
            <stop offset="0%" stopColor="var(--cinnabar)" stopOpacity="0.55" />
            <stop offset="100%" stopColor="var(--cinnabar)" stopOpacity="0" />
          </radialGradient>
        </defs>
        {/* Depth 0.25 — sky, moon halo, drifting mist */}
        <g data-depth="0.25">
          <rect width="380" height="185" fill="url(#bj-sky)" />
          <circle cx="305" cy="42" r="44" fill="url(#bj-moon-halo)" />
          <circle cx="305" cy="42" r="14" fill="var(--orb-color)" opacity="0.9" />
          <path id="bj-mist" d="M-20 132 Q80 118 190 130 T400 124 V165 H-20 Z" fill="var(--orb-color)" opacity="0.06" />
        </g>
        {/* Depth 0.6 — wall, volumetric beam, articulated doors, eaves */}
        <g data-depth="0.6">
          <polygon points="118,162 262,162 280,178 100,178" fill="var(--wash-wall)" stroke="var(--ink-secondary)" strokeOpacity="0.35" />
          <polygon id="bj-light-beam" points="162,104 218,104 268,182 112,182" fill="url(#bj-beam)" opacity="0.18" />
          <rect x="74" y="92" width="232" height="70" fill="var(--wash-wall)" stroke="var(--ink-primary)" strokeWidth="1.3" />
          <rect x="92" y="92" width="7" height="70" fill="var(--cinnabar-solid)" opacity="0.85" />
          <rect x="281" y="92" width="7" height="70" fill="var(--cinnabar-solid)" opacity="0.85" />
          <rect x="162" y="102" width="56" height="60" fill="var(--gold-bright)" opacity="0.48" />
          <g id="bj-door-left">
            <rect x="162" y="102" width="28" height="60" fill="var(--cinnabar-solid)" stroke="var(--ink-primary)" strokeWidth="1.1" />
            <circle cx="185" cy="134" r="2.2" fill="var(--gold-bright)" />
          </g>
          <g id="bj-door-right">
            <rect x="190" y="102" width="28" height="60" fill="var(--cinnabar-solid)" stroke="var(--ink-primary)" strokeWidth="1.1" />
            <circle cx="195" cy="134" r="2.2" fill="var(--gold-bright)" />
          </g>
          <path d="M44 92 Q190 58 336 92 L314 99 H66 Z" fill="var(--wash-roof)" stroke="var(--ink-primary)" strokeWidth="1.4" />
          <path d="M98 62 Q190 26 282 62 L262 69 H118 Z" fill="var(--wash-roof)" stroke="var(--ink-primary)" strokeWidth="1.4" />
          <path d="M142 36 H238" stroke="var(--gold)" strokeWidth="1.8" strokeLinecap="round" />
        </g>
        {/* Depth 1.0 — twin palace lanterns */}
        <g data-depth="1">
          <g id="bj-lantern-l">
            <ellipse cx="120" cy="126" rx="22" ry="26" fill="url(#bj-lantern-cone)" />
            <line x1="120" y1="96" x2="120" y2="106" stroke="var(--gold)" strokeWidth="1.2" />
            <polygon points="113,106 127,106 131,116 127,127 113,127 109,116" fill="var(--cinnabar-solid)" stroke="var(--gold-bright)" strokeWidth="1.1" />
            <line x1="120" y1="127" x2="120" y2="136" stroke="var(--gold)" strokeWidth="1.2" />
          </g>
          <g id="bj-lantern-r">
            <ellipse cx="260" cy="126" rx="22" ry="26" fill="url(#bj-lantern-cone)" />
            <line x1="260" y1="96" x2="260" y2="106" stroke="var(--gold)" strokeWidth="1.2" />
            <polygon points="253,106 267,106 271,116 267,127 253,127 249,116" fill="var(--cinnabar-solid)" stroke="var(--gold-bright)" strokeWidth="1.1" />
            <line x1="260" y1="127" x2="260" y2="136" stroke="var(--gold)" strokeWidth="1.2" />
          </g>
        </g>
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Suzhou · 苏州亭园
// ---------------------------------------------------------------------------

function SuzhouDiorama() {
  const stageRef = React.useRef<HTMLDivElement | null>(null);

  useDioramaRig({
    stageRef,
    onFrame: ({ px, py, gust, dt, t }) => {
      const stage = stageRef.current;
      if (!stage) return;
      const q = (sel: string) => stage.querySelector(sel) as SVGElement | null;
      stage.querySelectorAll<SVGGElement>('[data-depth]').forEach((g) => {
        const d = Number(g.dataset.depth ?? 0.5);
        g.setAttribute('transform', `translate(${(px * d * 9).toFixed(2)} ${(py * d * 5).toFixed(2)})`);
      });
      // COUNTER-parallax moon gate: inner garden moves opposite the pointer
      const inner = q('#sz-inner-scene');
      if (inner) inner.setAttribute('transform', `translate(${(-px * 7).toFixed(2)} ${(-py * 4).toFixed(2)})`);
      // shimmering water reflections
      const shimmer = q('#sz-shimmer');
      if (shimmer) shimmer.setAttribute('opacity', (0.28 + 0.18 * Math.sin(t * 0.8) + Math.min(gust * 0.2, 0.2)).toFixed(3));
      // endlessly expanding ripples
      const ripple = (el: SVGElement | null, speed: number, phase: number, maxR: number, baseRy: number) => {
        if (!el) return;
        const cycle = (t * speed + phase) % 1;
        el.setAttribute('rx', (8 + cycle * maxR).toFixed(2));
        el.setAttribute('ry', (baseRy + cycle * maxR * 0.28).toFixed(2));
        el.setAttribute('opacity', (0.72 * (1 - cycle)).toFixed(3));
      };
      ripple(q('#sz-ripple-1'), 0.16, 0, 26, 5);
      ripple(q('#sz-ripple-2'), 0.12, 0.5, 18, 3.5);
      // spring bamboo (gust-reactive)
      const bambooEl = q('#sz-bamboo');
      if (bambooEl) {
        const r = (bambooEl as unknown as { _rig?: Spring1D })._rig ?? { pos: 0.04, vel: 0 };
        const next = underdampedStep(
          gust > 0.001 ? { pos: r.pos, vel: r.vel + gust * 2.8 } : r,
          0,
          0.6,
          0.1,
          dt,
        );
        (bambooEl as unknown as { _rig?: Spring1D })._rig = next;
        bambooEl.setAttribute('transform', rot(Math.sin(t * 0.7) * 1.2 + next.pos * 14, 108, 144));
      }
      // bobbing lotus
      const lotus = q('#sz-lotus');
      if (lotus) lotus.setAttribute('transform', `translate(0 ${(Math.sin(t * 1.1) * 2.4).toFixed(2)})`);
    },
  });

  return (
    <div ref={stageRef} className="wing-stage h-[185px]">
      <svg viewBox="0 0 380 185" xmlns="http://www.w3.org/2000/svg" aria-label="Suzhou Garden Pavilion 2.5D diorama">
        <defs>
          <linearGradient id="sz-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--sky-top)" />
            <stop offset="100%" stopColor="var(--sky-bot)" />
          </linearGradient>
          <linearGradient id="sz-water" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--water-top)" />
            <stop offset="100%" stopColor="var(--water-bot)" />
          </linearGradient>
          <clipPath id="sz-moongate-clip">
            <circle cx="162" cy="102" r="32" />
          </clipPath>
        </defs>
        {/* Depth 0.25 — sky + moon */}
        <g data-depth="0.25">
          <rect width="380" height="140" fill="url(#sz-sky)" />
          <circle cx="72" cy="40" r="14" fill="var(--orb-color)" opacity="0.78" />
        </g>
        {/* Depth 0.6 — wall, moon gate, pond */}
        <g data-depth="0.6">
          <rect x="0" y="140" width="380" height="45" fill="url(#sz-water)" />
          <g id="sz-shimmer" opacity="0.35">
            <line x1="90" y1="152" x2="150" y2="152" stroke="var(--orb-color)" strokeWidth="1.4" strokeLinecap="round" />
            <line x1="210" y1="162" x2="290" y2="162" stroke="var(--gold)" strokeWidth="1.2" strokeLinecap="round" />
            <line x1="130" y1="172" x2="215" y2="172" stroke="var(--orb-color)" strokeWidth="1" strokeLinecap="round" />
          </g>
          <rect x="58" y="64" width="264" height="76" fill="var(--wash-wall)" stroke="var(--ink-primary)" strokeWidth="1.3" />
          <path d="M40 64 Q190 42 340 64 L322 71 H58 Z" fill="var(--wash-roof)" stroke="var(--ink-primary)" strokeWidth="1.4" />
          <g clipPath="url(#sz-moongate-clip)">
            <rect x="122" y="64" width="80" height="76" fill="var(--canvas)" />
            <g id="sz-inner-scene">
              <path d="M124 128 Q162 104 202 128" fill="none" stroke="var(--gold)" strokeWidth="1.5" />
              <path d="M142 134 Q148 100 140 76" fill="none" stroke="var(--jade)" strokeWidth="2" />
              <path d="M178 134 Q174 102 184 78" fill="none" stroke="var(--jade)" strokeWidth="1.6" />
              <circle cx="162" cy="86" r="5" fill="var(--orb-color)" opacity="0.7" />
            </g>
          </g>
          <circle cx="162" cy="102" r="32" fill="none" stroke="var(--ink-primary)" strokeWidth="1.8" />
          <rect x="234" y="84" width="44" height="36" rx="4" fill="var(--gold-soft)" stroke="var(--gold)" strokeWidth="1.2" />
          <path d="M234 102 H278 M256 84 V120" stroke="var(--gold)" strokeWidth="0.9" opacity="0.7" />
          <ellipse id="sz-ripple-1" cx="162" cy="158" rx="18" ry="5" fill="none" stroke="var(--jade)" strokeWidth="1.2" opacity="0.7" />
          <ellipse id="sz-ripple-2" cx="255" cy="164" rx="12" ry="3.5" fill="none" stroke="var(--gold)" strokeWidth="1" opacity="0.6" />
        </g>
        {/* Depth 1.0 — bamboo + lotus */}
        <g data-depth="1">
          <g id="sz-bamboo">
            <path d="M108 144 Q112 102 104 58" fill="none" stroke="var(--jade)" strokeWidth="2.4" strokeLinecap="round" />
            <path d="M107 78 Q122 68 132 74 M108 98 Q90 90 82 96 M106 116 Q120 110 128 115" fill="none" stroke="var(--jade)" strokeWidth="1.4" strokeLinecap="round" />
          </g>
          <g id="sz-lotus">
            <ellipse cx="268" cy="162" rx="14" ry="4.5" fill="var(--jade)" opacity="0.8" />
            <path d="M262 160 Q268 148 274 160 Z" fill="#e88b9c" stroke="var(--gold-bright)" strokeWidth="0.8" />
          </g>
        </g>
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Huizhou · 徽派马头墙
// ---------------------------------------------------------------------------

function HuizhouDiorama() {
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const { hover, onEnter, onLeave } = useStageHover();
  const hoverRef = React.useRef(false);
  hoverRef.current = hover;
  const rigRef = React.useRef({
    lantern: { pos: 0.05, vel: 0 } as Spring1D,
    lamp: { pos: 0, vel: 0 } as Spring1D,
  });

  useDioramaRig({
    stageRef,
    onFrame: ({ px, py, gust, dt, t }) => {
      const stage = stageRef.current;
      if (!stage) return;
      const q = (sel: string) => stage.querySelector(sel) as SVGElement | null;
      stage.querySelectorAll<SVGGElement>('[data-depth]').forEach((g) => {
        const d = Number(g.dataset.depth ?? 0.5);
        g.setAttribute('transform', `translate(${(px * d * 9).toFixed(2)} ${(py * d * 5).toFixed(2)})`);
      });
      const r = rigRef.current;
      // scholar oil-lamp: flicker + hover brightening (critically damped)
      r.lamp = criticalStep(r.lamp, hoverRef.current ? 1 : 0, 2.6, dt);
      const lamp = q('#hz-window-glow');
      if (lamp) {
        const flicker = 0.62 + 0.1 * Math.sin(t * 6.3) + 0.05 * Math.sin(t * 17.1);
        lamp.setAttribute('opacity', Math.min(flicker + r.lamp.pos * 0.3, 1).toFixed(3));
      }
      // corner lantern sway
      if (gust > 0.001) r.lantern = { pos: r.lantern.pos, vel: r.lantern.vel + gust * 3.4 };
      r.lantern = underdampedStep(r.lantern, 0, 0.9, 0.12, dt);
      const lantern = q('#hz-lantern');
      if (lantern) lantern.setAttribute('transform', rot(Math.sin(t * 1.1) * 1.8 + r.lantern.pos * 26, 146, 128));
      // drifting osmanthus petals
      for (let i = 1; i <= 4; i++) {
        const petal = q(`#hz-petal-${i}`);
        if (!petal) continue;
        const drift = Math.sin(t * (0.24 + i * 0.05) + i * 1.9);
        petal.setAttribute('transform', `translate(${(drift * 9 + i).toFixed(2)} ${(Math.cos(t * 0.2 + i) * 5).toFixed(2)})`);
        petal.setAttribute('opacity', (0.55 + 0.3 * (0.5 + 0.5 * Math.sin(t * 0.5 + i))).toFixed(3));
      }
      // ink-wash cloud drift
      const cloud = q('#hz-cloud');
      if (cloud) cloud.setAttribute('transform', `translate(${(Math.sin(t * 0.16) * 12).toFixed(2)} 0)`);
    },
  });

  return (
    <div ref={stageRef} className="wing-stage h-[185px]" onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <svg viewBox="0 0 380 185" xmlns="http://www.w3.org/2000/svg" aria-label="Huizhou Horse-Head Gable 2.5D diorama">
        <defs>
          <linearGradient id="hz-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--sky-top)" />
            <stop offset="100%" stopColor="var(--sky-bot)" />
          </linearGradient>
          <radialGradient id="hz-lamp-glow" cx="50%" cy="50%" r="55%">
            <stop offset="0%" stopColor="var(--gold-bright)" stopOpacity="0.9" />
            <stop offset="100%" stopColor="var(--gold)" stopOpacity="0.1" />
          </radialGradient>
        </defs>
        {/* Depth 0.25 — ink-wash clouds */}
        <g data-depth="0.25">
          <rect width="380" height="185" fill="url(#hz-sky)" />
          <path id="hz-cloud" d="M-10 120 Q85 72 180 112 T390 105 V185 H-10 Z" fill="var(--ink-primary)" opacity="0.06" />
        </g>
        {/* Depth 0.6 — 5-step matouqiang + scholar lamp window */}
        <g data-depth="0.6">
          <polygon
            points="78,162 78,110 112,110 112,86 148,86 148,60 232,60 232,86 268,86 268,110 302,110 302,162"
            fill="var(--wash-wall)"
            stroke="var(--ink-primary)"
            strokeWidth="1.35"
          />
          <path
            d="M70 110 H116 V101 H70 Z M104 86 H152 V77 H104 Z M140 60 H240 V50 H140 Z M228 86 H276 V77 H228 Z M264 110 H310 V101 H264 Z"
            fill="var(--wash-roof)"
            stroke="var(--ink-primary)"
            strokeWidth="1.2"
          />
          <rect id="hz-window-glow" x="166" y="88" width="48" height="40" rx="3" fill="url(#hz-lamp-glow)" opacity="0.65" />
          <rect x="166" y="88" width="48" height="40" rx="3" fill="none" stroke="var(--gold-bright)" strokeWidth="1.3" />
          <path d="M166 108 H214 M190 88 V128" stroke="var(--ink-primary)" strokeWidth="0.9" opacity="0.5" />
        </g>
        {/* Depth 1.0 — corner lantern + petals */}
        <g data-depth="1">
          <g id="hz-lantern">
            <line x1="146" y1="128" x2="146" y2="135" stroke="var(--gold)" />
            <rect x="141" y="135" width="10" height="13" rx="3" fill="var(--cinnabar-solid)" stroke="var(--gold-bright)" />
          </g>
          <g fill="var(--gold-bright)">
            <circle id="hz-petal-1" cx="95" cy="70" r="2.2" opacity="0.75" />
            <circle id="hz-petal-2" cx="245" cy="64" r="2" opacity="0.7" />
            <circle id="hz-petal-3" cx="285" cy="92" r="2.4" opacity="0.65" />
            <circle id="hz-petal-4" cx="128" cy="98" r="1.8" opacity="0.7" />
          </g>
        </g>
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Chang'an Bell Tower · 长安阁楼
// ---------------------------------------------------------------------------

function XianDiorama() {
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const { hover, onEnter, onLeave } = useStageHover();
  const hoverRef = React.useRef(false);
  hoverRef.current = hover;
  const rigRef = React.useRef({
    bells: [
      { pos: 0.03, vel: 0 },
      { pos: -0.02, vel: 0 },
      { pos: 0.05, vel: 0 },
      { pos: -0.04, vel: 0 },
    ] as Spring1D[],
    armOuter: 0,
    armInner: 0,
  });

  useDioramaRig({
    stageRef,
    onFrame: ({ px, py, gust, dt, t }) => {
      const stage = stageRef.current;
      if (!stage) return;
      const q = (sel: string) => stage.querySelector(sel) as SVGElement | null;
      stage.querySelectorAll<SVGGElement>('[data-depth]').forEach((g) => {
        const d = Number(g.dataset.depth ?? 0.5);
        g.setAttribute('transform', `translate(${(px * d * 9).toFixed(2)} ${(py * d * 5).toFixed(2)})`);
      });
      const r = rigRef.current;
      // breathing beacons
      for (let i = 1; i <= 3; i++) {
        const beacon = q(`#xa-beacon-${i}`);
        if (beacon) beacon.setAttribute('opacity', (0.55 + 0.3 * (0.5 + 0.5 * Math.sin(t * 1.3 + i * 2.1))).toFixed(3));
      }
      // 4 independent spring wind-bells (different freq/zeta each)
      const bellOrigins: [number, number][] = [
        [104, 128],
        [276, 128],
        [124, 96],
        [256, 96],
      ];
      const freqs = [0.9, 1.05, 0.8, 1.15];
      const zetas = [0.1, 0.14, 0.09, 0.16];
      for (let i = 0; i < 4; i++) {
        if (gust > 0.001) r.bells[i] = { pos: r.bells[i].pos, vel: r.bells[i].vel + gust * (2.2 + i * 0.7) * (i % 2 ? -1 : 1) };
        r.bells[i] = underdampedStep(r.bells[i], 0, freqs[i], zetas[i], dt);
        const bell = q(`#xa-bell-${i + 1}`);
        if (bell) {
          const [cx, cy] = bellOrigins[i];
          bell.setAttribute('transform', rot(Math.sin(t * (0.8 + i * 0.13)) * 1.5 + r.bells[i].pos * 30, cx, cy));
        }
      }
      // counter-rotating armillary — accelerates on hover
      const speed = 0.35 + (hoverRef.current ? 1.6 : 0) + Math.min(gust * 1.2, 1.4);
      r.armOuter += speed * dt * (180 / Math.PI);
      r.armInner -= (speed * 1.35 + 0.2) * dt * (180 / Math.PI);
      const outer = q('#xa-arm-outer');
      if (outer) outer.setAttribute('transform', rot(r.armOuter % 360, 190, 36));
      const inner = q('#xa-arm-inner');
      if (inner) inner.setAttribute('transform', rot(r.armInner % 360, 190, 36));
    },
  });

  return (
    <div ref={stageRef} className="wing-stage h-[185px]" onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <svg viewBox="0 0 380 185" xmlns="http://www.w3.org/2000/svg" aria-label="Chang'an Bell Tower 2.5D diorama">
        <defs>
          <linearGradient id="xa-sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--sky-top)" />
            <stop offset="100%" stopColor="var(--sky-bot)" />
          </linearGradient>
        </defs>
        {/* Depth 0.25 — celestial arc + star dust */}
        <g data-depth="0.25">
          <rect width="380" height="185" fill="url(#xa-sky)" />
          <path d="M40 86 Q190 12 340 86" fill="none" stroke="var(--gold)" strokeDasharray="3 6" opacity="0.38" />
          <circle cx="90" cy="44" r="1.5" fill="var(--gold-bright)" className="motif-pulse" />
          <circle cx="290" cy="38" r="1.8" fill="var(--gold-bright)" className="motif-pulse" />
        </g>
        {/* Depth 0.6 — three-tier pagoda + breathing beacons */}
        <g data-depth="0.6">
          <rect x="116" y="128" width="148" height="32" fill="var(--wash-wall)" stroke="var(--ink-primary)" strokeWidth="1.3" />
          <path d="M98 128 H282 L266 118 H114 Z" fill="var(--wash-roof)" stroke="var(--ink-primary)" strokeWidth="1.3" />
          <circle id="xa-beacon-1" cx="190" cy="144" r="4" fill="var(--gold-bright)" opacity="0.8" />
          <rect x="134" y="96" width="112" height="22" fill="var(--wash-wall)" stroke="var(--ink-primary)" strokeWidth="1.3" />
          <path d="M118 96 H262 L248 86 H132 Z" fill="var(--wash-roof)" stroke="var(--ink-primary)" strokeWidth="1.3" />
          <circle id="xa-beacon-2" cx="190" cy="107" r="3.5" fill="var(--cinnabar)" opacity="0.8" />
          <path d="M148 86 L190 58 L232 86 Z" fill="var(--wash-roof)" stroke="var(--ink-primary)" strokeWidth="1.3" />
          <circle id="xa-beacon-3" cx="190" cy="76" r="3" fill="var(--jade)" opacity="0.8" />
        </g>
        {/* Depth 1.0 — wind-bells + armillary */}
        <g data-depth="1">
          <g id="xa-bell-1">
            <line x1="104" y1="128" x2="104" y2="136" stroke="var(--gold)" />
            <polygon points="101,136 107,136 109,142 99,142" fill="var(--gold-bright)" />
          </g>
          <g id="xa-bell-2">
            <line x1="276" y1="128" x2="276" y2="136" stroke="var(--gold)" />
            <polygon points="273,136 279,136 281,142 271,142" fill="var(--gold-bright)" />
          </g>
          <g id="xa-bell-3">
            <line x1="124" y1="96" x2="124" y2="103" stroke="var(--gold)" />
            <polygon points="122,103 126,103 128,108 120,108" fill="var(--gold-bright)" />
          </g>
          <g id="xa-bell-4">
            <line x1="256" y1="96" x2="256" y2="103" stroke="var(--gold)" />
            <polygon points="254,103 258,103 260,108 252,108" fill="var(--gold-bright)" />
          </g>
          <g id="xa-arm-outer">
            <circle cx="190" cy="36" r="18" fill="none" stroke="var(--gold)" strokeWidth="1.4" strokeDasharray="7 3" />
          </g>
          <g id="xa-arm-inner">
            <ellipse cx="190" cy="36" rx="16" ry="6.5" fill="none" stroke="var(--gold-bright)" strokeWidth="1.3" />
            <circle cx="190" cy="36" r="3.2" fill="var(--gold-bright)" />
          </g>
        </g>
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Public surface — diorama switch + atlas wing card
// ---------------------------------------------------------------------------

export function WingDiorama({ wing }: { wing: WingId }) {
  switch (wing) {
    case 'beijing':
      return <BeijingDiorama />;
    case 'suzhou':
      return <SuzhouDiorama />;
    case 'huizhou':
      return <HuizhouDiorama />;
    case 'xian':
      return <XianDiorama />;
  }
}

const WING_REGION: Record<WingId, string> = {
  beijing: '北京 · 四合院门楼',
  suzhou: '苏州 · 苏州亭园',
  huizhou: '徽州 · 徽派马头墙',
  xian: '西安 · 长安阁楼',
};

/** Live-badge tones per wing (v5.7 Courtyard Atlas vocabulary). */
const WING_BADGE_TONE: Record<WingId, React.CSSProperties> = {
  beijing: { color: 'var(--accent-cinnabar)', background: 'var(--accent-cinnabar-soft)' },
  suzhou: { color: 'var(--accent-jade)', background: 'var(--accent-jade-soft)' },
  huizhou: { color: 'var(--accent-ochre)', background: 'var(--accent-ochre-soft)' },
  xian: { color: 'var(--accent-indigo)', background: 'var(--accent-indigo-soft)' },
};

/**
 * WingCard — ONE atlas wing card, the V5.9 merge:
 *  · V2 Courtyard Atlas: the kinetic landmark elevation stage (chrome/
 *    WingLandmarks) with the bilingual HanziChrome header + live badge
 *  · V3 Living Sanctuary: the 185px 2.5D diorama stage (this module)
 *  · both carry compact route rows with INLINE Pin/Pinned toggles (V5.8 §1.6
 *    — the editable Pinned Shortcuts top bar is curated right here)
 */
export function WingCard({
  wing,
  pinned,
  onTogglePin,
  activeHref,
  variant = 'v3',
  badge,
  due = 0,
  onOpenBridge,
}: {
  wing: NavWing;
  pinned: string[];
  onTogglePin: (id: string) => void;
  activeHref: string;
  /** 'v3' renders the 2.5D diorama; 'v2'/'v1' the kinetic landmark elevation. */
  variant?: 'v1' | 'v2' | 'v3';
  /** live badge text (e.g. "3 DUE", "12K WORDS"); omit for the wing label */
  badge?: string;
  /** live due count rendered on the /review row */
  due?: number;
  /** opens the AI Bridge relay drawer (灵枢 drawer-only rows) */
  onOpenBridge?: () => void;
}) {
  const firstPath = wing.routes.find((r) => r.path)?.path ?? '/';
  return (
    <article className="wing-card">
      <div className="wing-visual">
        <div className="mb-1 flex items-center justify-between">
          <span className="font-mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
            {wing.city}
          </span>
          <span className="arch-badge" style={{ right: 12, ...WING_BADGE_TONE[wing.landmark] }}>
            {badge ?? wing.en.toUpperCase()}
          </span>
        </div>
        {variant === 'v3' ? (
          <div className="wing-stage" style={{ height: 185 }}>
            <WingDiorama wing={wing.landmark} />
          </div>
        ) : (
          <div className="wing-svg-wrap wing-ignite">
            <WingLandmark kind={wing.landmark} />
          </div>
        )}
        <div className="mt-1 flex items-baseline justify-between gap-3">
          <Link href={firstPath} className="no-underline" title={`${wing.zh} · ${wing.en}`}>
            <HanziChrome hanzi={wing.zh} en={wing.en} size={19} />
          </Link>
          <Link
            href={firstPath}
            className="font-mono no-underline state-change"
            style={{ fontSize: 10, color: 'var(--accent-gold)' }}
            title={`Enter ${wing.en}`}
          >
            Enter Wing →
          </Link>
        </div>
      </div>
      <div className="wing-links">
        {wing.routes.map((route) =>
          route.drawerAction === 'bridge' ? (
            <button
              key={route.en}
              type="button"
              className="wing-route-row w-full state-change"
              onClick={onOpenBridge}
              aria-label={`${route.en} (${route.zh}) drawer`}
            >
              <span className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left">
                <Sparkles size={13} className="shrink-0 text-ink-3" />
                <span className="route-zh shrink-0 text-[13px] text-ink">{route.zh}</span>
                <span className="min-w-0 truncate text-[12px] opacity-70">{route.en}</span>
              </span>
              <span aria-hidden style={{ color: 'var(--accent-gold)' }}>
                ›
              </span>
            </button>
          ) : (
            <WingRouteRow
              key={route.path}
              route={route}
              pinned={pinned.includes(route.path as string)}
              active={activeHref === route.path || (route.path !== '/' && activeHref.startsWith(`${route.path}/`))}
              due={route.path === '/review' && due > 0 ? due : undefined}
              onTogglePin={() => onTogglePin(route.path as string)}
            />
          ),
        )}
      </div>
    </article>
  );
}

function WingRouteRow({
  route,
  pinned,
  active,
  due,
  onTogglePin,
}: {
  route: NavWingRoute & { path?: string };
  pinned: boolean;
  active: boolean;
  due?: number;
  onTogglePin: () => void;
}) {
  const Icon = route.icon ?? Sparkles;
  return (
    <div className={cn('wing-route-row items-stretch', active && 'is-active')}>
      <Link
        href={route.path as string}
        className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left"
        aria-label={`${route.en} (${route.zh})`}
      >
        <Icon size={14} className="shrink-0 text-ink-3" />
        <span className="route-zh shrink-0 text-[13px] text-ink">{route.zh}</span>
        <span className="min-w-0 truncate text-[12px] opacity-70">{route.en}</span>
      </Link>
      {due !== undefined && (
        <span className="my-auto shrink-0 font-mono text-[9.5px]" style={{ color: 'var(--accent-cinnabar)', background: 'var(--accent-cinnabar-soft)', padding: '2px 6px', borderRadius: 2 }}>
          {due}
        </span>
      )}
      <button
        type="button"
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onTogglePin();
        }}
        title={pinned ? 'Unpin from the top shortcuts bar' : 'Pin to the top shortcuts bar'}
        aria-pressed={pinned}
        aria-label={pinned ? `Unpin ${route.en}` : `Pin ${route.en}`}
        className={cn(
          'state-change my-auto flex shrink-0 items-center gap-1 rounded-chip border px-1.5 py-0.5 font-mono text-[10px]',
          pinned ? 'border-ochre/50 bg-ochre-soft text-ochre' : 'border-hairline text-ink-3 hover:border-strong hover:text-ink-2',
        )}
      >
        {pinned ? <PinOff size={10} /> : <Pin size={10} />}
        {pinned ? 'Pinned' : 'Pin'}
      </button>
    </div>
  );
}
