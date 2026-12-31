'use client';

/**
 * LivingWorldCanvas — the full-viewport 60fps koi pond (V5.8 §1.1/§1.4).
 *
 * Renders behind the app shell (`position: fixed; z-index: 0`), visible
 * through every translucent Glass Sanctuary surface. Art contract:
 *  - soft pond gradient + drifting caustic light patches
 *  - three koi (chain-of-segments spine, tail wiggle, kohaku/orin/platinum
 *    coloring, drop shadow) swimming slow lissajous lanes
 *  - two bobbing lotus pads + a slow blossom
 *  - click anywhere → an expanding ripple ring (pointer-events pass through)
 *  - gust impulses kick a surface shimmer
 *
 * Discipline (same as the diorama rig): dt clamped to <= 0.05s, loop paused
 * on document.hidden, one static frame under the master Motion toggle or
 * prefers-reduced-motion. Colors are read from CSS vars so Twilight/Dawn
 * themes both work, and re-resolve when the html class flips.
 */
import * as React from 'react';
import { motionDisabled, onGust } from '@/lib/motion/gust';

type Koi = {
  lane: number;
  speed: number;
  phase: number;
  size: number;
  palette: 'kohaku' | 'orin' | 'platinum';
  depth: number;
  segments: { x: number; y: number }[];
};

type Ripple = { x: number; y: number; r: number; alpha: number };

const KOI_COLORS = {
  kohaku: { body: '#f6f1e7', patch: 'var-koi-vermilion', patchFallback: '#c9572c' },
  orin: { body: '#2c2a26', patch: 'gold', patchFallback: '#b5792e' },
  platinum: { body: '#d9d6cc', patch: 'none', patchFallback: '#9aa0a6' },
} as const;

export function LivingWorldCanvas() {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);

  React.useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let w = 0;
    let h = 0;
    let dpr = 1;
    let raf = 0;
    let last = performance.now();
    let t = 0;
    let running = true;
    let gust = 0;
    const ripples: Ripple[] = [];

    // theme-var reader — re-resolves when .dark flips
    const cssVar = (name: string, fallback: string): string => {
      const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
      return v || fallback;
    };

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth;
      h = window.innerHeight;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    // --- koi: three fish on lissajous lanes ------------------------------
    const koi: Koi[] = [
      { lane: 0, speed: 0.055, phase: 0.0, size: 15, palette: 'kohaku', depth: 1, segments: [] },
      { lane: 1, speed: 0.042, phase: 2.1, size: 11, palette: 'orin', depth: 0.8, segments: [] },
      { lane: 2, speed: 0.068, phase: 4.4, size: 8, palette: 'platinum', depth: 0.65, segments: [] },
    ].map((k) => ({ ...k, segments: Array.from({ length: 10 }, () => ({ x: -999, y: -999 })) })) as Koi[];

    const koiHead = (k: Koi, time: number): { x: number; y: number; angle: number } => {
      const lanePhase = time * k.speed + k.phase;
      const yBand = h * (0.52 + 0.3 * k.lane / 2) + Math.sin(lanePhase * 1.7 + k.lane) * h * 0.09;
      const x = (Math.sin(lanePhase * 0.61 + k.lane * 2.4) * 0.5 + 0.5) * (w + 240) - 120;
      const y = yBand + Math.sin(lanePhase * 1.13) * 26 + (k.lane - 1) * h * 0.07;
      const angle = Math.cos(lanePhase * 0.61 + k.lane * 2.4) > 0 ? 0 : Math.PI; // facing travel dir
      return { x, y, angle };
    };

    // --- static frame ------------------------------------------------------
    const drawPondBase = () => {
      const deep = cssVar('--pond-deep', '#17211f');
      const edge = cssVar('--pond-edge', '#2e2c27');
      const grad = ctx.createLinearGradient(0, 0, 0, h);
      grad.addColorStop(0, edge);
      grad.addColorStop(0.55, deep);
      grad.addColorStop(1, edge);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // caustic light patches
      const orb = cssVar('--orb-color', '#f4e6c8');
      for (let i = 0; i < 4; i++) {
        const cx = w * (0.2 + 0.22 * i) + Math.sin(t * 0.11 + i * 1.9) * 46;
        const cy = h * (0.42 + 0.13 * ((i * 7) % 3)) + Math.cos(t * 0.09 + i) * 30;
        const r = Math.min(w, h) * (0.16 + 0.05 * ((i * 3) % 2));
        const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
        const isDark = document.documentElement.classList.contains('dark');
        rg.addColorStop(0, withAlpha(orb, isDark ? 0.05 : 0.1));
        rg.addColorStop(1, withAlpha(orb, 0));
        ctx.fillStyle = rg;
        ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      }
    };

    const withAlpha = (color: string, alpha: number): string => {
      if (color.startsWith('#') && (color.length === 7 || color.length === 9)) {
        const r = parseInt(color.slice(1, 3), 16);
        const g = parseInt(color.slice(3, 5), 16);
        const b = parseInt(color.slice(5, 7), 16);
        return `rgba(${r}, ${g}, ${b}, ${alpha})`;
      }
      return color;
    };

    const drawKoi = (k: Koi) => {
      const head = koiHead(k, t);
      // spine: head first, each segment eases toward the one before it
      k.segments[0].x = head.x;
      k.segments[0].y = head.y;
      for (let i = 1; i < k.segments.length; i++) {
        const prev = k.segments[i - 1];
        const seg = k.segments[i];
        const dx = seg.x - prev.x;
        const dy = seg.y - prev.y;
        const dist = Math.hypot(dx, dy) || 1;
        const want = k.size * (1 - i / (k.segments.length + 3));
        const wig = Math.sin(t * 5 * k.speed * 20 + i * 0.9) * k.size * 0.16;
        const targetX = prev.x + (dx / dist) * want;
        const targetY = prev.y + (dy / dist) * want + wig;
        seg.x += (targetX - seg.x) * 0.6;
        seg.y += (targetY - seg.y) * 0.6;
      }

      const colors = KOI_COLORS[k.palette];
      const bodyBase = k.palette === 'kohaku' ? '#f3ecdd' : k.palette === 'orin' ? '#33302a' : '#d6d2c6';
      const isDark = document.documentElement.classList.contains('dark');
      const bodyAlpha = 0.5 + 0.25 * k.depth;

      // shadow
      ctx.save();
      ctx.fillStyle = `rgba(0, 0, 0, ${isDark ? 0.2 : 0.1})`;
      for (let i = 0; i < k.segments.length; i++) {
        const s = k.segments[i];
        const r = k.size * (1 - i / (k.segments.length + 2)) * 0.92;
        ctx.beginPath();
        ctx.ellipse(s.x + 3, s.y + 7, r, r * 0.7, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // body — chain of fading circles, head biggest
      for (let i = 0; i < k.segments.length; i++) {
        const s = k.segments[i];
        const r = k.size * (1 - i / (k.segments.length + 2));
        ctx.beginPath();
        ctx.fillStyle = withAlpha(bodyBase, bodyAlpha);
        ctx.arc(s.x, s.y, r, 0, Math.PI * 2);
        ctx.fill();
        // kohaku patch on the front third
        if (k.palette === 'kohaku' && i > 0 && i < 4) {
          ctx.beginPath();
          ctx.fillStyle = withAlpha(KOI_COLORS.kohaku.patchFallback, bodyAlpha);
          ctx.ellipse(s.x, s.y, r * 0.55, r * 0.45, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        if (k.palette === 'orin' && i === 1) {
          ctx.beginPath();
          ctx.fillStyle = withAlpha(KOI_COLORS.orin.patchFallback, bodyAlpha);
          ctx.ellipse(s.x, s.y, r * 0.5, r * 0.4, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // tail fin — oscillating triangle behind the last segment
      const tail = k.segments[k.segments.length - 1];
      const prev = k.segments[k.segments.length - 2] ?? tail;
      const ang = Math.atan2(tail.y - prev.y, tail.x - prev.x);
      const flap = Math.sin(t * 6 + k.phase) * 0.5;
      ctx.save();
      ctx.translate(tail.x, tail.y);
      ctx.rotate(ang + flap);
      ctx.beginPath();
      ctx.fillStyle = withAlpha(bodyBase, bodyAlpha * 0.8);
      ctx.moveTo(0, 0);
      ctx.lineTo(k.size * 1.5, -k.size * 0.7);
      ctx.lineTo(k.size * 1.5, k.size * 0.7);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // eyes
      const eyeAngle = head.angle;
      const headSeg = k.segments[0];
      ctx.fillStyle = 'rgba(26, 29, 33, 0.75)';
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(
          headSeg.x + Math.cos(eyeAngle + side * 0.9) * k.size * 0.55,
          headSeg.y + Math.sin(eyeAngle + side * 0.9) * k.size * 0.55,
          k.size * 0.12,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }
    };

    const drawLotus = () => {
      const pad = (cx: number, cy: number, r: number, phase: number) => {
        const bob = Math.sin(t * 0.5 + phase) * 2.5;
        const jade = cssVar('--jade', '#4ca38c');
        ctx.save();
        ctx.translate(cx, cy + bob);
        ctx.fillStyle = withAlpha(jade, 0.34);
        ctx.beginPath();
        ctx.ellipse(0, 0, r, r * 0.34, 0, 0, Math.PI * 2);
        ctx.fill();
        // leaf notch
        ctx.strokeStyle = withAlpha(jade, 0.5);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(r, -r * 0.08);
        ctx.stroke();
        ctx.restore();
      };
      pad(w * 0.16, h * 0.86, Math.min(w, h) * 0.055, 0);
      pad(w * 0.86, h * 0.72, Math.min(w, h) * 0.042, 1.7);
      pad(w * 0.62, h * 0.93, Math.min(w, h) * 0.036, 3.1);
    };

    const drawRipples = () => {
      for (let i = ripples.length - 1; i >= 0; i--) {
        const rp = ripples[i];
        rp.r += 2.4;
        rp.alpha -= 0.012;
        if (rp.alpha <= 0) {
          ripples.splice(i, 1);
          continue;
        }
        ctx.beginPath();
        ctx.strokeStyle = `rgba(226, 179, 90, ${rp.alpha})`;
        ctx.lineWidth = 1.1;
        ctx.ellipse(rp.x, rp.y, rp.r, rp.r * 0.36, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    };

    const drawStatic = () => {
      drawPondBase();
      for (const k of koi) {
        // pre-seed the spine on first paint so the static frame shows fish
        const head = koiHead(k, t);
        k.segments[0] = { x: head.x, y: head.y };
        for (let i = 1; i < k.segments.length; i++) {
          k.segments[i] = { x: k.segments[i - 1].x - k.size * 0.7, y: k.segments[i - 1].y };
        }
      }
      for (const k of koi) drawKoi(k);
      drawLotus();
    };

    const frame = (now: number) => {
      if (!running) return;
      const dt = Math.min(Math.max((now - last) / 1000, 0), 0.05);
      last = now;
      if (!document.hidden) {
        t += dt;
        gust = Math.max(0, gust - dt * 1.4);
        drawPondBase();
        for (const k of koi) drawKoi(k);
        drawLotus();
        drawRipples();
        if (gust > 0.02) {
          // surface shimmer sweep while a gust decays
          ctx.save();
          ctx.globalAlpha = Math.min(gust * 0.12, 0.12);
          const g = ctx.createLinearGradient(0, 0, w, 0);
          g.addColorStop(0, 'rgba(226, 179, 90, 0)');
          g.addColorStop(0.5, 'rgba(226, 179, 90, 1)');
          g.addColorStop(1, 'rgba(226, 179, 90, 0)');
          ctx.fillStyle = g;
          ctx.fillRect(0, h * 0.3 + Math.sin(t * 2) * 8, w, 2);
          ctx.restore();
        }
      }
      raf = requestAnimationFrame(frame);
    };

    const onPointerDown = (e: PointerEvent) => {
      if (ripples.length < 24) ripples.push({ x: e.clientX, y: e.clientY, r: 6, alpha: 0.5 });
    };
    const offGust = onGust((g) => {
      gust = Math.min(gust + g.strength, 2.2);
    });
    const onResize = () => {
      resize();
      drawStatic();
    };

    resize();
    if (motionDisabled()) {
      // frozen world: ONE static frame, no loop (honest pause, not a hidden loop)
      drawStatic();
      window.addEventListener('resize', onResize);
      return () => {
        running = false;
        cancelAnimationFrame(raf);
        window.removeEventListener('resize', onResize);
        offGust();
      };
    }
    drawStatic();
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('resize', onResize);
    raf = requestAnimationFrame(frame);

    return () => {
      running = false;
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('resize', onResize);
      offGust();
    };
  }, []);

  return (
    <canvas
      id="living-world-canvas"
      ref={canvasRef}
      aria-hidden
      className="pointer-events-none fixed inset-0 z-0 h-dvh w-screen"
    />
  );
}
