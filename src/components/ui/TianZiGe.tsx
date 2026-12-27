'use client';

/**
 * TianZiGe — square calligraphy frame (1px solid #C9C3B6 outer, dashed
 * orthogonal + diagonal guides, optional 8px Kuilong corner ticks, optional
 * multi-character selector tab bar).
 */
import { cn } from '@/lib/utils';

export function TianZiGe({
  char,
  size = 120,
  className,
  cornerTicks = false,
  fontSizeRatio = 0.62,
  faint = false,
  children,
}: {
  char?: string;
  size?: number;
  className?: string;
  cornerTicks?: boolean;
  fontSizeRatio?: number;
  faint?: boolean;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn('tianzige tianzige-guides relative flex items-center justify-center', cornerTicks && 'corner-ticks', className)}
      style={{ width: size, height: size }}
    >
      {children}
      {char ? (
        <span
          className={cn('relative z-10 select-none font-hanzi leading-none', faint ? 'text-hairline' : 'text-ink')}
          style={{ fontSize: size * fontSizeRatio }}
        >
          {char}
        </span>
      ) : null}
    </div>
  );
}

/** Row of mini Tian-Zi-Ge boxes for constituent characters (Word Inspector).
 * Renders NON-interactive plates when no onSelect handler is wired (e.g. the
 * Reader's dock) — a visible plate must never be a dead button (§6 audit #2). */
export function TianZiGeRow({ chars, size = 44, onSelect }: { chars: string[]; size?: number; onSelect?: (c: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {chars.map((c, i) =>
        onSelect ? (
          <button
            key={`${c}-${i}`}
            type="button"
            onClick={() => onSelect(c)}
            className="state-change hover:border-strong"
            aria-label={`Inspect character ${c}`}
          >
            <TianZiGe char={c} size={size} />
          </button>
        ) : (
          <div key={`${c}-${i}`} aria-label={`Constituent character ${c}`} title={`${c} — open the Dictionary to inspect it`}>
            <TianZiGe char={c} size={size} />
          </div>
        ),
      )}
    </div>
  );
}
