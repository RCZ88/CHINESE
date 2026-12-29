'use client';

/**
 * PaperGrain — the v5.5 subtle 2.5% stationery paper texture overlay.
 *
 * One fixed full-viewport SVG with an feTurbulence fractal-noise filter.
 * `pointer-events: none` + `aria-hidden` keep it purely decorative: it can
 * never intercept clicks, hover popovers, or handwriting canvas strokes.
 * The 0.025 opacity keeps ink contrast within WCAG on both 宣纸素笺 Day
 * and 漆夜华灯 Night. Hidden entirely under prefers-reduced-motion? No —
 * it is fully static, so it stays; only *animated* ambience is reduced.
 */
export function PaperGrain() {
  return (
    <svg id="paper-grain" aria-hidden="true" focusable="false">
      <filter id="xuanNoise">
        <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="3" stitchTiles="stitch" />
        <feColorMatrix type="saturate" values="0" />
      </filter>
      <rect width="100%" height="100%" filter="url(#xuanNoise)" />
    </svg>
  );
}
