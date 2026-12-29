'use client';

/**
 * ExclusionsPanel — the first-class Do-not-reteach control (v5 Workstream 4).
 *
 * The direct fix for the loudest v4 defect: the STATIC, un-customizable
 * exclusion strip. Everything is editable here — master ON/OFF, per-item
 * pause/resume (click a chip), removal (chip ×), free-text additions with kind
 * auto-detection, and the auto-include-mastered rule. Nothing is hardcoded:
 * the store starts empty; mastered learner items flow in via the toggle.
 *
 * Two modes, same functionality (controls are NEVER hidden behind menus):
 *  - full mode (default): SettingsCard sheet, used on /progress → Learner Profile
 *  - compact: tighter sheet for the AI drawer (same controls, smaller rhythm)
 *
 * Feedback is a tiny inline transient line (auto-dismissing) — the learn-surface
 * toast is bound to its own provider and is never imported here, so the panel
 * stays provider-free and mountable in any surface.
 *
 * detectKind — the add-input auto-detection heuristic. The rules are
 * deliberately tiny and mirrored EXACTLY in tests/exclusions.test.ts:
 *  1. empty / whitespace                      → 'word'    (caller drops empties)
 *  2. contains a pattern separator '…' / '··'  → 'grammar' (对…来说, 越…越…)
 *  3. a single-character function particle     → 'grammar' (着, 了, 过, 更…)
 *  4. Latin multi-word phrase (2+ tokens)      → 'topic'   (business Chinese)
 *  5. anything else                            → 'word'    (旅行, 学习, coffee)
 * The 4-way segmented kind selector always lets the user override the guess.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { X } from 'lucide-react';
import { db } from '@/lib/db/db';
import {
  addExclusionItem,
  removeExclusionItem,
  setAutoIncludeMastered,
  setExclusionMasterEnabled,
  toggleExclusionItem,
} from '@/lib/exclusions/store';
import { EXCLUSION_CONFIG_KEY, type ExclusionConfig, type ExclusionItem, type ExclusionKind } from '@/lib/domain/types';
import { cn } from '@/lib/utils';
import { Input, Segmented, Toggle } from '@/components/ui/controls';
import { SettingsCard, StatusChip, FeedbackLine } from '@/components/settings/SettingsCard';

/** Single-character function words — a lone particle is always a grammar item. */
const GRAMMAR_PARTICLES = new Set([
  '的', '了', '着', '过', '吗', '呢', '吧', '把', '被', '给', '跟', '对', '从',
  '更', '越', '就', '才', '又', '也', '都', '还', '再',
]);

/** Two or more Latin/ASCII tokens ("business Chinese", "HSK 4") → a topic. */
const LATIN_MULTI_WORD = /^[A-Za-z0-9][A-Za-z0-9'&\-/]*(\s+[A-Za-z0-9'&\-/]+)+$/;

export function detectKind(text: string): ExclusionKind {
  const t = text.trim();
  if (!t) return 'word';
  if (t.includes('…') || t.includes('··')) return 'grammar';
  if (GRAMMAR_PARTICLES.has(t)) return 'grammar';
  if (LATIN_MULTI_WORD.test(t)) return 'topic';
  return 'word';
}

/** Chip groups, rendered in this order with a micro-label each. */
const GROUPS: { kind: ExclusionKind; label: string }[] = [
  { kind: 'grammar', label: 'Grammar' },
  { kind: 'word', label: 'Words' },
  { kind: 'topic', label: 'Topics' },
];

type FlashTone = 'ok' | 'warn' | 'error';
type Flash = { text: string; tone: FlashTone };

export function ExclusionsPanel({ compact = false }: { compact?: boolean }) {
  // Live view of the single config row; local default before first write.
  const row = useLiveQuery(() => db.exclusionConfig.get(EXCLUSION_CONFIG_KEY), [], undefined);
  const cfg: ExclusionConfig = React.useMemo(
    () => ({
      enabled: row?.enabled ?? true,
      autoIncludeMastered: row?.autoIncludeMastered ?? true,
      items: row?.items ?? [],
    }),
    [row],
  );

  // Inline transient feedback ("toast" without a provider dependency).
  const [flash, setFlash] = React.useState<Flash | null>(null);
  const flashTimer = React.useRef<number | null>(null);
  const showFlash = React.useCallback((text: string, tone: FlashTone) => {
    if (flashTimer.current !== null) window.clearTimeout(flashTimer.current);
    setFlash({ text, tone });
    flashTimer.current = window.setTimeout(() => setFlash(null), 2800);
  }, []);
  React.useEffect(() => {
    const t = flashTimer;
    return () => {
      if (t.current !== null) window.clearTimeout(t.current);
    };
  }, []);

  /** Await the store call, then honest inline feedback on success/failure. */
  const run = React.useCallback(
    async (fn: () => Promise<unknown>, okMessage?: string) => {
      try {
        await fn();
        if (okMessage) showFlash(okMessage, 'ok');
      } catch (err) {
        showFlash(err instanceof Error ? err.message : 'Could not save — nothing was changed.', 'error');
      }
    },
    [showFlash],
  );

  // ---- add input ----
  const [draft, setDraft] = React.useState('');
  const [kindMode, setKindMode] = React.useState<'auto' | ExclusionKind>('auto');

  async function submitAdd(): Promise<void> {
    const key = draft.trim();
    if (!key) return;
    if (cfg.items.some((i) => i.key === key)) {
      showFlash('Already excluded', 'warn');
      return;
    }
    const kind = kindMode === 'auto' ? detectKind(key) : kindMode;
    try {
      await addExclusionItem(key, kind, 'user');
      setDraft(''); // keep the draft on failure so nothing typed is lost
      showFlash(`Excluded ${key}`, 'ok');
    } catch (err) {
      showFlash(err instanceof Error ? err.message : 'Could not save — nothing was changed.', 'error');
    }
  }

  // Stable unique ids — the full and compact instances can coexist on one page.
  const masterId = React.useId();
  const autoId = React.useId();

  const activeCount = cfg.items.filter((i) => i.enabled).length;
  const pausedCount = cfg.items.length - activeCount;
  const counts = `${activeCount} active · ${pausedCount} paused`;

  const body = (
    <div className={cn('min-w-0 space-y-3', compact ? 'space-y-2.5' : 'sm:space-y-4')}>
      {/* master switch — prominent first row */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('font-medium text-ink', compact ? 'text-[13px]' : 'text-sm')}>Do-not-reteach</span>
            <span
              aria-hidden
              className={cn('font-mono text-[11px] font-semibold tracking-wide', cfg.enabled ? 'text-jade' : 'text-cinnabar')}
            >
              {cfg.enabled ? 'ON' : 'OFF'}
            </span>
          </div>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-3">
            {cfg.enabled
              ? 'Excluded patterns are never taught as a lesson objective.'
              : 'OFF — reteaching and reviewing any pattern is permitted; prompts now send an empty exclusion list.'}
          </p>
        </div>
        <Toggle
          id={masterId}
          checked={cfg.enabled}
          onChange={(v) => void run(() => setExclusionMasterEnabled(v))}
          label={<span className="sr-only">Do-not-reteach master switch</span>}
        />
      </div>

      {/* auto-include mastered — secondary; only meaningful when master is ON */}
      <div className={cn('border-t border-hairline pt-3', compact && 'pt-2.5', !cfg.enabled && 'opacity-50')}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <span className={cn('font-medium text-ink', compact ? 'text-[13px]' : 'text-sm')}>Auto-include mastered grammar</span>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-3">
              Mastered learner items join the exclusion list automatically
            </p>
          </div>
          <Toggle
            id={autoId}
            checked={cfg.autoIncludeMastered}
            onChange={(v) => void run(() => setAutoIncludeMastered(v))}
            label={<span className="sr-only">Auto-include mastered grammar switch</span>}
          />
        </div>
      </div>

      {/* chip list — grouped, click to pause/resume, × to remove */}
      <div className="border-t border-hairline pt-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="seal-label text-ink-3">Excluded</span>
          <span className="font-mono text-[11px] text-ink-3">{counts}</span>
        </div>
        {cfg.items.length === 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-ink-3">
            Nothing excluded yet — add words, grammar patterns or topics you never want taught again. Mastered items are
            excluded automatically.
          </p>
        ) : (
          <div className={cn('mt-2 space-y-2', compact && 'space-y-1.5')}>
            {GROUPS.map((g) => {
              const groupItems = cfg.items.filter((i) => i.kind === g.kind).sort((a, b) => b.addedAt - a.addedAt);
              if (!groupItems.length) return null;
              return (
                <div key={g.kind}>
                  <div className="seal-label mb-1 text-ink-3">{g.label}</div>
                  <ul className="flex flex-wrap gap-1.5">
                    {groupItems.map((item) => (
                      <ExclusionChip
                        key={item.id}
                        item={item}
                        compact={compact}
                        onToggle={() => void run(() => toggleExclusionItem(item.id))}
                        onRemove={() => void run(() => removeExclusionItem(item.id), `Removed ${item.key}`)}
                      />
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* add input + kind selector */}
      <form
        className={cn('flex flex-wrap items-center gap-2 border-t border-hairline pt-3', compact && 'gap-1.5 pt-2.5')}
        onSubmit={(e) => {
          e.preventDefault();
          void submitAdd();
        }}
      >
        <span aria-hidden className="font-mono text-sm leading-none text-ink-3">
          +
        </span>
        <Input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Add item to skip…"
          aria-label="Add item to skip"
          className={cn('min-w-[8rem] flex-1', compact ? 'h-8 text-[13px]' : 'h-9 min-w-[10rem]')}
        />
        <Segmented
          size="sm"
          value={kindMode}
          onChange={setKindMode}
          options={[
            { value: 'auto', label: 'Auto', title: 'Detect the kind from the text' },
            { value: 'word', label: 'Word', title: 'Always add as a word' },
            { value: 'grammar', label: 'Grammar', title: 'Always add as a grammar pattern' },
            { value: 'topic', label: 'Topic', title: 'Always add as a topic' },
          ]}
        />
      </form>

      {/* honest inline feedback — transient, no toast provider needed */}
      <div aria-live="polite">
        {flash ? (
          <FeedbackLine tone={flash.tone === 'ok' ? 'ok' : flash.tone === 'warn' ? 'warn' : 'error'}>{flash.text}</FeedbackLine>
        ) : null}
      </div>
    </div>
  );

  if (compact) {
    // Drawer sheet: same controls, tighter rhythm, self-contained header.
    return (
      <section aria-label="Do-not-reteach exclusions" className="rounded-card border border-hairline bg-surface p-3">
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
          <div className="min-w-0">
            <span className="seal-label text-ink-3">Learner profile</span>
            <h4 className="text-[13px] font-semibold text-ink">Do-not-reteach</h4>
          </div>
          <StatusChip tone={cfg.enabled ? 'jade' : 'neutral'}>{counts}</StatusChip>
        </div>
        {body}
      </section>
    );
  }

  return (
    <SettingsCard
      title="Do-not-reteach exclusions"
      label="Learner profile"
      badge={
        <StatusChip tone={cfg.enabled ? (activeCount > 0 ? 'cinnabar' : 'jade') : 'neutral'} title={counts}>
          {counts}
        </StatusChip>
      }
    >
      {body}
    </SettingsCard>
  );
}

/** One interactive chip: body click pauses/resumes, the × removes. */
function ExclusionChip({
  item,
  compact,
  onToggle,
  onRemove,
}: {
  item: ExclusionItem;
  compact: boolean;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const tooltip = `Click to ${item.enabled ? 'pause' : 'resume'}${item.reason ? ` — ${item.reason}` : ''}`;
  return (
    <li className="flex items-center">
      <button
        type="button"
        onClick={onToggle}
        aria-pressed={item.enabled}
        title={tooltip}
        className={cn(
          'flex min-w-0 items-center gap-1.5 rounded-chip border border-hairline bg-subtle px-2.5 py-1 text-xs text-ink transition-colors duration-100 hover:border-strong',
          compact && 'py-0.5 text-[12px]',
          !item.enabled && 'opacity-50 hover:opacity-75',
        )}
      >
        <span className={cn('truncate', !item.enabled && 'line-through')}>{item.key}</span>
        {item.addedBy === 'ai' ? (
          <span
            title="proposed by AI — user-reviewed"
            className="rounded-chip bg-cinnabar-soft px-1 font-mono text-[9px] font-semibold uppercase tracking-wider text-cinnabar"
          >
            AI
          </span>
        ) : null}
        {!item.enabled ? <span className="font-mono text-[9px] uppercase tracking-wider text-ink-3">paused</span> : null}
      </button>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${item.key} from exclusions`}
        title={`Remove ${item.key}`}
        className="-my-0.5 ml-0.5 rounded-chip px-1.5 py-1 text-ink-3 transition-colors duration-100 hover:bg-cinnabar-soft hover:text-cinnabar"
      >
        <X size={compact ? 11 : 12} aria-hidden />
      </button>
    </li>
  );
}
