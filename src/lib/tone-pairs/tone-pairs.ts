/**
 * HANZI LAB — 20-Tone-Pair Matrix Trainer + tone confusion matrix (patch §1.2).
 *
 * All 20 Mandarin two-syllable tone combinations (1-1 … 4-4) plus neutral tone
 * and 一 / 不 / 3-3 sandhi drills. Drill words are REAL dictionary words whose
 * citation tone sequence matches the pair, ranked by frequency. Every
 * observation is recorded into a persisted confusion matrix inside the learner
 * model (which tone pairs you actually mishear / misidentify).
 */
import { ulid } from 'ulid';
import { db, getMeta, setMeta } from '../db/db';
import { ensureIndex } from '../dictionary/dictionary';
import { numberedToMarked } from '../pinyin/pinyin';
import { logEvents } from '../events/events';
import { recordAudit } from '../audit/audit';
import type { ToneConfusionMatrix, ToneDrill, TonePair } from '../domain/types';
import type { AttemptRow } from '../domain/types';

/** All 20 tone pairs, row = first syllable tone, column = second. */
export const TONE_PAIRS: TonePair[] = ([] as TonePair[]).concat(
  ...([1, 2, 3, 4] as const).map((a) => ([1, 2, 3, 4] as const).map((b) => `${a}-${b}` as TonePair)),
);

export const SANDHI_DRILLS = [
  { label: '一 sandhi (yī → yí/yì)', kind: 'sandhi-yi' as const },
  { label: '不 sandhi (bù → bú)', kind: 'sandhi-bu' as const },
  { label: '3-3 sandhi (two third tones)', kind: 'sandhi-33' as const },
  { label: 'Neutral tone (轻声)', kind: 'neutral' as const },
];

export type DrillWord = { word: string; pinyin: string; en: string; tones: number[] };

function tonesOfPinyin(p: string): number[] {
  return p.split(/\s+/).map((s) => Number(s.match(/(\d)$/)?.[1] ?? 5));
}

/** Real dictionary words whose tone sequence matches a pair (1-1 … 4-4). */
export async function wordsForPair(pair: TonePair, limit = 6): Promise<DrillWord[]> {
  await ensureIndex();
  const [a, b] = pair.split('-').map(Number);
  const words = await db.dictionaryWords.toArray();
  const matched: (DrillWord & { freq: number; hsk: number })[] = [];
  for (const w of words) {
    if (matched.length >= limit * 8) break;
    if (w.s.length !== 2) continue;
    const r = w.r[0];
    if (!r) continue;
    const tones = tonesOfPinyin(r.p);
    if (tones.length !== 2 || tones[0] !== a || tones[1] !== b) continue;
    matched.push({
      word: w.s,
      pinyin: numberedToMarked(r.p),
      en: r.d[0] ?? '',
      tones,
      freq: w.f ?? 0,
      hsk: w.h ?? r.h ?? 9,
    });
  }
  return matched
    .sort((x, y) => y.freq - x.freq || x.hsk - y.hsk)
    .slice(0, limit)
    .map(({ freq: _freq, hsk: _hsk, ...rest }) => rest);
}

/** Words containing 一 / 不 before tone 4 / two third tones — sandhi drills. */
export async function wordsForSandhi(kind: 'sandhi-yi' | 'sandhi-bu' | 'sandhi-33' | 'neutral', limit = 6): Promise<DrillWord[]> {
  await ensureIndex();
  const words = await db.dictionaryWords.toArray();
  const matched: (DrillWord & { freq: number; hsk: number })[] = [];
  for (const w of words) {
    if (matched.length >= limit * 8) break;
    if (w.s.length !== 2) continue;
    const r = w.r[0];
    if (!r) continue;
    const tones = tonesOfPinyin(r.p);
    let match = false;
    if (kind === 'sandhi-yi') match = w.s.includes('一');
    else if (kind === 'sandhi-bu') match = w.s.includes('不') && tones[1] === 4;
    else if (kind === 'sandhi-33') match = tones.length === 2 && tones[0] === 3 && tones[1] === 3;
    else if (kind === 'neutral') match = tones.length === 2 && (tones[1] === 5 || tones[0] === 5);
    if (!match) continue;
    matched.push({ word: w.s, pinyin: numberedToMarked(r.p), en: r.d[0] ?? '', tones, freq: w.f ?? 0, hsk: w.h ?? r.h ?? 9 });
  }
  return matched
    .sort((x, y) => y.freq - x.freq || x.hsk - y.hsk)
    .slice(0, limit)
    .map(({ freq: _freq, hsk: _hsk, ...rest }) => rest);
}

export async function drillFor(kind: 'pair' | 'sandhi-yi' | 'sandhi-bu' | 'sandhi-33' | 'neutral', label: string): Promise<ToneDrill> {
  const words = kind === 'pair' ? await wordsForPair(label as TonePair) : await wordsForSandhi(kind);
  return { kind, label, words };
}

// ---------------------------------------------------------------------------
// Confusion matrix (persisted in the learner model, key "toneConfusion")
// ---------------------------------------------------------------------------

export async function getToneConfusion(): Promise<ToneConfusionMatrix> {
  return (await getMeta<ToneConfusionMatrix>('toneConfusion')) ?? {};
}

/**
 * Record one observation: the learner identified/produced `heard` where the
 * actual tone was `actual`. Persists the matrix, writes an attempt row
 * (dimension "tones") and appends a ToneDrillObserved event.
 */
export async function recordToneObservation(
  heard: number,
  actual: number,
  pair: string,
): Promise<ToneConfusionMatrix> {
  const m = await getToneConfusion();
  m[heard] ??= {};
  m[heard][actual] = (m[heard][actual] ?? 0) + 1;
  await setMeta('toneConfusion', m);

  const attempt: AttemptRow = {
    id: ulid(),
    ts: Date.now(),
    dimension: 'tones',
    kind: 'tone-drill',
    correct: heard === actual,
    response: String(heard),
    expected: String(actual),
  };
  await db.attempts.put(attempt);
  await logEvents({ type: 'ToneDrillObserved', pair, heardTone: heard, actualTone: actual });
  if (heard !== actual) {
    await recordAudit({
      actor: 'user',
      category: 'review',
      action: 'tone-confusion',
      subject: `tones:${pair}`,
      detail: `Heard tone ${heard}, actual tone ${actual} (${pair})`,
    });
  }
  return m;
}

/** Most-confused (heard, actual) pairs — the heatmap hot cells. */
export async function worstConfusions(n = 6): Promise<{ heard: number; actual: number; count: number }[]> {
  const m = await getToneConfusion();
  const cells: { heard: number; actual: number; count: number }[] = [];
  for (const [heard, row] of Object.entries(m)) {
    for (const [actual, count] of Object.entries(row)) {
      if (Number(heard) !== Number(actual)) {
        cells.push({ heard: Number(heard), actual: Number(actual), count });
      }
    }
  }
  return cells.sort((a, b) => b.count - a.count).slice(0, n);
}

/** Matrix total observations (for the "n observations" caption). */
export async function confusionTotal(): Promise<number> {
  const m = await getToneConfusion();
  let total = 0;
  for (const row of Object.values(m)) for (const c of Object.values(row)) total += c;
  return total;
}
