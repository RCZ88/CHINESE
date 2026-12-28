'use client';

/**
 * GrammarInspector — the grammar-pattern counterpart of WordInspector.
 * Renders a `grammarInspection(key)` assembly (lib/knowledge/inspect):
 *
 *   - the matched pedagogy pattern (formula / meaning / pinyin / near-miss
 *     notes), with an honest "no pattern record" state when the key resolves
 *     to nothing (teaching lessons found for the RAW key still render) and a
 *     "closest match" note when the resolution was fuzzy;
 *   - which lessons teach it (clickable → /learn/<id>);
 *   - prerequisite lessons via lessonRelations (grammarInspection data);
 *   - related patterns (chip → onOpenPattern, or a /dictionary?grammar= link);
 *   - worked examples extracted from the teaching lessons (.zh-example rows);
 *   - a prominent "Practise this" action → /practice?kind=grammar&keys=<key>;
 *   - "Add pattern to review" track picker, shown only when a grammar learner
 *     item already exists (the WordInspector track-action pattern: busy guard,
 *     try/catch, honest inline error).
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Braces, Dumbbell } from 'lucide-react';
import { db } from '@/lib/db/db';
import { ensureReviewCard, tracksOfItem } from '@/lib/fsrs/fsrs';
import { TRACKS, TRACK_LABELS, type Track } from '@/lib/domain/types';
import { grammarInspection, type GrammarInspection } from '@/lib/knowledge/inspect';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { SpeakerButton } from '@/components/ui/SpeakerButton';
import { SaveToNotesPopover } from '@/components/notes/SaveToNotesPopover';
import { practiceRouteFor, learnLessonHref } from '@/components/inspector/practice-links';
import { cn } from '@/lib/utils';

/** Friendly labels for the lessonRelation strings grammarInspection returns. */
const RELATION_LABELS: Record<string, string> = {
  prerequisite: 'prerequisite for',
  'builds-on': 'builds on',
  continues: 'continuation of',
};

function relationLabel(relation: string): string {
  return RELATION_LABELS[relation] ?? relation;
}

export function GrammarInspector({
  patternKey,
  onOpenPattern,
}: {
  patternKey: string;
  /** navigate to another pattern inside the same dock (dictionary provides it) */
  onOpenPattern?: (key: string) => void;
}) {
  const router = useRouter();

  // inspection assembly — every section honest, never throws to the caller,
  // but the fetch itself is guarded here too (retry affordance below). The
  // loaded/failed entries carry the key they belong to, so a pattern switch
  // re-shows the skeleton without resetting state inside the effect body.
  const [loaded, setLoaded] = React.useState<{ key: string; result: GrammarInspection } | null>(null);
  const [failed, setFailed] = React.useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = React.useState(0);
  React.useEffect(() => {
    let cancelled = false;
    grammarInspection(patternKey).then(
      (result) => {
        if (!cancelled) setLoaded({ key: patternKey, result });
      },
      (err) => {
        if (!cancelled) setFailed({ key: patternKey, message: err instanceof Error ? err.message : String(err) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [patternKey, attempt]);
  const data = loaded?.key === patternKey ? loaded.result : null;
  const loadError = failed?.key === patternKey ? failed.message : null;

  // the canonical id once resolved (pattern.id when matched, else the raw key)
  const canonicalKey = data?.pattern?.id ?? patternKey;

  // grammar learner item — looked up for the canonical id AND the raw key so a
  // pattern-string deep link still finds the tracked item
  const item = useLiveQuery(
    async () => {
      const keys = canonicalKey === patternKey ? [canonicalKey] : [canonicalKey, patternKey];
      for (const k of keys) {
        const row = await db.learnerItems.where('[type+key]').equals(['grammar', k]).first();
        if (row) return row;
      }
      return undefined;
    },
    [canonicalKey, patternKey],
  );
  const existingTracks = useLiveQuery(
    async (): Promise<Track[]> => (item?.id ? tracksOfItem(item.id) : []),
    [item?.id],
    [] as Track[],
  );

  // track-action pattern (WordInspector): busy guard + try/catch + inline error
  const [added, setAdded] = React.useState<Track[]>([]);
  const [trackOpen, setTrackOpen] = React.useState(false);
  const [actionBusy, setActionBusy] = React.useState(false);
  const [actionError, setActionError] = React.useState<string | null>(null);

  async function addToReview(track: Track) {
    if (actionBusy || !item) return;
    setActionBusy(true);
    setActionError(null);
    try {
      // duplicate-safe: the learner item exists → create the card directly on
      // its id (ensureReviewCard is id-keyed and correct)
      await ensureReviewCard(item.id, track);
      setAdded((a) => [...a, track]);
      setTrackOpen(false);
    } catch (e) {
      setActionError(`Add to review failed — ${e instanceof Error ? e.message : String(e)}. Nothing was added.`);
    } finally {
      setActionBusy(false);
    }
  }

  if (!patternKey) {
    return <p className="text-xs text-ink-3">Open a grammar pattern to inspect it.</p>;
  }

  if (loadError) {
    return (
      <div role="alert" className="rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3 text-xs text-cinnabar">
        <div className="font-semibold">Grammar lookup failed — {loadError}</div>
        <div className="mt-2">
          <Button variant="primary" size="sm" onClick={() => setAttempt((n) => n + 1)}>
            Retry lookup
          </Button>
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="skeleton h-40 rounded-card" aria-label="Grammar pattern loading" />;
  }

  const pattern = data.pattern;
  const practiseHref = practiceRouteFor('grammar', canonicalKey);

  return (
    <div className="space-y-4">
      {/* header: pattern + match provenance */}
      <div>
        <div className="flex items-start gap-3">
          <div className="min-w-0">
            <div className="font-hanzi text-[26px] font-semibold leading-[1.3] text-ink">
              {pattern?.pattern ?? patternKey}
            </div>
            {pattern?.pinyin ? <div className="mt-0.5 font-mono text-[12px] text-ink-2">{pattern.pinyin}</div> : null}
          </div>
          <div className="ml-auto flex flex-col items-end gap-1.5">
            <SealBadge tone="indigo">
              <Braces size={11} className="mr-1 -translate-y-px" aria-hidden />
              grammar
            </SealBadge>
            {pattern ? (
              <SealBadge tone="outline">{pattern.category}</SealBadge>
            ) : (
              <SealBadge tone="cinnabar">no pattern record</SealBadge>
            )}
          </div>
        </div>
        {pattern && <div className="mt-2 text-[13px] leading-relaxed text-ink-2">{pattern.meaning}</div>}
        {data.matchedBy === 'fuzzy' && (
          <p className="mt-2 rounded-card border border-ochre/40 bg-ochre-soft px-2 py-1.5 text-[11px] leading-relaxed text-ochre" role="status">
            Closest pattern by token overlap — “{patternKey}” is not an exact id or pattern string. The sections below
            describe the matched pattern.
          </p>
        )}
        {!pattern && (
          <div className="mt-2 rounded-card border border-hairline bg-subtle p-3 text-xs leading-relaxed text-ink-3">
            No grammar-bank record for “{patternKey}”. Patterns live in the pedagogy module that ships with lessons —
            this key may be a custom structure from a lesson or an AI explanation. Lessons referencing it directly are
            still listed below.
          </div>
        )}
      </div>

      {/* formula card */}
      {pattern && (
        <div className="rounded-card border border-hairline bg-surface p-2.5">
          <SectionLabel>Formula</SectionLabel>
          <p className="mt-1.5 font-hanzi text-[17px] leading-loose text-ink">{pattern.structure}</p>
          {pattern.nearMisses.length > 0 && (
            <div className="mt-2.5 space-y-1.5 border-t border-hairline pt-2">
              {pattern.nearMisses.map((nm, i) => (
                <div key={i} className="text-[12px] leading-relaxed">
                  <span className="font-hanzi text-cinnabar">{nm.wrong}</span>
                  <span className="text-ink-2"> — {nm.why}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* direct actions: practise (always) + add-to-review (only when tracked) */}
      <div className="flex flex-wrap items-center gap-2 border-y border-hairline py-3">
        <Button
          variant="primary"
          size="sm"
          onClick={() => router.push(practiseHref)}
          title={`Targeted grammar practice — /practice?kind=grammar&keys=${canonicalKey}`}
        >
          <Dumbbell size={13} /> Practise this
        </Button>
        {item ? (
          <div className="relative">
            <Button
              variant={added.length > 0 || existingTracks.length > 0 ? 'outline' : 'subtle'}
              size="sm"
              onClick={() => setTrackOpen((v) => !v)}
            >
              {existingTracks.length + added.length > 0
                ? `Review track${existingTracks.length + added.length > 1 ? 's' : ''} ✓ (${existingTracks.length + added.length})`
                : 'Add pattern to review'}
              {' ▾'}
            </Button>
            {trackOpen && (
              <div className="absolute left-0 top-9 z-20 w-64 rounded-card border border-strong bg-surface p-1">
                {TRACKS.map((t) => {
                  const on = added.includes(t) || existingTracks.includes(t);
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
                  Grammar pattern “{canonicalKey}” is already in your learner model — this adds an FSRS card on the
                  chosen track.
                </div>
              </div>
            )}
          </div>
        ) : (
          <span className="max-w-[240px] text-[10px] leading-relaxed text-ink-3">
            Not in your learner model yet — grammar items enter it through practice and lesson exercises; then an
            “add pattern to review” picker appears here.
          </span>
        )}
        {pattern && (
          <SaveToNotesPopover
            payload={{
              kind: 'structure',
              formula: pattern.pattern,
              explanation: `${pattern.structure} — ${pattern.meaning}`,
            }}
            triggerLabel="Save pattern"
          />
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

      {/* teaching lessons */}
      <div>
        <SectionLabel>Lessons teaching it</SectionLabel>
        {data.lessons.length === 0 ? (
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
            No stored lessons reference this pattern yet — it may appear once lessons that teach it are generated or
            imported.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {data.lessons.map((l) => (
              <li key={l.lessonId}>
                <Link
                  href={learnLessonHref(l.lessonId)}
                  className="state-change flex items-center justify-between gap-2 rounded-card border border-hairline bg-surface px-2.5 py-2 text-[13px] text-ink hover:border-strong"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <BookOpen size={13} className="shrink-0 text-ink-3" aria-hidden />
                    <span className="min-w-0 truncate">{l.title}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {l.level ? <SealBadge tone="outline" mono>{l.level}</SealBadge> : null}
                    {l.kind ? <SealBadge tone="outline">{l.kind}</SealBadge> : null}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* prerequisite lessons (lessonRelations around the teaching lessons) */}
      <div>
        <SectionLabel>Prerequisites &amp; thread</SectionLabel>
        {data.prerequisiteLessons.length === 0 ? (
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
            No prerequisite or continuation links recorded around the teaching lessons.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {data.prerequisiteLessons.map((p, i) => (
              <li key={`${p.otherLessonId}-${i}`}>
                <Link
                  href={learnLessonHref(p.otherLessonId)}
                  className="state-change flex items-center justify-between gap-2 rounded-card border border-hairline bg-surface px-2.5 py-2 text-[13px] text-ink hover:border-strong"
                >
                  <span className="min-w-0 truncate">{p.otherLessonTitle}</span>
                  <SealBadge tone="ochre">{relationLabel(p.relation)}</SealBadge>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* related patterns */}
      {data.relatedPatterns.length > 0 && (
        <div>
          <SectionLabel>Related patterns</SectionLabel>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {data.relatedPatterns.map((p) =>
              onOpenPattern ? (
                <button
                  key={p.id}
                  onClick={() => onOpenPattern(p.id)}
                  title={`${p.structure} — ${p.meaning}`}
                  className="state-change rounded-chip border border-hairline bg-surface px-2 py-1 text-left hover:border-strong"
                >
                  <span className="font-hanzi text-[14px] text-ink">{p.pattern}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-ink-3">{p.category}</span>
                </button>
              ) : (
                <Link
                  key={p.id}
                  href={`/dictionary?grammar=${encodeURIComponent(p.id)}`}
                  title={`${p.structure} — ${p.meaning}`}
                  className="state-change rounded-chip border border-hairline bg-surface px-2 py-1 text-left hover:border-strong"
                >
                  <span className="font-hanzi text-[14px] text-ink">{p.pattern}</span>
                  <span className="ml-1.5 font-mono text-[10px] text-ink-3">{p.category}</span>
                </Link>
              ),
            )}
          </div>
        </div>
      )}

      {/* worked examples from the teaching lessons */}
      <div>
        <SectionLabel>Worked examples</SectionLabel>
        {data.workedExamples.length === 0 ? (
          <p className="mt-1.5 text-xs leading-relaxed text-ink-3">
            No example or dialogue blocks in the teaching lessons yet — generated lessons usually add worked sentences
            here.
          </p>
        ) : (
          <div className="mt-2 space-y-2">
            {data.workedExamples.map((ex, i) => (
              <div key={`${ex.lessonId}-${i}`} className="rounded-card border border-hairline bg-surface p-2.5">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="zh-example text-ink">{ex.hanzi}</p>
                    <p className="mt-0.5 font-mono text-[12px] text-ink-2">{ex.pinyin}</p>
                    <p className="mt-0.5 text-[12px] leading-relaxed text-ink-2">{ex.translation}</p>
                  </div>
                  <SpeakerButton text={ex.hanzi} />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
