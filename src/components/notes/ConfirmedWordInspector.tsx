'use client';

/**
 * ConfirmedWordInspector — small inspector card opened from the
 * "Words confirmed from sources" list: dictionary pinyin/meaning plus direct
 * add-to-review actions for the 4 schedulable FSRS tracks.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { db } from '@/lib/db/db';
import { lookupWord } from '@/lib/dictionary/dictionary';
import { addWordToReview, tracksOfItem } from '@/lib/fsrs/fsrs';
import { TRACKS, TRACK_LABELS, type DictionaryWord, type Track } from '@/lib/domain/types';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { HskBadge, LearnerStateBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { toast } from './toast';

export function ConfirmedWordInspector({ word, onClose }: { word: string; onClose: () => void }) {
  const [dict, setDict] = React.useState<DictionaryWord | null>(null);
  // added tracks are scoped to the current word (derived, no effect needed)
  const [addedFor, setAddedFor] = React.useState<{ word: string; tracks: Set<Track> } | null>(null);
  const added = addedFor?.word === word ? addedFor.tracks : new Set<Track>();
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    let cancelled = false;
    lookupWord(word).then((w) => {
      if (!cancelled) setDict(w ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [word]);

  // compound [type+key] index lookup — the indexed, honest path.
  const item = useLiveQuery(
    async () => (await db.learnerItems.where('[type+key]').equals(['word', word]).first()) ?? undefined,
    [word],
  );
  const existingTracks = useLiveQuery(
    async (): Promise<Track[]> => (item?.id ? tracksOfItem(item.id) : []),
    [item?.id],
    [] as Track[],
  );

  const pinyin = dict ? dict.r.map((r) => numberedToMarked(r.p)).join(' / ') : null;
  const hsk = dict?.h ?? dict?.r.find((r) => r.h)?.h;
  const meaning = dict?.r[0]?.d[0];

  async function addToReview(track: Track) {
    setBusy(true);
    try {
      await addWordToReview(word, { track, type: 'word', traditional: dict?.t, hsk });
      setAddedFor({ word, tracks: new Set([...(addedFor?.word === word ? addedFor.tracks : []), track]) });
      toast(`"${word}" added to ${TRACK_LABELS[track]} review.`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to add review card.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-card border border-hairline bg-inspector p-3">
      <div className="flex items-start justify-between gap-2">
        <SectionLabel>Inspector · confirmed word</SectionLabel>
        <Button variant="ghost" size="xs" onClick={onClose} aria-label="Close inspector">
          <X size={12} />
        </Button>
      </div>
      <div className="mt-2 flex items-start gap-3">
        <div className="min-w-0">
          <div className="font-hanzi text-[32px] font-semibold leading-[1.25] text-ink">{word}</div>
          {pinyin && <div className="font-mono text-xs text-ink-2">{pinyin}</div>}
        </div>
        <div className="ml-auto flex flex-col items-end gap-2">
          <SpeakerButton text={word} />
          <div className="flex gap-1">
            <LearnerStateBadge state={item?.dimensions.overall?.state} />
            <HskBadge level={hsk} />
          </div>
        </div>
      </div>
      {meaning && (
        <p className="mt-2 border-t border-hairline pt-2 text-xs leading-relaxed text-ink-2">
          {meaning}
          {dict?.r[0]?.d.length ? ` · ${dict.r[0]?.d.length} senses` : ''}
        </p>
      )}
      {!dict && (
        <p className="mt-2 border-t border-hairline pt-2 text-xs text-ink-3">
          No dictionary entry — confirmed from note frequency evidence only.
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1.5 border-t border-hairline pt-2">
        {TRACKS.map((track) => {
          const exists = existingTracks.includes(track) || added.has(track);
          return (
            <Button
              key={track}
              variant={exists ? 'subtle' : 'outline'}
              size="xs"
              disabled={busy || exists}
              onClick={() => addToReview(track)}
              title={exists ? 'Already on this FSRS track' : `Add to ${TRACK_LABELS[track]}`}
            >
              {exists ? '✓ ' : '+ '}
              {TRACK_LABELS[track]}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
