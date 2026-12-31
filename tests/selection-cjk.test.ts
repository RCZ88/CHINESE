/**
 * V5.8 §1.3 — text-selection CJK extraction + side-dictionary lookup.
 *
 *  - extractCjk: the popover only opens for meaningful CJK runs (empty /
 *    punctuation-only / over-length selections return null)
 *  - selectionInsideInteractive: selections inside buttons/inputs never
 *    open the popover
 *  - lookupPhrase: full CC-CEDICT-backed breakdown — phrase entry, unique
 *    character chips with pinyin, related compounds — from the app's own
 *    dictionary index (multi-hanzi words included)
 *  - multi-word dictionary input: the search() pipeline resolves a
 *    multi-character phrase query (the earlier "dictionary multi-word
 *    input" complaint, pinned here as a regression test)
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/lib/db/db';
import {
  CJK_MAX_CHARS,
  extractCjk,
  lookupPhrase,
  selectionInsideInteractive,
} from '@/lib/hanzi-chrome/selection';
import { search } from '@/lib/dictionary/dictionary';
import type { DictionaryWord, HskWord } from '@/lib/domain/types';

// synthetic CC-CEDICT slice: the phrase 人工智能 + character entries +
// compounds containing 人 (prefix group) and 工 (suffix group)
const WORDS: [string, string, string, number?][] = [
  ['人工智能', 'ren2 gong1 zhi4 neng2', 'artificial intelligence', 3],
  ['人', 'ren2', 'person; people', 1],
  ['工', 'gong1', 'work; labor', 1],
  ['智', 'zhi4', 'wisdom', 2],
  ['能', 'neng2', 'can; ability', 1],
  ['工人', 'gong1 ren2', 'worker', 2],
  ['人们', 'ren2 men5', 'people', 2],
  ['人工', 'ren2 gong1', 'artificial; man-made', 2],
  ['智能', 'zhi4 neng2', 'intelligence', 3],
  ['科技', 'ke1 ji4', 'technology', 4],
];

function wordRows(): DictionaryWord[] {
  return WORDS.map(([s, p, d, h]) => ({ s, r: [{ p, d: [d] }], h, f: 100 }) satisfies DictionaryWord);
}

beforeEach(async () => {
  await Promise.all([
    db.dictionaryWords.clear(),
    db.hskWords.clear(),
    db.charMeta.clear(),
    db.examples.clear(),
  ]);
  await db.dictionaryWords.bulkPut(wordRows());
  await db.hskWords.bulkPut(
    WORDS.filter(([, , , h]) => h !== undefined).map(([s, , , h]) => ({ word: s, band: h!, pinyin: '' }) satisfies HskWord),
  );
  await db.charMeta.bulkPut([
    { char: '人', radical: '人', decomposition: null, strokeCount: 2 },
    { char: '工', radical: '工', decomposition: null, strokeCount: 3 },
  ] as never);
});

describe('extractCjk — the popover gate', () => {
  it('extracts the first CJK run from a messy selection', () => {
    expect(extractCjk('虽然人工智能发展得很快，但是…')).toBe('虽然人工智能发展得很快');
  });

  it('returns null for empty / no-CJK / punctuation-only selections', () => {
    expect(extractCjk(null)).toBeNull();
    expect(extractCjk('')).toBeNull();
    expect(extractCjk('   ')).toBeNull();
    expect(extractCjk('Hello world 123')).toBeNull();
    expect(extractCjk('，。！？')).toBeNull();
  });

  it('refuses over-length selections (a phrase, not a paragraph)', () => {
    const long = '坚'.repeat(CJK_MAX_CHARS + 1);
    expect(extractCjk(long)).toBeNull();
    expect(extractCjk('坚'.repeat(CJK_MAX_CHARS))).toBe('坚'.repeat(CJK_MAX_CHARS));
  });

  it('strips the interpunct separator from dictionary chips', () => {
    expect(extractCjk('人·工')).toBe('人工');
  });
});

describe('selectionInsideInteractive — never hijack a control', () => {
  it('detects button/input ancestors via closest()', () => {
    const fakeEl = (match: string | null) =>
      ({ closest: (sel: string) => (match && sel.includes(match) ? { matched: true } : null) }) as unknown as Element;
    expect(selectionInsideInteractive(fakeEl('button'))).toBe(true);
    expect(selectionInsideInteractive(fakeEl('input'))).toBe(true);
    expect(selectionInsideInteractive(fakeEl('a'))).toBe(true);
    expect(selectionInsideInteractive(fakeEl('[contenteditable'))).toBe(true);
    expect(selectionInsideInteractive(fakeEl(null))).toBe(false);
    // plain text nodes (no closest) are safe
    expect(selectionInsideInteractive({ nodeType: 3 } as Node)).toBe(false);
  });
});

describe('lookupPhrase — CC-CEDICT breakdown for the Side Dictionary', () => {
  it('resolves the whole phrase with pinyin + HSK + gloss', async () => {
    const lookup = await lookupPhrase('人工智能');
    expect(lookup).not.toBeNull();
    expect(lookup!.hanzi).toBe('人工智能');
    expect(lookup!.isWord).toBe(true);
    expect(lookup!.hsk).toBe(3);
    expect(lookup!.gloss).toContain('artificial intelligence');
    expect(lookup!.pinyin.length).toBeGreaterThan(0);
  });

  it('breaks the phrase into unique character chips with pinyin', async () => {
    const lookup = await lookupPhrase('人工智能');
    const chars = lookup!.chars.map((c) => c.char);
    expect(chars).toEqual(['人', '工', '智', '能']);
    for (const c of lookup!.chars) {
      expect(c.pinyin.length).toBeGreaterThan(0);
    }
  });

  it('carries radical + stroke count from char meta where present', async () => {
    const lookup = await lookupPhrase('人工智能');
    const ren = lookup!.chars.find((c) => c.char === '人')!;
    expect(ren.radical).toBe('人');
    expect(ren.strokeCount).toBe(2);
    const zhi = lookup!.chars.find((c) => c.char === '智')!;
    expect(zhi.strokeCount).toBeNull(); // honest empty, no fabrication
  });

  it('surfaces related compounds from the constellation index', async () => {
    const lookup = await lookupPhrase('人工智能');
    const words = lookup!.compounds.map((c) => c.word);
    expect(words).toContain('工人');
    expect(words).toContain('人们');
    expect(words).not.toContain('人工智能'); // the phrase itself is not a "related" compound
  });

  it('degrades honestly for unknown phrases (pinyin-only chips, no compounds)', async () => {
    const lookup = await lookupPhrase('龘龘');
    expect(lookup).not.toBeNull();
    expect(lookup!.isWord).toBe(false);
    expect(lookup!.chars).toHaveLength(1);
    expect(lookup!.compounds).toHaveLength(0);
  });

  it('returns null for non-CJK input', async () => {
    expect(await lookupPhrase('hello')).toBeNull();
  });
});

describe('multi-word dictionary input (regression)', () => {
  it('a multi-hanzi query resolves the exact word at the top of search results', async () => {
    const { words } = await search('人工智能', 'all', 6);
    expect(words.length).toBeGreaterThan(0);
    expect(words[0].word.s).toBe('人工智能');
    expect(words[0].firstDef).toBe('artificial intelligence');
  });

  it('a two-character compound query also resolves exactly', async () => {
    const { words } = await search('工人', 'all', 6);
    expect(words.map((w) => w.word.s)).toContain('工人');
  });
});
