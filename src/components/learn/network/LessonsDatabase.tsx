'use client';

/**
 * LessonsDatabase — the complete transparent ledger (WS-1 · S2).
 *
 * EVERY db.lessons row in one honest directory: source badges (AI / AI BATCH /
 * Catalogue / Manual), difficulty with its ai/user marker, chapter/track,
 * connection degree, honest progress, last-studied and created dates — with
 * instant search (title / target vocab / grammar refs), source + status +
 * archived filters, sortable columns, NEW-chip highlights for lessons saved
 * since the last visit, and the docked LessonInspector lifecycle on every
 * row. Rows are slice-windowed past 200 (no 10k-row DOM).
 */
import * as React from 'react';
import Link from 'next/link';
import { Archive, ChevronDown, ChevronUp, MoreHorizontal, Plus, Search } from 'lucide-react';
import type {
  CurriculumChapterRow,
  CurriculumNodeRow,
  LessonProgressRow,
  LessonRelationRow,
  LessonRow,
} from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SealBadge } from '@/components/ui/SealBadge';
import { Segmented } from '@/components/ui/controls';
import { cn } from '@/lib/utils';
import {
  computeNodeStatuses,
  connectionDegrees,
  difficultyTone,
  lessonNodeStatus,
  lessonSourceBadge,
  lessonZoneOf,
  truncateLabel,
  type SourceFilterValue,
  type StatusFilterValue,
  type LessonZone,
} from './graphModel';

export type LessonsDatabaseProps = {
  lessons: LessonRow[];
  relations: LessonRelationRow[];
  curriculumNodes: CurriculumNodeRow[];
  chapters: CurriculumChapterRow[];
  progressRows: LessonProgressRow[];
  archivedIds: string[];
  /** db.meta 'learn:lastVisitTs' — lessons created after it get the NEW chip */
  lastVisitTs: number | undefined;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onOpenLesson: (lessonId: string, anchor: { x: number; y: number }) => void;
  onOpenCopilot: () => void;
};

type SortKey = 'title' | 'created' | 'progress' | 'lastStudied';
type SortDir = 'asc' | 'desc';

const SOURCE_OPTIONS: { value: SourceFilterValue | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'ai', label: 'AI' },
  { value: 'ai-batch', label: 'Batch' },
  { value: 'catalogue', label: 'Catalogue' },
  { value: 'manual', label: 'Manual' },
];

const STATUS_OPTIONS: { value: StatusFilterValue | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'not-started', label: 'New' },
  { value: 'in-progress', label: 'Doing' },
  { value: 'completed', label: 'Done' },
];

const PAGE_SIZE = 200;

function fmtDate(ts?: number): string {
  if (!ts) return '—';
  try {
    return new Date(ts).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  } catch {
    return '—';
  }
}

export function LessonsDatabase({
  lessons,
  relations,
  curriculumNodes,
  chapters,
  progressRows,
  archivedIds,
  lastVisitTs,
  searchInputRef,
  onOpenLesson,
  onOpenCopilot,
}: LessonsDatabaseProps) {
  const [query, setQuery] = React.useState('');
  const [source, setSource] = React.useState<SourceFilterValue | 'all'>('all');
  const [status, setStatus] = React.useState<StatusFilterValue | 'all'>('all');
  const [showArchived, setShowArchived] = React.useState(false);
  const [sort, setSort] = React.useState<{ key: SortKey; dir: SortDir }>({ key: 'created', dir: 'desc' });
  const [limit, setLimit] = React.useState(PAGE_SIZE);

  const archivedSet = React.useMemo(() => new Set(archivedIds), [archivedIds]);
  const progressById = React.useMemo(() => {
    const m = new Map<string, LessonProgressRow>();
    for (const p of progressRows) m.set(p.lessonId, p);
    return m;
  }, [progressRows]);
  const statuses = React.useMemo(
    () => computeNodeStatuses(lessons, progressById),
    [lessons, progressById],
  );
  const degrees = React.useMemo(() => connectionDegrees(relations), [relations]);
  const zoneByLesson = React.useMemo(() => {
    const chaptersById = new Map(chapters.map((c) => [c.id, c]));
    const lessonsById = new Map(lessons.map((l) => [l.id, l]));
    const m = new Map<string, LessonZone>();
    for (const l of lessons) m.set(l.id, lessonZoneOf(l, { chapters: chaptersById, nodes: curriculumNodes, lessonsById }));
    return m;
  }, [lessons, chapters, curriculumNodes]);

  const isNew = React.useCallback(
    (lesson: LessonRow) => (lastVisitTs !== undefined ? lesson.createdAt > lastVisitTs : false),
    [lastVisitTs],
  );

  const rows = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchSearch = (l: LessonRow) => {
      if (!q) return true;
      if (l.title.toLowerCase().includes(q)) return true;
      if (l.subtitle?.toLowerCase().includes(q)) return true;
      if (l.targetVocab?.some((w) => w.word.toLowerCase().includes(q) || w.meaning.toLowerCase().includes(q))) return true;
      if (l.grammarRefs?.some((g) => g.toLowerCase().includes(q))) return true;
      return false;
    };
    const matchSource = (l: LessonRow) => {
      switch (source) {
        case 'ai':
          return l.source === 'ai-generated' && !l.batchId;
        case 'ai-batch':
          return l.source === 'ai-generated' && Boolean(l.batchId);
        case 'catalogue':
          return l.source === 'offline-curriculum';
        case 'manual':
          return l.source === 'manual-import';
        default:
          return true;
      }
    };
    const out = lessons.filter((l) => {
      if (!showArchived && archivedSet.has(l.id)) return false;
      if (!matchSearch(l) || !matchSource(l)) return false;
      if (status !== 'all' && lessonNodeStatus(progressById.get(l.id)) !== status) return false;
      return true;
    });
    const dir = sort.dir === 'asc' ? 1 : -1;
    const val = (l: LessonRow): number | string => {
      switch (sort.key) {
        case 'title':
          return l.title.toLowerCase();
        case 'created':
          return l.createdAt;
        case 'progress':
          return statuses.get(l.id)?.percent ?? 0;
        case 'lastStudied':
          return progressById.get(l.id)?.updatedAt ?? 0;
      }
    };
    out.sort((a, b) => {
      const va = val(a);
      const vb = val(b);
      if (typeof va === 'string' && typeof vb === 'string') return va.localeCompare(vb) * dir;
      return ((va as number) - (vb as number)) * dir || (a.id < b.id ? -1 : 1);
    });
    return out;
  }, [lessons, query, source, status, showArchived, archivedSet, progressById, sort, statuses]);

  // count chip: N lessons · M AI-generated · K connected
  const stats = React.useMemo(() => {
    const nonArchived = lessons.filter((l) => !archivedSet.has(l.id));
    const ai = nonArchived.filter((l) => l.source === 'ai-generated').length;
    const connected = nonArchived.filter((l) => (degrees.get(l.id) ?? 0) > 0).length;
    return { total: nonArchived.length, ai, connected };
  }, [lessons, archivedSet, degrees]);

  // scroll the NEWEST new lesson into view once on mount
  const didScrollRef = React.useRef(false);
  const rowRefs = React.useRef(new Map<string, HTMLTableRowElement | null>());
  React.useEffect(() => {
    if (didScrollRef.current || lastVisitTs === undefined || !rows.length) return;
    didScrollRef.current = true;
    const newest = rows.find((l) => l.createdAt > lastVisitTs);
    if (!newest) return;
    const el = rowRefs.current.get(newest.id);
    el?.scrollIntoView({ block: 'center', behavior: 'auto' });
  }, [rows, lastVisitTs]);

  function toggleSort(key: SortKey) {
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'title' ? 'asc' : 'desc' }));
  }

  const sortHeader = (label: string, k: SortKey, align: 'left' | 'right' = 'left') => (
    <th key={k} scope="col" className={cn('px-2.5 py-2 font-medium', align === 'right' ? 'text-right' : 'text-left')}>
      <button
        type="button"
        onClick={() => toggleSort(k)}
        className={cn(
          'inline-flex items-center gap-1 rounded-chip px-1 py-0.5 text-[11px] transition-colors hover:text-ink',
          sort.key === k ? 'text-ink' : 'text-ink-3',
        )}
        aria-label={`Sort by ${label}`}
      >
        {label}
        {sort.key === k ? (
          sort.dir === 'asc' ? (
            <ChevronUp size={11} />
          ) : (
            <ChevronDown size={11} />
          )
        ) : null}
      </button>
    </th>
  );

  if (!lessons.length) {
    return (
      <div className="flex h-full items-center justify-center rounded-card border border-hairline bg-canvas p-6">
        <EmptyStateCard title="The lesson ledger is empty" className="max-w-xl">
          <p>
            Every lesson you generate — AI Copilot, Studio, Curriculum or Manual import — lands here as a
            transparent, sortable row: source, level, difficulty, connections, progress.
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

  const windowed = rows.slice(0, limit);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-card border border-hairline bg-canvas">
      {/* toolbar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-hairline bg-surface px-2.5 py-2">
        <label className="relative flex min-w-40 flex-1 items-center sm:max-w-72">
          <Search size={13} className="pointer-events-none absolute left-2.5 text-ink-3" aria-hidden />
          <input
            ref={searchInputRef}
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setLimit(PAGE_SIZE);
            }}
            placeholder="Search title · vocab · grammar…"
            aria-label="Search lessons"
            className="h-7 w-full rounded-card border border-hairline bg-surface pl-7 pr-2 text-[12px] text-ink placeholder:text-ink-3 focus:border-strong"
          />
        </label>
        <div className="flex items-center gap-1.5">
          <span className="seal-label text-ink-3">Source</span>
          <Segmented size="sm" value={source} options={SOURCE_OPTIONS} onChange={setSource} />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="seal-label text-ink-3">Status</span>
          <Segmented size="sm" value={status} options={STATUS_OPTIONS} onChange={setStatus} />
        </div>
        <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-2 select-none">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="h-3 w-3 accent-[var(--cinnabar)]"
          />
          <Archive size={12} className="text-ink-3" aria-hidden /> Archived
        </label>
        <span className="ml-auto whitespace-nowrap font-mono text-[10px] text-ink-3">
          {stats.total} lessons · {stats.ai} AI-generated · {stats.connected} connected
        </span>
      </div>

      {/* the ledger */}
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="w-full border-collapse text-left">
          <thead className="sticky top-0 z-10 bg-surface">
            <tr className="border-b border-hairline">
              {sortHeader('Title', 'title')}
              <th scope="col" className="px-2.5 py-2 text-left text-[11px] font-medium text-ink-3">Source</th>
              <th scope="col" className="hidden px-2.5 py-2 text-left text-[11px] font-medium text-ink-3 md:table-cell">Level</th>
              <th scope="col" className="hidden px-2.5 py-2 text-left text-[11px] font-medium text-ink-3 lg:table-cell">Difficulty</th>
              <th scope="col" className="hidden px-2.5 py-2 text-left text-[11px] font-medium text-ink-3 xl:table-cell">Chapter</th>
              <th scope="col" className="px-2.5 py-2 text-right text-[11px] font-medium text-ink-3">Links</th>
              {sortHeader('Progress', 'progress', 'right')}
              {sortHeader('Last studied', 'lastStudied', 'right')}
              {sortHeader('Created', 'created', 'right')}
              <th scope="col" className="px-2 py-2 text-right text-[11px] font-medium text-ink-3">
                <span className="sr-only">Row actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {windowed.map((lesson) => {
              const info = statuses.get(lesson.id);
              const badge = lessonSourceBadge(lesson);
              const zone = zoneByLesson.get(lesson.id);
              const archived = archivedSet.has(lesson.id);
              return (
                <tr
                  key={lesson.id}
                  ref={(el) => {
                    rowRefs.current.set(lesson.id, el);
                  }}
                  className={cn(
                    'border-b border-hairline/60 align-middle transition-colors hover:bg-subtle/70',
                    archived && 'opacity-60',
                  )}
                >
                  <td className="max-w-64 px-2.5 py-2">
                    <div className="flex items-center gap-1.5">
                      <Link
                        href={`/learn/${lesson.id}`}
                        className="truncate text-[12.5px] font-medium text-ink underline-offset-2 hover:underline"
                        title={lesson.title}
                      >
                        {truncateLabel(lesson.title, 46)}
                      </Link>
                      {isNew(lesson) ? (
                        <SealBadge tone="jade" mono>
                          NEW
                        </SealBadge>
                      ) : null}
                      {archived ? (
                        <SealBadge tone="outline" mono>
                          ARCHIVED
                        </SealBadge>
                      ) : null}
                    </div>
                    {lesson.subtitle ? (
                      <div className="truncate text-[11px] text-ink-3" title={lesson.subtitle}>
                        {truncateLabel(lesson.subtitle, 60)}
                      </div>
                    ) : null}
                  </td>
                  <td className="px-2.5 py-2">
                    <SealBadge tone={badge.tone} mono>
                      {badge.label}
                    </SealBadge>
                  </td>
                  <td className="hidden px-2.5 py-2 text-[11px] text-ink-2 md:table-cell">{lesson.level || '—'}</td>
                  <td className="hidden px-2.5 py-2 lg:table-cell">
                    <span className="flex items-center gap-1.5">
                      <SealBadge tone={difficultyTone(lesson.difficulty)} mono>
                        {lesson.difficulty ?? '—'}
                      </SealBadge>
                      {lesson.difficulty ? (
                        <span className="seal-label text-ink-3">{lesson.difficultySource === 'ai' ? 'AI' : 'you'}</span>
                      ) : null}
                    </span>
                  </td>
                  <td className="hidden max-w-44 px-2.5 py-2 text-[11px] text-ink-2 xl:table-cell">
                    <span className="block truncate" title={zone?.label}>
                      {zone?.label ?? '—'}
                    </span>
                    <span className="seal-label text-ink-3">{zone?.track}</span>
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono text-[11px] text-ink-2">
                    {degrees.get(lesson.id) ?? 0}
                  </td>
                  <td className="px-2.5 py-2">
                    <div className="flex items-center justify-end gap-1.5">
                      <span className="h-1.5 w-12 overflow-hidden rounded-chip border border-hairline bg-subtle" aria-hidden>
                        <span
                          className={cn('block h-full', info?.status === 'completed' ? 'bg-jade' : 'bg-ochre')}
                          style={{ width: `${Math.round(info?.percent ?? 0)}%` }}
                        />
                      </span>
                      <span className="font-mono text-[11px] text-ink-2">{Math.round(info?.percent ?? 0)}%</span>
                    </div>
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono text-[10.5px] text-ink-3">
                    {fmtDate(progressById.get(lesson.id)?.updatedAt)}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono text-[10.5px] text-ink-3">{fmtDate(lesson.createdAt)}</td>
                  <td className="px-2 py-2 text-right">
                    <button
                      type="button"
                      aria-label={`Actions for ${lesson.title}`}
                      onClick={(e) => {
                        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                        onOpenLesson(lesson.id, { x: rect.left - 320, y: rect.bottom + 6 });
                      }}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-chip border border-transparent text-ink-3 transition-colors hover:bg-subtle hover:text-ink"
                    >
                      <MoreHorizontal size={15} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>

        {rows.length > limit ? (
          <div className="flex items-center justify-center gap-3 border-t border-hairline px-3 py-2.5">
            <span className="font-mono text-[10px] text-ink-3">
              showing {limit} of {rows.length}
            </span>
            <Button size="xs" variant="outline" onClick={() => setLimit((l) => l + PAGE_SIZE)}>
              Show {Math.min(PAGE_SIZE, rows.length - limit)} more
            </Button>
          </div>
        ) : null}

        {rows.length === 0 ? (
          <div className="flex items-center justify-center p-8">
            <div className="text-center">
              <p className="text-[13px] font-medium text-ink">No lesson matches “{query}”</p>
              <p className="mt-1 text-[12px] text-ink-3">
                Search covers titles, target vocabulary and grammar references. Try a shorter query.
              </p>
              <Button
                size="sm"
                variant="outline"
                className="mt-3"
                onClick={() => {
                  setQuery('');
                  setSource('all');
                  setStatus('all');
                }}
              >
                Clear search + filters
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
