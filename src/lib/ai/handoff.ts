/**
 * HANZI LAB — closed-loop "AI session handoff" exporter (patch §1.1, repaired §2/§4).
 *
 * After a lesson, review session, or reading passage, the learner can copy a
 * token-budgeted prompt that carries: (a) the learner's ACTUAL item-level
 * knowledge (which words, with meanings, states and evidence — not aggregate
 * counts), (b) the exact mistakes just made, (c) target vocab/grammar, and
 * (d) the single versioned generation-spec contract from lib/lessons/genspec —
 * so a fresh free web AI chat can generate the next lesson, and the response
 * can be pasted right back into HANZI LAB and imported.
 */
import { db } from '../db/db';
import { countTrackedItems, dimensionStateCounts } from '../learner/model';
import { dueCount } from '../fsrs/fsrs';
import { logEvents } from '../events/events';
import { extractJsonFromText, validateLesson, LESSON_SCHEMA_VERSION } from '../lessons/schema';
import { buildGenerationSpec, LESSON_GEN_SPEC_VERSION } from '../lessons/genspec';
import { buildLearnerKnowledgeReport, buildWeakItemLines, buildRecentMistakeLines } from '../context/report';
import { ulid } from 'ulid';

export type HandoffSessionKind = 'lesson' | 'review' | 'reader';

export type HandoffInput = {
  sessionKind: HandoffSessionKind;
  /** mistakes from the just-finished session */
  errors: { prompt: string; response: string; expected: string }[];
  /** target vocab / grammar of the NEXT lesson */
  targets: { word: string; pinyin?: string; meaning?: string }[];
  /** optional focus note (e.g. "tone pairs 2-3") */
  focusNote?: string;
  /** knowledge scope to include (default: weak skills + counts; 'full' itemizes everything) */
  knowledgeScope?: 'weak' | 'full';
};

/**
 * The OUTPUT CONTRACT section — the single versioned generation spec
 * (lib/lessons/genspec.ts), shared by this manual flow, the API route and the
 * bridge. Never a second hand-maintained copy.
 */
export function handoffSchemaPrompt(): string {
  return buildGenerationSpec();
}

export type HandoffProfile = {
  trackedItems: number;
  dueNow: number;
  /** e.g. "recognition: 3 mastered, 12 learning | pinyin: 2 mastered ..." */
  dimensionSummary: string;
};

export async function currentProfile(): Promise<HandoffProfile> {
  const [trackedItems, due, counts] = await Promise.all([
    countTrackedItems(),
    dueCount(),
    dimensionStateCounts(),
  ]);
  const dimLines: string[] = [];
  for (const [dim, states] of Object.entries(counts).slice(0, 8)) {
    const mastered = states.mastered ?? 0;
    const learning = (states.learning ?? 0) + (states.familiar ?? 0);
    const encountered = states.encountered ?? 0;
    if (mastered + learning + encountered === 0) continue;
    dimLines.push(`${dim}: ${mastered} mastered, ${learning} learning, ${encountered} encountered`);
  }
  return {
    trackedItems,
    dueNow: due,
    dimensionSummary: dimLines.join(' | ') || 'no graded evidence yet',
  };
}

/**
 * Build the copy-paste handoff prompt. The LEARNER PROFILE section now
 * itemizes actual knowledge (states + meanings), never bare counts.
 */
export async function buildHandoffPrompt(input: HandoffInput, profile: HandoffProfile): Promise<string> {
  const lines: string[] = [];
  lines.push('You are a Mandarin curriculum tutor generating the next lesson for a serious learner.');
  lines.push('');
  lines.push('## LEARNER PROFILE (from HANZI LAB)');
  lines.push(`- Tracked items: ${profile.trackedItems} · FSRS reviews due: ${profile.dueNow}`);
  lines.push(`- Dimension states: ${profile.dimensionSummary}`);
  lines.push('');
  lines.push('## LEARNER KNOWLEDGE — actual items (with meanings and states)');
  const scope = input.knowledgeScope === 'full'
    ? { kind: 'complete' as const, maxItems: 200 }
    : { kind: 'weak-skills' as const };
  try {
    lines.push(await buildLearnerKnowledgeReport(scope));
  } catch {
    // knowledge report unavailable (empty db / packs indexing) — honest fallback
    lines.push('(item-level report unavailable — learner database is still indexing)');
  }
  if (input.knowledgeScope !== 'full') {
    const weak = await buildWeakItemLines(24).catch(() => [] as string[]);
    if (weak.length) {
      lines.push('');
      lines.push('### Weak items to prioritize');
      lines.push(...weak);
    }
  }
  lines.push('');
  lines.push(`## SESSION JUST FINISHED (${input.sessionKind}) — exact mistakes`);
  if (input.errors.length) {
    lines.push('These were WRONG (learner response -> expected):');
    for (const e of input.errors.slice(0, 12)) {
      lines.push(`- Q: ${e.prompt} | learner: ${e.response || '(blank)'} | expected: ${e.expected}`);
    }
  } else {
    lines.push('No mistakes recorded this session.');
  }
  const recentMistakes = await buildRecentMistakeLines(8).catch(() => [] as string[]);
  if (recentMistakes.length) {
    lines.push('');
    lines.push('### Recent mistakes across sessions');
    lines.push(...recentMistakes);
  }
  lines.push('');
  lines.push('## NEXT LESSON TARGETS');
  if (input.targets.length) {
    for (const t of input.targets.slice(0, 10)) {
      lines.push(`- ${t.word}${t.pinyin ? ` (${t.pinyin})` : ''}${t.meaning ? ` — ${t.meaning}` : ''}`);
    }
  } else {
    lines.push('- Choose appropriate targets from the weak items above (do not re-teach VERIFIED-KNOWN items).');
  }
  if (input.focusNote) {
    lines.push(`- Focus: ${input.focusNote}`);
  }
  lines.push('');
  lines.push('## OUTPUT CONTRACT');
  lines.push(handoffSchemaPrompt());
  lines.push('');
  lines.push('Generate the next lesson now. Return ONLY the JSON object.');
  return lines.join('\n');
}

/** One-click helper: build from current DB state and log the export event. */
export async function buildHandoffFromState(input: HandoffInput): Promise<string> {
  const profile = await currentProfile();
  const prompt = await buildHandoffPrompt(input, profile);
  await logEvents({ type: 'HandoffExported', sessionKind: input.sessionKind, tokens: Math.ceil(prompt.length / 4) });
  return prompt;
}

// ---------------------------------------------------------------------------
// Import-back path (paste the AI chat's answer into HANZI LAB)
// ---------------------------------------------------------------------------

export type HandoffImportResult = {
  ok: boolean;
  zodIssues: string[];
  lessonId?: string;
  semanticIssues: string[];
};

/**
 * Import the pasted AI response: extract JSON, validate against the strict
 * lesson schema (Zod + semantic), and store as a manual-import lesson.
 */
export async function importHandoffResponse(
  text: string,
  ctx: { dictionaryHas?: (w: string) => Promise<boolean> | boolean } = {},
): Promise<HandoffImportResult> {
  const json = extractJsonFromText(text);
  if (!json) {
    return { ok: false, zodIssues: ['No JSON object found in the pasted text.'], semanticIssues: [] };
  }
  // refresh timestamps + provenance on import
  if (json && typeof json === 'object' && !Array.isArray(json)) {
    const obj = json as Record<string, unknown>;
    obj.createdAt = Date.now();
    obj.updatedAt = Date.now();
    obj.source = 'manual-import';
    obj.promptVersion = LESSON_GEN_SPEC_VERSION;
    obj.provenance = { ...(obj.provenance as object ?? {}), importedBy: 'manual-paste' };
  }
  const verdict = await validateLesson(json, ctx);
  if (!verdict.ok || !verdict.lesson) {
    return { ok: false, zodIssues: verdict.zodIssues, semanticIssues: verdict.semanticIssues.map((i) => i.message) };
  }
  const lesson = verdict.lesson;
  const row = {
    ...lesson,
    id: lesson.id || `ai_${ulid().toLowerCase()}`,
  } as unknown as Parameters<typeof db.lessons.put>[0];
  await db.lessons.put(row);
  return { ok: true, lessonId: row.id, zodIssues: [], semanticIssues: verdict.semanticIssues.map((i) => i.message) };
}
