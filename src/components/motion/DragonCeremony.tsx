'use client';

/**
 * DragonCeremony — V5 §2.3 procedural celebration ceremony.
 *
 * Mounted exactly ONCE near the app root (inside providers); subscribes to
 * useCeremony(). While active it renders a full-screen fixed layer (zIndex
 * 3000) with:
 *   1. A 42-segment articulated ink-and-gold Chinese dragon sweeping the
 *      viewport along a parametric S-curve over ~2.6s — head with horns,
 *      glowing eyes and flowing whiskers, tapering gold scale body, and a
 *      trailing gold-leaf wake spark field.
 *   2. Staggered silk fireworks (铁树银花) — particle physics with gravity and
 *      velocity drag, in gold / cinnabar / celadon.
 *   3. The carved stone seal slam at ~1.75s: a DOM plaque (not canvas) with
 *      the 2×2 seal stamp 学成印证, landing scale 1.45 → 1 with a subtle
 *      micro-screen-shake applied to THIS layer only (never document.body).
 *
 * Clicking anywhere or pressing Escape dismisses; a 9s timer is the
 * auto-dismiss fallback. ReducedMotion renders ONLY the static plaque — no
 * canvas loop, no shake. The seal landing + shake are driven imperatively
 * from the rAF loop (like the handscroll prototype), so no React state is
 * touched mid-ceremony and re-renders never fight the animation. All styles
 * are self-contained (no globals.css dependency).
 */
import { useEffect, useRef } from 'react';
import { useCeremony } from '@/lib/motion/ceremony';
import { useChrome } from '@/components/shell/ChromeProvider';

const SEAL_LAG_MS = 1750;
const DRAGON_SWEEP_MS = 2600;
const AUTO_DISMISS_MS = 9000;
const SHAKE_MS = 280;
const DRAGON_SEGS = 42;
const SPARK_CAP = 720;

const HANZI_FONT = 'var(--font-hanzi, "Noto Serif SC", "Songti SC", "STSong", serif)';

/** Self-contained micro-shake keyframes (globals.css is owned elsewhere). */
const SHAKE_CSS =
  '@keyframes ceremonyMicroShake{0%,100%{transform:translate(0,0)}' +
  '20%{transform:translate(-3px,2px)}40%{transform:translate(3px,-2px)}' +
  '60%{transform:translate(-2px,-1px)}80%{transform:translate(2px,1px)}}' +
  '.ceremony-shake-layer{animation:ceremonyMicroShake 0.26s ease-out}';

type Spark = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  a: number;
  col: string;
  drag: number;
  g: number;
};

type Burst = { t: number; x: number; y: number; col: string; fired: boolean };

/** Staggered silk-firework schedule — gold, cinnabar, celadon, bright gold. */
const BURSTS: Burst[] = [
  { t: 500, x: 0.24, y: 0.28, col: '#C69742', fired: false },
  { t: 950, x: 0.76, y: 0.24, col: '#C9463E', fired: false },
  { t: 1450, x: 0.5, y: 0.2, col: '#C69742', fired: false },
  { t: 2050, x: 0.3, y: 0.36, col: '#7FB5A3', fired: false },
  { t: 2500, x: 0.72, y: 0.34, col: '#E2B45C', fired: false },
];

export function DragonCeremony() {
  const { active, payload, dismiss } = useCeremony();
  const { reducedMotion } = useChrome();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const plaqueRef = useRef<HTMLDivElement>(null);

  // Escape dismisses.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dismiss();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active, dismiss]);

  // Auto-dismiss fallback after 9s.
  useEffect(() => {
    if (!active) return;
    const id = window.setTimeout(() => dismiss(), AUTO_DISMISS_MS);
    return () => window.clearTimeout(id);
  }, [active, dismiss]);

  // Canvas engine — dragon sweep + silk fireworks + seal slam timing.
  useEffect(() => {
    if (!active || reducedMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx0 = canvas.getContext('2d');
    if (!ctx0) return;
    const ctx: CanvasRenderingContext2D = ctx0;

    let W = 0;
    let H = 0;
    let raf = 0;
    let shakeTimer = 0;
    let sealed = false;
    const start = performance.now();
    let last = start;
    const sparks: Spark[] = [];
    const bursts: Burst[] = BURSTS.map((b) => ({ ...b, fired: false }));

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.max(1, Math.round(W * dpr));
      canvas.height = Math.max(1, Math.round(H * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    function frame(now: number) {
      raf = requestAnimationFrame(frame);
      const elapsed = now - start;
      let dt = (now - last) / 1000;
      last = now;
      if (!(dt > 0)) dt = 0;
      if (dt > 0.05) dt = 0.05;
      const f = dt * 60; // frame-normalized physics factor

      // ink-veil trail fade — old strokes decay into silk comets
      ctx.fillStyle = 'rgba(14, 11, 12, 0.22)';
      ctx.fillRect(0, 0, W, H);

      // 1. 42-segment articulated ink-and-gold dragon on a parametric S-curve
      const prog = Math.min(1.3, elapsed / DRAGON_SWEEP_MS);
      for (let i = DRAGON_SEGS - 1; i >= 0; i--) {
        const sp = prog - i * 0.016;
        if (sp < -0.05 || sp > 1.12) continue;
        const x = sp * (W + 220) - 110;
        const y =
          H * 0.5 + Math.sin(sp * Math.PI * 2.4) * (H * 0.22) + Math.cos(sp * 7 + i * 0.18) * 14;
        const radius =
          i === 0
            ? 15
            : Math.max(2.2, 15.5 * Math.sin(((DRAGON_SEGS - i) / DRAGON_SEGS) * Math.PI * 0.85));

        // sumi ink aura
        ctx.beginPath();
        ctx.arc(x, y, radius * 1.45, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(20, 16, 16, 0.55)';
        ctx.fill();

        // burnished gold spine scale (tapers toward the tail)
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = i % 3 === 0 ? '#E2B45C' : '#C69742';
        ctx.fill();

        if (i === 0) {
          // horns
          ctx.strokeStyle = '#E2B45C';
          ctx.lineWidth = 2;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(x - 4, y - 10);
          ctx.lineTo(x - 22, y - 28);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(x + 2, y - 12);
          ctx.lineTo(x - 10, y - 30);
          ctx.stroke();
          // flowing whiskers
          ctx.strokeStyle = 'rgba(226, 180, 92, 0.85)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(x + 12, y + 2);
          ctx.quadraticCurveTo(x + 36, y - 12 + Math.sin(now * 0.015) * 8, x + 54, y + 6);
          ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(x + 10, y + 7);
          ctx.quadraticCurveTo(x + 32, y + 16 + Math.sin(now * 0.012) * 6, x + 50, y + 18);
          ctx.stroke();
          // glowing amber eye
          ctx.beginPath();
          ctx.arc(x + 5, y - 4, 5.2, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 245, 214, 0.3)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(x + 5, y - 4, 3.2, 0, Math.PI * 2);
          ctx.fillStyle = '#FFF5D6';
          ctx.fill();
        }

        // gold-leaf wake sparks trailing the sweep
        if (i % 5 === 0 && sparks.length < SPARK_CAP && Math.random() < 0.35) {
          sparks.push({
            x,
            y,
            vx: (Math.random() - 0.5) * 1.8,
            vy: (Math.random() - 0.5) * 1.8 - 0.4,
            r: 1.5 + Math.random() * 1.8,
            a: 0.9,
            col: Math.random() < 0.7 ? '#E2B45C' : '#C9463E',
            drag: 0.97,
            g: 0.02,
          });
        }
      }

      // 2. staggered silk fireworks (铁树银花)
      for (let b = 0; b < bursts.length; b++) {
        const fw = bursts[b];
        if (!fw.fired && elapsed >= fw.t) {
          fw.fired = true;
          const fx = fw.x * W;
          const fy = fw.y * H;
          for (let k = 0; k < 46 && sparks.length < SPARK_CAP; k++) {
            const ang = (Math.PI * 2 * k) / 46 + (Math.random() - 0.5) * 0.1;
            const spd = 2.0 + Math.random() * 3.8;
            sparks.push({
              x: fx,
              y: fy,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd,
              r: 1.6 + Math.random() * 1.4,
              a: 1.0,
              col: fw.col,
              drag: 0.965,
              g: 0.055,
            });
          }
        }
      }

      // 3. integrate + render sparks (gravity + velocity drag)
      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.vx *= Math.pow(s.drag, f);
        s.vy = s.vy * Math.pow(s.drag, f) + s.g * f;
        s.x += s.vx * f;
        s.y += s.vy * f;
        s.a *= Math.pow(0.972, f);
        if (s.a < 0.03) {
          sparks.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = s.col;
        ctx.globalAlpha = s.a;
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // 4. carved stone seal slam at ~1.75s — imperatively stamped so no
      //    React state is touched mid-ceremony (re-render safe).
      if (!sealed && elapsed >= SEAL_LAG_MS) {
        sealed = true;
        const plaque = plaqueRef.current;
        if (plaque) {
          plaque.style.opacity = '1';
          plaque.style.transform = 'scale(1)';
        }
        const layer = layerRef.current;
        if (layer) {
          layer.classList.add('ceremony-shake-layer');
          shakeTimer = window.setTimeout(() => {
            layer.classList.remove('ceremony-shake-layer');
          }, SHAKE_MS);
        }
      }
    }

    raf = requestAnimationFrame(frame);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      if (shakeTimer) window.clearTimeout(shakeTimer);
      window.removeEventListener('resize', resize);
    };
  }, [active, reducedMotion]);

  if (!active || !payload) return null;

  return (
    <div
      ref={layerRef}
      role="presentation"
      onClick={dismiss}
      aria-label={`${payload.title} — 点击任意处返回 · Click anywhere to dismiss`}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 3000,
        cursor: 'pointer',
        background:
          'radial-gradient(ellipse at 50% 42%, rgba(22, 17, 16, 0.3) 0%, rgba(10, 8, 8, 0.55) 100%)',
      }}
    >
      <style>{SHAKE_CSS}</style>
      {!reducedMotion && (
        <canvas
          ref={canvasRef}
          aria-hidden
          style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', display: 'block' }}
        />
      )}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
          pointerEvents: 'none',
        }}
      >
        {/* reduced motion: static plaque only, already landed, no shake */}
        <div
          ref={plaqueRef}
          style={{
            textAlign: 'center',
            padding: '28px 42px',
            maxWidth: 'min(92vw, 560px)',
            background: 'rgba(18, 15, 16, 0.84)',
            border: '1px solid rgba(207, 160, 74, 0.55)',
            borderRadius: 6,
            backdropFilter: 'blur(10px)',
            WebkitBackdropFilter: 'blur(10px)',
            boxShadow: '0 24px 64px rgba(0, 0, 0, 0.65), 0 0 40px rgba(207, 160, 74, 0.16)',
            opacity: reducedMotion ? 1 : 0,
            transform: reducedMotion ? 'scale(1)' : 'scale(1.45)',
            transition: 'transform 0.38s cubic-bezier(0.18, 1.35, 0.35, 1), opacity 0.32s ease',
          }}
        >
          {/* carved stone seal 学成印证 — 2×2 stamp grid */}
          <div
            style={{
              width: 68,
              height: 68,
              margin: '0 auto 14px',
              borderRadius: 5,
              background: '#A8322D',
              color: '#FDFBF7',
              border: '2px solid rgba(253, 251, 247, 0.35)',
              boxShadow:
                'inset 0 0 0 3px #A8322D, inset 0 0 0 4.5px rgba(253, 251, 247, 0.45), 0 8px 24px rgba(168, 50, 45, 0.55)',
              display: 'grid',
              gridTemplateColumns: '1fr 1fr',
              placeItems: 'center',
              fontSize: 21,
              fontWeight: 700,
              lineHeight: 1,
              padding: 4,
              boxSizing: 'border-box',
              fontFamily: HANZI_FONT,
            }}
          >
            <span>学</span>
            <span>成</span>
            <span>印</span>
            <span>证</span>
          </div>
          <div
            style={{
              fontSize: 26,
              fontWeight: 700,
              color: '#F3EBE0',
              fontFamily: HANZI_FONT,
              lineHeight: 1.35,
            }}
          >
            {payload.title}
          </div>
          {payload.subtitle ? (
            <div style={{ fontSize: 13.5, color: '#C9BBAA', marginTop: 10, lineHeight: 1.55 }}>
              {payload.subtitle}
            </div>
          ) : null}
          <div
            style={{
              fontSize: 11.5,
              color: '#8E8275',
              marginTop: 14,
              letterSpacing: '0.04em',
            }}
          >
            点击任意处返回 · Click anywhere to return
          </div>
        </div>
      </div>
    </div>
  );
}
