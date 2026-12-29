'use client';

/**
 * ChongqingStilthouse — 重庆 · 吊脚吟阁
 * Cliffside timber stilt-house (吊脚楼): stone cliff piers, timber stilts,
 * two stacked lantern-lit stories with upturned eaves, hanging amber
 * lanterns, and river reflections below.
 * Anchors: Speaking (音律) & AI Tutor (问师).
 */
export function ChongqingStilthouse({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 155" width="280" height="155" className={className} style={{ display: 'block' }} aria-hidden="true">
      {/* River Base & Amber Reflections */}
      <rect x="0" y="132" width="280" height="23" style={{ fill: 'var(--arch-water)' }} opacity="0.8" />
      <line x1="94" y1="140" x2="132" y2="140" style={{ stroke: 'var(--accent-gold)' }} strokeWidth="1.6" opacity="0.55" />
      <line x1="152" y1="145" x2="196" y2="145" style={{ stroke: 'var(--accent-gold)' }} strokeWidth="1.4" opacity="0.45" />
      {/* Stone Cliff Piers & Stilts */}
      <polygon points="56,132 76,104 214,104 228,132" style={{ fill: 'var(--bg-recessed)', stroke: 'var(--border-strong)' }} />
      <g style={{ stroke: 'var(--arch-wood)' }} strokeWidth="2.2">
        <line x1="88" y1="104" x2="88" y2="132" />
        <line x1="120" y1="104" x2="120" y2="132" />
        <line x1="160" y1="104" x2="160" y2="132" />
        <line x1="192" y1="104" x2="192" y2="132" />
      </g>
      {/* Stacked Timber Stories */}
      <rect x="74" y="72" width="132" height="32" style={{ fill: 'var(--arch-wood)', stroke: 'var(--arch-roof)' }} strokeWidth="1" opacity="0.9" />
      <rect className="arch-glow-target" x="90" y="80" width="22" height="16" style={{ fill: 'var(--accent-gold)' }} opacity="0.72" />
      <rect className="arch-glow-target" x="129" y="80" width="22" height="16" style={{ fill: 'var(--accent-gold)' }} opacity="0.72" />
      <rect className="arch-glow-target" x="168" y="80" width="22" height="16" style={{ fill: 'var(--accent-gold)' }} opacity="0.72" />
      <path d="M62 72 Q140 58 218 72 L208 75 H72 Z" style={{ fill: 'var(--arch-roof)' }} />
      {/* Upper Story & Eave */}
      <rect x="92" y="42" width="96" height="26" style={{ fill: 'var(--arch-wood)', stroke: 'var(--arch-roof)' }} strokeWidth="1" opacity="0.88" />
      <rect className="arch-glow-target" x="114" y="49" width="52" height="14" style={{ fill: 'var(--accent-gold)' }} opacity="0.65" />
      <path d="M80 42 Q140 20 200 42 L190 46 H90 Z" style={{ fill: 'var(--arch-roof)' }} />
      {/* Hanging Amber Lanterns */}
      <circle cx="72" cy="79" r="3" style={{ fill: 'var(--accent-cinnabar)' }} />
      <circle cx="208" cy="79" r="3" style={{ fill: 'var(--accent-cinnabar)' }} />
    </svg>
  );
}
