'use client';

/**
 * AppShell — the V5 shell.
 *
 * NAV_WINGS (src/lib/nav/wings.ts) is the single source of navigation truth:
 * the desktop rail renders wing-grouped sections, the atlas-mode top bar
 * renders one view tab per wing, and the mobile bottom nav + "More" drawer
 * render the same flattened list. No route is hardcoded here.
 *
 * Chrome contract: useChrome() exposes variant v1/v2/v3 (V1 Classic Scholar /
 * V2 Courtyard Atlas / V3 Living Sanctuary), navMode atlas|sidebar, pinyinMode
 * and reducedMotion — all toggled from the top bar and persisted by
 * ChromeProvider. V1 discipline: the classic variant always forces the
 * sidebar rail (atlas chrome is a V2/V3 feature).
 *
 * Ergonomics kept from previous waves:
 *  - `[` toggles the rail between 220px and 64px (icon rail with tooltips)
 *  - dense multi-pane routes auto-collapse the rail below 1440px
 *  - ≤768px: bottom nav + "More" drawer (all wings), ⌘K palette, theme cycle
 *  - MCP snapshot pump + AI Bridge drawer + offline/sync badge at rail bottom
 *  - V5 motion: <LivingWorldCanvas /> behind everything + <DragonCeremony />
 *    mounted exactly once at the shell root.
 */
import * as React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import {
  BookOpenText,
  BookMarked,
  NotebookText,
  PenLine,
  Speech,
  TrendingUp,
  Settings2,
  DatabaseZap,
  ChevronsLeft,
  ChevronsRight,
  Search,
  Sun,
  Moon,
  Monitor,
  LayoutGrid,
  Menu,
  X,
  Command,
  FileCheck2,
  Sparkles,
  Camera,
  Pause,
} from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useUi, useSyncStatus } from '@/lib/settings/store';
import { useChrome, type UiVariant } from '@/components/shell/ChromeProvider';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { NAV_WINGS, wingRouteList } from '@/lib/nav/wings';
import { LivingWorldCanvas } from '@/components/motion/LivingWorldCanvas';
import { DragonCeremony } from '@/components/motion/DragonCeremony';
import { useTheme } from './ThemeProvider';
import { CommandPalette } from './CommandPalette';
import { useDueBadge } from './dueBadge';
import { IngestOverlay } from './IngestOverlay';
import { db } from '@/lib/db/db';
import { stageValidated } from '@/lib/aibridge/bridge';
import type { AiTaskType } from '@/lib/aibridge/types';
import { BridgeExchangeDrawer } from '@/components/aibridge/BridgeDrawer';

// Context the drawer + snapshot pump share across the shell
const BridgeCtx = React.createContext<{
  openBridge: (task: AiTaskType, intent: string, params?: Record<string, unknown>) => void;
}>({ openBridge: () => undefined });

export function useAIBridgeAction() {
  return React.useContext(BridgeCtx);
}

type NavItem = {
  href?: string;
  label: string;
  /** v5.5 Hanzi title for the living chrome lockup (sanctuary skin only) */
  zh?: string;
  /** drawer-only entry: opens the AI Bridge relay drawer (灵枢) */
  drawerAction?: 'bridge';
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
};

/** path → icon for the wing-derived rail (one small map, no per-wing data). */
const PATH_ICONS: Record<string, React.ComponentType<{ size?: number | string; className?: string }>> = {
  '/': LayoutGrid,
  '/review': BookMarked,
  '/tutor': Sparkles,
  '/learn': BookOpenText,
  '/reader': BookOpenText,
  '/dictionary': BookMarked,
  '/notes': NotebookText,
  '/context': DatabaseZap,
  '/practice': PenLine,
  '/handwriting': PenLine,
  '/handwriting/ocr': Camera,
  '/speaking': Speech,
  '/exams': FileCheck2,
  '/progress': TrendingUp,
  '/settings': Settings2,
  '/atlas': LayoutGrid,
};

/** NAV_WINGS-derived rail data — wings become groups, routes become items. */
const RAIL_GROUPS: { label: string; zh: string; items: NavItem[] }[] = NAV_WINGS.map((wing) => ({
  label: wing.en,
  zh: wing.zh,
  items: wing.routes.map((route) => ({
    href: route.path,
    label: route.en,
    zh: route.zh,
    drawerAction: route.drawerAction,
    icon: route.path ? (PATH_ICONS[route.path] ?? LayoutGrid) : Sparkles,
  })),
}));

/** Atlas-mode primary view tabs — one per wing (its first route) + the Atlas. */
const VIEW_TABS: { href: string; zh: string; en: string }[] = [
  { href: '/atlas', zh: '行图', en: 'Atlas' },
  ...wingRouteList()
    .filter(({ wing, route }) => route.path && wing.routes[0]?.path === route.path)
    .map(({ route }) => ({ href: route.path as string, zh: route.zh, en: route.en })),
];

/** Mobile bottom-bar shortcuts (verified members of NAV_WINGS). */
const MOBILE_SHORTCUTS = ['/', '/review', '/reader', '/dictionary'];

/** Routes that get the auto-collapse on <1440px. */
const DENSE_ROUTES = ['/reader', '/review', '/notes', '/handwriting', '/handwriting/ocr', '/learn/', '/exams/run/'];

/** Most-specific prefix match — the active leaf (never two actives on
 *  nested paths like /handwriting vs /handwriting/ocr). */
function activeHrefFor(pathname: string, hrefs: (string | undefined)[]): string | undefined {
  let best: string | undefined;
  for (const href of hrefs) {
    if (!href) continue;
    const match = href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`);
    if (match && (!best || href.length > best.length)) best = href;
  }
  return best;
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [manualCollapsed, setManualCollapsed] = React.useState<boolean | null>(null);
  const [isMobile, setIsMobile] = React.useState(false);
  const [autoCollapsed, setAutoCollapsed] = React.useState(false);
  const { open: bridgeOpen, setOpen: setBridgeOpen, request, openFor } = useBridgeDrawerLocal();
  const { variant, navMode } = useChrome();

  const openBridge = React.useCallback(
    (task: AiTaskType, intent: string, params?: Record<string, unknown>) => {
      openFor({ task, intent, context: { version: 1, focus: intent }, params });
    },
    [openFor],
  );

  // MCP integration pump (expansion §1.1.C): push a privacy-scoped snapshot for
  // the read tools, and drain MCP-staged changesets into the local queue.
  React.useEffect(() => {
    let stopped = false;
    const pump = async () => {
      try {
        const [items, dueCount, weak, mistakes, runs, notes] = await Promise.all([
          db.stagedChangesets.count(),
          db.reviewCards.toArray(),
          db.learnerItems.where('type').equals('word').and((i) => Object.values(i.dimensions).some((d) => d.state === 'learning')).limit(40).toArray(),
          db.attempts.orderBy('id').reverse().limit(8).toArray(),
          db.examRuns.toArray(),
          db.notes.orderBy('createdAt').reverse().limit(20).toArray(),
        ]);
        const dueByTrack: Record<string, number> = {};
        for (const c of dueCount) {
          if (new Date(c.card.due).getTime() <= Date.now() && !c.suspended) {
            dueByTrack[c.track] = (dueByTrack[c.track] ?? 0) + 1;
          }
        }
        void items;
        await fetch('/api/mcp/snapshot', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            context: {
              version: 1,
              level: 'HSK 2-3',
              knownVocabCount: await db.learnerItems.count(),
              weakItems: weak.map((w) => ({ word: w.key, dimension: 'overall', state: 'learning' })),
              recentMistakes: mistakes.filter((m) => !m.correct).map((m) => ({ prompt: m.expected, response: m.response, expected: m.expected })),
            },
            due: dueByTrack,
            textbooks: [],
            priorExamFingerprints: runs.filter((r) => r.verificationHash).map((r) => r.verificationHash),
            effectiveness: {},
            notes: notes.map((n) => ({ title: n.title, tags: n.tags })),
          }),
        });
        // drain MCP-staged queue into the local staged-changeset table
        const res = await fetch('/api/mcp/staged');
        const json = (await res.json()) as { items?: { task: string; artifact: unknown; stagedAt: number; stagedBy?: string; id?: string }[] };
        for (const item of json.items ?? []) {
          await stageValidated(item.task as AiTaskType, item.artifact, 'mcp', { stagedBy: item.stagedBy ?? 'mcp' });
        }
      } catch {
        // server unavailable — MCP staging simply stays quiet (honest)
      }
      if (!stopped) setTimeout(pump, 120_000);
    };
    pump();
    return () => {
      stopped = true;
    };
  }, []);

  // responsive behavior
  React.useEffect(() => {
    const update = () => {
      const mobile = window.innerWidth <= 768;
      setIsMobile(mobile);
      const narrow = window.innerWidth < 1440;
      const isDense = DENSE_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
      // 13-inch protection: auto-collapse dense multi-pane workspaces <1440px
      setAutoCollapsed(narrow && isDense);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [pathname]);

  const effectiveCollapsed = manualCollapsed ?? autoCollapsed;

  // [`] keyboard shortcut toggles manual collapse
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const typing = target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
      if (e.key === '[' && !typing) {
        setManualCollapsed(!(manualCollapsed ?? autoCollapsed));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [manualCollapsed, autoCollapsed]);

  // V1 discipline: the classic variant always shows the sidebar rail —
  // the architectural atlas chrome is a V2/V3 feature.
  const showRail = !isMobile && (variant === 'v1' || navMode === 'sidebar');

  return (
    <BridgeCtx.Provider value={{ openBridge }}>
      {/* V5 living world — fixed behind everything (v1: display:none, v2: static 12%) */}
      <LivingWorldCanvas />
      <AppShellBody
        isMobile={isMobile}
        showRail={showRail}
        collapsed={effectiveCollapsed}
        onToggleRail={() => setManualCollapsed(!effectiveCollapsed)}
        onOpenBridge={() => setBridgeOpen(true)}
      >
        {children}
      </AppShellBody>
      {isMobile && <MobileNav />}
      <CommandPalette />
      <IngestOverlay />
      <DragonCeremony />
      <BridgeExchangeDrawer open={bridgeOpen} setOpen={setBridgeOpen} request={request} />
    </BridgeCtx.Provider>
  );
}

/** Layout body shared by both nav modes (atlas ↔ sidebar). */
function AppShellBody({
  isMobile,
  showRail,
  collapsed,
  onToggleRail,
  onOpenBridge,
  children,
}: {
  isMobile: boolean;
  showRail: boolean;
  collapsed: boolean;
  onToggleRail: () => void;
  onOpenBridge: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="app-shell-root relative z-[2] flex h-dvh w-full flex-col overflow-hidden bg-canvas md:flex-row">
      {showRail && <Rail collapsed={collapsed} onToggle={onToggleRail} onOpenBridge={onOpenBridge} />}
      <div className="relative z-[2] flex min-h-0 min-w-0 flex-1 flex-col">
        {!isMobile && <TopBar onOpenBridge={onOpenBridge} />}
        <main className="relative z-[1] min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}

function useBridgeDrawerLocal() {
  const [open, setOpen] = React.useState(false);
  const [request, setRequest] = React.useState<import('@/lib/aibridge/types').TaskRequest | null>(null);
  const openFor = React.useCallback((req: import('@/lib/aibridge/types').TaskRequest) => {
    setRequest(req);
    setOpen(true);
  }, []);
  return { open, setOpen, request, openFor };
}

// ---------------------------------------------------------------------------
// Desktop rail — wing-grouped from NAV_WINGS
// ---------------------------------------------------------------------------
function Rail({ collapsed, onToggle, onOpenBridge }: { collapsed: boolean; onToggle: () => void; onOpenBridge: () => void }) {
  const due = useDueBadge();
  const pathname = usePathname();
  const activeHref = activeHrefFor(
    pathname,
    RAIL_GROUPS.flatMap((g) => g.items.map((i) => i.href)),
  );
  return (
    <nav
      className="drawer-enter hidden shrink-0 border-r border-hairline bg-rail md:flex md:flex-col"
      style={{ width: collapsed ? 64 : 220 }}
      aria-label="Primary navigation"
    >
      {/* seal — carved cinnabar stamp */}
      <div className={cn('flex items-center gap-2.5 border-b border-hairline px-4 py-3', collapsed && 'justify-center px-0')}>
        <div className="seal-carved flex h-7 w-7 shrink-0 items-center justify-center rounded-chip border border-cinnabar/50 bg-cinnabar-soft font-hanzi text-[15px] font-semibold text-cinnabar">
          汉
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <div className="seal-label text-ink-2">HANZI LAB</div>
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {RAIL_GROUPS.map((group) => (
          <div key={group.label} className="mb-3">
            {!collapsed && (
              <div className="seal-label px-2 pb-1.5 pt-2 text-ink-3" title={group.zh}>
                {group.label}
              </div>
            )}
            <div className="divider-classical" aria-hidden />
            <div className="space-y-0.5 pt-1.5">
              {group.items.map((item) => (
                <RailItem
                  key={item.href ?? item.label}
                  item={item}
                  collapsed={collapsed}
                  active={item.href !== undefined && item.href === activeHref}
                  dueBadge={item.href === '/review' && due > 0 ? due : undefined}
                  onOpenBridge={onOpenBridge}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* footer: AI bridge + sync status (settings lives in the system wing) */}
      <div className="border-t border-hairline px-2 py-2">
        <StagedAIBadge compact={collapsed} onOpen={onOpenBridge} />
        <SyncBadge compact={collapsed} />
      </div>

      <button
        onClick={onToggle}
        className="flex h-9 items-center gap-2 border-t border-hairline px-4 text-xs text-ink-3 hover:text-ink-2"
        title="Toggle sidebar (shortcut: [)"
      >
        {collapsed ? <ChevronsRight size={14} className="mx-auto" /> : <ChevronsLeft size={14} />}
        {!collapsed && <span>Collapse · [</span>}
      </button>
    </nav>
  );
}

function RailItem({
  item,
  collapsed,
  active,
  dueBadge,
  onOpenBridge,
}: {
  item: NavItem;
  collapsed: boolean;
  active: boolean;
  dueBadge?: number;
  onOpenBridge: () => void;
}) {
  const { uiSkin } = useChrome();
  const sanctuary = uiSkin === 'sanctuary';

  // drawer-only entry (灵枢 AI Bridge) — a button, not a route
  if (item.drawerAction === 'bridge' || item.href === undefined) {
    return (
      <button
        type="button"
        onClick={onOpenBridge}
        title={`灵枢 · AI Bridge — the autonomous copilot relay drawer`}
        className={cn(
          'relative flex w-full items-center gap-2.5 rounded-card px-2 py-1.5 text-left text-[13px] font-medium state-change',
          collapsed && 'justify-center px-0',
          'text-ochre hover:bg-surface/70',
        )}
      >
        <item.icon size={16} />
        {!collapsed && <span className="truncate">AI Bridge · 灵枢</span>}
      </button>
    );
  }

  return (
    <Link
      href={item.href}
      title={collapsed ? item.label : undefined}
      className={cn(
        'relative flex items-center gap-2.5 rounded-card px-2 py-1.5 text-[13px] font-medium state-change',
        collapsed && 'justify-center px-0',
        active ? 'sheet-tactile bg-surface text-ink border border-hairline' : 'text-ink-2 hover:bg-surface/70 hover:text-ink',
      )}
    >
      {/* sanctuary skin: living HanziChrome lockup (micro-pinyin · hanzi · english);
         classic skin: the original icon + label — the traditional UI, untouched */}
      {sanctuary && item.zh ? (
        collapsed ? (
          <span className="font-hanzi text-[15px] font-semibold" title={`${item.zh} · ${item.label}`}>
            {item.zh.slice(0, 2)}
          </span>
        ) : (
          <HanziChrome hanzi={item.zh} en={item.label} size={15} />
        )
      ) : (
        <>
          <item.icon size={16} />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </>
      )}
      {dueBadge !== undefined && (
        <span
          className={cn(
            'ml-auto flex h-4 min-w-4 items-center justify-center rounded-chip border border-cinnabar/40 bg-cinnabar-soft px-1 font-mono text-[10px] text-cinnabar seal-carved',
            collapsed && 'absolute -right-0 top-0 ml-0',
          )}
        >
          {dueBadge}
        </span>
      )}
      {active && !collapsed && !sanctuary && <span className="ml-auto h-1.5 w-1.5 rounded-chip bg-cinnabar" aria-label="active" />}
    </Link>
  );
}

function StagedAIBadge({ compact, onOpen }: { compact: boolean; onOpen: () => void }) {
  const pending = useLiveQuery(() => db.stagedChangesets.where('status').equals('pending').count(), [], 0) ?? 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      title={
        pending > 0
          ? `${pending} staged AI changeset(s) await review — click to open the Bridge Exchange and inspect them`
          : 'Universal AI Bridge: manual / API / MCP — no pending changesets'
      }
      className={cn(
        'state-change mt-1 flex w-full items-center gap-2 rounded-card px-2 py-1.5 text-left text-[11px]',
        pending > 0 ? 'border border-ochre/50 bg-ochre-soft text-ochre' : 'text-ink-3 hover:text-ink-2',
        compact && 'justify-center',
      )}
    >
      <Sparkles size={13} />
      {!compact && <span className="truncate font-mono">AI Bridge{pending > 0 ? ` · ${pending} pending` : ''}</span>}
      {pending > 0 && (
        <span className={cn('ml-auto flex h-4 min-w-4 items-center justify-center rounded-chip border border-ochre/40 px-1 font-mono text-[10px]', compact && 'absolute right-2 top-2 ml-0')}>
          {pending}
        </span>
      )}
    </button>
  );
}

function SyncBadge({ compact }: { compact: boolean }) {
  const { status, label } = useSyncStatus();
  return (
    <div
      title={label}
      className={cn(
        'mt-1 flex items-center gap-2 rounded-card px-2 py-1.5 text-[11px] text-ink-3',
        compact && 'justify-center',
      )}
    >
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', status === 'synced' || status === 'local-only' ? 'bg-jade' : status === 'pending' || status === 'indexing' ? 'bg-ochre' : 'bg-ink-3')} />
      {!compact && <span className="truncate font-mono">{label}</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Top utility bar — V5 variant system controls
// ---------------------------------------------------------------------------
const VARIANT_CONTROL: { id: UiVariant; label: string; title: string }[] = [
  { id: 'v1', label: 'V1', title: 'V1 Classic Scholar 素学 — clean sidebar, crisp hairlines, zero ambient overhead' },
  { id: 'v2', label: 'V2', title: 'V2 Courtyard Atlas 庭园行图 — 2×2 architectural wings + static ink-wash backdrop' },
  { id: 'v3', label: 'V3', title: 'V3 Living Sanctuary 千里书院 — living wings + 60fps living world' },
];

function TopBar({ onOpenBridge }: { onOpenBridge: () => void }) {
  const { setCommandPalette } = useUi();
  const { theme, setTheme } = useTheme();
  const { label } = useSyncStatus();
  const { uiSkin, variant, navMode, setNavMode, setVariant, pinyinMode, setPinyinMode, reducedMotion, setReducedMotion } = useChrome();
  const pathname = usePathname();
  const sanctuary = uiSkin === 'sanctuary';

  const tabActive = (href: string) =>
    href === '/atlas' ? pathname === '/atlas' : activeHrefFor(pathname, VIEW_TABS.map((t) => t.href)) === href;

  return (
    <header className="flex h-[52px] shrink-0 items-center gap-2 border-b border-hairline bg-surface px-4">
      <button
        onClick={() => setCommandPalette(true)}
        className="flex h-8 w-full max-w-md items-center gap-2 rounded-card border border-hairline bg-subtle px-3 text-left text-[13px] text-ink-3 hover:border-strong hover:text-ink-2"
      >
        <Search size={14} />
        <span className="flex-1 truncate">Search hanzi, words, pinyin, grammar, notes…</span>
        <span className="keycap hidden sm:inline-flex">
          <Command size={10} className="mr-0.5" />K
        </span>
      </button>

      {/* Atlas-mode primary view tabs (the sidebar is hidden — navigation lives here + on the Atlas) */}
      {sanctuary && navMode === 'atlas' && (
        <nav className="hidden items-center gap-1 lg:flex" aria-label="Primary views">
          {VIEW_TABS.map((t) => (
            <Link
              key={t.href}
              href={t.href}
              className={cn(
                'flex items-center rounded-card border px-2.5 py-1 state-change',
                tabActive(t.href)
                  ? 'border-hairline bg-surface text-ink shadow-[inset_0_-2px_0_var(--accent-cinnabar)]'
                  : 'border-transparent text-ink-2 hover:bg-subtle hover:text-ink',
              )}
            >
              <HanziChrome hanzi={t.zh} en={t.en} size={13} center />
            </Link>
          ))}
        </nav>
      )}

      <div className="ml-auto flex items-center gap-2">
        <span className="hidden items-center gap-1.5 font-mono text-[11px] text-ink-3 md:inline-flex" title={label}>
          <span className="h-1.5 w-1.5 rounded-full bg-jade" />
          {label}
        </span>

        {/* V5 — compact variant segmented control (素学 / 庭园行图 / 千里书院) */}
        <div
          className="hidden items-center overflow-hidden rounded-card border border-hairline md:flex"
          role="group"
          aria-label="Design variant"
        >
          {VARIANT_CONTROL.map((v) => {
            const active = variant === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => setVariant(v.id)}
                title={v.title}
                aria-pressed={active}
                className={cn(
                  'state-change flex h-8 items-center px-2.5 font-mono text-[11px]',
                  active ? 'font-semibold' : 'text-ink-3 hover:text-ink-2',
                )}
                style={active ? { background: 'var(--accent-gold-soft)', color: 'var(--accent-gold)' } : undefined}
              >
                {v.label}
              </button>
            );
          })}
        </div>

        {/* V5 — Reduced Motion pill (动静): pauses every ambient animation */}
        <button
          type="button"
          onClick={() => setReducedMotion(!reducedMotion)}
          aria-pressed={reducedMotion}
          title={
            reducedMotion
              ? 'Reduced Motion 静 — every ambient animation paused. Click to restore the living world.'
              : 'Full Motion 生 — the living world runs. Click to pause every ambient animation.'
          }
          aria-label="Toggle reduced motion"
          className={cn(
            'state-change hidden h-8 items-center gap-1.5 rounded-card border px-2.5 font-hanzi text-[12px] md:flex',
            !reducedMotion && 'border-hairline text-ink-2 hover:border-strong hover:text-ink',
          )}
          style={reducedMotion ? { borderColor: 'var(--accent-gold)', background: 'var(--accent-gold-soft)', color: 'var(--accent-gold)' } : undefined}
        >
          <Pause size={13} />
          <span>动静 Motion</span>
        </button>

        {/* v5.5 — Architectural Atlas (行图) ↔ Classic Sidebar (侧栏) */}
        {sanctuary && (
          <button
            onClick={() => setNavMode(navMode === 'atlas' ? 'sidebar' : 'atlas')}
            className="hidden h-8 items-center gap-1.5 rounded-card border border-hairline px-2.5 font-hanzi text-[12px] text-ink-2 hover:border-strong hover:text-ink md:flex"
            title={navMode === 'atlas' ? 'Switch to the Classic Sidebar (侧栏)' : 'Switch to the Architectural Atlas (行图)'}
            aria-label="Toggle navigation mode"
          >
            <LayoutGrid size={13} />
            <span>{navMode === 'atlas' ? '侧栏' : '行图'}</span>
          </button>
        )}

        {/* v5.5 — micro-pinyin visibility */}
        {sanctuary && (
          <button
            onClick={() => setPinyinMode(pinyinMode === 'micro' ? 'hover' : 'micro')}
            className="hidden h-8 items-center gap-1.5 rounded-card border border-hairline px-2.5 font-mono text-[11px] text-ink-2 hover:border-strong hover:text-ink md:flex"
            title="Toggle micro-pinyin visibility on every Hanzi label"
            aria-label="Toggle pinyin mode"
          >
            {pinyinMode === 'micro' ? 'Micro Pinyin' : 'Hover Only'}
          </button>
        )}

        {/* v5.5 — the ONE quiet AI entry point (灵枢 Copilot) */}
        <button
          onClick={onOpenBridge}
          className="flex h-8 items-center gap-1.5 rounded-card border px-2.5 text-[12px] font-medium state-change"
          style={{ borderColor: 'var(--accent-gold)', background: 'var(--accent-gold-soft)', color: 'var(--accent-gold)' }}
          title="灵枢 — Autonomous AI Copilot (chat sessions, relay paste door, do-not-reteach, batch approval)"
        >
          <Sparkles size={13} />
          <span className="hidden sm:inline">+ AI Copilot</span>
        </button>

        <ThemeToggle theme={theme} setTheme={setTheme} />
      </div>
    </header>
  );
}

function ThemeToggle({ theme, setTheme }: { theme: 'day' | 'night' | 'system'; setTheme: (t: 'day' | 'night' | 'system') => void }) {
  const next = theme === 'day' ? 'night' : theme === 'night' ? 'system' : 'day';
  const Icon = theme === 'day' ? Sun : theme === 'night' ? Moon : Monitor;
  const label = theme === 'day' ? '宣纸素笺 (Day)' : theme === 'night' ? '漆夜华灯 (Night)' : 'Follow system';
  return (
    <button
      onClick={() => setTheme(next)}
      className="flex h-8 items-center justify-center gap-1.5 rounded-card border border-hairline px-2.5 font-hanzi text-[12px] text-ink-2 hover:border-strong hover:text-ink"
      title={`Theme: ${label} → next: ${next === 'day' ? '宣纸素笺' : next === 'night' ? '漆夜华灯' : 'system'}`}
      aria-label="Toggle day / night / system theme"
    >
      <Icon size={14} />
      <span className="hidden sm:inline">{theme === 'day' ? '宣纸素笺' : theme === 'night' ? '漆夜华灯' : '随系统'}</span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Mobile bottom nav + More drawer (NAV_WINGS-derived)
// ---------------------------------------------------------------------------
function MobileNav() {
  const pathname = usePathname();
  const { mobileDrawerOpen, setMobileDrawer } = useUi();
  const { openBridge } = useAIBridgeAction();

  const shortcuts = MOBILE_SHORTCUTS.map((path) => {
    const item = RAIL_GROUPS.flatMap((g) => g.items).find((i) => i.href === path);
    return item as NavItem;
  }).filter(Boolean);
  const activeHref = activeHrefFor(
    pathname,
    RAIL_GROUPS.flatMap((g) => g.items.map((i) => i.href)),
  );

  return (
    <>
      <nav className="flex h-16 items-stretch border-t border-hairline bg-surface md:hidden" aria-label="Mobile navigation">
        {shortcuts.map((item) => (
          <Link
            key={item.href}
            href={item.href as string}
            className={cn('flex flex-1 flex-col items-center justify-center gap-1 text-[10px]', activeHref === item.href ? 'text-cinnabar' : 'text-ink-3')}
          >
            <item.icon size={18} />
            {item.label}
          </Link>
        ))}
        <button onClick={() => setMobileDrawer(true)} className="flex flex-1 flex-col items-center justify-center gap-1 text-[10px] text-ink-3">
          <Menu size={18} />
          More
        </button>
      </nav>
      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/20" onClick={() => setMobileDrawer(false)} />
          <div className="drawer-enter absolute inset-x-0 bottom-16 rounded-t-card border border-b-0 border-hairline bg-surface p-4">
            <div className="mb-2 flex items-center justify-between">
              <span className="seal-label text-ink-3">All sections</span>
              <button onClick={() => setMobileDrawer(false)} aria-label="Close menu">
                <X size={16} className="text-ink-3" />
              </button>
            </div>
            <div className="grid max-h-[60vh] grid-cols-3 gap-2 overflow-y-auto">
              {NAV_WINGS.map((wing) => (
                <React.Fragment key={wing.id}>
                  {wing.routes.map((route) =>
                    route.drawerAction === 'bridge' ? (
                      <button
                        key={`${wing.id}-${route.en}`}
                        onClick={() => {
                          setMobileDrawer(false);
                          openBridge('autonomous-bundle', 'Open the AI Bridge relay drawer');
                        }}
                        className="flex flex-col items-center gap-1.5 rounded-card border border-hairline bg-subtle px-2 py-3 text-[11px] text-ochre"
                      >
                        <Sparkles size={18} />
                        {route.en}
                      </button>
                    ) : (
                      <Link
                        key={`${wing.id}-${route.path}`}
                        href={route.path as string}
                        onClick={() => setMobileDrawer(false)}
                        title={`${wing.zh} · ${wing.en}`}
                        className="flex flex-col items-center gap-1.5 rounded-card border border-hairline bg-subtle px-2 py-3 text-[11px] text-ink-2"
                      >
                        {(() => {
                          const Icon = PATH_ICONS[route.path as string] ?? LayoutGrid;
                          return <Icon size={18} />;
                        })()}
                        {route.en}
                      </Link>
                    ),
                  )}
                </React.Fragment>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
