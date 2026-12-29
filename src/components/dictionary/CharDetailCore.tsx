'use client';

/**
 * CharDetailCore — character entry. `variant="full"` (single-char detail):
 * focal GOLD Tian-Zi-Ge specimen plate (.tianzige-gold, 88px square, char at
 * ~52px — the 字海 v5.5 specimen), pinyin from lookupWord + SpeakerButton,
 * linguistic metadata (radical, decomposition, strokes, Jun Da frequency
 * rank, HSK), Add-char-to-FSRS track picker, Character Constellation and
 * Tatoeba examples. `variant="inline"` (inside WordDetail): the
 * constituent's mini metadata + add-to-review actions only — plate and
 * constellation live in the full view.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { getExamples, lookupCharMeta, lookupWord } from '@/lib/dictionary/dictionary';
import { addWordToReview, ensureReviewCard, tracksOfItem } from '@/lib/fsrs/fsrs';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import { TRACKS, TRACK_LABELS, type Track } from '@/lib/domain/types';
import { SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { HskBadge, LearnerStateBadge, SealBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { CharacterConstellation } from '@/components/dictionary/CharacterConstellation';
import { AiDeepDive } from '@/components/dictionary/AiDeepDive';
import { freqLabel } from '@/components/dictionary/dictShared';
import type { LearnerItem } from '@/lib/domain/types';

/**
 * Find an existing learner item for a raw key with a type preference.
 * NOTE (lib gap): learnerItems is ULID-keyed with a unique raw-`key` index —
 * `db.learnerItems.get("character:<c>")` (primary-key get) never matches;
 * query the indexed `key` instead (same workaround as notes/learnerCompat).
 */
async function findItemByKey(type: 'word' | 'character', key: string): Promise<LearnerItem | undefined> {
  const rows = await db.learnerItems.where('key').equals(key).toArray();
  return rows.find((it) => it.type === type) ?? rows[0];
}

function junDaLabel(fr: number): string {
  const tier = fr <= 1000 ? 'very common' : fr <= 3000 ? 'common' : fr <= 6000 ? 'mid-frequency' : 'less common';
  return `rank #${fr} of 9,900 · ${tier}`;
}

export function CharDetailCore({
  char,
  variant = 'full',
  onOpenWord,
}: {
  char: string;
  variant?: 'full' | 'inline';
  onOpenWord: (word: string) => void;
}) {
  const data = useLiveQuery(
    async () => {
      const [meta, dictWord, examples] = await Promise.all([lookupCharMeta(char), lookupWord(char), getExamples(char)]);
      return { meta, dictWord, examples };
    },
    [char],
  );

  const item = useLiveQuery(() => findItemByKey('character', char), [char]);
  const existingTracks = useLiveQuery(
    async (): Promise<Track[]> => (item?.id ? tracksOfItem(item.id) : []),
    [item?.id],
    [] as Track[],
  );
  const [busyTrack, setBusyTrack] = React.useState<Track | null>(null);
  // honest failure state — a rejected add must not leave the buttons looking dead
  const [trackError, setTrackError] = React.useState<string | null>(null);

  async function addToReview(track: Track) {
    setBusyTrack(track);
    setTrackError(null);
    try {
      // Duplicate-safe: for an existing item create the card directly on its
      // ULID id (ensureReviewCard is id-keyed and correct); the lib's
      // addWordToReview -> ensureItem re-insert would trip the unique `key`
      // index with a ConstraintError on the second add.
      const existing = await findItemByKey('character', char);
      if (existing) {
        await ensureReviewCard(existing.id, track);
      } else {
        await addWordToReview(char, { type: 'character', track });
      }
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Failed to add the review card.');
    } finally {
      setBusyTrack(null);
    }
  }

  if (!data) {
    return <div className="skeleton h-32 rounded-card" aria-label="Character detail loading" />;
  }
  const { meta, dictWord, examples } = data;
  const hsk = dictWord?.h ?? dictWord?.r.find((r) => r.h)?.h;
  const pinyin = dictWord?.r[0] ? numberedToMarked(dictWord.r[0].p) : null;

  const headerRow = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-hanzi text-[28px] font-semibold leading-tight text-ink">{char}</span>
      {pinyin && <span className="font-mono text-[13px] text-ink-2">{pinyin}</span>}
      <SpeakerButton text={char} />
      <HskBadge level={hsk} />
      {dictWord?.f ? (
        <SealBadge tone="outline" mono title={`SUBTLEX-CH ${dictWord.f.toFixed(1)} per million`}>
          {freqLabel(dictWord.f)}
        </SealBadge>
      ) : null}
      <LearnerStateBadge state={item?.dimensions.overall?.state} />
    </div>
  );

  const metaDl = (
    <dl className="mt-2.5 grid grid-cols-[96px_1fr] gap-x-2 gap-y-1.5 text-xs">
      <dt className="seal-label pt-px text-ink-3">radical</dt>
      <dd className="font-hanzi text-[13px] text-ink">{meta?.radical ?? '—'}</dd>
      <dt className="seal-label pt-px text-ink-3">decomposition</dt>
      <dd className="font-hanzi text-[13px] text-ink">{meta?.decomposition ?? '—'}</dd>
      <dt className="seal-label pt-px text-ink-3">strokes</dt>
      <dd className="font-mono text-ink-2">{meta?.strokeCount ?? '—'}</dd>
      <dt className="seal-label pt-px text-ink-3">Jun Da rank</dt>
      <dd className="font-mono text-ink-2">{meta?.fr ? junDaLabel(meta.fr) : '—'}</dd>
    </dl>
  );

  const tracksBlock = (
    <div>
      <SectionLabel>Add char to FSRS review</SectionLabel>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {TRACKS.map((t) => {
          const on = existingTracks?.includes(t) ?? false;
          return (
            <Button
              key={t}
              size="xs"
              variant={on ? 'subtle' : 'outline'}
              disabled={on || busyTrack === t}
              onClick={() => addToReview(t)}
              title={on ? 'track already active' : `create a review card on ${TRACK_LABELS[t]}`}
            >
              {on ? `✓ ${TRACK_LABELS[t]}` : TRACK_LABELS[t]}
            </Button>
          );
        })}
      </div>
      {trackError ? (
        <p className="mt-1.5 text-[11px] leading-relaxed text-cinnabar" role="alert">
          Add to review failed — {trackError}. Nothing was added — try again.
        </p>
      ) : null}
      <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
        Character item · 4 schedulable tracks, max one per item per day (sibling burying). New cards appear in Review.
      </p>
    </div>
  );

  if (variant === 'inline') {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <SectionLabel>Character · {char} · metadata</SectionLabel>
          <div className="mt-2">
            {metaDl}
          </div>
        </div>
        {tracksBlock}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-4">
        {/* v5.5 upright gold specimen plate — .tianzige-gold frame (88px square,
            ~52px glyph). Dictionary detail renders the glyph from the hanzi
            font (upright by construction); MMAH stroke rendering keeps its own
            upright transform in the handwriting surfaces. */}
        <div className="focal-frame corner-ticks p-2">
          <div
            className="tianzige-gold flex items-center justify-center"
            style={{ width: 88, height: 88, borderRadius: 3 }}
            role="img"
            aria-label={`Tian-Zi-Ge specimen plate for ${char}`}
          >
            <span className="select-none font-hanzi font-semibold leading-none text-ink" style={{ fontSize: 52 }}>
              {char}
            </span>
          </div>
        </div>
        <div className="min-w-[180px] flex-1">
          {headerRow}
          {metaDl}
        </div>
      </div>

      {tracksBlock}

      <div>
        <SectionLabel>Character constellation</SectionLabel>
        <div className="mt-2">
          <CharacterConstellation char={char} onOpenWord={onOpenWord} />
        </div>
      </div>

      <div>
        <SectionLabel>Examples · Tatoeba</SectionLabel>
        {examples.length === 0 ? (
          <p className="mt-1.5 text-xs text-ink-3">No indexed Tatoeba sentences for this character.</p>
        ) : (
          <div className="mt-2 space-y-2">
            {examples.map(([zh, en], i) => (
              <div key={i} className="rounded-card border border-hairline bg-surface p-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-hanzi text-[15px] leading-loose text-ink">{zh}</div>
                    <div className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{en}</div>
                  </div>
                  <SpeakerButton text={zh} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* v5.5 quiet deep-dive (深究) — persisted character enrichment (full view only) */}
      <AiDeepDive targetType="character" targetKey={char} />
    </div>
  );
}
