/**
 * HANZI LAB v5 — Do-not-reteach exclusion store (Workstream 4).
 *
 * The old defect: a STATIC hardcoded exclusion strip ("着 · 对…来说 ·
 * 当…时候 · 更") the user could not customize. This store replaces it with a
 * dynamic, editable, per-item toggleable config persisted in Dexie (db v9
 * `exclusionConfig`, single row keyed 'do-not-reteach').
 *
 * Rules:
 *  - Master switch: when OFF, prompts explicitly permit reteaching and the
 *    effective list is EMPTY.
 *  - `autoIncludeMastered` (default true): mastered learnerItems join the
 *    effective list automatically — user-toggleable.
 *  - Custom items: user- or AI-added, individually enabled/disabled without
 *    deleting; AI proposals always arrive through a previewed bundle
 *    (`update_exclusions`) and are reversible.
 *  - NO hardcoded defaults anywhere — the store starts empty (mastered items
 *    flow in via autoIncludeMastered only).
 */
import { db } from '../db/db';
import { recordAudit } from '../audit/audit';
import type { ExclusionConfig, ExclusionItem, ExclusionKind } from '../domain/types';
import { EXCLUSION_CONFIG_KEY } from '../domain/types';

export const DEFAULT_EXCLUSION_CONFIG: ExclusionConfig = {
  enabled: true,
  autoIncludeMastered: true,
  items: [],
};

function freshId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `ex_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }
}

/** Read the persisted config (defaults when never written). */
export async function getExclusionConfig(): Promise<ExclusionConfig> {
  try {
    const row = await db.exclusionConfig.get(EXCLUSION_CONFIG_KEY);
    if (!row) return { ...DEFAULT_EXCLUSION_CONFIG, items: [] };
    return {
      enabled: row.enabled,
      autoIncludeMastered: row.autoIncludeMastered ?? true,
      items: row.items ?? [],
    };
  } catch {
    return { ...DEFAULT_EXCLUSION_CONFIG, items: [] };
  }
}

/** Persist the whole config (single row, idempotent). */
export async function saveExclusionConfig(config: ExclusionConfig): Promise<ExclusionConfig> {
  const clean: ExclusionConfig = {
    enabled: !!config.enabled,
    autoIncludeMastered: config.autoIncludeMastered !== false,
    items: (config.items ?? []).filter((i) => i && typeof i.key === 'string' && i.key.length > 0),
  };
  await db.exclusionConfig.put({ key: EXCLUSION_CONFIG_KEY, ...clean });
  return clean;
}

/** Master ON/OFF. */
export async function setExclusionMasterEnabled(enabled: boolean): Promise<ExclusionConfig> {
  const cfg = await getExclusionConfig();
  const next = await saveExclusionConfig({ ...cfg, enabled });
  await recordAudit({
    actor: 'user',
    category: 'settings',
    action: 'do-not-reteach-master-toggle',
    subject: EXCLUSION_CONFIG_KEY,
    detail: `Do-not-reteach master switch turned ${enabled ? 'ON' : 'OFF'}`,
  });
  return next;
}

/** Auto-include-mastered toggle. */
export async function setAutoIncludeMastered(auto: boolean): Promise<ExclusionConfig> {
  const cfg = await getExclusionConfig();
  return saveExclusionConfig({ ...cfg, autoIncludeMastered: auto });
}

/** Add a custom exclusion item (user-typed or AI-proposed). */
export async function addExclusionItem(
  key: string,
  kind: ExclusionKind,
  addedBy: 'user' | 'ai' = 'user',
  reason?: string,
): Promise<ExclusionConfig> {
  const cfg = await getExclusionConfig();
  const k = key.trim();
  if (!k) return cfg;
  if (cfg.items.some((i) => i.key === k)) return cfg; // idempotent — no duplicates
  const item: ExclusionItem = { id: freshId(), key: k, kind, enabled: true, addedBy, reason, addedAt: Date.now() };
  const next = await saveExclusionConfig({ ...cfg, items: [...cfg.items, item] });
  await recordAudit({
    actor: addedBy === 'ai' ? 'system' : 'user',
    category: 'settings',
    action: 'do-not-reteach-add',
    subject: `${kind}:${k}`,
    detail: `Exclusion added by ${addedBy}${reason ? ` — ${reason}` : ''}`,
  });
  return next;
}

/** Remove an item by id (the chip × button). */
export async function removeExclusionItem(id: string): Promise<ExclusionConfig> {
  const cfg = await getExclusionConfig();
  const item = cfg.items.find((i) => i.id === id);
  const next = await saveExclusionConfig({ ...cfg, items: cfg.items.filter((i) => i.id !== id) });
  if (item) {
    await recordAudit({
      actor: 'user',
      category: 'settings',
      action: 'do-not-reteach-remove',
      subject: `${item.kind}:${item.key}`,
      detail: 'Exclusion item removed',
    });
  }
  return next;
}

/** Pause/resume a single item without deleting (click the chip). */
export async function toggleExclusionItem(id: string): Promise<ExclusionConfig> {
  const cfg = await getExclusionConfig();
  const next = await saveExclusionConfig({
    ...cfg,
    items: cfg.items.map((i) => (i.id === id ? { ...i, enabled: !i.enabled } : i)),
  });
  return next;
}

/** Apply an AI-proposed batch of adds/removals (always previewed upstream). */
export async function applyExclusionUpdates(
  updates: { action: 'add' | 'remove'; key: string; kind: ExclusionKind; reason?: string }[],
): Promise<ExclusionConfig> {
  let cfg = await getExclusionConfig();
  for (const u of updates) {
    if (u.action === 'add') {
      cfg = await addExclusionItem(u.key, u.kind, 'ai', u.reason);
    } else {
      const hit = cfg.items.find((i) => i.key === u.key);
      if (hit) cfg = await removeExclusionItem(hit.id);
    }
  }
  return cfg;
}

/**
 * The EFFECTIVE exclusion list for prompts:
 *  - master OFF   → [] (and callers must tell the AI reteaching is permitted)
 *  - master ON    → enabled custom items (+ kind) PLUS optionally the
 *                   mastered grammar learner-items (autoIncludeMastered)
 */
export async function effectiveExclusions(): Promise<{ enabled: boolean; items: ExclusionItem[]; autoMastered: string[] }> {
  const cfg = await getExclusionConfig();
  if (!cfg.enabled) return { enabled: false, items: [], autoMastered: [] };
  const enabledItems = cfg.items.filter((i) => i.enabled);
  let autoMastered: string[] = [];
  if (cfg.autoIncludeMastered) {
    try {
      const grammarItems = await db.learnerItems.where('type').equals('grammar').toArray();
      autoMastered = grammarItems
        .filter((i) => i.dimensions.overall?.state === 'mastered' || i.dimensions.overall?.state === 'familiar')
        .map((i) => i.key)
        .slice(0, 40);
    } catch {
      autoMastered = [];
    }
  }
  return { enabled: true, items: enabledItems, autoMastered };
}

/** Prompt lines describing the exclusion contract for the AI. */
export function exclusionPromptLines(state: Awaited<ReturnType<typeof effectiveExclusions>>): string[] {
  if (!state.enabled) {
    return ['- DO-NOT-RETEACH is OFF: reteaching and reviewing ANY pattern is explicitly permitted.'];
  }
  const custom = state.items.map((i) => i.key);
  const all = [...new Set([...custom, ...state.autoMastered])];
  if (!all.length) return ['- No do-not-reteach exclusions recorded — choose freely.'];
  const lines = ['- DO-NOT-RETEACH exclusion list (this learner — never teach these as the lesson objective):'];
  lines.push(`  ${all.slice(0, 60).join('、')}`);
  if (state.items.some((i) => i.addedBy === 'ai')) lines.push('  (includes AI-added exclusions — user-reviewed)');
  return lines;
}
