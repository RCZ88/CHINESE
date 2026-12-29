'use client';

/**
 * XianPagoda — 西安 · 雁塔演武
 * 5-tier tapering Tang brick pagoda (大雁塔) with arched gateways glowing
 * ochre on every tier and a bronze finial spire (塔刹) — the drill court and
 * examination hall of the academy.
 * Anchors: Practice (演练) & Exams (考场).
 */
export function XianPagoda({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 280 155" width="280" height="155" className={className} style={{ display: 'block' }} aria-hidden="true">
      <rect x="76" y="138" width="128" height="10" style={{ fill: 'var(--bg-recessed)', stroke: 'var(--border-strong)' }} />
      {/* Tier 1 */}
      <rect x="92" y="114" width="96" height="24" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} />
      <path className="arch-glow-target" d="M132 138 V124 Q140 118 148 124 V138 Z" style={{ fill: 'var(--accent-ochre)' }} opacity="0.65" />
      <path d="M84 114 H196 L188 109 H92 Z" style={{ fill: 'var(--arch-roof)' }} />
      {/* Tier 2 */}
      <rect x="100" y="90" width="80" height="19" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} />
      <path d="M92 90 H188 L180 85 H100 Z" style={{ fill: 'var(--arch-roof)' }} />
      {/* Tier 3 */}
      <rect x="108" y="68" width="64" height="17" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} />
      <path d="M100 68 H180 L172 63 H108 Z" style={{ fill: 'var(--arch-roof)' }} />
      {/* Tier 4 */}
      <rect x="115" y="48" width="50" height="15" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} />
      <path d="M108 48 H172 L165 44 H115 Z" style={{ fill: 'var(--arch-roof)' }} />
      {/* Tier 5 & Bronze Finial Spire (塔刹) */}
      <rect x="122" y="31" width="36" height="13" style={{ fill: 'var(--arch-wall)', stroke: 'var(--border-strong)' }} />
      <path d="M116 31 L140 20 L164 31 Z" style={{ fill: 'var(--arch-roof)' }} />
      <line x1="140" y1="20" x2="140" y2="9" style={{ stroke: 'var(--accent-gold)' }} strokeWidth="1.8" />
      <circle cx="140" cy="12" r="2.2" style={{ fill: 'var(--accent-gold)' }} />
    </svg>
  );
}
