'use client';

/**
 * /learn — the LESSON NETWORK (经络课图 · v5.5 Tier 2 Curated Craft).
 *
 * The learner's loudest complaint: "Why am I unable to see the database and
 * the lessons I've generated? Where am I supposed to view the lessons I've
 * made?" — so /learn stays a VIEWING-dominant workspace: the compact
 * NetworkHeader (title lockup + counts + view switcher + gold AI Copilot
 * trigger + staged-changes pill) is the only chrome above a workspace that
 * keeps ≥80% of the viewport across all three views (Network graph · Skill
 * tree · All-lessons database). Selecting any node docks the LessonInspector
 * (320px) beside the active view instead of popping a floating card.
 * Generation (AI Copilot / Studio / Clinic / Curriculum / Import) stays in
 * the compact side drawer opened from the header.
 *
 * PREFILL CONTRACT (unchanged from v4): /learn?prefill=<encodeURIComponent(
 * JSON.stringify({ task?, focus?, structures?, vocabulary? }))> opens the
 * AI Copilot drawer on the Studio tab with the prefill applied instead of
 * switching the whole page into generation mode. Malformed params are
 * ignored honestly (console warn) — never a crash.
 *
 * View + drawer tab persist in db.meta ('learn:view' / 'learn:drawerTab');
 * keyboard: 1/2/3 switch views, / focuses the database search, Esc closes
 * the drawer.
 */
import * as React from 'react';
import { useSearchParams } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, getMeta, setMeta } from '@/lib/db/db';
import { getRecommendedNextLessonIds } from '@/lib/aibridge/bundle';
import { dueCount } from '@/lib/fsrs/fsrs';
import { ToastProvider } from '@/components/learn/toast';
import type { AiStudioPrefill } from '@/components/learn/AiStudio';
import type { ExplorerView } from '@/components/learn/LessonExplorerHeader';
import {
  AiCopilotDrawer,
  COPILOT_DRAWER_TABS,
  type CopilotDrawerTab,
} from '@/components/learn/AiCopilotDrawer';
import { NetworkHeader } from '@/components/learn/network/NetworkHeader';
import { NetworkGraph, type NetworkGraphFocusRequest } from '@/components/learn/network/NetworkGraph';
import { SkillTree } from '@/components/learn/network/SkillTree';
import { LessonsDatabase } from '@/components/learn/network/LessonsDatabase';
import { LessonInspector } from '@/components/learn/network/LessonInspector';
import { LEARN_LAST_VISIT_KEY, readArchivedLessonIds } from '@/lib/lessons/lifecycle';

const VIEW_META_KEY = 'learn:view';
const TAB_META_KEY = 'learn:drawerTab';

/** Parse the ?prefill= JSON — guarded, honest, never throws. */
function parsePrefill(raw: string | null): AiStudioPrefill | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AiStudioPrefill;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('prefill is not an object');
    }
    const task = parsed.task === 'hsk-assignment' ? 'hsk-assignment' : 'lesson';
    const focus = typeof parsed.focus === 'string' ? parsed.focus : undefined;
    const structures = Array.isArray(parsed.structures)
      ? parsed.structures.filter((s) => typeof s === 'string')
      : undefined;
    const vocabulary = Array.isArray(parsed.vocabulary)
      ? parsed.vocabulary.filter((s) => typeof s === 'string')
      : undefined;
    return { task, focus, structures, vocabulary };
  } catch (e) {
    if (typeof console !== 'undefined') {
      console.warn('[learn] ignoring malformed ?prefill= param:', e instanceof Error ? e.message : e);
    }
    return null;
  }
}

function isExplorerView(v: unknown): v is ExplorerView {
  return v === 'network' || v === 'skill-tree' || v === 'database';
}

function isDrawerTab(v: unknown): v is CopilotDrawerTab {
  return COPILOT_DRAWER_TABS.some((t) => t.value === v);
}

function LearnExplorer() {
  const sp = useSearchParams();
  const prefill = React.useMemo(() => parsePrefill(sp.get('prefill')), [sp]);

  // ---- persisted UI state --------------------------------------------------
  const [view, setView] = React.useState<ExplorerView>('network');
  const [drawerTab, setDrawerTab] = React.useState<CopilotDrawerTab>('copilot');
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [studioPrefill, setStudioPrefill] = React.useState<AiStudioPrefill | null>(null);
  const [hydrated, setHydrated] = React.useState(false);

  // ---- explorer state -------------------------------------------------------
  // the selected node docks the LessonInspector (anchor coords are no longer
  // needed by the docked panel — kept in the view signatures for compatibility)
  const [openLessonId, setOpenLessonId] = React.useState<string | null>(null);
  const [focusRequest, setFocusRequest] = React.useState<NetworkGraphFocusRequest | null>(null);
  const [lastVisitTs, setLastVisitTs] = React.useState<number | undefined>(undefined);
  const searchRef = React.useRef<HTMLInputElement | null>(null);

  // hydrate persisted view/tab, then apply the prefill contract
  React.useEffect(() => {
    let alive = true;
    (async () => {
      const [v, t] = await Promise.all([getMeta<ExplorerView>(VIEW_META_KEY), getMeta<CopilotDrawerTab>(TAB_META_KEY)]);
      if (!alive) return;
      if (isExplorerView(v)) setView(v);
      if (isDrawerTab(t)) setDrawerTab(t);
      setHydrated(true);
      if (prefill) {
        setDrawerTab('studio');
        setStudioPrefill(prefill);
        setDrawerOpen(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [prefill]);

  // persist view + drawer tab (only after hydration — never clobber on boot)
  React.useEffect(() => {
    if (hydrated) void setMeta(VIEW_META_KEY, view);
  }, [view, hydrated]);
  React.useEffect(() => {
    if (hydrated) void setMeta(TAB_META_KEY, drawerTab);
  }, [drawerTab, hydrated]);

  // read the last-visit cutoff once; write it when the learner leaves /learn
  React.useEffect(() => {
    // a setState after unmount is a no-op in React 18+ — no guard needed
    void getMeta<number>(LEARN_LAST_VISIT_KEY).then((ts) => {
      setLastVisitTs(typeof ts === 'number' ? ts : undefined);
    });
    const mountedAt = Date.now();
    const leave = () => {
      // skip the dev-StrictMode remount window — only real leaves count
      if (Date.now() - mountedAt < 1500) return;
      void setMeta(LEARN_LAST_VISIT_KEY, Date.now());
    };
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, []);

  // keyboard: 1/2/3 views · / database search
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t && (['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName) || t.isContentEditable === true);
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '1') setView('network');
      else if (e.key === '2') setView('skill-tree');
      else if (e.key === '3') setView('database');
      else if (e.key === '/') {
        e.preventDefault();
        setView('database');
        requestAnimationFrame(() => searchRef.current?.focus());
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---- live data (reactive: delete/archive updates every view) -------------
  // undefined-until-mounted guard: SSR + first paint render the loading card,
  // never a false "empty" state (same pattern as the dashboard).
  const lessonsQuery = useLiveQuery(() => db.lessons.toArray(), []);
  const relations = useLiveQuery(() => db.lessonRelations.toArray(), []) ?? [];
  const curriculumNodes = useLiveQuery(() => db.curriculumNodes.toArray(), []) ?? [];
  const chapters = useLiveQuery(() => db.curriculumChapters.toArray(), []) ?? [];
  const progressRows = useLiveQuery(() => db.lessonProgress.toArray(), []) ?? [];
  const recommended = useLiveQuery(() => getRecommendedNextLessonIds(), []) ?? [];
  const ready = lessonsQuery !== undefined;
  const lessons = React.useMemo(() => lessonsQuery ?? [], [lessonsQuery]);
  const archivedQuery = useLiveQuery(() => readArchivedLessonIds(), []);
  const archivedIds = React.useMemo(() => archivedQuery ?? [], [archivedQuery]);
  const due = useLiveQuery(() => dueCount(), []) ?? 0;

  const counts = React.useMemo(() => {
    const live = lessons.filter((l) => !archivedIds.includes(l.id));
    return {
      total: live.length,
      ai: live.filter((l) => l.source === 'ai-generated').length,
      due,
    };
  }, [lessons, archivedIds, due]);

  const openLessonAt = React.useCallback((lessonId: string) => {
    setOpenLessonId(lessonId);
  }, []);

  const focusLessonInGraph = React.useCallback((lessonId: string) => {
    setOpenLessonId(null);
    setView('network');
    setFocusRequest({ lessonId, nonce: Date.now() });
  }, []);

  return (
    // h-full of the shell's scroll container — the workspace keeps ≥80% of
    // the viewport; only the compact header + hairline paddings sit above it
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1680px] flex-col gap-2.5 px-2.5 py-2.5 sm:px-4 sm:py-3">
      <NetworkHeader
        view={view}
        onViewChange={setView}
        counts={counts}
        onOpenCopilot={() => setDrawerOpen(true)}
        onOpenStaged={() => {
          setDrawerTab('copilot');
          setDrawerOpen(true);
        }}
      />

      {/* the explorer workspace — ≥80% of the viewport, internal pan/scroll;
          the node inspector docks right beside whichever view is active.
          V5.7: the active view re-mounts under a key so switching network /
          skill tree / database crossfades (scene-swap, 160ms) instead of
          hard-swapping — exempt under v1 + reduced motion via globals.css. */}
      <div className="flex min-h-[420px] flex-1 gap-2.5">
        <div key={view} className="scene-swap flex min-h-0 min-w-0 flex-1 flex-col">
          {!ready ? (
            <div
              role="status"
              className="flex h-full items-center justify-center rounded-card border border-hairline bg-canvas"
            >
              <span className="seal-label animate-pulse text-ink-3">loading the lesson explorer…</span>
            </div>
          ) : view === 'network' ? (
            <NetworkGraph
              lessons={lessons}
              relations={relations}
              curriculumNodes={curriculumNodes}
              chapters={chapters}
              progressRows={progressRows}
              recommended={recommended}
              archivedIds={archivedIds}
              focusRequest={focusRequest}
              onOpenLesson={openLessonAt}
              onOpenCopilot={() => setDrawerOpen(true)}
            />
          ) : null}
          {view === 'skill-tree' ? (
            <SkillTree
              lessons={lessons}
              relations={relations}
              curriculumNodes={curriculumNodes}
              chapters={chapters}
              progressRows={progressRows}
              recommended={recommended}
              archivedIds={archivedIds}
              onOpenLesson={openLessonAt}
              onOpenCopilot={() => setDrawerOpen(true)}
            />
          ) : null}
          {view === 'database' ? (
            <LessonsDatabase
              lessons={lessons}
              relations={relations}
              curriculumNodes={curriculumNodes}
              chapters={chapters}
              progressRows={progressRows}
              archivedIds={archivedIds}
              lastVisitTs={lastVisitTs}
              searchInputRef={searchRef}
              onOpenLesson={openLessonAt}
              onOpenCopilot={() => setDrawerOpen(true)}
            />
          ) : null}
        </div>

        {/* the lifecycle surface shared by all three views — docked right */}
        {openLessonId ? (
          <LessonInspector
            lessonId={openLessonId}
            onClose={() => setOpenLessonId(null)}
            onFocusLesson={focusLessonInGraph}
          />
        ) : null}
      </div>

      {/* generation — demoted into the compact side drawer */}
      <AiCopilotDrawer
        open={drawerOpen}
        tab={drawerTab}
        onTabChange={setDrawerTab}
        onClose={() => setDrawerOpen(false)}
        studioPrefill={studioPrefill}
      />
    </div>
  );
}

export default function LearnPage() {
  return (
    <React.Suspense
      fallback={
        <div className="mx-auto w-full max-w-[980px] px-4 py-8 sm:px-6">
          <div className="skeleton h-40 w-full rounded-card" />
        </div>
      }
    >
      <ToastProvider>
        <LearnExplorer />
      </ToastProvider>
    </React.Suspense>
  );
}
