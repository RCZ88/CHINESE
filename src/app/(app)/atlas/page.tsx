'use client';

/**
 * /atlas — 书院行图 · the V2 Courtyard Atlas (Tier 1 Atmospheric).
 *
 * The pan-Chinese navigation home, rebuilt on NAV_WINGS: a 2×2 grid of
 * kinetic wing cards (北京四合院 / 苏州亭园 / 徽州马头墙 / 西安阁楼), each
 * rendering its <WingLandmark /> micro-animation stage, a bilingual wing
 * header, a live badge, and every route as a hover-translating link row.
 * Houses represent categories; always-visible links inside represent pages.
 * Hover any Chinese title for the scholar popover; click pinyin or a hanzi
 * to inspect it in the Dictionary Lab (字海).
 */

import * as React from 'react';
import Link from 'next/link';
import { Sparkles } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { useDueBadge } from '@/components/shell/dueBadge';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { useAIBridgeAction } from '@/components/shell/AppShell';
import { WingLandmark } from '@/components/chrome/WingLandmarks';
import { NAV_WINGS, wingRouteList, type NavWing, type WingTone } from '@/lib/nav/wings';
import { fireCeremony } from '@/lib/motion/ceremony';

type BadgeTone = 'cinnabar' | 'gold' | 'jade' | 'ochre' | 'indigo' | 'plum' | 'muted';

const BADGE_STYLE: Record<BadgeTone, React.CSSProperties> = {
  cinnabar: { color: 'var(--accent-cinnabar)', background: 'var(--accent-cinnabar-soft)' },
  gold: { color: 'var(--accent-gold)', background: 'var(--accent-gold-soft)' },
  jade: { color: 'var(--accent-jade)', background: 'var(--accent-jade-soft)' },
  ochre: { color: 'var(--accent-ochre)', background: 'var(--accent-ochre-soft)' },
  indigo: { color: 'var(--accent-indigo)', background: 'var(--accent-indigo-soft)' },
  plum: { color: 'var(--accent-plum)', background: 'var(--accent-plum-soft)' },
  muted: { color: 'var(--text-muted)', border: '1px solid var(--border-hairline)' },
};

const TONE_BADGE: Record<WingTone, BadgeTone> = {
  cinnabar: 'cinnabar',
  jade: 'jade',
  ochre: 'ochre',
  indigo: 'indigo',
};

function WingBadge({ text, tone }: { text: string; tone: BadgeTone }) {
  return (
    <span className="arch-badge" style={{ right: 12, ...BADGE_STYLE[tone] }}>
      {text}
    </span>
  );
}

/** One kinetic wing card: landmark stage + bilingual header + route rows. */
function WingCard({
  wing,
  badge,
  due,
  onOpenBridge,
}: {
  wing: NavWing;
  badge: string;
  due: number;
  onOpenBridge: () => void;
}) {
  const firstPath = wing.routes.find((r) => r.path)?.path ?? '/';
  return (
    <article className="wing-card">
      <div className="wing-visual">
        <div className="mb-1 flex items-center justify-between">
          <span className="font-mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
            {wing.city}
          </span>
          <WingBadge text={badge} tone={TONE_BADGE[wing.tone]} />
        </div>
        <div className="wing-svg-wrap">
          <WingLandmark kind={wing.landmark} />
        </div>
        <div className="mt-1 flex items-baseline justify-between gap-3">
          <Link href={firstPath} className="no-underline" title={`${wing.zh} · ${wing.en}`}>
            <HanziChrome hanzi={wing.zh} en={wing.en} size={19} />
          </Link>
          <Link
            href={firstPath}
            className="font-mono no-underline state-change"
            style={{ fontSize: 10, color: 'var(--accent-gold)' }}
            title={`Enter ${wing.en}`}
          >
            Enter Wing →
          </Link>
        </div>
      </div>
      <div className="wing-links">
        {wing.routes.map((route) =>
          route.drawerAction === 'bridge' ? (
            <button key={route.en} type="button" className="wing-link-row state-change" onClick={onOpenBridge}>
              <span className="flex items-center gap-2.5">
                <HanziChrome hanzi={route.zh} en={route.en} size={14} />
              </span>
              <span className="flex items-center gap-2">
                <Sparkles size={12} style={{ color: 'var(--accent-gold)' }} aria-hidden />
                <span aria-hidden style={{ color: 'var(--accent-gold)' }}>
                  ›
                </span>
              </span>
            </button>
          ) : (
            <Link key={route.path} href={route.path as string} className="wing-link-row no-underline" title={route.en}>
              <span className="flex items-center gap-2.5">
                <HanziChrome hanzi={route.zh} en={route.en} size={14} />
              </span>
              <span className="flex items-center gap-2">
                {route.path === '/review' && due > 0 ? (
                  <span
                    className="font-mono"
                    style={{ fontSize: 9.5, color: 'var(--accent-cinnabar)', background: 'var(--accent-cinnabar-soft)', padding: '2px 6px', borderRadius: 2 }}
                  >
                    {due}
                  </span>
                ) : null}
                <span aria-hidden style={{ color: 'var(--accent-gold)' }}>
                  ›
                </span>
              </span>
            </Link>
          ),
        )}
      </div>
    </article>
  );
}

function SecondaryHallLink({ href, zh, en, badge }: { href: string; zh: string; en: string; badge?: string }) {
  return (
    <Link
      href={href}
      className="flex items-center gap-2 rounded-card px-1.5 py-1 text-ink-2 state-change hover:bg-subtle hover:text-ink no-underline"
      title={en}
    >
      <HanziChrome hanzi={zh} en={badge ? `${en} (${badge})` : en} size={14} />
    </Link>
  );
}

export default function AtlasPage() {
  const due = useDueBadge();
  const staged = useLiveQuery(() => db.stagedChangesets.where('status').equals('pending').count(), [], 0) ?? 0;
  const dictCount = useLiveQuery(() => db.dictionaryWords.count(), [], 0) ?? 0;
  const examRuns = useLiveQuery(() => db.examRuns.count(), [], 0) ?? 0;
  const { openBridge } = useAIBridgeAction();

  const dictBadge = dictCount > 0 ? `${(dictCount / 1000).toFixed(0)}K WORDS` : 'DICTIONARY';
  const badgeFor = (wing: NavWing): { text: string; tone: BadgeTone } => {
    switch (wing.id) {
      case 'daily':
        return { text: due > 0 ? `${due} DUE` : 'IN BALANCE', tone: due > 0 ? 'cinnabar' : 'gold' };
      case 'study':
        return { text: dictBadge, tone: 'jade' };
      case 'practice':
        return { text: examRuns > 0 ? `${examRuns} EXAMS` : 'STUDIO', tone: 'ochre' };
      default:
        return { text: staged > 0 ? `${staged} AI STAGED` : 'BRIDGE CLEAR', tone: 'indigo' };
    }
  };

  const openBridgeHere = () => openBridge('autonomous-bundle', 'Open the AI Bridge relay drawer');

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-7 px-4 py-8 sm:px-7 lg:px-7 lg:py-8">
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
            . Hover a wing to awaken its courtyard light.
          </p>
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

      {/* 2×2 kinetic wing grid (NAV_WINGS — single source of truth) */}
      <div className="atlas-grid grid grid-cols-1 gap-[20px] md:grid-cols-2">
        {NAV_WINGS.map((wing) => {
          const badge = badgeFor(wing);
          return <WingCard key={wing.id} wing={wing} badge={badge.text} due={due} onOpenBridge={openBridgeHere} />;
        })}
      </div>

      {/* Secondary Architectural Directory Strip (all wings, flattened) */}
      <div
        className="sheet flex flex-wrap items-center justify-between gap-3.5 rounded-card border border-hairline px-5 py-3.5"
        style={{ background: 'var(--bg-sheet)' }}
      >
        <span className="font-mono" style={{ fontSize: 10, letterSpacing: '0.14em', color: 'var(--text-muted)' }}>
          SECONDARY HALLS · 偏殿
        </span>
        <div className="flex flex-wrap items-center gap-5">
          {wingRouteList().map(({ route }) => (
            <SecondaryHallLink
              key={route.path}
              href={route.path as string}
              zh={route.zh}
              en={route.en}
              badge={route.path === '/review' && due > 0 ? String(due) : undefined}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
