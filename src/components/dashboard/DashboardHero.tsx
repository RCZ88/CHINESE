'use client';

/**
 * DashboardHero — the v5.5 Beijing eave hero (书院总览, Tier 1 Atmospheric
 * Showcase). A restrained `.sheet` card: micro-label + <HanziChrome /> title
 * lockup, an honest summary line (REAL due count from FSRS, tracked items,
 * focus minutes only when the ledger actually has them), and the two daily
 * CTAs. The bottom-right corner carries the ink-wash mountain watermark plus
 * the Beijing eave monument itself, both pointer-events-none and token-aware
 * so Day (宣纸素笺) and Night (漆夜华灯) repaint them without JS.
 */
import Link from 'next/link';
import { BookMarked, Network } from 'lucide-react';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { BeijingHall } from '@/components/art/monuments';
import { cn } from '@/lib/utils';

export function DashboardHero({
  due,
  tracked,
  focusMinutes,
}: {
  due: number;
  tracked: number;
  /** active focus minutes today — undefined when the ledger has none yet (omit the number honestly) */
  focusMinutes?: number;
}) {
  const minutes = focusMinutes !== undefined && focusMinutes > 0 ? Math.round(focusMinutes) : null;

  return (
    <header className="sheet relative overflow-hidden rounded-card" aria-label="Academy dashboard overview">
      <div className="relative flex flex-wrap items-end justify-between gap-6 p-7 pb-6 sm:p-8 sm:pb-7">
        <div className="min-w-0">
          <div
            className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
            style={{ color: 'var(--accent-gold)' }}
          >
            Daily Sanctuary · 今日课业
          </div>
          <div className="mt-2">
            <HanziChrome hanzi="书院总览" en="Academy Dashboard" size={26} />
          </div>
          <p className="mt-2.5 text-sm leading-relaxed text-ink-2">
            {due > 0 ? (
              <>
                <span className="font-mono font-semibold tabular-nums text-cinnabar">{due}</span>{' '}
                review{due === 1 ? '' : 's'} due across tracks
              </>
            ) : (
              <>Nothing due — FSRS stability has your schedule covered</>
            )}
            <span className="mx-2 text-ink-3" aria-hidden>
              ·
            </span>
            <span className="font-mono tabular-nums">{tracked.toLocaleString()}</span> tracked item
            {tracked === 1 ? '' : 's'}
            {minutes !== null ? (
              <>
                <span className="mx-2 text-ink-3" aria-hidden>
                  ·
                </span>
                <span className="font-mono tabular-nums text-jade">{minutes}</span> focus min today
              </>
            ) : null}
          </p>

          {/* daily CTAs — review (cinnabar, only when work is waiting) + network */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {due > 0 ? (
              <Link
                href="/review"
                className="sheet-tactile inline-flex h-9 items-center justify-center gap-1.5 rounded-card border border-cinnabar bg-cinnabar px-3.5 text-sm font-medium text-white state-change hover:bg-cinnabar/90"
              >
                <BookMarked size={14} />
                Start Due Reviews ({due})
              </Link>
            ) : (
              <Link
                href="/review"
                className="sheet-tactile inline-flex h-9 items-center justify-center gap-1.5 rounded-card border border-jade/40 bg-jade-soft px-3.5 text-sm font-medium text-jade state-change hover:bg-jade/10"
                title="No cards are due — open the queue to introduce new items"
              >
                <BookMarked size={14} />
                Review queue clear
              </Link>
            )}
            <Link
              href="/learn"
              className={cn(
                'sheet-tactile inline-flex h-9 items-center justify-center gap-1.5 rounded-card border px-3.5 text-sm font-medium text-ink state-change hover:bg-subtle',
                'border-strong bg-surface',
              )}
            >
              <Network size={14} />
              Open Lesson Network
            </Link>
          </div>
        </div>
      </div>

      {/* Beijing eave + ink-wash mountain watermark — decorative, token-aware */}
      <div
        className="pointer-events-none absolute -bottom-1 right-0 select-none"
        style={{ opacity: 0.13 }}
        aria-hidden
      >
        <BeijingHall />
      </div>
      <svg
        viewBox="0 0 420 140"
        className="pointer-events-none absolute bottom-0 right-0 h-[96px] w-[320px] sm:h-[110px] sm:w-[400px]"
        style={{ opacity: 0.08 }}
        aria-hidden
      >
        <path d="M0 140 Q110 50 220 100 T420 60 L420 140 Z" fill="var(--text-ink)" />
        <path d="M180 86 Q260 52 340 86 H180 Z" fill="var(--accent-cinnabar)" />
      </svg>
    </header>
  );
}
