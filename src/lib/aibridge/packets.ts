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
import { effectiveExclusions } from '../exclusions/store';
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
 * The learner's do-not-reteach grammar exclusion list — EXCLUSION-STORE-DRIVEN
 * (v5 WS-4): enabled custom grammar items PLUS the auto-included mastered
 * grammar learner items, deduped and capped. When the master switch is OFF
 * the list is empty and prompts explicitly permit reteaching.
 *
 * v4 defect REMOVED: grammarRefs of the 12 most recent lessons are NO LONGER
 * auto-excluded — a lesson being *taught once* is not evidence of mastery,
 * and that heuristic starved the AI of legitimate objectives. Anti-duplication
 * against taught content is handled by priorLessonSummaries instead.
 */
async function masteredGrammarFromDb(limit = GRAMMAR_LIMIT): Promise<string[]> {
  try {
    const state = await effectiveExclusions();
    if (!state.enabled) return [];
    const customGrammar = state.items.filter((i) => i.kind === 'grammar').map((i) => i.key);
    return [...new Set([...customGrammar, ...state.autoMastered])].slice(0, limit);
  } catch {
    return [];
  }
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

// ---------------------------------------------------------------------------
// v5 — lesson network topology + the autonomy packet
// ---------------------------------------------------------------------------

/**
 * The compact CURRENT LESSON NETWORK TOPOLOGY (v5 WS-2/3): every lesson row
 * (id, title, level, difficulty, source, completion % — most recently updated
 * first, capped at 60) plus every lessonRelations edge, so the AI links onto
 * existing nodes instead of duplicating them. Shared by the Master Transfer
 * Briefing (chat-sessions.ts) and compileFullAutonomyPrompt's networkTopology
 * param. Reads only the local db — client-side.
 */
export async function computeNetworkTopology(): Promise<string> {
  let lines: string[] = [];
  try {
    const [allLessons, relations] = await Promise.all([db.lessons.toArray(), db.lessonRelations.toArray()]);
    const lessons = allLessons.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 60);
    const progressRows = await db.lessonProgress.toArray();
    const progressByLesson = new Map(progressRows.map((p) => [p.lessonId, p]));
    lines.push(`Lessons (${lessons.length}${allLessons.length > 60 ? ` of ${allLessons.length}, most recent 60 shown` : ''}):`);
    for (const l of lessons) {
      const p = progressByLesson.get(l.id);
      const pct = p
        ? p.completed
          ? 100
          : l.blocks?.length
            ? Math.round(((p.completedBlockIds?.length ?? 0) / l.blocks.length) * 100)
            : 0
        : 0;
      lines.push(
        `- ${l.id} "${l.title}" · ${l.level}${l.difficulty ? ` · ${l.difficulty}` : ''} · ${l.source} · ${pct}% complete`,
      );
    }
    if (relations.length) {
      lines.push(`Edges (${relations.length}):`);
      for (const r of relations.slice(0, 120)) {
        lines.push(`- ${r.fromLessonId} —(${r.relationType})→ ${r.toLessonId}${r.note ? ` · ${r.note}` : ''}`);
      }
    } else {
      lines.push('Edges: none yet — this is a fresh network; you decide the first topology.');
    }
  } catch {
    lines = ['(lesson network unavailable — could not read the local lesson database)'];
  }
  return lines.join('\n');
}

/**
 * The AUTONOMY packet (v5 WS-2): like buildLessonPacket but decision-free —
 * no forced difficulty/focus guidance (the AI decides everything), a wider
 * prior-lesson window (cap 12) for anti-duplication, HSK readiness, and the
 * full lesson network topology so the AI can link onto existing nodes.
 * Returns the packet plus `networkTopology` as a separate field (the type in
 * ./types is lead-owned; the prompt compilers take topology as its own arg).
 */
export async function buildAutonomyPacket(
  opts: PacketOpts = {},
): Promise<LearnerContextPacket & { networkTopology: string }> {
  const [level, knownVocab, weakItems, recentMistakes, masteredGrammar, priorLessonSummaries, hskReadiness, networkTopology] =
    await Promise.all([
      levelFromDb(opts.level),
      knownVocabFromDb(),
      weakItemsFromDb(),
      recentMistakesFromDb(),
      masteredGrammarFromDb(),
      priorLessonSummariesFromDb(12),
      hskReadinessLine('3'),
      computeNetworkTopology(),
    ]);
  return {
    version: 2,
    level,
    knownVocab,
    weakItems,
    recentMistakes,
    masteredGrammar,
    priorLessonSummaries,
    hskReadiness,
    focus: opts.focus,
    networkTopology,
  };
}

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
