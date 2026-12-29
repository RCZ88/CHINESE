/**
 * HANZI LAB — dictionary service over the local IndexedDB dictionary index.
 * All search is offline against CC-CEDICT (with SUBTLEX-CH frequency ranking)
 * and Tatoeba examples ingested at first run; nothing here ever calls a remote
 * service. An in-memory index (built once per session from IndexedDB) makes
 * 120k-entry search instant.
 */
import { db } from '../db/db';
import type { CharacterMeta, DictionaryWord, ExamplePair } from '../domain/types';
import { numberedToMarked } from '../pinyin/pinyin';

export type SearchMode = 'all' | 'words' | 'characters' | 'radical' | 'strokes';

export type SearchHit = {
  word: DictionaryWord;
  pinyinMarked: string;
  firstDef: string;
  score: number;
  matched: 'hanzi' | 'pinyin' | 'english';
};

export type CharSearchHit = {
  char: string;
  meta: CharacterMeta | undefined;
  hsk?: number;
};

// ---------------------------------------------------------------------------
// In-memory index
// ---------------------------------------------------------------------------
type IndexEntry = {
  word: DictionaryWord;
  pinyinJoined: string; // "zhu4 yi4 li4"
  pinyinNoTone: string; // "zhuyili"
  pinyinMarked: string;
  defsLower: string; // lowercase joined definitions
  /** SUBTLEX-CH per-million frequency (0 = unknown). */
  freq: number;
};

let index: IndexEntry[] | null = null;
let building: Promise<void> | null = null;

async function buildIndex(): Promise<void> {
  const words = await db.dictionaryWords.toArray();
  index = words.map((w) => {
    const pinyinJoined = w.r.map((r) => r.p).join(' / ');
    return {
      word: w,
      pinyinJoined,
      pinyinNoTone: w.r.map((r) => r.p.replace(/[\d\s]/g, '')).join(''),
      pinyinMarked: w.r.map((r) => numberedToMarked(r.p)).join(' / '),
      defsLower: w.r.flatMap((r) => r.d).join(' | ').toLowerCase(),
      freq: w.f ?? 0,
    };
  });
}

export async function ensureIndex(): Promise<void> {
  if (index) return;
  if (!building) {
    building = buildIndex().finally(() => {
      building = null;
    });
  }
  await building;
}

export function indexReady(): boolean {
  return index !== null;
}

export function indexSize(): number {
  return index?.length ?? 0;
}

export async function dictionaryCount(): Promise<number> {
  return db.dictionaryWords.count();
}

// ---------------------------------------------------------------------------
// Lookup
// ---------------------------------------------------------------------------

export async function lookupWord(simplified: string): Promise<DictionaryWord | undefined> {
  return db.dictionaryWords.get(simplified);
}

export async function lookupCharMeta(char: string): Promise<CharacterMeta | undefined> {
  return db.charMeta.get(char);
}

export async function hskBandOf(word: string): Promise<number | undefined> {
  const row = await db.hskWords.get(word);
  return row?.band;
}

// ---------------------------------------------------------------------------
// Tatoeba example sentences (indexed by CC-CEDICT headword at build time)
// ---------------------------------------------------------------------------

export async function getExamples(word: string): Promise<ExamplePair[]> {
  const row = await db.examples.get(word);
  return row?.pairs ?? [];
}

// ---------------------------------------------------------------------------
// Character Constellation (patch §1.3): compounds grouped by position
// ---------------------------------------------------------------------------

export type ConstellationGroup = {
  kind: 'prefix' | 'suffix' | 'inner' | 'reversed';
  words: DictionaryWord[];
  /** for 'reversed': map of word -> its mirror partner (现实 -> 实现) */
  partners?: Map<string, DictionaryWord>;
};

/**
 * All compounds of a character grouped by structural orientation:
 * Prefix (学_: 学习, 学生), Suffix (_学: 大学, 科学), Inner, plus
 * Reversed-Order Pairs (现实 <-> 实现). Ranked by SUBTLEX frequency.
 */
export async function constellationFor(char: string, limitPerGroup = 10): Promise<ConstellationGroup[]> {
  await ensureIndex();
  const prefix: DictionaryWord[] = [];
  const suffix: DictionaryWord[] = [];
  const inner: DictionaryWord[] = [];
  const reversed: DictionaryWord[] = [];
  const reversedPartners = new Map<string, DictionaryWord>();
  for (const e of index ?? []) {
    const s = e.word.s;
    if (!s.includes(char) || s === char) continue;
    if (s.length < 2 || s.length > 4) continue;
    const at = s.indexOf(char);
    if (at === 0) prefix.push(e.word);
    else if (at === s.length - 1) suffix.push(e.word);
    else inner.push(e.word);
    // reversed pair: exactly XY with char first, and YX also a headword
    if (s.length === 2 && s[0] === char) {
      const mirror = s[1] + s[0];
      const found = index?.find((x) => x.word.s === mirror);
      if (found) {
        reversed.push(e.word);
        reversedPartners.set(s, found.word);
      }
    }
    if (prefix.length > 400 && suffix.length > 400) break;
  }
  const byFreq = (a: DictionaryWord, b: DictionaryWord) => (b.f ?? 0) - (a.f ?? 0) || a.s.length - b.s.length;
  const groups: ConstellationGroup[] = [
    { kind: 'prefix', words: prefix.sort(byFreq).slice(0, limitPerGroup) },
    { kind: 'suffix', words: suffix.sort(byFreq).slice(0, limitPerGroup) },
    { kind: 'inner', words: inner.sort(byFreq).slice(0, limitPerGroup) },
  ];
  if (reversed.length) {
    groups.push({
      kind: 'reversed',
      words: reversed.slice(0, limitPerGroup),
      partners: reversedPartners,
    });
  }
  return groups;
}

/** Partner word of a reversed pair (现实 -> 实现). */
export async function reversedPartner(word: string): Promise<DictionaryWord | undefined> {
  if (word.length !== 2) return undefined;
  const mirror = word[1] + word[0];
  return db.dictionaryWords.get(mirror);
}

// ---------------------------------------------------------------------------
// Simplification map derived from CC-CEDICT s<->t pairs (grading normalization)
// ---------------------------------------------------------------------------

let simpMap: Map<string, string> | null = null;

/** Build a char-level traditional->simplified map from dictionary headword pairs. */
export async function buildSimplificationMap(): Promise<Map<string, string>> {
  if (simpMap) return simpMap;
  const votes = new Map<string, Map<string, number>>();
  const words = await db.dictionaryWords.toArray();
  for (const w of words) {
    if (!w.t || w.t === w.s) continue;
    if (w.t.length !== w.s.length) continue;
    for (let i = 0; i < w.t.length; i++) {
      const t = w.t[i];
      const s = w.s[i];
      if (t === s) continue;
      let v = votes.get(t);
      if (!v) {
        v = new Map();
        votes.set(t, v);
      }
      v.set(s, (v.get(s) ?? 0) + 1);
    }
  }
  simpMap = new Map();
  for (const [t, v] of votes) {
    // majority vote across the dictionary
    let best = '';
    let bestN = 0;
    for (const [s, n] of v) {
      if (n > bestN) {
        best = s;
        bestN = n;
      }
    }
    if (best) simpMap.set(t, best);
  }
  return simpMap;
}

/** Convert any text to simplified characters using the derived map (grading-safe). */
export async function toSimplified(text: string): Promise<string> {
  const m = await buildSimplificationMap();
  let out = '';
  for (const ch of text) out += m.get(ch) ?? ch;
  return out;
}

/** Constituent characters of a word (for the Word Inspector mini plates). */
export function splitChars(word: string): string[] {
  return [...word];
}

/** Related compounds: dictionary words containing this word or its head char. */
export async function relatedCompounds(word: string, limit = 8): Promise<DictionaryWord[]> {
  await ensureIndex();
  const candidates: string[] = [];
  const head = word[0];
  for (const e of index ?? []) {
    if (e.word.s === word) continue;
    if (e.word.s.includes(word) && e.word.s.length <= word.length + 3) {
      candidates.push(e.word.s);
    } else if (word.length > 1 && e.word.s[0] === head && e.word.s.length >= 2 && e.word.s.length <= word.length + 2) {
      candidates.push(e.word.s);
    }
    if (candidates.length >= limit * 4) break;
  }
  const rows = await db.dictionaryWords.bulkGet(candidates);
  return rows.filter((r): r is DictionaryWord => r !== undefined).slice(0, limit);
}

// ---------------------------------------------------------------------------
// Search
// ---------------------------------------------------------------------------

const CJK_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;

/** Frequency ranking boost (patch §2.1): common words outrank archaic ones. */
function freqBoost(freq: number): number {
  if (freq >= 1000) return 30;
  if (freq >= 100) return 20;
  if (freq >= 10) return 12;
  if (freq >= 1) return 6;
  return 0;
}

export async function search(
  query: string,
  mode: SearchMode = 'all',
  limit = 40,
): Promise<{ words: SearchHit[]; chars: CharSearchHit[] }> {
  const q = query.trim();
  if (!q) return { words: [], chars: [] };
  await ensureIndex();

  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  const lowerQ = q.toLowerCase();
  let wordPrefixHits = 0;

  const pushHit = (e: IndexEntry, score: number, matched: SearchHit['matched']) => {
    if (seen.has(e.word.s)) return;
    seen.add(e.word.s);
    hits.push({
      word: e.word,
      pinyinMarked: e.pinyinMarked,
      firstDef: e.word.r[0]?.d[0] ?? '',
      score,
      matched,
    });
  };

  // 1) Hanzi exact + prefix
  for (const e of index ?? []) {
    if (e.word.s === q || e.word.t === q) {
      pushHit(e, 100 + freqBoost(e.freq), 'hanzi');
    } else if (CJK_RE.test(q) && e.word.s.startsWith(q)) {
      if (wordPrefixHits < limit) {
        pushHit(e, 70 - Math.min(e.word.s.length, 8) + freqBoost(e.freq), 'hanzi');
        wordPrefixHits++;
      }
    }
    if (hits.length >= limit * 2) break;
  }

  // 1b) Hanzi-containing compounds (v5.5 §5.1 breakdown fix): a hanzi term
  // also surfaces the dictionary words that CONTAIN it in ANY position —
  // searching 学 lists 学, 学习, 学生 (prefix) AND 大学, 学校, 同学
  // (suffix/inner). Ranked below exact + prefix, frequency-boosted, capped.
  if (CJK_RE.test(q)) {
    let containsHits = 0;
    const maxLen = [...q].length + 3;
    for (const e of index ?? []) {
      if (containsHits >= limit) break;
      if (seen.has(e.word.s)) continue;
      if (e.word.s.includes(q) && [...e.word.s].length <= maxLen) {
        pushHit(e, 50 - Math.min(e.word.s.length, 8) + freqBoost(e.freq), 'hanzi');
        containsHits++;
      }
    }
  }

  // 2) Pinyin: numbered ("zhu4yi4"), tone-marked ("zhùyì"), or bare ("zhuyili")
  if (!CJK_RE.test(q)) {
    const qNoTone = lowerQ.replace(/[\s']/g, '');
    const qMarked = lowerQ.replace(/\s+/g, '');
    for (const e of index ?? []) {
      const eJoined = e.pinyinJoined.replace(/\s+/g, '').toLowerCase();
      const eMarked = e.pinyinMarked.replace(/[\s/]/g, '').toLowerCase();
      let score = 0;
      if (eJoined === qNoTone) score = 98;
      else if (e.pinyinNoTone === qNoTone) score = 90;
      else if (eMarked === qMarked && qMarked) score = 92;
      else if (qNoTone.length >= 2 && e.pinyinNoTone.startsWith(qNoTone)) score = 60;
      else if (eMarked.startsWith(qMarked) && qMarked.length >= 2) score = 55;
      else if (qNoTone.length >= 3 && e.pinyinNoTone.includes(qNoTone)) score = 35;
      if (score > 0) pushHit(e, score + freqBoost(e.freq), 'pinyin');
      if (hits.length >= limit * 3) break;
    }
    // 3) English definition substring
    if (hits.length < limit) {
      for (const e of index ?? []) {
        if (e.defsLower.includes(lowerQ)) {
          pushHit(e, (e.defsLower.startsWith(lowerQ) ? 45 : 30) + freqBoost(e.freq), 'english');
        }
        if (hits.length >= limit * 3) break;
      }
    }
  }

  const modeFilter = (h: SearchHit): boolean => {
    if (mode === 'words') return h.word.s.length > 1;
    if (mode === 'characters') return h.word.s.length === 1;
    return true;
  };

  const words = hits
    .filter(modeFilter)
    .sort((a, b) => b.score - a.score || a.word.s.length - b.word.s.length)
    .slice(0, limit);

  // 4) Character hits for single chars / queries made of hanzi
  const chars: CharSearchHit[] = [];
  for (const h of hits) {
    if (h.word.s.length === 1) {
      const meta = await db.charMeta.get(h.word.s);
      chars.push({ char: h.word.s, meta, hsk: h.word.h ?? h.word.r.find((r) => r.h)?.h });
    }
    if (chars.length >= 12) break;
  }
  if (CJK_RE.test(q) && chars.length < 12) {
    const charsIn = [...q];
    const metas = await db.charMeta.bulkGet(charsIn);
    for (let i = 0; i < charsIn.length; i++) {
      const ch = charsIn[i];
      if (!chars.some((c) => c.char === ch)) {
        chars.push({ char: ch, meta: metas[i] ?? undefined });
      }
    }
  }

  return { words, chars };
}
