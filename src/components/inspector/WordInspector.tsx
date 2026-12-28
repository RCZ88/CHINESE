'use client';

/**
 * WordInspector — shared word/sentence inspector content (Reader dock,
 * Dictionary entry, mobile sheet). Shows the selected WORD vs its CONSTITUENT
 * CHARACTERS in mini Tian-Zi-Ge boxes, learner state, provenance, and direct
 * study actions (Add to FSRS Review + Learner State selector) per the UI
 * addendum §4.3 overrides.
 *
 * V4 (Stream H): also renders appearances (lessons teaching this word —
 * clickable), a "Practise this word" action (only when the word is tracked or
 * has review cards — honest absence otherwise), and related-vocabulary chips
 * (character-sharing compounds + tracked words; click → onNavigateWord when
 * the host provides it, else a /dictionary?q= deep link).
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Dumbbell } from 'lucide-react';
import { db } from '@/lib/db/db';
import { getExamples, lookupWord } from '@/lib/dictionary/dictionary';
import { addWordToReview, tracksOfItem } from '@/lib/fsrs/fsrs';
import { setDimensionState, ensureItem } from '@/lib/learner/model';
import { numberedToMarked, toneSequence } from '@/lib/pinyin/pinyin';
import { appearancesOf, relatedVocabulary } from '@/lib/knowledge/graph';
import type { DictionaryWord, LearnerState, Track } from '@/lib/domain/types';
import { LEARNER_STATES, LEARNER_STATE_LABELS, TRACKS, TRACK_LABELS } from '@/lib/domain/types';
import { TianZiGeRow } from '@/components/ui/TianZiGe';
import { HskBadge, LearnerStateBadge, PosBadge, ProvenanceBadge, SealBadge } from '@/components/ui/SealBadge';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SaveToNotesPopover } from '@/components/notes/SaveToNotesPopover';
import { learnerStateChipClass, useLearnerStates } from '@/components/dictionary/dictShared';
import { practiceRouteFor, learnLessonHref } from '@/components/inspector/practice-links';
import { cn } from '@/lib/utils';

/** Extract POS tags from cedict definitions (e.g. "(v)" / "(n)" prefixes). */
function posOfDefs(defs: string[]): string[] {
  const out = new Set<string>();
  for (const d of defs) {
    const m = d.match(/^\(([^)]{1,12})\)/);
    if (m) out.add(m[1]);
  }
  return [...out].slice(0, 4);
}

export function WordInspector({
  word: initialWord,
  contextSentence,
  onNavigateChar,
  onNavigateWord,
  compact,
}: {
  word: string;
  contextSentence?: string;
  onNavigateChar?: (char: string) => void;
  /** navigate to another word inside the host surface (dictionary dock); when
   *  absent, related-vocabulary chips deep-link to the dictionary search */
  onNavigateWord?: (word: string) => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const [dictWord, setDictWord] = React.useState<DictionaryWord | null | undefined>(undefined);
  const [added, setAdded] = React.useState<Track[]>([]);
  const [stateOpen, setStateOpen] = React.useState(false);
  const [trackOpen, setTrackOpen] = React.useState(false);
  const [examples, setExamples] = React.useState<[string, string][]>([]);
  const [lookupError, setLookupError] = React.useState<string | null>(null);
  const [dictFailed, setDictFailed] = React.useState(false);
  const [lookupAttempt, setLookupAttempt] = React.useState(0);
  const [actionBusy, setActionBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setAdded([]);
    setDictWord(undefined); // undefined = lookup in flight (§6 #5 — no false "not in dictionary")
    setLookupError(null);
    setDictFailed(false);
    lookupWord(initialWord).then(
      (w) => {
        if (!cancelled) setDictWord(w ?? null);
      },
      (e) => {
        if (cancelled) return;
        setDictWord(null); // failure is not "in flight" — stop the skeleton
        setDictFailed(true); // suppress the misleading "not in CC-CEDICT" card
        setLookupError(`Dictionary lookup failed — ${e instanceof Error ? e.message : String(e)}`);
      },
    );
    getExamples(initialWord).then(
      (ex) => {
        if (!cancelled) setExamples(ex.slice(0, 3));
      },
      (e) => {
        if (!cancelled) setLookupError((prev) => prev ?? `Example lookup failed (Tatoeba) — ${e instanceof Error ? e.message : String(e)}`);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [initialWord, lookupAttempt]);

  // live learner state for this word + which review tracks already exist
  const item = useLiveQuery(
    () => db.learnerItems.where('[type+key]').equals(['word', initialWord]).first(),
    [initialWord],
  );
  const existingTracks = useLiveQuery(
    async (): Promise<Track[]> => (item?.id ? tracksOfItem(item.id) : []),
    [item?.id],
    [] as Track[],
  );

  // where this word appears across the app (lessons/notes/passages/groups) and
  // the character-sharing related vocabulary — both live, both honest-empty
  const appearances = useLiveQuery(() => appearancesOf({ type: 'word', key: initialWord }), [initialWord]);
  const relatedVocab = useLiveQuery(() => relatedVocabulary(initialWord), [initialWord]);
  const relatedWords = React.useMemo(() => {
    const seen = new Set<string>([initialWord]);
    const out: string[] = [];
    const add = (w: string) => {
      if (w && !seen.has(w) && out.length < 16) {
        seen.add(w);
        out.push(w);
      }
    };
    for (const w of relatedVocab?.sharedCharacterLearnerWords ?? []) add(w.word);
    for (const g of relatedVocab?.constellation ?? []) for (const w of g.words) add(w.s);
    return out;
  }, [relatedVocab, initialWord]);
  const relatedStates = useLearnerStates(relatedWords);

  const overall = item?.dimensions.overall?.state;
  const chars = [...initialWord];
  const tracked = Boolean(item) || (existingTracks?.length ?? 0) > 0;

  const pinyinMarked = dictWord ? dictWord.r.map((r) => numberedToMarked(r.p)).join(' / ') : null;
  const tones = dictWord?.r[0] ? toneSequence(dictWord.r[0].p) : [];
  const hsk = dictWord?.h ?? dictWord?.r.find((r) => r.h)?.h;

  async function addToReview(track: Track) {
    if (actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      await addWordToReview(initialWord, { track, traditional: dictWord?.t, hsk });
      setAdded((a) => [...a, track]);
      setTrackOpen(false);
    } catch (e) {
      setActionError(`Add to review failed — ${e instanceof Error ? e.message : String(e)}. Nothing was added.`);
    } finally {
      setActionBusy(false);
    }
  }

  async function changeState(next: LearnerState) {
    if (actionBusy) return;
    setActionBusy(true);
    setActionError(null);
    try {
      const it = await ensureItem('word', initialWord, {
        traditional: dictWord?.t,
        hsk,
        source: { kind: 'manual', at: Date.now() },
      });
      await setDimensionState(it.id, 'overall', next, 'manual-override', 'inspector');
      setStateOpen(false);
    } catch (e) {
      setActionError(`State change failed — ${e instanceof Error ? e.message : String(e)}. The learner state is unchanged.`);
    } finally {
      setActionBusy(false);
    }
  }

  if (!initialWord) {
    return (
      <div className="text-xs text-ink-3">
        Click a word in the passage to inspect it. <span className="keycap ml-1">←</span> <span className="keycap">→</span> step through words.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* header: word + pinyin + badges + actions */}
      <div>
        <div className="flex items-start gap-3">
          <div>
            <div className="font-hanzi text-[32px] font-semibold leading-[1.25] text-ink">{initialWord}</div>
            {dictWord?.t && dictWord.t !== initialWord && (
              <div className="mt-0.5 font-hanzi text-[13px] text-ink-3">trad. {dictWord.t}</div>
            )}
          </div>
          <div className="ml-auto flex flex-col items-end gap-2">
            <SpeakerButton text={initialWord} />
            <LearnerStateBadge state={overall} />
          </div>
        </div>
        {pinyinMarked && <div className="mt-1.5 text-[14px] text-ink-2">{pinyinMarked}</div>}
        {tones.length > 0 && (
          <div className="mt-1 font-mono text-[11px] text-ink-3">
            tones: {tones.map((t) => (t === 5 ? '·' : t)).join(' ')}
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-1.5">
          <HskBadge level={hsk} />
          {dictWord?.r.flatMap((r) => posOfDefs(r.d)).slice(0, 3).map((p) => <PosBadge key={p} pos={p} />)}
          <ProvenanceBadge provenance="cc-cedict" />
          {dictWord?.f ? (
            <SealBadge tone="outline">
              {dictWord.f >= 100 ? 'common' : dictWord.f >= 10 ? 'frequent' : dictWord.f >= 1 ? 'mid' : 'rare'} · {dictWord.f.toFixed(0)}/M
            </SealBadge>
          ) : null}
          {chars.length > 1 && <SealBadge tone="outline">word · {chars.length} chars</SealBadge>}
        </div>
      </div>

      {/* direct study actions (§4.3): Add to FSRS (track picker) + Learner State selector */}
      <div className="flex flex-wrap items-center gap-2 border-y border-hairline py-3">
        <div className="relative">
          <Button
            variant={added.length > 0 || (existingTracks?.length ?? 0) > 0 ? 'outline' : 'primary'}
            size="sm"
            onClick={() => {
              setTrackOpen((v) => !v);
              setStateOpen(false);
            }}
          >
            {(added.length > 0 || (existingTracks?.length ?? 0) > 0) && existingTracks?.length
              ? `Review track${(existingTracks?.length ?? 0) > 1 ? 's' : ''} ✓ (${existingTracks.length})`
              : 'Add to FSRS review'}
            ▾
          </Button>
          {trackOpen && (
            <div className="absolute left-0 top-9 z-20 w-64 rounded-card border border-strong bg-surface p-1">
              {TRACKS.map((t) => {
                const on = added.includes(t) || existingTracks?.includes(t);
                return (
                  <button
                    key={t}
                    disabled={on || actionBusy}
                    onClick={() => addToReview(t)}
                    className={cn(
                      'flex w-full items-center justify-between gap-2 rounded-chip px-2 py-1.5 text-xs state-change',
                      on ? 'bg-subtle text-ink-3' : 'text-ink-2 hover:bg-subtle',
                    )}
                  >
                    <span>{TRACK_LABELS[t]}</span>
                    <span className="font-mono text-[10px] text-ink-3">{on ? 'active' : '+ card'}</span>
                  </button>
                );
              })}
              <div className="px-2 pb-1 pt-1.5 text-[10px] leading-relaxed text-ink-3">
                4 schedulable tracks (max 1 per word per day — sibling burying). 11 dimensions stay independent in the learner model.
              </div>
            </div>
          )}
        </div>
        <div className="relative">
          <Button variant="subtle" size="sm" onClick={() => { setStateOpen((v) => !v); setTrackOpen(false); }}>
            Learner state: {LEARNER_STATE_LABELS[overall ?? 'unseen']} ▾
          </Button>
          {stateOpen && (
            <div className="absolute left-0 top-9 z-20 w-40 rounded-card border border-strong bg-surface p-1">
              {LEARNER_STATES.map((s) => (
                <button
                  key={s}
                  disabled={actionBusy}
                  onClick={() => changeState(s)}
                  className={cn(
                    'flex w-full items-center justify-between rounded-chip px-2 py-1.5 text-xs state-change',
                    overall === s ? 'bg-subtle text-ink' : 'text-ink-2 hover:bg-subtle',
                  )}
                >
                  {LEARNER_STATE_LABELS[s]}
                </button>
              ))}
              <div className="px-2 pb-1 pt-1.5 text-[10px] leading-relaxed text-ink-3">
                Manual override — recorded in the audit log.
              </div>
            </div>
          )}
        </div>
        {/* WS4: save the inspected word to a Note/Section/Vocab group (real SaveToNotesPopover contract) */}
        <SaveToNotesPopover
          payload={{
            kind: 'vocab',
            word: initialWord,
            pinyin: dictWord ? numberedToMarked(dictWord.r[0]?.p ?? '') || undefined : undefined,
            meaning: dictWord?.r[0]?.d[0],
          }}
        />
        {/* V4: targeted practice — only when the word is tracked or has review
            cards (an untracked word would dead-end in an empty practice queue) */}
        {tracked ? (
          <Button
            variant="subtle"
            size="sm"
            onClick={() => router.push(practiceRouteFor('weak-vocab', initialWord))}
            title={`Targeted practice — /practice?kind=weak-vocab&keys=${initialWord}`}
          >
            <Dumbbell size={13} /> Practise this word
          </Button>
        ) : (
          <span className="max-w-[220px] text-[10px] leading-relaxed text-ink-3">
            Practise appears once this word is tracked — add it to review above or meet it in a lesson.
          </span>
        )}
        {actionError && (
          <div role="alert" className="flex w-full flex-wrap items-center gap-2 rounded-card border border-cinnabar/40 bg-cinnabar-soft px-2 py-1.5 text-xs text-cinnabar">
            <span className="min-w-0 flex-1">{actionError}</span>
            <Button variant="ghost" size="sm" onClick={() => setActionError(null)}>
              Dismiss
            </Button>
          </div>
        )}
      </div>

      {/* lookup failure — visible message + Retry (never a spinner that cannot resolve) */}
      {lookupError && (
        <div role="alert" className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3 text-xs text-cinnabar">
          <div className="font-semibold">{lookupError}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => setLookupAttempt((n) => n + 1)}>
              Retry lookup
            </Button>
            <span className="text-[10px] text-cinnabar/80">Senses will load after a successful retry.</span>
          </div>
        </div>
      )}

      {/* senses */}
      {dictWord ? (
        <div>
          <SectionLabel>Senses · CC-CEDICT</SectionLabel>
          <div className="mt-2 space-y-2.5">
            {dictWord.r.map((r, ri) => (
              <div key={ri} className="rounded-card border border-hairline bg-surface p-2.5">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs text-ink-2">{numberedToMarked(r.p)}</span>
                  {r.h && <HskBadge level={r.h} />}
                </div>
                <ul className="mt-1.5 space-y-1">
                  {r.d.slice(0, compact ? 4 : 8).map((d, di) => (
                    <li key={di} className="text-[13px] leading-snug text-ink-2">
                      {d}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      ) : dictWord === undefined ? (
        <div className="skeleton h-14 rounded-card" aria-label="Dictionary lookup loading" />
      ) : dictFailed ? null : (
        <div className="rounded-card border border-hairline bg-subtle p-3 text-xs text-ink-3">
          Not in the local CC-CEDICT index{` — it may be a name, a rare variant, or a custom boundary merge.`}
        </div>
      )}

      {/* constituent characters */}
      {chars.length > 1 && (
        <div>
          <SectionLabel>Constituent characters</SectionLabel>
          <div className="mt-2">
            <TianZiGeRow chars={chars} size={44} onSelect={onNavigateChar} />
          </div>
        </div>
      )}

      {/* appearances — where this word lives across the app */}
      {appearances && (
        <div>
          <SectionLabel>Appearances</SectionLabel>
          {appearances.lessons.length === 0 ? (
            <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
              No lessons reference this word yet{appearances.notes.length + appearances.passages.length + appearances.vocabGroups.length > 0 ? ' — but it appears in your own material below.' : '.'}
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
          {(appearances.notes.length > 0 || appearances.passages.length > 0 || appearances.vocabGroups.length > 0) && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
              Also appears in {appearances.notes.length} note{appearances.notes.length === 1 ? '' : 's'},{' '}
              {appearances.passages.length} passage{appearances.passages.length === 1 ? '' : 's'} and{' '}
              {appearances.vocabGroups.length} vocab group{appearances.vocabGroups.length === 1 ? '' : 's'}.
            </p>
          )}
          {appearances.lessonScanSkipped && (
            <p className="mt-1 text-[10px] leading-relaxed text-ink-3">
              Lesson list comes from persisted knowledge edges only (lesson table too large to scan).
            </p>
          )}
        </div>
      )}

      {/* related vocabulary — character-sharing compounds + tracked words */}
      {relatedVocab && relatedWords.length > 0 && (
        <div>
          <SectionLabel>Related vocabulary</SectionLabel>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {relatedWords.map((w) => {
              const ws = relatedStates.get(w);
              const cls = cn('state-change rounded-chip border px-1.5 py-1', learnerStateChipClass(ws));
              const title = `${w}${ws ? ` — ${LEARNER_STATE_LABELS[ws.state]}${ws.due ? ' · due' : ''}` : ''}`;
              return onNavigateWord ? (
                <button key={w} onClick={() => onNavigateWord(w)} title={title} className={cls}>
                  <span className="font-hanzi text-[14px]">{w}</span>
                </button>
              ) : (
                <Link key={w} href={`/dictionary?q=${encodeURIComponent(w)}`} title={title} className={cls}>
                  <span className="font-hanzi text-[14px]">{w}</span>
                </Link>
              );
            })}
          </div>
          <p className="mt-1.5 text-[10px] leading-relaxed text-ink-3">
            Compounds sharing a character — colored by your live learner state. Click a chip to inspect that word.
          </p>
        </div>
      )}

      {/* Tatoeba examples */}
      {examples.length > 0 && (
        <div>
          <SectionLabel>Examples · Tatoeba</SectionLabel>
          <div className="mt-2 space-y-2">
            {examples.map(([zh, en], i) => (
              <div key={i} className="rounded-card border border-hairline bg-surface p-2.5">
                <div className="font-hanzi text-[15px] leading-loose text-ink">{zh}</div>
                <div className="mt-0.5 text-[12px] text-ink-2">{en}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* context sentence */}
      {contextSentence && (
        <div>
          <SectionLabel>Context in passage</SectionLabel>
          <div className="mt-1.5 border-l-2 border-hairline pl-3 font-hanzi text-[15px] leading-loose text-ink-2">
            {contextSentence}
          </div>
        </div>
      )}
    </div>
  );
}
