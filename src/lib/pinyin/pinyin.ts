/**
 * HANZI LAB — pinyin conversion utilities.
 * CC-CEDICT pinyin is numbered ("zhu4 yi4 li4"); the UI shows accurate tone
 * marks by default, with numbered notation as a reader switch option.
 */
import { pinyin as pinyinFn } from 'pinyin-pro';

const TONE_MARKS: Record<string, string> = {
  a: 'āáǎà', e: 'ēéěè', i: 'īíǐì', o: 'ōóǒò', u: 'ūúǔù', ü: 'ǖǘǚǜ',
  A: 'ĀÁǍÀ', E: 'ĒÉĚÈ', I: 'ĪÍǏÌ', O: 'ŌÓǑÒ', U: 'ŪÚǓÙ', Ü: 'ǕǗǙǛ',
};

/**
 * Convert one numbered syllable like "zhu4" / "li4" / "ne" to tone marks "zhù".
 * Tone 5 / no digit = neutral tone.
 */
export function numberedSyllableToMarked(syl: string): string {
  if (!syl) return syl;
  // CC-CEDICT capitalizes proper-noun syllables ("Han4"); ruby display is
  // uniformly lowercase ("hàn") — normalize before matching.
  const m = syl.toLowerCase().match(/^([a-zü]*[a-zü]*)(\d?)$/);
  if (!m) return syl.toLowerCase();
  const base = m[1];
  const tone = m[2] ? Number(m[2]) : 5;
  if (tone < 1 || tone > 5) return base;

  // split initial/final (approximate): try longest known initials
  const initials = ['zh', 'ch', 'sh', 'b', 'p', 'm', 'f', 'd', 't', 'n', 'l', 'g', 'k', 'h', 'j', 'q', 'x', 'r', 'z', 'c', 's', 'y', 'w'];
  let initial = '';
  for (const ini of initials) {
    if (base.toLowerCase().startsWith(ini)) {
      // ensure not consuming the whole syllable like "shi" -> "sh" + "i"
      if (base.length > ini.length) {
        initial = ini;
        break;
      }
    }
  }
  const final_ = base.slice(initial.length).toLowerCase();
  if (!final_) return base;

  // which vowel carries the tone mark
  let carry: 'a' | 'o' | 'e' | 'i' | 'u' | 'ü' | 'n' = 'i';
  if (/^(i|in|ing)$/.test(final_)) {
    carry = 'i';
  } else if (final_.includes('a')) carry = 'a';
  else if (final_.includes('o')) carry = final_.includes('uo') ? 'o' : 'o';
  else if (final_.includes('e')) carry = 'e';
  else if (final_.includes('ü') || final_.includes('v')) carry = 'ü';
  else if (final_.includes('u')) carry = 'u';
  else if (final_.includes('i')) carry = 'i';

  // place mark on the carrying vowel within final
  let newFinal = final_;
  if (tone < 5) {
    if (final_ === 'iu' || final_ === 'ui') {
      // tone mark goes on the second vowel: iu -> iù / uì
      const first = final_[0];
      const second = final_[1];
      const markedSecond = TONE_MARKS[second]?.[tone - 1] ?? second;
      newFinal = first + markedSecond + final_.slice(2);
    } else {
      const marks = TONE_MARKS[carry];
      if (marks) {
        newFinal = final_.replace(carry, marks[tone - 1]);
      }
    }
  }
  const initialPart = base.slice(0, initial.length);
  return initialPart + newFinal;
}

/** "zhu4 yi4 li4" -> "zhù yì lì" (numbered cedict string to marked string). */
export function numberedToMarked(pinyin: string): string {
  return pinyin
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => numberedSyllableToMarked(s))
    .join(' ');
}

/** First syllable initial for tone display, e.g. detect neutral tone (5). */
export function syllableTone(syl: string): number {
  const m = syl.match(/(\d)$/) ?? [];
  const t = m[1] ? Number(m[1]) : 5;
  return t;
}

/** Array of per-syllable tones from a numbered string. */
export function toneSequence(pinyin: string): number[] {
  return pinyin.split(/\s+/).filter(Boolean).map(syllableTone);
}

/** English display for tones (Chao descriptions). */
export const TONE_DESCRIPTIONS: Record<number, string> = {
  1: 'high level (Chao 55)',
  2: 'rising (Chao 35)',
  3: 'low dipping (Chao 214)',
  4: 'falling (Chao 51)',
  5: 'neutral (light, unstressed)',
};

/** Pinyin for arbitrary hanzi via pinyin-pro (dictionary reading preferred upstream). */
export function pinyinForText(text: string, mode: 'num' | 'tone' = 'tone'): string[] {
  try {
    return pinyinFn(text, {
      type: 'array',
      toneType: mode === 'num' ? 'num' : 'symbol',
      nonZh: 'consecutive',
    });
  } catch {
    return [];
  }
}

/** Strip tone digits (for fuzzy matching). */
export function stripTones(pinyin: string): string {
  return pinyin.replace(/\d/g, '');
}

// ---------------------------------------------------------------------------
// Tone sandhi (patch §2.4): citation tones are shown by default; spoken
// sandhi markers indicate how the syllable is actually pronounced in context.
// ---------------------------------------------------------------------------

export type SandhiRule = 'none' | 'yi' | 'bu' | 'third-third';

export type SandhiSyllable = {
  /** hanzi of the syllable */
  hanzi: string;
  /** numbered pinyin WITH the citation tone */
  pinyin: string;
  /** tone number of the citation form (5 = neutral) */
  tone: number;
  /** spoken tone after sandhi application */
  spokenTone: number;
  rule: SandhiRule;
};

/**
 * Apply Mandarin tone sandhi over a sequence of syllables (citation vs spoken):
 *  - 一: before tone 4 / neutral -> spoken tone 2 (yí); before 1/2/3 -> spoken tone 4 (yì).
 *    (yī only in isolation or counting.)
 *  - 不 bù: before tone 4 -> spoken tone 2 (bú).
 *  - 3-3: consecutive third tones -> the first becomes spoken tone 2.
 */
export function applyToneSandhi(syls: { hanzi: string; pinyin: string; tone: number }[]): SandhiSyllable[] {
  const out: SandhiSyllable[] = syls.map((s) => ({ ...s, spokenTone: s.tone, rule: 'none' as SandhiRule }));
  for (let i = 0; i < out.length; i++) {
    const cur = out[i];
    const next = out[i + 1];
    if (!next) break;
    if (cur.hanzi === '一') {
      if (next.tone === 4 || next.tone === 5) {
        cur.spokenTone = 2;
        cur.rule = 'yi';
      } else {
        cur.spokenTone = 4;
        cur.rule = 'yi';
      }
    } else if (cur.hanzi === '不' && next.tone === 4) {
      cur.spokenTone = 2;
      cur.rule = 'bu';
    } else if (cur.tone === 3 && next.tone === 3) {
      cur.spokenTone = 2;
      cur.rule = 'third-third';
    }
  }
  return out;
}

/** Rewrite a numbered pinyin syllable with a different tone digit. */
export function retoneSyllable(syl: string, tone: number): string {
  const m = syl.match(/^(.*?)(\d?)$/);
  if (!m) return syl;
  return tone === 5 ? m[1] : `${m[1]}${tone}`;
}

/** Spoken-form pinyin string from SandhiSyllables (sandhi applied). */
export function spokenPinyinString(syls: SandhiSyllable[]): string {
  return syls.map((s) => retoneSyllable(s.pinyin, s.spokenTone)).join(' ');
}
