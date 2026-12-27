/**
 * HANZI LAB — Learning Effectiveness & Study ROI engine (expansion §5).
 *
 * Rejects "streak/minutes = progress" vanity metrics. Tracks TRUE active focus
 * seconds per modality with page-visibility + idle-timeout heartbeats, rolls up
 * a multi-variable daily vector (DailyStudyMetric), and derives transparent,
 * non-linear insights (memory ROI, diminishing returns, modality balance) from
 * the learner's own history. All math is explainable — no black box.
 */
import { db, getMeta, setMeta } from '../db/db';
import { logEvents } from '../events/events';
import { ulid } from 'ulid';
import type { ReviewCardRow } from '../domain/types';

export type StudyModality = 'review' | 'reader' | 'lesson' | 'handwriting' | 'speaking' | 'exam';

const IDLE_TIMEOUT_MS = 60_000;
const HEARTBEAT_MS = 5_000;

// ---------------------------------------------------------------------------
// Active focus tracking (client singleton; call from AppShell/page mounts)
// ---------------------------------------------------------------------------

type TrackerState = {
  modality: StudyModality;
  startedAt: number;
  activeMs: number;
  lastInteraction: number;
  timer: ReturnType<typeof setInterval> | null;
};

let tracker: TrackerState | null = null;

function now() {
  return Date.now();
}

/** Events that count as interaction (heartbeat reset). */
export function markActivity(): void {
  if (tracker) tracker.lastInteraction = now();
}

export function isActive(): boolean {
  return tracker !== null;
}

export function activeModality(): StudyModality | null {
  return tracker?.modality ?? null;
}

/** Begin (or switch) active-focus tracking for a modality; flushes any prior. */
export async function startStudy(modality: StudyModality): Promise<void> {
  if (tracker?.modality === modality) return;
  await stopStudy();
  tracker = {
    modality,
    startedAt: now(),
    activeMs: 0,
    lastInteraction: now(),
    timer: setInterval(() => {
      if (!tracker) return;
      const since = now() - tracker.lastInteraction;
      if (since <= IDLE_TIMEOUT_MS && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
        tracker.activeMs += HEARTBEAT_MS;
      }
    }, HEARTBEAT_MS),
  };
}

/** Flush the current focus window into the daily ledger. */
export async function stopStudy(): Promise<number> {
  if (!tracker) return 0;
  const { modality, activeMs } = tracker;
  if (tracker.timer) clearInterval(tracker.timer);
  tracker = null;
  if (activeMs >= HEARTBEAT_MS) {
    await addActiveTime(modality, activeMs);
  }
  return activeMs;
}

async function dayKey(d = new Date()): Promise<string> {
  return d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Daily rollups (DailyStudyMetric)
// ---------------------------------------------------------------------------

export type DailyStudyMetric = {
  day: string; // YYYY-MM-DD
  activeMinutesByModality: Partial<Record<StudyModality, number>>;
  /** input (reader/listening) vs. active recall/output (review/lesson/speaking/handwriting/exam) minutes */
  inputMinutes: number;
  outputMinutes: number;
  /** attempts today (from db.attempts) */
  attempts: number;
  correct: number;
  /** net positive FSRS stability delta across reviewed cards (days) */
  netStabilityGainDays: number;
  /** entities promoted via graded evidence (not passive imports) */
  verifiedPromotions: number;
  /** new items introduced today (cards created) */
  newItems: number;
  /** due reviews cleared today */
  dueCleared: number;
  /** accuracy buckets in 5-minute session intervals */
  fatigueBuckets: { bucket: '0-5m' | '5-10m' | '10-15m' | '15-20m' | '20-30m' | '30m+'; attempts: number; correct: number }[];
};

const METRICS_KEY = 'dailyStudyMetrics';

async function loadMetrics(): Promise<Record<string, DailyStudyMetric>> {
  return (await getMeta<Record<string, DailyStudyMetric>>(METRICS_KEY)) ?? {};
}

async function saveMetrics(m: Record<string, DailyStudyMetric>): Promise<void> {
  await setMeta(METRICS_KEY, m);
}

async function todayMetric(m: Record<string, DailyStudyMetric>): Promise<DailyStudyMetric> {
  const key = await dayKey();
  let t = m[key];
  if (!t) {
    t = {
      day: key,
      activeMinutesByModality: {},
      inputMinutes: 0,
      outputMinutes: 0,
      attempts: 0,
      correct: 0,
      netStabilityGainDays: 0,
      verifiedPromotions: 0,
      newItems: 0,
      dueCleared: 0,
      fatigueBuckets: [],
    };
    m[key] = t;
  }
  return t;
}

/** Accumulate active time into today's rollup (called by stopStudy flush). */
async function addActiveTime(modality: StudyModality, ms: number): Promise<void> {
  const m = await loadMetrics();
  const t = await todayMetric(m);
  const minutes = ms / 60000;
  t.activeMinutesByModality[modality] = (t.activeMinutesByModality[modality] ?? 0) + minutes;
  if (modality === 'reader') {
    t.inputMinutes += minutes;
  } else {
    t.outputMinutes += minutes;
  }
  await saveMetrics(m);
}

/** Record a graded attempt's accuracy into today's vector (call from rateCard/exercises). */
export async function recordAttemptOutcome(correct: boolean, stabilityDeltaDays = 0): Promise<void> {
  const m = await loadMetrics();
  const t = await todayMetric(m);
  t.attempts += 1;
  if (correct) t.correct += 1;
  if (stabilityDeltaDays > 0) {
    t.netStabilityGainDays += stabilityDeltaDays;
    t.dueCleared += 1;
  }
  // fatigue bucket by minutes-of-activity so far today (approx: total active minutes)
  const totalMin = Object.values(t.activeMinutesByModality).reduce((a, b) => a + (b ?? 0), 0);
  const bucket = bucketOf(totalMin);
  let fb = t.fatigueBuckets.find((b) => b.bucket === bucket);
  if (!fb) {
    fb = { bucket, attempts: 0, correct: 0 };
    t.fatigueBuckets.push(fb);
  }
  fb.attempts += 1;
  if (correct) fb.correct += 1;
  await saveMetrics(m);
}

/** A verified promotion happened (learner-model climb via graded evidence). */
export async function recordVerifiedPromotion(): Promise<void> {
  const m = await loadMetrics();
  const t = await todayMetric(m);
  t.verifiedPromotions += 1;
  await saveMetrics(m);
}

/** A new item/card was introduced today. */
export async function recordNewItem(): Promise<void> {
  const m = await loadMetrics();
  const t = await todayMetric(m);
  t.newItems += 1;
  await saveMetrics(m);
}

function bucketOf(minutes: number): DailyStudyMetric['fatigueBuckets'][number]['bucket'] {
  if (minutes < 5) return '0-5m';
  if (minutes < 10) return '5-10m';
  if (minutes < 15) return '10-15m';
  if (minutes < 20) return '15-20m';
  if (minutes < 30) return '20-30m';
  return '30m+';
}

// ---------------------------------------------------------------------------
// Derived metrics + non-linear insights
// ---------------------------------------------------------------------------

export type EffectivenessSnapshot = {
  last14: DailyStudyMetric[];
  last30: DailyStudyMetric[];
  activeMinutes30: number;
  inputOutputRatio: { inputPct: number; outputPct: number };
  /** stability days gained per 15 active minutes (memory ROI) */
  memoryRoiDaysPer15: number;
  /** ROI change vs the prior 30-day window */
  memoryRoiDelta: number;
  weightedAccuracy: number;
  netStabilityGainDays: number;
  cognitiveLoad: { newItems: number; dueCleared: number; ratio: 'low' | 'optimal' | 'high' };
  /** diminishing-returns observation, transparent math */
  diminishingReturns: string | null;
  /** modality imbalance note, if any */
  modalityBalance: string | null;
  optimalWindow: string | null;
};

export async function effectivenessSnapshot(windowDays = 30): Promise<EffectivenessSnapshot> {
  const m = await loadMetrics();
  const days = Object.values(m).sort((a, b) => (a.day < b.day ? 1 : -1));
  const cut = (n: number) => days.slice(0, n);
  const last30 = cut(windowDays);
  const last14 = cut(14);
  const prior30 = days.slice(windowDays, windowDays * 2);

  const activeMinutes = (ms: DailyStudyMetric[]) => ms.reduce((a, d) => a + Object.values(d.activeMinutesByModality).reduce((x, y) => x + (y ?? 0), 0), 0);
  const stab = (ms: DailyStudyMetric[]) => ms.reduce((a, d) => a + d.netStabilityGainDays, 0);
  const att = (ms: DailyStudyMetric[]) => ms.reduce((a, d) => a + d.attempts, 0);
  const cor = (ms: DailyStudyMetric[]) => ms.reduce((a, d) => a + d.correct, 0);

  const inputMin = last30.reduce((a, d) => a + d.inputMinutes, 0);
  const outputMin = last30.reduce((a, d) => a + d.outputMinutes, 0);
  const totalMin = inputMin + outputMin;
  const min30 = Math.max(activeMinutes(last30), 1);
  const minPrior = Math.max(activeMinutes(prior30), 1);

  const roi = (stability: number, minutes: number) => (minutes > 0 ? (stability / minutes) * 15 : 0);
  const memoryRoi = roi(stab(last30), min30);
  const memoryRoiPrior = roi(stab(prior30), minPrior);

  // diminishing returns: accuracy in the first two fatigue buckets vs the last
  const early = last14.flatMap((d) => d.fatigueBuckets.filter((b) => b.bucket === '0-5m' || b.bucket === '5-10m'));
  const late = last14.flatMap((d) => d.fatigueBuckets.filter((b) => b.bucket === '20-30m' || b.bucket === '30m+'));
  const acc = (bs: { attempts: number; correct: number }[]) => {
    const a = bs.reduce((x, b) => x + b.attempts, 0);
    const c = bs.reduce((x, b) => x + b.correct, 0);
    return a > 0 ? c / a : null;
  };
  const earlyAcc = acc(early);
  const lateAcc = acc(late);

  const newItems = last30.reduce((a, d) => a + d.newItems, 0);
  const dueCleared = last30.reduce((a, d) => a + d.dueCleared, 0);

  // session-length sweet spot from the learner's own buckets
  const bestBucket = last14
    .flatMap((d) => d.fatigueBuckets)
    .reduce<{ bucket: string; acc: number } | null>((best, b) => {
      const a = b.attempts > 0 ? b.correct / b.attempts : 0;
      const n = b.attempts;
      if (n < 3) return best; // too few observations
      if (!best || a > best.acc) return { bucket: b.bucket, acc: a };
      return best;
    }, null);

  const diminishing =
    earlyAcc !== null && lateAcc !== null && lateAcc < earlyAcc
      ? `Accuracy drops ${Math.round((earlyAcc - lateAcc) * 100)}% once sessions pass 20 minutes — your peak accuracy lives in ${bestBucket?.bucket ?? '5–10m'} buckets.`
      : null;

  const balance =
    totalMin > 30 && inputMin / Math.max(totalMin, 1) > 0.75
      ? `Input-heavy balance (${Math.round((inputMin / totalMin) * 100)}% reading/listening, ${Math.round((outputMin / totalMin) * 100)}% production) — add cloze/tone drills to convert exposure into recall.`
      : totalMin > 30 && outputMin / Math.max(totalMin, 1) > 0.85
        ? `Output-heavy balance (${Math.round((outputMin / totalMin) * 100)}% recall/production) — light Reader time will rebuild vocabulary context.`
        : null;

  const cognitiveLoadRatio: 'low' | 'optimal' | 'high' =
    dueCleared === 0 ? 'low' : newItems / Math.max(dueCleared, 1) >= 0.5 ? 'high' : newItems / Math.max(dueCleared, 1) > 0.15 ? 'optimal' : 'low';

  return {
    last14,
    last30,
    activeMinutes30: activeMinutes(last30),
    inputOutputRatio: {
      inputPct: totalMin > 0 ? Math.round((inputMin / totalMin) * 100) : 0,
      outputPct: totalMin > 0 ? Math.round((outputMin / totalMin) * 100) : 0,
    },
    memoryRoiDaysPer15: Math.round(memoryRoi * 100) / 100,
    memoryRoiDelta: Math.round((memoryRoi - memoryRoiPrior) * 100) / 100,
    weightedAccuracy: att(last30) > 0 ? cor(last30) / att(last30) : 0,
    netStabilityGainDays: Math.round(stab(last30) * 10) / 10,
    cognitiveLoad: { newItems, dueCleared, ratio: cognitiveLoadRatio },
    diminishingReturns: diminishing,
    modalityBalance: balance,
    optimalWindow: bestBucket ? `${bestBucket.bucket} per session` : null,
  };
}

// ---------------------------------------------------------------------------
// Event-log integration: log a StudySessionCompleted event on stopStudy
// ---------------------------------------------------------------------------

export async function logStudySession(modality: StudyModality, activeMs: number): Promise<void> {
  if (activeMs < 5000) return;
  await logEvents({
    type: 'SightingRecorded',
    itemKey: `session:${modality}`,
    source: `${modality}:${Math.round(activeMs / 1000)}s`,
  });
}

/** FSRS stability delta helper for recordAttemptOutcome — reads the card row before/after. */
export async function stabilityDeltaOf(cardBefore: ReviewCardRow, cardAfter: ReviewCardRow): Promise<number> {
  return Math.max(0, cardAfter.card.stability - cardBefore.card.stability);
}

export function newAttemptId(): string {
  return ulid();
}
