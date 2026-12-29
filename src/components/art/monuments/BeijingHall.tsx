'use client';

/**
 * BeijingHall — 北京 · 太和书院
 * Double-eaved hip-and-gable imperial hall (重檐歇山顶) on a 3-tier marble
 * terrace, vermillion pillars, glowing interior, gold dougong eaves.
 * Anchors: Dashboard (书院总览). Token-aware: every fill/stroke is a v5.5
 * CSS custom property (see globals.css --arch-* / --accent-*).
 */
export function BeijingHall({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 155" width="280" height="155" className={className} style={{ display: 'block' }} aria-hidden="true">
      {/* Horizon mist */}
      <path d="M0 120 Q70 98 140 112 T280 105 L280 155 L0 155 Z" style={{ fill: 'var(--bg-recessed)' }} opacity="0.55" />
      {/* 3-Tier Marble Terrace Balustrade */}
      <rect x="24" y="136" width="232" height="12" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} strokeWidth="0.9" />
      <rect x="40" y="125" width="200" height="11" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} strokeWidth="0.9" />
      <rect x="56" y="115" width="168" height="10" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} strokeWidth="0.9" />
      {/* Central Imperial Stair Ramp */}
      <rect x="122" y="115" width="36" height="33" style={{ fill: 'var(--bg-recessed)', stroke: 'var(--border-strong)' }} strokeWidth="0.8" />
      <line x1="128" y1="122" x2="152" y2="122" style={{ stroke: 'var(--border-strong)' }} strokeWidth="0.6" />
      <line x1="128" y1="130" x2="152" y2="130" style={{ stroke: 'var(--border-strong)' }} strokeWidth="0.6" />
      <line x1="128" y1="138" x2="152" y2="138" style={{ stroke: 'var(--border-strong)' }} strokeWidth="0.6" />
      {/* Vermilion Pillared Hall */}
      <rect
        x="64"
        y="78"
        width="152"
        height="37"
        style={{ fill: 'var(--accent-cinnabar)', stroke: 'var(--arch-roof)' }}
        strokeWidth="0.9"
        opacity="0.88"
      />
      <g style={{ stroke: 'var(--accent-gold)' }} strokeWidth="1.2" opacity="0.72">
        <line x1="82" y1="78" x2="82" y2="115" />
        <line x1="104" y1="78" x2="104" y2="115" />
        <line x1="126" y1="78" x2="126" y2="115" />
        <line x1="154" y1="78" x2="154" y2="115" />
        <line x1="176" y1="78" x2="176" y2="115" />
        <line x1="198" y1="78" x2="198" y2="115" />
      </g>
      {/* Glowing Hall Interior */}
      <rect className="arch-glow-target" x="128" y="88" width="24" height="27" style={{ fill: 'var(--accent-gold)' }} opacity="0.55" />
      {/* Lower Eave & Dougong Bracket Frieze */}
      <path d="M40 78 Q140 60 240 78 L226 82 H54 Z" style={{ fill: 'var(--accent-gold)', stroke: 'var(--arch-roof)' }} strokeWidth="1" />
      <rect x="76" y="56" width="128" height="14" style={{ fill: 'var(--accent-cinnabar)' }} opacity="0.85" />
      {/* Upper Double-Eave Imperial Roof */}
      <path d="M56 58 Q140 24 224 58 L206 62 H74 Z" style={{ fill: 'var(--accent-gold)', stroke: 'var(--arch-roof)' }} strokeWidth="1.1" />
      <line x1="94" y1="36" x2="186" y2="36" style={{ stroke: 'var(--arch-roof)' }} strokeWidth="2" />
      <circle cx="94" cy="34" r="2.2" style={{ fill: 'var(--accent-gold)' }} />
      <circle cx="186" cy="34" r="2.2" style={{ fill: 'var(--accent-gold)' }} />
    </svg>
  );
}
