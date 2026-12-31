'use client';

/**
 * NetworkGraph — the HERO view of the Lesson Explorer (v5.6 Meridian).
 *
 * The categorized neuron network (spec §3): every lesson renders as a rich
 * archetype medallion (grammar double-ring · vocab square · reading scroll ·
 * speaking circle · tutor diamond · checkpoint imperial octagon) with focal
 * glyph, semantic micro-icon, radial mastery arc, cinnabar seal tick,
 * bilingual micro-label and 1–4 difficulty dots. Nodes live inside five
 * painted category territories (aspect/frames/connectors/applied/checkpoints)
 * with three smoothly-animated deterministic layouts (category islands · HSK
 * bands · mastery rings), five typed synaptic edges, hover synapse-firing
 * over the whole upstream/downstream chain (.synapse-fire golden pulses),
 * recommended halo-pulse rings and staged-changeset march-ants rings.
 *
 * Pan (pointer drag + two-finger pinch), zoom (wheel, clamped 0.4–2.5),
 * fit-to-view, category filter pills with live counts, title/glyph search,
 * legend, focus requests — all deterministic, no Math.random, no external
 * graph library. Clicking a medallion docks the LessonInspector (page-level).
 */
import * as React from 'react';
import { Maximize2, Minus, Plus, Search, X } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import type {
  CurriculumChapterRow,
  CurriculumNodeRow,
  LessonProgressRow,
  LessonRelationRow,
  LessonRow,
} from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SealBadge } from '@/components/ui/SealBadge';
import {
  ARCHETYPE_LABELS,
  MERIDIAN_CATEGORIES,
  SYNAPSE_EDGE_CODES,
  archetypeForLesson,
  categoryColorVars,
  classifyLessonCategory,
  computeNodeStatuses,
  connectionDegrees,
  difficultyDots,
  focalGlyphFor,
  isStagedForLesson,
  layoutMeridianNetwork,
  lessonNodeStatus,
  lessonSourceBadge,
  meridianCategoryOf,
  meridianNodeMap,
  nodeMicroLabels,
  neuronOverlay,
  synapseChain,
  synapseEdgeCodeFor,
  truncateLabel,
  type CategoryId,
  type LessonArchetype,
  type LessonNodeInfo,
  type MeridianLayoutMode,
} from './graphModel';
import { relType } from '@/lib/curriculum/compat';

export type NetworkGraphFocusRequest = { lessonId: string; nonce: number };

export type NetworkGraphProps = {
  lessons: LessonRow[];
  relations: LessonRelationRow[];
  /** kept for the page contract — the meridian view classifies by content, not zones */
  curriculumNodes: CurriculumNodeRow[];
  chapters: CurriculumChapterRow[];
  progressRows: LessonProgressRow[];
  recommended: string[];
  archivedIds: string[];
  focusRequest?: NetworkGraphFocusRequest | null;
  onOpenLesson: (lessonId: string, anchor: { x: number; y: number }) => void;
  onOpenCopilot: () => void;
};

const K_MIN = 0.4;
const K_MAX = 2.5;
const clampK = (k: number) => Math.min(K_MAX, Math.max(K_MIN, k));

/** medallion radius — every archetype medallion + the mastery ring share it */
const NEURON_R = 30;

/** stable empty default so the stagedIds memo deps stay referentially equal */
const NO_STAGED: string[] = [];

const LAYOUT_OPTIONS: { value: MeridianLayoutMode; label: string; title: string }[] = [
  { value: 'category', label: '经域 Islands', title: 'Five category territories (动相 · 句式 · 连词 · 演练 · 考级)' },
  { value: 'hsk', label: '考级 HSK', title: 'HSK band columns' },
  { value: 'mastery', label: '修为 Rings', title: 'Mastery ring — concentric arcs by completion' },
];

/** Deterministic quadratic bezier between two node rims. */
function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const bow = Math.min(64, 18 + dist * 0.1);
  if (Math.abs(dx) >= Math.abs(dy)) {
    const sign = dx >= 0 ? -1 : 1;
    return `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 + sign * bow} ${x2} ${y2}`;
  }
  const sign = dy >= 0 ? 1 : -1;
  return `M ${x1} ${y1} Q ${(x1 + x2) / 2 + sign * bow} ${(y1 + y2) / 2} ${x2} ${y2}`;
}

export function NetworkGraph({
  lessons,
  relations,
  progressRows,
  recommended,
  archivedIds,
  focusRequest,
  onOpenLesson,
  onOpenCopilot,
}: NetworkGraphProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [mode, setMode] = React.useState<MeridianLayoutMode>('category');
  const [categoryFilter, setCategoryFilter] = React.useState<CategoryId | 'all'>('all');
  const [search, setSearch] = React.useState('');
  const [view, setView] = React.useState({ k: 1, x: 0, y: 0 });
  const [hoveredId, setHoveredId] = React.useState<string | null>(null);
  const [pulseId, setPulseId] = React.useState<string | null>(null);
  const [legendOpen, setLegendOpen] = React.useState(false);
  const [tip, setTip] = React.useState<{ lessonId: string; sx: number; sy: number } | null>(null);

  const fittedForRef = React.useRef<string>('');
  const lastNonceRef = React.useRef<number>(-1);
  const panRef = React.useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const pinchRef = React.useRef<{ dist: number; k: number; cx: number; cy: number } | null>(null);
  const pointersRef = React.useRef(new Map<number, { x: number; y: number }>());
  const movedRef = React.useRef(false);
  const userAdjustedRef = React.useRef(false);
  /** the medallion a pointerdown landed on — pointer capture retargets
   * pointerup/click to the SVG, so activation is detected here, not on the g */
  const downNodeRef = React.useRef<string | null>(null);

  // ----- data model (all deterministic memos) -----
  const progressById = React.useMemo(() => {
    const m = new Map<string, LessonProgressRow>();
    for (const p of progressRows) m.set(p.lessonId, p);
    return m;
  }, [progressRows]);

  const archivedSet = React.useMemo(() => new Set(archivedIds), [archivedIds]);
  const activeLessons = React.useMemo(
    () => lessons.filter((l) => !archivedSet.has(l.id)),
    [lessons, archivedSet],
  );

  const statuses = React.useMemo(
    () => computeNodeStatuses(activeLessons, progressById, recommended),
    [activeLessons, progressById, recommended],
  );

  const stagedTexts = useLiveQuery(async () => {
    const rows = await db.stagedChangesets.where('status').equals('pending').toArray();
    const texts: string[] = [];
    for (const cs of rows) {
      if (cs.diff?.summary) texts.push(cs.diff.summary);
      for (const a of cs.diff?.additions ?? []) texts.push(a);
    }
    return texts.filter(Boolean);
  }, [], NO_STAGED) ?? NO_STAGED;

  const stagedIds = React.useMemo(() => {
    const out = new Set<string>();
    if (!stagedTexts.length) return out;
    for (const l of activeLessons) {
      if (isStagedForLesson(l, stagedTexts)) out.add(l.id);
    }
    return out;
  }, [activeLessons, stagedTexts]);

  const lessonsById = React.useMemo(() => new Map(lessons.map((l) => [l.id, l])), [lessons]);
  const degrees = React.useMemo(() => connectionDegrees(relations), [relations]);

  const visibleLessons = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeLessons.filter((l) => {
      if (categoryFilter !== 'all' && classifyLessonCategory(l) !== categoryFilter) return false;
      if (!q) return true;
      const glyph = focalGlyphFor(l);
      return (
        l.title.toLowerCase().includes(q) ||
        (l.level ?? '').toLowerCase().includes(q) ||
        (glyph && q.includes(glyph.toLowerCase())) ||
        (glyph ? glyph.toLowerCase() === q : false)
      );
    });
  }, [activeLessons, categoryFilter, search]);

  const categoryCounts = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    const counts = new Map<CategoryId, number>();
    for (const c of MERIDIAN_CATEGORIES) counts.set(c.id, 0);
    for (const l of activeLessons) {
      if (q) {
        const glyph = focalGlyphFor(l);
        const hit =
          l.title.toLowerCase().includes(q) ||
          (l.level ?? '').toLowerCase().includes(q) ||
          (glyph ? glyph.toLowerCase() === q : false);
        if (!hit) continue;
      }
      const cat = classifyLessonCategory(l);
      counts.set(cat, (counts.get(cat) ?? 0) + 1);
    }
    return counts;
  }, [activeLessons, search]);

  const layout = React.useMemo(
    () => layoutMeridianNetwork(mode, visibleLessons, statuses),
    [mode, visibleLessons, statuses],
  );
  const nodeMap = React.useMemo(() => meridianNodeMap(layout), [layout]);

  const visibleEdges = React.useMemo(
    () =>
      relations
        .filter((r) => nodeMap.has(r.fromLessonId) && nodeMap.has(r.toLessonId))
        .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    [relations, nodeMap],
  );

  const chainSet = React.useMemo(
    () => (hoveredId ? synapseChain(hoveredId, relations) : null),
    [hoveredId, relations],
  );

  // ----- zoom (wheel, non-passive) -----
  React.useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      userAdjustedRef.current = true;
      const rect = el.getBoundingClientRect();
      const cx = e.clientX - rect.left;
      const cy = e.clientY - rect.top;
      setView((v) => {
        const k2 = clampK(v.k * Math.exp(-e.deltaY * 0.0016));
        const scale = k2 / v.k;
        return { k: k2, x: cx - (cx - v.x) * scale, y: cy - (cy - v.y) * scale };
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // ----- fit to view -----
  const fitToView = React.useCallback(() => {
    const el = containerRef.current;
    if (!el || !layout.nodes.length) return;
    userAdjustedRef.current = false;
    const rect = el.getBoundingClientRect();
    // 32px breathing margin so territory hulls never kiss the canvas edge
    const k = clampK(Math.min((rect.width - 32) / layout.width, (rect.height - 32) / layout.height));
    setView({
      k,
      x: (rect.width - layout.width * k) / 2,
      y: (rect.height - layout.height * k) / 2,
    });
  }, [layout]);

  React.useEffect(() => {
    const key = `${mode}:${categoryFilter}:${search}:${visibleLessons.length}`;
    if (!layout.nodes.length) return;
    if (fittedForRef.current === key) return;
    fittedForRef.current = key;
    const raf = requestAnimationFrame(fitToView);
    return () => cancelAnimationFrame(raf);
  }, [layout, mode, categoryFilter, search, visibleLessons.length, fitToView]);

  React.useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      if (userAdjustedRef.current || !layout.nodes.length) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => fitToView());
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [fitToView, layout.nodes.length]);

  // ----- focus request (scroll/pulse a node) -----
  React.useEffect(() => {
    if (!focusRequest || focusRequest.nonce === lastNonceRef.current) return;
    lastNonceRef.current = focusRequest.nonce;
    const n = nodeMap.get(focusRequest.lessonId);
    const el = containerRef.current;
    if (!n || !el) return;
    const rect = el.getBoundingClientRect();
    const k = clampK(Math.max(view.k, 0.9));
    setView({ k, x: rect.width / 2 - n.x * k, y: rect.height / 2 - n.y * k });
    setPulseId(focusRequest.lessonId);
    const t = window.setTimeout(() => setPulseId(null), 2600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, nodeMap]);

  // ----- pointer pan / pinch -----
  function svgPointerDown(e: React.PointerEvent<SVGSVGElement>) {
    setHoveredId(null);
    setTip(null);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointersRef.current.size === 1) {
      movedRef.current = false;
      downNodeRef.current =
        (e.target as Element).closest?.('.neuron-node')?.getAttribute('data-lesson-id') ?? null;
      panRef.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y };
    } else if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      pinchRef.current = {
        dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        k: view.k,
        cx: (a.x + b.x) / 2 - rect.left,
        cy: (a.y + b.y) / 2 - rect.top,
      };
      panRef.current = null;
    }
  }
  function svgPointerMove(e: React.PointerEvent<SVGSVGElement>) {
    if (!pointersRef.current.has(e.pointerId)) return;
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [a, b] = [...pointersRef.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const k2 = clampK(pinchRef.current.k * (dist / pinchRef.current.dist));
      userAdjustedRef.current = true;
      setView((v) => {
        const scale = k2 / v.k;
        return {
          k: k2,
          x: pinchRef.current!.cx - (pinchRef.current!.cx - v.x) * scale,
          y: pinchRef.current!.cy - (pinchRef.current!.cy - v.y) * scale,
        };
      });
    } else if (panRef.current) {
      const dx = e.clientX - panRef.current.px;
      const dy = e.clientY - panRef.current.py;
      if (Math.abs(dx) + Math.abs(dy) > 4) {
        movedRef.current = true;
        userAdjustedRef.current = true;
      }
      setView((v) => ({ ...v, x: panRef.current!.x + dx, y: panRef.current!.y + dy }));
    }
  }
  function svgPointerUp(e: React.PointerEvent<SVGSVGElement>) {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) pinchRef.current = null;
    if (pointersRef.current.size === 0) {
      panRef.current = null;
      // medallion activation: pointer capture retargets pointerup/click to
      // the SVG itself, so open via the pointerdown target remembered above
      const hit = downNodeRef.current;
      downNodeRef.current = null;
      if (hit && !movedRef.current) {
        const n = nodeMap.get(hit);
        if (n) openLesson(hit, n, e.clientX, e.clientY);
      }
    }
  }

  function openLesson(lessonId: string, node: { x: number; y: number }, clientX?: number, clientY?: number) {
    if (movedRef.current) return;
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      onOpenLesson(lessonId, { x: clientX, y: clientY });
    } else {
      const rect = containerRef.current?.getBoundingClientRect();
      const sx = rect ? rect.left + node.x * view.k + view.x : 0;
      const sy = rect ? rect.top + node.y * view.k + view.y : 0;
      onOpenLesson(lessonId, { x: sx, y: sy });
    }
  }

  function nodeScreenPos(node: { x: number; y: number }): { sx: number; sy: number } {
    return { sx: node.x * view.k + view.x, sy: node.y * view.k + view.y };
  }

  // ----- empty states -----
  if (!lessons.length) {
    return (
      <div className="flex h-full items-center justify-center rounded-card border border-hairline bg-canvas p-6">
        <EmptyStateCard
          title="No lessons yet — generate your first network with the AI Copilot"
          motif="scroll"
          className="max-w-xl"
        >
          <p>
            The meridian network visualizes every lesson you make and how they connect. Open the AI
            Copilot, paste a topic, and the generated lessons land here as an interactive network you
            can replay, resume and reset.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="primary" size="sm" onClick={onOpenCopilot}>
              <Plus size={14} /> Open AI Copilot
            </Button>
          </div>
        </EmptyStateCard>
      </div>
    );
  }

  const hoverLesson = hoveredId ? lessonsById.get(hoveredId) : null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-card border border-hairline bg-canvas">
      {/* toolbar — layout modes + search + zoom + legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-hairline bg-surface px-2.5 py-2">
        <Segmented
          size="sm"
          value={mode}
          options={LAYOUT_OPTIONS}
          onChange={(v) => setMode(v)}
          aria-label="Network layout mode"
        />
        <label className="relative flex items-center">
          <Search size={12} className="pointer-events-none absolute left-2 text-ink-3" aria-hidden />
          <span className="sr-only">Search lessons by title or glyph</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title / glyph 检索…"
            className="h-7 w-40 rounded-card border border-hairline bg-surface pl-7 pr-2 text-[11px] text-ink placeholder:text-ink-3 focus:border-strong sm:w-52"
          />
        </label>
        <div className="ml-auto flex items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setView((v) => ({ ...v, k: clampK(v.k - 0.15) }))}
            aria-label="Zoom out"
          >
            <Minus size={13} />
          </Button>
          <span
            className="min-w-[34px] text-center font-mono text-[10px] text-ink-3"
            aria-label={`zoom ${Math.round(view.k * 100)}%`}
          >
            {Math.round(view.k * 100)}%
          </span>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setView((v) => ({ ...v, k: clampK(v.k + 0.15) }))}
            aria-label="Zoom in"
          >
            <Plus size={13} />
          </Button>
          <Button size="xs" variant="ghost" onClick={fitToView} aria-label="Fit graph to view" title="Fit to view">
            <Maximize2 size={13} /> Fit
          </Button>
          <Button
            size="xs"
            variant={legendOpen ? 'subtle' : 'ghost'}
            onClick={() => setLegendOpen((v) => !v)}
            aria-expanded={legendOpen}
            aria-label="Toggle network legend"
          >
            Legend
          </Button>
          {categoryFilter !== 'all' || search ? (
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                setCategoryFilter('all');
                setSearch('');
              }}
              aria-label="Clear filters"
            >
              <X size={12} /> Clear
            </Button>
          ) : null}
        </div>
      </div>

      {/* category filter pills — all + five territories with live counts */}
      <div
        className="flex flex-wrap items-center gap-1.5 border-b border-hairline bg-surface px-2.5 py-1.5"
        role="group"
        aria-label="Filter by category territory"
      >
        <button
          type="button"
          onClick={() => setCategoryFilter('all')}
          aria-pressed={categoryFilter === 'all'}
          className={`h-6 rounded-chip border px-2 text-[11px] font-medium transition-colors ${
            categoryFilter === 'all'
              ? 'border-strong bg-subtle text-ink'
              : 'border-hairline bg-surface text-ink-3 hover:text-ink-2'
          }`}
        >
          All 全图 ({activeLessons.length})
        </button>
        {MERIDIAN_CATEGORIES.map((c) => {
          const count = categoryCounts.get(c.id) ?? 0;
          const active = categoryFilter === c.id;
          const colors = categoryColorVars(c.colorVar);
          return (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategoryFilter(active ? 'all' : c.id)}
              aria-pressed={active}
              className="h-6 rounded-chip border px-2 text-[11px] font-medium transition-colors"
              style={
                active
                  ? {
                      borderColor: colors.stroke,
                      color: colors.stroke,
                      background: colors.soft,
                    }
                  : { borderColor: 'var(--hairline)', color: 'var(--ink-3)' }
              }
            >
              {c.zh} · {c.en} ({count})
            </button>
          );
        })}
      </div>

      {/* the canvas — dotted-grid paper, pan/zoom inside */}
      <div
        ref={containerRef}
        className="relative min-h-0 flex-1 overflow-hidden"
        style={{
          backgroundImage: 'radial-gradient(var(--grid-dot) 1px, transparent 1px)',
          backgroundSize: '28px 28px',
        }}
      >
        {visibleLessons.length === 0 ? (
          <div className="flex h-full items-center justify-center p-6">
            <EmptyStateCard title="No lesson matches this filter">
              <p>
                Nothing lands in this territory with the current search and filter. Clear them to
                see the whole meridian network.
              </p>
              <div className="mt-3">
                <Button
                  size="sm"
                  onClick={() => {
                    setCategoryFilter('all');
                    setSearch('');
                  }}
                >
                  Clear filters
                </Button>
              </div>
            </EmptyStateCard>
          </div>
        ) : (
          <>
            <svg
              role="application"
              aria-label={`Meridian lesson network — ${visibleLessons.length} lessons, ${visibleEdges.length} connections`}
              className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
              onPointerDown={svgPointerDown}
              onPointerMove={svgPointerMove}
              onPointerUp={svgPointerUp}
              onPointerCancel={svgPointerUp}
            >
              <defs>
                {Object.entries(SYNAPSE_EDGE_CODES).map(([type, code]) => (
                  <marker
                    key={type}
                    id={`net-arrow-${code.key}`}
                    viewBox="0 0 10 10"
                    refX={8.5}
                    refY={5}
                    markerWidth={code.marker === 'chevron' ? 7 : 6}
                    markerHeight={code.marker === 'chevron' ? 7 : 6}
                    orient="auto-start-reverse"
                  >
                    {code.marker === 'dot' ? (
                      <circle cx="5" cy="5" r="2.6" style={{ fill: code.stroke }} />
                    ) : code.marker === 'chevron' ? (
                      <path d="M 1 1 L 9 5 L 1 9" fill="none" stroke={code.stroke} strokeWidth="1.8" />
                    ) : (
                      <path d="M 0 1.5 L 10 5 L 0 8.5 z" style={{ fill: code.stroke }} />
                    )}
                  </marker>
                ))}
              </defs>
              <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
                {/* mode backdrops: territory islands / band labels / ring guides */}
                {mode === 'category'
                  ? layout.territories.map((t) => {
                      const cat = meridianCategoryOf(t.category);
                      const colors = categoryColorVars(cat.colorVar);
                      const dimmed = categoryFilter !== 'all' && categoryFilter !== t.category;
                      return (
                        <g key={t.category} opacity={dimmed ? 0.18 : 1} aria-hidden>
                          <rect
                            x={t.x}
                            y={t.y}
                            width={t.w}
                            height={t.h}
                            rx={22}
                            style={{ fill: colors.soft }}
                            fillOpacity={0.38}
                            stroke={colors.stroke}
                            strokeOpacity={0.32}
                            strokeWidth={1.2}
                            strokeDasharray="6 4"
                          />
                          <text x={t.x + 18} y={t.y + 26} fontSize={13} fontWeight={700} style={{ fill: colors.stroke }}>
                            {cat.zh}
                          </text>
                          <text
                            x={t.x + 18 + cat.zh.length * 14 + 10}
                            y={t.y + 26}
                            fontSize={10}
                            className="seal-label"
                            style={{ fill: 'var(--ink-3)' }}
                          >
                            {cat.en.toUpperCase()} · {t.count}
                          </text>
                        </g>
                      );
                    })
                  : null}

                {mode === 'hsk'
                  ? layout.bands.map((b) => (
                      <g key={b.band} aria-hidden>
                        <line
                          x1={b.x - 64}
                          y1={0}
                          x2={b.x - 64}
                          y2={layout.height}
                          stroke="var(--hairline)"
                          strokeDasharray="3 6"
                          strokeOpacity={0.6}
                        />
                        <text
                          x={b.x}
                          y={44}
                          textAnchor="middle"
                          fontSize={11}
                          className="seal-label"
                          style={{ fill: b.band === 0 ? 'var(--ink-3)' : 'var(--ochre)' }}
                        >
                          {b.label.toUpperCase()} · {b.count}
                        </text>
                      </g>
                    ))
                  : null}

                {mode === 'mastery'
                  ? (() => {
                      const cx = layout.width / 2;
                      const cy = layout.height / 2;
                      return layout.rings.map((r, idx) => {
                        // labels sit BETWEEN rings (ring 0 in the empty hub) so
                        // they never collide with medallions or micro-labels
                        const prevRy = idx > 0 ? layout.rings[idx - 1].ry : 0;
                        const labelY = idx === 0 ? cy - 10 : cy - (prevRy + r.ry) / 2;
                        return (
                          <g key={r.ring} aria-hidden>
                            <ellipse
                              cx={cx}
                              cy={cy}
                              rx={r.rx}
                              ry={r.ry}
                              fill="none"
                              stroke={
                                r.ring === 0 ? 'var(--jade)' : r.ring === 1 ? 'var(--ochre)' : 'var(--indigo)'
                              }
                              strokeOpacity={0.3}
                              strokeDasharray="4 4"
                            />
                            <text
                              x={cx}
                              y={labelY}
                              textAnchor="middle"
                              fontSize={9.5}
                              className="seal-label"
                              style={{
                                fill:
                                  r.ring === 0
                                    ? 'var(--jade)'
                                    : r.ring === 1
                                      ? 'var(--ochre)'
                                      : 'var(--indigo)',
                              }}
                            >
                              {r.label.toUpperCase()}
                            </text>
                          </g>
                        );
                      });
                    })()
                  : null}

                {/* typed synaptic edges */}
                {visibleEdges.map((r) => {
                  const from = nodeMap.get(r.fromLessonId)!;
                  const to = nodeMap.get(r.toLessonId)!;
                  const code = synapseEdgeCodeFor(relType(r));
                  const dx = to.x - from.x;
                  const dy = to.y - from.y;
                  const dist = Math.hypot(dx, dy) || 1;
                  const x1 = from.x + (dx / dist) * (NEURON_R + 2);
                  const y1 = from.y + (dy / dist) * (NEURON_R + 2);
                  const x2 = to.x - (dx / dist) * (NEURON_R + 4);
                  const y2 = to.y - (dy / dist) * (NEURON_R + 4);
                  const firing =
                    chainSet !== null && chainSet.has(r.fromLessonId) && chainSet.has(r.toLessonId);
                  const dim = chainSet !== null && !firing;
                  const d = edgePath(x1, y1, x2, y2);
                  return (
                    <g
                      key={r.id}
                      className="synapse-edge"
                      style={{ opacity: dim ? 0.12 : chainSet !== null ? 0.95 : 0.75, transition: 'opacity 0.25s ease, stroke-width 0.2s ease' }}
                    >
                      <path
                        d={d}
                        fill="none"
                        style={{ stroke: code.stroke }}
                        strokeWidth={firing ? code.width + 0.9 : code.width}
                        strokeDasharray={code.dash || undefined}
                        markerEnd={`url(#net-arrow-${code.key})`}
                      />
                      {firing ? (
                        <path
                          className="synapse-fire"
                          d={d}
                          fill="none"
                          stroke="var(--accent-gold)"
                          strokeWidth={2.2}
                          aria-hidden
                        />
                      ) : null}
                    </g>
                  );
                })}

                {/* rich neuron nodes */}
                {layout.nodes.map((node) => {
                  const lesson = lessonsById.get(node.lessonId);
                  if (!lesson) return null;
                  const info = statuses.get(node.lessonId);
                  const staged = stagedIds.has(node.lessonId);
                  return (
                    <MeridianNeuron
                      key={node.lessonId}
                      node={node}
                      lesson={lesson}
                      info={info}
                      staged={staged}
                      dim={chainSet !== null && !chainSet.has(node.lessonId)}
                      hovered={hoveredId === node.lessonId}
                      pulsed={pulseId === node.lessonId}
                      onHover={(id, on) => {
                        setHoveredId(on ? id : (cur) => (cur === id ? null : cur));
                        if (on) {
                          const { sx, sy } = nodeScreenPos(node);
                          setTip({ lessonId: id, sx, sy });
                        } else {
                          setTip(null);
                        }
                      }}
                      onOpen={(cx, cy) => openLesson(node.lessonId, node, cx, cy)}
                    />
                  );
                })}
              </g>
            </svg>

            {/* hover tooltip card */}
            {tip && hoverLesson ? (
              <div
                className="tip-in pointer-events-none absolute z-20 w-56 rounded-card border border-hairline bg-surface p-2.5 shadow-sm"
                style={{
                  left: tip.sx,
                  top: tip.sy - (NEURON_R + 10) * view.k,
                  transform: 'translate(-50%, -100%)',
                }}
                role="tooltip"
              >
                <div className="truncate text-[12px] font-semibold text-ink" title={hoverLesson.title}>
                  {truncateLabel(hoverLesson.title, 34)}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {(() => {
                    const b = lessonSourceBadge(hoverLesson);
                    return (
                      <SealBadge tone={b.tone} mono>
                        {b.label}
                      </SealBadge>
                    );
                  })()}
                  {hoverLesson.level ? (
                    <SealBadge tone="outline" mono>
                      {hoverLesson.level}
                    </SealBadge>
                  ) : null}
                  <SealBadge tone="neutral" mono>
                    {Math.round(statuses.get(hoverLesson.id)?.percent ?? 0)}%
                  </SealBadge>
                  <SealBadge tone="outline" mono>
                    {degrees.get(hoverLesson.id) ?? 0} links
                  </SealBadge>
                </div>
                <div className="mt-1 font-mono text-[9px] text-ink-3">
                  updated{' '}
                  {new Date(hoverLesson.updatedAt).toLocaleDateString(undefined, {
                    month: 'short',
                    day: 'numeric',
                  })}
                </div>
              </div>
            ) : null}

            {/* legend — archetypes + edge codes + overlays */}
            {legendOpen ? (
              <div className="net-legend absolute bottom-3 left-3 z-20 max-w-[calc(100%-24px)] rounded-card border border-hairline bg-surface/95 p-3 shadow-sm">
                <div className="seal-label mb-1.5 text-ink-3">Archetypes 形制</div>
                <ul className="mb-2 grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-3">
                  {(Object.keys(ARCHETYPE_LABELS) as LessonArchetype[]).map((a) => (
                    <li key={a} className="flex items-center gap-2">
                      <svg width="20" height="20" viewBox="-13 -13 26 26" aria-hidden className="shrink-0">
                        <ArchetypeShape archetype={a} stroke="var(--ink-2)" tint="var(--subtle)" />
                      </svg>
                      <span className="text-[11px] text-ink-2">
                        {ARCHETYPE_LABELS[a].zh} {ARCHETYPE_LABELS[a].en}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="seal-label mb-1.5 border-t border-hairline pt-2 text-ink-3">
                  Synaptic edges 连接
                </div>
                <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
                  {(['prerequisite', 'continuation', 'deepens', 'contrasts', 'branch', 'related'] as const).map(
                    (t) => {
                      const code = SYNAPSE_EDGE_CODES[t];
                      return (
                        <li key={t} className="flex items-center gap-2">
                          <svg width="34" height="8" aria-hidden className="shrink-0">
                            <line
                              x1="0"
                              y1="4"
                              x2="34"
                              y2="4"
                              style={{ stroke: code.stroke }}
                              strokeWidth={Math.min(3, code.width)}
                              strokeDasharray={code.dash || undefined}
                            />
                          </svg>
                          <span className="text-[11px] text-ink-2">{code.label}</span>
                        </li>
                      );
                    },
                  )}
                </ul>
                <div className="mt-2 border-t border-hairline pt-2 text-[10px] leading-relaxed text-ink-3">
                  Hover a neuron to fire golden synapses along its whole upstream chain and downstream
                  unlock tree. Halo = recommended next · marching ring = staged AI draft · jade seal =
                  mastered. Drag to pan · wheel to zoom.
                </div>
              </div>
            ) : null}

            {/* no-connections hint */}
            {relations.length === 0 ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center px-4">
                <div className="rounded-card border border-hairline bg-surface/95 px-3 py-1.5 text-[11px] text-ink-2">
                  No connections yet — the AI Copilot links lessons into a network when generating.
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The archetype medallion shape (shared by nodes + legend + the skill tree
// stones — V5.7: exported so the two views speak ONE design language)
// ---------------------------------------------------------------------------

export function ArchetypeShape({
  archetype,
  stroke,
  tint,
  wordCount,
}: {
  archetype: LessonArchetype;
  stroke: string;
  tint: string;
  wordCount?: number;
}) {
  switch (archetype) {
    case 'grammar':
      return (
        <>
          <circle r={24} style={{ fill: tint }} stroke={stroke} strokeWidth={1.5} />
          <circle r={19.5} fill="none" stroke={stroke} strokeWidth={0.7} strokeOpacity={0.45} />
          <path d="M -8 12 H 8 M -5 15 H 5" stroke={stroke} strokeWidth={1.1} strokeLinecap="round" opacity={0.75} />
        </>
      );
    case 'vocab':
      return (
        <>
          <rect x={-23} y={-23} width={46} height={46} rx={9} style={{ fill: tint }} stroke={stroke} strokeWidth={1.5} />
          {wordCount ? (
            <text y={15} textAnchor="middle" fontSize={8} className="font-mono" style={{ fill: stroke }}>
              {wordCount}w
            </text>
          ) : null}
        </>
      );
    case 'reading':
      return (
        <>
          <rect x={-27} y={-21} width={54} height={42} rx={18} style={{ fill: tint }} stroke={stroke} strokeWidth={1.5} />
          <path d="M -9 12 H 9 M -7 15 H 7" stroke={stroke} strokeWidth={1.1} opacity={0.7} />
        </>
      );
    case 'speaking':
      return (
        <>
          <circle r={24} style={{ fill: tint }} stroke={stroke} strokeWidth={1.5} />
          <path
            d="M -9 12 Q -4 8 0 12 T 9 12"
            fill="none"
            stroke={stroke}
            strokeWidth={1.2}
            strokeLinecap="round"
          />
        </>
      );
    case 'tutor':
      return (
        <>
          <polygon
            points="0,-27 27,0 0,27 -27,0"
            style={{ fill: tint }}
            stroke={stroke}
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
          <circle cx={0} cy={14} r={1.8} style={{ fill: stroke }} />
        </>
      );
    case 'checkpoint':
    default:
      return (
        <>
          <polygon
            points="-11,-25 11,-25 25,-11 25,11 11,25 -11,25 -25,11 -25,-11"
            style={{ fill: tint }}
            stroke="var(--accent-gold)"
            strokeWidth={1.8}
            strokeLinejoin="round"
          />
          <path d="M -7 14 H 7" stroke="var(--accent-gold)" strokeWidth={1.2} />
        </>
      );
  }
}

// ---------------------------------------------------------------------------
// One rich neuron node — archetype medallion + mastery ring + overlays
// ---------------------------------------------------------------------------

function MeridianNeuron({
  node,
  lesson,
  info,
  staged,
  dim,
  hovered,
  pulsed,
  onHover,
  onOpen,
}: {
  node: { lessonId: string; x: number; y: number; category: CategoryId; archetype: LessonArchetype };
  lesson: LessonRow;
  info: LessonNodeInfo | undefined;
  staged: boolean;
  dim: boolean;
  hovered: boolean;
  pulsed: boolean;
  onHover: (id: string, on: boolean) => void;
  onOpen: (clientX?: number, clientY?: number) => void;
}) {
  const status = info?.status ?? 'not-started';
  const percent = info?.percent ?? 0;
  const overlay = neuronOverlay({ status, recommended: info?.recommended ?? false, staged });
  const cat = meridianCategoryOf(node.category);
  const colors = categoryColorVars(cat.colorVar);
  const glyph = focalGlyphFor(lesson);
  const labels = nodeMicroLabels(lesson);
  const dots = difficultyDots(lesson);
  const archetype = node.archetype || archetypeForLesson(lesson);

  const ringColor =
    overlay === 'mastered'
      ? 'var(--jade)'
      : overlay === 'in-progress'
        ? 'var(--ochre)'
        : overlay === 'recommended'
          ? 'var(--cinnabar)'
          : overlay === 'staged'
            ? 'var(--accent-gold)'
            : 'var(--indigo)';

  const C = 2 * Math.PI * NEURON_R;

  return (
    <g
      className={hovered ? 'neuron-node is-hover' : 'neuron-node'}
      data-lesson-id={lesson.id}
      transform={`translate(${node.x},${node.y})`}
      style={{
        cursor: 'pointer',
        opacity: dim ? 0.22 : 1,
        transition: 'transform 0.55s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.25s ease',
      }}
      role="button"
      tabIndex={0}
      aria-label={`${lesson.title} — ${lesson.level}. ${
        overlay === 'mastered'
          ? 'mastered'
          : overlay === 'in-progress'
            ? `${Math.round(percent)}% complete`
            : overlay === 'recommended'
              ? 'recommended next'
              : overlay === 'staged'
                ? 'staged AI draft pending review'
                : 'not started'
      }. Activate to open the lesson inspector.`}
      onPointerEnter={() => onHover(lesson.id, true)}
      onPointerLeave={() => onHover(lesson.id, false)}
      onFocus={() => onHover(lesson.id, true)}
      onBlur={() => onHover(lesson.id, false)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {/* medallion core — scales up on hover via .neuron-core (globals.css).
          The outer g keeps the layout translate; this inner g owns the hover
          scale so the two transforms never fight. Labels stay anchored. */}
      <g className="neuron-core">
      {/* generous hit target (touch-friendly before zoom) */}
      <circle r={NEURON_R + 8} fill="transparent" aria-hidden />

      {/* recommended-next halo — animated gold pulse ring */}
      {overlay === 'recommended' ? (
        <circle
          className="halo-pulse"
          r={NEURON_R + 4}
          fill="none"
          stroke="var(--accent-gold)"
          strokeWidth={1.6}
          aria-hidden
        />
      ) : null}

      {/* focus/pulse ring (graph focus request) */}
      {pulsed ? (
        <circle r={NEURON_R + 8} fill="none" stroke="var(--cinnabar)" strokeWidth={2.5} aria-hidden>
          <animate attributeName="stroke-opacity" values="1;0.2;1" dur="0.9s" repeatCount="indefinite" />
        </circle>
      ) : null}

      {/* radial mastery progress ring */}
      <circle r={NEURON_R} fill="none" stroke="var(--hairline)" strokeWidth={2.2} opacity={0.55} aria-hidden />
      {overlay === 'staged' ? (
        <circle
          className="march-ants"
          r={NEURON_R}
          fill="none"
          stroke="var(--accent-gold)"
          strokeWidth={2.4}
          aria-hidden
        />
      ) : percent > 0 ? (
        <circle
          r={NEURON_R}
          fill="none"
          stroke={ringColor}
          strokeWidth={3}
          strokeDasharray={C}
          strokeDashoffset={C * (1 - percent / 100)}
          transform="rotate(-90)"
          strokeLinecap="round"
          aria-hidden
        />
      ) : (
        <circle r={NEURON_R} fill="none" stroke="var(--indigo)" strokeWidth={1.4} opacity={0.65} aria-hidden />
      )}

      {/* archetype medallion + focal glyph + interior micro-icon */}
      <ArchetypeShape
        archetype={archetype}
        stroke={ringColor}
        tint={colors.soft}
        wordCount={archetype === 'vocab' ? lesson.targetVocab.length : undefined}
      />
      <text
        y={3}
        textAnchor="middle"
        fontSize={18}
        fontWeight={700}
        style={{ fill: 'var(--ink)' }}
        aria-hidden
      >
        {glyph}
      </text>

      {/* mastered — the cinnabar seal tick */}
      {overlay === 'mastered' ? (
        <g transform="translate(21,-21)" aria-hidden>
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
      </g>

      {/* bilingual micro-label + 1–4 difficulty dots */}
      <text y={NEURON_R + 16} textAnchor="middle" fontSize={11.5} fontWeight={600} style={{ fill: 'var(--ink)' }} aria-hidden>
        {labels.zh}
      </text>
      <text y={NEURON_R + 28} textAnchor="middle" fontSize={9.5} style={{ fill: 'var(--ink-3)' }} aria-hidden>
        {labels.en}
      </text>
      <g transform={`translate(${-10.5},${NEURON_R + 36})`} aria-hidden>
        {[1, 2, 3, 4].map((d) => (
          <circle key={d} cx={(d - 1) * 7} cy={0} r={2} style={{ fill: d <= dots ? ringColor : 'var(--hairline)' }} />
        ))}
      </g>
    </g>
  );
}

// re-export for the page/tests (status mapping shared with the tree + database)
export { lessonNodeStatus, computeNodeStatuses };
