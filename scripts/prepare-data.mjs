#!/usr/bin/env node
/**
 * HANZI LAB — Data preparation pipeline (v2, multi-dataset).
 * Builds the static data packs under public/data/ from raw sources:
 *   - data-raw/cedict_ts.u8                     (CC-CEDICT, CC BY-SA 4.0)
 *   - data-raw/graphics.txt                     (Make Me a Hanzi graphics, Arphic Public License)
 *   - data-raw/mmah-dictionary.txt              (Make Me a Hanzi dictionary, LGPL 3.0)
 *   - data-raw/hsk30.jsonl                       (HSK 3.0 word list, CC BY 4.0)
 *   - data-raw/hanziDB-junda.csv                 (Jun Da modern char frequency list, free for educational use)
 *   - data-raw/subtlex-ch-wf.tsv                 (SUBTLEX-CH word frequencies, Cai & Brysbaert 2010; free for research use)
 *   - data-raw/tatoeba-cmn-sentences.tsv.bz2     (Tatoeba Mandarin sentences, CC BY 2.0 FR / CC0 mix)
 *   - data-raw/tatoeba-eng-sentences.tsv.bz2    (Tatoeba English sentences, CC BY 2.0 FR / CC0 mix)
 *   - data-raw/tatoeba-cmn-eng-links.tsv.bz2    (Tatoeba translation links, factual data)
 *   - data-raw/hsk-tracks.json                 (dual-track HSK 2.0/3.0 + 2026 syllabus bands, MIT/free data from drkameleon/complete-hsk-vocabulary)
 *
 * Outputs:
 *   public/data/dictionary.json      — CC-CEDICT grouped by simplified headword (+ SUBTLEX-CH frequency `f`)
 *   public/data/characters.json      — stroke paths + medians per character (hanzi-writer compatible)
 *   public/data/characters-meta.json — radical / decomposition / stroke count / Jun Da frequency rank per character
 *   public/data/hsk30.json           — HSK 3.0 bands
 *   public/data/examples.json        — Tatoeba example sentences indexed by CC-CEDICT headword
 *   public/data/manifest.json        — build manifest with counts, hashes and licenses
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { pinyin as pinyinNum } from 'pinyin-pro';
import OpenCC from 'opencc-js';

const HERE = dirname(fileURLToPath(import.meta.url));
const RAW = join(HERE, '..', '..', 'data-raw');
const OUT = join(HERE, '..', 'public', 'data');
mkdirSync(OUT, { recursive: true });

const sha = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12);

function readRaw(name) {
  const buf = readFileSync(join(RAW, name));
  return { text: buf.toString('utf8'), sha: sha(buf.toString('latin1')) };
}

/** Read a .bz2 text file by shelling out to bzip2 (kept reproducible end-to-end). */
function readRawBz2(name) {
  const buf = readFileSync(join(RAW, name));
  const text = execSync(`bzip2 -dc ${JSON.stringify(join(RAW, name))}`, { maxBuffer: 1 << 30 }).toString('utf8');
  return { text, sha: sha(buf.toString('latin1')) };
}

// ---------------------------------------------------------------------------
// 1. CC-CEDICT -> dictionary.json (grouped by simplified headword)
// ---------------------------------------------------------------------------
function parseCedict(text) {
  const groups = new Map(); // simplified -> { s, t, r: [{ p, d }] , h? }
  const lines = text.split('\n');
  let entries = 0;
  for (const rawLine of lines) {
    const line = rawLine.replace(/\r+$/, '');
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(\S+)\s+(\S+)\s+\[([^\]]*)\]\s+\/(.*)$/);
    if (!m) continue;
    const [, trad, simp, rawPinyin, rawDefs] = m;
    const pinyinStr = rawPinyin.trim().replace(/\s+/g, ' ');
    const defs = rawDefs.split('/').map((d) => d.trim()).filter(Boolean);
    if (!simp || !defs.length) continue;
    entries++;
    let g = groups.get(simp);
    if (!g) {
      g = { s: simp, t: trad, r: [] };
      groups.set(simp, g);
    }
    g.r.push({ p: pinyinStr, d: defs });
  }
  return { groups: [...groups.values()], entries };
}

// ---------------------------------------------------------------------------
// 2. graphics.txt -> characters.json (hanzi-writer compatible)
// ---------------------------------------------------------------------------
function parseGraphics(text) {
  const chars = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line);
      chars.push({ c: j.character, st: j.strokes, md: j.medians });
    } catch {
      // ignore malformed lines
    }
  }
  return chars;
}

// ---------------------------------------------------------------------------
// 3. mmah dictionary.txt -> characters-meta.json
// ---------------------------------------------------------------------------
function parseCharMeta(text, graphics) {
  const strokeCount = new Map(); // char -> number of strokes (medians length)
  for (const c of graphics) strokeCount.set(c.c, c.md.length);
  const meta = {};
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line);
      const ch = j.character;
      if (!ch || ch.length !== 1) continue;
      meta[ch] = {
        r: j.radical || null,
        d: j.decomposition || null,
        sc: strokeCount.get(ch) ?? null,
      };
    } catch {
      // ignore
    }
  }
  return meta;
}

// ---------------------------------------------------------------------------
// 4. HSK 3.0 list -> hsk30.json + enrich dictionary groups with band
// ---------------------------------------------------------------------------
function parseHsk(text) {
  const list = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const j = JSON.parse(line);
      list.push({ w: j.word, p: j.official_pinyin || j.pinyin || '', b: Number(j.band) });
    } catch {
      // ignore
    }
  }
  return list;
}

function numberedPinyinOfWord(word) {
  try {
    return pinyinNum(word, { toneType: 'num', type: 'array', nonZh: 'consecutive' }).join(' ');
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 5. Jun Da character frequency list -> char -> frequency rank
// ---------------------------------------------------------------------------
function parseJunDa(text) {
  const rank = new Map(); // char -> rank
  for (const line of text.split('\n')) {
    const m = line.match(/^(\d+),(.)/u); // frequency_rank,charcter (header typo in source)
    if (!m) continue;
    const r = Number(m[1]);
    const ch = m[2];
    if (!rank.has(ch) || r < rank.get(ch)) rank.set(ch, r);
  }
  return rank;
}

// ---------------------------------------------------------------------------
// 6. SUBTLEX-CH-WF -> word -> W/million (rounded)
// ---------------------------------------------------------------------------
function parseSubtlex(text) {
  const freq = new Map();
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('"') || line.startsWith('Word\t')) continue;
    const cols = line.split('\t');
    const word = cols[0];
    const perMillion = Number(cols[2]);
    if (!word || !Number.isFinite(perMillion)) continue;
    freq.set(word, perMillion);
  }
  return freq;
}

// ---------------------------------------------------------------------------
// 7. Tatoeba -> examples.json indexed by CC-CEDICT headword
// ---------------------------------------------------------------------------
const HAN_RE = /[\u3400-\u9fff]/u;
async function buildTatoebaExamples(cedictSet, converter, linksRaw) {
  // links: cmnId -> [engIds]
  const links = new Map();
  for (const line of linksRaw.text.split('\n')) {
    if (!line.trim()) continue;
    const [a, b] = line.split('\t');
    if (!a || !b) continue;
    if (!links.has(a)) links.set(a, []);
    links.get(a).push(b);
  }
  // cmn sentences (converted to simplified)
  const cmnRaw = readRawBz2('tatoeba-cmn-sentences.tsv.bz2');
  const sentences = []; // { zh, engIds }
  for (const line of cmnRaw.text.split('\n')) {
    if (!line.trim()) continue;
    const [id, lang, ...rest] = line.split('\t');
    if (lang !== 'cmn') continue;
    const text = rest.join('\t').trim();
    if (!text || text.length > 44) continue;
    const hanCount = [...text].filter((c) => HAN_RE.test(c)).length;
    if (hanCount < 2 || hanCount < text.length * 0.4) continue; // mostly-Han sentences only
    const engIds = links.get(id);
    if (!engIds || !engIds.length) continue;
    sentences.push({ zh: converter(text), engIds });
  }
  // english texts for referenced ids
  const needed = new Set();
  for (const s of sentences) for (const e of s.engIds) needed.add(e);
  const engText = new Map();
  const engRaw = readRawBz2('tatoeba-eng-sentences.tsv.bz2');
  for (const line of engRaw.text.split('\n')) {
    if (!line.trim()) continue;
    const [id, lang, ...rest] = line.split('\t');
    if (lang !== 'eng' || !needed.has(id)) continue;
    const text = rest.join('\t').trim();
    if (!text || text.length > 140) continue;
    if (!engText.has(id)) engText.set(id, text);
  }
  // keep only sentences with a usable english translation
  const pairs = [];
  for (const s of sentences) {
    const en = s.engIds.map((id) => engText.get(id)).find(Boolean);
    if (!en) continue;
    pairs.push({ zh: s.zh, en });
  }
  // index by cedict headword (2-4 gram words) and by single char
  const MAX_WORD_EX = 6;
  const MAX_CHAR_EX = 4;
  const ex = new Map(); // key -> [[zh,en],...]
  const pushEx = (key, pair) => {
    let arr = ex.get(key);
    if (!arr) {
      arr = [];
      ex.set(key, arr);
    }
    if (arr.length >= (key.length === 1 ? MAX_CHAR_EX : MAX_WORD_EX)) return false;
    arr.push([pair.zh, pair.en]);
    return true;
  };
  const charDone = new Set(); // chars that hit their cap
  for (const p of pairs) {
    const chars = [...p.zh];
    // single chars: short sentences only
    if (chars.length <= 12) {
      for (const ch of chars) {
        if (charDone.has(ch)) continue;
        if (pushEx(ch, p)) {
          const arr = ex.get(ch);
          if (arr && arr.length >= MAX_CHAR_EX) charDone.add(ch);
        }
      }
    }
    // multi-char headwords
    for (let n = 2; n <= 4; n++) {
      for (let i = 0; i + n <= chars.length; i++) {
        const gram = chars.slice(i, i + n).join('');
        if (cedictSet.has(gram)) pushEx(gram, p);
      }
    }
  }
  // sort each list by length (shortest = most learnable first), then trim
  for (const [k, arr] of ex) {
    arr.sort((a, b) => a[0].length - b[0].length);
    ex.set(k, arr.slice(0, k.length === 1 ? MAX_CHAR_EX : MAX_WORD_EX));
  }
  return { pairs: pairs.length, indexed: ex.size, ex: Object.fromEntries(ex) };
}

// ---------------------------------------------------------------------------
console.log('[prepare-data] reading raw sources...');
const cedictRaw = readRaw('cedict_ts.u8');
const graphicsRaw = readRaw('graphics.txt');
const mmahDictRaw = readRaw('mmah-dictionary.txt');
const hskRaw = readRaw('hsk30.jsonl');
const jundaRaw = readRaw('hanziDB-junda.csv');
const subtlexRaw = readRaw('subtlex-ch-wf.tsv');

console.log('[prepare-data] parsing CC-CEDICT...');
const { groups, entries: entryCount } = parseCedict(cedictRaw.text);
console.log(`[prepare-data]   ${groups.length} headword groups / ${entryCount} readings`);

console.log('[prepare-data] parsing Make Me a Hanzi graphics...');
const graphics = parseGraphics(graphicsRaw.text);
console.log(`[prepare-data]   ${graphics.length} characters`);

console.log('[prepare-data] parsing Make Me a Hanzi dictionary...');
const charMeta = parseCharMeta(mmahDictRaw.text, graphics);
console.log(`[prepare-data]   ${Object.keys(charMeta).length} character metadata entries`);

console.log('[prepare-data] parsing HSK 3.0 list...');
const hsk = parseHsk(hskRaw.text);
console.log(`[prepare-data]   ${hsk.length} HSK words`);

console.log('[prepare-data] parsing Jun Da char frequency...');
const junda = parseJunDa(jundaRaw.text);
console.log(`[prepare-data]   ${junda.size} ranked characters`);
// merge Jun Da rank into charMeta (fr) — also into a compact standalone map
for (const [ch, r] of junda) {
  if (charMeta[ch]) charMeta[ch].fr = r;
  else charMeta[ch] = { r: null, d: null, sc: null, fr: r };
}

console.log('[prepare-data] parsing SUBTLEX-CH word frequencies...');
const subtlex = parseSubtlex(subtlexRaw.text);
console.log(`[prepare-data]   ${subtlex.size} frequency entries`);
let freqHits = 0;
for (const g of groups) {
  const f = subtlex.get(g.s);
  if (Number.isFinite(f) && f > 0) {
    g.f = Math.round(f * 100) / 100;
    freqHits++;
  }
}
console.log(`[prepare-data]   frequency attached to ${freqHits} CC-CEDICT headwords`);

// Enrich dictionary groups with HSK band (reading-level when pinyin matches, else group-level)
const hskByWord = new Map();
for (const h of hsk) {
  if (!hskByWord.has(h.w)) hskByWord.set(h.w, []);
  hskByWord.get(h.w).push(h);
}
let readingLevelHits = 0;
for (const g of groups) {
  const hskMatches = hskByWord.get(g.s);
  if (!hskMatches) continue;
  const first = hskMatches[0];
  const numbered = numberedPinyinOfWord(g.s);
  const reading = numbered ? g.r.find((r) => r.p === numbered) : null;
  if (reading) {
    reading.h = first.b;
    readingLevelHits++;
  } else {
    g.h = first.b;
  }
}
console.log(`[prepare-data] HSK band attached: reading-level=${readingLevelHits}`);

console.log('[prepare-data] indexing Tatoeba cmn<->eng examples...');
const converter = await OpenCC.Converter({ from: 'tw', to: 'cn' });
const cedictSet = new Set(groups.map((g) => g.s));
const tatoebaLinksRaw = readRawBz2('tatoeba-cmn-eng-links.tsv.bz2');
const tatoeba = await buildTatoebaExamples(cedictSet, converter, tatoebaLinksRaw);
console.log(
  `[prepare-data]   ${tatoeba.pairs} sentence pairs; ${tatoeba.indexed} words/chars with examples`,
);

console.log('[prepare-data] writing JSON packs...');
writeFileSync(join(OUT, 'dictionary.json'), JSON.stringify({ v: 2, entries: groups }));
writeFileSync(join(OUT, 'characters.json'), JSON.stringify({ v: 1, chars: graphics }));
writeFileSync(join(OUT, 'characters-meta.json'), JSON.stringify({ v: 2, meta: charMeta }));
writeFileSync(join(OUT, 'hsk30.json'), JSON.stringify({ v: 1, words: hsk }));
writeFileSync(join(OUT, 'examples.json'), JSON.stringify({ v: 1, ex: tatoeba.ex }));
const hskTracks = JSON.parse(readFileSync(join(RAW, 'hsk-tracks.json'), 'utf8')).words;
writeFileSync(join(OUT, 'hsk-tracks.json'), JSON.stringify({ v: 1, words: hskTracks }));
console.log(`[prepare-data]   hsk-tracks: ${hskTracks.length} (word, track) entries`);

const manifest = {
  builtAt: new Date().toISOString(),
  packs: {
    dictionary: {
      file: 'dictionary.json',
      headwords: groups.length,
      readings: entryCount,
      withFrequency: freqHits,
      source: 'CC-CEDICT (MDBG) + SUBTLEX-CH word frequencies',
      license: 'CC BY-SA 4.0 (dictionary) / SUBTLEX-CH free for research (cite Cai & Brysbaert 2010)',
      sourceHash: cedictRaw.sha,
    },
    characters: {
      file: 'characters.json',
      characters: graphics.length,
      source: 'Make Me a Hanzi graphics.txt',
      license: 'Arphic Public License',
      sourceHash: graphicsRaw.sha,
    },
    charactersMeta: {
      file: 'characters-meta.json',
      characters: Object.keys(charMeta).length,
      withFreqRank: junda.size,
      source: 'Make Me a Hanzi dictionary.txt + Jun Da Modern Chinese Character Frequency List',
      license: 'LGPL 3.0 (dictionary) / Jun Da list free for educational use',
      sourceHash: mmahDictRaw.sha,
    },
    hsk30: {
      file: 'hsk30.json',
      words: hsk.length,
      source: 'HSK 3.0 word list (ayman-ezz/hsk-3.0-word-list)',
      license: 'CC BY 4.0',
      sourceHash: hskRaw.sha,
    },
    hskTracks: {
      file: 'hsk-tracks.json',
      words: hskTracks.length,
      source: 'complete-hsk-vocabulary (drkameleon) — HSK 2.0 (old), HSK 3.0 (new), 2026 syllabus (newest) tracks',
      license: 'MIT (repo) / compiled from official syllabi',
      sourceHash: sha(readFileSync(join(RAW, 'hsk-tracks.json')).toString('latin1')),
    },
    examples: {
      file: 'examples.json',
      sentencePairs: tatoeba.pairs,
      indexedKeys: tatoeba.indexed,
      source: 'Tatoeba (cmn + eng sentences + links)',
      license: 'CC BY 2.0 FR / CC0 mix — attribute Tatoeba.org contributors',
      sourceHash: tatoebaLinksRaw.sha,
    },
  },
};
writeFileSync(join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log('[prepare-data] done.');
console.log(JSON.stringify(manifest.packs, null, 2));
