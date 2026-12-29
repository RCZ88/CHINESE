'use client';

/**
 * /atlas — Architectural Atlas (行图) · Tier 1 Atmospheric Showcase.
 *
 * The pan-Chinese navigation home: six bespoke regional architectural
 * elevations (九州筑境), each a monument card that deep-links into one of
 * the academy's halls. Every plaque is a living <HanziChrome /> — hover to
 * reveal the scholar popover, click pinyin or any constituent hanzi to
 * inspect it in the Dictionary Lab (字海).
 *
 * Region → hall mapping (from the v5.5 masterplan):
 *   北京 · 太和书院   → Dashboard   书院总览
 *   苏州 · 园林水榭   → Network     经络课图
 *   厦门 · 闽南古厝   → Dictionary  字海
 *   徽州 · 马头墙斋   → Handwriting 书法台 (& Reader 阅卷)
 *   西安 · 雁塔演武   → Practice    演练 (& Exams 考场)
 *   重庆 · 吊脚吟阁   → Speaking    音律 (& AI Tutor 问师)
 */

import * as React from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { useDueBadge } from '@/components/shell/dueBadge';
import { HanziChrome } from '@/components/ui/HanziChrome';
import {
  BeijingHall,
  SuzhouGarden,
  XiamenResidence,
  HuizhouGables,
  XianPagoda,
  ChongqingStilthouse,
} from '@/components/art/monuments';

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

function MonumentCard({
  region,
  badge,
  badgeTone = 'muted',
  monument,
  titleHanzi,
  titleEn,
  plaque,
  href,
}: {
  region: string;
  badge?: string;
  badgeTone?: BadgeTone;
  monument: React.ReactNode;
  titleHanzi: string;
  titleEn: string;
  plaque: string;
  href: string;
}) {
  return (
    <Link href={href} className="monument-card state-change no-underline">
      <div className="monument-stage">
        <span className="arch-tag" style={{ left: 12 }}>{region}</span>
        {badge && (
          <span className="arch-badge" style={{ right: 12, ...BADGE_STYLE[badgeTone] }}>
            {badge}
          </span>
        )}
        {monument}
      </div>
      <div style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <HanziChrome hanzi={titleHanzi} en={titleEn} size={17} />
        <span className="font-mono" style={{ fontSize: 10, color: 'var(--text-muted)' }}>
          {plaque}
        </span>
      </div>
    </Link>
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

  const dictBadge = dictCount > 0 ? `${(dictCount / 1000).toFixed(0)}K WORDS` : 'DICTIONARY';

  return (
    <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-7 px-4 py-8 sm:px-7 lg:px-7 lg:py-8">
      {/* Editorial Atlas Masthead */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-hairline pb-5">
        <div>
          <div
            className="font-mono"
            style={{ fontSize: 10, letterSpacing: '0.16em', color: 'var(--accent-gold)', marginBottom: 8 }}
          >
            PAN-CHINESE ARCHITECTURAL HERITAGE · 九州筑境
          </div>
          <HanziChrome hanzi="行图" en="Architectural Atlas Navigation" size={28} />
        </div>
        <p
          className="m-0 max-w-[440px] text-[12.5px] leading-relaxed"
          style={{ color: 'var(--text-secondary)' }}
        >
          Hover any Chinese title, regional plaque, or directory hall to reveal its literal character
          breakdown. Click any <strong>pinyin</strong> or <strong>hanzi</strong> to inspect it immediately in{' '}
          <span className="inline-flex">
            <HanziChrome hanzi="字海" en="" size={13} className="!text-cinnabar" />
          </span>
          .
        </p>
      </div>

      {/* 6 Bespoke Regional Architectural Monuments Grid */}
      <div className="atlas-grid grid grid-cols-1 gap-[22px] md:grid-cols-2 lg:grid-cols-3">
        <MonumentCard
          region="北京 · BEIJING"
          badge={due > 0 ? `${due} DUE` : 'IN BALANCE'}
          badgeTone="cinnabar"
          monument={<BeijingHall />}
          titleHanzi="书院总览"
          titleEn="Dashboard · Imperial Hall"
          plaque="太和书院"
          href="/"
        />
        <MonumentCard
          region="苏州 · SUZHOU"
          badge={staged > 0 ? `${staged} AI STAGED` : 'GARDEN'}
          badgeTone="gold"
          monument={<SuzhouGarden />}
          titleHanzi="经络课图"
          titleEn="Lesson Network · Garden"
          plaque="园林水榭"
          href="/learn"
        />
        <MonumentCard
          region="厦门 · XIAMEN"
          badge={dictBadge}
          badgeTone="jade"
          monument={<XiamenResidence />}
          titleHanzi="字海"
          titleEn="Dictionary · Minnan Hall"
          plaque="闽南古厝"
          href="/dictionary"
        />
        <MonumentCard
          region="徽州 · HUIZHOU"
          badge="TIER 3 FOCUS"
          badgeTone="muted"
          monument={<HuizhouGables />}
          titleHanzi="书法台"
          titleEn="Handwriting & Reader"
          plaque="马头墙斋"
          href="/handwriting"
        />
        <MonumentCard
          region="西安 · XI'AN"
          badge="9 DRILLS"
          badgeTone="ochre"
          monument={<XianPagoda />}
          titleHanzi="演练"
          titleEn="Practice & Exams"
          plaque="雁塔演武"
          href="/practice"
        />
        <MonumentCard
          region="重庆 · CHONGQING"
          badge="AI TUTOR"
          badgeTone="plum"
          monument={<ChongqingStilthouse />}
          titleHanzi="音律"
          titleEn="Speaking & Tutor"
          plaque="吊脚吟阁"
          href="/speaking"
        />
      </div>

      {/* Secondary Architectural Directory Strip */}
      <div
        className="sheet flex flex-wrap items-center justify-between gap-3.5 rounded-card border border-hairline px-5 py-3.5"
        style={{ background: 'var(--bg-sheet)' }}
      >
        <span className="font-mono" style={{ fontSize: 10, letterSpacing: '0.14em', color: 'var(--text-muted)' }}>
          SECONDARY HALLS · 偏殿
        </span>
        <div className="flex flex-wrap items-center gap-5">
          <SecondaryHallLink href="/review" zh="温故" en="Review" badge={due > 0 ? String(due) : undefined} />
          <SecondaryHallLink href="/reader" zh="阅卷" en="Reader" />
          <SecondaryHallLink href="/notes" zh="藏书阁" en="Notes" />
          <SecondaryHallLink href="/practice" zh="演练" en="Practice Drills" />
          <SecondaryHallLink href="/tutor" zh="问师" en="AI Tutor" />
          <SecondaryHallLink href="/handwriting/ocr" zh="拓印" en="Photo OCR" />
          <SecondaryHallLink href="/exams" zh="考场" en="Exams" />
          <SecondaryHallLink href="/progress" zh="考工记" en="Progress" />
          <SecondaryHallLink href="/context" zh="语境库" en="Context" />
          <Link
            href="/settings"
            className="flex items-center gap-2 rounded-card px-1.5 py-1 text-ink-2 state-change hover:bg-subtle hover:text-ink no-underline"
            title="Settings · Licenses"
          >
            <HanziChrome hanzi="工坊" en="Settings" size={14} />
          </Link>
        </div>
      </div>
    </div>
  );
}
