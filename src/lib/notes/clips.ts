/**
 * HANZI LAB — Notes knowledge-layer save logic (workstream 5, /notes revamp).
 *
 * The pure-Dexie layer behind SaveToNotesPopover and the notes boards. The UI
 * stays thin: every mutation of db.notes / db.noteSections / db.vocabGroups
 * flows through these functions so the behavior is testable in isolation
 * (tests/notes-groups.test.ts) and multi-write paths run in Dexie
 * transactions.
 *
 * Note → Section assignment lives in db.meta under `noteSection:<noteId>`
 * (the same meta-key pattern textbookDetect.ts uses for
 * `textbookChapters:<docId>`) because NoteRow itself has no section field.
 */
import { ulid } from 'ulid';
import { db } from '@/lib/db/db';
import { recordAudit } from '@/lib/audit/audit';
import { addWordToReview } from '@/lib/fsrs/fsrs';
import type { NoteRow, NoteSectionRow, VocabGroupItem, VocabGroupRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Shared payload contract (re-exported by SaveToNotesPopover for D/F/E agents)
// ---------------------------------------------------------------------------

export type SaveToNotesPayload =
  | { kind: 'structure'; formula: string; explanation?: string }
  | { kind: 'example'; zh: string; pinyin?: string; en?: string }
  | { kind: 'contrast'; wrong: string; right: string; why?: string }
  | { kind: 'vocab'; word: string; pinyin?: string; meaning?: string }
  | { kind: 'character'; char: string }
  | { kind: 'dialogue-line'; speaker?: string; zh: string; en?: string };

/** Where a payload should land. One of these is what `saveToNotes` takes. */
export type SaveTarget =
  | { type: 'note'; noteId: string }
  | { type: 'section'; sectionId: string }
  | { type: 'group'; groupId: string }
  | { type: 'new-note'; title: string; sectionId?: string | null }
  | { type: 'new-group'; name: string; sectionId?: string | null };

export type SaveResult = { ok: true; message: string } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Payload → markdown / vocab-group-item mapping
// ---------------------------------------------------------------------------

/** Short one-line label of a clip, used for auto note titles. */
export function payloadLabel(p: SaveToNotesPayload): string {
  switch (p.kind) {
    case 'structure':
      return p.formula;
    case 'example':
      return p.zh;
    case 'contrast':
      return `${p.wrong} → ${p.right}`;
    case 'vocab':
      return p.word;
    case 'character':
      return p.char;
    case 'dialogue-line':
      return p.zh;
  }
}

/** Markdown block appended to a note body when saving this clip to a note. */
export function payloadToMarkdown(p: SaveToNotesPayload): string {
  const bits = (parts: (string | undefined)[]): string[] =>
    parts.filter((x): x is string => !!x && !!x.trim());
  switch (p.kind) {
    case 'structure':
      return [`### Structure — ${p.formula}`, ...bits([p.explanation])].join('\n');
    case 'example':
      return `- 例 ${bits([p.zh, p.pinyin ? `(${p.pinyin})` : undefined, p.en]).join(' ')}`;
    case 'contrast':
      return [`- ✗ ${p.wrong} → ✓ ${p.right}`, ...bits([p.why])].join(' — ');
    case 'vocab':
      return `- **${p.word}** ${bits([p.pinyin, p.meaning]).join(' · ')}`;
    case 'character':
      return `- 汉 **${p.char}**`;
    case 'dialogue-line': {
      const speaker = p.speaker ? `${p.speaker}：` : '';
      return `- ${speaker}${p.zh}${p.en ? ` — ${p.en}` : ''}`;
    }
  }
}

/**
 * Map a payload to a VocabGroupItem. entityType comes from the payload kind:
 * vocab → word, character → character, and sentences/structures (structure,
 * example, contrast, dialogue-line) → 'structure' with the sentence /
 * formula as the key (VocabGroupItem.key is a free-form entity key).
 */
export function payloadToGroupItem(
  p: SaveToNotesPayload,
): Pick<VocabGroupItem, 'entityType' | 'key' | 'personalNote'> {
  switch (p.kind) {
    case 'structure':
      return { entityType: 'structure', key: p.formula, personalNote: p.explanation };
    case 'vocab': {
      const note = [p.pinyin, p.meaning].filter(Boolean).join(' — ');
      return { entityType: 'word', key: p.word, personalNote: note || undefined };
    }
    case 'character':
      return { entityType: 'character', key: p.char };
    case 'example':
      return {
        entityType: 'structure',
        key: p.zh,
        personalNote: [p.pinyin, p.en].filter(Boolean).join(' — ') || undefined,
      };
    case 'contrast':
      return { entityType: 'structure', key: `${p.wrong} → ${p.right}`, personalNote: p.why };
    case 'dialogue-line':
      return {
        entityType: 'structure',
        key: p.zh,
        personalNote: [p.speaker, p.en].filter(Boolean).join(' — ') || undefined,
      };
  }
}

// ---------------------------------------------------------------------------
// Note ↔ section assignment (db.meta `noteSection:<noteId>`)
// ---------------------------------------------------------------------------

export const noteSectionKey = (noteId: string) => `noteSection:${noteId}`;

/** Read the full note → sectionId map in one meta scan (live queries use this). */
export async function getNoteSectionMap(): Promise<Record<string, string>> {
  const rows = await db.meta.where('key').startsWith('noteSection:').toArray();
  const out: Record<string, string> = {};
  for (const row of rows) {
    const noteId = row.key.slice('noteSection:'.length);
    if (typeof row.value === 'string' && row.value) out[noteId] = row.value;
  }
  return out;
}

export async function getNoteSectionId(noteId: string): Promise<string | null> {
  const row = await db.meta.get(noteSectionKey(noteId));
  return typeof row?.value === 'string' && row.value ? row.value : null;
}

/** Assign or unassign (null) a note's section. */
export async function setNoteSection(noteId: string, sectionId: string | null): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    if (sectionId) await db.meta.put({ key: noteSectionKey(noteId), value: sectionId });
    else await db.meta.delete(noteSectionKey(noteId));
  });
}

// ---------------------------------------------------------------------------
// Create / mutate helpers (notes, sections, groups)
// ---------------------------------------------------------------------------

export async function createNote(input: {
  title: string;
  body?: string;
  tags?: string[];
  sectionId?: string | null;
  documentId?: string;
}): Promise<NoteRow> {
  const now = Date.now();
  const row: NoteRow = {
    id: ulid(),
    title: input.title.trim() || 'Untitled note',
    body: input.body ?? '',
    tags: input.tags ?? [],
    documentId: input.documentId,
    createdAt: now,
    updatedAt: now,
  };
  await db.transaction('rw', db.notes, db.meta, async () => {
    await db.notes.put(row);
    if (input.sectionId) await db.meta.put({ key: noteSectionKey(row.id), value: input.sectionId });
  });
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'note-created',
    subject: row.id,
    detail: `Note "${row.title}" created${input.sectionId ? ' in a section' : ''}`,
  });
  return row;
}

export async function deleteNote(noteId: string): Promise<void> {
  await db.transaction('rw', db.notes, db.meta, async () => {
    await db.notes.delete(noteId);
    await db.meta.delete(noteSectionKey(noteId));
  });
}

export async function createSection(input: {
  name: string;
  description?: string;
  colorAccent?: string;
}): Promise<NoteSectionRow> {
  const now = Date.now();
  const row: NoteSectionRow = {
    id: ulid(),
    name: input.name.trim(),
    description: input.description?.trim() || undefined,
    colorAccent: input.colorAccent,
    createdAt: now,
    updatedAt: now,
  };
  if (!row.name) throw new Error('A section needs a name.');
  await db.noteSections.put(row);
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'note-section-created',
    subject: row.id,
    detail: `Section "${row.name}" created`,
  });
  return row;
}

export async function updateSection(
  id: string,
  patch: { name?: string; description?: string; colorAccent?: string },
): Promise<void> {
  await db.noteSections.update(id, { ...patch, updatedAt: Date.now() });
}

/**
 * Delete a section WITHOUT deleting its content: every group's sectionId is
 * nulled and every note's assignment is cleared (groups/notes stay).
 */
export async function deleteSection(id: string): Promise<{ groups: number; notes: number }> {
  let groups = 0;
  let notes = 0;
  await db.transaction('rw', db.noteSections, db.vocabGroups, db.meta, async () => {
    const inSection = await db.vocabGroups.where('sectionId').equals(id).toArray();
    for (const g of inSection) {
      await db.vocabGroups.update(g.id, { sectionId: null, updatedAt: Date.now() });
      groups++;
    }
    const metas = await db.meta.where('key').startsWith('noteSection:').toArray();
    for (const m of metas) {
      if (m.value === id) {
        await db.meta.delete(m.key);
        notes++;
      }
    }
    await db.noteSections.delete(id);
  });
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'note-section-deleted',
    subject: id,
    detail: `Section deleted — ${groups} group(s) and ${notes} note(s) unassigned, nothing removed.`,
  });
  return { groups, notes };
}

export async function createGroup(input: {
  name: string;
  sectionId?: string | null;
  description?: string;
  colorAccent?: string;
}): Promise<VocabGroupRow> {
  const now = Date.now();
  const row: VocabGroupRow = {
    id: ulid(),
    name: input.name.trim(),
    sectionId: input.sectionId ?? null,
    description: input.description?.trim() || undefined,
    colorAccent: input.colorAccent,
    items: [],
    createdAt: now,
    updatedAt: now,
  };
  if (!row.name) throw new Error('A group needs a name.');
  await db.vocabGroups.put(row);
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'vocab-group-created',
    subject: row.id,
    detail: `Vocab group "${row.name}" created (${row.items.length} items)`,
  });
  return row;
}

export async function updateGroup(
  id: string,
  patch: { name?: string; description?: string; colorAccent?: string; sectionId?: string | null },
): Promise<void> {
  await db.vocabGroups.update(id, { ...patch, updatedAt: Date.now() });
}

export async function deleteGroup(id: string): Promise<void> {
  await db.vocabGroups.delete(id);
  await recordAudit({
    actor: 'user',
    category: 'lesson',
    action: 'vocab-group-deleted',
    subject: id,
    detail: 'Vocab group deleted (its items were group-local and go with it)',
  });
}

// ---------------------------------------------------------------------------
// Group items — add / remove / reorder / move between groups
// ---------------------------------------------------------------------------

function sameItem(
  a: Pick<VocabGroupItem, 'entityType' | 'key'>,
  b: Pick<VocabGroupItem, 'entityType' | 'key'>,
): boolean {
  return a.entityType === b.entityType && a.key === b.key;
}

export async function addGroupItem(
  groupId: string,
  entityType: VocabGroupItem['entityType'],
  key: string,
  personalNote?: string,
  sourceLessonId?: string,
): Promise<SaveResult> {
  const trimmed = key.trim();
  if (!trimmed) return { ok: false, error: 'The item key is empty — nothing to add.' };
  try {
    const tx = await db.transaction('rw', db.vocabGroups, async () => {
      const group = await db.vocabGroups.get(groupId);
      if (!group) return { kind: 'error' as const, error: 'Group not found — it may have been deleted.' };
      if (group.items.some((it) => sameItem(it, { entityType, key: trimmed }))) {
        return { kind: 'duplicate' as const, group };
      }
      const item: VocabGroupItem = {
        entityType,
        key: trimmed,
        personalNote: personalNote?.trim() || undefined,
        sourceLessonId: sourceLessonId?.trim() || undefined,
        addedAt: Date.now(),
      };
      await db.vocabGroups.update(groupId, { items: [...group.items, item], updatedAt: Date.now() });
      return { kind: 'added' as const, group, item };
    });
    if (tx.kind === 'error') return { ok: false, error: tx.error };
    if (tx.kind === 'duplicate') {
      return { ok: true, message: `“${trimmed}” is already in “${tx.group.name}” — nothing duplicated.` };
    }
    await recordAudit({
      actor: 'user',
      category: 'lesson',
      action: 'vocab-group-item-added',
      subject: `${groupId}:${trimmed}`,
      detail: `${entityType} "${trimmed}" added to group "${tx.group.name}"${sourceLessonId ? ` (from lesson ${sourceLessonId})` : ''}`,
    });
    return { ok: true, message: `“${trimmed}” added to “${tx.group.name}”.` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Adding the item failed.' };
  }
}

export async function removeGroupItem(
  groupId: string,
  entityType: VocabGroupItem['entityType'],
  key: string,
): Promise<void> {
  await db.transaction('rw', db.vocabGroups, async () => {
    const group = await db.vocabGroups.get(groupId);
    if (!group) return;
    await db.vocabGroups.update(groupId, {
      items: group.items.filter((it) => !sameItem(it, { entityType, key })),
      updatedAt: Date.now(),
    });
  });
}

/** Move an item up/down inside its group (index shift ± 1, clamped). */
export async function reorderGroupItem(groupId: string, index: number, dir: -1 | 1): Promise<void> {
  await db.transaction('rw', db.vocabGroups, async () => {
    const group = await db.vocabGroups.get(groupId);
    if (!group || index < 0 || index >= group.items.length) return;
    const target = index + dir;
    if (target < 0 || target >= group.items.length) return;
    const items = [...group.items];
    const [moved] = items.splice(index, 1);
    items.splice(target, 0, moved);
    await db.vocabGroups.update(groupId, { items, updatedAt: Date.now() });
  });
}

/** Move an item (entityType + key identifies it) from one group into another. */
export async function moveGroupItem(
  fromGroupId: string,
  entityType: VocabGroupItem['entityType'],
  key: string,
  toGroupId: string,
): Promise<{ ok: true; message: string } | { ok: false; error: string }> {
  if (fromGroupId === toGroupId) return { ok: false, error: 'The item is already in that group.' };
  try {
    const result = await db.transaction('rw', db.vocabGroups, async () => {
      const from = await db.vocabGroups.get(fromGroupId);
      const to = await db.vocabGroups.get(toGroupId);
      if (!from) return { ok: false as const, error: 'The source group no longer exists.' };
      if (!to) return { ok: false as const, error: 'The target group no longer exists.' };
      const index = from.items.findIndex((it) => sameItem(it, { entityType, key }));
      if (index < 0) return { ok: false as const, error: 'The item is no longer in the source group.' };
      if (to.items.some((it) => sameItem(it, { entityType, key }))) {
        return { ok: false as const, error: `“${key}” is already in “${to.name}” — nothing moved.` };
      }
      const [moved] = from.items.splice(index, 1);
      const item: VocabGroupItem = { ...moved, addedAt: Date.now() };
      await db.vocabGroups.put({ ...from, updatedAt: Date.now() });
      await db.vocabGroups.put({ ...to, items: [...to.items, item], updatedAt: Date.now() });
      return { ok: true as const, fromName: from.name, toName: to.name, key };
    });
    if (!result.ok) return result;
    await recordAudit({
      actor: 'user',
      category: 'lesson',
      action: 'vocab-group-item-moved',
      subject: `${fromGroupId}→${toGroupId}:${key}`,
      detail: `${entityType} "${key}" moved from "${result.fromName}" to "${result.toName}"`,
    });
    return { ok: true, message: `“${key}” moved to “${result.toName}”.` };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Moving the item failed.' };
  }
}

// ---------------------------------------------------------------------------
// Practice-in-review hand-off (GroupsBoard "Practice in Review")
// ---------------------------------------------------------------------------

/**
 * Documented hand-off key for a group-scoped review session: the /review page
 * does not accept group filter params yet, so "Practice in Review" (a) ensures
 * every word/character item of the group has an FSRS card (the real effect)
 * and (b) writes the group's items here so a future group-scoped review
 * session can consume them as-is.
 */
export const PRACTICE_GROUP_KEY = 'hanzi:notes:practice-group';

/**
 * Queue a vocab group for review: idempotently ensures an FSRS review card for
 * every word/character item (addWordToReview → ensureItem + ensureReviewCard,
 * both additive and idempotent), records the documented sessionStorage
 * hand-off, and reports what happened. Structure items are skipped honestly —
 * they are studied in lessons, not scheduled as cards.
 */
export async function queueGroupForReview(
  group: VocabGroupRow,
): Promise<{ queued: number; skipped: number; storageWritten: boolean }> {
  let queued = 0;
  let skipped = 0;
  for (const item of group.items) {
    if (item.entityType === 'word' || item.entityType === 'character') {
      await addWordToReview(item.key, { type: item.entityType });
      queued++;
    } else {
      skipped++;
    }
  }
  let storageWritten = false;
  try {
    window.sessionStorage.setItem(
      PRACTICE_GROUP_KEY,
      JSON.stringify({
        groupId: group.id,
        name: group.name,
        items: group.items.map((it) => ({ entityType: it.entityType, key: it.key })),
        at: Date.now(),
      }),
    );
    storageWritten = true;
  } catch {
    // sessionStorage unavailable (private mode) — the queued cards are the real effect
  }
  await recordAudit({
    actor: 'user',
    category: 'review',
    action: 'group-queued-for-review',
    subject: group.id,
    detail: `Queued ${queued} word/character item(s) of group "${group.name}" for FSRS review (${skipped} structure item(s) skipped).`,
  });
  return { queued, skipped, storageWritten };
}

// ---------------------------------------------------------------------------
// saveToNotes — the popover's engine (also the import surface for the AI apply)
// ---------------------------------------------------------------------------

/**
 * Save a clip payload to the chosen target:
 *  - note    → append the markdown block to that note
 *  - section → create a NEW note in that section holding the clip
 *  - group   → append a VocabGroupItem (entityType+key mapped from the payload,
 *             sourceLessonId backlink preserved)
 *  - new-note / new-group → create the container first, then the same paths
 */
export async function saveToNotes(
  target: SaveTarget,
  payload: SaveToNotesPayload,
  sourceLessonId?: string,
): Promise<SaveResult> {
  const md = payloadToMarkdown(payload);
  const label = payloadLabel(payload);
  try {
    switch (target.type) {
      case 'note': {
        const note = await db.notes.get(target.noteId);
        if (!note) return { ok: false, error: 'That note no longer exists — nothing was changed.' };
        const body = note.body.trim() ? `${note.body}\n\n${md}` : md;
        await db.notes.update(target.noteId, { body, updatedAt: Date.now() });
        await recordAudit({
          actor: 'user',
          category: 'lesson',
          action: 'note-clip-appended',
          subject: target.noteId,
          detail: `Clip "${label}" appended to note "${note.title}"`,
        });
        return { ok: true, message: `Saved to “${note.title}”.` };
      }
      case 'section': {
        const section = await db.noteSections.get(target.sectionId);
        if (!section) return { ok: false, error: 'That section no longer exists — nothing was created.' };
        const row = await createNote({ title: `Clip — ${label}`, body: md, sectionId: section.id });
        return { ok: true, message: `New note “${row.title}” created in ${section.name}.` };
      }
      case 'group': {
        const mapped = payloadToGroupItem(payload);
        return addGroupItem(target.groupId, mapped.entityType, mapped.key, mapped.personalNote, sourceLessonId);
      }
      case 'new-note': {
        const row = await createNote({
          title: target.title.trim() || `Clip — ${label}`,
          body: md,
          sectionId: target.sectionId ?? null,
        });
        return { ok: true, message: `New note “${row.title}” created${target.sectionId ? ' in its section' : ''}.` };
      }
      case 'new-group': {
        const group = await createGroup({
          name: target.name.trim() || `Group — ${label}`,
          sectionId: target.sectionId ?? null,
        });
        const mapped = payloadToGroupItem(payload);
        await addGroupItem(group.id, mapped.entityType, mapped.key, mapped.personalNote, sourceLessonId);
        return { ok: true, message: `New group “${group.name}” created with “${label}”.` };
      }
    }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Saving the clip failed.' };
  }
}
