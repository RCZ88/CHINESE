'use client';

/**
 * TourOverlay (V5.8 §1.8) — replayable, multi-step spotlight walkthrough.
 *
 * Spotlight cutout: a fixed gold-bordered rect that transitions to each
 * highlighted element (auto-scrollIntoView first), with the page dimmed by
 * the box-shadow 9999px spread. Controls: Prev · Next · Skip · dots; Esc
 * ends the tour. On step change the overlay navigates to the step's route
 * first when needed, then waits one frame for the layout before measuring.
 *
 * Launch points: the top-bar Tour 导览 button + Settings. Replay is always
 * allowed — completion only silences the first-run hint.
 */
import * as React from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { TOUR_STEPS } from '@/lib/tour/steps';
import { useUi } from '@/lib/settings/store';
import { useSettings } from '@/lib/settings/store';
import { cn } from '@/lib/utils';

export function TourOverlay() {
  const router = useRouter();
  const pathname = usePathname();
  const open = useUi((s) => s.tourOpen);
  const setTourOpen = useUi((s) => s.setTourOpen);
  const { update } = useSettings();
  const [index, setIndex] = React.useState(0);
  const [rect, setRect] = React.useState<{ top: number; left: number; width: number; height: number } | null>(null);

  const step = TOUR_STEPS[index];

  const end = React.useCallback(() => {
    setTourOpen(false);
    void update({ tourDone: true });
  }, [setTourOpen, update]);

  const next = React.useCallback(() => {
    if (index + 1 >= TOUR_STEPS.length) end();
    else setIndex(index + 1);
  }, [index, end]);

  const prev = React.useCallback(() => setIndex(Math.max(0, index - 1)), [index]);

  // Esc ends the tour
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') end();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, end]);

  // reset to step 0 on every launch
  React.useEffect(() => {
    if (open) setIndex(0);
  }, [open]);

  // off-route step → navigate first
  React.useEffect(() => {
    if (!open || !step?.route) return;
    if (pathname !== step.route && pathname?.startsWith(`${step.route}/`) !== true) {
      router.push(step.route);
    }
  }, [open, step, pathname, router]);

  // measure the spotlight target (after route paint, with settle retry)
  React.useEffect(() => {
    if (!open || !step) return;
    let raf = 0;
    let attempts = 0;
    const measure = () => {
      const el = step.target ? document.querySelector(`[data-tour="${step.target}"]`) : null;
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'auto' });
        const r = el.getBoundingClientRect();
        setRect({ top: r.top, left: r.left, width: r.width, height: r.height });
        return;
      }
      if (attempts++ < 12) raf = requestAnimationFrame(measure);
      else setRect(null);
    };
    raf = requestAnimationFrame(measure);
    return () => cancelAnimationFrame(raf);
  }, [open, step, pathname]);

  if (!open || !step) return null;

  return (
    <div className="fixed inset-0 z-[95]" role="dialog" aria-label={`Guided tour: ${step.title}`} data-testid="tour-overlay">
      {/* spotlight */}
      {rect ? (
        <div
          className="tour-spotlight"
          style={{ top: rect.top - 6, left: rect.left - 6, width: rect.width + 12, height: rect.height + 12 }}
          aria-hidden
        />
      ) : (
        <div className="fixed inset-0 bg-black/50" aria-hidden />
      )}

      {/* guide card */}
      <div className="glass-static absolute bottom-6 left-1/2 z-[96] w-[min(480px,92vw)] -translate-x-1/2 p-4" data-tour-card>
        <div className="flex items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <span className="font-hanzi text-[15px] font-semibold text-ink">{step.zh}</span>
            <span className="seal-label text-ink-3">{step.title}</span>
          </div>
          <button onClick={end} className="rounded-chip px-1.5 py-0.5 text-[11px] text-ink-3 hover:bg-subtle hover:text-ink" aria-label="Skip tour">
            Skip ✕
          </button>
        </div>
        <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{step.body}</p>
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-1.5" aria-label={`Step ${index + 1} of ${TOUR_STEPS.length}`}>
            {TOUR_STEPS.map((s, i) => (
              <span
                key={s.id}
                className={cn('h-1.5 w-1.5 rounded-full', i === index ? 'bg-gold-bright' : i < index ? 'bg-jade' : 'bg-strong')}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={prev}
              disabled={index === 0}
              className="state-change rounded-chip border border-hairline px-2.5 py-1 text-[12px] text-ink-2 disabled:opacity-40 hover:border-strong hover:text-ink"
            >
              ← Prev
            </button>
            <button
              type="button"
              onClick={next}
              className="state-change rounded-chip border border-cinnabar/60 bg-cinnabar-soft px-3 py-1 text-[12px] font-medium text-cinnabar"
            >
              {index + 1 >= TOUR_STEPS.length ? 'Finish ✓' : 'Next →'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
