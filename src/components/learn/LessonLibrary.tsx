'use client';

/**
 * Mode 1 — Offline Curriculum, v2 (repair §3, WS-2).
 *
 * Two-level catalogue browse ABOVE the lesson library: TRACK (HSK 1–6 /
 * Grammar Structures) → chapters with honest progress from the generation
 * history → per-chapter action rows whose outcomes are explicitly labeled
 * ('Open static lesson' = identical rebuild; 'Generate practice lesson' =
 * next untaught words; 'Generate from grammar' = chapter grammar focus through
 * the pedagogy module).
 *
 * The lesson library below is grouped by kind (Curriculum / Practice /
 * Standalone) with chapter badge, version chip, variationOf link and per-row
 * actions. Nothing silently overwrites another lesson: generations create new
 * rows, edits bump versions on the same row only, and a duplicate-blocked
 * generation surfaces a warning card with an explicit override.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, ChevronRight, Copy, FileText, GitBranch, RefreshCw, TriangleAlert } from 'lucide-react';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SealBadge } from '@/components/ui/SealBadge';
import { StatChip, useToast } from '@/components/learn/toast';
import { LessonDraftEditor } from '@/components/learn/LessonDraftEditor';
import {
  buildStaticLesson,
  chapterProgress,
  createVariation,
  duplicateLesson,
  editLessonDraft,
  ensureCurriculumSeeded,
  generateFromGrammar,
  generatePracticeLesson,
  getChapters,
  listTracks,
  type GenOutcome,
} from '@/lib/curriculum/catalogue';
import type { DuplicateHit } from '@/lib/curriculum/dedupe';
import type { CurriculumChapterRow, LessonRow } from '@/lib/domain/types';

const SOURCE_BADGE: Record<LessonRow['source'], string> = {
  'offline-curriculum': 'OFFLINE',
  'ai-generated': 'AI GENERATED',
  'manual-import': 'MANUAL IMPORT',
};

const KIND_GROUPS: { key: 'curriculum' | 'practice' | 'standalone'; label: string; hint: string }[] = [
  { key: 'curriculum', label: 'Curriculum lessons', hint: 'stable catalogue lessons — identical on rebuild' },
  { key: 'practice', label: 'Practice lessons', hint: 'rotation-aware generated lessons' },
  { key: 'standalone', label: 'Standalone lessons', hint: 'one-offs — AI / manual imports without a chapter anchor' },
];

function trackLabel(track: string): string {
  const m = /^hsk(\d)$/.exec(track);
  if (m) return `HSK ${m[1]}`;
  if (track === 'grammar-structures') return 'Grammar Structures';
  return track;
}

function openLesson(router: ReturnType<typeof useRouter>, id: string) {
  router.push(`/learn/${encodeURIComponent(id)}`);
}

/** Surface a generation outcome — success opens the runner, failure toasts issues[0]. */
function report(
  toast: (text: string, tone?: 'info' | 'jade' | 'cinnabar') => void,
  router: ReturnType<typeof useRouter>,
  out: GenOutcome,
  okText: string,
): boolean {
  if (out.ok) {
    toast(okText, 'jade');
    openLesson(router, out.lessonId);
    return true;
  }
  toast(out.issues[0] ?? 'Could not build the lesson.', 'cinnabar');
  return false;
}

type ChapterCard = { chapter: CurriculumChapterRow; progress: Awaited<ReturnType<typeof chapterProgress>> };

export function LessonLibrary() {
  const router = useRouter();
  const toast = useToast();
  const [track, setTrack] = React.useState('');
  const [busyChapter, setBusyChapter] = React.useState<{ id: string; action: string } | null>(null);
  const [weakBusy, setWeakBusy] = React.useState(false);
  const [rowBusy, setRowBusy] = React.useState<string | null>(null);
  // §3: in-place structured editing of ONE stored lesson (editLessonDraft)
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [dupWarning, setDupWarning] = React.useState<{
    message: string;
    duplicate: DuplicateHit;
    request: { chapterId?: string };
  } | null>(null);

  // seed the catalogue on every /learn open — idempotent and pack-signature aware
  React.useEffect(() => {
    ensureCurriculumSeeded().catch(() => undefined);
  }, []);

  const tracks = useLiveQuery(() => listTracks(), [], [] as { track: string; chapters: number }[]);
  // derived during render — no state-setting effect: '' until tracks load, then
  // the first track unless the user picked one
  const effectiveTrack = React.useMemo(
    () => (tracks.length && !tracks.some((t) => t.track === track) ? tracks[0].track : track),
    [tracks, track],
  );
  const chapterCards = useLiveQuery(
    async () => {
      if (!effectiveTrack) return [] as ChapterCard[];
      const chapters = await getChapters(effectiveTrack);
      return Promise.all(
        chapters.map(async (chapter) => ({ chapter, progress: await chapterProgress(chapter.id) })),
      );
    },
    [effectiveTrack],
    [] as ChapterCard[],
  );
  const allChapters = useLiveQuery(() => db.curriculumChapters.toArray(), [], [] as CurriculumChapterRow[]);

  const lessons = useLiveQuery(() => db.lessons.toArray(), [], [] as LessonRow[]);
  // ticking clock for the "just saved" chip (fresh lessons < 2 minutes old)
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const progressRows = useLiveQuery(
    () => db.lessonProgress.toArray(),
    [],
    [] as { lessonId: string; completedBlockIds: string[]; completed: boolean; updatedAt: number }[],
  );
  const weakCount = useLiveQuery(
    async () => {
      const items = await db.learnerItems.toArray();
      return items.filter((i) => i.type === 'word' && i.dimensions.overall?.state === 'learning').length;
    },
    [],
    0,
  );
  const hskTotal = useLiveQuery(async () => db.hskWords.count(), [], 0);
  const examplesTotal = useLiveQuery(async () => db.examples.count(), [], 0);

  // keep the track selection valid once the catalogue loads
  // (derived effectiveTrack above — no effect needed)

  const progressByLesson = React.useMemo(() => {
    const map = new Map<string, { done: number; total: number; completed: boolean; updatedAt: number }>();
    for (const l of lessons) {
      const p = progressRows.find((r) => r.lessonId === l.id);
      map.set(l.id, {
        done: p?.completedBlockIds.length ?? 0,
        total: l.blocks.length,
        completed: p?.completed ?? false,
        updatedAt: p?.updatedAt ?? l.updatedAt,
      });
    }
    return map;
  }, [lessons, progressRows]);

  // newest-first by the LESSON's own updatedAt/createdAt (WS-3: a save via
  // saveLessonArtifact rewrites both, so the new row is instantly on top —
  // useLiveQuery above updates the moment db.lessons changes)
  const sorted = React.useMemo(
    () =>
      [...lessons].sort(
        (a, b) => Math.max(b.updatedAt ?? 0, b.createdAt ?? 0) - Math.max(a.updatedAt ?? 0, a.createdAt ?? 0),
      ),
    [lessons],
  );

  const chapterTitleById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const c of allChapters) map.set(c.id, c.title);
    return map;
  }, [allChapters]);

  const lessonTitleById = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const l of lessons) map.set(l.id, l.title);
    return map;
  }, [lessons]);

  // ---------------------------------------------------------------- generation

  async function runChapterAction(chapter: CurriculumChapterRow, action: 'static' | 'practice' | 'grammar') {
    setBusyChapter({ id: chapter.id, action });
    try {
      let out: GenOutcome;
      if (action === 'static') {
        out = await buildStaticLesson(chapter.id);
      } else if (action === 'practice') {
        out = await generatePracticeLesson({ chapterId: chapter.id });
      } else {
        out = await generateFromGrammar(chapter.grammarFocus.length ? chapter.grammarFocus : [chapter.track], {
          chapterId: chapter.id,
        });
      }
      if (!out.ok && out.duplicate) {
        setDupWarning({ message: out.issues[0], duplicate: out.duplicate, request: { chapterId: chapter.id } });
        toast('Generation held as a potential duplicate — nothing stored. Decide below.', 'cinnabar');
        return;
      }
      report(
        toast,
        router,
        out,
        action === 'static'
          ? 'Static catalogue lesson (identical rebuild) — opening the runner.'
          : action === 'practice'
            ? 'Practice lesson generated from the next untaught words — opening the runner.'
            : 'Grammar lesson generated from the pedagogy module — opening the runner.',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Generator failed.', 'cinnabar');
    } finally {
      setBusyChapter(null);
    }
  }

  async function generateWeak() {
    setWeakBusy(true);
    try {
      const out = await generatePracticeLesson();
      if (!out.ok && out.duplicate) {
        setDupWarning({ message: out.issues[0], duplicate: out.duplicate, request: {} });
        toast('Generation held as a potential duplicate — nothing stored. Decide below.', 'cinnabar');
        return;
      }
      report(toast, router, out, 'Lesson built from your weak (Learning-state) words.');
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Generator failed.', 'cinnabar');
    } finally {
      setWeakBusy(false);
    }
  }

  async function retryWithOverride() {
    if (!dupWarning) return;
    const held = dupWarning;
    setDupWarning(null);
    try {
      const out = await generatePracticeLesson({ ...held.request, force: true });
      report(toast, router, out, 'Stored on override — opening the runner.');
      // keep the duplicate warning up on a non-throw failure so the override
      // decision (and its buttons) stays available instead of vanishing
      if (!out.ok) setDupWarning((w) => w ?? held);
    } catch (e) {
      // restore the held warning — nothing was stored, the user can retry
      setDupWarning((w) => w ?? held);
      toast(e instanceof Error ? e.message : 'Override generation failed — nothing was stored.', 'cinnabar');
    }
  }

  async function runRowAction(lesson: LessonRow, action: 'variation' | 'duplicate') {
    setRowBusy(lesson.id);
    try {
      const out = action === 'variation' ? await createVariation(lesson.id) : await duplicateLesson(lesson.id);
      report(
        toast,
        router,
        out,
        action === 'variation'
          ? 'Variation generated from the next untaught slice — the original lesson is untouched.'
          : 'Duplicate stored as a NEW lesson (linked via variationOf) — opening it.',
      );
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Action failed.', 'cinnabar');
    } finally {
      setRowBusy(null);
    }
  }

  /** §3: apply the structured edit to THIS lesson row only (version +1). */
  async function applyRowEdit(lesson: LessonRow, draft: LessonRow) {
    setRowBusy(lesson.id);
    try {
      const out = await editLessonDraft(lesson.id, {
        title: draft.title,
        subtitle: draft.subtitle,
        objectives: draft.objectives,
        targetVocab: draft.targetVocab,
        grammarRefs: draft.grammarRefs,
        blocks: draft.blocks,
      });
      if (out.ok) {
        toast(`Saved — lesson “${draft.title}” is now v${out.version}. The runner re-validates on open.`, 'jade');
        setEditingId(null);
      } else {
        toast(out.issues[0] ?? 'The edit failed validation — nothing was written.', 'cinnabar');
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Edit failed — nothing was written.', 'cinnabar');
    } finally {
      setRowBusy(null);
    }
  }

  // ------------------------------------------------------------------- render

  const busy = (id: string, action: string) => busyChapter?.id === id && busyChapter.action === action;

  return (
    <div className="space-y-6">
      {/* ------------------------------------------- curriculum catalogue browse */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="catalogue-h">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="catalogue-h" className="text-[15px] font-semibold text-ink">
            Curriculum catalogue
          </h2>
          <div className="flex flex-wrap items-center gap-1.5">
            <StatChip label="chapters" value={allChapters.length} />
            <StatChip label="hsk pack" value={hskTotal} tone="neutral" />
            <StatChip label="tatoeba" value={examplesTotal} tone="neutral" />
          </div>
        </div>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
          HSK bands are sliced into chapters of ≤24 words; grammar strands come from the curated pedagogy module.
          Chapter progress is read from the generation history — the honest ledger of what was actually taught.
        </p>

        {tracks.length ? (
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Segmented
              value={effectiveTrack}
              onChange={setTrack}
              size="sm"
              options={tracks.map((t) => ({
                value: t.track,
                label: `${trackLabel(t.track)} · ${t.chapters}`,
                title: `${t.chapters} chapter(s)`,
              }))}
            />
          </div>
        ) : (
          <p className="mt-2 text-xs text-ochre">
            Catalogue is seeding — HSK chapters appear as soon as the data-pack ingestion completes.
          </p>
        )}

        {chapterCards.length ? (
          <ul className="mt-3 space-y-2">
            {chapterCards.map(({ chapter, progress }) => {
              const taughtInChapter = Math.round(progress.coverage * chapter.words.length);
              const enoughWords = chapter.words.length >= 3;
              const grammarTrack = chapter.track === 'grammar-structures';
              return (
                <li key={chapter.id} className="rounded-card border border-hairline bg-inspector p-3.5">
                  <div className="flex flex-wrap items-start gap-2">
                    <BookOpen size={15} className="mt-0.5 shrink-0 text-ink-3" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[14px] font-semibold text-ink">{chapter.title}</span>
                        <SealBadge tone={chapter.curated ? 'indigo' : 'outline'} mono>
                          {chapter.curated ? 'curated' : 'derived'}
                        </SealBadge>
                        <SealBadge tone="outline" mono>
                          {chapter.words.length} words · {chapter.plannedLessons} planned lessons
                        </SealBadge>
                      </div>
                      {chapter.objectives[0] ? (
                        <p className="mt-1 text-xs leading-relaxed text-ink-3">{chapter.objectives[0]}</p>
                      ) : null}
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <div
                          className="h-1 w-28 overflow-hidden rounded-chip bg-subtle"
                          role="progressbar"
                          aria-valuenow={Math.round(progress.coverage * 100)}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-label={`${chapter.title} coverage`}
                        >
                          <div className="h-full bg-ochre" style={{ width: `${Math.round(progress.coverage * 100)}%` }} />
                        </div>
                        <span className="font-mono text-[11px] text-ink-3">
                          {taughtInChapter}/{chapter.words.length} words taught · {progress.lessonsGenerated} lesson{progress.lessonsGenerated === 1 ? '' : 's'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* explicit, labeled outcomes — never a surprise store */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    {grammarTrack ? (
                      <Button
                        variant="primary"
                        size="sm"
                        disabled={Boolean(busyChapter)}
                        onClick={() => void runChapterAction(chapter, 'grammar')}
                        title="Targets and examples come from the pedagogy module for this chapter's grammar focus"
                      >
                        <RefreshCw size={13} />
                        {busy(chapter.id, 'grammar') ? 'Generating…' : 'Generate from grammar'}
                        <span className="ml-1 text-[10px] text-ink-2">{chapter.grammarFocus.join(' · ') || 'strand'}</span>
                      </Button>
                    ) : null}
                    <Button
                      variant={grammarTrack ? 'outline' : 'primary'}
                      size="sm"
                      disabled={Boolean(busyChapter) || !enoughWords}
                      onClick={() => void runChapterAction(chapter, 'practice')}
                      title="New practice lesson from this chapter's next untaught words (rotation-aware)"
                    >
                      {busy(chapter.id, 'practice') ? 'Generating…' : 'Generate practice lesson'}
                    </Button>
                    <span className="text-[11px] text-ink-3">next untaught words</span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={Boolean(busyChapter) || !enoughWords}
                      onClick={() => void runChapterAction(chapter, 'static')}
                      title="Deterministic lesson on the chapter's first dictionary-backed words — rebuilt identically every time"
                    >
                      {busy(chapter.id, 'static') ? 'Building…' : 'Open static lesson'}
                    </Button>
                    <span className="text-[11px] text-ink-3">identical rebuild</span>
                    {!enoughWords ? (
                      <span className="text-[11px] text-ochre">chapter has fewer than 3 words — nothing honest to build</span>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : tracks.length ? (
          <p className="mt-3 text-xs text-ink-3">No chapters in this track yet.</p>
        ) : null}

        <div className="mt-2">
          <SealBadge tone="outline" mono>
            provenance: HSK 3.0 + CC-CEDICT + Tatoeba + pedagogy module (deterministic)
          </SealBadge>
        </div>
      </section>

      {/* ---------------------------------------------- generator: weak words */}
      <section className="rounded-card border border-hairline bg-surface p-4 sm:p-5" aria-labelledby="gen-weak">
        <h2 id="gen-weak" className="text-[15px] font-semibold text-ink">
          Generate from your weak words
        </h2>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
          Rotation-aware: words already covered by ANY past generated lesson are skipped first, so this never re-issues
          an earlier lesson&rsquo;s slice.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" disabled={weakBusy || weakCount === 0} onClick={generateWeak}>
            {weakBusy ? 'Building…' : 'Build from weak words'}
          </Button>
          <StatChip label="learning words" value={weakCount} tone="ochre" />
        </div>
        {weakCount === 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-ink-3">
            No words in the Learning state yet. Add words to review from the Reader or Dictionary, or import an HSK
            baseline — there is nothing honest to build a weak-words lesson from right now.
          </p>
        ) : null}
      </section>

      {/* ------------------------------------------------- duplicate override */}
      {dupWarning ? (
        <section
          role="alert"
          className="rounded-card border border-ochre/40 bg-ochre-soft p-4 sm:p-5"
          aria-labelledby="dup-h"
        >
          <div className="flex items-center gap-2">
            <TriangleAlert size={15} className="text-ochre" />
            <h2 id="dup-h" className="text-[14px] font-semibold text-ochre">
              1 potential duplicate — nothing stored yet
            </h2>
          </div>
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-2">{dupWarning.message}</p>
          {dupWarning.duplicate.reasons.length ? (
            <ul className="mt-1.5 space-y-0.5">
              {dupWarning.duplicate.reasons.slice(0, 3).map((r, i) => (
                <li key={i} className="font-mono text-[11px] leading-relaxed text-ink-3">
                  — {r}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="primary" size="sm" onClick={() => void retryWithOverride()}>
              Generate anyway (override)
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDupWarning(null)}>
              Cancel
            </Button>
          </div>
          <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
            Overriding stores the lesson as-is (it will be linked and counted in the chapter progress). Cancelling
            leaves the library untouched.
          </p>
        </section>
      ) : null}

      {/* -------------------------------------------------------- lesson library */}
      <section aria-labelledby="library" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 id="library" className="text-[15px] font-semibold text-ink">
            Lesson library
          </h2>
          <StatChip label="lessons" value={lessons.length} />
        </div>

        {lessons.length === 0 ? (
          <EmptyStateCard title="No lessons in your local library yet">
            <p>
              Open a static chapter lesson or generate a practice lesson above (fully offline), generate with the AI
              Lesson Studio, or paste an AI chat answer via Manual Import. Everything is stored locally in IndexedDB.
            </p>
          </EmptyStateCard>
        ) : (
          KIND_GROUPS.map((group) => {
            const rows = sorted.filter((l) => (l.kind ?? 'standalone') === group.key);
            if (!rows.length) return null;
            return (
              <div key={group.key} className="space-y-2">
                <div className="flex items-center gap-2">
                  <h3 className="text-[13px] font-semibold text-ink">{group.label}</h3>
                  <StatChip label="count" value={rows.length} tone="neutral" />
                  <span className="text-[11px] text-ink-3">{group.hint}</span>
                </div>
                <ul className="space-y-2">
                  {rows.map((l) => {
                    const p = progressByLesson.get(l.id);
                    const done = p?.done ?? 0;
                    const total = p?.total ?? l.blocks.length;
                    const pct = total ? Math.round((done / total) * 100) : 0;
                    const started = (p?.done ?? 0) > 0;
                    const exCount = l.blocks.filter((b) => b.type === 'exercise').length;
                    const isPractice = (l.kind ?? 'standalone') === 'practice';
                    const chapterTitle = l.chapterId ? chapterTitleById.get(l.chapterId) : undefined;
                    // WS-3: lessons saved < 2 minutes ago get a clear highlight chip
                    const justSaved = now - Math.max(l.updatedAt ?? 0, l.createdAt ?? 0) < 2 * 60 * 1000;
                    return (
                      <li key={l.id} className="state-change rounded-card border border-hairline bg-surface p-4 hover:border-strong">
                        <div className="flex flex-wrap items-start gap-3">
                          <FileText size={16} className="mt-0.5 shrink-0 text-ink-3" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openLesson(router, l.id)}
                                className="text-left text-[14px] font-semibold text-ink underline-offset-2 hover:underline"
                              >
                                {l.title}
                              </button>
                              <SealBadge tone="indigo" mono>
                                {l.level}
                              </SealBadge>
                              {chapterTitle ? (
                                <SealBadge tone="ochre" mono title={chapterTitle}>
                                  {chapterTitle.length > 26 ? `${chapterTitle.slice(0, 26)}…` : chapterTitle}
                                </SealBadge>
                              ) : null}
                              <SealBadge tone="outline" mono>
                                v{l.version ?? 1}
                              </SealBadge>
                              <SealBadge tone="outline" mono>
                                {SOURCE_BADGE[l.source]}
                              </SealBadge>
                              <SealBadge tone="outline" mono>
                                {l.blocks.length} blocks · {exCount} exercises
                              </SealBadge>
                              {justSaved ? (
                                <SealBadge tone="jade" mono title="Saved less than 2 minutes ago">
                                  just saved
                                </SealBadge>
                              ) : null}
                              {l.variationOf ? (
                                <Link
                                  href={`/learn/${encodeURIComponent(l.variationOf)}`}
                                  className="inline-flex items-center gap-1 rounded-chip border border-indigo/40 bg-indigo-soft px-1.5 py-0.5 font-mono text-[10px] text-indigo hover:border-strong"
                                  title={lessonTitleById.get(l.variationOf) ?? 'source lesson'}
                                >
                                  <GitBranch size={10} />
                                  variation of {lessonTitleById.get(l.variationOf)?.slice(0, 18) ?? l.variationOf.slice(0, 12)}
                                </Link>
                              ) : null}
                              {p?.completed ? <SealBadge tone="jade" mono>completed</SealBadge> : null}
                            </div>
                            {l.subtitle ? <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{l.subtitle}</p> : null}
                            {l.objectives[0] ? (
                              <p className="mt-1 text-xs text-ink-3">objective — {l.objectives[0]}</p>
                            ) : null}
                            <div className="mt-2 flex items-center gap-2">
                              <div
                                className="h-1 w-32 overflow-hidden rounded-chip bg-subtle"
                                role="progressbar"
                                aria-valuenow={pct}
                                aria-valuemin={0}
                                aria-valuemax={100}
                                aria-label={`${l.title} progress`}
                              >
                                <div className="h-full bg-jade" style={{ width: `${pct}%` }} />
                              </div>
                              <span className="font-mono text-[11px] text-ink-3">
                                {done}/{total} blocks
                              </span>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-2">
                            <Button
                              variant={started && !p?.completed ? 'primary' : 'outline'}
                              size="sm"
                              onClick={() => openLesson(router, l.id)}
                            >
                              {p?.completed ? 'Revisit' : started ? 'Continue' : 'Open'}
                              <ChevronRight size={14} />
                            </Button>
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="xs"
                                disabled={rowBusy === l.id}
                                title={
                                  isPractice
                                    ? 'Regenerate: the chapter next untaught slice as a NEW lesson (original untouched)'
                                    : 'New variation: the chapter next untaught slice as a NEW lesson (original untouched)'
                                }
                                onClick={() => void runRowAction(l, 'variation')}
                              >
                                <RefreshCw size={11} />
                                {rowBusy === l.id ? '…' : isPractice ? 'Regenerate' : 'New variation'}
                              </Button>
                              <Button
                                variant="outline"
                                size="xs"
                                disabled={rowBusy === l.id}
                                title="Intentional duplicate: a deep copy stored as a NEW lesson, linked via variationOf"
                                onClick={() => void runRowAction(l, 'duplicate')}
                              >
                                <Copy size={11} />
                                {rowBusy === l.id ? '…' : 'Duplicate'}
                              </Button>
                              <Button
                                variant="ghost"
                                size="xs"
                                aria-expanded={editingId === l.id}
                                title="Structured edit of THIS lesson only — re-validated, version +1 (§3)"
                                onClick={() => setEditingId(editingId === l.id ? null : l.id)}
                              >
                                <FileText size={11} />
                                {editingId === l.id ? 'Close editor' : 'Edit'}
                              </Button>
                            </div>
                          </div>
                        </div>
                        {editingId === l.id ? (
                          <div className="mt-2">
                            <LessonDraftEditor
                              initial={l}
                              onApply={(draft) => void applyRowEdit(l, draft)}
                              busy={rowBusy === l.id}
                              applyLabel="Save edits (v+1)"
                              headerExtra={<SealBadge tone="outline" mono>{l.id.slice(0, 14)}</SealBadge>}
                            />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
