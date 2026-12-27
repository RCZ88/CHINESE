/**
 * Workstream 5 tests — the notes knowledge layer behind the /notes revamp:
 *  - Section → Note-in-section → Group creation round-trips through Dexie v7
 *  - saveToNotes (the SaveToNotesPopover engine): note append, section note
 *    creation, group item append with sourceLessonId backlink, new-note and
 *    new-group targets
 *  - reload-from-db persistence after every mutation
 *  - moving an item between groups (transactional move)
 *  - notes-organize apply: groups created/extended + note markdown appended
 * fake-indexeddb + window global per tests/setup.ts (same as db-v7 tests).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  PRACTICE_GROUP_KEY,
  addGroupItem,
  createGroup,
  createNote,
  createSection,
  getNoteSectionId,
  getNoteSectionMap,
  moveGroupItem,
  queueGroupForReview,
  saveToNotes,
} from '@/lib/notes/clips';
import { applyNotesOrganize, parseNotesOrganize } from '@/lib/notes/ai';
import type { NoteSectionRow, VocabGroupRow } from '@/lib/domain/types';

beforeEach(async () => {
  await Promise.all([
    db.noteSections.clear(),
    db.vocabGroups.clear(),
    db.notes.clear(),
    db.meta.clear(),
    db.extractions.clear(),
    db.learnerItems.clear(),
    db.reviewCards.clear(),
  ]);
});

describe('notes knowledge layer — sections, notes, groups', () => {
  it('creates a Section, a Note inside it, and a Group; all persist on reload', async () => {
    // 1 — section
    const section = await createSection({ name: 'Grammar Patterns', description: 'structures I keep forgetting', colorAccent: 'ochre' });
    expect(section.name).toBe('Grammar Patterns');
    expect(await db.noteSections.get(section.id)).toBeTruthy();

    // 2 — note assigned to the section (meta mapping `noteSection:<id>`)
    const note = await createNote({ title: '把 sentences', body: '把 + object + verb…', tags: ['grammar'], sectionId: section.id });
    expect(await db.notes.get(note.id)).toBeTruthy();
    expect(await getNoteSectionId(note.id)).toBe(section.id);
    const map = await getNoteSectionMap();
    expect(map[note.id]).toBe(section.id);

    // 3 — group
    const group = await createGroup({ name: 'Particle 着 examples', sectionId: section.id, colorAccent: 'jade' });
    expect((await db.vocabGroups.get(group.id))?.name).toBe('Particle 着 examples');
    const reloaded = await db.vocabGroups.where('sectionId').equals(section.id).toArray();
    expect(reloaded).toHaveLength(1);

    // reload from a fresh query — everything still there
    expect((await db.noteSections.toArray()).length).toBe(1);
    expect((await db.notes.toArray()).length).toBe(1);
    expect((await db.vocabGroups.toArray()).length).toBe(1);
  });

  it('adds items to a group and persists them (incl. sourceLessonId backlink)', async () => {
    const group = await createGroup({ name: 'Confusing tone-3 words' });
    const res = await addGroupItem(group.id, 'word', '可以', 'kě yǐ — can/may', 'lesson-42');
    expect(res.ok).toBe(true);
    const reloaded = (await db.vocabGroups.get(group.id)) as VocabGroupRow;
    expect(reloaded.items).toHaveLength(1);
    expect(reloaded.items[0]).toMatchObject({
      entityType: 'word',
      key: '可以',
      personalNote: 'kě yǐ — can/may',
      sourceLessonId: 'lesson-42',
    });

    // duplicate add is refused honestly (no silent second row)
    const again = await addGroupItem(group.id, 'word', '可以');
    expect(again.ok).toBe(true);
    if (again.ok) expect(again.message).toContain('already in');
    expect((await db.vocabGroups.get(group.id))?.items).toHaveLength(1);
  });
});

describe('saveToNotes — the SaveToNotesPopover engine', () => {
  it('payload → markdown append on an existing note', async () => {
    const note = await createNote({ title: 'Travel log', body: 'Existing body.' });
    const res = await saveToNotes(
      { type: 'note', noteId: note.id },
      { kind: 'vocab', word: '旅行', pinyin: 'lǚ xíng', meaning: 'to travel' },
      'lesson-7',
    );
    expect(res.ok).toBe(true);
    const reloaded = await db.notes.get(note.id);
    expect(reloaded?.body).toContain('Existing body.');
    expect(reloaded?.body).toContain('旅行');
    expect(reloaded?.body).toContain('lǚ xíng');
  });

  it('payload → group item with the sourceLessonId backlink preserved', async () => {
    const group = await createGroup({ name: 'Connectors for speaking' });
    const res = await saveToNotes(
      { type: 'group', groupId: group.id },
      { kind: 'example', zh: '虽然下雨，但是我还去。', pinyin: 'suīrán xià yǔ…', en: 'although it rains…' },
      'lesson-9',
    );
    expect(res.ok).toBe(true);
    const reloaded = (await db.vocabGroups.get(group.id)) as VocabGroupRow;
    expect(reloaded.items).toHaveLength(1);
    expect(reloaded.items[0]).toMatchObject({
      entityType: 'structure',
      key: '虽然下雨，但是我还去。',
      sourceLessonId: 'lesson-9',
    });
    expect(reloaded.items[0].personalNote).toContain('suīrán');
  });

  it('payload → section target creates a NEW note inside that section', async () => {
    const section: NoteSectionRow = await createSection({ name: 'Mistake Log' });
    const res = await saveToNotes(
      { type: 'section', sectionId: section.id },
      { kind: 'contrast', wrong: '我很了解这件事。', right: '我很清楚这件事。', why: '了解 = progressive understanding' },
    );
    expect(res.ok).toBe(true);
    const notes = await db.notes.toArray();
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain('Clip —');
    expect(notes[0].body).toContain('✗ 我很了解这件事。');
    expect(await getNoteSectionId(notes[0].id)).toBe(section.id);
  });

  it('new-note and new-group targets create the containers then fill them', async () => {
    const sec = await createSection({ name: 'HSK 3 Study' });
    const noteRes = await saveToNotes(
      { type: 'new-note', title: 'Dialogue chunks', sectionId: sec.id },
      { kind: 'dialogue-line', speaker: '店员', zh: '你要买什么？', en: 'What do you want to buy?' },
    );
    expect(noteRes.ok).toBe(true);
    const note = (await db.notes.toArray())[0];
    expect(note.title).toBe('Dialogue chunks');
    expect(note.body).toContain('店员：你要买什么？');
    expect(await getNoteSectionId(note.id)).toBe(sec.id);

    const groupRes = await saveToNotes(
      { type: 'new-group', name: 'AI & Tech Chinese', sectionId: sec.id },
      { kind: 'character', char: '码' },
    );
    expect(groupRes.ok).toBe(true);
    const group = (await db.vocabGroups.toArray())[0];
    expect(group.name).toBe('AI & Tech Chinese');
    expect(group.sectionId).toBe(sec.id);
    expect(group.items[0]).toMatchObject({ entityType: 'character', key: '码' });
  });

  it('each payload kind maps to the documented entityType + key', async () => {
    const group = await createGroup({ name: 'mapping checks' });
    await saveToNotes({ type: 'group', groupId: group.id }, { kind: 'vocab', word: '了解' });
    await saveToNotes({ type: 'group', groupId: group.id }, { kind: 'character', char: '了' });
    await saveToNotes({ type: 'group', groupId: group.id }, { kind: 'structure', formula: '一边…一边…', explanation: 'two simultaneous actions' });
    await saveToNotes({ type: 'group', groupId: group.id }, { kind: 'contrast', wrong: '在学', right: '正在学' });
    const items = (await db.vocabGroups.get(group.id))?.items ?? [];
    expect(items.map((i) => `${i.entityType}:${i.key}`).sort()).toEqual(
      ['character:了', 'structure:一边…一边…', 'structure:在学 → 正在学', 'word:了解'].sort(),
    );
  });
});

describe('moving an item between groups', () => {
  it('moves atomically: source loses it, target gains it', async () => {
    const from = await createGroup({ name: 'Inbox words' });
    const to = await createGroup({ name: 'Tone-3 words' });
    await addGroupItem(from.id, 'word', '买', 'mǎi');
    await addGroupItem(from.id, 'word', '很好', 'hěn hǎo');

    const res = await moveGroupItem(from.id, 'word', '很好', to.id);
    expect(res.ok).toBe(true);

    const fromRow = (await db.vocabGroups.get(from.id)) as VocabGroupRow;
    const toRow = (await db.vocabGroups.get(to.id)) as VocabGroupRow;
    expect(fromRow.items.map((i) => i.key)).toEqual(['买']);
    expect(toRow.items.map((i) => i.key)).toEqual(['很好']);
    expect(toRow.items[0].entityType).toBe('word');
  });

  it('refuses the move when the target already holds the item (nothing changes)', async () => {
    const from = await createGroup({ name: 'A' });
    const to = await createGroup({ name: 'B' });
    await addGroupItem(from.id, 'word', '学习');
    await addGroupItem(to.id, 'word', '学习');

    const res = await moveGroupItem(from.id, 'word', '学习', to.id);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toContain('already in');
    // both groups untouched
    expect((await db.vocabGroups.get(from.id))?.items).toHaveLength(1);
    expect((await db.vocabGroups.get(to.id))?.items).toHaveLength(1);
  });
});

describe('practice a group in review — the button engine', () => {
  it('queues word/character items as FSRS cards (idempotent) and writes the documented hand-off', async () => {
    const group = await createGroup({ name: 'Practice me' });
    await addGroupItem(group.id, 'word', '可以');
    await addGroupItem(group.id, 'character', '码');
    await addGroupItem(group.id, 'structure', '一边…一边…'); // not schedulable

    // reload the group row (createGroup's return predates the item adds)
    const fresh = (await db.vocabGroups.get(group.id)) as VocabGroupRow;
    const res = await queueGroupForReview(fresh);
    expect(res.queued).toBe(2);
    expect(res.skipped).toBe(1);

    // two learner items + two review cards exist for the schedulable items
    expect(await db.learnerItems.count()).toBe(2);
    expect(await db.reviewCards.count()).toBe(2);

    // idempotent: a second queue run adds nothing
    const again = await queueGroupForReview(fresh);
    expect(again.queued).toBe(2);
    expect(await db.reviewCards.count()).toBe(2);

    // documented sessionStorage hand-off written — Node test env has no
    // sessionStorage, where the honest result is storageWritten=false
    if (typeof window.sessionStorage !== 'undefined') {
      expect(window.sessionStorage.getItem(PRACTICE_GROUP_KEY)).toContain('"name":"Practice me"');
      window.sessionStorage.clear();
    } else {
      expect(res.storageWritten).toBe(false);
    }
  });
});

describe('notes-organize — parse + additive apply', () => {
  it('parses a valid artifact, applies groups + note enrichment additively', async () => {
    const note = await createNote({ title: 'HSK 3 words to sort', body: 'starter body' });
    const existing = await createGroup({ name: 'Connectors for speaking' });
    await addGroupItem(existing.id, 'word', '而且');

    const json = JSON.stringify({
      groups: [
        {
          name: 'Connectors for speaking',
          items: [
            { entityType: 'word', key: '而且' },
            { entityType: 'word', key: '但是', personalNote: 'but — contrast' },
          ],
        },
        { name: 'Tone-3 words', sectionName: 'Pronunciation', items: [{ entityType: 'word', key: '很好' }] },
      ],
      noteEnrichments: [{ noteTitle: 'HSK 3 words to sort', appendMarkdown: '### AI enrichment\n- grouped by connector usage' }],
      rationale: 'connectors vs tone sandhi',
    });

    const parsed = parseNotesOrganize(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const report = await applyNotesOrganize(parsed.artifact);
    expect(report.updatedGroups).toEqual(['Connectors for speaking']);
    expect(report.createdGroups).toEqual(['Tone-3 words']);
    expect(report.createdSections).toEqual(['Pronunciation']);
    expect(report.addedItems).toBe(2); // 但是 + 很好 (而且 already present)

    // existing group only gained 但是 — 而且 kept, nothing removed
    const allGroups = await db.vocabGroups.toArray();
    const connectors = allGroups.find((g) => g.name === 'Connectors for speaking') as VocabGroupRow;
    expect(connectors.items.map((i) => i.key).sort()).toEqual(['但是', '而且']);

    // new group lives under the newly created section
    const tone3 = allGroups.find((g) => g.name === 'Tone-3 words') as VocabGroupRow;
    const section = (await db.noteSections.toArray()).find((s) => s.name === 'Pronunciation');
    expect(tone3.sectionId).toBe(section?.id);

    // note enriched — original body preserved, markdown appended
    const enriched = await db.notes.get(note.id);
    expect(enriched?.body).toContain('starter body');
    expect(enriched?.body).toContain('### AI enrichment');
  });

  it('rejects a malformed artifact without touching the database', async () => {
    const bad = parseNotesOrganize('{"groups": []}'); // min(1) violated
    expect(bad.ok).toBe(false);
    if (bad.ok) return;
    expect(bad.issues.length).toBeGreaterThan(0);
    expect(await db.vocabGroups.count()).toBe(0);
    expect(await db.noteSections.count()).toBe(0);
  });
});
