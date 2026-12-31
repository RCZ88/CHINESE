'use client';

/**
 * Lesson Runner — single-column (max 760px) block stream. Renders every
 * allowlisted block through the registry, persists progress
 * (lessonProgress.updatedAt on each change), grades exercises with the
 * application-owned engine, and on completion records sightings + the
 * LessonCompleted event + the F1 handoff export. The AppShell DENSE_ROUTES
 * policy auto-collapses the sidebar — no local sidebar.
 *
 * §3 re-validation on open: the stored row is re-checked against the lesson
 * schema; an invalid row renders a persistent dismissible cinnabar banner
 * with the concrete issue paths — reading is never blocked, and the valid
 * path stays visually identical (zero banner).
 *
 * WS2 (structure-first rendering): the parsed lesson (lessonSchema) drives
 * the stream — LessonHero masthead (pattern pill + est time + mastery +
 * bulk "save key structures"), the pedagogy.coreIntuition lead card, and
 * the LessonFocusProvider that links the formula stage tiles with every
 * color-coded span in the examples/dialogue below (hover / tap both ways).
 * Lessons without authored spans use the deterministic fallbackSpans map.
 *
 * WS5 (difficulty moves into the lesson): an inline difficulty segmented
 * control under the masthead switches the tier LIVE — LessonDifficultyProvider
 * feeds every block (exercises re-scaffold instantly, pure client state,
 * offline-safe) and the choice persists via setLessonDifficulty (Dexie write
 * + audit). "Ask AI to re-adapt" opens the global AI bridge drawer with a
 * pre-filled companion-variant request (and copies it to the clipboard).
 * ?resume=1 scrolls to the first incomplete interactive block with a flash
 * ring.
 */
import * as React from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { ChevronLeft, ChevronRight, ClipboardCopy, ArrowLeft, Sparkles, TriangleAlert, X } from 'lucide-react';
import { ulid } from 'ulid';
import { db, getSetting } from '@/lib/db/db';
import { lessonSchema, type Lesson, type LessonBlockType, type SlotRole, type Exercise } from '@/lib/lessons/schema';
import { fallbackSpans, type FallbackSpan } from '@/lib/lessons/highlight';
import { fireCeremony } from '@/lib/motion/ceremony';
import { getRecommendedNextLessonIds } from '@/lib/aibridge/bundle';
import { createNote, payloadToMarkdown, type SaveToNotesPayload } from '@/lib/notes/clips';
import { usePinyinPrefs } from '@/lib/pinyin/prefs';
import { cn } from '@/lib/utils';
import { buildSimplificationMap } from '@/lib/dictionary/dictionary';
import { recordSighting } from '@/lib/learner/model';
import { logEvents } from '@/lib/events/events';
import { buildHandoffFromState } from '@/lib/ai/handoff';
import {
  buildReAdaptPrompt,
  defaultTierFromPreference,
  effectiveDifficulty,
  LessonDifficultyProvider,
  setLessonDifficulty,
  type LessonDifficultyValue,
} from '@/lib/lessons/difficulty';
import { Button } from '@/components/ui/button';
import { SealBadge } from '@/components/ui/SealBadge';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { Segmented } from '@/components/ui/controls';
import { KeycapHints, StatChip, ToastProvider, copyText, useToast } from '@/components/learn/toast';
import { MasterPinyinToggle } from '@/components/learn/PinyinRuby';
import { SectionRenderer } from '@/components/learn/sections/SectionRenderer';
import { isV2Lesson } from '@/lib/lessons/v2/schema';
import { useAIBridgeAction } from '@/components/shell/AppShell';
import { BlockCard } from '@/components/learn/blocks/BlockRenderer';
import { LessonFocusProvider } from '@/components/learn/blocks/LessonFocus';
import { LessonHero } from '@/components/learn/blocks/LessonHero';
import type { GradeResult } from '@/lib/lessons/grading';
import type { KnowledgeEntityRef } from '@/lib/domain/types';
import {
  LESSON_DIFFICULTIES,
  LESSON_DIFFICULTY_LABELS,
  type AttemptRow,
  type LessonDifficulty,
  type LessonProgressRow,
  type LessonRow,
} from '@/lib/domain/types';

function promptOfExercise(ex: Exercise): string {
  switch (ex.kind) {
    case 'mcq':
      return ex.prompt;
    case 'cloze':
      return ex.sentence;
    case 'sentence-order':
      return ex.english;
    case 'translation':
      return ex.prompt;
    case 'grammar-correction':
      return ex.wrong;
    case 'free-writing':
      return ex.prompt;
    case 'listening':
      return ex.question;
    case 'speaking':
      return ex.phrase;
  }
}

/** Bilingual tier labels for the runner's segmented control (Settings → Study uses the same pairs). */
const DIFFICULTY_BILINGUAL: Record<LessonDifficulty, string> = {
  foundational: 'Foundational 基础',
  standard: 'Standard 标准',
  challenging: 'Challenging 挑战',
  stretch: 'Stretch 拔高',
};

export default function LessonRunnerPage() {
  return (
    <ToastProvider>
      <LessonRunner />
    </ToastProvider>
  );
}

function LessonRunner() {
  const params = useParams<{ id: string }>();
  const id = Array.isArray(params?.id) ? params.id[0] : params?.id;
  const toast = useToast();

  // lesson load — undefined = loading, null = missing, row = ready
  const [lesson, setLesson] = React.useState<LessonRow | null | undefined>(undefined);

  React.useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      try {
        const row = await db.lessons.get(id);
        if (cancelled) return;
        setLesson(row ?? null);
        // create the progress row on FIRST open only — a direct get here can
        // never race the useLiveQuery above, so existing progress is safe.
        if (row) {
          const existing = await db.lessonProgress.get(id);
          if (!existing && !cancelled) {
            await db.lessonProgress.put({
              lessonId: id,
              startedAt: Date.now(),
              updatedAt: Date.now(),
              completedBlockIds: [],
              exerciseResults: {},
              completed: false,
            });
          }
        }
      } catch {
        if (!cancelled) setLesson(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  const status = !id ? 'missing' : lesson === undefined ? 'loading' : lesson ? 'ready' : 'missing';

  // §3 re-validation on load — the stored JSON must still satisfy the lesson
  // schema (mirrors what storeAiLesson / editLessonDraft enforced at write
  // time). The SAME parse produces the fully-typed lesson used for the
  // structure-first rendering (segments / spans / pedagogy included).
  const parsed = React.useMemo(() => (lesson ? lessonSchema.safeParse(lesson) : null), [lesson]);
  const schemaIssues = React.useMemo(
    () => (parsed && !parsed.success ? parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) : null),
    [parsed],
  );
  /** typed lesson — null when the stored row failed re-validation */
  const typed: Lesson | null = parsed?.success ? parsed.data : null;
  // the warning is persistent but dismissible per lesson id
  const [dismissedFor, setDismissedFor] = React.useState<string | null>(null);

  // live progress row (created above on first open)
  const progress = useLiveQuery(async () => (id ? await db.lessonProgress.get(id) : undefined), [id]);

  // deterministic fallback spans for lessons without authored spans
  const fallbackMap = React.useMemo(() => (typed ? fallbackSpans(typed) : new Map<string, FallbackSpan[]>()), [typed]);

  // interactive linked highlighting — one active slot role across all blocks
  const [activeRole, setActiveRole] = React.useState<SlotRole | null>(null);
  const focusValue = React.useMemo(() => ({ activeRole, setActiveRole }), [activeRole]);

  // ---------------------------------------------- WS5 per-lesson difficulty (live)
  // aiTier — the tier the lesson was DESIGNED at, DERIVED from the row
  // (legacy rows backfill to 'standard' chosen by the AI). It keeps powering
  // the "AI chose <tier>" badge + the re-adaptation prompt even after the user
  // switches tiers live. difficulty — the tier blocks render at RIGHT NOW:
  // a live user override first, then the lesson's saved USER choice, then the
  // Settings → Study default tier (difficultyDefault), and finally the
  // designed tier (derived state, no effect — every override wins from the
  // moment it exists).
  const [difficultyOverride, setDifficultyOverride] = React.useState<LessonDifficulty | null>(null);
  const [difficultySourceOverride, setDifficultySourceOverride] = React.useState<'ai' | 'user' | null>(null);
  // Settings → Study "Default difficulty 默认难度" (difficultyDefault): 'auto'
  // keeps the AI's per-lesson tier; a fixed tier opens every lesson there.
  const [settingsPref, setSettingsPref] = React.useState<'auto' | LessonDifficulty>('auto');
  React.useEffect(() => {
    let alive = true;
    getSetting()
      .then((s) => {
        if (alive) setSettingsPref(s.difficultyDefault ?? 'auto');
      })
      .catch(() => {
        /* settings unreadable — the AI-designed tier stands */
      });
    return () => {
      alive = false;
    };
  }, []);
  const aiTier = effectiveDifficulty(lesson);
  const lessonUserChoice = lesson?.difficultySource === 'user' ? aiTier : null;
  const settingsTier = defaultTierFromPreference(settingsPref, aiTier);
  const appliesSettings = settingsPref !== 'auto' && lessonUserChoice === null;
  const baseTier = lessonUserChoice ?? (appliesSettings ? settingsTier : aiTier);
  const difficulty = difficultyOverride ?? baseTier;
  const difficultySource = difficultySourceOverride ?? (lessonUserChoice ? 'user' : appliesSettings ? 'default' : 'ai');
  const { openBridge } = useAIBridgeAction();

  const changeDifficulty = React.useCallback(
    async (tier: LessonDifficulty) => {
      if (!lesson || tier === difficulty) return;
      // instant client-side adaptation FIRST (zero latency, offline-safe) —
      // the persistence write below just makes the choice durable
      setDifficultyOverride(tier);
      setDifficultySourceOverride('user');
      try {
        const changed = await setLessonDifficulty(lesson.id, tier, 'user');
        toast(
          changed
            ? `Difficulty set to ${LESSON_DIFFICULTY_LABELS[tier]} — exercises re-adapted instantly.`
            : `Lesson row missing — ${LESSON_DIFFICULTY_LABELS[tier]} applies to this session only.`,
          changed ? 'jade' : 'cinnabar',
        );
      } catch (err) {
        toast(
          `Difficulty shown at ${LESSON_DIFFICULTY_LABELS[tier]} for this session — the save failed (${err instanceof Error ? err.message : String(err)}).`,
          'cinnabar',
        );
      }
    },
    [lesson, difficulty, toast],
  );

  async function askAiReAdapt() {
    if (!lesson) return;
    // belt and braces: open the global AI bridge drawer with the pre-filled
    // re-adaptation request AND copy the prompt to the clipboard
    const prompt = buildReAdaptPrompt(aiTier, difficulty, lesson.title);
    let ok = false;
    try {
      ok = await copyText(prompt);
    } catch {
      ok = false;
    }
    try {
      openBridge('autonomous-bundle', 'Re-adapt lesson difficulty', {
        lessonTitle: lesson.title,
        currentTier: aiTier,
        targetTier: difficulty,
        request: prompt,
      });
    } catch {
      // drawer unavailable (rendered outside the AppShell) — clipboard copy stands
    }
    toast(
      ok
        ? 'Re-adaptation prompt copied — paste into your AI chat or use the drawer.'
        : 'Clipboard blocked — open the AI drawer for the re-adaptation request.',
      ok ? 'jade' : 'cinnabar',
    );
  }

  const difficultyValue = React.useMemo<LessonDifficultyValue>(
    () => ({
      difficulty,
      setDifficulty: (tier) => void changeDifficulty(tier),
      // feeds the foundational/standard cloze word-bank distractors
      targetVocab: typed?.targetVocab ?? lesson?.targetVocab,
    }),
    [difficulty, changeDifficulty, typed, lesson],
  );

  // simplification map for the grading engine (loaded once)
  const [simplify, setSimplify] = React.useState<((s: string) => string) | undefined>();
  React.useEffect(() => {
    let alive = true;
    buildSimplificationMap()
      .then((m) => {
        if (alive) setSimplify(() => (s: string) => [...s].map((ch) => m.get(ch) ?? ch).join(''));
      })
      .catch(() => {
        /* deterministic grading still works without the map */
      });
    return () => {
      alive = false;
    };
  }, []);

  // current block index — resumes from lastBlockId (derived, no effect)
  const blocks = React.useMemo<LessonBlockType[]>(
    () => (typed ? typed.blocks : ((lesson?.blocks ?? []) as LessonBlockType[])),
    [typed, lesson],
  );
  const [idxOverride, setIdxOverride] = React.useState<number | null>(null);
  const idx = React.useMemo(() => {
    if (idxOverride !== null) return Math.min(idxOverride, Math.max(0, blocks.length - 1));
    if (progress?.lastBlockId) {
      const i = blocks.findIndex((b) => b.id === progress.lastBlockId);
      if (i >= 0) return i;
    }
    return 0;
  }, [idxOverride, blocks, progress]);

  const completedIds = React.useMemo(() => new Set(progress?.completedBlockIds ?? []), [progress]);
  const exercisesTotal = React.useMemo(
    () => blocks.filter((b) => b.type === 'exercise').length,
    [blocks],
  );
  const correctCount = React.useMemo(() => {
    if (!progress?.exerciseResults) return 0;
    return Object.values(progress.exerciseResults).filter((r) => r.correct).length;
  }, [progress]);

  // has the lesson any key structures worth the bulk-save action?
  const hasStructures = React.useMemo(
    () => Boolean(typed?.blocks.some((b) => b.type === 'word-order-formula' || b.type === 'contrast-table')),
    [typed],
  );

  // ---------------------------------------------------------- block navigation
  async function patchProgress(patch: Partial<Omit<LessonProgressRow, 'lessonId' | 'startedAt' | 'updatedAt'>>) {
    if (!id) return;
    await db.lessonProgress.update(id, { ...patch, updatedAt: Date.now() });
  }

  const cardRefs = React.useRef<(HTMLDivElement | null)[]>([]);

  React.useEffect(() => {
    if (status !== 'ready') return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const el = cardRefs.current[idx];
    el?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
  }, [idx, status]);

  // WS5 — ?resume=1: scroll to the first incomplete interactive block (the
  // runner already restores `idx` from lastBlockId; this deep-links past the
  // completed reading blocks). Runs once, after progress has loaded; falls
  // back to any incomplete block → lastBlockId → the final block. The flash
  // ring uses the Web Animations API (no className mutation — React keeps
  // owning the class attribute, `focal-frame` on the current block stays safe).
  const resumeHandled = React.useRef(false);
  React.useEffect(() => {
    if (status !== 'ready' || resumeHandled.current || progress === undefined || blocks.length === 0) return;
    resumeHandled.current = true;
    if (new URLSearchParams(window.location.search).get('resume') !== '1') return;
    const target =
      blocks.find((b) => b.type === 'exercise' && !completedIds.has(b.id)) ??
      blocks.find((b) => !completedIds.has(b.id)) ??
      blocks.find((b) => b.id === progress?.lastBlockId) ??
      blocks[blocks.length - 1];
    const t = window.setTimeout(() => {
      const el = target ? document.getElementById(`block-${target.id}`) : null;
      if (!el) return;
      const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      el.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      try {
        // subtle jade flash ring — fades out on its own, zero layout impact
        el.animate?.(
          [
            { outline: '2px solid #1f6454', outlineOffset: '2px' },
            { outline: '2px solid rgba(31, 100, 84, 0)', outlineOffset: '2px' },
          ],
          { duration: reduced ? 0 : 1600, easing: 'ease-out' },
        );
      } catch {
        // WAAPI unavailable — the scroll alone is the resume affordance
      }
    }, 150);
    return () => window.clearTimeout(t);
  }, [status, progress, blocks, completedIds]);

  async function goto(next: number) {
    if (!lesson) return;
    const clamped = Math.max(0, Math.min(blocks.length - 1, next));
    setIdxOverride(clamped);
    const blockId = blocks[clamped]?.id;
    if (blockId) await patchProgress({ lastBlockId: blockId });
  }

  async function markComplete(blockId: string) {
    if (!progress || completedIds.has(blockId)) return;
    const completedBlockIds = [...progress.completedBlockIds, blockId];
    await patchProgress({ completedBlockIds });
  }

  async function nextBlock() {
    if (!lesson) return;
    const block = blocks[idx];
    if (block && !completedIds.has(block.id)) await markComplete(block.id);
    if (idx >= blocks.length - 1) {
      await completeLesson();
    } else {
      await goto(idx + 1);
    }
  }

  // ------------------------------------------------------------- exercise book
  async function onExerciseResult(ex: Exercise, result: GradeResult, responseSerialized: string, overrideCorrect?: boolean) {
    if (!id || !lesson) return;
    const blockId = blocks.find((b) => b.type === 'exercise' && b.exercise.id === ex.id)?.id;
    try {
      const prev = await db.lessonProgress.get(id);
      const exerciseResults = {
        ...(prev?.exerciseResults ?? {}),
        [ex.id]: { correct: overrideCorrect ?? result.correct, response: responseSerialized, at: Date.now() },
      };
      const completedBlockIds = blockId && !(prev?.completedBlockIds ?? []).includes(blockId)
        ? [...(prev?.completedBlockIds ?? []), blockId]
        : prev?.completedBlockIds ?? [];
      await db.lessonProgress.put({
        lessonId: id,
        startedAt: prev?.startedAt ?? Date.now(),
        updatedAt: Date.now(),
        lastBlockId: prev?.lastBlockId,
        completed: prev?.completed ?? false,
        completedBlockIds,
        exerciseResults,
      });
      await db.attempts.put({
        id: ulid(),
        ts: Date.now(),
        lessonId: id,
        exerciseId: ex.id,
        // the schema's zod enum validates membership of DIMENSIONS — the
        // stored row keeps the narrow Dimension union
        dimension: ex.dimension as AttemptRow['dimension'],
        kind: 'lesson-exercise',
        correct: overrideCorrect ?? result.correct,
        response: responseSerialized,
        expected: result.expected,
      });
    } catch (err) {
      // verdict UI already rendered — warn honestly that it was not persisted
      toast(
        `Attempt not recorded — the verdict shown was not persisted (${err instanceof Error ? err.message : String(err)}).`,
        'cinnabar',
      );
    }
  }

  // ------------------------------------------------------------ lesson completion
  const [firedCompletion, setFiredCompletion] = React.useState(false);

  async function completeLesson() {
    if (!id || !lesson) return;
    const prev = await db.lessonProgress.get(id);
    if (prev?.completed) {
      setFiredCompletion(true);
      return;
    }
    // complete the recap block too
    const recapId = lesson.blocks[lesson.blocks.length - 1]?.id;
    const completedBlockIds = recapId && !(prev?.completedBlockIds ?? []).includes(recapId)
      ? [...(prev?.completedBlockIds ?? []), recapId]
      : prev?.completedBlockIds ?? [];
    await db.lessonProgress.put({
      lessonId: id,
      startedAt: prev?.startedAt ?? Date.now(),
      updatedAt: Date.now(),
      lastBlockId: prev?.lastBlockId,
      completed: true,
      completedBlockIds,
      exerciseResults: prev?.exerciseResults ?? {},
    });
    // sightings cap at Encountered — never mastery
    for (const v of lesson.targetVocab) {
      try {
        await recordSighting('word', v.word, { kind: 'lesson', ref: lesson.id, at: Date.now() });
      } catch {
        // sighting is best-effort; completion itself already persisted
      }
    }
    await logEvents({
      type: 'LessonCompleted',
      lessonId: lesson.id,
      score: correctCount,
      of: exercisesTotal,
    });
    setFiredCompletion(true);
    // V5 Dragon Ceremony — every lesson completion celebrates; a completed
    // AI-recommended milestone upgrades to the milestone-mastery ceremony.
    try {
      const recommended = await getRecommendedNextLessonIds();
      if (recommended.includes(lesson.id)) {
        fireCeremony({
          kind: 'milestone-mastery',
          title: '龙腾印成 · Milestone Mastered',
          subtitle: lesson.title,
        });
      } else {
        fireCeremony({
          kind: 'lesson-complete',
          title: '课业圆满 · Lesson Complete',
          subtitle: lesson.title,
        });
      }
    } catch {
      // ceremony is best-effort — completion itself already persisted
    }
    toast('Lesson completed — sightings recorded (encountered only, never mastered).', 'jade');
  }

  async function copyCompletionHandoff() {
    if (!id || !lesson) return;
    const rows = await db.attempts.where('lessonId').equals(id).toArray();
    const wrong = rows.filter((a) => !a.correct);
    const exById = new Map<string, Exercise>();
    for (const b of blocks) {
      if (b.type === 'exercise') exById.set(b.exercise.id, b.exercise);
    }
    const errors = wrong.slice(0, 12).map((a: AttemptRow) => {
      const ex = a.exerciseId ? exById.get(a.exerciseId) : undefined;
      return { prompt: ex ? promptOfExercise(ex) : 'lesson exercise', response: a.response, expected: a.expected };
    });
    const prompt = await buildHandoffFromState({
      sessionKind: 'lesson',
      errors,
      targets: lesson.targetVocab.map((v) => ({ word: v.word, pinyin: v.pinyin, meaning: v.meaning })),
    });
    const ok = await copyText(prompt);
    toast(
      ok ? 'Handoff prompt copied — paste into a fresh AI chat to generate the next lesson.' : 'Clipboard blocked.',
      ok ? 'jade' : 'cinnabar',
    );
  }

  // ------------------------------------------------------- bulk "save structures"
  /** Every formula + contrast row of the lesson → one new note (clips.ts). */
  async function saveAllKeyStructures() {
    if (!typed) return;
    const payloads: SaveToNotesPayload[] = [];
    for (const b of typed.blocks) {
      if (b.type === 'word-order-formula') {
        payloads.push({ kind: 'structure', formula: b.formula, explanation: b.explanation });
      } else if (b.type === 'contrast-table') {
        for (const r of b.rows) {
          const row = Array.isArray(r) ? { left: r[0], right: r[1] } : { left: r.left, right: r.right, why: r.why };
          payloads.push({ kind: 'contrast', wrong: row.left, right: row.right, why: row.why });
        }
      }
    }
    if (!payloads.length) return;
    const body = payloads.map((p) => payloadToMarkdown(p)).join('\n\n');
    try {
      const note = await createNote({
        title: `Lesson — ${typed.title} · key structures`,
        body,
        tags: ['lesson', 'structures', `lesson:${typed.id}`],
      });
      toast(`Saved ${payloads.length} key structure(s) to the new note “${note.title}”.`, 'jade');
    } catch (err) {
      toast(`Could not save the structures — ${err instanceof Error ? err.message : String(err)}.`, 'cinnabar');
    }
  }

  // global arrow navigation (blocks) — guarded away from inputs/chips
  React.useEffect(() => {
    if (status !== 'ready') return;
    const handler = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLButtonElement) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void goto(idx - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        void nextBlock();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, idx, blocks, progress]);

  // ------------------------------------------------------------------ render
  if (status === 'loading') {
    return (
      <div className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-6">
        <div className="skeleton h-40 w-full rounded-card" />
      </div>
    );
  }

  if (status === 'missing' || !lesson) {
    return (
      <div className="mx-auto w-full max-w-[760px] px-4 py-8 sm:px-6">
        <EmptyStateCard title="Lesson not found">
          <p>No lesson with this id exists in the local library — it may have been removed, or the link is stale.</p>
          <Link href="/learn" className="mt-2 inline-flex items-center gap-1 text-sm text-ink-2 underline underline-offset-2 hover:text-ink">
            <ArrowLeft size={14} /> Back to the Lesson Studio
          </Link>
        </EmptyStateCard>
      </div>
    );
  }

  const pct = blocks.length ? Math.round((completedIds.size / blocks.length) * 100) : 0;
  const isLast = idx === blocks.length - 1;
  const pinyinMaster = usePinyinPrefs((s) => s.master);
  const currentBlock = blocks[idx];
  const currentIsRecap = currentBlock?.type === 'recap';

  return (
    <div
      className={cn('mx-auto w-full max-w-[760px] px-4 py-8 sm:px-6', !pinyinMaster && 'pinyin-hidden')}
      data-hanzi-selectable
    >
      {/* V5.8 sticky lesson toolbar — master pinyin + selection hint */}
      <div className="glass-static sticky top-0 z-30 mb-3 flex flex-wrap items-center gap-2 px-3 py-2" data-tour="lesson-pinyin">
        <MasterPinyinToggle />
        <span className="text-[11px] leading-tight text-ink-3">
          Highlight any hanzi to open the Hanzi Visualizer · 每小节可独立开关拼音
        </span>
      </div>

      {/* schema re-validation warning — honest, dismissible, never blocks reading */}
      {schemaIssues && dismissedFor !== lesson.id ? (
        <section
          role="alert"
          aria-labelledby="schema-warn-h"
          className="mb-4 rounded-card border border-cinnabar/40 bg-cinnabar-soft p-3 sm:p-4"
        >
          <div className="flex items-start gap-2">
            <TriangleAlert size={15} className="mt-0.5 shrink-0 text-cinnabar" />
            <div className="min-w-0 flex-1">
              <h2 id="schema-warn-h" className="text-[13px] font-semibold text-cinnabar">
                Stored lesson failed schema re-validation — rendering continues
              </h2>
              <ul className="mt-1.5 space-y-0.5">
                {schemaIssues.map((iss, i) => (
                  <li key={i} className="font-mono text-[11px] leading-relaxed text-cinnabar">
                    {iss}
                  </li>
                ))}
              </ul>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
                The lesson below still renders — reading is not blocked. Unknown/invalid blocks are skipped by the
                renderer, so the flagged blocks may be missing or partially shown. Re-editing the lesson in the Lesson
                Studio (Edit → Save) re-validates and bumps the version.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setDismissedFor(lesson.id)}
              className="state-change shrink-0 rounded-chip border border-hairline bg-surface p-1 text-ink-3 hover:border-strong hover:text-ink"
              aria-label="Dismiss schema warning"
              title="Dismiss this warning for this lesson"
            >
              <X size={13} />
            </button>
          </div>
        </section>
      ) : null}

      <LessonFocusProvider value={focusValue}>
        {/* back link */}
        <Link
          href="/learn"
          className="mb-2 inline-flex items-center gap-1 text-xs text-ink-3 underline-offset-2 hover:text-ink-2 hover:underline"
        >
          <ArrowLeft size={13} /> Lesson Studio
        </Link>

        {/* lesson masthead — structure tags · pattern pill · est time · mastery · bulk save */}
        {typed ? (
          <LessonHero
            lesson={typed}
            completed={progress?.completed ?? firedCompletion}
            correctCount={correctCount}
            exercisesTotal={exercisesTotal}
            onSaveAll={hasStructures ? () => void saveAllKeyStructures() : undefined}
          />
        ) : (
          /* legacy header — only for rows that failed re-validation */
          <header className="mb-4">
            <h1 className="text-[20px] font-semibold leading-tight text-ink">{lesson.title}</h1>
            {lesson.subtitle ? <p className="mt-1 text-[13px] leading-relaxed text-ink-2">{lesson.subtitle}</p> : null}
          </header>
        )}

        {/* lesson meta (both paths) */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <SealBadge tone="indigo" mono>{lesson.level}</SealBadge>
          <SealBadge tone="outline" mono>{lesson.source}</SealBadge>
          {progress?.completed ? <SealBadge tone="jade" mono>completed</SealBadge> : null}
        </div>
        {lesson.provenance?.model || lesson.provenance?.provider ? (
          <p className="mt-1 font-mono text-[11px] text-ink-3">
            provenance: {lesson.provenance.provider ?? '—'}
            {lesson.provenance.model ? ` · ${lesson.provenance.model}` : ''}
          </p>
        ) : null}

        {/* WS5 — inline difficulty control: per-lesson tier, live adaptation.
            * The badge names the tier the AI originally designed (legacy rows:
            * 'standard' chosen by the AI); the user's live pick persists via
            * setLessonDifficulty and every block re-scaffolds immediately
            * (word bank vs free-typed cloze, pinyin reveals, English glosses).
            * The opening tier honors Settings → Study 默认难度. */}
        <section
          aria-label="Lesson difficulty"
          className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-card border border-hairline bg-surface p-3"
        >
          <span className="micro-label shrink-0 text-ink-3">难度 · difficulty</span>
          <Segmented
            value={difficulty}
            onChange={(tier) => void changeDifficulty(tier)}
            size="sm"
            options={LESSON_DIFFICULTIES.map((tier) => ({
              value: tier,
              label: DIFFICULTY_BILINGUAL[tier],
              title: `Switch the live scaffolding to ${LESSON_DIFFICULTY_LABELS[tier]} — adapts instantly, no reload`,
            }))}
          />
          <SealBadge
            tone={difficultySource === 'ai' ? 'ochre' : 'jade'}
            mono
            title="Who picked this difficulty tier"
          >
            {difficultySource === 'ai'
              ? `AI chose ${LESSON_DIFFICULTY_LABELS[aiTier]}`
              : difficultySource === 'default'
                ? `your default 默认 · AI designed ${LESSON_DIFFICULTY_LABELS[aiTier]}`
                : `your choice${difficulty !== aiTier ? ` · AI designed ${LESSON_DIFFICULTY_LABELS[aiTier]}` : ''}`}
          </SealBadge>
          <Button
            variant="ghost"
            size="xs"
            className="ml-auto"
            onClick={() => void askAiReAdapt()}
            title="Generate a companion variant of this lesson at the selected tier — opens the AI bridge drawer and copies the prompt"
          >
            <Sparkles size={12} /> Ask AI to re-adapt
          </Button>
        </section>

        <div className="mt-3 flex items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-chip bg-subtle" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Lesson progress">
            <div className="h-full bg-jade" style={{ width: `${pct}%` }} />
          </div>
          <span className="font-mono text-[11px] text-ink-3">
            {completedIds.size}/{blocks.length} blocks
          </span>
        </div>
        {lesson.objectives.length ? (
          <p className="mt-2 text-xs leading-relaxed text-ink-3">objectives — {lesson.objectives.join(' · ')}</p>
        ) : null}
        {/* §4: turn this lesson into an AI speaking drill (same vocab/grammar/learner context) */}
        <Link
          href={`/speaking?lesson=${encodeURIComponent(lesson.id)}`}
          className="mt-2 inline-flex items-center gap-1 text-xs text-ink-2 underline-offset-2 hover:text-ink hover:underline"
          title="Generate a speaking drill anchored to this lesson's target vocabulary and grammar in the Speaking & Tone Studio"
        >
          Speaking drill from this lesson →
        </Link>

        {/* core intuition lead card (root pedagogy — structure-first pass) */}
        {typed?.pedagogy ? (
          <section
            aria-label="Core linguistic intuition"
            className="relative mt-4 mb-1 rounded-card border border-hairline bg-inspector p-4 pl-5 sm:p-5 sm:pl-6"
          >
            <span className="absolute inset-y-0 left-0 w-[3px] rounded-l-card bg-cinnabar" aria-hidden />
            <p className="micro-label text-cinnabar">核心直觉 · Core Intuition</p>
            <p className="mt-1.5 text-[15px] font-medium leading-[1.75] text-ink sm:text-[16px]">
              “{typed.pedagogy.coreIntuition}”
            </p>
            {typed.pedagogy.focusStructure ? (
              <p className="mt-2">
                <span className="hl-frame hl-hover font-hanzi text-[16px]">{typed.pedagogy.focusStructure}</span>
              </p>
            ) : null}
          </section>
        ) : null}

        {/* block stream — V2 lessons render their section tree through the
            SectionRenderer (V1 kinds still route to the existing registry);
            V1 lessons keep the original flat BlockCard stream untouched. */}
        <LessonDifficultyProvider value={difficultyValue}>
          <main className="mt-4 space-y-4">
          {isV2Lesson(lesson) && lesson.sections ? (
            <SectionRenderer
              sections={lesson.sections as never}
              simplify={simplify}
              sourceLessonId={lesson.id}
              onExerciseResult={onExerciseResult}
              completed={progress?.completed ?? firedCompletion}
              fallback={fallbackMap}
              onOpenEntity={(ref: KnowledgeEntityRef) => {
                // stable deep links — the dictionary hosts word/char/grammar
                // inspectors; lessons open in the runner
                const t = ref.type;
                if (t === 'word' || t === 'character') {
                  window.open(`/dictionary?word=${encodeURIComponent(ref.key)}`, '_self');
                } else if (t === 'grammar') {
                  window.open(`/dictionary?grammar=${encodeURIComponent(ref.key)}`, '_self');
                } else if (t === 'lesson') {
                  window.open(`/learn/${encodeURIComponent(ref.key)}`, '_self');
                }
              }}
            />
          ) : (
          blocks.map((block, i) => (
            <BlockCard
              key={block.id}
              block={block}
              index={i}
              total={blocks.length}
              completed={completedIds.has(block.id)}
              current={i === idx}
              simplify={simplify}
              storedResult={
                block.type === 'exercise' && progress?.exerciseResults
                  ? progress.exerciseResults[block.exercise.id]
                  : undefined
              }
              onExerciseResult={onExerciseResult}
              onCompleteLesson={
                i === idx && currentIsRecap && !progress?.completed ? () => void completeLesson() : undefined
              }
              fallback={fallbackMap}
              sourceLessonId={lesson.id}
              setRef={(el) => {
                cardRefs.current[i] = el;
              }}
            />
          ))
          )}
          </main>
        </LessonDifficultyProvider>
      </LessonFocusProvider>

      {/* completion summary */}
      {progress?.completed || firedCompletion ? (
        <section className="mt-4 rounded-card border border-jade/40 bg-jade-soft p-4 sm:p-5" aria-labelledby="summary-h">
          <h2 id="summary-h" className="text-[15px] font-semibold text-ink">
            Lesson complete
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatChip label="score" value={`${Math.round((correctCount / Math.max(1, exercisesTotal)) * 100)}%`} tone="jade" />
            <StatChip label="exercises" value={`${correctCount}/${exercisesTotal}`} tone="jade" />
            <StatChip label="blocks" value={`${completedIds.size}/${blocks.length}`} tone="jade" />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-ink-2">
            Target-vocabulary sightings were recorded (encountered only — mastery still requires graded review). A
            LessonCompleted event is in the append-only log.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <Button variant="primary" size="sm" onClick={() => void copyCompletionHandoff()}>
              <ClipboardCopy size={14} /> Copy AI Handoff Prompt
            </Button>
            <Link
              href="/learn"
              className="text-xs text-ink-2 underline underline-offset-2 hover:text-ink"
            >
              Back to the Lesson Studio
            </Link>
          </div>
        </section>
      ) : null}

      {/* sticky bottom block navigation */}
      <nav
        aria-label="Lesson block navigation"
        className="sticky bottom-0 z-20 -mx-4 mt-4 border-t border-hairline bg-canvas px-4 py-2.5 sm:-mx-6 sm:px-6"
      >
        <div className="flex items-center justify-between gap-3">
          <Button variant="outline" size="sm" disabled={idx === 0} onClick={() => void goto(idx - 1)}>
            <ChevronLeft size={14} /> Prev
          </Button>
          <KeycapHints className="order-last w-full justify-center sm:order-none sm:w-auto">
            <span className="keycap">←</span>
            <span className="keycap">→</span> blocks · <span className="keycap">Enter</span> submit exercise
          </KeycapHints>
          <span className="font-mono text-[11px] text-ink-3">
            {idx + 1}/{blocks.length} blocks
          </span>
          <Button variant="primary" size="sm" onClick={() => void nextBlock()} disabled={progress?.completed && isLast}>
            {isLast ? 'Complete lesson' : 'Next'} <ChevronRight size={14} />
          </Button>
        </div>
      </nav>
    </div>
  );
}
