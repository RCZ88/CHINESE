/**
 * Dictionary breakdown strip tests (v5.5 §5.1 fix).
 *
 * Covers the pure logic the DictionaryWorkspace strip runs:
 *  - multi-hanzi extraction from 我想学习中文 → chips 我/想/学习/中文
 *    (per-WORD segmentit segmentation; multi-char segments stay whole chips
 *    only when they are real CC-CEDICT headwords; singles dedupe per the
 *    pre-existing extractHanzi rules);
 *  - chip click → activeSearchTerm = the clicked term while sentenceQuery
 *    stays the full sentence (the strip stays visible, chip highlighted);
 *  - reset restores the full-sentence term;
 *  - the REAL search pipeline returns the exact entry PLUS the compounds
 *    CONTAINING the term (clicking 学 lists 学, 学习, 学生 AND 大学, 学校,
 *    同学) — the same pipeline typing the term runs.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { db } from '@/lib/db/db';
import type { DictionaryWord } from '@/lib/domain/types';
import {
  breakdownChipsFor,
  extractBreakdownChips,
  resolveBreakdownFocus,
  uniqueHanzi,
} from '@/lib/dictionary/breakdown';
import { ensureSegmenter, segmentSentence } from '@/lib/segmentation/segment';
import { ensureIndex, search } from '@/lib/dictionary/dictionary';

/** Mini CC-CEDICT-shaped pack: [simplified, pinyin, definition, SUBTLEX freq]. */
const MINI_CEDICT: [string, string, string, number?][] = [
  ['我', 'wo3', 'I; me; my', 50147],
  ['想', 'xiang3', 'to think; to want', 6325],
  ['学', 'xue2', 'to learn', 185],
  ['习', 'xi2', 'to practise', 95],
  ['中', 'zhong1', 'middle; China', 900],
  ['文', 'wen2', 'writing; language', 800],
  ['学习', 'xue2 xi2', 'to study', 71],
  ['中文', 'zhong1 wen2', 'Chinese language', 4],
  ['大学', 'da4 xue2', 'university', 132],
  ['学校', 'xue2 xiao4', 'school', 223],
  ['学生', 'xue2 sheng1', 'student', 87],
  ['同学', 'tong2 xue2', 'classmate', 30],
];

beforeAll(async () => {
  // seed the offline dictionary pack FIRST, then build the in-memory index —
  // the workspace runs the same ensureIndex() against the same rows.
  await db.dictionaryWords.clear();
  await db.dictionaryWords.bulkPut(
    MINI_CEDICT.map(([s, p, d, f]): DictionaryWord => ({ s, r: [{ p, d: [d] }], ...(f !== undefined ? { f } : {}) })),
  );
  await ensureIndex();
  await ensureSegmenter();
});

// ---------------------------------------------------------------------------
// multi-hanzi chip extraction
// ---------------------------------------------------------------------------

describe('breakdown chip extraction — 我想学习中文 → 我/想/学习/中文', () => {
  it('segments per word + constituent chars: word chips stay whole AND their chars appear', async () => {
    // the real pipeline the workspace runs (segmentit + CC-CEDICT verification):
    // segmentit yields 我想/学习/中文; 我想 is NOT a headword → 我 + 想 chips;
    // 学习/中文 are headwords → whole word chips PLUS their constituent chars
    // (spec §5.1 “every word and constituent character” — 学 sits next to 学习).
    const chips = await breakdownChipsFor('我想学习中文');
    expect(chips.map((c) => c.term)).toEqual(['我', '想', '学习', '学', '习', '中文', '中', '文']);
    expect(chips.map((c) => c.word)).toEqual([false, false, true, false, false, true, false, false]);
  });

  it('uses the real segmentit tokens (mirror of the workspace pipeline)', () => {
    const tokens = segmentSentence('我想学习中文').map((t) => t.text);
    expect(tokens).toEqual(['我想', '学习', '中文']);
    const headwords = new Set(['学习', '中文']); // verified via lookupWord in breakdownChipsFor
    const chips = extractBreakdownChips(tokens, (t) => headwords.has(t));
    expect(chips.map((c) => c.term)).toEqual(['我', '想', '学习', '学', '习', '中文', '中', '文']);
  });

  it('non-CJK tokens never become chips', () => {
    const chips = extractBreakdownChips(['我', '，', 'hello', '中文'], (t) => t === '中文');
    expect(chips.map((c) => c.term)).toEqual(['我', '中文', '中', '文']);
    expect(chips[1].word).toBe(true);
    expect(chips[2].word).toBe(false);
  });

  it('single characters dedupe in first-appearance order (the existing strip rule)', () => {
    expect(extractBreakdownChips(['我', '想', '我', '中文', '想'])).toEqual([
      { term: '我', word: false },
      { term: '想', word: false },
      { term: '中', word: false },
      { term: '文', word: false },
    ]);
  });

  it('a multi-char segment without a dictionary entry splits into single chars', () => {
    const chips = extractBreakdownChips(['我想']);
    expect(chips.map((c) => c.term)).toEqual(['我', '想']);
    expect(chips.every((c) => !c.word)).toBe(true);
  });

  it('uniqueHanzi dedupes CJK characters of the raw query', () => {
    expect(uniqueHanzi('我想学习中文')).toEqual(['我', '想', '学', '习', '中', '文']);
    expect(uniqueHanzi('我学中文，我也学')).toEqual(['我', '学', '中', '文', '也']);
  });
});

// ---------------------------------------------------------------------------
// focus state machine
// ---------------------------------------------------------------------------

describe('resolveBreakdownFocus — chip click vs typed query', () => {
  it('typing: the full sentence is the active search term, strip visible', () => {
    const v = resolveBreakdownFocus('我想学习中文', null);
    expect(v.activeSearchTerm).toBe('我想学习中文');
    expect(v.stripVisible).toBe(true);
    expect(v.activeChip).toBeNull();
  });

  it('clicking a chip focuses ONLY the search term — the sentence stays', () => {
    const v = resolveBreakdownFocus('我想学习中文', '学');
    expect(v.activeSearchTerm).toBe('学');
    expect(v.activeChip).toBe('学');
    expect(v.stripVisible).toBe(true);
  });

  it('a word chip focuses the whole word', () => {
    const v = resolveBreakdownFocus('我想学习中文', '学习');
    expect(v.activeSearchTerm).toBe('学习');
    expect(v.activeChip).toBe('学习');
  });

  it('the reset chip restores the full-sentence view (sentenceQuery unchanged)', () => {
    const focused = resolveBreakdownFocus('我想学习中文', '学');
    expect(focused.activeSearchTerm).toBe('学');
    const reset = resolveBreakdownFocus('我想学习中文', null);
    expect(reset.activeSearchTerm).toBe('我想学习中文');
    expect(reset.activeChip).toBeNull();
    expect(reset.stripVisible).toBe(true);
  });

  it('a single-hanzi query never shows the strip', () => {
    const v = resolveBreakdownFocus('学', '学');
    expect(v.stripVisible).toBe(false);
    expect(v.activeChip).toBeNull();
    expect(v.activeSearchTerm).toBe('学');
  });
});

// ---------------------------------------------------------------------------
// search expansion — the pipeline a chip click runs (same as typing the term)
// ---------------------------------------------------------------------------

describe('search expansion — compounds containing the clicked term', () => {
  it('searching 学 lists the exact entry, prefix words AND containing compounds', async () => {
    const r = await search('学', 'all', 40);
    const terms = r.words.map((w) => w.word.s);
    // the exact entry — frequency-boosted to the top
    expect(terms[0]).toBe('学');
    // prefix words
    expect(terms).toContain('学习');
    expect(terms).toContain('学生');
    // words CONTAINING 学 in any position (suffix/inner)
    expect(terms).toContain('大学');
    expect(terms).toContain('学校');
    expect(terms).toContain('同学');
  });

  it('searching a word chip (学习) runs the same pipeline as typing it', async () => {
    const focused = resolveBreakdownFocus('我想学习中文', '学习');
    const r = await search(focused.activeSearchTerm, 'all', 40);
    const terms = r.words.map((w) => w.word.s);
    expect(terms).toContain('学习');
    // both constituent characters surface in the character results
    expect(r.chars.map((c) => c.char)).toEqual(expect.arrayContaining(['学', '习']));
  });

  it('the reset (full-sentence) view matches typing the whole sentence', async () => {
    const reset = resolveBreakdownFocus('我想学习中文', null);
    const r = await search(reset.activeSearchTerm, 'all', 40);
    // no dictionary headword matches the whole sentence — but every unique
    // character surfaces in the character grid (the honest full-sentence view)
    expect(r.words).toEqual([]);
    expect(r.chars.map((c) => c.char)).toEqual(expect.arrayContaining(['我', '想', '学', '习', '中', '文']));
  });
});
