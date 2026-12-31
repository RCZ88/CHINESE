'use client';

/**
 * WingLandmarks — the four kinetic pan-Chinese landmark elevations.
 *
 * ONE component, four kinds: <WingLandmark kind="beijing" /> (also 'suzhou' |
 * 'huizhou' | 'xian'). Ported verbatim from the V5 variant-3 reference
 * WING_SVGS grammar — viewBox "0 0 280 124", 1.5px primary contours, 0.9px
 * secondary lattice, horizon baseline y=106, two-tone ink-wash fills — with
 * the bespoke micro-animation hooks (.anim-lantern-l/.anim-glow/.anim-mist/
 * .gate-seam-glow, .anim-ripple-1/-2/.anim-shimmer/.anim-bamboo/
 * .moongate-rim, .anim-lamp/.anim-petal/.huizhou-window, .anim-arm-outer/
 * .anim-arm-inner/.anim-bell-l/-r) wired to the keyframes in globals.css.
 *
 * All colors resolve from day/night tokens (--text-ink family, --accent-gold,
 * --accent-gold-bright, --accent-cinnabar, --accent-cinnabar-deep,
 * --accent-jade, --wash-roof/--wash-wall/--window-glow) so both polarities
 * and the classic skin stay coherent. SVGs are aria-hidden decoration.
 */
import type { JSX } from 'react';
import type { WingLandmarkKind } from '@/lib/nav/wings';

const INK = 'var(--text-ink)';
const INK2 = 'var(--text-secondary)';
const GOLD = 'var(--accent-gold)';
const GOLD_BRIGHT = 'var(--accent-gold-bright)';
const CINNABAR = 'var(--accent-cinnabar)';
const CINNABAR_DEEP = 'var(--accent-cinnabar-deep)';
const JADE = 'var(--accent-jade)';
const WASH_ROOF = 'var(--wash-roof)';
const WASH_WALL = 'var(--wash-wall)';
const WINDOW_GLOW = 'var(--window-glow)';
const CANVAS = 'var(--bg-canvas)';

/** Beijing 北京 · 四合院门楼 — sweeping imperial roof, vermilion gate with
 *  the hover-glowing seam, two pendulum palace lanterns, drifting mist. */
function BeijingGatehouse() {
  return (
    <svg viewBox="0 0 280 124" aria-hidden="true" className="h-[96px] w-full max-w-[218px] overflow-visible">
      <line x1="18" y1="106" x2="262" y2="106" stroke={INK2} strokeWidth="0.9" strokeOpacity="0.45" />
      {/* Courtyard mist curls */}
      <path className="anim-mist" d="M34 52 Q58 46 82 52 T122 50" fill="none" stroke={INK2} strokeWidth="0.9" strokeOpacity="0.35" />
      {/* Main walls */}
      <rect x="52" y="66" width="176" height="40" fill={WASH_WALL} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      {/* Lower sweeping roof */}
      <path d="M34 66 Q140 48 246 66 L228 71 H52 Z" fill={WASH_ROOF} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      {/* Upper imperial roof */}
      <path d="M76 47 Q140 24 204 47 L190 52 H90 Z" fill={WASH_ROOF} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      <line x1="96" y1="36" x2="184" y2="36" stroke={INK} strokeWidth="1.5" strokeLinecap="round" />
      {/* Central wooden gate with hover golden seam glow */}
      <rect x="118" y="74" width="44" height="32" fill={WINDOW_GLOW} stroke={CINNABAR} strokeWidth="1.5" />
      <line className="gate-seam-glow" x1="140" y1="74" x2="140" y2="106" stroke={CINNABAR} strokeWidth="1.1" strokeOpacity="0.7" style={{ transition: 'all 0.25s ease' }} />
      {/* Two pendulum-swaying vermilion palace lanterns */}
      <g className="anim-lantern-l">
        <line x1="96" y1="68" x2="96" y2="75" stroke={GOLD} strokeWidth="0.9" />
        <circle className="anim-glow" cx="96" cy="82" r="12" fill={GOLD_BRIGHT} />
        <polygon points="92,75 100,75 103,82 100,89 92,89 89,82" fill={CINNABAR_DEEP} stroke={GOLD} strokeWidth="0.9" />
        <line x1="96" y1="89" x2="96" y2="95" stroke={GOLD} strokeWidth="0.9" />
      </g>
      <g className="anim-lantern-r">
        <line x1="184" y1="68" x2="184" y2="75" stroke={GOLD} strokeWidth="0.9" />
        <circle className="anim-glow" cx="184" cy="82" r="12" fill={GOLD_BRIGHT} />
        <polygon points="180,75 188,75 191,82 188,89 180,89 177,82" fill={CINNABAR_DEEP} stroke={GOLD} strokeWidth="0.9" />
        <line x1="184" y1="89" x2="184" y2="95" stroke={GOLD} strokeWidth="0.9" />
      </g>
    </svg>
  );
}

/** Suzhou 苏州 · 苏州亭园 — moon gate with gold rim, swaying bamboo,
 *  octagonal lattice window, expanding pond ripples and shimmer. */
function SuzhouPavilion() {
  return (
    <svg viewBox="0 0 280 124" aria-hidden="true" className="h-[96px] w-full max-w-[218px] overflow-visible">
      <line x1="18" y1="106" x2="262" y2="106" stroke={INK2} strokeWidth="0.9" strokeOpacity="0.45" />
      {/* Expanding concentric pond ripples below the horizon */}
      <ellipse className="anim-ripple-1" cx="140" cy="114" rx="14" ry="3" fill="none" stroke={JADE} strokeWidth="0.9" />
      <ellipse className="anim-ripple-2" cx="140" cy="114" rx="14" ry="3" fill="none" stroke={GOLD} strokeWidth="0.9" />
      {/* Horizontal water shimmer */}
      <line className="anim-shimmer" x1="88" y1="118" x2="192" y2="118" stroke={GOLD} strokeWidth="0.9" strokeDasharray="10 8" />
      {/* Garden wall & pavilion */}
      <rect x="64" y="54" width="164" height="52" fill={WASH_WALL} stroke={INK} strokeWidth="1.5" />
      <path d="M56 54 L66 47 H226 L236 54 Z" fill={WASH_ROOF} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M152 47 Q194 22 238 47 Q214 41 194 40 Q174 41 152 47 Z" fill={WASH_ROOF} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      {/* Moon Gate + swaying bamboo branch */}
      <circle cx="122" cy="82" r="20" fill={CANVAS} stroke={INK} strokeWidth="1.5" />
      <circle className="moongate-rim" cx="122" cy="82" r="17" fill="none" stroke={GOLD} strokeWidth="0.9" style={{ transition: 'all 0.25s ease' }} />
      <g className="anim-bamboo">
        <path d="M118 101 Q121 82 117 66" fill="none" stroke={JADE} strokeWidth="1.3" strokeLinecap="round" />
        <path d="M118 78 Q128 73 132 76 M117 86 Q108 82 105 85" fill="none" stroke={JADE} strokeWidth="0.9" strokeLinecap="round" />
      </g>
      {/* Octagonal lattice window */}
      <polygon points="184,68 202,68 210,76 210,88 202,96 184,96 176,88 176,76" fill={WINDOW_GLOW} stroke={INK} strokeWidth="1.5" />
      <line x1="176" y1="82" x2="210" y2="82" stroke={INK2} strokeWidth="0.9" />
      <line x1="193" y1="68" x2="193" y2="96" stroke={INK2} strokeWidth="0.9" />
    </svg>
  );
}

/** Huizhou 徽州 · 徽派马头墙 — stepped horse-head gables, drifting mist,
 *  flickering latticed study window, one floating petal. */
function HuizhouGableWall() {
  return (
    <svg viewBox="0 0 280 124" aria-hidden="true" className="h-[96px] w-full max-w-[218px] overflow-visible">
      <line x1="18" y1="106" x2="262" y2="106" stroke={INK2} strokeWidth="0.9" strokeOpacity="0.45" />
      {/* Drifting mountain ink-mist behind the roofline */}
      <path className="anim-mist" d="M36 44 Q90 34 140 42 T244 38" fill="none" stroke={INK2} strokeWidth="1.2" strokeOpacity="0.32" />
      {/* Stepped Horse-Head Gable Wall */}
      <polygon points="62,106 62,68 88,68 88,52 116,52 116,34 164,34 164,52 192,52 192,68 218,68 218,106" fill={WASH_WALL} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      {/* Tile caps */}
      <path
        d="M56 68 H90 V62 H56 Z M82 52 H118 V46 H82 Z M110 34 H170 V28 H110 Z M162 52 H198 V46 H162 Z M190 68 H224 V62 H190 Z"
        fill={WASH_ROOF}
        stroke={INK}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {/* Central latticed study window with flickering scholar lamp */}
      <rect className="huizhou-window anim-lamp" x="128" y="64" width="24" height="22" fill={WINDOW_GLOW} stroke={GOLD} strokeWidth="1.2" style={{ transition: 'fill 0.25s ease' }} />
      <line x1="140" y1="64" x2="140" y2="86" stroke={INK2} strokeWidth="0.9" />
      <line x1="128" y1="75" x2="152" y2="75" stroke={INK2} strokeWidth="0.9" />
      {/* Portal */}
      <rect x="131" y="92" width="18" height="14" fill={WASH_ROOF} stroke={INK} strokeWidth="1.3" />
      {/* Drifting leaf/petal */}
      <ellipse className="anim-petal" cx="92" cy="70" rx="3.2" ry="1.6" fill={GOLD} />
    </svg>
  );
}

/** Xi'an 西安 · 长安阁楼 — three-tier pagoda with corner wind-bells,
 *  breathing lantern dots, and the counter-rotating brass armillary. */
function XianTower() {
  return (
    <svg viewBox="0 0 280 124" aria-hidden="true" className="h-[96px] w-full max-w-[218px] overflow-visible">
      <line x1="18" y1="106" x2="262" y2="106" stroke={INK2} strokeWidth="0.9" strokeOpacity="0.45" />
      {/* Tier 1 */}
      <rect x="92" y="86" width="96" height="20" fill={WASH_WALL} stroke={INK} strokeWidth="1.5" />
      <path d="M84 86 H196 L188 81 H92 Z" fill={WASH_ROOF} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      {/* Tier 2 */}
      <rect x="102" y="66" width="76" height="15" fill={WASH_WALL} stroke={INK} strokeWidth="1.5" />
      <path d="M94 66 H186 L178 61 H102 Z" fill={WASH_ROOF} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      {/* Corner eave wind-bells */}
      <g className="anim-bell-l">
        <line x1="96" y1="66" x2="96" y2="73" stroke={GOLD} strokeWidth="0.9" />
        <circle cx="96" cy="74" r="1.8" fill={GOLD} />
      </g>
      <g className="anim-bell-r">
        <line x1="184" y1="66" x2="184" y2="73" stroke={GOLD} strokeWidth="0.9" />
        <circle cx="184" cy="74" r="1.8" fill={GOLD} />
      </g>
      {/* Tier 3 & Peak */}
      <rect x="114" y="48" width="52" height="13" fill={WASH_WALL} stroke={INK} strokeWidth="1.5" />
      <path d="M106 48 H174 L166 43 H114 Z" fill={WASH_ROOF} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M120 43 L140 30 L160 43 Z" fill={WASH_ROOF} stroke={INK} strokeWidth="1.5" strokeLinejoin="round" />
      {/* Breathing balcony lantern dots — staggered beacon cascade on card hover */}
      <g className="xa-beacons">
        <circle className="anim-glow" cx="140" cy="96" r="2.6" fill={GOLD_BRIGHT} />
        <circle className="anim-glow" cx="140" cy="74" r="2.2" fill={GOLD_BRIGHT} />
        <circle className="anim-glow" cx="140" cy="55" r="1.9" fill={GOLD_BRIGHT} />
      </g>
      {/* Counter-rotating brass armillary sphere atop the spire */}
      <g className="anim-arm-outer">
        <circle cx="140" cy="19" r="10.5" fill="none" stroke={GOLD} strokeWidth="1.1" strokeDasharray="5 3" />
      </g>
      <g className="anim-arm-inner">
        <ellipse cx="140" cy="19" rx="10" ry="4" fill="none" stroke={GOLD} strokeWidth="0.9" />
        <circle cx="140" cy="19" r="2.2" fill={GOLD} />
      </g>
    </svg>
  );
}

const WING_LANDMARK: Record<WingLandmarkKind, () => JSX.Element> = {
  beijing: BeijingGatehouse,
  suzhou: SuzhouPavilion,
  huizhou: HuizhouGableWall,
  xian: XianTower,
};

/**
 * The one way to render a wing landmark: <WingLandmark kind="suzhou" />.
 * (The WING_LANDMARK record above is exported for data-driven lookups.)
 */
export function WingLandmark({ kind }: { kind: WingLandmarkKind }) {
  const Landmark = WING_LANDMARK[kind];
  return <Landmark />;
}
