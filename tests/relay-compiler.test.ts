/**
 * Relay Loop compiler baselines — L1/L2/L3 of the pipeline:
 *  - resolveAnchorSpan / verifyIndexSpan (deterministic span resolution)
 *  - pinyinParity (Hanzi ↔ syllable parity, 儿 tolerance, punctuation ignored)
 *  - levenshtein / didYouMean (现实 vs 实现 distance 2, ranked hints)
 *  - hanziVerdict + antiRepeatOverlap
 *  - validateLessonPayload + compileWriteStep (per-op L1+L2 compile with
 *    injected lookups)
 *  - the policy gate: P1 delete-implying keys, P2 mastery mutation, P3
 *    do-not-reteach, P4 declared update modes, P5 archive approval gate,
 *    P6 block allowlist, P7 allowWrite=false sandbox.
 *
 * Pure functions only — no Dexie (the executor suite covers the store).
 */
import { describe, it, expect } from 'vitest';
import {
  resolveAnchorSpan,
  verifyIndexSpan,
  pinyinParity,
  countHanzi,
  countPinyinSyllables,
  levenshtein,
  didYouMean,
  hanziVerdict,
  antiRepeatOverlap,
  validateLessonPayload,
  compileWriteStep,
  stepRefs,
  checkStepRefs,
  planRefProducers,
  validatePlanInput,
} from '@/lib/relay/compiler';
import { checkWritePolicy, checkPlanPolicy, isWriteStep } from '@/lib/relay/policy';
import type { RelayPlan, RelayStep, RelayWriteStep } from '@/lib/relay/registry';
import { RELAY_PLAN_FORMAT } from '@/lib/relay/contracts';
import type { LessonRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// fixtures
// ---------------------------------------------------------------------------

const PASSAGE = '我今天在学校学习中文。'; // 11 chars, 学校 at [4,6)

/** A minimal schema-valid lesson payload for create_lesson steps. */
function lessonPayload(overrides: Record<string, unknown> = {}) {
  return {
    title: '时间和地点',
    level: 'HSK 3',
    objectives: ['Ask where something is'],
    prerequisites: [],
    targetVocab: [
      { word: '学', pinyin: 'xué', meaning: 'to learn' },
    ],
    grammarRefs: ['在 + place'],
    blocks: [{ type: 'core-intuition', id: 'b1', title: 'Intuition', body: 'Where things are.' }],
    ...overrides,
  };
}

/** Compile one write step through the L1+L2 gate (empty deps by default). */
async function compile(step: RelayWriteStep, available = new Set<string>(), deps: Parameters<typeof compileWriteStep>[3] = {}) {
  return compileWriteStep(step, 0, { available }, deps, {});
}

/** A validated plan (L0) wrapping the given steps + scope. */
function validatedPlan(steps: unknown[], scope?: unknown): RelayPlan {
  const res = validatePlanInput({
    format: RELAY_PLAN_FORMAT,
    taskGroupId: 'tg-compiler',
    taskTitle: 'Compiler test',
    session: { status: 'continue', summary: 's' },
    scope,
    steps,
  });
  if (!res.ok) throw new Error(`L0 rejected the fixture plan: ${res.details.join(' | ')}`);
  return res.plan;
}

// ---------------------------------------------------------------------------
// L2b — anchor → span resolution
// ---------------------------------------------------------------------------

describe('relay compiler — resolveAnchorSpan', () => {
  it('resolves an anchored part to the exact [start,end) range', () => {
    expect(resolveAnchorSpan(PASSAGE, ['学校'])).toEqual({ ok: true, start: 4, end: 6 });
  });

  it('concatenates multi-part anchors before searching', () => {
    expect(resolveAnchorSpan(PASSAGE, ['学', '校'])).toEqual({ ok: true, start: 4, end: 6 });
    expect(resolveAnchorSpan('他每天学习。', ['每天', '学习'])).toEqual({ ok: true, start: 1, end: 5 });
  });

  it('occurrence=2 finds the SECOND occurrence', () => {
    const text = '他每天学习，晚上也学习。'; // 学习 at 3 and 9
    expect(resolveAnchorSpan(text, ['学习'], 2)).toEqual({ ok: true, start: 9, end: 11 });
    expect(resolveAnchorSpan(text, ['学习'], 1)).toEqual({ ok: true, start: 3, end: 5 });
  });

  it('a missing anchor fails with text-length + nearest-snippet context', () => {
    const res = resolveAnchorSpan(PASSAGE, ['不存在的字符串']);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.message).toContain('不存在的字符串');
    expect(res.message).toContain('not found');
    expect(res.message).toContain('text length 11');
    expect(res.message).toContain(`Nearest snippet: "${PASSAGE}"`);
  });

  it('a missing occurrence reports how many exist', () => {
    const res = resolveAnchorSpan('他每天学习，晚上也学习。', ['学习'], 3);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.message).toContain('occurrence 3');
    expect(res.message).toContain('2 occurrence(s) exist');
  });

  it('an empty parts list fails honestly', () => {
    const res = resolveAnchorSpan(PASSAGE, ['']);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.message).toContain('Empty anchor');
  });
});

describe('relay compiler — verifyIndexSpan', () => {
  it('accepts an in-bounds non-empty span', () => {
    expect(verifyIndexSpan('abcdef', 1, 3)).toEqual({ ok: true, start: 1, end: 3 });
    expect(verifyIndexSpan(PASSAGE, 0, 11)).toEqual({ ok: true, start: 0, end: 11 });
  });

  it('rejects out-of-bounds spans with the text length in the message', () => {
    for (const [start, end] of [[-1, 2], [0, 13], [6, 6], [7, 7], [0, 0], [5, 1]] as const) {
      const res = verifyIndexSpan(PASSAGE, start, end);
      expect(res.ok).toBe(false);
      if (res.ok) throw new Error(`unexpected success for [${start},${end})`);
      expect(res.message).toContain(`[${start},${end})`);
      expect(res.message).toContain('out of bounds (text length 11)');
      expect(res.message).toContain('Nearest snippet');
    }
  });

  it('an empty span fails (start < end is required)', () => {
    expect(verifyIndexSpan('abc', 2, 2).ok).toBe(false);
    expect(verifyIndexSpan('abc', 3, 3).ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// L2c — pinyin ↔ Hanzi parity
// ---------------------------------------------------------------------------

describe('relay compiler — pinyinParity', () => {
  it('a matching pair passes with the exact counts echoed', () => {
    expect(pinyinParity('学习', 'xué xí')).toEqual({ level: 'pass', message: '2 Hanzi = 2 pinyin syllables.' });
    expect(pinyinParity('学', 'xué')).toEqual({ level: 'pass', message: '1 Hanzi = 1 pinyin syllables.' });
  });

  it('a mismatch fails with the "N Hanzi vs M pinyin syllables" counts', () => {
    const res = pinyinParity('我在学校图书馆学习中文', 'wǒ zài tú shū guǎn yán jiū ba'); // 11 vs 8
    expect(res.level).toBe('fail');
    expect(res.message).toBe('11 Hanzi vs 8 pinyin syllables (pinyin missing syllables).');
    const extra = pinyinParity('好', 'hǎo ma');
    expect(extra.level).toBe('fail');
    expect(extra.message).toBe('1 Hanzi vs 2 pinyin syllables (pinyin has extra syllables).');
  });

  it('punctuation and whitespace are ignored on both sides', () => {
    expect(countHanzi('你，好。')).toBe(2);
    expect(countHanzi('A1B2你 好!')).toBe(2);
    expect(countPinyinSyllables('nǐ hǎo, ma?')).toBe(3);
    expect(countPinyinSyllables('xué xí ——')).toBe(2);
    expect(pinyinParity('你好！', 'nǐ hǎo ！')).toEqual({ level: 'pass', message: '2 Hanzi = 2 pinyin syllables.' });
  });

  it('儿 merging is tolerated as a note, not a failure', () => {
    const res = pinyinParity('哪儿', 'nǎr');
    expect(res.level).toBe('note');
    expect(res.message).toBe('2 Hanzi vs 1 pinyin syllables — consistent with 儿 merging (r-coloring).');
    expect(pinyinParity('花开了', 'huā kāi le').level).toBe('pass'); // 3 = 3
    // 儿 tolerance only forgives MISSING syllables AND only when a 儿
    // character is actually present in the hanzi to absorb them
    expect(pinyinParity('花儿开', 'huār kāi').level).toBe('note'); // 3 vs 2, one 儿
  });

  it('a letterless pinyin gloss is skipped, not judged', () => {
    const res = pinyinParity('学习', '———');
    expect(res.level).toBe('skip');
    expect(res.message).toContain('placeholder gloss');
  });
});

// ---------------------------------------------------------------------------
// L2d — levenshtein + did-you-mean
// ---------------------------------------------------------------------------

describe('relay compiler — levenshtein + didYouMean', () => {
  it('现实 vs 实现 is edit distance 2', () => {
    expect(levenshtein('现实', '实现')).toBe(2);
    expect(levenshtein('abc', 'abc')).toBe(0);
    expect(levenshtein('', 'abc')).toBe(3);
    expect(levenshtein('kitten', 'sitting')).toBe(3);
  });

  it('didYouMean ranks the closest candidates first', () => {
    const hints = didYouMean('现实', ['实现', '现在', '发现']);
    expect(hints[0]).toBe('现在'); // distance 1
    expect(hints).toContain('实现'); // distance 2
    expect(hints.length).toBe(3);
  });

  it('hanziVerdict: exact CC-CEDICT hit passes', () => {
    const res = hanziVerdict('学', { word: { s: '学', r: [{ p: 'xue2', d: ['to learn'] }] }, charMeta: {} }, []);
    expect(res).toEqual({ level: 'pass', message: '"学" — exact CC-CEDICT hit.' });
  });

  it('hanziVerdict: all constituent chars known → pass-note compound', () => {
    const res = hanziVerdict('学校', { word: undefined, charMeta: { 学: {}, 校: {} } }, []);
    expect(res.level).toBe('pass-note');
    expect(res.message).toContain('every constituent char exists');
  });

  it('hanziVerdict: unknown chars → warn with a "did you mean" hint', () => {
    // NOTE: a multi-char word keeps this deterministic — see the BUG note in
    // the final report: HANZI_RE is a /g regex used with .test(), so a
    // SINGLE-char word intermittently false-negatives the no-Hanzi guard
    // depending on prior call state.
    const res = hanziVerdict('现实', { word: undefined, charMeta: {} }, ['现在', '实现', '发现']);
    expect(res.level).toBe('warn');
    expect(res.message).toContain('"现实" unknown');
    expect(res.message).toContain('char "现", "实" not in charMeta');
    expect(res.message).toContain(`did you mean '现在'`);
  });

  it('hanziVerdict: no Hanzi at all → fail', () => {
    const res = hanziVerdict('hello', { word: undefined, charMeta: {} }, []);
    expect(res.level).toBe('fail');
    expect(res.message).toContain('contains no Hanzi');
  });
});

// ---------------------------------------------------------------------------
// L2e — anti-repeat overlap
// ---------------------------------------------------------------------------

describe('relay compiler — antiRepeatOverlap', () => {
  it('reports words already taught with their lesson id + title', () => {
    const existing: LessonRow[] = [
      {
        ...({} as unknown as LessonRow),
        id: 'lt_1',
        title: 'Time and place',
        targetVocab: [
          { word: '学', pinyin: 'xué', meaning: 'to learn' },
          { word: '学校', pinyin: 'xué xiào', meaning: 'school' },
        ],
      },
    ];
    const report = antiRepeatOverlap(['学', '新词'], existing);
    expect(report.overlapped).toEqual(['学']);
    expect(report.total).toBe(2);
    expect(report.lines).toEqual(['学 already taught in lt_1 ("Time and place")']);
  });

  it('returns an empty overlap for fresh targets', () => {
    const report = antiRepeatOverlap(['新词'], []);
    expect(report).toEqual({ overlapped: [], total: 1, lines: [] });
  });
});

// ---------------------------------------------------------------------------
// L2a — validateLessonPayload
// ---------------------------------------------------------------------------

describe('relay compiler — validateLessonPayload', () => {
  it('accepts a minimal lesson payload and injects the identity placeholders', () => {
    const res = validateLessonPayload(lessonPayload(), 1);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('unexpected failure');
    const lesson = res.lesson as { id: string; source: string; schemaVersion: number };
    expect(lesson.id).toBe('relay_placeholder');
    expect(lesson.source).toBe('ai-generated');
    expect(lesson.schemaVersion).toBe(1);
  });

  it('rejects a payload missing required fields with path-prefixed issues', () => {
    const res = validateLessonPayload({ level: 'HSK 3' }, 1);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.issues.length).toBeGreaterThanOrEqual(1);
    expect(res.issues.join(' | ')).toContain('title');
  });
});

// ---------------------------------------------------------------------------
// L1 + L2 — compileWriteStep
// ---------------------------------------------------------------------------

describe('relay compiler — compileWriteStep', () => {
  it('create_lesson: a valid payload compiles', async () => {
    const step = { op: 'create_lesson', ref: '$l_1', version: 1, lesson: lessonPayload() } as RelayWriteStep;
    // a fresh ref producer must NOT already sit in the available set (L1)
    const res = await compile(step);
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('unexpected failure');
    expect(res.compiled.op).toBe('create_lesson');
  });

  it('create_lesson: pinyin/Hanzi mismatch fails with indexed counts (学习 vs xué)', async () => {
    const step = {
      op: 'create_lesson',
      version: 1,
      lesson: lessonPayload({ targetVocab: [{ word: '学习', pinyin: 'xué', meaning: 'to study' }] }),
    } as RelayWriteStep;
    const res = await compile(step);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.errors[0]).toContain('targetVocab[0]');
    expect(res.errors[0]).toContain('2 Hanzi vs 1 pinyin syllables');
  });

  it('create_lesson: mismatched dialogue lines and example sentences fail too', async () => {
    const lesson = lessonPayload({
      blocks: [
        { type: 'core-intuition', id: 'b1', title: 'Int', body: 'x' },
        { type: 'examples', id: 'b2', title: 'Ex', items: [{ hanzi: '我去学校。', pinyin: 'wǒ qù', translation: 'I go.' }] },
        {
          type: 'dialogue',
          id: 'b3',
          title: 'D',
          lines: [{ speaker: 'A', hanzi: '你好', pinyin: 'nǐ', translation: 'hi' }],
        },
      ],
    });
    const res = await compile({ op: 'create_lesson', version: 1, lesson } as RelayWriteStep);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    const joined = res.errors.join(' | ');
    expect(joined).toContain('blocks[1].items[0]'); // 5 Hanzi vs 2 syllables
    expect(joined).toContain('blocks[2].lines[0]'); // 2 Hanzi vs 1 syllable
  });

  it('link_lessons: an unknown $ref fails L1 with the symbolic ref named', async () => {
    const step = {
      op: 'link_lessons',
      edges: [{ from: '$nope', to: 'lt_1', kind: 'prerequisite' as const }],
    } as RelayWriteStep;
    const res = await compile(step);
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.errors[0]).toContain('Unknown $ref "$nope"');
  });

  it('analyze_passage: a broken anchor fails with passage-length context', async () => {
    const step = {
      op: 'analyze_passage',
      passageId: 'psg_1',
      grammarSpans: [{ pattern: '在 + place', spans: [{ parts: ['不存在的字符串'] }], explanation: 'locative' }],
    } as RelayWriteStep;
    const res = await compile(step, new Set(), {
      getPassage: async () => ({ text: PASSAGE, title: 'My day' }),
    });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.errors[0]).toContain('grammarSpans "在 + place" span [0]');
    expect(res.errors[0]).toContain('text length 11');
    expect(res.errors[0]).toContain('Nearest snippet');
  });

  it('analyze_passage: a resolvable anchor compiles to exact index spans', async () => {
    const step = {
      op: 'analyze_passage',
      passageId: 'psg_1',
      grammarSpans: [
        { pattern: '在 + place', spans: [{ parts: ['学校'] }, { start: 0, end: 1 }], explanation: 'locative 在' },
      ],
    } as RelayWriteStep;
    const res = await compile(step, new Set(), { getPassage: async () => ({ text: PASSAGE, title: 'T' }) });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('unexpected failure');
    expect(res.compiled).toEqual({
      op: 'analyze_passage',
      grammarStructures: [{ pattern: '在 + place', spans: [{ start: 4, end: 6 }, { start: 0, end: 1 }], explanation: 'locative 在' }],
    });
  });

  it('analyze_passage: a missing passage fails honestly', async () => {
    const step = {
      op: 'analyze_passage',
      passageId: 'psg_missing',
      grammarSpans: [{ pattern: 'x', spans: [{ parts: ['学校'] }], explanation: 'y' }],
    } as RelayWriteStep;
    const res = await compile(step, new Set(), { getPassage: async () => undefined });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.errors[0]).toContain('psg_missing');
    expect(res.errors[0]).toContain('not found locally');
  });

  it('upsert_vocab_group: invalid items drop per-item, valid siblings proceed', async () => {
    const step = {
      op: 'upsert_vocab_group',
      name: 'Travel',
      mode: 'merge' as const,
      items: [
        { entityType: 'word' as const, key: '学' },
        { entityType: 'word' as const, key: 'not-hanzi' },
      ],
    } as RelayWriteStep;
    const res = await compile(step, new Set(), {
      lookupWord: async (w) => (w === '学' ? { s: '学', r: [{ p: 'xue2', d: ['learn'] }] } : undefined),
      lookupCharMeta: async (c) => (c === '学' ? { radical: null, decomposition: null, strokeCount: null } : undefined),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) throw new Error('unexpected failure');
    expect(res.compiled).toMatchObject({ op: 'upsert_vocab_group', droppedCount: 1, items: [{ entityType: 'word', key: '学' }] });
    expect(res.warnings.join(' ')).toContain('1 item(s) dropped');
  });

  it('upsert_vocab_group: all-invalid items fail the step with perItemErrors', async () => {
    const step = {
      op: 'upsert_vocab_group',
      name: 'Broken',
      mode: 'merge' as const,
      items: [
        { entityType: 'word' as const, key: 'aaa' },
        { entityType: 'word' as const, key: 'bbb' },
      ],
    } as RelayWriteStep;
    const res = await compile(step, new Set(), {
      lookupWord: async () => undefined,
      lookupCharMeta: async () => undefined,
    });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.perItemErrors).toEqual([
      { index: 0, message: expect.stringContaining('contains no Hanzi') },
      { index: 1, message: expect.stringContaining('contains no Hanzi') },
    ]);
    expect(res.errors[0]).toContain('items[0]');
  });

  it('enrich_word: example pinyin parity failures surface with the example prefix', async () => {
    const step = {
      op: 'enrich_word',
      word: '学',
      examples: [{ zh: '我学习。', pinyin: 'wǒ' }],
    } as RelayWriteStep;
    const res = await compile(step, new Set(), {
      lookupWord: async () => ({ s: '学', r: [{ p: 'xue2', d: ['learn'] }] }),
      lookupCharMeta: async () => undefined,
    });
    expect(res.ok).toBe(false);
    if (res.ok) throw new Error('unexpected success');
    expect(res.errors[0]).toContain('example "我学习。…"');
    expect(res.errors[0]).toContain('3 Hanzi vs 1 pinyin syllables');
  });

  it('update_lesson / set_recommended_next compile through the default branch', async () => {
    const upd = await compile({ op: 'update_lesson', id: 'lt_1', mode: 'merge', patch: {} } as RelayWriteStep);
    expect(upd.ok).toBe(true);
    const rec = await compile({ op: 'set_recommended_next', lessonIds: ['lt_1'], rationale: 'next up' } as RelayWriteStep);
    expect(rec.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// L1 — symbolic refs
// ---------------------------------------------------------------------------

describe('relay compiler — stepRefs / checkStepRefs / planRefProducers', () => {
  it('stepRefs lists producers and consumers per op', () => {
    expect(stepRefs({ op: 'create_lesson', ref: '$l_1', version: 1, lesson: lessonPayload() } as RelayStep)).toEqual({
      produces: '$l_1',
      consumes: [],
    });
    expect(stepRefs({ op: 'update_lesson', id: '$l_1', mode: 'merge', patch: {} } as RelayStep)).toEqual({
      produces: undefined,
      consumes: ['$l_1'],
    });
    const link = {
      op: 'link_lessons',
      edges: [
        { from: '$l_1', to: '$l_2', kind: 'prerequisite' as const },
        { from: '$l_1', to: 'lt_9', kind: 'deepens' as const },
      ],
    } as RelayStep;
    expect(stepRefs(link)).toEqual({ produces: undefined, consumes: ['$l_1', '$l_2'] });
    expect(stepRefs({ op: 'query_lessons' } as RelayStep)).toEqual({ produces: undefined, consumes: [] });
  });

  it('checkStepRefs rejects unknown and duplicate refs', () => {
    expect(checkStepRefs({ op: 'update_lesson', id: '$ghost', mode: 'merge', patch: {} } as RelayStep, 1, new Set()).errors).toEqual([
      'Unknown $ref "$ghost" — not produced by an earlier step of this plan and not in the session refMap.',
    ]);
    const dup = checkStepRefs({ op: 'create_lesson', ref: '$l_1', version: 1, lesson: lessonPayload() } as RelayStep, 2, new Set(['$l_1']));
    expect(dup.errors[0]).toContain('produced twice');
    expect(checkStepRefs({ op: 'update_lesson', id: '$l_1', mode: 'merge', patch: {} } as RelayStep, 1, new Set(['$l_1'])).errors).toEqual([]);
  });

  it('planRefProducers maps every produced ref to its first step index', () => {
    const plan = validatedPlan([
      { op: 'create_lesson', ref: '$a', version: 1, lesson: lessonPayload() },
      { op: 'note', text: 'mid' },
      { op: 'create_lesson', ref: '$b', version: 1, lesson: lessonPayload() },
    ]);
    expect(planRefProducers(plan)).toEqual(
      new Map([
        ['$a', 0],
        ['$b', 2],
      ]),
    );
  });
});

// ---------------------------------------------------------------------------
// L3 — the policy gate
// ---------------------------------------------------------------------------

describe('relay policy — checkWritePolicy (per-step L3)', () => {
  it('P4: update_lesson must carry a declared mode (L0 enforces it; L3 defends in depth)', () => {
    // The registry schema requires mode — a plan without it never passes L0:
    const l0 = validatePlanInput({
      format: RELAY_PLAN_FORMAT,
      taskGroupId: 'tg-p4',
      taskTitle: 'P4',
      session: { status: 'continue', summary: 's' },
      steps: [{ op: 'update_lesson', id: 'lt_1', patch: { objectives: ['o'] } }],
    });
    expect(l0.ok).toBe(false);
    if (l0.ok) throw new Error('unexpected L0 success');
    expect(l0.details[0]!.startsWith('steps[0].mode')).toBe(true);
    // Defense in depth: a smuggled non-merge/replace mode fails P4
    const violations = checkWritePolicy(
      { op: 'update_lesson', id: 'lt_1', mode: 'upsert', patch: {} } as unknown as RelayWriteStep,
      0,
      {},
    );
    expect(violations).toEqual([
      expect.objectContaining({ rule: 'P4-update-mode-declared', severity: 'fail', stepIndex: 0 }),
    ]);
  });

  it('P5: archive_lesson without an approved destructive-confirm fails; approval passes', () => {
    const step = { op: 'archive_lesson', id: 'les_a' } as RelayWriteStep;
    const fail = checkWritePolicy(step, 0, {});
    expect(fail).toHaveLength(1);
    expect(fail[0]).toMatchObject({ rule: 'P5-archive-needs-approved-ask', severity: 'fail' });
    expect(fail[0]!.message).toContain('destructive-confirm');
    expect(fail[0]!.message).toContain('les_a');

    // approved by raw id
    expect(
      checkWritePolicy(step, 0, { approvedDestructive: [{ questionId: 'q1', lessonIds: ['les_a'] }] }),
    ).toEqual([]);
    // approved by $ref through the session refMap
    expect(
      checkWritePolicy({ op: 'archive_lesson', id: 'les_a' } as RelayWriteStep, 0, {
        sessionRefMap: { $l_1: 'les_a' },
        approvedDestructive: [{ questionId: 'q1', lessonIds: ['$l_1'] }],
      }),
    ).toEqual([]);
  });

  it('P1: delete-implying keys are structurally blocked anywhere in the payload', () => {
    const violations = checkWritePolicy(
      { op: 'update_lesson', id: 'lt_1', mode: 'merge', patch: { delete: true } } as unknown as RelayWriteStep,
      0,
      {},
    );
    expect(violations).toEqual([
      expect.objectContaining({ rule: 'P1-zero-hard-deletes', severity: 'fail' }),
    ]);
    expect(violations[0]!.message).toContain('implies deletion');
    expect(violations[0]!.message).toContain('archive_lesson');
    // nested smuggle
    const nested = checkWritePolicy(
      {
        op: 'update_lesson',
        id: 'lt_1',
        mode: 'merge',
        patch: { objectives: ['o'], notes: [{ hard_delete: 1 }] },
      } as unknown as RelayWriteStep,
      0,
      {},
    );
    expect(nested.some((v) => v.rule === 'P1-zero-hard-deletes' && v.message.includes('hard_delete'))).toBe(true);
  });

  it('P2: mastery-mutating keys are structurally blocked', () => {
    const violations = checkWritePolicy(
      { op: 'update_lesson', id: 'lt_1', mode: 'merge', patch: { mastery: { overall: 'mastered' } } } as unknown as RelayWriteStep,
      0,
      {},
    );
    expect(violations).toEqual([
      expect.objectContaining({ rule: 'P2-no-mastery-mutation', severity: 'fail' }),
    ]);
  });

  it('P3: do-not-reteach words fail create_lesson only when the master switch is ON', () => {
    const step = {
      op: 'create_lesson',
      version: 1,
      lesson: lessonPayload({ targetVocab: [{ word: '学', pinyin: 'xué', meaning: 'x' }] }),
    } as RelayWriteStep;
    const fail = checkWritePolicy(step, 0, { exclusions: { enabled: true, items: ['学'] } });
    expect(fail).toEqual([
      expect.objectContaining({ rule: 'P3-do-not-reteach', severity: 'fail' }),
    ]);
    expect(fail[0]!.message).toContain('do-not-reteach');
    expect(checkWritePolicy(step, 0, { exclusions: { enabled: false, items: ['学'] } })).toEqual([]);
    expect(checkWritePolicy(step, 0, { exclusions: { enabled: true, items: [] } })).toEqual([]);
  });

  it('P6: lesson blocks render only through the allowlist', () => {
    const step = {
      op: 'create_lesson',
      version: 1,
      lesson: lessonPayload({
        blocks: [{ type: 'holographic-quiz', id: 'b1' }],
      }),
    } as unknown as RelayWriteStep;
    const violations = checkWritePolicy(step, 0, {});
    expect(violations).toEqual([expect.objectContaining({ rule: 'P6-block-allowlist', severity: 'fail' })]);
    expect(violations[0]!.message).toContain('holographic-quiz');
    expect(violations[0]!.message).toContain('core-intuition');
  });

  it('clean steps produce no violations', () => {
    const step = { op: 'create_lesson', ref: '$l_1', version: 1, lesson: lessonPayload() } as RelayWriteStep;
    expect(checkWritePolicy(step, 0, {})).toEqual([]);
  });
});

describe('relay policy — checkPlanPolicy (plan-level sweep)', () => {
  const writePlan = (scope?: unknown) =>
    validatedPlan(
      [
        { op: 'note', text: 'hello' },
        { op: 'create_lesson', ref: '$l_1', version: 1, lesson: lessonPayload() },
      ],
      scope,
    );

  it('P7: scope.allowWrite=false sandboxes the round to READ-only', () => {
    const plan = writePlan({ allowWrite: false });
    const violations = checkPlanPolicy(plan, {});
    expect(violations).toEqual([
      expect.objectContaining({ rule: 'P7-read-only-scope', severity: 'fail' }),
    ]);
    expect(violations[0]!.message).toContain('step(s) 2');
    // explicit context agrees with the plan scope
    expect(checkPlanPolicy(writePlan(), { scopeAllowWrite: false })).toHaveLength(1);
    expect(checkPlanPolicy(writePlan(), { scopeAllowWrite: true })).toEqual([]);
    // a read-only plan with no write steps never trips P7
    expect(checkPlanPolicy(validatedPlan([{ op: 'query_lessons' }]), { scopeAllowWrite: false })).toEqual([]);
  });

  it('plan-wide P1/P2 sweep catches smuggled keys inside write steps', () => {
    const plan = writePlan();
    // simulate a smuggled key via a patched step object
    const smuggled = { ...plan, steps: [{ ...(plan.steps[1] as RelayStep), deleted: true }] } as unknown as RelayPlan;
    const violations = checkPlanPolicy(smuggled, {});
    expect(violations.some((v) => v.rule === 'P1-zero-hard-deletes')).toBe(true);
  });

  it('isWriteStep classifies the taxonomy', () => {
    expect(isWriteStep({ op: 'create_lesson' } as RelayStep)).toBe(true);
    expect(isWriteStep({ op: 'archive_lesson' } as RelayStep)).toBe(true);
    expect(isWriteStep({ op: 'query_lessons' } as RelayStep)).toBe(false);
    expect(isWriteStep({ op: 'ask_human' } as RelayStep)).toBe(false);
  });
});
