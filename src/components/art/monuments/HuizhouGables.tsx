'use client';

/**
 * HuizhouGables — 徽州 · 马头墙斋
 * Stepped whitewashed horse-head gables (马头墙) with dark tile caps on
 * every step, a Huangshan ink pine silhouette, carved stone portal and high
 * small windows — the scholar studio of the academy.
 * Anchors: Handwriting (书法台) & Reader (阅卷).
 */
export function HuizhouGables({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 155" width="280" height="155" className={className} style={{ display: 'block' }} aria-hidden="true">
      {/* Huangshan Ink Pine Silhouette Left */}
      <g style={{ stroke: 'var(--arch-roof)' }} fill="none" opacity="0.55">
        <path d="M44 146 Q48 110 42 84" strokeWidth="2.4" />
        <path d="M43 96 Q24 90 18 96 M43 88 Q62 82 68 88" strokeWidth="1.8" />
      </g>
      {/* Stepped Horse-Head Wall (马头墙) */}
      <polygon
        points="74,146 74,84 96,84 96,62 122,62 122,42 158,42 158,62 184,62 184,84 206,84 206,146"
        style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }}
        strokeWidth="1.1"
      />
      {/* Dark Tile Caps on Each Step */}
      <g style={{ stroke: 'var(--arch-roof)' }} strokeWidth="3.2" strokeLinecap="square">
        <line x1="70" y1="84" x2="96" y2="84" />
        <line x1="92" y1="62" x2="122" y2="62" />
        <line x1="118" y1="42" x2="162" y2="42" />
        <line x1="158" y1="62" x2="188" y2="62" />
        <line x1="184" y1="84" x2="210" y2="84" />
      </g>
      {/* Carved Stone Portal & High Small Windows */}
      <rect
        className="arch-glow-target"
        x="128"
        y="108"
        width="24"
        height="38"
        style={{ fill: 'var(--accent-indigo-soft)', stroke: 'var(--arch-roof)' }}
        strokeWidth="1.1"
        opacity="0.8"
      />
      <rect x="104" y="76" width="12" height="14" style={{ fill: 'var(--arch-roof)' }} opacity="0.7" />
      <rect x="164" y="76" width="12" height="14" style={{ fill: 'var(--arch-roof)' }} opacity="0.7" />
    </svg>
  );
}
