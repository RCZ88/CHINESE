'use client';

/**
 * CharDetailCore — character entry. `variant="full"` (single-char detail):
 * focal Tian-Zi-Ge plate, pinyin from lookupWord + SpeakerButton, linguistic
 * metadata (radical, decomposition, strokes, Jun Da frequency rank, HSK),
 * Add-char-to-FSRS track picker, Character Constellation and Tatoeba examples.
 * `variant="inline"` (inside WordDetail): the constituent's mini metadata +
 * add-to-review actions only — plate and constellation live in the full view.
 *
 * V4 (Stream H): a "Practise writing this character" action
 * (/practice?kind=handwriting&keys=<char>) on both variants, plus an
 * "Appearances" mini-section (lessons whose vocab contains the character —
 * clickable) on the full variant.
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, PenLine } from 'lucide-react';
import { db } from '@/lib/db/db';
import { getExamples, lookupCharMeta, lookupWord } from '@/lib/dictionary/dictionary';
import { addWordToReview, ensureReviewCard, tracksOfItem } from '@/lib/fsrs/fsrs';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import { appearancesOf } from '@/lib/knowledge/graph';
import { TRACKS, TRACK_LABELS, type Track } from '@/lib/domain/types';
import { TianZiGe } from '@/components/ui/TianZiGe';
import { SectionLabel } from '@/components/ui/controls';
import { Button } from '@/components/ui/button';
import { HskBadge, LearnerStateBadge, SealBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { CharacterConstellation } from '@/components/dictionary/CharacterConstellation';
import { AiDeepDive } from '@/components/dictionary/AiDeepDive';
import { freqLabel } from '@/components/dictionary/dictShared';
import { practiceRouteFor, learnLessonHref } from '@/components/inspector/practice-links';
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
  plateSize = 160,
  variant = 'full',
  onOpenWord,
}: {
  char: string;
  plateSize?: number;
  variant?: 'full' | 'inline';
  onOpenWord: (word: string) => void;
}) {
  const router = useRouter();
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
  // where this character appears (lessons whose vocab contains it) — live,
  // honest-empty, rendered on the full variant
  const appearances = useLiveQuery(() => appearancesOf({ type: 'character', key: char }), [char]);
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
        <Button
          size="xs"
          variant="subtle"
          onClick={() => router.push(practiceRouteFor('handwriting', char))}
          title={`Targeted handwriting practice — /practice?kind=handwriting&keys=${char}`}
        >
          <PenLine size={12} /> Practise writing this character
        </Button>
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
        <div className="focal-frame corner-ticks p-2">
          <TianZiGe char={char} size={plateSize} />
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

      {/* appearances — lessons whose target vocab contains this character */}
      {appearances && (
        <div>
          <SectionLabel>Appearances</SectionLabel>
          {appearances.lessons.length === 0 ? (
            <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
              No stored lessons teach words containing {char} yet — the constellation above lists dictionary compounds
              instead.
            </p>
          ) : (
            <ul className="mt-2 space-y-1.5">
              {appearances.lessons.map((l) => (
                <li key={l.lessonId}>
                  <Link
                    href={learnLessonHref(l.lessonId)}
                    className="state-change flex items-center justify-between gap-2 rounded-card border border-hairline bg-surface px-2.5 py-2 text-[13px] text-ink hover:border-strong"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <BookOpen size={13} className="shrink-0 text-ink-3" aria-hidden />
                      <span className="min-w-0 truncate">{l.title}</span>
                    </span>
                    {l.level ? <SealBadge tone="outline" mono>{l.level}</SealBadge> : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {appearances.lessonScanSkipped && (
            <p className="mt-1 text-[10px] leading-relaxed text-ink-3">
              Lesson list comes from persisted knowledge edges only (lesson table too large to scan).
            </p>
          )}
        </div>
      )}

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

      {/* WS4: AI Deep Dive — persisted character enrichment (full view only) */}
      <div className="border-t border-hairline pt-4">
        <AiDeepDive targetType="character" targetKey={char} />
      </div>
    </div>
  );
}
