'use client';

/**
 * XiamenResidence — 厦门 · 闽南古厝
 * Minnan red-brick facade (红砖古厝) on a granite plinth, granite archway
 * door and side windows, the iconic sweeping swallowtail roof ridge (燕尾脊)
 * with forked cinnabar tips and a gold ridge ornament.
 * Anchors: Dictionary Lab (字海).
 */
export function XiamenResidence({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 155" width="280" height="155" className={className} style={{ display: 'block' }} aria-hidden="true">
      {/* Granite Stone Plinth */}
      <rect x="44" y="130" width="192" height="16" style={{ fill: 'var(--bg-recessed)', stroke: 'var(--border-strong)' }} strokeWidth="1" />
      {/* Terracotta Red-Brick Facade */}
      <rect
        x="52"
        y="76"
        width="176"
        height="54"
        style={{ fill: 'var(--arch-brick)', stroke: 'var(--arch-roof)' }}
        strokeWidth="1"
        opacity="0.86"
      />
      {/* Granite Archway Door */}
      <path
        className="arch-glow-target"
        d="M118 130 V96 Q140 84 162 96 V130 Z"
        style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }}
        strokeWidth="1.2"
        opacity="0.82"
      />
      {/* Side Granite Windows */}
      <rect x="72" y="92" width="24" height="24" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} strokeWidth="1" />
      <rect x="184" y="92" width="24" height="24" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} strokeWidth="1" />
      {/* Iconic Sweeping Swallowtail Roof Ridge (燕尾脊) */}
      <path d="M36 78 Q88 70 140 50 Q192 70 244 78 L230 82 H50 Z" style={{ fill: 'var(--arch-roof)' }} />
      <path
        d="M44 58 Q92 62 140 44 Q188 62 236 58"
        fill="none"
        style={{ stroke: 'var(--accent-cinnabar)' }}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Forked Swallowtail Tips */}
      <path d="M44 58 L30 48 M44 58 L34 62" style={{ stroke: 'var(--accent-cinnabar)' }} strokeWidth="2" strokeLinecap="round" />
      <path d="M236 58 L250 48 M236 58 L246 62" style={{ stroke: 'var(--accent-cinnabar)' }} strokeWidth="2" strokeLinecap="round" />
      <circle cx="140" cy="41" r="3" style={{ fill: 'var(--accent-gold)' }} />
    </svg>
  );
}
