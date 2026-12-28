/**
 * HANZI LAB — AIBridge per-task context packet builders (structure-formula pass).
 *
 * One builder per AI task type (plus the lesson task itself): reads the LOCAL
 * learner model and packs exactly what that task needs into a versioned
 * LearnerContextPacket — the same packet the prompt compiler embeds, so
 * Mode A (manual), Mode B (/api/ai/task) and Mode C (MCP) all carry identical
 * learner state.
 *
 * HARD RULES (same as every other packet surface):
 * - NEVER upload handwriting data: these builders never read db.hwCorrections
 *   or any hw/* table.
 * - Only item-level, evidenced learner state is packed (states + meanings),
 *   never fabricated proficiency claims.
 * - Everything is bounded/token-budgeted.
 */
import { db } from '../db/db';
import { readinessForTrack } from '../hsk/tracks';
import type { HskTrack, LessonRow, NoteRow } from '../domain/types';
import type { LearnerContextPacket } from './types';

const KNOWN_LIMIT = 120;
const WEAK_LIMIT = 24;
const MISTAKE_LIMIT = 8;
const GRAMMAR_LIMIT = 40;
const NOTES_LIMIT = 40;
const PRIOR_LESSONS_LIMIT = 8;

// ---------------------------------------------------------------------------
// Shared bounded lookups (client-side only — these hit the local Dexie db)
// ---------------------------------------------------------------------------

/** Verified-known / familiar vocabulary — the DO-NOT-RETEACH word list. */
async function knownVocabFromDb(limit = KNOWN_LIMIT): Promise<NonNullable<LearnerContextPacket['knownVocab']>> {
  try {
    const items = await db.learnerItems.toArray();
    return items
      .filter((i) => i.type === 'word')
      .filter((i) => {
        const s = i.dimensions.overall?.state;
        return s === 'mastered' || s === 'familiar';
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((i) => ({ word: i.key, state: i.dimensions.overall?.state }));
  } catch {
    return [];
  }
}

/** Weak (learning/dormant) items, prioritized for the AI. */
async function weakItemsFromDb(limit = WEAK_LIMIT): Promise<NonNullable<LearnerContextPacket['weakItems']>> {
  try {
    const items = await db.learnerItems.toArray();
    return items
      .filter((i) => {
        const states = Object.values(i.dimensions).map((d) => d.state);
        return states.includes('learning') || states.includes('dormant');
      })
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((i) => ({
        word: i.key,
        dimension: 'overall',
        state: i.dimensions.overall?.state ?? 'learning',
      }));
  } catch {
    return [];
  }
}

/** Recent wrong attempts with the actual expected answers. */
async function recentMistakesFromDb(limit = MISTAKE_LIMIT): Promise<NonNullable<LearnerContextPacket['recentMistakes']>> {
  try {
    const rows = await db.attempts.orderBy('ts').reverse().limit(300).toArray();
    return rows
      .filter((r) => !r.correct)
      .slice(0, limit)
      .map((r) => ({
        prompt: r.exerciseId ? `${r.kind} · ${r.exerciseId}` : `${r.kind} · ${r.dimension}`,
        response: r.response || '(blank)',
        expected: r.expected || '—',
      }));
  } catch {
    return [];
  }
}

/**
 * The learner's already-known/mastered grammar structures — the DO-NOT-RETEACH
 * exclusion list: grammar-type learner items with evidence PLUS the grammarRefs
 * of every stored lesson (what has actually been taught).
 */
async function masteredGrammarFromDb(limit = GRAMMAR_LIMIT): Promise<string[]> {
  const out: string[] = [];
  try {
    const items = await db.learnerItems.where('type').equals('grammar').toArray();
    for (const i of items) {
      const s = i.dimensions.overall?.state;
      if (s === 'mastered' || s === 'familiar') out.push(i.key);
    }
  } catch {
    // grammar items unavailable — fall through to lesson-derived structures
  }
  try {
    const lessons = await db.lessons.toArray();
    const recent = lessons.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 12);
    for (const l of recent) out.push(...(l.grammarRefs ?? []));
  } catch {
    // lessons unavailable — keep the learner-item structures only
  }
  return [...new Set(out)].slice(0, limit);
}

/** Prior lesson titles + target words so the model does not regenerate equivalents. */
async function priorLessonSummariesFromDb(limit = PRIOR_LESSONS_LIMIT): Promise<NonNullable<LearnerContextPacket['priorLessonSummaries']>> {
  try {
    const lessons = await db.lessons.toArray();
    return lessons
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((l: LessonRow) => ({
        title: l.title,
        targets: (l.targetVocab ?? []).map((v) => v.word),
      }));
  } catch {
    return [];
  }
}

/**
 * Note excerpts for notes-driven tasks: title + tags + note id (bounded, first
 * body line only for context). Note ids are included so the AI can reference
 * them in noteEnrichments — bodies otherwise stay local.
 */
async function noteExcerptsFromDb(limit = NOTES_LIMIT): Promise<string[]> {
  try {
    const notes = await db.notes.toArray();
    return notes
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit)
      .map((n: NoteRow) => {
        const firstLine = n.body.split('\n').map((s) => s.trim()).find(Boolean) ?? '';
        const tags = n.tags.length ? ` [tags: ${n.tags.slice(0, 6).join('、')}]` : '';
        return `"${n.title}"${tags} — id ${n.id}${firstLine ? ` · starts: ${firstLine.slice(0, 60)}` : ''}`;
      });
  } catch {
    return [];
  }
}

/** Learner level tag: caller override → most recent lesson's level → undefined. */
async function levelFromDb(override?: string): Promise<string | undefined> {
  if (override) return override;
  try {
    const lessons = await db.lessons.toArray();
    const recent = lessons.sort((a, b) => b.updatedAt - a.updatedAt)[0];
    return recent?.level;
  } catch {
    return undefined;
  }
}

/** Compact HSK readiness line from the dual-track syllabus model. */
export async function hskReadinessLine(track: HskTrack): Promise<string | undefined> {
  try {
    const levels = await readinessForTrack(track);
    const parts = levels
      .filter((l) => l.covered > 0)
      .map((l) => `L${l.level}: ${Math.round((l.covered / Math.max(1, l.syllabusSize)) * 100)}% covered, ${Math.round((l.mastered / Math.max(1, l.syllabusSize)) * 100)}% mastered`);
    const next = levels.find((l) => l.covered / Math.max(1, l.syllabusSize) < 0.9);
    const nextNote = next ? ` · next gap: L${next.level}` : '';
    return parts.length ? `${parts.join(' · ')}${nextNote}` : undefined;
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------
// Per-task packet builders
// ---------------------------------------------------------------------------

export type PacketOpts = {
  /** learner level tag override (e.g. "HSK 3") — defaults to the last lesson's level */
  level?: string;
  /** free-text focus note */
  focus?: string;
};

/** Lesson task — the structure-first packet with the DO-NOT-RETEACH list. */
export async function buildLessonPacket(opts: PacketOpts = {}, extra: { grammarTargets?: string[] } = {}): Promise<LearnerContextPacket> {
  const [level, knownVocab, weakItems, recentMistakes, masteredGrammar, priorLessonSummaries] = await Promise.all([
    levelFromDb(opts.level),
    knownVocabFromDb(),
    weakItemsFromDb(),
    recentMistakesFromDb(),
    masteredGrammarFromDb(),
    priorLessonSummariesFromDb(),
  ]);
  return {
    version: 2,
    level,
    knownVocab,
    weakItems,
    recentMistakes,
    grammarTargets: extra.grammarTargets,
    masteredGrammar,
    priorLessonSummaries,
    focus: opts.focus,
  };
}

/** passage-analysis — level + known vocab; the passage text itself travels in task params. */
export async function buildPassageAnalysisPacket(passageId: string, opts: PacketOpts = {}): Promise<LearnerContextPacket> {
  const [level, knownVocab, masteredGrammar] = await Promise.all([levelFromDb(opts.level), knownVocabFromDb(), masteredGrammarFromDb()]);
  let title = '';
  try {
    const p = await db.passages.get(passageId);
    title = p?.title ?? '';
  } catch {
    // passage may not exist yet — the params carry the text anyway
  }
  return {
    version: 2,
    level,
    knownVocab,
    masteredGrammar,
    focus: opts.focus ?? `Analyze the passage "${title || passageId}" provided in the task parameters — grammar first, spans exact.`,
  };
}

/** word-enrichment — one word, its usage depth, grounded in the learner's level + weaknesses. */
export async function buildWordEnrichmentPacket(word: string, opts: PacketOpts = {}): Promise<LearnerContextPacket> {
  const [level, knownVocab, weakItems, recentMistakes] = await Promise.all([
    levelFromDb(opts.level),
    knownVocabFromDb(),
    weakItemsFromDb(12),
    recentMistakesFromDb(4),
  ]);
  return {
    version: 2,
    level,
    knownVocab,
    weakItems,
    recentMistakes,
    focus: opts.focus ?? `Deep usage guidance for the word "${word}" (provided in the task parameters).`,
  };
}

/** hsk-assignment — readiness + verified knowledge drive the "why this step now". */
export async function buildHskAssignmentPacket(
  opts: PacketOpts & { hskTrack?: HskTrack } = {},
): Promise<LearnerContextPacket> {
  const track: HskTrack = opts.hskTrack ?? '3';
  const [level, knownVocab, weakItems, masteredGrammar, priorLessonSummaries, hskReadiness] = await Promise.all([
    levelFromDb(opts.level),
    knownVocabFromDb(),
    weakItemsFromDb(),
    masteredGrammarFromDb(),
    priorLessonSummariesFromDb(),
    hskReadinessLine(track),
  ]);
  return {
    version: 2,
    level,
    hskTrack: track,
    knownVocab,
    weakItems,
    masteredGrammar,
    priorLessonSummaries,
    hskReadiness,
    focus: opts.focus ?? 'Decide the learner\u2019s NEXT exact study step and justify it from the readiness + knowledge evidence.',
  };
}

/** notes-organize — note titles/tags/ids only; bodies stay local. */
export async function buildNotesOrganizePacket(opts: PacketOpts & { documentId?: string } = {}): Promise<LearnerContextPacket> {
  const [level, noteExcerpts] = await Promise.all([levelFromDb(opts.level), noteExcerptsFromDb()]);
  return {
    version: 2,
    level,
    noteExcerpts,
    focus: opts.focus ?? 'Group these notes into a coherent study structure and propose additive enrichments only.',
  };
}

/** note-lesson — notes as source material for a full structure-first lesson. */
export async function buildNoteLessonPacket(opts: PacketOpts & { documentId?: string } = {}): Promise<LearnerContextPacket> {
  const [level, noteExcerpts, knownVocab, masteredGrammar, recentMistakes] = await Promise.all([
    levelFromDb(opts.level),
    noteExcerptsFromDb(),
    knownVocabFromDb(),
    masteredGrammarFromDb(),
    recentMistakesFromDb(4),
  ]);
  return {
    version: 2,
    level,
    knownVocab,
    recentMistakes,
    masteredGrammar,
    noteExcerpts,
    focus: opts.focus ?? 'Build a full lesson from the learner\u2019s notes (source material in the packet + task parameters).',
  };
}

/** tutor-plan (V4 planner pass) — interpret a raw learner request into a
 *  TutorPlan. Known vocab + weak items + mastered grammar + recent lesson
 *  titles reuse the bounded helpers above so the interpreter (provider or
 *  manual) sees exactly what the lesson prompt would see. */
export async function buildTutorPlanPacket(request: string, opts: PacketOpts = {}): Promise<LearnerContextPacket> {
  const [level, knownVocab, weakItems, masteredGrammar, priorLessonSummaries] = await Promise.all([
    levelFromDb(opts.level),
    knownVocabFromDb(),
    weakItemsFromDb(),
    masteredGrammarFromDb(),
    priorLessonSummariesFromDb(),
  ]);
  return {
    version: 2,
    level,
    knownVocab,
    weakItems,
    masteredGrammar,
    priorLessonSummaries,
    focus: opts.focus ?? `Interpret the raw learner request below into a TutorPlan: "${request.slice(0, 200)}"`,
  };
}
