'use client';

/**
 * CharDetailPanel — right-column character detail for the selected candidate:
 * big Tian-Zi-Ge plate (SVG from charGraphics.st) with the stroke-reveal stage,
 * metadata rows (radical / decomposition / stroke count / Jun Da rank),
 * first dictionary sense (pinyin mono + SpeakerButton), Tatoeba examples
 * (up to 3, zh + en) and per-track "add to review" buttons.
 *
 * v5.5: mounts HwScorePanel — the quantitative per-attempt score breakdown +
 * last-5 sparkline for THIS character (reads the db.hwAttempts ledger written
 * by the free-draw studio and the guided quiz — real evidence only).
 */
import * as React from 'react';
import { lookupWord, lookupCharMeta, getExamples } from '@/lib/dictionary/dictionary';
import { addWordToReview } from '@/lib/fsrs/fsrs';
import { tracksOfItem } from '@/lib/fsrs/fsrs';
import { getItem } from '@/lib/learner/model';
import { TRACKS, TRACK_LABELS, type Track } from '@/lib/domain/types';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import type { CharacterMeta, DictionaryWord, ExamplePair } from '@/lib/domain/types';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { KeycapHint, Toast } from '@/components/hwshared/bits';
import { useCharGraphic } from '@/components/hwshared/CharSvg';
import { StrokeRevealPlate } from './StrokeRevealPlate';
import { HwScorePanel } from './HwScorePanel';

export function CharDetailPanel({
  char,
  revealSignal,
}: {
  char: string | null;
  /** forwarded from the studio's "Reveal animation" button */
  revealSignal: number;
}) {
  const { graphic } = useCharGraphic(char);
  const [meta, setMeta] = React.useState<CharacterMeta | null | undefined>(undefined);
  const [word, setWord] = React.useState<DictionaryWord | undefined>(undefined);
  const [examples, setExamples] = React.useState<ExamplePair[]>([]);
  const [addedTrack, setAddedTrack] = React.useState<string | null>(null);
  const [existingTracks, setExistingTracks] = React.useState<Track[]>([]);
  // honest lookup state: a failed lookup must never read as "no dictionary entry"
  const [lookupError, setLookupError] = React.useState<string | null>(null);
  const [lookupAttempt, setLookupAttempt] = React.useState(0);
  const [trackError, setTrackError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    setLookupError(null);
    const load: Promise<[CharacterMeta | null, DictionaryWord | undefined, ExamplePair[], Track[]]> = char
      ? Promise.all([
          lookupCharMeta(char).then((m) => m ?? null),
          lookupWord(char),
          getExamples(char),
          // existing review tracks for this character's learner item ([type+key] lookup)
          getItem('character', char).then((item) => (item ? tracksOfItem(item.id) : [])),
        ])
      : Promise.resolve([null, undefined, [] as ExamplePair[], [] as Track[]]);
    void load
      .then(([m, w, ex, tracks]) => {
        if (!alive) return;
        setMeta(m);
        setWord(w);
        setExamples(ex.slice(0, 3));
        setExistingTracks(tracks);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        // nothing was looked up — clear stale data so no "not in dictionary" verdict renders
        setMeta(null);
        setWord(undefined);
        setExamples([]);
        setExistingTracks([]);
        setLookupError(err instanceof Error ? err.message : String(err));
      });
    return () => {
      alive = false;
    };
  }, [char, lookupAttempt]);

  if (!char) {
    return (
      <EmptyStateCard title="Draw a character to look it up" motif="scroll">
        <p>
          Write a character in the canvas with the Tian-Zi-Ge guides. After each stroke, the matcher ranks candidates from
          the local Make-Me-A-Hanzi stroke library — pick one to open its full detail here.
        </p>
      </EmptyStateCard>
    );
  }

  const reading = word?.r[0];

  const addToTrack = async (track: (typeof TRACKS)[number]) => {
    setTrackError(null);
    try {
      await addWordToReview(char, { type: 'character', track });
      setAddedTrack(track);
      setExistingTracks((t) => (t.includes(track) ? t : [...t, track]));
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {lookupError ? (
        <div role="alert" className="rounded-card border border-cinnabar/40 bg-cinnabar-soft px-3 py-2 text-xs leading-relaxed text-cinnabar">
          <p>Character lookup failed — {lookupError}.</p>
          <p className="mt-0.5 opacity-90">Metadata, dictionary sense and examples are unavailable for this attempt — the verdict below is not “no entry”, the lookup itself failed.</p>
          <Button size="xs" variant="outline" className="mt-1.5" onClick={() => setLookupAttempt((n) => n + 1)}>
            Retry lookup
          </Button>
        </div>
      ) : null}

      {addedTrack ? (
        <Toast
          message={`Added ${char} to review — ${TRACK_LABELS[addedTrack as (typeof TRACKS)[number]]} track.`}
          onDismiss={() => setAddedTrack(null)}
          link={{ href: '/review', label: 'Open Review' }}
        />
      ) : null}

      {/* big plate + reveal animation stage */}
      <div className="flex items-start gap-4">
        <StrokeRevealPlate graphic={graphic} char={char} playSignal={revealSignal} size={200} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <span className="font-hanzi text-[32px] font-semibold leading-tight text-ink">{char}</span>
            {reading ? (
              <span className="truncate font-mono text-xs text-ink-2">{numberedToMarked(reading.p)}</span>
            ) : lookupError ? (
              <span className="text-xs text-cinnabar">lookup failed — retry above</span>
            ) : (
              <span className="text-xs text-ink-3">no dictionary entry for this character</span>
            )}
            {reading ? <SpeakerButton text={char} /> : null}
          </div>
          <dl className="mt-3 grid grid-cols-[max-content_1fr] items-center gap-x-3 gap-y-1.5 text-xs">
            <dt className="text-ink-3">Radical</dt>
            <dd className="font-hanzi text-ink">{meta?.radical ?? '—'}</dd>
            <dt className="text-ink-3">Decomposition</dt>
            <dd className="font-hanzi text-ink">{meta?.decomposition ?? '—'}</dd>
            <dt className="text-ink-3">Strokes</dt>
            <dd className="font-mono text-ink">{meta?.strokeCount ?? graphic?.st.length ?? '—'}</dd>
            <dt className="text-ink-3">Jun Da rank</dt>
            <dd className="font-mono text-ink">{meta?.fr ? `#${meta.fr}` : '—'}</dd>
          </dl>
        </div>
      </div>

      {/* v5.5: quantitative score ledger — latest breakdown + last-5 sparkline */}
      <HwScorePanel char={char} />

      {/* first dictionary sense */}
      {reading ? (
        <div>
          <SectionLabel className="mb-1.5">First dictionary sense</SectionLabel>
          <div className="rounded-card border border-hairline bg-inspector p-3">
            <p className="font-mono text-xs text-ink-2">{reading.p}</p>
            <p className="mt-1 text-sm leading-relaxed text-ink">{reading.d[0] ?? '—'}</p>
            {word?.h ? <span className="mt-1 inline-block font-mono text-[10px] text-indigo">HSK {word.h}</span> : null}
          </div>
        </div>
      ) : null}

      {/* Tatoeba examples */}
      <div>
        <SectionLabel className="mb-1.5">Tatoeba examples {examples.length ? `· ${examples.length}` : ''}</SectionLabel>
        {examples.length ? (
          <ul className="space-y-2">
            {examples.map(([zh, en], i) => (
              <li key={i} className="rounded-card border border-hairline bg-surface p-3">
                <div className="flex items-start justify-between gap-2">
                  <p className="hanzi-reader font-hanzi text-ink">{zh}</p>
                  <SpeakerButton text={zh} />
                </div>
                <p className="mt-1 text-xs leading-relaxed text-ink-2">{en}</p>
              </li>
            ))}
          </ul>
        ) : lookupError ? (
          <p className="text-xs text-cinnabar">Examples unavailable — the lookup failed.</p>
        ) : (
          <p className="text-xs text-ink-3">No example sentences indexed for this character.</p>
        )}
      </div>

      {/* add char to review — per-track; existing tracks disabled via the
          character's learner item [type+key] lookup */}
      <div>
        <SectionLabel className="mb-1.5">Add char to review</SectionLabel>
        <div className="flex flex-wrap gap-2">
          {TRACKS.map((track) => {
            const exists = existingTracks.includes(track);
            return (
              <Button
                key={track}
                size="sm"
                variant={exists ? 'subtle' : 'outline'}
                onClick={() => void addToTrack(track)}
                disabled={exists}
                title={exists ? `Already on the ${TRACK_LABELS[track]} track` : `Add to ${TRACK_LABELS[track]} FSRS track`}
              >
                {TRACK_LABELS[track]}{exists ? ' · on review' : ''}
              </Button>
            );
          })}
        </div>
        {trackError ? (
          <p className="mt-1.5 text-xs leading-relaxed text-cinnabar" role="alert">
            Add to review failed — {trackError}. Nothing was added — try again.
          </p>
        ) : null}
      </div>

      <KeycapHint
        items={[
          { key: 'Z', label: 'undo stroke' },
          { key: 'X', label: 'clear' },
          { key: '←/→', label: 'cycle candidates' },
          { key: 'Enter', label: 'select candidate' },
        ]}
      />
    </div>
  );
}
