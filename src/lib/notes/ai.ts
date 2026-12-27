/**
 * HANZI LAB — Notes AI tasks (workstream 5): 'notes-organize' and 'note-lesson'.
 *
 * Mode A manual web-chat exchange (zero API keys, like the AI bridge): each
 * task is a prompt you copy into any free AI chat + a strict Zod output
 * schema the pasted reply must satisfy + an apply() that only ever writes
 * additive rows (groups / group items / note markdown appends / one lesson
 * row through the catalogue's storeAiLesson — the same path AiStudio uses).
 *
 * The bridge-side task registry (src/lib/aibridge/tasks.ts) is being extended
 * by a parallel agent with the same task names; `bridgeTaskAvailable()`
 * feature-detects whether those have landed so the notes surface can also
 * route through the shared staged/undoable bridge when it exists. This module
 * never depends on it — it works standalone.
 */
import { z } from 'zod';
import { ulid } from 'ulid';
import { db, setMeta, getMeta } from '@/lib/db/db';
import { recordAudit } from '@/lib/audit/audit';
import { lookupWord } from '@/lib/dictionary/dictionary';
import { numberedToMarked } from '@/lib/pinyin/pinyin';
import { extractJsonFromText, validateLesson } from '@/lib/lessons/schema';
import { buildGenerationSpec, LESSON_GEN_SPEC_VERSION } from '@/lib/lessons/genspec';
import { storeAiLesson } from '@/lib/curriculum/catalogue';
import { TASK_SCHEMAS } from '@/lib/aibridge/tasks';
import { getNoteSectionMap, noteSectionKey } from './clips';
import type { LessonRow, NoteSectionRow, VocabGroupItem, VocabGroupRow } from '@/lib/domain/types';

/** Feature-detect whether the shared AI-bridge registry knows a task name. */
export function bridgeTaskAvailable(taskName: string): boolean {
  try {
    return Object.keys(TASK_SCHEMAS).includes(taskName);
  } catch {
    return false;
  }
}

export const NOTES_ORGANIZE_TASK = 'notes-organize';
export const NOTE_LESSON_TASK = 'note-lesson';

// ---------------------------------------------------------------------------
// Task 1 — notes-organize: propose groups + note enrichments
// ---------------------------------------------------------------------------

export const notesOrganizeSchema = z.object({
  groups: z
    .array(
      z.object({
        name: z.string().min(1),
        sectionName: z.string().min(1).optional(),
        description: z.string().optional(),
        items: z
          .array(
            z.object({
              entityType: z.enum(['character', 'word', 'structure']),
              key: z.string().min(1),
              personalNote: z.string().optional(),
            }),
          )
          .max(40),
      }),
    )
    .min(1)
    .max(12),
  noteEnrichments: z
    .array(
      z.object({
        noteTitle: z.string().min(1),
        appendMarkdown: z.string().min(1).max(4000),
      }),
    )
    .max(10)
    .optional(),
  rationale: z.string().min(1),
});

export type NotesOrganizeArtifact = z.infer<typeof notesOrganizeSchema>;

function notesOrganizeContract(): string {
  return `Return ONLY one JSON object:
{ "groups": [ { "name": string, "sectionName"?: string, "description"?: string,
    "items": [ { "entityType": "character"|"word"|"structure", "key": string, "personalNote"?: string } ] (max 40) } ] (1-12 groups),
  "noteEnrichments"?: [ { "noteTitle": string (MUST match an existing note title exactly), "appendMarkdown": string } ] (max 10),
  "rationale": string }
Constraints: only group items whose key appears in the provided material (unorganized items, existing groups, or note excerpts); keep existing group names when extending them; noteTitle must match a provided note title EXACTLY; appendMarkdown is a markdown fragment (headings, bullets) appended to that note — never a whole rewritten note.`;
}

/** Pack the workspace's unorganized material into the copy-out prompt. */
export async function buildNotesOrganizePrompt(): Promise<{ prompt: string; estimatedTokens: number }> {
  const [sections, groups, notes, sectionMap] = await Promise.all([
    db.noteSections.toArray(),
    db.vocabGroups.toArray(),
    db.notes.orderBy('updatedAt').reverse().limit(40).toArray(),
    getNoteSectionMap(),
  ]);

  const groupKeys = new Set<string>();
  for (const g of groups) for (const it of g.items) groupKeys.add(`${it.entityType}:${it.key}`);

  // Unorganized material A: confirmed extraction words that no group holds.
  const confirmed = await db.extractions.where('state').equals('confirmed').limit(200).toArray();
  const unorganizedWords: string[] = [];
  const seen = new Set<string>();
  for (const row of confirmed) {
    if (seen.has(row.value) || groupKeys.has(`word:${row.value}`) || groupKeys.has(`character:${row.value}`)) continue;
    seen.add(row.value);
    unorganizedWords.push(row.value);
    if (unorganizedWords.length >= 60) break;
  }

  const lines: string[] = [];
  lines.push('You are the study-hub organizer for HANZI LAB. Task: notes-organize.');
  lines.push('');
  lines.push('## CURRENT WORKSPACE');
  lines.push(`- Sections (${sections.length}): ${sections.map((s) => s.name).join('、') || '(none yet)'}`);
  if (groups.length) {
    lines.push(`- Groups (${groups.length}):`);
    for (const g of groups.slice(0, 24)) {
      const sec = g.sectionId ? sections.find((s) => s.id === g.sectionId)?.name : undefined;
      lines.push(
        `  · ${g.name}${sec ? ` (in ${sec})` : ''} — ${g.items.length} items: ${g.items
          .slice(0, 12)
          .map((it) => `${it.key}[${it.entityType}]`)
          .join('、')}`,
      );
    }
  } else {
    lines.push('- Groups: none yet');
  }
  lines.push(`- Notes (${notes.length}):`);
  for (const n of notes.slice(0, 20)) {
    const sec = sectionMap[n.id] ? sections.find((s) => s.id === sectionMap[n.id])?.name : undefined;
    lines.push(`  · "${n.title}"${sec ? ` (in ${sec})` : ' (no section)'}${n.tags.length ? ` #${n.tags.join(' #')}` : ''} — ${n.body.slice(0, 80).replace(/\s+/g, ' ')}`);
  }
  lines.push('');
  lines.push('## UNORGANIZED MATERIAL');
  if (unorganizedWords.length) {
    lines.push(`- Confirmed source words not in any group (${unorganizedWords.length}): ${unorganizedWords.join('、')}`);
  } else {
    lines.push('- No ungrouped confirmed source words.');
  }
  const unsectioned = notes.filter((n) => !sectionMap[n.id]).slice(0, 12);
  if (unsectioned.length) {
    lines.push(`- Notes without a section (${unsectioned.length}): ${unsectioned.map((n) => `"${n.title}"`).join('、')}`);
  }
  lines.push('');
  lines.push('## OUTPUT CONTRACT');
  lines.push(notesOrganizeContract());
  lines.push('');
  lines.push('Organize the material now. Return ONLY the JSON object.');
  const prompt = lines.join('\n');
  return { prompt, estimatedTokens: Math.ceil(prompt.length / 4) };
}

export function parseNotesOrganize(text: string): { ok: true; artifact: NotesOrganizeArtifact } | { ok: false; issues: string[] } {
  const json = extractJsonFromText(text);
  if (!json) {
    return { ok: false, issues: ['No JSON object found in the pasted text — copy the raw JSON reply from the AI chat.'] };
  }
  const parsed = notesOrganizeSchema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, issues: parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`) };
  }
  return { ok: true, artifact: parsed.data };
}

export type NotesOrganizeApplyReport = {
  createdSections: string[];
  createdGroups: string[];
  updatedGroups: string[];
  addedItems: number;
  enrichedNotes: string[];
  skipped: string[];
};

/**
 * Apply a validated notes-organize artifact — additive only:
 *  - new sections may be created for unknown sectionName values
 *  - existing groups with the same name get MISSING items appended (never
 *    removed); unknown group names create new groups
 *  - note enrichments append markdown to the EXACT matching note title;
 *    unmatched titles are skipped and reported, never guessed
 */
export async function applyNotesOrganize(artifact: NotesOrganizeArtifact): Promise<NotesOrganizeApplyReport> {
  const report: NotesOrganizeApplyReport = {
    createdSections: [],
    createdGroups: [],
    updatedGroups: [],
    addedItems: 0,
    enrichedNotes: [],
    skipped: [],
  };
  const now = Date.now();

  await db.transaction('rw', db.noteSections, db.vocabGroups, db.notes, async () => {
    const sections = await db.noteSections.toArray();
    const groups = await db.vocabGroups.toArray();
    const notes = await db.notes.toArray();
    const sectionByName = new Map<string, NoteSectionRow>();
    for (const s of sections) sectionByName.set(s.name.toLowerCase(), s);

    for (const proposed of artifact.groups) {
      // resolve section (create if the model proposed a new one)
      let sectionId: string | null | undefined;
      if (proposed.sectionName) {
        const found = sectionByName.get(proposed.sectionName.toLowerCase());
        if (found) {
          sectionId = found.id;
        } else {
          const row: NoteSectionRow = {
            id: ulid(),
            name: proposed.sectionName,
            createdAt: now,
            updatedAt: now,
          };
          await db.noteSections.put(row);
          sectionByName.set(row.name.toLowerCase(), row);
          report.createdSections.push(row.name);
          sectionId = row.id;
        }
      }

      const existing = groups.find((g) => g.name.toLowerCase() === proposed.name.toLowerCase());
      if (existing) {
        const have = new Set(existing.items.map((it) => `${it.entityType}:${it.key}`));
        const additions: VocabGroupItem[] = [];
        for (const item of proposed.items) {
          if (have.has(`${item.entityType}:${item.key}`)) continue;
          additions.push({
            entityType: item.entityType,
            key: item.key,
            personalNote: item.personalNote,
            addedAt: now,
          });
        }
        if (additions.length) {
          await db.vocabGroups.update(existing.id, {
            items: [...existing.items, ...additions],
            updatedAt: now,
          });
          existing.items.push(...additions);
          report.updatedGroups.push(existing.name);
          report.addedItems += additions.length;
        } else {
          report.skipped.push(`group "${existing.name}": nothing new to add`);
        }
      } else {
        const row: VocabGroupRow = {
          id: ulid(),
          name: proposed.name,
          sectionId: sectionId ?? null,
          description: proposed.description,
          items: proposed.items.map((item) => ({
            entityType: item.entityType,
            key: item.key,
            personalNote: item.personalNote,
            addedAt: now,
          })),
          createdAt: now,
          updatedAt: now,
        };
        await db.vocabGroups.put(row);
        groups.push(row);
        report.createdGroups.push(row.name);
        report.addedItems += row.items.length;
      }
    }

    const enrichedTitles = new Set<string>();
    for (const enrich of artifact.noteEnrichments ?? []) {
      const note = notes.find((n) => n.title === enrich.noteTitle);
      if (!note) {
        report.skipped.push(`note "${enrich.noteTitle}": no exact title match — not touched`);
        continue;
      }
      if (enrichedTitles.has(note.id)) {
        report.skipped.push(`note "${note.title}": enriched once already — later duplicate proposal skipped`);
        continue;
      }
      enrichedTitles.add(note.id);
      const block = note.body.trim()
        ? `\n\n---\n\n<!-- ai:notes-organize ${now} -->\n${enrich.appendMarkdown.trim()}`
        : `<!-- ai:notes-organize ${now} -->\n${enrich.appendMarkdown.trim()}`;
      await db.notes.update(note.id, { body: note.body + block, updatedAt: now });
      report.enrichedNotes.push(note.title);
    }
  });

  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'notes-organize-applied',
    subject: 'notes-organize',
    detail: `Applied notes-organize artifact — ${report.createdGroups.length} group(s) created, ${report.updatedGroups.length} extended, ${report.addedItems} item(s) added, ${report.enrichedNotes.length} note(s) enriched.`,
  });
  return report;
}

// ---------------------------------------------------------------------------
// Task 2 — note-lesson: generate a lesson from a group or a note
// ---------------------------------------------------------------------------

export type NoteLessonSource =
  | { kind: 'group'; groupId: string }
  | { kind: 'note'; noteId: string };

/** Enrich group items with dictionary pinyin/meaning for the prompt. */
async function describeGroupItems(group: VocabGroupRow): Promise<string[]> {
  const out: string[] = [];
  for (const item of group.items.slice(0, 40)) {
    let dictLine = '';
    if (item.entityType === 'word' || item.entityType === 'character') {
      try {
        const dict = await lookupWord(item.key);
        if (dict) {
          const pinyin = numberedToMarked(dict.r[0]?.p ?? '');
          const meaning = dict.r[0]?.d[0];
          dictLine = ` (${pinyin}${meaning ? ` — ${meaning}` : ''})`;
        }
      } catch {
        // dictionary unavailable — fall back to the personal note only
      }
    }
    const note = item.personalNote ? ` [note: ${item.personalNote}]` : '';
    const from = item.sourceLessonId ? ` [saved from lesson ${item.sourceLessonId}]` : '';
    out.push(`- ${item.key}${dictLine}${note}${from} (${item.entityType})`);
  }
  return out;
}

/** Build the copy-out prompt for a lesson from a group or a note. */
export async function buildNoteLessonPrompt(
  source: NoteLessonSource,
): Promise<{ prompt: string; estimatedTokens: number; sourceLabel: string }> {
  const lines: string[] = [];
  lines.push('You are a Mandarin curriculum tutor generating a lesson from the learner’s own study material (task: note-lesson).');
  lines.push('');
  if (source.kind === 'group') {
    const group = await db.vocabGroups.get(source.groupId);
    if (!group) throw new Error('That group no longer exists — nothing was generated.');
    const sections = await db.noteSections.toArray();
    const section = group.sectionId ? sections.find((s) => s.id === group.sectionId) : undefined;
    lines.push(`## STUDY GROUP: ${group.name}${section ? ` (in ${section.name})` : ''} — ${group.items.length} items`);
    if (group.description) lines.push(`Description: ${group.description}`);
    lines.push('Items (word/character keys are the lesson’s mandatory target vocabulary):');
    lines.push(...(await describeGroupItems(group)));
    lines.push('');
    lines.push('## OUTPUT CONTRACT');
    lines.push(buildGenerationSpec());
    lines.push('');
    lines.push(
      'Generate the lesson now. Return ONLY the JSON object. Every word/character item above MUST appear in targetVocab (structures become grammarRefs / blocks); teach exactly this material.',
    );
    const prompt = lines.join('\n');
    return { prompt, estimatedTokens: Math.ceil(prompt.length / 4), sourceLabel: group.name };
  }
  const note = await db.notes.get(source.noteId);
  if (!note) throw new Error('That note no longer exists — nothing was generated.');
  lines.push(`## STUDY NOTE: ${note.title}${note.tags.length ? ` (#${note.tags.join(' #')})` : ''}`);
  lines.push('');
  lines.push('Note body (excerpt):');
  lines.push(note.body.slice(0, 2400));
  lines.push('');
  lines.push('## OUTPUT CONTRACT');
  lines.push(buildGenerationSpec());
  lines.push('');
  lines.push(
    'Generate the lesson now. Return ONLY the JSON object. Choose targetVocab from the Chinese content of this note (prioritize its frequent hanzi/words); grammarRefs from its structures.',
  );
  const prompt = lines.join('\n');
  return { prompt, estimatedTokens: Math.ceil(prompt.length / 4), sourceLabel: note.title };
}

export type NoteLessonValidation =
  | { ok: true; lesson: LessonRow; warnings: string[] }
  | { ok: false; issues: string[] };

/**
 * Validate the AI's pasted lesson reply WITHOUT writing anything: extract the
 * JSON, run the app-wide lesson schema (Zod + semantic checks). The caller
 * previews the result and stores it separately via storeNoteLesson.
 */
export async function validateNoteLessonText(text: string): Promise<NoteLessonValidation> {
  const json = extractJsonFromText(text);
  if (!json || Array.isArray(json)) {
    return { ok: false, issues: ['No JSON object found in the pasted text — copy the raw JSON reply from the AI chat.'] };
  }
  const obj = json as Record<string, unknown>;
  // import-time normalization (same as the handoff importer): fresh timestamps,
  // honest provenance — never trust pasted timestamps
  const now = Date.now();
  obj.createdAt = now;
  obj.updatedAt = now;
  obj.source = 'manual-import';
  obj.promptVersion = LESSON_GEN_SPEC_VERSION;
  obj.provenance = { ...(obj.provenance as object | undefined), importedBy: 'manual-paste' as const };
  const verdict = await validateLesson(obj, {
    dictionaryHas: async (w) => Boolean(await lookupWord(w).catch(() => undefined)),
  });
  if (!verdict.ok || !verdict.lesson) {
    const issues = [...verdict.zodIssues, ...verdict.semanticIssues.filter((i) => i.severity === 'error').map((i) => i.message)];
    return issues.length ? { ok: false, issues } : { ok: false, issues: ['Lesson validation failed for an unknown reason.'] };
  }
  return {
    ok: true,
    lesson: verdict.lesson as unknown as LessonRow,
    warnings: verdict.semanticIssues.filter((i) => i.severity !== 'error').map((i) => i.message),
  };
}

export type NoteLessonStoreResult =
  | { ok: true; lessonId: string; warnings: string[] }
  | { ok: false; issues: string[]; duplicate?: boolean };

/**
 * Store an ALREADY-VALIDATED lesson through storeAiLesson — the same
 * bookkeeping path AiStudio uses (dedupe check, kind 'practice', generation
 * history, LessonGenerated event) — and write the origin meta linking the
 * lesson back to its group/note for the "Saved From Lessons" tab.
 */
export async function storeNoteLesson(
  lesson: LessonRow,
  source: NoteLessonSource,
  opts: { force?: boolean } = {},
): Promise<NoteLessonStoreResult> {
  try {
    const out = await storeAiLesson(lesson, { force: opts.force });
    if (!out.ok) {
      if (out.kind === 'duplicate') return { ok: false, issues: out.issues, duplicate: true };
      return { ok: false, issues: out.issues };
    }
    // origin meta: noteLesson:group:<id> / noteLesson:note:<id> → lesson ids
    const metaKey = `noteLesson:${source.kind}:${source.kind === 'group' ? source.groupId : source.noteId}`;
    const prev = await getMeta<{ lessonIds: string[] }>(metaKey);
    await setMeta(metaKey, {
      lessonIds: [...new Set([...(prev?.lessonIds ?? []), out.lessonId])],
      updatedAt: Date.now(),
    });
    return { ok: true, lessonId: out.lessonId, warnings: [] };
  } catch (err) {
    return { ok: false, issues: [err instanceof Error ? err.message : 'Storing the lesson failed — nothing was written.'] };
  }
}

/** Read the origin meta rows (both kinds) for the "Saved From Lessons" tab. */
export async function loadNoteLessonOrigins(): Promise<
  { key: string; kind: 'group' | 'note'; sourceId: string; lessonIds: string[]; updatedAt: number }[]
> {
  const rows = await db.meta.where('key').startsWith('noteLesson:').toArray();
  const out: { key: string; kind: 'group' | 'note'; sourceId: string; lessonIds: string[]; updatedAt: number }[] = [];
  for (const row of rows) {
    const m = /^noteLesson:(group|note):(.+)$/.exec(row.key);
    if (!m) continue;
    const value = row.value as { lessonIds?: string[]; updatedAt?: number } | undefined;
    if (!value || !Array.isArray(value.lessonIds)) continue;
    out.push({ key: row.key, kind: m[1] as 'group' | 'note', sourceId: m[2], lessonIds: value.lessonIds, updatedAt: value.updatedAt ?? 0 });
  }
  return out;
}

/** Re-exported so the notes surface can live-query the same mapping cheaply. */
export { noteSectionKey };
