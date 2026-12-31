'use client';

/**
 * meaning-recall exercise — the deterministic fallback when a card's track
 * data can't build a richer exercise (no dictionary entry / no example).
 *
 * V5.8 blind-front (§1.5): the FRONT face renders ONLY the hanzi (plus the
 * user-toggled Front Pinyin, default OFF) — senses, pinyin and every FSRS
 * detail stay strictly hidden until Reveal. On reveal the cinnabar wax-seal
 * stamp (印证) slams in and the back face + rating bar take over.
 */
import * as React from 'react';
import type { ReviewExercise } from './exercise-data';
import { SpeakerButton } from '@/components/ui/SpeakerButton';

type MeaningData = Extract<ReviewExercise, { kind: 'meaning-recall' }>;

/** Wax-seal stamp — animates on every reveal (sealSlam keyframes). */
export function WaxSeal({ label = '印证' }: { label?: string }) {
  return (
    <div
      className="seal-slam pointer-events-none absolute right-0 top-2 hidden h-12 w-12 items-center justify-center rounded-lg border-2 font-hanzi text-[12px] font-bold sm:flex"
      style={{ borderColor: 'var(--cinnabar)', color: 'var(--cinnabar)', background: 'var(--cinnabar-soft)' }}
      aria-hidden
    >
      {label}
    </div>
  );
}

export function MeaningRecall({ ex, submitted, frontPinyin = false }: { ex: MeaningData; submitted: boolean; frontPinyin?: boolean }) {
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1.5">
          <span className="seal-label text-ink-3">Recall the meaning</span>
          <span className="font-hanzi text-[40px] font-semibold leading-[1.2] text-ink sm:text-[56px]" lang="zh">
            {ex.hanzi}
          </span>
          {frontPinyin && !submitted && ex.marked && (
            <span className="font-mono text-[14px] text-ink-2" data-testid="front-pinyin">
              {ex.marked}
            </span>
          )}
        </div>
        <SpeakerButton text={ex.hanzi} label={`Hear ${ex.hanzi} spoken`} />
      </div>

      {!submitted && (
        <p className="text-sm text-ink-2">
          Say the meaning to yourself first — reveal, then self-grade honestly below.
        </p>
      )}

      {submitted && (
        <div className="relative flex flex-col gap-3 border-t border-hairline pt-4">
          <WaxSeal />
          <div className="rounded-chip border border-hairline bg-inspector/70 px-3 py-2">
            {ex.marked && <div className="font-mono text-[13px] text-ink-2">{ex.marked}</div>}
            {ex.senses.length > 0 ? (
              <ul className="mt-1 flex flex-col gap-0.5 text-[13px] text-ink-2">
                {ex.senses.map((s, i) => (
                  <li key={i} className="break-words">
                    · {s}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-0.5 text-[13px] text-ink-3">
                No dictionary entry for this item — grade from your own knowledge.
              </p>
            )}
          </div>
          <div className="rounded-chip border border-ochre/40 bg-ochre-soft px-3 py-2">
            <div className="seal-label mb-0.5 text-ochre">Self-assessment</div>
            <p className="text-[13px] leading-relaxed text-ink-2">
              Rate honestly — <strong>Again</strong> if the meaning did not come back,{' '}
              <strong>Easy</strong> only if it was instant.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
