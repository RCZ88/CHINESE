'use client';

/**
 * Settings → Appearance 工坊 — the V5 chrome preferences.
 *
 * Five groups of instant, persisted option cards:
 *   · Variant (变体)     — V1 Classic Scholar 素学 / V2 Courtyard Atlas
 *                          庭园行图 / V3 Living Sanctuary 千里书院 (default)
 *   · Motion (动静)      — Full Motion 生 / Reduced Motion 静
 *   · Navigation (导航)   — 行图 Architectural Atlas vs 侧栏 Sidebar
 *   · Hanzi pinyin (拼音)— Micro Pinyin vs Hover Only
 *   · Theme (主题)       — 宣纸素笺 Day / 漆夜华灯 Night / 随系统
 *
 * This tab owns no storage: every write goes through the providers, which
 * paint the <html> attributes instantly and persist both to localStorage
 * and the Dexie settings row. Navigation and pinyin are atlas-chrome
 * features — under V1 both groups lock with an honest note (V1 always
 * renders the classic sidebar rail).
 */
import * as React from 'react';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import { SettingsCard, MonoNote } from '@/components/settings/SettingsCard';
import { useChrome } from '@/components/shell/ChromeProvider';
import { useTheme } from '@/components/shell/ThemeProvider';

export function AppearanceTab() {
  const { variant, navMode, pinyinMode, reducedMotion, setVariant, setNavMode, setPinyinMode, setReducedMotion } = useChrome();
  const { theme, setTheme } = useTheme();
  const classicLock = variant === 'v1';

  return (
    <div className="space-y-4 lg:space-y-6">
      <SettingsCard title="Variant" label="变体 · Design">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <OptionCard
            active={variant === 'v1'}
            onSelect={() => setVariant('v1')}
            ariaLabel="Variant: V1 Classic Scholar"
            title={
              <>
                Classic Scholar <span className="font-hanzi">素学</span>
              </>
            }
            caption="Clean sidebar, crisp hairlines, zero ambient overhead"
            swatch={
              <span
                aria-hidden
                className="block h-11 w-full rounded-chip border border-hairline"
                style={{ background: 'linear-gradient(180deg, #e9e3d7, #fdfbf7)' }}
              />
            }
          />
          <OptionCard
            active={variant === 'v2'}
            onSelect={() => setVariant('v2')}
            ariaLabel="Variant: V2 Courtyard Atlas"
            title={
              <>
                Courtyard Atlas <span className="font-hanzi">庭园行图</span>
              </>
            }
            caption="2×2 architectural wings + static ink-wash backdrop"
            swatch={
              <span
                aria-hidden
                className="flex h-11 w-full items-center justify-center rounded-chip border border-hairline"
                style={{ background: 'linear-gradient(180deg, var(--bg-recessed), var(--bg-sheet))' }}
              >
                <span
                  className="block h-4 w-8 rounded-[3px]"
                  style={{ border: '1.5px solid var(--accent-gold)', background: 'var(--bg-sheet)' }}
                />
              </span>
            }
          />
          <OptionCard
            active={variant === 'v3'}
            onSelect={() => setVariant('v3')}
            ariaLabel="Variant: V3 Living Sanctuary"
            title={
              <>
                Living Sanctuary <span className="font-hanzi">千里书院</span>
              </>
            }
            caption="Living wings + the 60fps living world (default)"
            swatch={
              <span
                aria-hidden
                className="flex h-11 w-full items-center justify-center rounded-chip border border-hairline"
                style={{ background: 'linear-gradient(180deg, var(--bg-recessed), var(--bg-sheet))' }}
              >
                <span
                  className="block h-4 w-4 rounded-full"
                  style={{ border: '1.5px solid var(--accent-gold)', background: 'var(--bg-sheet)' }}
                />
              </span>
            }
          />
        </div>
        <MonoNote className="mt-3">
          Applies instantly — saved to this browser and your local settings row, no reload needed.
        </MonoNote>
      </SettingsCard>

      <SettingsCard title="Motion" label="动静 · Ambient">
        <div className="grid grid-cols-2 gap-3">
          <OptionCard
            active={!reducedMotion}
            onSelect={() => setReducedMotion(false)}
            ariaLabel="Motion: Full Motion"
            title={
              <>
                Full Motion <span className="font-hanzi">生</span>
              </>
            }
            caption="Living wings, the living world canvas, and every ambient micro-animation"
          />
          <OptionCard
            active={reducedMotion}
            onSelect={() => setReducedMotion(true)}
            ariaLabel="Motion: Reduced Motion"
            title={
              <>
                Reduced Motion <span className="font-hanzi">静</span>
              </>
            }
            caption="Pauses every rAF loop and CSS/SVG animation — calm, battery-kind"
          />
        </div>
        <MonoNote className="mt-3">
          Also mirrored in the top bar (动静 pill). Honors your system reduced-motion preference by default.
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
            caption="The courtyard atlas home — browse by landmark"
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
            caption="The wing-grouped Neo-Chinese sidebar rail"
          />
        </div>
        {classicLock ? (
          <MonoNote className="mt-3">
            V1 Classic Scholar always shows the classic sidebar rail — atlas navigation is a V2/V3 feature.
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
            V1 Classic Scholar keeps its own plain labels — living chrome is a V2/V3 feature.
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
  lockTitle = 'Not available in this variant',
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
