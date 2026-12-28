'use client';

/**
 * AppShell — grouped collapsible navigation rail (DAILY / WORKBENCH /
 * PRACTICE & MODEL), 52px top utility bar with ⌘K palette + theme toggle,
 * offline/sync badge pinned at rail bottom, and mobile PWA bottom nav.
 *
 * Ergonomics:
 *  - `[` toggles the rail between 220px and 64px (icon rail with tooltips)
 *  - dense multi-pane routes (reader, lesson runner, OCR, notes, review)
 *    auto-collapse the rail on viewports < 1440px (13-inch protection)
 *  - ≤768px: bottom nav (Dashboard, Reader, Review, Dictionary, More drawer)
 */
import * as React from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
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
  Dumbbell,
} from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useUi, useSettings, useSyncStatus } from '@/lib/settings/store';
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
  href: string;
  label: string;
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  badge?: React.ReactNode;
};

const GROUPS: { label: string; items: NavItem[] }[] = [
  {
    label: 'Daily',
    items: [
      { href: '/', label: 'Dashboard', icon: LayoutGrid },
      { href: '/tutor', label: 'Tutor', icon: Sparkles },
      { href: '/review', label: 'Review', icon: BookMarked },
      { href: '/learn', label: 'Learn', icon: BookOpenText },
    ],
  },
  {
    label: 'Workbench',
    items: [
      { href: '/reader', label: 'Reader', icon: BookOpenText },
      { href: '/dictionary', label: 'Dictionary', icon: BookOpenText },
      { href: '/notes', label: 'Notes', icon: NotebookText },
      { href: '/context', label: 'Context', icon: DatabaseZap },
    ],
  },
  {
    label: 'Practice & Model',
    items: [
      { href: '/practice', label: 'Practice', icon: Dumbbell },
      { href: '/handwriting', label: 'Handwriting', icon: PenLine },
      { href: '/speaking', label: 'Speaking', icon: Speech },
      { href: '/exams', label: 'Exams', icon: FileCheck2 },
      { href: '/progress', label: 'Progress', icon: TrendingUp },
    ],
  },
];

/** Routes that get the auto-collapse on <1440px. */
const DENSE_ROUTES = ['/reader', '/review', '/notes', '/handwriting', '/handwriting/ocr', '/learn/', '/exams/run/'];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [manualCollapsed, setManualCollapsed] = React.useState<boolean | null>(null);
  const [isMobile, setIsMobile] = React.useState(false);
  const [autoCollapsed, setAutoCollapsed] = React.useState(false);
  const { open: bridgeOpen, setOpen: setBridgeOpen, request, openFor } = useBridgeDrawerLocal();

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

  return (
    <BridgeCtx.Provider value={{ openBridge }}>
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-canvas md:flex-row">
        {!isMobile && (
          <Rail
            collapsed={effectiveCollapsed}
            onToggle={() => setManualCollapsed(!effectiveCollapsed)}
            onOpenBridge={() => setBridgeOpen(true)}
          />
        )}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {!isMobile && <TopBar />}
          <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
        </div>
        {isMobile && <MobileNav />}
        <CommandPalette />
        <IngestOverlay />
        <BridgeExchangeDrawer open={bridgeOpen} setOpen={setBridgeOpen} request={request} />
      </div>
    </BridgeCtx.Provider>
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
// Desktop rail
// ---------------------------------------------------------------------------
function Rail({ collapsed, onToggle, onOpenBridge }: { collapsed: boolean; onToggle: () => void; onOpenBridge: () => void }) {
  const due = useDueBadge();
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
        {GROUPS.map((group) => (
          <div key={group.label} className="mb-3">
            {!collapsed && <div className="seal-label px-2 pb-1.5 pt-2 text-ink-3">{group.label}</div>}
            <div className="divider-classical" aria-hidden />
            <div className="space-y-0.5 pt-1.5">
              {group.items.map((item) => (
                <RailItem key={item.href} item={item} collapsed={collapsed} dueBadge={item.href === '/review' && due > 0 ? due : undefined} />
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* footer: settings + AI bridge + sync status */}
      <div className="border-t border-hairline px-2 py-2">
        <RailItem item={{ href: '/settings', label: 'Settings', icon: Settings2 }} collapsed={collapsed} />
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

function RailItem({ item, collapsed, dueBadge }: { item: NavItem; collapsed: boolean; dueBadge?: number }) {
  const pathname = usePathname();
  const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
  const Icon = item.icon;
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
      <Icon size={16} />
      {!collapsed && <span className="truncate">{item.label}</span>}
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
      {active && !collapsed && <span className="ml-auto h-1.5 w-1.5 rounded-chip bg-cinnabar" aria-label="active" />}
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
// 52px top utility bar
// ---------------------------------------------------------------------------
function TopBar() {
  const { setCommandPalette } = useUi();
  const { theme, setTheme } = useTheme();
  const { label } = useSyncStatus();
  return (
    <header className="flex h-[52px] shrink-0 items-center gap-3 border-b border-hairline bg-surface px-4">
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
      <div className="ml-auto flex items-center gap-2">
        <span className="hidden items-center gap-1.5 font-mono text-[11px] text-ink-3 md:inline-flex" title={label}>
          <span className="h-1.5 w-1.5 rounded-full bg-jade" />
          {label}
        </span>
        <ThemeToggle theme={theme} setTheme={setTheme} />
      </div>
    </header>
  );
}

function ThemeToggle({ theme, setTheme }: { theme: 'light' | 'dark' | 'system'; setTheme: (t: 'light' | 'dark' | 'system') => void }) {
  const next = theme === 'light' ? 'dark' : theme === 'dark' ? 'system' : 'light';
  const Icon = theme === 'light' ? Sun : theme === 'dark' ? Moon : Monitor;
  return (
    <button
      onClick={() => setTheme(next)}
      className="flex h-8 w-8 items-center justify-center rounded-card border border-hairline text-ink-2 hover:border-strong hover:text-ink"
      title={`Theme: ${theme} → ${next}`}
      aria-label="Toggle light / dark / system theme"
    >
      <Icon size={15} />
    </button>
  );
}

// ---------------------------------------------------------------------------
// Mobile bottom nav + More drawer
// ---------------------------------------------------------------------------
function MobileNav() {
  const pathname = usePathname();
  const { mobileDrawerOpen, setMobileDrawer } = useUi();
  const items: NavItem[] = [
    { href: '/', label: 'Dashboard', icon: LayoutGrid },
    { href: '/tutor', label: 'Tutor', icon: Sparkles },
    { href: '/review', label: 'Review', icon: BookMarked },
    { href: '/dictionary', label: 'Dictionary', icon: BookOpenText },
  ];
  return (
    <>
      <nav className="flex h-16 items-stretch border-t border-hairline bg-surface md:hidden" aria-label="Mobile navigation">
        {items.map((item) => (
          <Link key={item.href} href={item.href} className={cn('flex flex-1 flex-col items-center justify-center gap-1 text-[10px]', pathname === item.href ? 'text-cinnabar' : 'text-ink-3')}>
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
            <div className="grid grid-cols-3 gap-2">
              {[...GROUPS[0].items, ...GROUPS[1].items, ...GROUPS[2].items, { href: '/settings', label: 'Settings', icon: Settings2 }].map(
                (item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileDrawer(false)}
                    className="flex flex-col items-center gap-1.5 rounded-card border border-hairline bg-subtle px-2 py-3 text-[11px] text-ink-2"
                  >
                    <item.icon size={18} />
                    {item.label}
                  </Link>
                ),
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
