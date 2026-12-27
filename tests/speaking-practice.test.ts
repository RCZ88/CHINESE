/**
 * Refinement pass §4 tests — AI speaking practice.
 *
 * Covers exactly what the instruction demands tests for:
 *  - schema validation of generated content (valid + malformed artifacts)
 *  - the single task contract listing every schema field (parity)
 *  - provider absence → the manual/offline path still compiles + validates
 *  - staged apply → db row → 1-click undo roundtrip (guardrail preserved)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  SPEAKING_PRACTICE_EXAMPLE,
  extractJsonFromText,
  speakingPracticeSchema,
  validateSpeakingPractice,
} from '@/lib/speech/practice';
import { jsonContractFor, TASK_SCHEMAS, parseTaskArtifact, diffForTask } from '@/lib/aibridge/tasks';
import { compileManualPrompt, stageManualPasted, applyChangeset, undoBatch, pendingChangesets, rejectChangeset } from '@/lib/aibridge/bridge';
import { db } from '@/lib/db/db';
import { ulid } from 'ulid';

// fake-indexeddb comes from tests/setup.ts
beforeEach(async () => {
  await db.stagedChangesets.clear();
  await db.aiActions.clear();
  await db.speakingExercises.clear();
});

describe('speaking practice schema (§4)', () => {
  it('validates the shipped example', () => {
    const res = speakingPracticeSchema.safeParse(SPEAKING_PRACTICE_EXAMPLE);
    expect(res.success).toBe(true);
  });

  it('rejects malformed artifacts with per-path issues', () => {
    const bad = validateSpeakingPractice({ id: 'x', title: 't' });
    expect(bad.ok).toBe(false);
    expect(bad.issues.some((i) => i.startsWith('prompt'))).toBe(true);
    expect(bad.issues.some((i) => i.startsWith('chinese'))).toBe(true);
    expect(bad.issues.some((i) => i.startsWith('vocabularyNotes'))).toBe(true);
  });

  it('rejects an invalid dimension enum value', () => {
    const bad = validateSpeakingPractice({ ...SPEAKING_PRACTICE_EXAMPLE, dimension: 'listening' });
    expect(bad.ok).toBe(false);
    expect(bad.issues.some((i) => i.includes('dimension'))).toBe(true);
  });

  it('extracts JSON from fenced and bare pasted AI text', () => {
    const obj = { id: 'a' };
    expect(extractJsonFromText('```json\n{"id":"a"}\n```')).toEqual(obj);
    expect(extractJsonFromText('Sure! Here it is: {"id":"a"} hope it helps')).toEqual(obj);
    expect(extractJsonFromText('no json at all')).toBeNull();
  });
});

describe('task registry integration (§4)', () => {
  it('speaking-practice is registered with its schema', () => {
    expect(TASK_SCHEMAS['speaking-practice']).toBe(speakingPracticeSchema);
    const res = parseTaskArtifact('speaking-practice', { id: 'x' });
    expect(res.ok).toBe(false);
    expect(res.issues.length).toBeGreaterThan(0);
    const good = parseTaskArtifact('speaking-practice', SPEAKING_PRACTICE_EXAMPLE);
    expect(good.ok).toBe(true);
  });

  it('the JSON contract names every schema field (contract parity)', () => {
    const contract = jsonContractFor('speaking-practice');
    for (const field of [
      'id', 'schemaVersion', 'title', 'level', 'prompt', 'chinese', 'pinyin', 'translation',
      'vocabularyNotes', 'toneFocus', 'grammarFocus', 'followUps', 'dimension', 'source', 'createdAt',
      'word', 'meaning', 'note',
    ]) {
      expect(contract).toContain(`"${field}"`);
    }
    // the three dimension values + honest constraints are spelled out
    expect(contract).toContain('pronunciation');
    expect(contract).toContain('tones');
    expect(contract).toContain('production');
    expect(contract).toContain('ONE natural spoken sentence');
  });

  it('diffForTask renders a speaking drill summary', () => {
    const d = diffForTask('speaking-practice', SPEAKING_PRACTICE_EXAMPLE);
    expect(d.summary).toContain('Speaking drill');
    expect(d.deletions).toEqual([]);
    expect(d.additions.some((a) => a.includes('Tone focus'))).toBe(true);
  });
});

describe('manual / offline path (§4 — provider absence)', () => {
  it('compiles a manual prompt embedding learner context + the speaking contract', () => {
    const compiled = compileManualPrompt({
      task: 'speaking-practice',
      intent: 'Generate one short structured speaking-practice exercise',
      context: {
        version: 2,
        level: 'HSK2',
        knownVocab: [{ word: '周末', state: 'learning' }],
        grammarTargets: ['请 embedded requests'],
        focus: 'weekend plans',
      },
    });
    expect(compiled.task).toBe('speaking-practice');
    expect(compiled.prompt).toContain('周末');
    expect(compiled.prompt).toContain('请 embedded requests');
    expect(compiled.prompt).toContain('Requested focus: weekend plans');
    expect(compiled.prompt).toContain('"vocabularyNotes"');
    expect(compiled.estimatedTokens).toBeGreaterThan(100);
  });
});

describe('staged apply → undo roundtrip (guardrails preserved, §4)', () => {
  it('stages a pasted speaking drill, applies it to db.speakingExercises, undoes cleanly', async () => {
    const pasted = `Here is the drill:\n\`\`\`json\n${JSON.stringify(SPEAKING_PRACTICE_EXAMPLE)}\n\`\`\``;
    const staged = await stageManualPasted('speaking-practice', pasted);
    expect(staged.ok).toBe(true);
    expect(staged.issues).toEqual([]);
    const id = staged.changeset!.id;
    const pending = await pendingChangesets();
    expect(pending.some((p) => p.id === id)).toBe(true);
    // diff preview: additive only
    const cs = await db.stagedChangesets.get(id);
    expect(cs?.diff.deletions).toEqual([]);
    expect(cs?.diff.summary).toContain('Speaking drill');

    // apply → row exists with the original JSON preserved
    const applied = await applyChangeset(id);
    expect(applied.ok).toBe(true);
    const row = await db.speakingExercises.get(SPEAKING_PRACTICE_EXAMPLE.id);
    expect(row).toBeTruthy();
    expect(row?.chinese).toBe(SPEAKING_PRACTICE_EXAMPLE.chinese);
    expect(row?.originalJson).toBeTruthy();

    // 1-click undo (by the action-row id, as the BridgeDrawer does) removes exactly this row
    const batches = await db.aiActions.toArray();
    expect(batches).toHaveLength(1);
    expect(await undoBatch(batches[0].id)).toEqual({ ok: true });
    expect(await db.speakingExercises.get(SPEAKING_PRACTICE_EXAMPLE.id)).toBeUndefined();
  });

  it('rejects a schema-invalid paste without staging anything', async () => {
    const before = await db.stagedChangesets.count();
    const staged = await stageManualPasted('speaking-practice', '{"id": "nope"}');
    expect(staged.ok).toBe(false);
    expect(staged.issues.length).toBeGreaterThan(0);
    expect(staged.changeset).toBeUndefined();
    expect(await db.stagedChangesets.count()).toBe(before);
  });

  it('rejecting a staged drill never writes a row', async () => {
    const pasted = JSON.stringify(SPEAKING_PRACTICE_EXAMPLE);
    const staged = await stageManualPasted('speaking-practice', pasted);
    expect(staged.ok).toBe(true);
    await rejectChangeset(staged.changeset!.id);
    expect(await db.speakingExercises.count()).toBe(0);
    expect((await db.stagedChangesets.get(staged.changeset!.id))?.status).toBe('rejected');
  });
});
