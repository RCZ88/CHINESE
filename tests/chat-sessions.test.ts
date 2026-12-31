/**
 * AI chat session registry tests (v5 WS-3) — the two-tier prompt compiler
 * built on the aiChatSessions table (db v9):
 *  - ensureDefaultSession: exactly one active session, default profile shape.
 *  - createSession + switchActiveSession: exactly one active at any time.
 *  - markChatSynced: isInitialized + lastSyncedEventId + lesson-id set.
 *  - buildLeanAutonomyPrompt: 'No state changes since last sync.' for a fresh
 *    synced session; a completed lesson (updatedAt past the sync) shows up as
 *    a title delta.
 *  - buildTransferBriefing: the Master Transfer Briefing carries the network
 *    topology (lesson id + title), the capability manifest, and the exclusion
 *    contract — the exclusion list when the master switch is ON, an explicit
 *    "reteaching permitted" line when it is OFF.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  ensureDefaultSession,
  listSessions,
  createSession,
  switchActiveSession,
  renameSession,
  deleteSession,
  markChatSynced,
  buildLeanAutonomyPrompt,
  buildTransferBriefing,
} from '@/lib/aibridge/chat-sessions';
import { addExclusionItem, setExclusionMasterEnabled } from '@/lib/exclusions/store';

function lessonRow(id: string, title: string, updatedAt = 1) {
  return {
    id,
    schemaVersion: 1,
    title,
    level: 'HSK 3',
    source: 'ai-generated' as const,
    objectives: ['o'],
    prerequisites: [],
    targetVocab: [{ word: '学', pinyin: 'xué', meaning: 'to learn' }],
    grammarRefs: [],
    blocks: [{ type: 'core-intuition', id: `${id}_b1`, title: 'Int', body: 'x' }],
    createdAt: 1,
    updatedAt,
  };
}

beforeEach(async () => {
  await Promise.all([
    db.aiChatSessions.clear(),
    db.lessons.clear(),
    db.lessonProgress.clear(),
    db.lessonRelations.clear(),
    db.learnerItems.clear(),
    db.attempts.clear(),
    db.events.clear(),
    db.exclusionConfig.clear(),
    db.auditEvents.clear(),
    db.hskTracks.clear(),
    db.settings.clear(),
  ]);
});

// ---------------------------------------------------------------------------
// Registry CRUD
// ---------------------------------------------------------------------------

describe('chat session registry', () => {
  it('ensureDefaultSession creates exactly one ACTIVE default session on a fresh db', async () => {
    const active = await ensureDefaultSession();
    const rows = await db.aiChatSessions.toArray();
    expect(rows.length).toBe(1);
    expect(active.isActive).toBe(true);
    expect(active.name).toBe('My AI Chat');
    expect(active.providerLabel).toBe('ChatGPT');
    expect(active.isInitialized).toBe(false);
    // idempotent — a second call returns the same session, no duplicates
    const again = await ensureDefaultSession();
    expect(again.id).toBe(active.id);
    expect(await db.aiChatSessions.count()).toBe(1);
  });

  it('switchActiveSession keeps EXACTLY one active session', async () => {
    await ensureDefaultSession();
    const second = await createSession('Claude Deep-Dive', 'Claude');
    await switchActiveSession(second.id);
    const rows = await listSessions();
    expect(rows.filter((r) => r.isActive).length).toBe(1);
    expect(rows.find((r) => r.isActive)?.id).toBe(second.id);

    // switching back still leaves exactly one
    const first = rows.find((r) => r.id !== second.id);
    if (!first) throw new Error('missing first session');
    await switchActiveSession(first.id);
    const after = await listSessions();
    expect(after.filter((r) => r.isActive).length).toBe(1);
    expect(after.find((r) => r.isActive)?.id).toBe(first.id);
  });

  it('rename + delete: never deletes the last session; deleting the active one activates another', async () => {
    await ensureDefaultSession();
    const second = await createSession('Gemini', 'Gemini');
    await renameSession(second.id, 'Gemini Study');
    expect((await db.aiChatSessions.get(second.id))?.name).toBe('Gemini Study');

    // deleting the ACTIVE second session promotes the first back to active
    await switchActiveSession(second.id);
    await deleteSession(second.id);
    const rows = await listSessions();
    expect(rows.length).toBe(1);
    expect(rows[0].isActive).toBe(true);

    // the last session is never deleted
    await deleteSession(rows[0].id);
    expect(await db.aiChatSessions.count()).toBe(1);
  });

  it('markChatSynced sets isInitialized + the event cursor + the known lesson set', async () => {
    const s = await ensureDefaultSession();
    await db.lessons.put(lessonRow('les_a', 'Lesson A') as never);
    await markChatSynced(s.id);
    const row = await db.aiChatSessions.get(s.id);
    expect(row?.isInitialized).toBe(true);
    expect(typeof row?.lastSyncedAt).toBe('number');
    expect(row?.lastSyncedEventId).toBeTruthy();
    expect(row?.lastSyncedLessonIds).toContain('les_a');
  });
});

// ---------------------------------------------------------------------------
// Tier 1 — the lean continuation prompt
// ---------------------------------------------------------------------------

describe('buildLeanAutonomyPrompt', () => {
  it('emits "No state changes since last sync." for a freshly synced session', async () => {
    const s = await ensureDefaultSession();
    await markChatSynced(s.id);
    const synced = await db.aiChatSessions.get(s.id);
    if (!synced) throw new Error('missing session');

    const out = await buildLeanAutonomyPrompt({ session: synced });
    expect(out.prompt).toContain('No state changes since last sync.');
    expect(out.prompt).toContain('ai-autonomous-bundle');
    expect(out.estimatedTokens).toBeGreaterThan(0);
  });

  it('carries completed-lesson title deltas after activity past the sync cursor', async () => {
    const s = await ensureDefaultSession();
    await markChatSynced(s.id);
    const synced = await db.aiChatSessions.get(s.id);
    if (!synced) throw new Error('missing session');

    // a lesson completed AFTER the sync moment (updatedAt past lastSyncedAt)
    await db.lessons.put(lessonRow('les_new', 'Directional complections 起来', Date.now() + 5000) as never);
    await db.lessonProgress.put({
      lessonId: 'les_new',
      startedAt: Date.now(),
      updatedAt: Date.now() + 5000,
      completedBlockIds: ['les_new_b1'],
      exerciseResults: { les_new_b1: { correct: true, response: 'x', at: Date.now() } },
      completed: true,
    });

    const out = await buildLeanAutonomyPrompt({ session: synced, userRequest: 'Focus on listening' });
    expect(out.prompt).toContain('Directional complections 起来');
    expect(out.prompt).not.toContain('No state changes since last sync.');
    expect(out.prompt).toContain('Focus on listening');
  });
});

// ---------------------------------------------------------------------------
// Tier 2 — the Master Transfer Briefing
// ---------------------------------------------------------------------------

describe('buildTransferBriefing', () => {
  it('contains the network topology (lesson id + title), the capability manifest and the exclusion list', async () => {
    await db.lessons.put(lessonRow('les_topo', '把 sentences — object fronting') as never);
    await db.lessonRelations.put({
      id: 'rel_1',
      fromLessonId: 'les_topo',
      toLessonId: 'les_topo2',
      relation: 'continuation',

      relationType: 'continuation',
      createdAt: 1,
    });
    await db.lessons.put(lessonRow('les_topo2', '被 passive counterpart') as never);
    await addExclusionItem('把 frame', 'grammar', 'user', 'mastered in three lessons');

    const out = await buildTransferBriefing({ userRequest: 'Two lessons on travel' });
    expect(out.prompt).toContain('les_topo');
    expect(out.prompt).toContain('把 sentences — object fronting');
    expect(out.prompt).toContain('continuation'); // the typed edge is carried
    expect(out.prompt).toContain('SYSTEM CAPABILITY MANIFEST');
    expect(out.prompt).toContain('ai-autonomous-bundle');
    // exclusion list honored via effectiveExclusions + exclusionPromptLines
    expect(out.prompt).toContain('never teach these');
    expect(out.prompt).toContain('把 frame');
    expect(out.prompt).toContain('Two lessons on travel');
    expect(out.estimatedTokens).toBeGreaterThan(0);
  });

  it('says reteaching is permitted when the exclusion master switch is OFF', async () => {
    await db.lessons.put(lessonRow('les_x', 'Any lesson') as never);
    await addExclusionItem('把 frame', 'grammar');
    await setExclusionMasterEnabled(false);

    const out = await buildTransferBriefing();
    expect(out.prompt).toContain('reteaching');
    expect(out.prompt).not.toContain('never teach these');
  });
});
