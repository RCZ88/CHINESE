/**
 * Context Management tests (repair §2, workstream AGENT-CTX):
 * pack import (clean DB, idempotency, conflicts, unresolved), export pack
 * score semantics + 11-dimension round-trip, backup-JSON parsing, and the
 * tolerant AI-text parser. fake-indexeddb + window global per tests/setup.ts.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db, getMeta } from '@/lib/db/db';
import { ensureItem, setDimensionState, getItem } from '@/lib/learner/model';
import { exportContextPack, buildAiContextText } from '@/lib/context/export';
import { planContextImport, applyContextImport } from '@/lib/context/import';
import { CONTEXT_FORMAT, CONTEXT_SCHEMA_VERSION } from '@/lib/context/schema';
import type { DictionaryWord, Dimension } from '@/lib/domain/types';

const OPTS = { label: 'test-import', conflictPolicy: 'keep-local' as const, dryRun: true };

function packText(items: unknown[]): string {
  return JSON.stringify({
    format: CONTEXT_FORMAT,
    schemaVersion: CONTEXT_SCHEMA_VERSION,
    exportedAt: 1700000000000,
    source: { app: 'HANZI LAB', origin: 'app-export' },
    scope: 'complete',
    items,
  });
}

function seedDict(words: [string, string, string][]): Promise<unknown> {
  const rows: DictionaryWord[] = words.map(([s, p, d]) => ({ s, r: [{ p, d: [d] }] }));
  return db.dictionaryWords.bulkPut(rows);
}

beforeEach(async () => {
  await Promise.all([
    db.learnerItems.clear(),
    db.reviewCards.clear(),
    db.reviewLogs.clear(),
    db.attempts.clear(),
    db.auditEvents.clear(),
    db.events.clear(),
    db.meta.clear(),
    db.dictionaryWords.clear(),
    db.lessons.clear(),
  ]);
});

describe('context pack import — clean DB', () => {
  it('creates items with correct states, updatedBy import, and NO attempts rows', async () => {
    const text = packText([
      { type: 'word', key: '学习', pinyin: 'xue2 xi2', meaning: 'to study', hsk: 1, dimensions: { overall: { state: 'mastered', score: 0.9, scoreKind: 'measured' } } },
      { type: 'character', key: '学', dimensions: { overall: { state: 'learning' } } },
      { type: 'grammar', key: 'ba-construction', structure: '把 + obj + verb', dimensions: { overall: { state: 'unseen' } } },
    ]);

    const plan = await planContextImport(text, OPTS);
    expect(plan.ok).toBe(true);
    expect(plan.detected).toBe('context-pack');
    expect(plan.formatVersion).toBe(1);
    expect(plan.counts).toEqual({ added: 3, updated: 0, unchanged: 0, conflicts: 0, unresolved: 0 });
    // the plan is a dry run — nothing written yet
    expect(await db.learnerItems.count()).toBe(0);

    const counts = await applyContextImport(plan, { ...OPTS, dryRun: false });
    expect(counts.added).toBe(3);
    expect(await db.learnerItems.count()).toBe(3);

    const word = await getItem('word', '学习');
    expect(word?.dimensions.overall?.state).toBe('mastered');
    expect(word?.dimensions.overall?.updatedBy).toBe('import');
    expect(word?.dimensions.overall?.sourceRef).toBe('context:test-import');
    expect(word?.sources.some((s) => s.kind === 'manual' && s.ref === 'context:test-import')).toBe(true);

    const character = await getItem('character', '学');
    expect(character?.dimensions.overall?.state).toBe('learning');
    expect(character?.dimensions.overall?.updatedBy).toBe('import');

    const grammar = await getItem('grammar', 'ba-construction');
    expect(grammar?.dimensions.overall?.state).toBe('unseen');
    expect(grammar?.dimensions.overall?.updatedBy).toBe('import');

    // imports NEVER create graded-attempt evidence
    expect(await db.attempts.count()).toBe(0);

    // ONE ContextImported event with the final counts
    const events = await db.events.toArray();
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('ContextImported');
    expect((events[0] as { added: number }).added).toBe(3);
    const audits = await db.auditEvents.toArray();
    expect(audits.some((a) => a.category === 'import' && a.action === 'context-import')).toBe(true);
  });

  it('capAtEncountered clamps imported states to encountered (baseline semantics)', async () => {
    const text = packText([
      { type: 'word', key: '学习', meaning: 'to study', dimensions: { overall: { state: 'mastered' } } },
    ]);
    const plan = await planContextImport(text, { ...OPTS, capAtEncountered: true });
    expect(plan.counts.added).toBe(1);
    const counts = await applyContextImport(plan, { ...OPTS, capAtEncountered: true, dryRun: false });
    expect(counts.added).toBe(1);
    const word = await getItem('word', '学习');
    expect(word?.dimensions.overall?.state).toBe('encountered');
    expect(word?.dimensions.overall?.updatedBy).toBe('import');
  });
});

describe('context pack import — idempotency', () => {
  it('importing the identical pack twice resolves to zero writes on the second run', async () => {
    const text = packText([
      { type: 'word', key: '学习', meaning: 'to study', dimensions: { overall: { state: 'mastered' } } },
      { type: 'character', key: '学', dimensions: { overall: { state: 'learning' } } },
      { type: 'grammar', key: 'ba-construction', dimensions: { overall: { state: 'unseen' } } },
    ]);

    const plan1 = await planContextImport(text, OPTS);
    const counts1 = await applyContextImport(plan1, { ...OPTS, dryRun: false });
    expect(counts1.added).toBe(3);
    expect(await db.learnerItems.count()).toBe(3);

    // hash recorded in db.meta (bounded list)
    const hashes = await getMeta<string[]>('contextImportHashes');
    expect(hashes).toHaveLength(1);

    const plan2 = await planContextImport(text, OPTS);
    expect(plan2.duplicate).toBe(true);
    expect(plan2.counts).toEqual({ added: 0, updated: 0, unchanged: 3, conflicts: 0, unresolved: 0 });
    expect(plan2.issues.some((i) => i.includes('identical pack already imported'))).toBe(true);

    const counts2 = await applyContextImport(plan2, { ...OPTS, dryRun: false });
    expect(counts2.added).toBe(0);
    expect(counts2.unchanged).toBe(3);
    // zero writes: no new items, no new attempt rows, only the second ContextImported event
    expect(await db.learnerItems.count()).toBe(3);
    expect(await db.attempts.count()).toBe(0);
    const events = await db.events.toArray();
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.type === 'ContextImported')).toBe(true);
    // hash list still holds exactly one entry
    expect(await getMeta<string[]>('contextImportHashes')).toHaveLength(1);
  });
});

describe('context pack import — conflict policy', () => {
  it('weaker imported claims never silently downgrade attempt-evidenced states', async () => {
    const seeded = await ensureItem('word', '考试');
    const reseedMastered = async () => {
      await setDimensionState(seeded.id, 'overall', 'mastered', 'attempt', 'graded-attempt');
    };
    await reseedMastered();

    const text = packText([
      { type: 'word', key: '考试', meaning: 'to take a test', dimensions: { overall: { state: 'learning' } } },
    ]);

    const plan = await planContextImport(text, OPTS);
    expect(plan.counts.conflicts).toBe(1);
    expect(plan.counts.added).toBe(0);
    expect(plan.details[0]?.resolution.outcome).toBe('conflict');

    // default keep-local: local evidence-backed state is untouched
    const keepLocal = await applyContextImport(plan, { ...OPTS, dryRun: false });
    expect(keepLocal.conflicts).toBe(1);
    expect(await getItem('word', '考试')).toMatchObject({ dimensions: { overall: { state: 'mastered' } } });

    // prefer-import: the imported (weaker) state is applied at the user's explicit choice
    await reseedMastered();
    await applyContextImport(plan, { ...OPTS, conflictPolicy: 'prefer-import', dryRun: false });
    expect((await getItem('word', '考试'))?.dimensions.overall?.state).toBe('learning');

    // max-merge: the higher state rank per dimension wins → mastered stays
    await reseedMastered();
    await applyContextImport(plan, { ...OPTS, conflictPolicy: 'max-merge', dryRun: false });
    expect((await getItem('word', '考试'))?.dimensions.overall?.state).toBe('mastered');
  });
});

describe('context pack import — unresolved words', () => {
  it('flags unknown dictionary-less words without meaning and excludes them unless confirmed', async () => {
    const text = packText([
      { type: 'word', key: '犇', dimensions: { overall: { state: 'mastered' } } }, // no meaning, no dictionary
      { type: 'word', key: '学习', meaning: 'to study', dimensions: { overall: { state: 'learning' } } },
    ]);

    const plan = await planContextImport(text, OPTS);
    expect(plan.counts.unresolved).toBe(1);
    expect(plan.counts.added).toBe(1);
    expect(plan.details.find((d) => d.key === 'word:犇')?.resolution.outcome).toBe('unresolved');

    const counts = await applyContextImport(plan, { ...OPTS, dryRun: false });
    expect(counts.unresolved).toBe(1);
    expect(counts.added).toBe(1);
    expect(await getItem('word', '犇')).toBeUndefined(); // excluded from apply

    // explicit user confirmation imports it anyway
    const plan2 = await planContextImport(text, OPTS);
    const counts2 = await applyContextImport(plan2, { ...OPTS, dryRun: false }, { unresolvedKeys: ['word:犇'] });
    expect(counts2.added).toBe(1); // 犇 added; 学习 now unchanged
    const confirmed = await getItem('word', '犇');
    expect(confirmed?.dimensions.overall?.state).toBe('mastered');
    expect(confirmed?.dimensions.overall?.updatedBy).toBe('import');
  });
});

describe('context pack export', () => {
  it('exports every item with correct score semantics and round-trips all 11 dimensions', async () => {
    await seedDict([
      ['学习', 'xue2 xi2', 'to study'],
      ['考试', 'kao3 shi4', 'to take a test'],
      ['医院', 'yi1 yuan4', 'hospital'],
      ['水果', 'shui3 guo3', 'fruit'],
      ['苹果', 'ping2 guo3', 'apple'],
      ['香蕉', 'xiang1 jiao1', 'banana'],
    ]);

    const mastered = await ensureItem('word', '学习', { hsk: 1 });
    await setDimensionState(mastered.id, 'overall', 'mastered', 'attempt', 'graded-attempt');
    // 3 graded attempts on the overall dimension → measured + evidence + confidence
    for (let i = 0; i < 3; i++) {
      await db.attempts.put({
        id: `a${i}`,
        ts: 1700000000000 + i,
        itemId: mastered.id,
        dimension: 'overall',
        kind: 'review',
        correct: true,
        response: '学习',
        expected: '学习',
      });
    }

    const familiar = await ensureItem('word', '考试');
    await setDimensionState(familiar.id, 'overall', 'familiar', 'import', 'baseline');
    const learning = await ensureItem('word', '医院');
    await setDimensionState(learning.id, 'overall', 'learning', 'import', 'baseline');
    const encountered = await ensureItem('word', '水果');
    await setDimensionState(encountered.id, 'overall', 'encountered', 'sighting', 'reader');
    const dormant = await ensureItem('word', '苹果');
    await setDimensionState(dormant.id, 'overall', 'dormant', 'fsrs', 'decay-90d');
    await ensureItem('word', '香蕉'); // no dimension records at all — the unseen sixth state

    // one character with ALL 11 dimensions in varied states / provenance
    const char = await ensureItem('character', '中');
    const allDims: Dimension[] = ['overall', 'recognition', 'meaning', 'pinyin', 'tones', 'listening', 'pronunciation', 'handwriting', 'reading', 'grammar', 'production'];
    const by: ('attempt' | 'import' | 'sighting' | 'manual-override' | 'fsrs')[] = ['attempt', 'import', 'sighting', 'manual-override', 'fsrs', 'attempt', 'import', 'sighting', 'attempt', 'import', 'fsrs'];
    const states = ['mastered', 'familiar', 'learning', 'encountered', 'dormant', 'familiar', 'learning', 'encountered', 'mastered', 'familiar', 'dormant'] as const;
    for (let i = 0; i < allDims.length; i++) {
      await setDimensionState(char.id, allDims[i]!, states[i]!, by[i]!, 'seed');
    }
    const charSeeded = await getItem('character', '中'); // fresh read: all 11 dims now recorded

    const pack = await exportContextPack({ kind: 'complete' });

    // every seeded item is present
    expect(pack.items).toHaveLength(7);
    expect(pack.format).toBe(CONTEXT_FORMAT);
    expect(pack.schemaVersion).toBe(CONTEXT_SCHEMA_VERSION);
    expect(pack.source.origin).toBe('app-export');

    const byKey = (type: string, key: string) => pack.items.find((i) => i.type === type && i.key === key);

    // attempt-evidenced mastered → measured, with evidence + confidence, never fabricated
    const masteredDims = byKey('word', '学习')?.dimensions;
    expect(masteredDims?.overall).toMatchObject({ state: 'mastered', score: 0.9, scoreKind: 'measured', evidenceCount: 3 });
    expect(typeof masteredDims?.overall.confidence).toBe('number');
    // dictionary enrichment carried as resolution aids
    expect(byKey('word', '学习')?.pinyin).toBe('xue2 xi2');
    expect(byKey('word', '学习')?.meaning).toBe('to study');

    // unevidenced states → documented state scores with imported-estimate kind
    expect(byKey('word', '考试')?.dimensions?.overall).toMatchObject({ state: 'familiar', score: 0.75, scoreKind: 'imported-estimate' });
    expect(byKey('word', '医院')?.dimensions?.overall).toMatchObject({ state: 'learning', score: 0.5, scoreKind: 'imported-estimate' });
    expect(byKey('word', '水果')?.dimensions?.overall).toMatchObject({ state: 'encountered', score: 0.25, scoreKind: 'imported-estimate' });
    expect(byKey('word', '苹果')?.dimensions?.overall).toMatchObject({ state: 'dormant', score: 0.6, scoreKind: 'imported-estimate' });
    // no evidence → no evidenceCount / confidence keys at all
    expect(byKey('word', '考试')?.dimensions?.overall?.evidenceCount).toBeUndefined();
    expect(byKey('word', '考试')?.dimensions?.overall?.confidence).toBeUndefined();

    // manual-override dims are self-assessed, not imported-estimate
    expect(byKey('character', '中')?.dimensions?.pinyin).toMatchObject({ state: 'encountered', scoreKind: 'self-assessed' });

    // the character carries all 11 dimensions
    expect(Object.keys(byKey('character', '中')?.dimensions ?? {}).sort()).toEqual([...allDims].sort());

    // unseen item: no dimension records → no scores, but the item is exported
    expect(byKey('word', '香蕉')?.dimensions).toEqual({});
    expect(pack.items.some((i) => i.key === '香蕉')).toBe(true);

    // history digest from live queries
    expect(pack.history?.gradedAttempts).toBe(3);
    expect(pack.history?.eventsTotal).toBeGreaterThanOrEqual(1); // ManualStateOverridden from the override seed
    expect(pack.history?.recentHighlights?.length).toBeGreaterThanOrEqual(1);

    // ONE ContextExported event with scope + item count
    const events = await db.events.toArray();
    const exported = events.find((e) => e.type === 'ContextExported');
    expect(exported).toMatchObject({ scope: 'complete', items: 7 });

    // ---- round trip: re-import the exported pack into a fresh learner DB ----
    await Promise.all([db.learnerItems.clear(), db.attempts.clear(), db.events.clear(), db.meta.clear()]);
    const plan = await planContextImport(JSON.stringify(pack), OPTS);
    expect(plan.counts.added).toBe(7);
    expect(plan.counts.unresolved).toBe(0);
    const counts = await applyContextImport(plan, { ...OPTS, dryRun: false });
    expect(counts.added).toBe(7);

    // all 11 dimension states preserved
    const charAfter = await getItem('character', '中');
    for (const dim of allDims) {
      const before = charSeeded?.dimensions[dim]?.state;
      expect(charAfter?.dimensions[dim]?.state).toBe(before);
      expect(charAfter?.dimensions[dim]?.updatedBy).toBe('import');
    }
    // overall states preserved for every seeded word
    expect((await getItem('word', '学习'))?.dimensions.overall?.state).toBe('mastered');
    expect((await getItem('word', '苹果'))?.dimensions.overall?.state).toBe('dormant');
    expect((await getItem('word', '香蕉'))?.dimensions.overall).toBeUndefined(); // still untracked/unseen
    // the round-trip import created no attempt evidence
    expect(await db.attempts.count()).toBe(0);
  });

  it('buildAiContextText embeds the knowledge report plus the pack header', async () => {
    await seedDict([['学习', 'xue2 xi2', 'to study']]);
    const item = await ensureItem('word', '学习');
    await setDimensionState(item.id, 'overall', 'mastered', 'attempt', 'graded-attempt');

    const text = await buildAiContextText({ kind: 'complete' });
    expect(text).toContain('Learner knowledge — 1 tracked items');
    expect(text).toContain('学习');
    expect(text).toContain('HANZI_LAB_CONTEXT header:');
    expect(text).toContain('"format":"HANZI_LAB_CONTEXT"');
  });
});

describe('app backup JSON import', () => {
  it('parses the Settings→Data & Backup format and converts learnerItems rows', async () => {
    await seedDict([
      ['学习', 'xue2 xi2', 'to study'],
      ['考试', 'kao3 shi4', 'to take a test'],
    ]);
    const backup = JSON.stringify({
      learnerItems: [
        { id: 'u1', type: 'word', key: '学习', hsk: 1, createdAt: 1, updatedAt: 2, sources: [], dimensions: { overall: { state: 'mastered', updatedAt: 2, updatedBy: 'attempt' } } },
        { id: 'u2', type: 'character', key: '中', createdAt: 1, updatedAt: 2, sources: [], dimensions: { overall: { state: 'learning', updatedAt: 2, updatedBy: 'import' } } },
        { id: 'u3', type: 'word', key: '考试', createdAt: 1, updatedAt: 2, sources: [], dimensions: { overall: { state: 'familiar', updatedAt: 2, updatedBy: 'manual-override' } } },
      ],
      settings: [],
      attempts: [],
    });

    const plan = await planContextImport(backup, OPTS);
    expect(plan.ok).toBe(true);
    expect(plan.detected).toBe('app-backup');
    expect(plan.totalItems).toBe(3);
    expect(plan.counts.added).toBe(3);
    // DimensionRecord updatedBy → scoreKind conversion happens at conversion time
    const dims = (item: number) => plan.pack?.items[item]?.dimensions?.overall;
    expect(dims(0)).toMatchObject({ state: 'mastered', scoreKind: 'measured' });
    expect(dims(1)).toMatchObject({ state: 'learning', scoreKind: 'imported-estimate' });
    expect(dims(2)).toMatchObject({ state: 'familiar', scoreKind: 'self-assessed' });
    // non-destructive: other tables noted, never replaced
    expect(plan.issues.some((i) => i.includes('other table(s)'))).toBe(true);

    const counts = await applyContextImport(plan, { ...OPTS, dryRun: false });
    expect(counts.added).toBe(3);
    expect((await getItem('word', '学习'))?.dimensions.overall?.state).toBe('mastered');
    expect((await getItem('word', '学习'))?.dimensions.overall?.updatedBy).toBe('import');
    expect((await getItem('character', '中'))?.dimensions.overall?.state).toBe('learning');
    expect(await db.attempts.count()).toBe(0);
    expect((await db.events.toArray()).filter((e) => e.type === 'ContextImported')).toHaveLength(1);
  });
});

describe('AI tutoring report text import', () => {
  it('parses tolerant line formats and marks origin ai-chat with ai-suggested scores', async () => {
    await seedDict([
      ['学', 'xue2', 'to study'],
      ['帮忙', 'bang1 mang2', 'to help'],
    ]);
    const text = [
      '### AI tutoring session — week 4',
      '',
      '- 学 (xué) = to study — mastered',
      '帮忙 bāngmáng "to help" : learning',
      'this line has no useful content',
    ].join('\n');

    const plan = await planContextImport(text, OPTS);
    expect(plan.ok).toBe(true);
    expect(plan.detected).toBe('ai-text');
    expect(plan.totalItems).toBe(2);
    expect(plan.pack?.source.origin).toBe('ai-chat');
    // unknown lines become issues, never crashes
    expect(plan.issues.some((i) => i.includes('line 5'))).toBe(true);

    const xue = plan.pack?.items.find((i) => i.key === '学');
    expect(xue?.type).toBe('word');
    expect(xue?.pinyin).toBe('xué');
    expect(xue?.meaning).toBe('to study');
    expect(xue?.dimensions?.overall).toMatchObject({ state: 'mastered', score: 0.9, scoreKind: 'ai-suggested' });

    const bang = plan.pack?.items.find((i) => i.key === '帮忙');
    expect(bang?.type).toBe('word');
    expect(bang?.pinyin).toBe('bāngmáng');
    expect(bang?.meaning).toBe('to help');
    expect(bang?.dimensions?.overall).toMatchObject({ state: 'learning', score: 0.5, scoreKind: 'ai-suggested' });

    const counts = await applyContextImport(plan, { ...OPTS, dryRun: false });
    expect(counts.added).toBe(2);
    expect((await getItem('word', '学'))?.dimensions.overall?.state).toBe('mastered');
    expect((await getItem('word', '学'))?.dimensions.overall?.updatedBy).toBe('import');
    expect((await getItem('word', '帮忙'))?.dimensions.overall?.state).toBe('learning');
    expect(await db.attempts.count()).toBe(0);
  });
});

describe('unrecognized input', () => {
  it('reports issues instead of throwing', async () => {
    const plan = await planContextImport('{"random": "json"}', OPTS);
    expect(plan.ok).toBe(false);
    expect(plan.detected).toBe('unknown');
    expect(plan.pack).toBeNull();
    expect(plan.issues.length).toBeGreaterThan(0);

    const empty = await planContextImport('   ', OPTS);
    expect(empty.ok).toBe(false);
  });
});
