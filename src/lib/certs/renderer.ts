/**
 * HANZI LAB — Shareable card renderer (expansion §3.2).
 *
 * Deterministic Canvas-2D PNG renderer (no CSS screenshot hacks): exam
 * certificates (1200×675 landscape, 1080×1350 portrait), module mastery cards
 * and weekly effectiveness/stats cards — styled strictly in the Archaic Bronze
 * & Xuan Studio aesthetic. Fonts come from the already-loaded next/font
 * families (Noto Serif SC / Inter / JetBrains Mono) via document.fonts.
 * Every card carries a transparent verification SHA-256 of the underlying
 * attempt JSON, and honest "Self-Proctored Proficiency Assessment" branding —
 * never an official Hanban/CTI diploma.
 */
import type { ExamRunRow } from '../domain/types';

export type CardAspect = 'landscape' | 'portrait';

export const CARD_SIZES: Record<CardAspect, { w: number; h: number }> = {
  landscape: { w: 1200, h: 675 },
  portrait: { w: 1080, h: 1350 },
};

// Xuan Studio palette (matches the design system exactly)
const C = {
  canvas: '#F2EDE4',
  surface: '#FFFFFF',
  hairline: '#E3DFD6',
  strong: '#C9C3B6',
  ink: '#1A1D21',
  ink2: '#575B62',
  ink3: '#878A8F',
  cinnabar: '#B83B32',
  cinnabarSoft: '#F7EAE8',
  jade: '#2F6F5E',
  jadeSoft: '#E7F1EE',
  ochre: '#B57B2E',
  ochreSoft: '#F8F0E2',
  indigo: '#3E5676',
  indigoSoft: '#EAEFF5',
};

export type PrivacyToggles = {
  showName: boolean;
  showBreakdown: boolean;
  showHash: boolean;
};

export type CertificateData = {
  kind: 'exam' | 'module' | 'stats';
  title: string;
  subtitle: string;
  candidateName?: string;
  /** exam: composite score + sections */
  score?: number;
  of?: number;
  sections?: { label: string; pct: number }[];
  /** module: verified words / grammar / checkpoint score */
  module?: { words: number; grammar: number; checkpointPct: number };
  /** stats: effectiveness snapshot */
  stats?: {
    activeHours: number;
    mastered: number;
    dimensions: { label: string; pct: number }[];
    retentionPct: number;
    windowDays: number;
  };
  date: string;
  timedMinutes?: number;
  verificationHash: string;
  integrityBadge?: string;
};

// ---------------------------------------------------------------------------
// Fonts
// ---------------------------------------------------------------------------

async function cssFontFamily(varName: string): Promise<string> {
  if (typeof document === 'undefined') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
}

async function ready() {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await document.fonts.ready;
  }
}

// ---------------------------------------------------------------------------
// Shared drawing helpers
// ---------------------------------------------------------------------------

function hairlineFrame(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // double-hairline woodblock frame: outer 1px + 8px-inset inner line
  ctx.strokeStyle = C.strong;
  ctx.lineWidth = 1;
  ctx.strokeRect(14.5, 14.5, w - 29, h - 29);
  ctx.strokeStyle = C.hairline;
  ctx.strokeRect(22.5, 22.5, w - 45, h - 45);
}

function cornerTicks(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Kuilong right-angle ticks on the focal stage corners
  ctx.strokeStyle = C.cinnabar;
  ctx.lineWidth = 2;
  const L = 26;
  const pts: [number, number, number, number, number, number][] = [
    [40, 40, 40 + L, 40, 40, 40 + L],
    [w - 40, 40, w - 40 - L, 40, w - 40, 40 + L],
    [40, h - 40, 40 + L, h - 40, 40, h - 40 - L],
    [w - 40, h - 40, w - 40 - L, h - 40, w - 40, h - 40 - L],
  ];
  for (const [x, y, x2, , , y2] of pts) {
    ctx.beginPath();
    ctx.moveTo(x2, y);
    ctx.lineTo(x, y);
    ctx.lineTo(x, y2);
    ctx.stroke();
  }
}

function seal(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, fonts: { hanzi: string }) {
  // cinnabar seal mark with 汉
  ctx.fillStyle = C.cinnabar;
  const r = 4;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, r);
  ctx.fill();
  ctx.fillStyle = '#F2EDE4';
  ctx.font = `600 ${Math.round(size * 0.55)}px ${fonts.hanzi}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('汉', x + size / 2, y + size / 2 + 1);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

function sectionBars(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, sections: { label: string; pct: number }[], fonts: { inter: string; mono: string }) {
  const rowH = 40;
  sections.slice(0, 5).forEach((s, i) => {
    const yy = y + i * rowH;
    ctx.fillStyle = C.ink2;
    ctx.font = `600 15px ${fonts.inter}`;
    ctx.fillText(s.label.toUpperCase(), x, yy + 12);
    // bar track
    ctx.fillStyle = C.hairline;
    ctx.fillRect(x + 120, yy + 2, w - 120, 8);
    const filled = Math.max(0, Math.min(100, s.pct));
    ctx.fillStyle = filled >= 85 ? C.jade : filled >= 70 ? C.ochre : C.cinnabar;
    ctx.fillRect(x + 120, yy + 2, ((w - 120) * filled) / 100, 8);
    ctx.fillStyle = C.ink;
    ctx.font = `500 14px ${fonts.mono}`;
    ctx.fillText(`${Math.round(filled)}%`, x + w + 12, yy + 12);
  });
}

// ---------------------------------------------------------------------------
// The renderer
// ---------------------------------------------------------------------------

export async function renderCard(
  data: CertificateData,
  opts: { aspect?: CardAspect; privacy?: PrivacyToggles } = {},
): Promise<HTMLCanvasElement> {
  await ready();
  const aspect = opts.aspect ?? 'landscape';
  const { w, h } = CARD_SIZES[aspect];
  const privacy = { showName: true, showBreakdown: true, showHash: true, ...(opts.privacy ?? {}) };

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D unavailable');

  const inter = await cssFontFamily('--font-inter');
  const mono = await cssFontFamily('--font-jetbrains-mono');
  const hanzi = await cssFontFamily('--font-noto-serif-sc');
  const fonts = {
    inter: inter || 'Inter',
    mono: mono || 'JetBrains Mono',
    hanzi: hanzi || 'Noto Serif SC',
  } as { inter: string; mono: string; hanzi: string };
  const F = (weight: number, px: number, family: string) => `${weight} ${px}px ${family}`;

  // background + frame
  ctx.fillStyle = C.canvas;
  ctx.fillRect(0, 0, w, h);
  hairlineFrame(ctx, w, h);
  cornerTicks(ctx, w, h);

  const pad = 56;

  // header: seal + wordmark
  seal(ctx, pad, 44, 44, fonts);
  ctx.fillStyle = C.ink3;
  ctx.font = F(600, 13, fonts.mono);
  ctx.fillText('H A N Z I   L A B', pad + 60, 66);
  ctx.fillStyle = C.ink2;
  ctx.font = F(400, 11, fonts.inter);
  ctx.fillText('SELF-PROCTORED PROFICIENCY ASSESSMENT', pad + 60, 84);

  // title
  ctx.fillStyle = C.ink;
  ctx.font = F(600, 34, fonts.inter);
  ctx.fillText(data.title.slice(0, 42), pad, 150);
  ctx.fillStyle = C.ink2;
  ctx.font = F(400, 16, fonts.inter);
  ctx.fillText(data.subtitle.slice(0, 72), pad, 182);

  // big score / headline stat
  let headlineY = 260;
  if (data.kind === 'exam' && data.score !== undefined) {
    ctx.fillStyle = C.jadeSoft;
    ctx.fillRect(pad, headlineY - 64, 340, 130);
    ctx.strokeStyle = C.hairline;
    ctx.strokeRect(pad, headlineY - 64, 340, 130);
    ctx.fillStyle = C.jade;
    ctx.font = F(600, 62, fonts.inter);
    ctx.fillText(`${data.score}`, pad + 24, headlineY + 26);
    ctx.fillStyle = C.ink3;
    ctx.font = F(500, 22, fonts.inter);
    ctx.fillText(`/ ${data.of ?? 100}`, pad + 24 + ctx.measureText(`${data.score}`).width + 84, headlineY + 26);
    ctx.fillStyle = C.ink2;
    ctx.font = F(400, 13, fonts.inter);
    ctx.fillText('COMPOSITE SCORE', pad + 24, headlineY + 48);

    if (privacy.showBreakdown && data.sections?.length) {
      sectionBars(ctx, pad + 400, headlineY - 44, Math.min(420, w - pad - 400 - 200), data.sections, fonts);
    }
  } else if (data.kind === 'module' && data.module) {
    const stats = [
      `${data.module.words} verified words`,
      `${data.module.grammar} grammar patterns`,
      `${data.module.checkpointPct}% checkpoint score`,
    ];
    stats.forEach((s, i) => {
      ctx.fillStyle = i === 2 ? C.jade : C.ink;
      ctx.font = F(600, 26, fonts.inter);
      ctx.fillText(s, pad, headlineY - 10 + i * 52);
    });
    headlineY += 140;
  } else if (data.kind === 'stats' && data.stats) {
    const stats = [
      `${data.stats.activeHours.toFixed(1)} active study hours (${data.stats.windowDays}d)`,
      `${data.stats.mastered} verified mastered`,
      `${data.stats.retentionPct}% review retention`,
    ];
    stats.forEach((s, i) => {
      ctx.fillStyle = C.ink;
      ctx.font = F(600, 26, fonts.inter);
      ctx.fillText(s, pad, headlineY - 10 + i * 52);
    });
    // dimension bars
    if (privacy.showBreakdown && data.stats.dimensions?.length) {
      sectionBars(ctx, pad + 420, headlineY - 44, Math.min(380, w - pad - 420 - 160), data.stats.dimensions, fonts);
    }
    headlineY += 140;
  }

  // candidate + date
  if (privacy.showName && data.candidateName) {
    ctx.fillStyle = C.ink2;
    ctx.font = F(400, 14, fonts.inter);
    ctx.fillText(`Candidate — ${data.candidateName.slice(0, 40)}`, pad, h - 148);
  }
  ctx.fillStyle = C.ink3;
  ctx.font = F(400, 13, fonts.inter);
  ctx.fillText(data.date, pad, h - 126);

  // integrity badge chips
  const badge = data.integrityBadge ?? 'Self-Proctored · Timed · Novel AI-Compiled Items · Dictionary Locked';
  ctx.fillStyle = C.cinnabarSoft;
  ctx.fillRect(pad, h - 108, Math.min(560, w - 2 * pad), 34);
  ctx.fillStyle = C.cinnabar;
  ctx.font = F(600, 12.5, fonts.inter);
  ctx.fillText(badge.slice(0, 78), pad + 12, h - 86);

  // verification hash footer
  if (privacy.showHash) {
    ctx.fillStyle = C.ink3;
    ctx.font = F(500, 12, fonts.mono);
    ctx.fillText(`#${data.verificationHash.slice(0, 12).toUpperCase()}`, pad, h - 52);
    ctx.font = F(400, 11, fonts.inter);
    ctx.fillText('SHA-256 verification of the attempt record — verify in HANZI LAB → Progress → AI Action History', pad, h - 34);
  }

  return canvas;
}

/** PNG data URL export (offline, no network). */
export async function exportCardPng(
  data: CertificateData,
  opts: { aspect?: CardAspect; privacy?: PrivacyToggles } = {},
): Promise<string> {
  const canvas = await renderCard(data, opts);
  return canvas.toDataURL('image/png');
}

/** Trigger a .png download. */
export async function downloadCardPng(
  data: CertificateData,
  filename: string,
  opts: { aspect?: CardAspect; privacy?: PrivacyToggles } = {},
): Promise<void> {
  const url = await exportCardPng(data, opts);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.png') ? filename : `${filename}.png`;
  a.click();
}

// ---------------------------------------------------------------------------
// Verification hash (SHA-256 of the completed attempt JSON)
// ---------------------------------------------------------------------------

export async function verificationHashOf(run: ExamRunRow): Promise<string> {
  const canonical = JSON.stringify({
    id: run.id,
    title: run.title,
    blueprint: run.blueprint,
    hskTrack: run.hskTrack,
    level: run.level,
    items: run.items.map((i) => ({ id: i.id, kind: i.kind, answer: i.answer, response: i.response ?? null, correct: i.correct ?? null })),
    integrity: run.integrity,
    score: run.score,
    of: run.of,
    completedAt: run.completedAt,
  });
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Compose the certificate payload from a completed exam run. */
export function certificateFromRun(run: ExamRunRow, hash: string): CertificateData {
  const bySection: Record<string, { c: number; n: number }> = {};
  for (const i of run.items) {
    bySection[i.section] ??= { c: 0, n: 0 };
    bySection[i.section].n += 1;
    if (i.correct) bySection[i.section].c += 1;
  }
  const trackLabel = run.hskTrack === '2' ? 'HSK 2.0' : run.hskTrack === '3' ? 'HSK 3.0' : 'HSK 2026';
  return {
    kind: 'exam',
    title: run.title.slice(0, 60),
    subtitle: `${trackLabel} Level ${run.level} · Dynamic Benchmark · HANZI LAB`,
    score: run.score ?? 0,
    of: run.of ?? run.items.length,
    sections: Object.entries(bySection).map(([label, s]) => ({ label, pct: (s.c / Math.max(1, s.n)) * 100 })),
    date: new Date(run.completedAt ?? run.createdAt).toISOString().slice(0, 10),
    timedMinutes: run.timeLimitMinutes,
    verificationHash: hash,
    integrityBadge: `Self-Proctored · Timed ${run.timeLimitMinutes}m · Novel AI-Compiled Items · Dictionary Locked · ${run.integrity.tabSwitches} tab switches`,
  };
}
