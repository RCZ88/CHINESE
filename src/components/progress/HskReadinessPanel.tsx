'use client';

/**
 * HskReadinessPanel — dual-track syllabus readiness (expansion §2.1):
 * segmented picker (HSK 2.0 / HSK 3.0 / 2026 syllabus) -> readinessForTrack()
 * per-level rows with a stacked StateProgressBar (jade mastered, ochre
 * covered-but-not-mastered, indigo uncovered) and a "Launch mock exam" link
 * into /exams (route may not exist yet — linked anyway, honestly).
 */
import * as React from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowUpRight, BookMarked } from 'lucide-react';
import { db } from '@/lib/db/db';
import { HSK_TRACK_LABELS, SYLLABUS_CUMULATIVE, readinessForTrack, type ReadinessLevel } from '@/lib/hsk/tracks';
import type { HskTrack } from '@/lib/domain/types';
import { Segmented } from '@/components/ui/controls';
import { StateProgressBar } from '@/components/ui/StateProgressBar';

const TRACKS: HskTrack[] = ['2', '3', '26'];

export function HskReadinessPanel() {
  const [track, setTrack] = React.useState<HskTrack>('2');

  const packCount = useLiveQuery(() => db.hskTracks.where('track').equals(track).count(), [track], 0);
  const levels = useLiveQuery(() => readinessForTrack(track), [track], [] as ReadinessLevel[]);

  return (
    <section aria-label="HSK readiness" className="rounded-card border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="seal-label flex items-center gap-1.5 text-ink-3">
            <BookMarked size={13} className="text-cinnabar" /> HSK readiness
          </div>
          <h3 className="text-[14px] font-semibold text-ink">Syllabus coverage per level</h3>
        </div>
        <Segmented<HskTrack>
          size="sm"
          value={track}
          onChange={setTrack}
          options={TRACKS.map((t) => ({ value: t, label: HSK_TRACK_LABELS[t] }))}
        />
      </div>

      {(packCount ?? 0) === 0 ? (
        <p className="mt-3 rounded-card border border-hairline bg-subtle p-3 text-xs leading-relaxed text-ink-3">
          The <span className="font-mono">{HSK_TRACK_LABELS[track]}</span> vocabulary pack is not ingested in this browser yet —
          readiness math needs the per-word band table. Data packs load at boot; reload once ingestion finishes.
        </p>
      ) : (
        <>
          <ul className="mt-3 flex flex-col gap-2.5">
            {(levels ?? []).map((lv) => {
              const encountered = lv.covered - lv.mastered; // covered, not yet mastered
              return (
                <li key={lv.level} className="rounded-card border border-hairline bg-inspector p-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-[13px] font-semibold text-ink">
                      Level {lv.level}:{' '}
                      <span className="font-mono text-ink-2">
                        covered {lv.covered} / {lv.syllabusSize} words · mastered {lv.mastered}
                      </span>
                    </span>
                    <Link
                      href={`/exams?track=${track}&level=${lv.level}`}
                      className="inline-flex items-center gap-1 rounded-chip border border-hairline bg-surface px-1.5 py-0.5 font-mono text-[11px] text-ink-2 state-change hover:border-strong hover:text-ink"
                      title={`Launch a mock exam for ${HSK_TRACK_LABELS[track]} level ${lv.level} (route may not exist yet)`}
                    >
                      Launch mock exam <ArrowUpRight size={11} />
                    </Link>
                  </div>
                  <div className="mt-2">
                    <StateProgressBar known={lv.mastered} learning={Math.max(0, encountered)} total={lv.syllabusSize} />
                    <div className="mt-1 flex gap-3 font-mono text-[10px] text-ink-3">
                      <span className="text-jade">mastered {lv.mastered}</span>
                      <span className="text-ochre">covered, not mastered {Math.max(0, encountered)}</span>
                      <span className="text-indigo">uncovered {Math.max(0, lv.syllabusSize - lv.covered)}</span>
                      <span className="ml-auto">encountered-only {lv.encountered}</span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-3 font-mono text-[10px] leading-relaxed text-ink-3">
            caption · official cumulative syllabus ({HSK_TRACK_LABELS[track]}):{' '}
            {SYLLABUS_CUMULATIVE[track].map((n) => n.toLocaleString()).join(' / ')} words by level — coverage counts only
            encountered-or-better tracked items, mastery only graded evidence.
          </p>
        </>
      )}
    </section>
  );
}
