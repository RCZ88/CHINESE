'use client';

/**
 * DashboardHero — deep-lacquer-ink ribbon header for the Adaptive Command
 * Center (`.lacquer`: ink panel in light mode, paper inversion in dark mode).
 * Bilingual micro-label + `.page-display` title + status line, closed with a
 * `.divider-classical` flourish and a carved cinnabar 汉 seal stamp
 * (`.hanzi-focal`). Purely presentational — no data reads.
 */
export function DashboardHero({ due, tracked }: { due: number; tracked: number }) {
  return (
    <header className="lacquer rounded-card" aria-label="Dashboard overview">
      <div className="flex flex-wrap items-end justify-between gap-6 p-6 pb-5">
        <div className="min-w-0">
          <p className="micro-label opacity-70">今日 · Study Desk</p>
          <h1 className="page-display mt-1.5">Adaptive Command Center</h1>
          <p className="mt-1.5 text-sm opacity-75">
            {due > 0
              ? `${due} review${due === 1 ? '' : 's'} due · ${tracked.toLocaleString()} tracked items`
              : `Nothing due · ${tracked.toLocaleString()} tracked items`}
          </p>
        </div>
        <div
          className="seal-carved flex h-20 w-20 shrink-0 select-none items-center justify-center rounded-chip bg-cinnabar text-lacquer-ink"
          aria-hidden
        >
          <span className="hanzi-focal">汉</span>
        </div>
      </div>
      <div className="divider-classical mx-6 mb-4" aria-hidden />
    </header>
  );
}
