'use client';

/**
 * PageMotif (V5.8 §1.4) — the twelve lightweight animated SVG living motifs
 * from the design studio (Tab 2), one per page, rendered inside each page's
 * header/hero badge over the living koi pond. All motion is CSS-driven
 * (motif-pulse / scan / dash / float) so the master Motion toggle and
 * prefers-reduced-motion freeze them for free.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';

export type PageMotifId =
  | 'dashboard'
  | 'learn'
  | 'reader'
  | 'dictionary'
  | 'handwriting'
  | 'speaking'
  | 'ocr'
  | 'tutor'
  | 'relay'
  | 'practice'
  | 'progress'
  | 'notes'
  | 'atlas'
  | 'review'
  | 'exams'
  | 'context'
  | 'settings';

const MOTIF_SVG: Record<PageMotifId, React.ReactNode> = {
  // Dashboard — floating courtyard lantern ring + brushed-ink mastery arc
  dashboard: (
    <>
      <circle cx="44" cy="36" r="22" fill="none" stroke="var(--gold)" strokeWidth="1.5" strokeDasharray="90 48" className="motif-dash" />
      <circle cx="44" cy="36" r="10" fill="var(--cinnabar-soft)" stroke="var(--cinnabar)" className="motif-pulse" />
    </>
  ),
  // Learn network — pulsing meridian constellation with synapse spark
  learn: (
    <>
      <path d="M18 48 L44 22 L70 46" fill="none" stroke="var(--gold)" strokeWidth="1.4" strokeDasharray="5 4" className="motif-dash" />
      <circle cx="18" cy="48" r="5" fill="var(--jade)" />
      <circle cx="44" cy="22" r="6" fill="var(--gold-bright)" className="motif-pulse" />
      <circle cx="70" cy="46" r="5" fill="var(--cinnabar)" />
    </>
  ),
  // Reader — unrolling xuan-paper scroll
  reader: (
    <>
      <rect x="20" y="16" width="48" height="40" rx="4" fill="var(--wash-wall)" stroke="var(--ink-primary)" strokeWidth="1.3" />
      <line x1="28" y1="28" x2="60" y2="28" stroke="var(--ink-secondary)" strokeWidth="1.5" />
      <line x1="28" y1="38" x2="54" y2="38" stroke="var(--gold)" strokeWidth="1.5" className="motif-pulse" />
      <line x1="28" y1="48" x2="46" y2="48" stroke="var(--ink-secondary)" strokeWidth="1.5" />
    </>
  ),
  // Dictionary — jade seal lens with ripple
  dictionary: (
    <>
      <circle cx="40" cy="34" r="16" fill="none" stroke="var(--jade)" strokeWidth="1.4" className="motif-pulse" />
      <circle cx="40" cy="34" r="9" fill="var(--jade-soft)" stroke="var(--gold)" strokeWidth="1.4" />
      <line x1="47" y1="41" x2="62" y2="54" stroke="var(--gold-bright)" strokeWidth="2.4" strokeLinecap="round" />
    </>
  ),
  // Handwriting — wet-ink brush stroke over Tian-Zi-Ge
  handwriting: (
    <>
      <rect x="22" y="14" width="44" height="44" fill="none" stroke="var(--strong)" strokeDasharray="3 3" />
      <line x1="44" y1="14" x2="44" y2="58" stroke="var(--hairline)" />
      <line x1="22" y1="36" x2="66" y2="36" stroke="var(--hairline)" />
      <path d="M28 46 Q44 18 60 44" fill="none" stroke="var(--ink-primary)" strokeWidth="3" strokeLinecap="round" strokeDasharray="50" className="motif-dash" />
    </>
  ),
  // Speaking — silk-ribbon tone waveform
  speaking: (
    <>
      <path d="M14 38 Q26 16 38 38 T62 38 T76 28" fill="none" stroke="var(--gold-bright)" strokeWidth="2" strokeLinecap="round" className="motif-float" />
      <path d="M14 44 Q28 28 42 44 T74 36" fill="none" stroke="var(--cinnabar)" strokeWidth="1.3" opacity="0.7" />
    </>
  ),
  // Photo OCR — stone-rubbing scan beam over 拓
  ocr: (
    <>
      <rect x="24" y="16" width="40" height="40" rx="5" fill="var(--wash-wall)" stroke="var(--ink-secondary)" />
      <text x="44" y="42" textAnchor="middle" fill="var(--ink-primary)" fontSize="18" className="font-hanzi">
        拓
      </text>
      <line x1="20" y1="36" x2="68" y2="36" stroke="var(--gold-bright)" strokeWidth="2" className="motif-scan" />
    </>
  ),
  // AI tutor — breathing scholar oil-lamp
  tutor: (
    <>
      <path d="M32 48 H56 L50 56 H38 Z" fill="var(--gold)" />
      <path d="M44 24 Q52 34 44 44 Q36 34 44 24 Z" fill="var(--gold-bright)" className="motif-pulse" />
      <circle cx="44" cy="16" r="2" fill="var(--cinnabar)" className="motif-float" />
    </>
  ),
  // AI bridge relay — round-by-round packet spine
  relay: (
    <>
      <line x1="44" y1="14" x2="44" y2="58" stroke="var(--indigo)" strokeWidth="2" strokeDasharray="4 4" className="motif-dash" />
      <circle cx="44" cy="20" r="4.5" fill="var(--jade)" />
      <circle cx="44" cy="36" r="5" fill="var(--gold-bright)" className="motif-pulse" />
      <circle cx="44" cy="52" r="4.5" fill="var(--cinnabar)" />
    </>
  ),
  // Practice — spring-press seal stamp
  practice: (
    <>
      <rect x="26" y="16" width="36" height="40" rx="6" fill="var(--cinnabar-soft)" stroke="var(--cinnabar)" strokeWidth="1.6" className="motif-pulse" />
      <text x="44" y="42" textAnchor="middle" fill="var(--cinnabar)" fontSize="16" className="font-hanzi">
        印
      </text>
    </>
  ),
  // Progress — ink-wash ridge with summit beacon
  progress: (
    <>
      <path d="M12 54 L30 28 L46 42 L60 20 L76 54 Z" fill="var(--wash-roof)" stroke="var(--ink-secondary)" strokeWidth="1.3" />
      <circle cx="60" cy="20" r="3.5" fill="var(--gold-bright)" className="motif-pulse" />
    </>
  ),
  // Notes — layered bamboo slips
  notes: (
    <g className="motif-float">
      <rect x="24" y="16" width="10" height="40" rx="2" fill="var(--gold-soft)" stroke="var(--gold)" />
      <rect x="39" y="18" width="10" height="38" rx="2" fill="var(--jade-soft)" stroke="var(--jade)" />
      <rect x="54" y="16" width="10" height="40" rx="2" fill="var(--gold-soft)" stroke="var(--gold)" />
    </g>
  ),
  // Atlas — the four courtyards seen from above (wing compass)
  atlas: (
    <>
      <circle cx="44" cy="36" r="20" fill="none" stroke="var(--gold)" strokeWidth="1.4" className="motif-pulse" />
      <path d="M44 16 V56 M24 36 H64" stroke="var(--gold)" strokeWidth="0.9" opacity="0.6" />
      <circle cx="44" cy="36" r="4" fill="var(--cinnabar)" className="motif-pulse" />
    </>
  ),
  // Review — blind wax-seal card front
  review: (
    <>
      <rect x="22" y="14" width="44" height="44" rx="5" fill="var(--wash-wall)" stroke="var(--ink-secondary)" />
      <rect x="40" y="28" width="12" height="12" rx="2" fill="var(--cinnabar-soft)" stroke="var(--cinnabar)" strokeWidth="1.4" className="motif-pulse" transform="rotate(-8 46 34)" />
    </>
  ),
  // Exams — verification ribbon + seal
  exams: (
    <>
      <path d="M26 18 H62 V46 L56 42 L50 46 L44 42 L38 46 L32 42 L26 46 Z" fill="var(--wash-wall)" stroke="var(--ink-secondary)" strokeWidth="1.3" />
      <circle cx="44" cy="28" r="5" fill="var(--gold-soft)" stroke="var(--gold-bright)" strokeWidth="1.3" className="motif-pulse" />
    </>
  ),
  // Context — pack import/export ledger
  context: (
    <>
      <rect x="24" y="14" width="40" height="18" rx="3" fill="var(--indigo-soft)" stroke="var(--indigo)" strokeWidth="1.2" />
      <rect x="24" y="38" width="40" height="18" rx="3" fill="var(--jade-soft)" stroke="var(--jade)" strokeWidth="1.2" />
      <path d="M30 23 H48 M30 47 H52" stroke="var(--ink-secondary)" strokeWidth="1.4" />
      <path d="M44 32 v6 m-4 -3 l4 3 l4 -3" fill="none" stroke="var(--gold-bright)" strokeWidth="1.4" className="motif-pulse" />
    </>
  ),
  // Settings — workshop gear + caliper
  settings: (
    <>
      <circle cx="40" cy="34" r="12" fill="none" stroke="var(--ink-secondary)" strokeWidth="1.6" className="motif-float" />
      <circle cx="40" cy="34" r="4.5" fill="none" stroke="var(--gold)" strokeWidth="1.6" />
      <path d="M40 18 V24 M40 44 V50 M24 34 H30 M50 34 H56" stroke="var(--gold-bright)" strokeWidth="1.6" strokeLinecap="round" />
    </>
  ),
};

const MOTIF_ZH: Record<PageMotifId, string> = {
  dashboard: '书院总览',
  learn: '经络课图',
  reader: '阅卷',
  dictionary: '字海',
  handwriting: '书法台',
  speaking: '音律',
  ocr: '拓印',
  tutor: '问师',
  relay: '灵枢',
  practice: '演练',
  progress: '考工记',
  notes: '藏书阁',
  atlas: '书院行图',
  review: '温故',
  exams: '考场',
  context: '溯源',
  settings: '工坊',
};

export function PageMotif({
  page,
  size = 64,
  showLabel = true,
  className,
}: {
  page: PageMotifId;
  size?: number;
  showLabel?: boolean;
  className?: string;
}) {
  const glyph = MOTIF_SVG[page];
  if (!glyph) return null;
  return (
    <span
      className={cn('glass-static inline-flex shrink-0 items-center gap-2 px-2 py-1.5', className)}
      aria-hidden
      data-page-motif={page}
    >
      <svg width={size} height={Math.round(size * 0.72)} viewBox="0 0 88 72" className="block">
        {glyph}
      </svg>
      {showLabel && <span className="font-hanzi text-[13px] font-semibold text-ink-2">{MOTIF_ZH[page]}</span>}
    </span>
  );
}
