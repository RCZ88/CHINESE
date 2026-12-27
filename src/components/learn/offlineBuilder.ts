/**
 * HANZI LAB — offline lesson builder, v2 (repair §3, WS-2).
 *
 * v1 picked the SAME top-10 words on every run, so every HSK-band lesson was
 * identical forever. v2 delegates to the curriculum catalogue
 * (lib/curriculum/catalogue.ts), which anchors lessons to catalogue chapters,
 * rotates target selection through the generation history, records a
 * LessonGenHistoryRow + LessonGenerated event for every build, and blocks
 * duplicate lessons before they are stored.
 *
 * The real-data discipline is unchanged from v1: enrichment via
 * lookupWord/getExamples/lookupCharMeta, pinyin via pinyinForText, and nothing
 * is stored without validateLesson. These exports remain as thin back-compat
 * wrappers for callers that still speak the v1 API.
 */
import {
  ensureCurriculumSeeded,
  generatePracticeLesson,
  getChapters,
  type GenOutcome,
} from '@/lib/curriculum/catalogue';

export type BuildOutcome =
  | { ok: true; lessonId: string; warnings: string[] }
  | { ok: false; issues: string[] };

function toBuildOutcome(out: GenOutcome): BuildOutcome {
  return out.ok ? { ok: true, lessonId: out.lessonId, warnings: out.warnings } : { ok: false, issues: out.issues };
}

/**
 * Build from an HSK band — now: seed the catalogue, take the band's first
 * chapter, and generate a ROTATION-AWARE practice lesson for it (the next
 * untaught slice, dedupe-guarded, never the same ten words twice).
 */
export async function buildLessonFromHskBand(band: number): Promise<BuildOutcome> {
  await ensureCurriculumSeeded();
  const chapters = await getChapters(`hsk${band}`);
  if (!chapters.length) {
    return { ok: false, issues: [`No HSK words found for band ${band} — data packs may still be ingesting.`] };
  }
  return toBuildOutcome(await generatePracticeLesson({ chapterId: chapters[0].id }));
}

/**
 * Build from the learner's weak (Learning-state) words — now rotation-aware:
 * every word already covered by a past generated lesson (globally) is skipped
 * first; honest NO_WEAK_WORDS when there is nothing to build from.
 */
export async function buildLessonFromWeakWords(): Promise<BuildOutcome> {
  return toBuildOutcome(await generatePracticeLesson());
}
