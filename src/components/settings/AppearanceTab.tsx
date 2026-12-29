'use client';

/**
 * Settings → Appearance 工坊 — the v5.5 chrome preferences.
 *
 * Four groups of instant, persisted option cards:
 *   · Design skin (设计)   — Sanctuary 宣纸 vs Classic 石纸       → ChromeProvider
 *   · Navigation (导航)    — 行图 Architectural Atlas vs 侧栏    → ChromeProvider
 *   · Chrome pinyin (拼音) — Micro Pinyin vs Hover Only           → ChromeProvider
 *   · Theme (主题)         — 宣纸素笺 Day / 漆夜华灯 Night / 随系统 → ThemeProvider
 *
 * This tab owns no storage: every write goes through the providers, which
 * paint the <html> attributes instantly and persist both to localStorage
 * and the Dexie settings row. Navigation and pinyin are Sanctuary-skin
 * features — under the classic skin both groups lock with an honest note.
 */
import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SettingsCard, MonoNote } from '@/components/settings/SettingsCard';
import { useChrome } from '@/components/shell/ChromeProvider';
import { useTheme } from '@/components/shell/ThemeProvider';

export function AppearanceTab() {
  const { uiSkin, navMode, pinyinMode, setUiSkin, setNavMode, setPinyinMode } = useChrome();
  const { theme, setTheme } = useTheme();
  const classicLock = uiSkin === 'classic';

  return (
    <div className="space-y-4 lg:space-y-6">
      <SettingsCard title="Design skin" label="设计 · Design system">
        <div className="grid grid-cols-2 gap-3">
          <OptionCard
            active={uiSkin === 'sanctuary'}
            onSelect={() => setUiSkin('sanctuary')}
            ariaLabel="Design skin: Sanctuary"
            title={
              <>
                Sanctuary <span className="font-hanzi">宣纸</span>
              </>
            }
            caption="The living Pan-Chinese design system — monument atlas, hanzi chrome, scholar popovers"
            swatch={
              <span
                aria-hidden
                className="flex h-11 w-full items-center justify-center rounded-chip border border-hairline"
                style={{ background: 'linear-gradient(180deg, var(--bg-recessed), var(--bg-sheet))' }}
              >
                <span
                  className="block h-4 w-4 rounded-[3px]"
                  style={{ border: '1.5px solid var(--accent-gold)', background: 'var(--bg-sheet)' }}
                />
              </span>
            }
          />
          <OptionCard
            active={uiSkin === 'classic'}
            onSelect={() => setUiSkin('classic')}
            ariaLabel="Design skin: Classic"
            title={
              <>
                Classic <span className="font-hanzi">石纸</span>
              </>
            }
            caption="The original Stone-Paper studio UI, unchanged"
            swatch={
              <span
                aria-hidden
                className="block h-11 w-full rounded-chip border border-hairline"
                style={{ background: 'linear-gradient(180deg, #e9e3d7, #fdfbf7)' }}
              />
            }
          />
        </div>
        <MonoNote className="mt-3">
          Applies instantly — saved to this browser and your local settings row, no reload needed.
        </MonoNote>
      </SettingsCard>

      <SettingsCard title="Navigation" label="导航 · Chrome">
        <div className="grid grid-cols-2 gap-3">
          <OptionCard
            active={navMode === 'atlas'}
            disabled={classicLock}
            onSelect={() => setNavMode('atlas')}
            ariaLabel="Navigation: Architectural Atlas"
            title={
              <>
                <span className="font-hanzi">行图</span> Architectural Atlas
              </>
            }
            caption="The sanctuary's monument atlas home — browse by landmark"
          />
          <OptionCard
            active={navMode === 'sidebar'}
            disabled={classicLock}
            onSelect={() => setNavMode('sidebar')}
            ariaLabel="Navigation: Classic Sidebar"
            title={
              <>
                <span className="font-hanzi">侧栏</span> Classic Sidebar
              </>
            }
            caption="The classic Neo-Chinese sidebar rail, unchanged"
          />
        </div>
        {classicLock ? (
          <MonoNote className="mt-3">
            Sanctuary skin only — the classic skin always shows the classic rail.
          </MonoNote>
        ) : null}
      </SettingsCard>

      <SettingsCard title="Hanzi chrome pinyin" label="拼音 · Chrome">
        <div className="grid grid-cols-2 gap-3">
          <OptionCard
            active={pinyinMode === 'micro'}
            disabled={classicLock}
            onSelect={() => setPinyinMode('micro')}
            ariaLabel="Hanzi chrome pinyin: Micro Pinyin"
            title="Micro Pinyin"
            caption="Micro-pinyin sits above every hanzi chrome lockup"
          />
          <OptionCard
            active={pinyinMode === 'hover'}
            disabled={classicLock}
            onSelect={() => setPinyinMode('hover')}
            ariaLabel="Hanzi chrome pinyin: Hover Only"
            title="Hover Only"
            caption="Pinyin is revealed on hover only — calmer chrome"
          />
        </div>
        {classicLock ? (
          <MonoNote className="mt-3">
            Sanctuary skin only — the classic UI keeps its own labels.
          </MonoNote>
        ) : null}
      </SettingsCard>

      <SettingsCard title="Theme" label="主题 · Polarity">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <OptionCard
            active={theme === 'day'}
            onSelect={() => setTheme('day')}
            ariaLabel="Theme: Day"
            title={
              <>
                <span className="font-hanzi">宣纸素笺</span> Day
              </>
            }
            caption="Xuan-paper daylight — the warm scholar's study"
          />
          <OptionCard
            active={theme === 'night'}
            onSelect={() => setTheme('night')}
            ariaLabel="Theme: Night"
            title={
              <>
                <span className="font-hanzi">漆夜华灯</span> Night
              </>
            }
            caption="Lacquered night with lantern accents"
          />
          <OptionCard
            active={theme === 'system'}
            onSelect={() => setTheme('system')}
            ariaLabel="Theme: System"
            title={
              <>
                <span className="font-hanzi">随系统</span> System
              </>
            }
            caption="Follow the operating system preference"
          />
        </div>
        <MonoNote className="mt-3">
          Saved locally and applied instantly — the top-bar cycle toggle stays in sync.
        </MonoNote>
      </SettingsCard>
    </div>
  );
}

/**
 * Selectable option card — the settings-tab swatch/option primitive.
 * Inactive: hairline border on surface. Active: gold border + gold-soft wash
 * + a check. Disabled: muted, non-clickable, tooltip explains the lock.
 */
function OptionCard({
  active,
  disabled,
  onSelect,
  title,
  caption,
  swatch,
  ariaLabel,
  lockTitle = 'Sanctuary skin only',
}: {
  active: boolean;
  disabled?: boolean;
  onSelect: () => void;
  title: React.ReactNode;
  caption: string;
  swatch?: React.ReactNode;
  ariaLabel: string;
  lockTitle?: string;
}) {
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onSelect}
      disabled={disabled}
      aria-pressed={active}
      aria-label={ariaLabel}
      title={disabled ? lockTitle : undefined}
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-card border border-hairline bg-surface p-3 text-left state-change',
        disabled ? 'cursor-not-allowed opacity-50' : 'hover:border-strong',
      )}
      style={active ? { borderColor: 'var(--accent-gold)', background: 'var(--accent-gold-soft)' } : undefined}
    >
      {swatch}
      <span className="flex w-full items-start justify-between gap-2">
        <span className="text-[13px] font-semibold leading-snug text-ink">{title}</span>
        {active ? (
          <Check
            size={13}
            strokeWidth={3}
            className="mt-0.5 shrink-0"
            style={{ color: 'var(--accent-gold)' }}
            aria-hidden
          />
        ) : null}
      </span>
      <span className="text-[11px] leading-relaxed text-ink-3">{caption}</span>
    </button>
  );
}
