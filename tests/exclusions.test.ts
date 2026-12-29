/**
 * WS4 — Do-not-reteach exclusions: the dynamic exclusion store contract
 * (fake-indexeddb on the v9 `exclusionConfig` table) plus the ExclusionsPanel
 * add-input heuristics (detectKind — mirrored EXACTLY from the component's
 * documented rules). The headline regression: a fresh database yields an
 * EMPTY exclusion list — no hardcoded static strip anywhere.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  DEFAULT_EXCLUSION_CONFIG,
  getExclusionConfig,
  saveExclusionConfig,
  setExclusionMasterEnabled,
  setAutoIncludeMastered,
  addExclusionItem,
  removeExclusionItem,
  toggleExclusionItem,
  applyExclusionUpdates,
  effectiveExclusions,
  exclusionPromptLines,
} from '@/lib/exclusions/store';
import { detectKind } from '@/components/settings/ExclusionsPanel';
import { listAuditEvents } from '@/lib/audit/audit';
import { EXCLUSION_CONFIG_KEY, type LearnerItem } from '@/lib/domain/types';

const NOW = 1_700_000_000_000;

/** Minimal valid grammar learner item with a given overall state. */
function grammarItem(key: string, state: 'mastered' | 'familiar' | 'learning'): LearnerItem {
  return {
    id: `li_${key}`,
    type: 'grammar',
    key,
    createdAt: NOW,
    updatedAt: NOW,
    sources: [{ kind: 'manual', at: NOW }],
    dimensions: { overall: { state, updatedAt: NOW, updatedBy: 'manual-override' } },
  };
}

beforeEach(async () => {
  await Promise.all([db.exclusionConfig.clear(), db.learnerItems.clear(), db.auditEvents.clear()]);
});

describe('exclusion store — fresh state has NO hardcoded defaults', () => {
  it('a fresh db yields an empty list with the master switch ON', async () => {
    expect(await db.exclusionConfig.get(EXCLUSION_CONFIG_KEY)).toBeUndefined();
    const cfg = await getExclusionConfig();
    expect(cfg.items).toEqual([]);
    expect(cfg.enabled).toBe(true);
    expect(cfg.autoIncludeMastered).toBe(true);
    // the regression assertion itself: the shipped default is empty
    expect(DEFAULT_EXCLUSION_CONFIG.items).toEqual([]);
    expect(DEFAULT_EXCLUSION_CONFIG.enabled).toBe(true);
    expect(DEFAULT_EXCLUSION_CONFIG.autoIncludeMastered).toBe(true);
  });

  it('empty-and-ON prompts say no exclusions are recorded', async () => {
    const lines = exclusionPromptLines(await effectiveExclusions());
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('No do-not-reteach exclusions recorded');
  });
});

describe('exclusion store — item CRUD', () => {
  it('add → appears enabled; duplicate add is idempotent; remove; toggle', async () => {
    let cfg = await addExclusionItem('着', 'grammar', 'user', 'aspect particle — already solid');
    expect(cfg.items).toHaveLength(1);
    const item = cfg.items[0]!;
    expect(item.key).toBe('着');
    expect(item.kind).toBe('grammar');
    expect(item.enabled).toBe(true);
    expect(item.addedBy).toBe('user');
    expect(item.reason).toBe('aspect particle — already solid');
    expect(typeof item.addedAt).toBe('number');
    expect(item.id).toBeTruthy();

    // duplicate key — still exactly one item
    cfg = await addExclusionItem('着', 'grammar');
    expect(cfg.items).toHaveLength(1);

    // a second, distinct item
    cfg = await addExclusionItem('旅行', 'word');
    expect(cfg.items.map((i) => i.key)).toEqual(['着', '旅行']);

    // toggle → disabled but still present
    cfg = await toggleExclusionItem(cfg.items[0]!.id);
    expect(cfg.items).toHaveLength(2);
    expect(cfg.items[0]!.enabled).toBe(false);
    expect(cfg.items[1]!.enabled).toBe(true);

    // remove → gone
    cfg = await removeExclusionItem(cfg.items[0]!.id);
    expect(cfg.items.map((i) => i.key)).toEqual(['旅行']);

    // empty / whitespace keys are dropped silently
    cfg = await addExclusionItem('   ', 'word');
    expect(cfg.items.map((i) => i.key)).toEqual(['旅行']);
  });
});

describe('exclusion store — master switch', () => {
  it('OFF → effective list empty, prompts permit reteaching; back ON restores', async () => {
    await db.learnerItems.put(grammarItem('把-construction', 'mastered'));
    await addExclusionItem('对…来说', 'grammar', 'user');

    const off = await setExclusionMasterEnabled(false);
    expect(off.enabled).toBe(false);

    const eff = await effectiveExclusions();
    expect(eff).toEqual({ enabled: false, items: [], autoMastered: [] });

    const text = exclusionPromptLines(eff).join('\n');
    expect(text).toContain('OFF');
    expect(text).toContain('permitted');

    const back = await setExclusionMasterEnabled(true);
    expect(back.enabled).toBe(true);
    const effOn = await effectiveExclusions();
    expect(effOn.enabled).toBe(true);
    expect(effOn.items.map((i) => i.key)).toEqual(['对…来说']);
    expect(effOn.autoMastered).toContain('把-construction');

    // the master toggle is audited
    const audit = await listAuditEvents(50);
    expect(audit.some((a) => a.action === 'do-not-reteach-master-toggle')).toBe(true);
  });
});

describe('exclusion store — auto-include mastered', () => {
  it('mastered/familiar grammar learner items join automatically; the toggle empties it', async () => {
    await db.learnerItems.bulkPut([
      grammarItem('把-construction', 'mastered'),
      grammarItem('被-construction', 'familiar'),
      grammarItem('给-construction', 'learning'),
    ]);
    // a mastered WORD is never a grammar auto-exclusion
    await db.learnerItems.put({
      id: 'li_word_咖啡',
      type: 'word',
      key: '咖啡',
      createdAt: NOW,
      updatedAt: NOW,
      sources: [{ kind: 'manual', at: NOW }],
      dimensions: { overall: { state: 'mastered', updatedAt: NOW, updatedBy: 'manual-override' } },
    });

    const eff = await effectiveExclusions();
    expect(eff.enabled).toBe(true);
    expect(eff.autoMastered).toContain('把-construction');
    expect(eff.autoMastered).toContain('被-construction');
    expect(eff.autoMastered).not.toContain('给-construction'); // learning — not excluded
    expect(eff.autoMastered).not.toContain('咖啡'); // word — grammar only

    // custom items are unaffected by the auto rule
    expect(eff.items).toEqual([]);

    await setAutoIncludeMastered(false);
    const effOff = await effectiveExclusions();
    expect(effOff.autoMastered).toEqual([]);
    expect(effOff.enabled).toBe(true);
  });
});

describe('exclusion store — AI-proposed batch updates (applyExclusionUpdates)', () => {
  it('one add (addedBy ai, with reason) + one remove, audited', async () => {
    await addExclusionItem('着', 'grammar', 'user', 'user-added');
    const cfg = await applyExclusionUpdates([
      { action: 'add', key: '越…越…', kind: 'grammar', reason: 'mastered in lesson 12 — user confirmed' },
      { action: 'remove', key: '着', kind: 'grammar' },
    ]);

    expect(cfg.items.map((i) => i.key)).toEqual(['越…越…']);
    const aiItem = cfg.items[0]!;
    expect(aiItem.addedBy).toBe('ai');
    expect(aiItem.kind).toBe('grammar');
    expect(aiItem.reason).toBe('mastered in lesson 12 — user confirmed');
    expect(aiItem.enabled).toBe(true);

    // audit trail records both the AI add and the removal
    // (ULIDs share a millisecond here, so no ordering is assumed)
    const audit = await listAuditEvents(100);
    const adds = audit.filter((a) => a.action === 'do-not-reteach-add');
    expect(adds.some((a) => a.actor === 'system' && a.subject === 'grammar:越…越…')).toBe(true);
    expect(adds.some((a) => a.actor === 'user' && a.subject === 'grammar:着')).toBe(true);
    expect(audit.some((a) => a.action === 'do-not-reteach-remove' && a.subject === 'grammar:着')).toBe(true);

    // prompt lines carry the AI-added note
    const text = exclusionPromptLines(await effectiveExclusions()).join('\n');
    expect(text).toContain('DO-NOT-RETEACH');
    expect(text).toContain('越…越…');
    expect(text).toContain('AI-added');
  });

  it('removing a key that was never excluded is a no-op', async () => {
    const cfg = await applyExclusionUpdates([{ action: 'remove', key: '从未存在', kind: 'topic' }]);
    expect(cfg.items).toEqual([]);
  });
});

describe('exclusion store — persistence round-trip', () => {
  it('save → raw row → read back are equal', async () => {
    const items = [
      {
        id: 'ex_1',
        key: '更',
        kind: 'grammar' as const,
        enabled: false,
        addedBy: 'ai' as const,
        reason: 'comparative marker — mastered',
        addedAt: NOW,
      },
    ];
    await saveExclusionConfig({ enabled: true, autoIncludeMastered: false, items });

    const row = await db.exclusionConfig.get(EXCLUSION_CONFIG_KEY);
    expect(row?.key).toBe(EXCLUSION_CONFIG_KEY);
    expect(row?.enabled).toBe(true);
    expect(row?.autoIncludeMastered).toBe(false);
    expect(row?.items).toEqual(items);

    const reread = await getExclusionConfig();
    expect(reread).toEqual({ enabled: true, autoIncludeMastered: false, items });

    // paused items stay paused across the round-trip
    const eff = await effectiveExclusions();
    expect(eff.items).toEqual([]); // the only item is paused → not effective
  });
});

describe('ExclusionsPanel — detectKind heuristics (mirrors the documented rules)', () => {
  it('rule 2: pattern separators → grammar', () => {
    expect(detectKind('对…来说')).toBe('grammar');
    expect(detectKind('越…越…')).toBe('grammar');
    expect(detectKind('当…的时候')).toBe('grammar');
  });

  it('rule 3: a single-character function particle → grammar', () => {
    expect(detectKind('着')).toBe('grammar');
    expect(detectKind('更')).toBe('grammar');
    expect(detectKind('的')).toBe('grammar');
  });

  it('rule 4: Latin multi-word phrases → topic', () => {
    expect(detectKind('business Chinese')).toBe('topic');
    expect(detectKind('HSK 4')).toBe('topic');
  });

  it('rule 5: everything else (incl. empty input) → word', () => {
    expect(detectKind('旅行')).toBe('word');
    expect(detectKind('咖啡')).toBe('word');
    expect(detectKind('coffee')).toBe('word'); // single Latin token
    expect(detectKind('   ')).toBe('word');
    expect(detectKind('')).toBe('word');
  });
});
