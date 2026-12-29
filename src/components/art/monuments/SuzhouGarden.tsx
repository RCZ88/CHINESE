'use client';

/**
 * SuzhouGarden — 苏州 · 园林水榭
 * Whitewashed courtyard wall (粉墙黛瓦), circular Moon Gate (月亮门) framing
 * bamboo, octagonal lattice window (花窗), upturned flying eave pavilion
 * roof over water reflections.
 * Anchors: Lesson Network (经络课图).
 */
export function SuzhouGarden({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 155" width="280" height="155" className={className} style={{ display: 'block' }} aria-hidden="true">
      {/* Water Reflection Base */}
      <rect x="0" y="132" width="280" height="23" style={{ fill: 'var(--arch-water)' }} opacity="0.7" />
      <line x1="50" y1="141" x2="120" y2="141" style={{ stroke: 'var(--accent-jade)' }} strokeWidth="0.8" opacity="0.45" />
      <line x1="160" y1="146" x2="230" y2="146" style={{ stroke: 'var(--accent-jade)' }} strokeWidth="0.8" opacity="0.45" />
      {/* Whitewashed Courtyard Wall (粉墙黛瓦) */}
      <rect x="30" y="64" width="220" height="68" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} strokeWidth="1" />
      {/* Dark Tile Wall Cap */}
      <path d="M24 64 L34 57 H246 L256 64 Z" style={{ fill: 'var(--arch-roof)' }} />
      {/* Circular Moon Gate (月亮门) */}
      <circle cx="104" cy="102" r="27" style={{ fill: 'var(--bg-recessed)', stroke: 'var(--arch-roof)' }} strokeWidth="1.4" />
      {/* Bamboo Framed Inside Moon Gate */}
      <g style={{ stroke: 'var(--accent-jade)' }} strokeWidth="1.4" fill="none" opacity="0.8">
        <path d="M98 128 Q101 102 97 80" />
        <path d="M108 128 Q112 106 109 84" />
        <path d="M98 96 Q88 92 84 96" strokeWidth="1.1" />
        <path d="M109 92 Q120 88 124 92" strokeWidth="1.1" />
      </g>
      {/* Octagonal Suzhou Lattice Window (花窗) */}
      <polygon
        className="arch-glow-target"
        points="184,82 204,82 214,92 214,110 204,120 184,120 174,110 174,92"
        style={{ fill: 'var(--accent-jade-soft)', stroke: 'var(--arch-roof)' }}
        strokeWidth="1.2"
        opacity="0.85"
      />
      <line x1="174" y1="101" x2="214" y2="101" style={{ stroke: 'var(--arch-roof)' }} strokeWidth="0.8" />
      <line x1="194" y1="82" x2="194" y2="120" style={{ stroke: 'var(--arch-roof)' }} strokeWidth="0.8" />
      {/* Upturned Flying Eave Pavilion Roof Behind Wall */}
      <path d="M148 57 Q194 26 244 57 Q220 50 194 49 Q168 50 148 57 Z" style={{ fill: 'var(--arch-roof)' }} />
    </svg>
  );
}
