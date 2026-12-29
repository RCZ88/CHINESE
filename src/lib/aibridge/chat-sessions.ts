/**
 * HANZI LAB v5 — AI chat session registry + two-tier prompt compiler (WS-3).
 *
 * The learner keeps ONE chat profile per AI conversation (ChatGPT Main, Claude
 * Deep-Dive, …). The registry tracks whether each chat already received the
 * full briefing (`isInitialized`) and what state it last saw
 * (`lastSyncedAt` / `lastSyncedEventId` / `lastSyncedLessonIds`), which powers
 * the two prompt tiers:
 *
 *   Tier 1 — LEAN continuation prompt (buildLeanAutonomyPrompt): the chat
 *     already knows the instructions + learner profile, so only the STATE
 *     DELTA since the last sync travels (completions, mistakes, exclusion
 *     changes, network delta).
 *   Tier 2 — Master Transfer Briefing (buildTransferBriefing): everything a
 *     NEW chat (or a different AI) needs to take over: learner profile, the
 *     itemized known/learning/weak vocabulary, the FULL lesson network
 *     topology (so it links onto existing nodes), recent completions and
 *     mistakes, active preferences, and the complete capability manifest +
 *     bundle JSON contract.
 *
 * Exactly ONE session is active at a time (isActive) — every prompt compiles
 * against it. Client-side module: reads the local Dexie db.
 */
import { ulid } from 'ulid';
import { db, getSetting } from '../db/db';
import { bundleJsonContract, compileLeanAutonomyPrompt } from './manifest';
import { computeNetworkTopology, hskReadinessLine } from './packets';
import { effectiveExclusions, exclusionPromptLines, getExclusionConfig } from '../exclusions/store';
import type { AiChatSessionRow, AiChatProviderLabel } from '../domain/types';

// ---------------------------------------------------------------------------
// Registry CRUD
// ---------------------------------------------------------------------------

function freshSessionId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `chat_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }
}

/**
 * Boot the registry: create the default session when none exists; when rows
 * exist but none is active, activate the newest. Returns the active session.
 */
export async function ensureDefaultSession(): Promise<AiChatSessionRow> {
  let rows = await db.aiChatSessions.toArray();
  if (rows.length === 0) {
    const row: AiChatSessionRow = {
      id: freshSessionId(),
      name: 'My AI Chat',
      providerLabel: 'ChatGPT',
      isActive: true,
      isInitialized: false,
      createdAt: Date.now(),
    };
    await db.aiChatSessions.put(row);
    return row;
  }
  if (!rows.some((r) => r.isActive)) {
    const newest = [...rows].sort((a, b) => b.createdAt - a.createdAt)[0];
    await db.aiChatSessions.update(newest.id, { isActive: true });
    return { ...newest, isActive: true };
  }
  rows = await db.aiChatSessions.toArray();
  return rows.find((r) => r.isActive) ?? rows[0];
}

/** All chat profiles, newest first. */
export async function listSessions(): Promise<AiChatSessionRow[]> {
  const rows = await db.aiChatSessions.toArray();
  return rows.sort((a, b) => b.createdAt - a.createdAt);
}

/** Create a new chat profile (inactive; call switchActiveSession to use it). */
export async function createSession(name: string, providerLabel: AiChatProviderLabel): Promise<AiChatSessionRow> {
  const row: AiChatSessionRow = {
    id: freshSessionId(),
    name: name.trim() || 'New Chat',
    providerLabel,
    isActive: false,
    isInitialized: false,
    createdAt: Date.now(),
  };
  await db.aiChatSessions.put(row);
  return row;
}

/** Activate exactly one session (all others deactivated atomically). */
export async function switchActiveSession(id: string): Promise<void> {
  const rows = await db.aiChatSessions.toArray();
  for (const r of rows) {
    if (r.isActive !== (r.id === id)) await db.aiChatSessions.update(r.id, { isActive: r.id === id });
  }
}

/** Rename a chat profile. */
export async function renameSession(id: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (trimmed) await db.aiChatSessions.update(id, { name: trimmed });
}

/**
 * Delete a chat profile — never the last one. When the active profile is
 * deleted, the newest remaining one is activated so exactly one stays active.
 */
export async function deleteSession(id: string): Promise<void> {
  const rows = await db.aiChatSessions.toArray();
  if (rows.length <= 1) return; // never delete the last chat profile
  const target = rows.find((r) => r.id === id);
  if (!target) return;
  await db.aiChatSessions.delete(id);
  if (target.isActive) {
    const rest = await db.aiChatSessions.toArray();
    const newest = [...rest].sort((a, b) => b.createdAt - a.createdAt)[0];
    if (newest) await db.aiChatSessions.update(newest.id, { isActive: true });
  }
}

/**
 * Mark a chat as synced/initialized after the learner copied the full
 * briefing into it: isInitialized=true, lastSyncedAt=now, the event cursor to
 * the latest db.events row (or a fresh ULID when no events exist yet), and the
 * lesson ids the chat now knows about.
 */
export async function markChatSynced(id: string, opts: { lessonIds?: string[] } = {}): Promise<void> {
  let lastSyncedEventId: string;
  try {
    const latest = await db.events.orderBy('ts').last();
    lastSyncedEventId = latest?.id ?? ulid();
  } catch {
    lastSyncedEventId = ulid();
  }
  const knownLessons = await db.lessons.toArray();
  const lessonIds = opts.lessonIds?.length ? opts.lessonIds : knownLessons.map((l) => l.id);
  await db.aiChatSessions.update(id, {
    isInitialized: true,
    lastSyncedAt: Date.now(),
    lastSyncedEventId,
    lastSyncedLessonIds: lessonIds,
  });
}

// ---------------------------------------------------------------------------
// Tier 1 — the LEAN continuation prompt
// ---------------------------------------------------------------------------

/** Bounded lesson-completion deltas since the last sync (events first, honest
 *  lessonProgress fallback), each line carrying the lesson title. */
async function completedLessonDeltas(session: AiChatSessionRow): Promise<string[]> {
  const since = session.lastSyncedAt ?? 0;
  const alreadyKnown = new Set(session.lastSyncedLessonIds ?? []);
  const lines: string[] = [];
  try {
    const eventCount = await db.events.count();
    if (eventCount > 0) {
      const events = await db.events.orderBy('ts').reverse().limit(200).toArray();
      const completions = events.filter(
        (e) => e.ts > since && e.type === 'LessonCompleted' && !alreadyKnown.has((e as { lessonId: string }).lessonId),
      );
      if (completions.length) {
        const lessons = await db.lessons.toArray();
        const titleById = new Map(lessons.map((l) => [l.id, l.title]));
        for (const c of completions.slice(0, 10)) {
          const e = c as { lessonId: string; score?: number; of?: number };
          const title = titleById.get(e.lessonId) ?? e.lessonId;
          lines.push(
            `- Lesson completed: "${title}" (${e.lessonId})${
              typeof e.score === 'number' && typeof e.of === 'number' ? ` — score ${e.score}/${e.of}` : ''
            }`,
          );
        }
      }
      return lines;
    }
  } catch {
    // fall through to the lessonProgress read below
  }
  try {
    const progress = await db.lessonProgress.toArray();
    const fresh = progress.filter((p) => (p.updatedAt > since || p.completed) && !alreadyKnown.has(p.lessonId));
    if (fresh.length) {
      const lessons = await db.lessons.toArray();
      const titleById = new Map(lessons.map((l) => [l.id, l.title]));
      for (const p of fresh.slice(0, 10)) {
        const title = titleById.get(p.lessonId) ?? p.lessonId;
        const right = Object.values(p.exerciseResults ?? {}).filter((r) => r?.correct).length;
        const total = Object.keys(p.exerciseResults ?? {}).length;
        lines.push(`- Lesson completed: "${title}" (${p.lessonId})${total ? ` — exercises ${right}/${total}` : ''}`);
      }
    }
  } catch {
    // no lessonProgress — no completions to report
  }
  return lines;
}

/** Wrong attempts recorded since the last sync (bounded, with expected answers). */
async function wrongAttemptDeltas(session: AiChatSessionRow): Promise<string[]> {
  const since = session.lastSyncedAt ?? 0;
  try {
    const rows = await db.attempts.orderBy('ts').reverse().limit(300).toArray();
    const fresh = rows.filter((r) => r.ts > since && !r.correct).slice(0, 12);
    return fresh.map(
      (r) => `- New wrong attempt (${r.dimension}): answered "${r.response || '(blank)'}" — expected "${r.expected}"`,
    );
  } catch {
    return [];
  }
}

/** Exclusion-config items added since the last sync (removals are not tracked per-item — honest). */
async function exclusionDeltas(session: AiChatSessionRow): Promise<string[]> {
  const since = session.lastSyncedAt ?? 0;
  try {
    const cfg = await getExclusionConfig();
    return cfg.items
      .filter((i) => i.addedAt > since)
      .slice(0, 12)
      .map((i) => `- Do-not-reteach exclusion added: ${i.key} (${i.kind}${i.reason ? ` — ${i.reason}` : ''})`);
  } catch {
    return [];
  }
}

/**
 * Compile the LEAN continuation prompt for an initialized chat: only the
 * state delta since lastSyncedAt (completions, wrong attempts, exclusion
 * changes) + the network delta (new lessons the chat has not seen).
 */
export async function buildLeanAutonomyPrompt(opts: {
  session: AiChatSessionRow;
  userRequest?: string;
}): Promise<{ prompt: string; estimatedTokens: number }> {
  const { session } = opts;
  const [completed, wrong, exclusions] = await Promise.all([
    completedLessonDeltas(session),
    wrongAttemptDeltas(session),
    exclusionDeltas(session),
  ]);
  let deltaLines = [...completed, ...wrong, ...exclusions];
  if (!deltaLines.length) deltaLines = ['No state changes since last sync.'];

  // network delta: lessons created since the chat's last known set
  let networkDelta: string | undefined;
  try {
    const known = new Set(session.lastSyncedLessonIds ?? []);
    const lessons = (await db.lessons.toArray()).sort((a, b) => b.updatedAt - a.updatedAt);
    const fresh = lessons.filter((l) => !known.has(l.id)).slice(0, 20);
    if (fresh.length) {
      networkDelta = fresh.map((l) => `- ${l.id} "${l.title}"${l.level ? ` · ${l.level}` : ''}`).join('\n');
    }
  } catch {
    networkDelta = undefined;
  }

  return compileLeanAutonomyPrompt({ userRequest: opts.userRequest, deltaLines, networkDelta });
}

// ---------------------------------------------------------------------------
// Tier 2 — the Master Transfer Briefing
// ---------------------------------------------------------------------------

/** Most recent lesson level — the learner's effective level tag. */
async function levelFromDbLocal(): Promise<string | undefined> {
  try {
    const lessons = await db.lessons.toArray();
    const recent = lessons.sort((a, b) => b.updatedAt - a.updatedAt)[0];
    return recent?.level;
  } catch {
    return undefined;
  }
}

/**
 * The Master Transfer Briefing for a NEW chat / a different AI: everything
 * needed to take over — profile, itemized knowledge (bounded), the FULL
 * network topology, recent completions + mistakes, active preferences, and
 * the complete capability manifest + bundle JSON contract.
 */
export async function buildTransferBriefing(
  opts: { userRequest?: string } = {},
): Promise<{ prompt: string; estimatedTokens: number }> {
  const lines: string[] = [];

  // (1) learner profile + level + HSK readiness
  const [level, hskReadiness, topology] = await Promise.all([levelFromDbLocal(), hskReadinessLine('3'), computeNetworkTopology()]);
  lines.push('## HANZI LAB MASTER TRANSFER BRIEFING — for a NEW AI chat taking over as curriculum director');
  lines.push('');
  lines.push('## LEARNER PROFILE');
  lines.push(`- Level: ${level ?? 'not yet established — decide from the evidence below'}`);
  if (hskReadiness) lines.push(`- HSK readiness: ${hskReadiness}`);

  // (2) itemized vocabulary states + mastered grammar, honoring the exclusion config
  let known: { word: string; state?: string }[] = [];
  let learning: string[] = [];
  let weak: string[] = [];
  try {
    const items = await db.learnerItems.where('type').equals('word').toArray();
    known = items
      .filter((i) => i.dimensions.overall?.state === 'mastered' || i.dimensions.overall?.state === 'familiar')
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 150)
      .map((i) => ({ word: i.key, state: i.dimensions.overall?.state }));
    learning = items
      .filter((i) => i.dimensions.overall?.state === 'learning')
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 40)
      .map((i) => i.key);
    weak = items
      .filter((i) => Object.values(i.dimensions).some((d) => d.state === 'learning' || d.state === 'dormant'))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 24)
      .map((i) => i.key);
  } catch {
    // learner model unavailable — report nothing rather than fabricate
  }
  if (known.length) {
    lines.push(`- Known vocabulary (state mastered/familiar): ${known.map((v) => `${v.word}[${v.state}]`).join('、')}`);
  }
  if (learning.length) lines.push(`- In-learning vocabulary: ${learning.join('、')}`);
  if (weak.length) lines.push(`- Weak vocabulary (prioritize): ${weak.join('、')}`);
  try {
    const excl = await effectiveExclusions();
    if (excl.enabled && excl.autoMastered.length) {
      lines.push(`- Mastered grammar structures (verified): ${excl.autoMastered.join('、')}`);
    }
    lines.push(...exclusionPromptLines(excl)); // master OFF ⇒ reteaching permitted; ON ⇒ the exclusion list
  } catch {
    lines.push('- DO-NOT-RETEACH: exclusion state unavailable — review is permitted.');
  }

  // (3) the full network topology — link onto these, never duplicate them
  lines.push('');
  lines.push('## CURRENT LESSON NETWORK TOPOLOGY (ids + completion + edges — link onto these nodes)');
  lines.push(topology);

  // (4) recent completions + mistakes
  lines.push('');
  lines.push('## RECENT ACTIVITY');
  try {
    const [progress, lessons] = await Promise.all([db.lessonProgress.toArray(), db.lessons.toArray()]);
    const titleById = new Map(lessons.map((l) => [l.id, l.title]));
    const completed = progress
      .filter((p) => p.completed)
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 8);
    if (completed.length) {
      for (const p of completed) {
        const right = Object.values(p.exerciseResults ?? {}).filter((r) => r?.correct).length;
        const total = Object.keys(p.exerciseResults ?? {}).length;
        lines.push(`- Completed lesson: "${titleById.get(p.lessonId) ?? p.lessonId}"${total ? ` — exercises ${right}/${total}` : ''}`);
      }
    } else {
      lines.push('- No lessons completed yet.');
    }
    const wrong = (await db.attempts.orderBy('ts').reverse().limit(300).toArray())
      .filter((r) => !r.correct)
      .slice(0, 8);
    for (const r of wrong) {
      lines.push(`- Recent mistake (${r.dimension}): answered "${r.response || '(blank)'}" — expected "${r.expected}"`);
    }
    if (!wrong.length) lines.push('- No recorded mistakes.');
  } catch {
    lines.push('- (recent activity unavailable)');
  }

  // (5) active preferences
  lines.push('');
  lines.push('## ACTIVE PREFERENCES');
  try {
    const settings = await getSetting();
    lines.push(
      `- Review session length: ${settings.sessionLength} items · monthly AI spend cap: $${settings.aiSpendCapUsd} · theme: ${settings.theme}`,
    );
  } catch {
    lines.push('- (preferences unavailable)');
  }

  // (6) the FULL capability manifest + bundle JSON contract
  lines.push('');
  lines.push(bundleJsonContract());

  // (7) the user request (or the autonomous default)
  lines.push('');
  lines.push('## THE LEARNER REQUEST (optional — when empty, you decide everything)');
  lines.push(opts.userRequest?.trim() || 'Choose my next optimal step/lessons and return an Autonomous Bundle JSON.');

  const prompt = lines.join('\n');
  return { prompt, estimatedTokens: Math.ceil(prompt.length / 4) };
}
