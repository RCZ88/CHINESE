'use client';

/**
 * /atlas — 书院行图 · the Courtyard Atlas (Tier 1 Atmospheric).
 *
 * The pan-Chinese navigation home, rebuilt on NAV_WINGS: a 2×2 grid of
 * kinetic wing cards (北京四合院 / 苏州亭园 / 徽州马头墙 / 西安阁楼). Each
 * card renders its landmark stage — the kinetic elevation (V2 Courtyard
 * Atlas) or the 185px 2.5D living diorama (V3 Living Sanctuary) — with a
 * bilingual wing header, a live badge, and every route as a hover-translating
 * row carrying an INLINE Pin/Pinned toggle (the editable Pinned Shortcuts
 * top bar is curated right here — the old duplicate "Secondary Halls" strip
 * is gone by design).
 *
 * Hover any Chinese title for the scholar popover; click pinyin or a hanzi
 * to inspect it in the Dictionary Lab (字海). Gust 阵风 kicks every rig on
 * the page (doors, lanterns, bells, bamboo, petals).
 */

import * as React from 'react';
import { Sparkles, Wind } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { useDueBadge } from '@/components/shell/dueBadge';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { useAIBridgeAction } from '@/components/shell/AppShell';
import { useChrome } from '@/components/shell/ChromeProvider';
import { WingCard } from '@/components/art/WingLandmarks';
import { Reveal } from '@/components/ui/Reveal';
import { NAV_WINGS, normalizePinned, togglePinned, type NavWing } from '@/lib/nav/wings';
import { fireCeremony } from '@/lib/motion/ceremony';
import { triggerGust } from '@/lib/motion/gust';
import { useSettings } from '@/lib/settings/store';
import { usePathname } from 'next/navigation';

export default function AtlasPage() {
  const due = useDueBadge();
  const staged = useLiveQuery(() => db.stagedChangesets.where('status').equals('pending').count(), [], 0) ?? 0;
  const dictCount = useLiveQuery(() => db.dictionaryWords.count(), [], 0) ?? 0;
  const examRuns = useLiveQuery(() => db.examRuns.count(), [], 0) ?? 0;
  const { openBridge } = useAIBridgeAction();
  const { variant } = useChrome();
  const { settings, update } = useSettings();
  const pathname = usePathname();
  const pinned = normalizePinned(settings?.pinnedRoutes);

  const onTogglePin = React.useCallback(
    (id: string) => {
      void update({ pinnedRoutes: togglePinned(pinned, id) });
    },
    [pinned, update],
  );

  const dictBadge = dictCount > 0 ? `${(dictCount / 1000).toFixed(0)}K WORDS` : 'DICTIONARY';
  const badgeFor = (wing: NavWing): string => {
    switch (wing.id) {
      case 'daily':
        return due > 0 ? `${due} DUE` : 'IN BALANCE';
      case 'study':
        return dictBadge;
      case 'practice':
        return examRuns > 0 ? `${examRuns} EXAMS` : 'STUDIO';
      default:
        return staged > 0 ? `${staged} AI STAGED` : 'BRIDGE CLEAR';
    }
  };

  const openBridgeHere = () => openBridge('autonomous-bundle', 'Open the AI Bridge relay drawer');

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-7 px-4 py-8 sm:px-7 lg:px-7 lg:py-8" data-hanzi-selectable>
      {/* Courtyard Atlas Masthead */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-5">
        <div>
          <div
            className="font-mono"
            style={{ fontSize: 10, letterSpacing: '0.16em', color: 'var(--accent-gold)', marginBottom: 8 }}
          >
            FOUR COURTYARD WINGS · 四翼行图
          </div>
          <HanziChrome hanzi="书院行图" en="Courtyard Atlas" size={28} />
        </div>
        <div className="flex max-w-[520px] flex-wrap items-end justify-end gap-3">
          <p className="m-0 max-w-[440px] text-[12.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Four regional landmarks house every hall. Hover any Chinese title to reveal its literal character breakdown —
            click <strong>pinyin</strong> or <strong>hanzi</strong> to inspect it in{' '}
            <span className="inline-flex">
              <HanziChrome hanzi="字海" en="" size={13} className="!text-cinnabar" />
            </span>
            . Hover a wing to awaken its courtyard light; press Pin on a route to pin it to the top bar.
          </p>
          <button
            type="button"
            onClick={() => triggerGust(1)}
            className="state-change flex h-8 shrink-0 items-center gap-1.5 rounded-card border border-hairline px-3 text-[12px] font-medium text-ink-2 hover:border-strong hover:text-ink"
            title="Gust 阵风 — send a wind impulse through every living rig (lanterns, bells, bamboo, petals, pond)"
          >
            <Wind size={13} aria-hidden />
            Gust 阵风
          </button>
          <button
            type="button"
            onClick={() =>
              fireCeremony({
                kind: 'preview',
                title: '课业圆满 · Lesson Complete',
                subtitle: 'Procedural ink-wash dragon & silk fireworks ceremony',
              })
            }
            className="state-change flex h-8 shrink-0 items-center gap-1.5 rounded-card border px-3 text-[12px] font-medium"
            style={{ borderColor: 'var(--accent-gold)', background: 'var(--accent-gold-soft)', color: 'var(--accent-gold)' }}
            title="龙腾印证 — preview the procedural Dragon Ceremony celebration"
          >
            <Sparkles size={13} aria-hidden />
            Preview Dragon Ceremony 龙腾印证
          </button>
        </div>
      </div>

      {/* 2×2 kinetic wing grid (NAV_WINGS — single source of truth).
          Each house wakes in sequence (60ms stagger) as the page unrolls.
          V3 renders the 2.5D living dioramas; V2/V1 the landmark elevations. */}
      <div className="atlas-grid grid grid-cols-1 gap-[20px] md:grid-cols-2">
        {NAV_WINGS.map((wing, i) => (
          <Reveal key={wing.id} delay={i * 60}>
            <WingCard
              wing={wing}
              variant={variant}
              badge={badgeFor(wing)}
              due={due}
              pinned={pinned}
              onTogglePin={onTogglePin}
              activeHref={pathname}
              onOpenBridge={openBridgeHere}
            />
          </Reveal>
        ))}
      </div>
    </div>
  );
}
