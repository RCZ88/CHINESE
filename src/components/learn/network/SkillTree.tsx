'use client';

/**
 * SkillTree — the branching-path view of the Lesson Explorer (WS-1 · S2).
 *
 * Duolingo-style top→bottom progression: chapters (Track/Chapter zones) as
 * milestone sections, lessons as sequential stepping stones in topological
 * row order, FORKS rendered side-by-side where branch/parallel edges exist
 * (with an "elective" tag on branch targets). V5.7: stones render the SAME
 * archetype medallion grammar as the network view (focal glyph, mastery
 * ring, seal tick, current halo) — one design language, no empty circles.
 * Rows connect through a deterministic bus-connector (vertical spine +
 * horizontal fork rail). Click a stone → the docked LessonInspector
 * lifecycle surface.
 */
import * as React from 'react';
import { Plus } from 'lucide-react';
import type {
  CurriculumChapterRow,
  CurriculumNodeRow,
  LessonProgressRow,
  LessonRelationRow,
  LessonRow,
} from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { ArchetypeShape } from './NetworkGraph';
import {
  archetypeForLesson,
  computeNodeStatuses,
  difficultyPill,
  focalGlyphFor,
  lessonNodeStatus,
  lessonZoneOf,
  topoLayers,
  trackRank,
  truncateLabel,
  type LessonZone,
} from './graphModel';

export type SkillTreeProps = {
  lessons: LessonRow[];
  relations: LessonRelationRow[];
  curriculumNodes: CurriculumNodeRow[];
  chapters: CurriculumChapterRow[];
  progressRows: LessonProgressRow[];
  recommended: string[];
  archivedIds: string[];
  onOpenLesson: (lessonId: string, anchor: { x: number; y: number }) => void;
  onOpenCopilot: () => void;
};

const TREE_EDGE_TYPES = ['prerequisite', 'continuation', 'branch'] as const;

const byCreated = (a: LessonRow, b: LessonRow) =>
  a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

type StoneRow = { lessons: LessonRow[] };

export function SkillTree({
  lessons,
  relations,
  curriculumNodes,
  chapters,
  progressRows,
  recommended,
  archivedIds,
  onOpenLesson,
  onOpenCopilot,
}: SkillTreeProps) {
  const archivedSet = React.useMemo(() => new Set(archivedIds), [archivedIds]);

  const progressById = React.useMemo(() => {
    const m = new Map<string, LessonProgressRow>();
    for (const p of progressRows) m.set(p.lessonId, p);
    return m;
  }, [progressRows]);

  const zoneByLesson = React.useMemo(() => {
    const chaptersById = new Map(chapters.map((c) => [c.id, c]));
    const lessonsById = new Map(lessons.map((l) => [l.id, l]));
    const m = new Map<string, LessonZone>();
    for (const l of lessons) m.set(l.id, lessonZoneOf(l, { chapters: chaptersById, nodes: curriculumNodes, lessonsById }));
    return m;
  }, [lessons, chapters, curriculumNodes]);

  const statuses = React.useMemo(
    () => computeNodeStatuses(lessons, progressById, recommended),
    [lessons, progressById, recommended],
  );

  const electiveIds = React.useMemo(
    () => new Set(relations.filter((r) => r.relationType === 'branch').map((r) => r.toLessonId)),
    [relations],
  );
  const recommendedSet = React.useMemo(() => new Set(recommended), [recommended]);

  /** chapters (zones) in deterministic order, each with its stone rows */
  const sections = React.useMemo(() => {
    const visible = lessons.filter((l) => !archivedSet.has(l.id));
    const groups = new Map<string, { zone: LessonZone; members: LessonRow[] }>();
    for (const l of visible) {
      const z = zoneByLesson.get(l.id);
      if (!z) continue;
      if (!groups.has(z.key)) groups.set(z.key, { zone: z, members: [] });
      groups.get(z.key)?.members.push(l);
    }
    return [...groups.values()]
      .sort(
        (a, b) =>
          trackRank(a.zone.track) - trackRank(b.zone.track) ||
          a.zone.label.localeCompare(b.zone.label) ||
          a.zone.key.localeCompare(b.zone.key),
      )
      .map(({ zone, members }) => {
        const sorted = members.slice().sort(byCreated);
        const { layers, connected } = topoLayers(sorted, relations, TREE_EDGE_TYPES);
        const layered = sorted.filter((l) => connected.has(l.id));
        const maxLayer = layered.reduce((mx, l) => Math.max(mx, layers.get(l.id) ?? 0), -1);
        const rows: StoneRow[] = [];
        for (let layer = 0; layer <= maxLayer; layer++) {
          rows.push({ lessons: layered.filter((l) => layers.get(l.id) === layer).sort(byCreated) });
        }
        // unconnected lessons continue the spine sequentially (createdAt order)
        for (const l of sorted.filter((x) => !connected.has(x.id))) rows.push({ lessons: [l] });

        // the active stone: recommended-next if present, else first incomplete
        const flat = rows.flatMap((r) => r.lessons);
        const active =
          flat.find((l) => recommendedSet.has(l.id)) ?? flat.find((l) => lessonNodeStatus(progressById.get(l.id)) !== 'completed') ?? null;
        const done = flat.filter((l) => lessonNodeStatus(progressById.get(l.id)) === 'completed').length;
        return { zone, rows, active: active?.id ?? null, total: flat.length, done };
      })
      .filter((s) => s.total > 0);
  }, [lessons, archivedSet, zoneByLesson, relations, recommendedSet, progressById]);

  if (!lessons.length) {
    return (
      <div className="flex h-full items-center justify-center rounded-card border border-hairline bg-canvas p-6">
        <EmptyStateCard
          title="No lessons yet — generate your first network with the AI Copilot"
          className="max-w-xl"
        >
          <p>
            The skill tree arranges every lesson you generate into a branching study path — chapters as
            milestones, forks where your lessons branch. Open the AI Copilot to create the first one.
          </p>
          <div className="mt-4">
            <Button variant="primary" size="sm" onClick={onOpenCopilot}>
              <Plus size={14} /> Open AI Copilot
            </Button>
          </div>
        </EmptyStateCard>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto rounded-card border border-hairline bg-canvas px-4 py-5 sm:px-8">
      <div className="mx-auto flex max-w-3xl flex-col gap-10">
        {sections.map((section) => (
          <section key={section.zone.key} aria-label={section.zone.label}>
            {/* milestone header — chapter label + honest progress count */}
            <header className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-hairline pb-2">
              <h3 className="text-[14px] font-semibold text-ink">{section.zone.label}</h3>
              <span className="seal-label text-ink-3">
                {section.zone.track} · {section.done}/{section.total} done
              </span>
              <span
                className="ml-auto h-1.5 w-28 overflow-hidden rounded-chip border border-hairline bg-subtle"
                aria-hidden
              >
                <span
                  className="block h-full bg-jade"
                  style={{ width: `${section.total ? (section.done / section.total) * 100 : 0}%` }}
                />
              </span>
            </header>

            <div className="flex flex-col items-stretch">
              {section.rows.map((row, i) => (
                <React.Fragment key={`row-${i}`}>
                  {i > 0 ? <RowConnector from={section.rows[i - 1].lessons.length} to={row.lessons.length} /> : null}
                  <div className="flex items-start justify-center gap-4 px-1 sm:gap-10">
                    {row.lessons.map((lesson) => (
                      <SkillStone
                        key={lesson.id}
                        lesson={lesson}
                        status={lessonNodeStatus(progressById.get(lesson.id))}
                        percent={statuses.get(lesson.id)?.percent ?? 0}
                        isCurrent={section.active === lesson.id}
                        isElective={electiveIds.has(lesson.id)}
                        onOpenLesson={onOpenLesson}
                      />
                    ))}
                  </div>
                </React.Fragment>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// one stepping stone — V5.7 medallion redesign
// ---------------------------------------------------------------------------

/**
 * SkillStone renders the SAME archetype medallion grammar as the network view
 * (NetworkGraph.MeridianNeuron): focal glyph inside the archetype shape
 * (grammar double-ring · vocab square · reading scroll · speaking circle ·
 * tutor diamond · checkpoint octagon), a radial mastery progress ring, the
 * cinnabar seal tick when completed, and a halo when it is the current stone.
 * NO stone is ever an empty circle — every lesson carries its identity.
 */
function SkillStone({
  lesson,
  status,
  percent,
  isCurrent,
  isElective,
  onOpenLesson,
}: {
  lesson: LessonRow;
  status: 'not-started' | 'in-progress' | 'completed';
  percent: number;
  isCurrent: boolean;
  isElective: boolean;
  onOpenLesson: (lessonId: string, anchor: { x: number; y: number }) => void;
}) {
  const archetype = archetypeForLesson(lesson);
  const glyph = focalGlyphFor(lesson);
  const ringColor =
    status === 'completed'
      ? 'var(--jade)'
      : isCurrent
        ? 'var(--cinnabar)'
        : status === 'in-progress'
          ? 'var(--ochre)'
          : 'var(--indigo)';
  const R = 30;
  const C = 2 * Math.PI * R;
  const done = status === 'completed';

  return (
    <div className="flex w-28 flex-col items-center gap-1.5 sm:w-36">
      <button
        type="button"
        onClick={(e) => onOpenLesson(lesson.id, { x: e.clientX, y: e.clientY })}
        aria-label={`${lesson.title} — ${status === 'not-started' ? 'not started' : status === 'in-progress' ? `${Math.round(percent)}% complete` : 'completed'}${isCurrent ? ', current' : ''}${isElective ? ', elective' : ''}. Activate for actions.`}
        title={lesson.title}
        className="stone-medal group relative rounded-full transition-transform duration-200 hover:scale-[1.06] focus-visible:scale-[1.06] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
        style={{ outlineColor: 'var(--cinnabar)' }}
      >
        <svg width="66" height="66" viewBox="-34 -34 68 68" aria-hidden className="block">
          {/* current-stone halo — the same breathing ring as recommended nodes */}
          {isCurrent ? (
            <circle className="halo-pulse" r={R + 4} fill="none" stroke="var(--cinnabar)" strokeWidth={1.4} />
          ) : null}
          {/* generous hit area */}
          <circle r={33} fill="transparent" />
          {/* track */}
          <circle r={R} fill="none" stroke="var(--hairline)" strokeWidth={2.4} opacity={0.6} />
          {/* radial mastery progress ring */}
          {percent > 0 && !done ? (
            <circle
              r={R}
              fill="none"
              stroke={ringColor}
              strokeWidth={3}
              strokeDasharray={C}
              strokeDashoffset={C * (1 - percent / 100)}
              transform="rotate(-90)"
              strokeLinecap="round"
            />
          ) : null}
          {/* archetype medallion — scales up gently on hover (CSS .stone-medal) */}
          <g className="stone-medal-core" style={{ transition: 'transform 0.22s cubic-bezier(0.22,1,0.36,1)' }}>
            <ArchetypeShape
              archetype={archetype}
              stroke={ringColor}
              tint="var(--subtle)"
              wordCount={archetype === 'vocab' ? lesson.targetVocab.length : undefined}
            />
            <text y={3} textAnchor="middle" fontSize={17} fontWeight={700} style={{ fill: 'var(--ink)' }}>
              {glyph}
            </text>
          </g>
          {/* completed — the cinnabar seal tick */}
          {done ? (
            <g transform="translate(25,-25)">
              <rect x={-7.5} y={-7.5} width={15} height={15} rx={2.5} style={{ fill: 'var(--cinnabar)' }} />
              <path
                d="M -3.5 0.5 L -1 3 L 4 -2.5"
                fill="none"
                stroke="var(--surface)"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </g>
          ) : null}
        </svg>
      </button>
      <div className="w-full text-center">
        <div className="truncate text-[11px] leading-tight text-ink" title={lesson.title}>
          {truncateLabel(lesson.title, 26)}
        </div>
        <div className="mt-0.5 flex flex-wrap items-center justify-center gap-1">
          <span className="seal-label text-ink-3">{difficultyPill(lesson)}</span>
          {isCurrent ? (
            <span className="seal-label rounded-chip border border-cinnabar/40 bg-cinnabar-soft px-1.5 py-px text-cinnabar">
              current
            </span>
          ) : null}
          {isElective ? (
            <span className="seal-label rounded-chip border border-hairline bg-subtle px-1.5 py-px text-ink-2">
              elective
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// RowConnector — the vertical spine / fork rail between two rows.
// A horizontal bus at mid-height joins every source and target center
// (percent positions), so 1→1 is a straight spine, 1→N fans out into a
// side-by-side fork, N→1 converges.
// ---------------------------------------------------------------------------

function RowConnector({ from, to }: { from: number; to: number }) {
  const centers = (n: number) => Array.from({ length: n }, (_, i) => ((i + 0.5) / n) * 100);
  const sources = centers(from);
  const targets = centers(to);
  const all = [...sources, ...targets];
  const min = Math.min(...all);
  const max = Math.max(...all);
  return (
    <div className="relative h-8 w-full" aria-hidden>
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 100 32" preserveAspectRatio="none">
        {sources.map((x) => (
          <line
            key={`s${x}`}
            x1={x}
            y1={0}
            x2={x}
            y2={16}
            stroke="var(--strong)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        <line x1={min} y1={16} x2={max} y2={16} stroke="var(--strong)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        {targets.map((x) => (
          <line
            key={`t${x}`}
            x1={x}
            y1={16}
            x2={x}
            y2={32}
            stroke="var(--strong)"
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
    </div>
  );
}
