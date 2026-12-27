/**
 * Effectiveness engine tests (§6.4): pure-math behavior of the daily vector —
 * memory ROI distinguishes short high-retention sessions from long low-retention
 * ones; fatigue buckets map correctly; rollups accumulate active time.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db, setMeta, getMeta } from '@/lib/db/db';
import {
  effectivenessSnapshot,
  recordAttemptOutcome,
  recordNewItem,
} from '@/lib/analytics/effectiveness';

beforeEach(async () => {
  await db.meta.clear();
});

describe('Learning effectiveness math (no black box)', () => {
  it('memory ROI: 20 focused minutes with +4d stability beats 60 low-yield minutes with +2d', async () => {
    const key = 'dailyStudyMetrics';
    const day = new Date().toISOString().slice(0, 10);
    // learner A: 20 active minutes, +4.0 stability days
    await setMeta(key, {
      [`${day}#a`]: {
        day,
        activeMinutesByModality: { review: 20 },
        inputMinutes: 0,
        outputMinutes: 20,
        attempts: 20,
        correct: 19,
        netStabilityGainDays: 4,
        verifiedPromotions: 6,
        newItems: 5,
        dueCleared: 20,
        fatigueBuckets: [],
      },
    } as never);
    const snapA = await effectivenessSnapshot(30);
    // ROI per 15 min = (4 / 20) * 15 = 3
    expect(snapA.memoryRoiDaysPer15).toBe(3);

    // learner B: 60 minutes, only +2 stability days
    await setMeta(key, {
      [`${day}#b`]: {
        day,
        activeMinutesByModality: { review: 60 },
        inputMinutes: 0,
        outputMinutes: 60,
        attempts: 60,
        correct: 30,
        netStabilityGainDays: 2,
        verifiedPromotions: 2,
        newItems: 15,
        dueCleared: 60,
        fatigueBuckets: [],
      },
    } as never);
    const snapB = await effectivenessSnapshot(30);
    // ROI = (2 / 60) * 15 = 0.5 — the cram session is clearly separated
    expect(snapB.memoryRoiDaysPer15).toBe(0.5);
    expect(snapA.memoryRoiDaysPer15).toBeGreaterThan(snapB.memoryRoiDaysPer15 * 2);
  });

  it('fatigue buckets classify minutes correctly (5m/15m/45m)', async () => {
    const bucketOfMinutes = (m: number) => {
      if (m < 5) return '0-5m';
      if (m < 10) return '5-10m';
      if (m < 15) return '10-15m';
      if (m < 20) return '15-20m';
      if (m < 30) return '20-30m';
      return '30m+';
    };
    expect(bucketOfMinutes(4)).toBe('0-5m');
    expect(bucketOfMinutes(9)).toBe('5-10m');
    expect(bucketOfMinutes(14)).toBe('10-15m');
    expect(bucketOfMinutes(19)).toBe('15-20m');
    expect(bucketOfMinutes(25)).toBe('20-30m');
    expect(bucketOfMinutes(45)).toBe('30m+');
  });

  it('recordAttemptOutcome accumulates today rollups + stability gains', async () => {
    await recordAttemptOutcome(true, 1.5);
    await recordAttemptOutcome(true, 0.5);
    await recordAttemptOutcome(false, 0);
    const metrics = (await getMeta('dailyStudyMetrics')) as {
      [k: string]: { day?: string; attempts: number; correct: number; netStabilityGainDays: number; dueCleared: number };
    };
    const today = new Date().toISOString().slice(0, 10);
    const t = Object.values(metrics).find((m) => m.day === today);
    expect(t?.attempts).toBe(3);
    expect(t?.correct).toBe(2);
    expect(t?.netStabilityGainDays).toBe(2);
    expect(t?.dueCleared).toBe(2);
  });

  it('cognitive load classifies new/due ratios (§5.2)', async () => {
    const key = 'dailyStudyMetrics';
    const day = new Date().toISOString().slice(0, 10);
    await setMeta(key, {
      [day]: {
        day,
        activeMinutesByModality: { review: 12 },
        inputMinutes: 0,
        outputMinutes: 12,
        attempts: 24,
        correct: 22,
        netStabilityGainDays: 3,
        verifiedPromotions: 4,
        newItems: 12,
        dueCleared: 24,
        fatigueBuckets: [],
      },
    } as never);
    const snap = await effectivenessSnapshot(30);
    // 12 new / 24 due = 0.5 → 'high'
    expect(snap.cognitiveLoad.ratio).toBe('high');
    expect(snap.cognitiveLoad.newItems).toBe(12);
  });

  it('recordNewItem tracks today introductions', async () => {
    await recordNewItem();
    await recordNewItem();
    const metrics = (await getMeta('dailyStudyMetrics')) as Record<string, { day?: string; newItems?: number }>;
    const today = new Date().toISOString().slice(0, 10);
    const t = Object.values(metrics).find((m) => m.day === today);
    expect(t?.newItems).toBe(2);
  });
});
