/**
 * Lesson save-path tests (WS-3, structure-formula pass).
 *
 * Covers the ONE shared save path + the shared paste-exchange helpers:
 *  - saveLessonArtifact round trip: valid lesson → db.lessons row with a fresh
 *    uuid id, createdAt/updatedAt set, blocks normalized (unknown keys
 *    stripped by the Zod parse); source labels preserved ('manual' transport →
 *    'manual-import', 'api' → 'ai-generated', raw labels pass through).
 *  - invalid artifacts rejected with friendly issues; nothing written.
 *  - extractJsonCandidate: fenced markdown, prose-wrapped JSON, trailing
 *    garbage, multiple objects, and the nothing-findable rejection.
 *  - fix hints + buildFixJsonPrompt: malformed lessons yield human-readable
 *    issues containing field paths + concrete hints, and the repair prompt
 *    embeds the issues and the task contract.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  saveLessonArtifact,
  extractJsonCandidate,
  hintForIssue,
  friendlyIssues,
  buildFixJsonPrompt,
  lessonSourceFor,
} from '@/lib/lessons/save';
import { validateLessonArtifact } from '@/lib/lessons/schema';
import type { LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Fixtures — a minimal valid legacy lesson + one with unknown keys to strip
// ---------------------------------------------------------------------------

const BASE_LESSON = {
  id: 'lesson_ws3_1',
  schemaVersion: 1,
  title: '对…来说 — from whose standpoint',
  level: 'HSK 3',
  source: 'ai-generated',
  objectives: ['Use the 对…来说 perspective frame'],
  prerequisites: [],
  targetVocab: [{ word: '来说', pinyin: 'lái shuō', meaning: 'as far as … is concerned' }],
  grammarRefs: ['对…来说 frame'],
  blocks: [
    { type: 'core-intuition', id: 'b1', title: 'Intuition', body: 'Marks WHOSE standpoint a judgement holds from.' },
    {
      type: 'examples',
      id: 'b2',
      title: 'Real usage',
      items: [
        {
          hanzi: '对我来说，汉语很有意思。',
          pinyin: 'duì wǒ lái shuō, hàn yǔ hěn yǒu yìsi.',
          translation: 'For me, Chinese is really interesting.',
          spans: [
            { start: 0, end: 1, role: 'frame', label: '对' },
            { start: 1, end: 2, role: 'slotA', label: '我' },
          ],
        },
      ],
    },
    {
      type: 'exercise',
      id: 'b3',
      exercise: {
        kind: 'cloze',
        id: 'e1',
        sentence: '对我来说，汉语很_。',
        accepted: ['有意思'],
        explanation: 'The comment fills slot B.',
        dimension: 'reading',
      },
    },
  ],
  createdAt: 1,
  updatedAt: 1,
};

/** Same lesson with unknown keys injected at root + inside a block + in a span. */
const LESSON_WITH_JUNK = {
  ...BASE_LESSON,
  bogusRootKey: 'remove me',
  blocks: [
    { ...BASE_LESSON.blocks[0], bogus: 'strip me', another: { nested: true } },
    ...BASE_LESSON.blocks.slice(1).map((b) => ({ ...(b as Record<string, unknown>), extraJunk: 'x' })),
  ],
};

beforeEach(async () => {
  await db.lessons.clear();
});

// ---------------------------------------------------------------------------
// 1. saveLessonArtifact round trip
// ---------------------------------------------------------------------------

describe('saveLessonArtifact', () => {
  it('saves a valid lesson: fresh uuid id, timestamps, db row, blocks normalized', async () => {
    const before = Date.now();
    const out = await saveLessonArtifact(BASE_LESSON, 'manual');
    expect(out.ok).toBe(true);
    if (!out.ok) throw new Error('unexpected rejection');

    // fresh uuid id — never the pasted artifact's id
    expect(out.id).not.toBe(BASE_LESSON.id);
    expect(out.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^les_[0-9a-z]+$/);

    const row = await db.lessons.get(out.id);
    expect(row).toBeTruthy();
    expect(row?.title).toBe(BASE_LESSON.title);
    expect(row?.createdAt).toBeGreaterThanOrEqual(before);
    expect(row?.updatedAt).toBeGreaterThanOrEqual(before);
    expect(row?.blocks.length).toBe(3);

    // unknown keys stripped by the zod parse (normalization contract)
    const junkOut = await saveLessonArtifact(LESSON_WITH_JUNK, 'manual');
    expect(junkOut.ok).toBe(true);
    if (!junkOut.ok) throw new Error('unexpected rejection');
    const normalized = (await db.lessons.get(junkOut.id)) as LessonRow | undefined;
    expect(normalized).toBeTruthy();
    expect('bogusRootKey' in (normalized as object)).toBe(false);
    expect('bogus' in (normalized?.blocks[0] as object)).toBe(false);
    expect('extraJunk' in (normalized?.blocks[1] as object)).toBe(false);
    // the real fields survive normalization untouched
    expect((normalized?.blocks[0] as { body: string }).body).toContain('standpoint');
  });

  it('preserves the source label: transports map onto the lesson source enum', async () => {
    const manual = await saveLessonArtifact(BASE_LESSON, 'manual');
    expect(manual.ok).toBe(true);
    expect(await (await db.lessons.get((manual as { id: string }).id))?.source).toBe('manual-import');

    const api = await saveLessonArtifact(BASE_LESSON, 'api');
    expect(api.ok).toBe(true);
    expect(await (await db.lessons.get((api as { id: string }).id))?.source).toBe('ai-generated');

    const mcp = await saveLessonArtifact(BASE_LESSON, 'mcp');
    expect(mcp.ok).toBe(true);
    const mcpRow = await db.lessons.get((mcp as { id: string }).id);
    expect(mcpRow?.source).toBe('ai-generated');
    expect(mcpRow?.provenance?.provider).toBe('mcp');

    const raw = await saveLessonArtifact(BASE_LESSON, 'manual-import');
    expect(raw.ok).toBe(true);
    expect(await (await db.lessons.get((raw as { id: string }).id))?.source).toBe('manual-import');

    expect(lessonSourceFor('offline-curriculum')).toBe('offline-curriculum');
  });

  it('re-pasting the same artifact creates a NEW row — never an overwrite', async () => {
    const first = await saveLessonArtifact(BASE_LESSON, 'manual');
    const second = await saveLessonArtifact(BASE_LESSON, 'manual');
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) throw new Error('unexpected rejection');
    expect(second.id).not.toBe(first.id);
    expect(await db.lessons.count()).toBe(2);
  });

  it('rejects an invalid lesson with issues and writes NOTHING', async () => {
    const bad = { ...BASE_LESSON, title: '', blocks: [] };
    const out = await saveLessonArtifact(bad, 'manual');
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error('unexpected accept');
    expect(out.issues.length).toBeGreaterThan(0);
    expect(await db.lessons.count()).toBe(0);
  });

  it('rejects non-object junk with issues (never throws)', async () => {
    const out = await saveLessonArtifact('not a lesson', 'manual');
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error('unexpected accept');
    expect(out.issues.length).toBeGreaterThan(0);
    expect(await db.lessons.count()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 2. extractJsonCandidate — the robust paste extractor
// ---------------------------------------------------------------------------

describe('extractJsonCandidate', () => {
  it('extracts from a ```json fenced block with prose around it', () => {
    const text = `Sure! Here is the lesson:\n\`\`\`json\n${JSON.stringify(BASE_LESSON)}\n\`\`\`\nHope this helps!`;
    const out = extractJsonCandidate(text);
    expect(out).not.toBeNull();
    expect((out?.json as { title: string }).title).toBe(BASE_LESSON.title);
  });

  it('extracts from prose-wrapped JSON (no fences at all)', () => {
    const text = `Okay, here you go: ${JSON.stringify({ a: 1, inner: { b: 2 } })} — let me know if you need more.`;
    const out = extractJsonCandidate(text);
    expect(out).not.toBeNull();
    expect(out?.json).toEqual({ a: 1, inner: { b: 2 } });
  });

  it('survives trailing garbage after the object', () => {
    const text = `${JSON.stringify({ a: 1, b: [2, 3] })} trailing words, and even { a stray brace`;
    const out = extractJsonCandidate(text);
    expect(out).not.toBeNull();
    expect(out?.json).toEqual({ a: 1, b: [2, 3] });
  });

  it('picks the LARGEST object when several are present', () => {
    const small = JSON.stringify({ a: 1 });
    const large = JSON.stringify({ a: 1, b: { c: 'x' }, d: [1, 2, 3, 4, 5] });
    const out = extractJsonCandidate(`First ${small} then ${large} end`);
    expect(out?.json).toEqual(JSON.parse(large));
  });

  it('extracts a top-level array', () => {
    const out = extractJsonCandidate(`reply: [1, 2, { "x": "y" }] bye`);
    expect(out?.json).toEqual([1, 2, { x: 'y' }]);
  });

  it('does not break on braces inside strings', () => {
    const payload = { title: 'has } brace { inside', note: 'and \\escape "quotes"' };
    const out = extractJsonCandidate(`json: ${JSON.stringify(payload)} done`);
    expect(out?.json).toEqual(payload);
  });

  it('handles a fence whose content mixes prose + JSON', () => {
    const text = '```\nHere is the object:\n{"k": "v"}\nthanks\n```';
    const out = extractJsonCandidate(text);
    expect(out?.json).toEqual({ k: 'v' });
  });

  it('returns null when nothing findable', () => {
    expect(extractJsonCandidate('no json here at all')).toBeNull();
    expect(extractJsonCandidate('')).toBeNull();
    expect(extractJsonCandidate('{ broken: json ,')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 3. Fix hints + the Fix-JSON prompt
// ---------------------------------------------------------------------------

describe('fix hints', () => {
  it('maps zod messages to concrete suggestions', () => {
    expect(hintForIssue('Invalid input: expected string, received number')).toContain('quotes');
    expect(hintForIssue('Invalid input: expected number, received string')).toContain('plain number');
    expect(hintForIssue('Invalid enum value. Expected one of: "a", "b"')).toContain('allowed values');
    expect(hintForIssue('Required')).toContain('missing');
    expect(hintForIssue('Too small: expected array to have >=1 items')).toContain('minimum');
  });

  it('appends hints to "path: message" issue lines', () => {
    const friendly = friendlyIssues(['targetVocab[0].word: Invalid input: expected string, received number']);
    expect(friendly[0]).toContain('targetVocab[0].word');
    expect(friendly[0]).toContain('Invalid input');
    expect(friendly[0]).toContain(' — ');
  });

  it('a malformed lesson yields human-readable issues containing field paths', () => {
    const bad = {
      ...BASE_LESSON,
      blocks: [
        {
          type: 'examples',
          id: 'b_bad',
          title: 't',
          items: [{ hanzi: 'x', pinyin: 'y', translation: 'z', spans: [{ start: 0, end: 'nope', role: 'frame' }] }],
        },
        ...BASE_LESSON.blocks.slice(1),
      ],
    };
    const out = validateLessonArtifact(bad);
    expect(out.ok).toBe(false);
    if (out.ok) throw new Error('unexpected accept');
    const spanIssue = out.issues.find((i) => i.includes('spans'));
    expect(spanIssue).toMatch(/blocks\[0\]\.items\[0\]\.spans\[0\]\.end/);
    // every issue is friendly-mappable (hint appended without destroying the path)
    const friendly = friendlyIssues(out.issues);
    expect(friendly.some((f) => f.startsWith('blocks[0].items[0].spans[0].end'))).toBe(true);
  });
});

describe('buildFixJsonPrompt', () => {
  it('embeds the issues, the task contract and the broken reply', () => {
    const issues = ['blocks[0].items[0].spans[0].end: Invalid input: expected number, received string'];
    const prompt = buildFixJsonPrompt('lesson', issues, '{"broken": true}');
    expect(prompt).toContain('lesson');
    expect(prompt).toContain(issues[0]);
    expect(prompt).toContain('VALIDATION ISSUES');
    expect(prompt).toContain('JSON CONTRACT');
    expect(prompt).toContain('HANZI LAB LESSON GENERATION CONTRACT');
    expect(prompt).toContain('{"broken": true}');
    expect(prompt).toContain('no markdown fences');
  });
});
