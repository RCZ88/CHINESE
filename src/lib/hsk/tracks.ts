/**
 * HANZI LAB — dual HSK track syllabus model (expansion §2.1).
 *
 * HSK 2.0 (classic, levels 1–6), HSK 3.0 (levels 1–6 + 7–9), and the
 * December-2026 exam syllabus track — official cumulative word counts kept as
 * the readiness denominators; the per-word membership comes from the
 * `hskTracks` pack ingested from drkameleon/complete-hsk-vocabulary.
 */
import { db } from '../db/db';
import type { HskTrack, HskTrackRow } from '../domain/types';

export const HSK_TRACK_LABELS: Record<HskTrack, string> = {
  '2': 'HSK 2.0',
  '3': 'HSK 3.0',
  '26': 'HSK 2026 syllabus',
};

/** Official CUMULATIVE word counts per level (expansion §2.1). */
export const SYLLABUS_CUMULATIVE: Record<HskTrack, number[]> = {
  // HSK 2.0: 150 / 300 / 600 / 1200 / 2500 / 5000
  '2': [150, 300, 600, 1200, 2500, 5000],
  // HSK 3.0: ~300 / ~1272 / ~2245 / ~3245 / ~4315 / ~5418 / ~11092
  '3': [300, 1272, 2245, 3245, 4315, 5418, 11092],
  // 2026 syllabus: ~300 / ~500 / ~1000 / ~2000 / ~3600 / ~5400 / ~11000
  '26': [300, 500, 1000, 2000, 3600, 5400, 11000],
};

export function levelsOfTrack(track: HskTrack): number[] {
  return SYLLABUS_CUMULATIVE[track].map((_, i) => i + 1);
}

export async function trackWords(track: HskTrack, band?: number): Promise<HskTrackRow[]> {
  const coll = band !== undefined ? db.hskTracks.where('[track+band]').equals([track, band]) : db.hskTracks.where('track').equals(track);
  return coll.toArray();
}

export type ReadinessLevel = {
  level: number;
  /** words in this level's syllabus */
  syllabusSize: number;
  /** tracked items at this level with evidence (encountered or better) */
  covered: number;
  /** covered AND mastered (overall dimension) */
  mastered: number;
  encountered: number;
};

/**
 * Readiness per level: how many of the track's syllabus words at each level
 * the learner has actually covered (encountered+) and verified (mastered).
 * Uses the compound [type+key] index for the join.
 */
export async function readinessForTrack(track: HskTrack): Promise<ReadinessLevel[]> {
  const cumulative = SYLLABUS_CUMULATIVE[track];
  const levels = cumulative.length;
  // words whose BAND in this track is <= level n constitute level n's syllabus
  const rows = await db.hskTracks.where('track').equals(track).toArray();
  // per-level word sets
  const byLevelWord = new Map<number, Set<string>>();
  for (const r of rows) {
    for (let lv = r.band; lv <= levels; lv++) {
      let set = byLevelWord.get(lv);
      if (!set) {
        set = new Set();
        byLevelWord.set(lv, set);
      }
      set.add(r.word);
    }
  }
  // learner states for all these words
  const allWords = [...new Set(rows.map((r) => r.word))];
  const items = await db.learnerItems.where('type').equals('word').and((it) => allWords.includes(it.key)).toArray();
  const stateByKey = new Map<string, string>();
  for (const it of items) stateByKey.set(it.key, it.dimensions.overall?.state ?? 'unseen');
  const out: ReadinessLevel[] = [];
  for (let lv = 1; lv <= levels; lv++) {
    const words = byLevelWord.get(lv) ?? new Set<string>();
    const syllabusSize = cumulative[lv - 1];
    let covered = 0;
    let mastered = 0;
    let encountered = 0;
    for (const w of words) {
      const st = stateByKey.get(w);
      if (st && st !== 'unseen') {
        covered++;
        if (st === 'mastered') mastered++;
        else if (st === 'encountered') encountered++;
      }
    }
    out.push({ level: lv, syllabusSize, covered, mastered, encountered });
  }
  return out;
}
