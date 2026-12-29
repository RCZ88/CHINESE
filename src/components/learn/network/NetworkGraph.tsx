'use client';

/**
 * NetworkGraph — the HERO view of the Lesson Explorer (WS-1 · S2).
 *
 * A hand-rolled, deterministic SVG lesson network: topological columns
 * left→right (prerequisite/continuation chains), zone lanes by Track/Chapter,
 * every relation type color/dash coded, honest progress arcs, recommended-next
 * pulse rings. Pan (pointer drag + two-finger pinch), zoom (wheel, clamped
 * 0.4–2.5), fit-to-view, hover-chain highlighting, filters, and an always-full
 * canvas — never blank. No external graph library, no Math.random.
 */
import * as React from 'react';
import { Maximize2, Plus, X } from 'lucide-react';
import type {
  CurriculumChapterRow,
  CurriculumNodeRow,
  LessonProgressRow,
  LessonRelationRow,
  LessonRow,
} from '@/lib/domain/types';
import { LESSON_RELATION_LABELS, LESSON_RELATION_TYPES } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SealBadge } from '@/components/ui/SealBadge';
import {
  computeNodeStatuses,
  connectionDegrees,
  connectedLessonIds,
  DEFAULT_GRAPH_FILTERS,
  difficultyPill,
  edgeStyleFor,
  EDGE_STYLES,
  lessonNodeStatus,
  lessonSourceBadge,
  lessonZoneOf,
  layoutNetworkGraph,
  layoutNodeMap,
  matchesGraphFilters,
  nodeRadius,
  truncateLabel,
  type GraphFilters,
  type LessonNodeInfo,
  type LayoutNode,
  type LessonZone,
} from './graphModel';

export type NetworkGraphFocusRequest = { lessonId: string; nonce: number };

export type NetworkGraphProps = {
  lessons: LessonRow[];
  relations: LessonRelationRow[];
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

const STATUS_OPTIONS: { value: GraphFilters['status']; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'not-started', label: 'Not started' },
  { value: 'in-progress', label: 'In progress' },
  { value: 'completed', label: 'Done' },
];

const SOURCE_OPTIONS: { value: GraphFilters['source']; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'ai', label: 'AI' },
  { value: 'ai-batch', label: 'Batch' },
  { value: 'catalogue', label: 'Catalogue' },
  { value: 'manual', label: 'Manual' },
];

/** Deterministic quadratic bezier between two node rims. */
function edgePath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const dist = Math.hypot(dx, dy) || 1;
  const bow = Math.min(70, 24 + dist * 0.12);
  if (Math.abs(dx) >= Math.abs(dy)) {
    // horizontal travel → bow vertically (back-edges bow the other way)
    const sign = dx >= 0 ? -1 : 1;
    return `M ${x1} ${y1} Q ${(x1 + x2) / 2} ${(y1 + y2) / 2 + sign * bow} ${x2} ${y2}`;
  }
  const sign = dy >= 0 ? 1 : -1;
  return `M ${x1} ${y1} Q ${(x1 + x2) / 2 + sign * bow} ${(y1 + y2) / 2} ${x2} ${y2}`;
}

export function NetworkGraph({
  lessons,
  relations,
  curriculumNodes,
  chapters,
  progressRows,
  recommended,
  archivedIds,
  focusRequest,
  onOpenLesson,
  onOpenCopilot,
}: NetworkGraphProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [filters, setFilters] = React.useState<GraphFilters>(DEFAULT_GRAPH_FILTERS);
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

  // ----- data model (all deterministic memos) -----
  const progressById = React.useMemo(() => {
    const m = new Map<string, LessonProgressRow>();
    for (const p of progressRows) m.set(p.lessonId, p);
    return m;
  }, [progressRows]);

  const zoneByLesson = React.useMemo(() => {
    const chaptersById = new Map(chapters.map((c) => [c.id, c]));
    const lessonsById = new Map(lessons.map((l) => [l.id, l]));
    const m = new Map<string, ReturnType<typeof lessonZoneOf>>();
    for (const l of lessons) m.set(l.id, lessonZoneOf(l, { chapters: chaptersById, nodes: curriculumNodes, lessonsById }));
    return m;
  }, [lessons, chapters, curriculumNodes]);

  const archivedSet = React.useMemo(() => new Set(archivedIds), [archivedIds]);

  const visibleLessons = React.useMemo(
    () =>
      lessons.filter(
        (l) =>
          !archivedSet.has(l.id) &&
          matchesGraphFilters(l, progressById.get(l.id), zoneByLesson.get(l.id)?.track ?? 'standalone', filters),
      ),
    [lessons, archivedSet, progressById, zoneByLesson, filters],
  );

  const visibleZones = React.useMemo(() => {
    const m = new Map<string, LessonZone>();
    for (const l of visibleLessons) {
      const z = zoneByLesson.get(l.id);
      if (z) m.set(l.id, z);
    }
    return m;
  }, [visibleLessons, zoneByLesson]);

  const layout = React.useMemo(
    () => layoutNetworkGraph(visibleLessons, relations, visibleZones),
    [visibleLessons, relations, visibleZones],
  );
  const nodeMap = React.useMemo(() => layoutNodeMap(layout), [layout]);
  const statuses = React.useMemo(
    () => computeNodeStatuses(visibleLessons, progressById, recommended),
    [visibleLessons, progressById, recommended],
  );
  const lessonsById = React.useMemo(() => new Map(lessons.map((l) => [l.id, l])), [lessons]);
  const degrees = React.useMemo(() => connectionDegrees(relations), [relations]);

  const visibleEdges = React.useMemo(
    () =>
      relations
        .filter((r) => nodeMap.has(r.fromLessonId) && nodeMap.has(r.toLessonId))
        .sort(
          (a, b) =>
            a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        ),
    [relations, nodeMap],
  );

  const trackOptions = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const l of lessons) {
      if (archivedSet.has(l.id)) continue;
      const t = zoneByLesson.get(l.id)?.track ?? 'standalone';
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [lessons, archivedSet, zoneByLesson]);

  const highlightSet = React.useMemo(
    () => (hoveredId ? connectedLessonIds(hoveredId, relations) : null),
    [hoveredId, relations],
  );

  // ----- zoom (wheel, non-passive) -----
  const userAdjustedRef = React.useRef(false); // true once the learner pans/zooms manually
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
    userAdjustedRef.current = false; // the explicit Fit button resets auto-fit
    const rect = el.getBoundingClientRect();
    const k = clampK(Math.min(rect.width / layout.width, rect.height / layout.height));
    setView({
      k,
      x: (rect.width - layout.width * k) / 2,
      y: (rect.height - layout.height * k) / 2,
    });
  }, [layout]);

  // fit on first data + whenever the filter scope changes (content changed shape)
  React.useEffect(() => {
    const key = `${visibleLessons.length}:${filters.track}:${filters.status}:${filters.source}`;
    if (!layout.nodes.length) return;
    if (fittedForRef.current === key) return;
    fittedForRef.current = key;
    // defer so the container has laid out at least once
    const raf = requestAnimationFrame(fitToView);
    return () => cancelAnimationFrame(raf);
  }, [layout, visibleLessons.length, filters, fitToView]);

  // re-fit on canvas resize (inspector dock/undock, window resize) — only
  // until the learner takes manual control with pan/zoom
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
    setHoveredId(null); // stale tooltip positions during a pan look broken
    setTip(null);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pointersRef.current.size === 1) {
      movedRef.current = false;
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
    if (pointersRef.current.size === 0) panRef.current = null;
  }

  function openLesson(node: LayoutNode, clientX?: number, clientY?: number) {
    if (movedRef.current) return;
    if (typeof clientX === 'number' && typeof clientY === 'number') {
      onOpenLesson(node.lessonId, { x: clientX, y: clientY });
    } else {
      // keyboard activation — anchor at the node's screen position
      const rect = containerRef.current?.getBoundingClientRect();
      const sx = rect ? rect.left + node.x * view.k + view.x : 0;
      const sy = rect ? rect.top + node.y * view.k + view.y : 0;
      onOpenLesson(node.lessonId, { x: sx, y: sy });
    }
  }

  function nodeScreenPos(node: LayoutNode): { sx: number; sy: number } {
    return { sx: node.x * view.k + view.x, sy: node.y * view.k + view.y };
  }

  // ----- empty states -----
  if (!lessons.length) {
    return (
      <div className="flex h-full items-center justify-center rounded-card border border-hairline bg-canvas p-6">
        <EmptyStateCard
          title="No lessons yet — generate your first network with the AI Copilot"
          className="max-w-xl"
        >
          <p>
            The Lesson Explorer visualizes every lesson you make and how they connect. Open the AI Copilot,
            paste a topic, and the generated lessons land here as an interactive network you can replay,
            resume and reset.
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
      {/* toolbar — compact filter chips + view controls */}
      <div className="flex flex-wrap items-center gap-2 border-b border-hairline bg-surface px-2.5 py-2">
        <label className="flex items-center gap-1.5">
          <span className="seal-label text-ink-3">Track</span>
          <select
            aria-label="Filter by track"
            value={filters.track}
            onChange={(e) => setFilters((f) => ({ ...f, track: e.target.value }))}
            className="h-7 rounded-card border border-hairline bg-surface px-1.5 text-[11px] text-ink-2 focus:border-strong"
          >
            <option value="all">All tracks</option>
            {trackOptions.map(([t, n]) => (
              <option key={t} value={t}>
                {t} ({n})
              </option>
            ))}
          </select>
        </label>
        <div className="flex items-center gap-1.5">
          <span className="seal-label text-ink-3">Status</span>
          <Segmented
            size="sm"
            value={filters.status}
            options={STATUS_OPTIONS}
            onChange={(v) => setFilters((f) => ({ ...f, status: v }))}
          />
        </div>
        <div className="flex items-center gap-1.5">
          <span className="seal-label text-ink-3">Source</span>
          <Segmented
            size="sm"
            value={filters.source}
            options={SOURCE_OPTIONS}
            onChange={(v) => setFilters((f) => ({ ...f, source: v }))}
          />
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <span className="font-mono text-[10px] text-ink-3" aria-label={`zoom ${Math.round(view.k * 100)}%`}>
            {Math.round(view.k * 100)}%
          </span>
          <Button size="xs" variant="ghost" onClick={fitToView} aria-label="Fit graph to view" title="Fit to view">
            <Maximize2 size={13} /> Fit
          </Button>
          <Button
            size="xs"
            variant={legendOpen ? 'subtle' : 'ghost'}
            onClick={() => setLegendOpen((v) => !v)}
            aria-expanded={legendOpen}
            aria-label="Toggle edge legend"
          >
            Legend
          </Button>
          {filters.track !== 'all' || filters.status !== 'all' || filters.source !== 'all' ? (
            <Button size="xs" variant="ghost" onClick={() => setFilters(DEFAULT_GRAPH_FILTERS)} aria-label="Clear filters">
              <X size={12} /> Clear
            </Button>
          ) : null}
        </div>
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
            <EmptyStateCard title="Every lesson is filtered out">
              <p>No lesson matches the current track / status / source filters. Clear them to see the whole network.</p>
              <div className="mt-3">
                <Button size="sm" onClick={() => setFilters(DEFAULT_GRAPH_FILTERS)}>
                  Clear filters
                </Button>
              </div>
            </EmptyStateCard>
          </div>
        ) : (
          <>
            <svg
              role="application"
              aria-label={`Lesson network — ${visibleLessons.length} lessons, ${visibleEdges.length} connections`}
              className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
              onPointerDown={svgPointerDown}
              onPointerMove={svgPointerMove}
              onPointerUp={svgPointerUp}
              onPointerCancel={svgPointerUp}
            >
              <defs>
                {LESSON_RELATION_TYPES.map((t) => (
                  <marker
                    key={t}
                    id={`net-arrow-${t}`}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1 L 10 5 L 0 9 z" style={{ fill: EDGE_STYLES[t].stroke }} />
                  </marker>
                ))}
              </defs>
              <g transform={`translate(${view.x},${view.y}) scale(${view.k})`}>
                {/* soft zone bands */}
                {layout.zones.map((z) => (
                  <g key={z.key} aria-hidden>
                    <rect
                      x={z.x}
                      y={z.y}
                      width={z.w}
                      height={z.h}
                      rx={14}
                      fill="var(--surface)"
                      fillOpacity={0.45}
                      stroke="var(--hairline)"
                      strokeDasharray="6 5"
                    />
                    <text
                      x={z.x + 14}
                      y={z.y + 20}
                      className="seal-label"
                      fill="var(--ink-3)"
                      fontSize={10}
                      letterSpacing="0.08em"
                    >
                      {truncateLabel(z.label, 42).toUpperCase()}
                    </text>
                  </g>
                ))}

                {/* edges */}
                {visibleEdges.map((r) => {
                  const from = nodeMap.get(r.fromLessonId) as LayoutNode;
                  const to = nodeMap.get(r.toLessonId) as LayoutNode;
                  const style = edgeStyleFor(r.relationType);
                  const rf = nodeRadius(statuses.get(from.lessonId)?.status ?? 'not-started', statuses.get(from.lessonId)?.recommended ?? false);
                  const rt = nodeRadius(statuses.get(to.lessonId)?.status ?? 'not-started', statuses.get(to.lessonId)?.recommended ?? false);
                  const dx = to.x - from.x;
                  const dy = to.y - from.y;
                  const dist = Math.hypot(dx, dy) || 1;
                  const x1 = from.x + (dx / dist) * rf;
                  const y1 = from.y + (dy / dist) * rf;
                  const x2 = to.x - (dx / dist) * rt;
                  const y2 = to.y - (dy / dist) * rt;
                  const dim =
                    highlightSet !== null &&
                    !(highlightSet.has(r.fromLessonId) && highlightSet.has(r.toLessonId));
                  return (
                    <path
                      key={r.id}
                      d={edgePath(x1, y1, x2, y2)}
                      fill="none"
                      style={{ stroke: style.stroke }}
                      strokeWidth={style.width}
                      strokeDasharray={style.dash || undefined}
                      opacity={dim ? 0.12 : highlightSet !== null ? 0.95 : 0.75}
                      markerEnd={`url(#net-arrow-${r.relationType})`}
                    />
                  );
                })}

                {/* nodes */}
                {layout.nodes.map((node) => {
                  const lesson = lessonsById.get(node.lessonId);
                  if (!lesson) return null;
                  const info = statuses.get(node.lessonId);
                  return (
                    <NetworkNode
                      key={node.lessonId}
                      node={node}
                      lesson={lesson}
                      info={info}
                      dim={highlightSet !== null && !highlightSet.has(node.lessonId)}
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
                      onOpen={(cx, cy) => openLesson(node, cx, cy)}
                    />
                  );
                })}
              </g>
            </svg>

            {/* hover tooltip card */}
            {tip && hoverLesson ? (
              <div
                className="pointer-events-none absolute z-20 w-56 rounded-card border border-hairline bg-surface p-2.5 shadow-sm"
                style={{
                  left: tip.sx,
                  top: tip.sy - (nodeRadius(statuses.get(tip.lessonId)?.status ?? 'not-started', statuses.get(tip.lessonId)?.recommended ?? false) + 10) * view.k,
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
                  {hoverLesson.level ? <SealBadge tone="outline" mono>{hoverLesson.level}</SealBadge> : null}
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

            {/* legend */}
            {legendOpen ? (
              <div className="absolute right-2 top-2 z-20 w-52 rounded-card border border-hairline bg-surface p-2.5 shadow-sm">
                <div className="seal-label mb-1.5 text-ink-3">Connection codes</div>
                <ul className="space-y-1.5">
                  {LESSON_RELATION_TYPES.map((t) => {
                    const s = EDGE_STYLES[t];
                    return (
                      <li key={t} className="flex items-center gap-2">
                        <svg width="34" height="8" aria-hidden className="shrink-0">
                          <line
                            x1="0"
                            y1="4"
                            x2="34"
                            y2="4"
                            style={{ stroke: s.stroke }}
                            strokeWidth={s.width}
                            strokeDasharray={s.dash || undefined}
                          />
                        </svg>
                        <span className="text-[11px] text-ink-2">{LESSON_RELATION_LABELS[t]}</span>
                      </li>
                    );
                  })}
                </ul>
                <div className="mt-2 border-t border-hairline pt-2 text-[10px] leading-relaxed text-ink-3">
                  Hover a lesson to trace its prerequisite chain and branches. Drag to pan · wheel to zoom.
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
// one network node — the full visual grammar
// ---------------------------------------------------------------------------

function NetworkNode({
  node,
  lesson,
  info,
  dim,
  pulsed,
  onHover,
  onOpen,
}: {
  node: LayoutNode;
  lesson: LessonRow;
  info: LessonNodeInfo | undefined;
  dim: boolean;
  pulsed: boolean;
  onHover: (id: string, on: boolean) => void;
  onOpen: (clientX?: number, clientY?: number) => void;
}) {
  const status = info?.status ?? 'not-started';
  const r = nodeRadius(status, info?.recommended ?? false);
  const percent = info?.percent ?? 0;
  const pillText = difficultyPill(lesson);
  const pillW = pillText.length * 5.4 + 14;

  return (
    <g
      transform={`translate(${node.x},${node.y})`}
      opacity={dim ? 0.4 : 1}
      style={{ cursor: 'pointer' }}
      role="button"
      tabIndex={0}
      aria-label={`${lesson.title} — ${status === 'not-started' ? 'not started' : status === 'in-progress' ? `${Math.round(percent)}% complete` : 'completed'}${info?.recommended ? ', recommended next' : ''}. ${lesson.level}. Activate for actions.`}
      onPointerEnter={() => onHover(lesson.id, true)}
      onPointerLeave={() => onHover(lesson.id, false)}
      onFocus={() => onHover(lesson.id, true)}
      onBlur={() => onHover(lesson.id, false)}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {/* recommended-next pulse ring (decorative) */}
      {info?.recommended ? (
        <circle r={r + 5} fill="none" stroke="var(--cinnabar)" strokeWidth={1.5} strokeOpacity={0.75} aria-hidden>
          <animate attributeName="r" values={`${r + 3};${r + 12};${r + 3}`} dur="2s" repeatCount="indefinite" />
          <animate attributeName="stroke-opacity" values="0.75;0.12;0.75" dur="2s" repeatCount="indefinite" />
        </circle>
      ) : null}

      {/* focus/pulse ring (graph focus request) */}
      {pulsed ? (
        <circle r={r + 6} fill="none" stroke="var(--cinnabar)" strokeWidth={2.5} aria-hidden>
          <animate attributeName="stroke-opacity" values="1;0.2;1" dur="0.9s" repeatCount="indefinite" />
        </circle>
      ) : null}

      {/* base */}
      <circle
        r={r}
        fill={status === 'completed' ? 'var(--jade)' : 'var(--surface)'}
        stroke={status === 'completed' ? 'var(--jade)' : status === 'in-progress' ? 'var(--ochre)' : 'var(--strong)'}
        strokeWidth={status === 'not-started' ? 1 : 1.5}
      />

      {/* in-progress: ochre completion arc + the number inside */}
      {status === 'in-progress' ? (
        <>
          <circle
            r={r - 5}
            fill="none"
            stroke="var(--ochre)"
            strokeWidth={4}
            strokeLinecap="butt"
            strokeDasharray={`${(percent / 100) * 2 * Math.PI * (r - 5)} ${2 * Math.PI * (r - 5)}`}
            transform="rotate(-90)"
          />
          <text
            textAnchor="middle"
            dy="0.35em"
            fontSize={11}
            fill="var(--ink)"
            className="font-mono"
            aria-hidden
          >
            {Math.round(percent)}
          </text>
        </>
      ) : null}

      {/* completed: check + the cinnabar seal flair (SealBadge pattern) */}
      {status === 'completed' ? (
        <>
          <path
            d={`M ${-r * 0.42} ${r * 0.02} L ${-r * 0.1} ${r * 0.34} L ${r * 0.46} ${-r * 0.3}`}
            fill="none"
            stroke="var(--surface)"
            strokeWidth={3.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
          />
          <g transform={`translate(${r * 0.66},${-r * 0.66})`} aria-hidden>
            <rect x={-7.5} y={-7.5} width={15} height={15} rx={2} fill="var(--cinnabar)" />
            <text textAnchor="middle" dy="0.35em" fontSize={9} fill="var(--surface)" className="seal-label">
              完
            </text>
          </g>
        </>
      ) : null}

      {/* not-started keeps a quiet stone ring — no extra decoration */}

      {/* label + pill */}
      <text y={r + 15} textAnchor="middle" fontSize={11} fill="var(--ink)" aria-hidden>
        {truncateLabel(lesson.title, 18)}
      </text>
      <g transform={`translate(0,${r + 23})`} aria-hidden>
        <rect
          x={-pillW / 2}
          y={0}
          width={pillW}
          height={15}
          rx={3}
          fill="var(--subtle)"
          stroke="var(--hairline)"
        />
        <text textAnchor="middle" y={11} fontSize={9} fill="var(--ink-2)" className="seal-label">
          {pillText}
        </text>
      </g>
    </g>
  );
}

// re-export for the page/tests (status mapping shared with the tree + database)
export { lessonNodeStatus, computeNodeStatuses };
