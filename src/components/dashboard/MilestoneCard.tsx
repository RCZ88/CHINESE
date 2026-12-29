'use client';

/**
 * MilestoneCard — the AI-Recommended Milestone (v5.5 dashboard).
 *
 * Shows the CURRENT recommended-next lesson, live from db.meta
 * (recommendedNextLessonIds — set by the AI bundle apply / relay loop, never
 * faked here). The lesson's grammar formula renders as the hover-linked
 * syntax chips row (.syn-frame / .syn-a / .syn-b): hovering any chip
 * cross-highlights every matching span of the natural example sentence below
 * (pure React state, the same slot-role model as the lesson runner's
 * FormulaStage). Lessons without a formula show their target vocabulary
 * honestly; no recommendation set → an honest quiet state with a link into
 * the Lesson Network.
 */
import * as React from 'react';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { getRecommendedNextLessonIds } from '@/lib/aibridge/bundle';
import { completionPercent, readArchivedLessonIds } from '@/lib/lessons/lifecycle';
import {
  fallbackKey,
  fallbackSpans,
  parseFormula,
  parseSegments,
  sliceBySpans,
  type FallbackSpan,
  type FormulaPiece,
} from '@/lib/lessons/highlight';
import { lessonSchema, type Lesson } from '@/lib/lessons/schema';
import type { SlotRole } from '@/lib/lessons/schema';
import { LESSON_DIFFICULTY_LABELS, type LessonRow } from '@/lib/domain/types';
import { SealBadge } from '@/components/ui/SealBadge';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { cn } from '@/lib/utils';

/** slotC has no .syn-* token yet — inline plum keeps the role readable */
const SYN_CLASS: Record<SlotRole, string> = {
  frame: 'syn-frame',
  slotA: 'syn-a',
  slotB: 'syn-b',
  slotC: '',
};

const SYN_STYLE: React.CSSProperties = {
  color: 'var(--accent-plum)',
  background: 'var(--accent-plum-soft)',
  borderBottom: '1.5px solid var(--accent-plum)',
};

const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const hasCJK = (s: string) => CJK_RE.test(s);

// ---------------------------------------------------------------------------
// view-model extraction (pure — mirrors the lesson runner's own logic)
// ---------------------------------------------------------------------------

type FormulaView = { pieces: FormulaPiece[] } | null;
type ExampleView = { hanzi: string; translation: string; spans: FallbackSpan[] | null } | null;

/** First word-order-formula block's pieces (authored segments preferred). */
function formulaOf(lesson: LessonRow): FormulaView {
  for (const block of lesson.blocks ?? []) {
    if (block.type !== 'word-order-formula') continue;
    const segments = (block as { segments?: { text: string; role?: SlotRole; label?: string }[] }).segments;
    return { pieces: segments?.length ? parseSegments(segments) : parseFormula(block.formula) };
  }
  return null;
}

/** First examples/dialogue line + its role spans (authored, else the deterministic fallback map). */
function exampleOf(typed: Lesson | null, lesson: LessonRow): ExampleView {
  if (typed) {
    const fallback = fallbackSpans(typed);
    for (const block of typed.blocks) {
      if (block.type === 'examples' && block.items.length) {
        const item = block.items[0];
        return {
          hanzi: item.hanzi,
          translation: item.translation,
          spans: (item.spans?.length ? item.spans : fallback.get(fallbackKey(block.id, 0))) ?? null,
        };
      }
      if (block.type === 'dialogue' && block.lines.length) {
        const line = block.lines[0];
        return {
          hanzi: line.hanzi,
          translation: line.translation,
          spans: (line.spans?.length ? line.spans : fallback.get(fallbackKey(block.id, 0))) ?? null,
        };
      }
    }
  }
  // legacy / unparseable rows — still show the sentence honestly, without links
  for (const block of lesson.blocks ?? []) {
    if (block.type === 'examples' && block.items.length) {
      return { hanzi: block.items[0].hanzi, translation: block.items[0].translation, spans: null };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// component
// ---------------------------------------------------------------------------

export function MilestoneCard() {
  const [activeRole, setActiveRole] = React.useState<SlotRole | null>(null);

  const data = useLiveQuery(async () => {
    const ids = await getRecommendedNextLessonIds();
    if (!ids.length) return null;
    const archived = await readArchivedLessonIds();
    for (const id of ids) {
      if (archived.includes(id)) continue;
      const lesson = await db.lessons.get(id);
      if (!lesson) continue;
      const progress = await db.lessonProgress.get(id);
      return {
        lesson,
        percent: completionPercent(lesson, progress),
        resumable: Boolean(progress && !progress.completed),
      };
    }
    return null;
  }, []);

  // typed re-parse (authored segments/spans live only on the schema shape)
  const typed = React.useMemo(() => {
    if (!data) return null;
    const parsed = lessonSchema.safeParse(data.lesson);
    return parsed.success ? (parsed.data as Lesson) : null;
  }, [data]);

  const formula = React.useMemo(() => (data ? formulaOf(data.lesson) : null), [data]);
  const example = React.useMemo(() => (data ? exampleOf(typed, data.lesson) : null), [data, typed]);

  if (data === undefined) {
    // hydration guard — honest skeleton until Dexie answers client-side
    return (
      <section aria-label="Recommended milestone" className="sheet rounded-card p-6">
        <div className="skeleton mb-3 h-3 w-40" />
        <div className="skeleton mb-4 h-6 w-72" />
        <div className="skeleton h-16 w-full" />
      </section>
    );
  }

  if (data === null) {
    // honest quiet state — no recommendation set, no fake milestone
    return (
      <section aria-label="Recommended milestone" className="sheet rounded-card p-6">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          AI Recommended · 里程推荐
        </div>
        <h2 className="mt-1.5 text-[16px] font-semibold leading-tight text-ink">Recommended milestone</h2>
        <div className="recessed mt-3 p-4">
          <p className="text-sm leading-relaxed text-ink-2">
            No milestone is set yet. The AI Copilot marks your next lesson when you apply a generated bundle —
            or pick one yourself in the Lesson Network.
          </p>
          <Link
            href="/learn"
            className="mt-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-cinnabar underline-offset-2 state-change hover:underline"
          >
            Open the Lesson Network <ArrowRight size={13} />
          </Link>
        </div>
      </section>
    );
  }

  const { lesson, percent, resumable } = data;
  const chips = formula?.pieces.filter((p) => p.kind !== 'text') ?? [];
  const piecesOfSentence = example ? sliceBySpans(example.hanzi, example.spans) : [];
  const difficultyLabel = lesson.difficulty ? LESSON_DIFFICULTY_LABELS[lesson.difficulty] : null;

  return (
    <section aria-label="Recommended milestone" className="sheet rounded-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          AI Recommended · 里程推荐
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {lesson.level ? (
            <SealBadge tone="outline" mono>
              {lesson.level}
            </SealBadge>
          ) : null}
          {difficultyLabel ? (
            <SealBadge tone="neutral" mono title={lesson.difficultySource === 'ai' ? 'Difficulty chosen by the AI' : 'Difficulty set by you'}>
              {difficultyLabel}
              {lesson.difficultySource === 'ai' ? ' · AI' : ''}
            </SealBadge>
          ) : null}
        </div>
      </div>

      {/* title — living chrome when CJK, plain honest text otherwise */}
      <div className="mt-1.5 min-w-0">
        {hasCJK(lesson.title) ? (
          <HanziChrome hanzi={lesson.title} en="Recommended milestone" size={20} />
        ) : (
          <h2 className="text-[18px] font-semibold leading-tight text-ink" title={lesson.title}>
            {lesson.title}
          </h2>
        )}
      </div>

      {/* honest mastery state */}
      <div className="mt-3 flex items-center gap-2.5">
        <span className="h-1.5 w-32 overflow-hidden rounded-chip border border-hairline bg-subtle" aria-hidden>
          <span
            className={cn('block h-full', percent >= 100 ? 'bg-jade' : 'bg-ochre')}
            style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
          />
        </span>
        <span className="font-mono text-[11px] text-ink-3 tabular-nums">{Math.round(percent)}% complete</span>
      </div>

      {/* hover-linked syntax formula (or honest vocabulary when the lesson has no formula) */}
      {formula && chips.length > 0 ? (
        <div className="recessed mt-4 p-3.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {formula.pieces.map((piece, i) => {
              if (piece.kind === 'text') {
                return (
                  <span key={i} className="px-0.5 font-mono text-[13px] text-ink-3">
                    {piece.text}
                  </span>
                );
              }
              const role: SlotRole = piece.kind === 'frame' ? 'frame' : piece.role;
              const matching = activeRole === role;
              return (
                <React.Fragment key={i}>
                  {i > 0 ? (
                    <span className="seal-label px-0.5 text-ink-3" aria-hidden>
                      +
                    </span>
                  ) : null}
                  <span
                    className={cn('syn-chip inline-flex items-baseline gap-1 font-hanzi text-[17px] leading-[1.5]', SYN_CLASS[role], matching && 'syn-active')}
                    style={role === 'slotC' ? SYN_STYLE : undefined}
                    data-syn={role}
                    title={piece.kind === 'slot' && piece.label ? piece.label : role === 'frame' ? 'frame 框' : role === 'slotA' ? 'slot A 槽一' : role === 'slotB' ? 'slot B 槽二' : 'slot C 槽三'}
                    onMouseEnter={() => setActiveRole(role)}
                    onMouseLeave={() => setActiveRole(null)}
                    onClick={() => setActiveRole((cur) => (cur === role ? null : role))}
                  >
                    {piece.text}
                    {piece.kind === 'slot' && piece.label ? (
                      <span className="font-mono text-[9px] tracking-wide opacity-70">{piece.label}</span>
                    ) : null}
                  </span>
                </React.Fragment>
              );
            })}
          </div>
          {example ? (
            <div className="mt-3 border-t border-hairline pt-3">
              <p className="font-hanzi text-[19px] leading-[1.9] text-ink">
                {piecesOfSentence.map((p, i) => {
                  if (!p.role) {
                    return (
                      <span key={i} className={cn(activeRole && 'opacity-50 transition-opacity')}>
                        {p.text}
                      </span>
                    );
                  }
                  const matching = activeRole === p.role;
                  return (
                    <span
                      key={i}
                      data-syn={p.role}
                      className={cn('syn-chip font-hanzi', SYN_CLASS[p.role], matching && 'syn-active')}
                      style={p.role === 'slotC' ? SYN_STYLE : undefined}
                      title={p.label ?? undefined}
                      onMouseEnter={() => setActiveRole(p.role ?? null)}
                      onMouseLeave={() => setActiveRole(null)}
                    >
                      {p.text}
                    </span>
                  );
                })}
              </p>
              {example.translation ? (
                <p className="mt-1 font-mono text-[11px] leading-relaxed text-ink-3">{example.translation}</p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : lesson.targetVocab.length > 0 ? (
        <div className="recessed mt-4 p-3.5">
          <div className="seal-label mb-2 text-ink-3">Target vocabulary · 目标词汇</div>
          <div className="flex flex-wrap gap-1.5">
            {lesson.targetVocab.slice(0, 6).map((v) => (
              <span
                key={v.word}
                className="inline-flex items-baseline gap-1.5 rounded-chip border border-hairline bg-surface px-2 py-1"
                title={v.meaning}
              >
                <span className="font-hanzi text-[15px] text-ink">{v.word}</span>
                <span className="font-mono text-[10px] text-ink-3">{v.pinyin}</span>
              </span>
            ))}
            {lesson.targetVocab.length > 6 ? (
              <span className="self-center font-mono text-[10px] text-ink-3">
                +{lesson.targetVocab.length - 6} more
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      <Link
        href={resumable ? `/learn/${lesson.id}?resume=1` : `/learn/${lesson.id}`}
        className="sheet-tactile mt-4 inline-flex h-9 items-center justify-center gap-1.5 rounded-card border border-cinnabar bg-cinnabar px-3.5 text-sm font-medium text-white state-change hover:bg-cinnabar/90"
      >
        {percent > 0 ? 'Resume milestone' : 'Start milestone'}
        <ArrowRight size={14} />
      </Link>
    </section>
  );
}
