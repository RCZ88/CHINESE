/**
 * Highlight-to-dictionary pipeline (V5.8 §1.3).
 *
 * Pure extraction + a dictionary-backed phrase lookup used by the Hanzi
 * Visualizer popover and the Side Dictionary drawer:
 *   extractCjk(selection)  — pull the first CJK run out of a mouse selection
 *   lookupPhrase(text)    — full phrase entry + per-character breakdown
 *                           chips + related compounds, from the app's own
 *                           CC-CEDICT index + char meta (radical/strokes)
 *
 * Extraction is deliberately conservative: punctuation-only or >40-char
 * selections return null (the popover then never opens), and selections that
 * live inside interactive controls are skipped by the caller.
 */

const CJK_RUN = /[\u4e00-\u9fff·]+/;

/** Practical upper bound — a "phrase" longer than this is a paragraph. */
export const CJK_MAX_CHARS = 40;

/**
 * Extract the first meaningful CJK run from a raw selection string.
 * Returns null for empty / no-CJK / over-length selections.
 */
export function extractCjk(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = CJK_RUN.exec(raw);
  if (!m) return null;
  const text = m[0].replace(/·/g, '');
  if (!text || text.length > CJK_MAX_CHARS) return null;
  return text;
}

/**
 * True when a mouse selection should be IGNORED because it sits inside an
 * interactive control (the popover must never hijack button/input text).
 */
export function selectionInsideInteractive(anchorNode: Node | null): boolean {
  if (!anchorNode || typeof (anchorNode as Element).closest !== 'function') return false;
  const el = anchorNode as Element;
  return Boolean(el.closest('button, a, input, textarea, select, [role="button"], [contenteditable="true"], [data-no-hanzi-select]'));
}

export type PhraseChar = {
  char: string;
  pinyin: string;
  radical: string | null;
  strokeCount: number | null;
  definitions: string[];
  hsk?: number;
};

export type PhraseLookup = {
  hanzi: string;
  /** whole-phrase entry when the dictionary has one (人工智能 → AI) */
  pinyin: string;
  hsk?: number;
  gloss: string;
  /** per-character breakdown chips */
  chars: PhraseChar[];
  /** dictionary compounds containing any char of the phrase */
  compounds: { word: string; pinyin: string; definition: string }[];
  /** entry exists in CC-CEDICT as a whole word */
  isWord: boolean;
};

import { pinyinForText } from '@/lib/pinyin/pinyin';
import {
  constellationFor,
  hskBandOf,
  lookupCharMeta,
  lookupWord,
} from '@/lib/dictionary/dictionary';
import type { DictionaryWord } from '@/lib/domain/types';

function wordPinyin(w: DictionaryWord | undefined): string {
  if (!w) return '';
  const numbered = w.r[0]?.p ?? '';
  if (!numbered) return '';
  // CC-CEDICT numbered pinyin ("ren2 gong1") → tone-marked via the shared helper
  return pinyinForText(w.s, 'tone').join(' ') || numbered.replace(/\d/g, '');
}

function wordDefs(w: DictionaryWord | undefined, max = 4): string[] {
  if (!w) return [];
  return w.r.flatMap((r) => r.d).slice(0, max);
}

/**
 * Full phrase → character breakdown + compounds lookup. Never throws — a
 * missing dictionary index degrades to pinyin-only chips (honest empties).
 */
export async function lookupPhrase(hanzi: string): Promise<PhraseLookup | null> {
  const clean = extractCjk(hanzi);
  if (!clean) return null;

  const [entry, hsk] = await Promise.all([lookupWord(clean), hskBandOf(clean)]);

  // per-character breakdown (unique chars, order of first appearance)
  const uniqueChars = Array.from(new Set(Array.from(clean)));
  const chars: PhraseChar[] = await Promise.all(
    uniqueChars.map(async (char) => {
      const [meta, charEntry, charHsk] = await Promise.all([lookupCharMeta(char), lookupWord(char), hskBandOf(char)]);
      return {
        char,
        pinyin: pinyinForText(char, 'tone')[0] ?? '',
        radical: meta?.radical ?? null,
        strokeCount: meta?.strokeCount ?? null,
        definitions: wordDefs(charEntry, 3),
        hsk: charHsk,
      };
    }),
  );

  // related compounds: constellation of the FIRST character is the strongest
  // signal (prefix/suffix/inner groups), capped for the drawer
  const compounds: { word: string; pinyin: string; definition: string }[] = [];
  try {
    const groups = await constellationFor(uniqueChars[0], 4);
    const seen = new Set([clean]);
    for (const g of groups) {
      for (const w of g.words) {
        if (seen.has(w.s) || compounds.length >= 8) continue;
        seen.add(w.s);
        compounds.push({ word: w.s, pinyin: wordPinyin(w), definition: w.r[0]?.d[0] ?? '' });
      }
    }
  } catch {
    // index not built yet — compounds stay empty (drawer shows the honest hint)
  }

  const pinyin = entry ? wordPinyin(entry) || pinyinForText(clean, 'tone').join(' ') : pinyinForText(clean, 'tone').join(' ');
  const gloss = entry
    ? wordDefs(entry, 4).join('; ')
    : chars.map((c) => `${c.char}: ${c.definitions[0] ?? c.pinyin}`).join(' · ');

  return {
    hanzi: clean,
    pinyin,
    hsk,
    gloss,
    chars,
    compounds,
    isWord: Boolean(entry),
  };
}
