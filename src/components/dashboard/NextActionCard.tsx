'use client';

/**
 * "Next recommended action" focal card — ONE deterministic recommendation
 * (double-hairline woodblock frame). Priority: due reviews > re-read a
 * passage > continue a lesson > grow the library. Real links only.
 */
import Link from 'next/link';
import { BookMarked, BookOpenText, GraduationCap, Sprout } from 'lucide-react';
import { cn } from '@/lib/utils';

export type Recommendation =
  | { kind: 'review'; due: number }
  | { kind: 'reader' }
  | { kind: 'lesson' }
  | { kind: 'onboard' };

/** Deterministic pick — due > passages > lessons > onboarding. */
export function pickRecommendation(
  due: number,
  passages: number,
  lessons: number,
): Recommendation {
  if (due > 0) return { kind: 'review', due };
  if (passages > 0) return { kind: 'reader' };
  if (lessons > 0) return { kind: 'lesson' };
  return { kind: 'onboard' };
}

export function NextActionCard({ rec }: { rec: Recommendation }) {
  let title: string;
  let body: string;
  let href: string;
  let cta: string;
  let Icon: typeof BookMarked;
  switch (rec.kind) {
    case 'review':
      title = 'FSRS adaptive review queue';
      body = `${rec.due} card${rec.due === 1 ? '' : 's'} passed their stability threshold. The session serves at most one track per word — sibling burying keeps it focused.`;
      href = '/review';
      cta = 'Start review session';
      Icon = BookMarked;
      break;
    case 'reader':
      title = 'Re-read a passage in the Reader';
      body = 'Your library has passages but nothing is due right now. Re-reading keeps sightings fresh and can surface new words to track.';
      href = '/reader';
      cta = 'Open the Reader';
      Icon = BookOpenText;
      break;
    case 'lesson':
      title = 'Continue a lesson';
      body = 'A lesson exists in Learn but nothing is due in review. Finish it to log graded exercise evidence.';
      href = '/learn';
      cta = 'Continue lesson';
      Icon = GraduationCap;
      break;
    default:
      title = 'Grow your library';
      body = 'No due cards, no passages, no lessons yet. Paste a passage in the Reader or import more HSK bands to give FSRS something to schedule.';
      href = '/reader';
      cta = 'Add your next passage';
      Icon = Sprout;
      break;
  }

  return (
    <article className="focal-frame sheet-tactile rounded-card bg-surface p-5" aria-label="Next recommended action">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="seal-label text-cinnabar">Next recommended action</div>
          <h2 className="mt-1 text-[18px] font-semibold leading-tight text-ink">{title}</h2>
          <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-ink-2">{body}</p>
        </div>
        <Link
          href={href}
          className={cn(
            'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-card border px-3.5 text-sm font-medium state-change',
            'sheet-tactile border-cinnabar bg-cinnabar text-white hover:bg-cinnabar/90',
          )}
        >
          <Icon size={14} />
          {cta}
        </Link>
      </div>
    </article>
  );
}
