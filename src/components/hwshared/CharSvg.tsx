'use client';

/**
 * CharGraphicsSvg — renders a character's strokes as filled SVG paths from the
 * local Make-Me-A-Hanzi graphics pack (db.charGraphics: st[] path data in the
 * 1024×1024 space, md[] medians). No font fallbacks, no network fetches.
 */
import * as React from 'react';
import { db } from '@/lib/db/db';
import type { CharGraphic } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

/**
 * Canonical MMAH → SVG transform. Make-Me-A-Hanzi geometry is Y-UP (origin
 * bottom-left, baseline y=900 in the 1024×1024 space) while SVG/canvas is
 * Y-DOWN (origin top-left). `scale(1,-1) translate(0,-900)` maps y → 900−y —
 * baseline 900 → 0 — so the glyph lands correctly in the viewBox box. EVERY
 * renderer of raw MMAH st path data / md medians must wrap them in a group
 * with this transform, or the character renders upside-down.
 */
export const MMAH_TRANSFORM = 'scale(1, -1) translate(0, -900)';

/** Load one character's stroke graphics from IndexedDB (client only). */
export function useCharGraphic(char: string | null | undefined): {
  graphic: CharGraphic | null;
  loading: boolean;
} {
  // undefined = loading/absent, null = not in the pack
  const [data, setData] = React.useState<CharGraphic | null | undefined>(undefined);
  React.useEffect(() => {
    let alive = true;
    void Promise.resolve().then(() => {
      if (alive) setData(undefined);
    });
    const load: Promise<CharGraphic | null> = char
      ? db.charGraphics.get(char).then((row) => row ?? null)
      : Promise.resolve(null);
    void load.then((row) => {
      if (alive) setData(row);
    });
    return () => {
      alive = false;
    };
  }, [char]);
  return { graphic: data ?? null, loading: data === undefined };
}

/**
 * SVG plate of a character drawn from mmah stroke paths. `faint` renders the
 * ghost target (hairline color) used behind free-draw ink.
 */
export function CharGraphicsSvg({
  graphic,
  size = 48,
  faint = false,
  className,
  strokeColor,
  'aria-hidden': ariaHidden,
  role,
}: {
  graphic: CharGraphic | null;
  size?: number;
  faint?: boolean;
  className?: string;
  strokeColor?: string;
  'aria-hidden'?: boolean;
  role?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 1024 1024"
      role={role}
      aria-hidden={ariaHidden}
      className={cn('shrink-0 select-none', className)}
      style={{ color: strokeColor }}
    >
      {/* MMAH st paths are Y-up — flip to the SVG Y-down frame */}
      <g transform={MMAH_TRANSFORM}>
        {(graphic?.st ?? []).map((d, i) => (
          <path key={i} d={d} fill="currentColor" className={faint ? 'text-hairline' : 'text-ink'} />
        ))}
      </g>
    </svg>
  );
}

/**
 * Mini plate inside a TianZiGe frame (candidate strip / detail plates).
 * Shows the character from stroke data; font fallback only if graphics missing.
 */
export function CharPlate({
  char,
  size = 48,
  faint = false,
  className,
  guides = true,
}: {
  char: string | null | undefined;
  size?: number;
  faint?: boolean;
  className?: string;
  guides?: boolean;
}) {
  const { graphic, loading } = useCharGraphic(char);
  return (
    <div
      className={cn('tianzige relative flex items-center justify-center', guides && 'tianzige-guides', className)}
      style={{ width: size, height: size }}
      aria-label={char ? `Character ${char}` : 'Empty plate'}
    >
      {loading ? (
        <span className="h-2 w-2 rounded-chip bg-subtle" aria-hidden />
      ) : graphic ? (
        <CharGraphicsSvg graphic={graphic} size={size} faint={faint} />
      ) : char ? (
        <span
          className={cn('relative z-10 font-hanzi leading-none', faint ? 'text-hairline' : 'text-ink')}
          style={{ fontSize: size * 0.62 }}
        >
          {char}
        </span>
      ) : null}
    </div>
  );
}
