/**
 * HANZI LAB — first-run ingestion of the static data packs (public/data/)
 * into IndexedDB. Large dictionary files are fetched as static assets (never
 * bundled into JS) and bulk-loaded locally with progress reporting.
 */
import { db, setMeta, getMeta } from '../db/db';
import type { CharGraphic, CharacterMeta, DictionaryWord, ExamplePair, HskTrackRow, HskWord } from '../domain/types';

export type IngestProgress = {
  phase: 'idle' | 'downloading' | 'indexing' | 'done' | 'error';
  pack: string;
  pct: number; // 0..1
  detail: string;
};

export type DataPackStats = {
  dictionaryWords: number;
  characters: number;
  characterMeta: number;
  hskWords: number;
  examples: number;
  hskTracks: number;
  builtAt: string;
};

/** eslint-disable @typescript-eslint/no-explicit-any */
const PACKS = {
  dictionary: {
    file: '/data/dictionary.json',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expected: (j: any) => j.entries as DictionaryWord[],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ingest: (rows: any[]) => db.dictionaryWords.bulkPut(rows as DictionaryWord[]),
    count: () => db.dictionaryWords.count(),
  },
  characters: {
    file: '/data/characters.json',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expected: (j: any) => (j.chars as CharGraphic[]).map((c) => ({ ...c, char: c.c })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ingest: (rows: any[]) => db.charGraphics.bulkPut(rows as (CharGraphic & { char: string })[]),
    count: () => db.charGraphics.count(),
  },
  charactersMeta: {
    file: '/data/characters-meta.json',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expected: (j: any) =>
      Object.entries(j.meta as Record<string, { r: string | null; d: string | null; sc: number | null; fr?: number }>).map(([char, m]) => ({
        char,
        radical: m.r,
        decomposition: m.d,
        strokeCount: m.sc,
        fr: m.fr,
      })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ingest: (rows: any[]) =>
      db.charMeta.bulkPut(rows as { char: string; radical: string | null; decomposition: string | null; strokeCount: number | null; fr?: number }[]),
    count: () => db.charMeta.count(),
  },
  hsk30: {
    file: '/data/hsk30.json',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expected: (j: any) => (j.words as { w: string; p: string; b: number }[]).map((w) => ({ word: w.w, band: w.b, pinyin: w.p })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ingest: (rows: any[]) => db.hskWords.bulkPut(rows as HskWord[]),
    count: () => db.hskWords.count(),
  },
  examples: {
    file: '/data/examples.json',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expected: (j: any) =>
      Object.entries(j.ex as Record<string, [string, string][]>).map(([word, pairs]) => ({
        word,
        pairs: (pairs as ExamplePair[]).slice(0, 6),
      })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ingest: (rows: any[]) => db.examples.bulkPut(rows as { word: string; pairs: ExamplePair[] }[]),
    count: () => db.examples.count(),
  },
  hskTracks: {
    file: '/data/hsk-tracks.json',
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    expected: (j: any) => (j.words as { w: string; p: string; b: number; t: string }[]).map((x) => ({
      word: x.w,
      pinyin: x.p,
      band: x.b,
      track: x.t,
    })),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ingest: (rows: any[]) => db.hskTracks.bulkPut(rows as HskTrackRow[]),
    count: () => db.hskTracks.count(),
  },
} as const;

type ProgressCb = (p: IngestProgress) => void;

let ingesting: Promise<DataPackStats> | null = null;

export function isIngesting(): boolean {
  return ingesting !== null;
}

export async function dataPackStats(): Promise<DataPackStats | null> {
  const version = await getMeta<string>('dataPacksVersion');
  if (!version) return null;
  const [dictionaryWords, characters, characterMeta, hskWords, examples, hskTracks] = await Promise.all([
    db.dictionaryWords.count(),
    db.charGraphics.count(),
    db.charMeta.count(),
    db.hskWords.count(),
    db.examples.count(),
    db.hskTracks.count(),
  ]);
  const builtAt = await getMeta<string>('dataPacksBuiltAt');
  return { dictionaryWords, characters, characterMeta, hskWords, examples, hskTracks, builtAt: builtAt ?? '' };
}

/**
 * Run (or join) the ingestion of all packs. Safe to call on every boot:
 * it is skipped when the local index already matches the manifest version.
 */
export async function ensureDataPacks(
  onProgress?: ProgressCb,
  opts: { force?: boolean } = {},
): Promise<DataPackStats> {
  if (ingesting) return ingesting;
  const existing = await dataPackStats();
  if (existing && !opts.force) {
    onProgress?.({ phase: 'done', pack: '-', pct: 1, detail: 'Local index ready' });
    return existing;
  }
  ingesting = (async () => {
    const stats: DataPackStats = { dictionaryWords: 0, characters: 0, characterMeta: 0, hskWords: 0, examples: 0, hskTracks: 0, builtAt: '' };
    let manifestBuiltAt = '';
    try {
      const manifest = await fetch('/data/manifest.json').then((r) => r.json());
      manifestBuiltAt = manifest.builtAt;
      const packNames = Object.keys(PACKS) as (keyof typeof PACKS)[];
      for (let p = 0; p < packNames.length; p++) {
        const name = packNames[p];
        const pack = PACKS[name];
        onProgress?.({
          phase: 'downloading',
          pack: name,
          pct: p / packNames.length,
          detail: `Fetching ${pack.file}`,
        });
        const res = await fetch(pack.file);
        if (!res.ok) throw new Error(`Failed to fetch ${pack.file}: ${res.status}`);
        const json = await res.json();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const rows = pack.expected(json) as any[];
        onProgress?.({
          phase: 'indexing',
          pack: name,
          pct: (p + 0.5) / packNames.length,
          detail: `Indexing ${rows.length.toLocaleString()} records`,
        });
        // chunked bulkPut keeps the UI responsive on 120k-row packs
        const CHUNK = 2000;
        for (let i = 0; i < rows.length; i += CHUNK) {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await pack.ingest(rows.slice(i, i + CHUNK) as any[]);
        }
        stats[name === 'dictionary' ? 'dictionaryWords' : name === 'characters' ? 'characters' : name === 'charactersMeta' ? 'characterMeta' : name === 'hsk30' ? 'hskWords' : name === 'hskTracks' ? 'hskTracks' : 'examples'] =
          await pack.count();
      }
      await setMeta('dataPacksVersion', manifestBuiltAt);
      await setMeta('dataPacksBuiltAt', manifestBuiltAt);
      stats.builtAt = manifestBuiltAt;
      onProgress?.({ phase: 'done', pack: '-', pct: 1, detail: 'Local index ready' });
      return stats;
    } catch (e) {
      onProgress?.({ phase: 'error', pack: '-', pct: 0, detail: e instanceof Error ? e.message : String(e) });
      throw e;
    } finally {
      ingesting = null;
    }
  })();
  return ingesting;
}

export async function resetDataPacks(): Promise<void> {
  await Promise.all([db.dictionaryWords.clear(), db.charGraphics.clear(), db.charMeta.clear(), db.hskWords.clear(), db.examples.clear(), db.hskTracks.clear()]);
  await setMeta('dataPacksVersion', undefined);
}
