/**
 * HANZI LAB — Chinese segmentation (segmentit, jieba-style) with editable word
 * boundaries. Automatic segmentation is not infallible — the reader exposes
 * merge/split corrections that persist per passage.
 */

export type SegToken = {
  text: string;
  isPunct: boolean;
  start: number; // char offset in sentence
  end: number;
};

const PUNCT_RE = /^[，。！？、；：""''（）《》…—·,.!?;:()"[\]{}\s]+$/;
const CJK_RE = /[\u4e00-\u9fff]/;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let segmenter: any = null;
let loading: Promise<void> | null = null;

/** Load the segmenter lazily (the default dictionary is ~1MB, needed in reader/notes/ocr). */
export async function ensureSegmenter(): Promise<void> {
  if (segmenter) return;
  if (!loading) {
    loading = import('segmentit').then((ns) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const m = ((ns as any).default ?? ns) as any;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const Segment = m.Segment ?? (ns as any).Segment;
      const instance = new Segment();
      segmenter = (m.useDefault ?? (ns as any).useDefault)(instance);
    });
  }
  await loading;
}
export function segmenterReady(): boolean {
  return segmenter !== null;
}

/** Segment a sentence into tokens with char offsets. */
export function segmentSentence(text: string): SegToken[] {
  if (!text) return [];
  if (segmenter) {
    try {
      const raw = segmenter.doSegment(text, { simple: true }) as string[];
      if (Array.isArray(raw) && raw.length) {
        const tokens: SegToken[] = [];
        let cursor = 0;
        for (const w of raw) {
          if (!w) continue;
          const start = text.indexOf(w, cursor);
          if (start < 0) continue;
          tokens.push({ text: w, isPunct: PUNCT_RE.test(w), start, end: start + w.length });
          cursor = start + w.length;
        }
        if (tokens.length) return tokens;
      }
    } catch {
      // fall through to naive split
    }
  }
  return naiveSplit(text);
}

/** No-dictionary fallback splitter: CJK chars single, latin/digits grouped. */
function naiveSplit(text: string): SegToken[] {
  const tokens: SegToken[] = [];
  let buf = '';
  let kind: 'cjk' | 'latin' | 'punct' | 'other' | null = null;
  const flush = () => {
    if (!buf) return;
    tokens.push({ text: buf, isPunct: kind === 'punct', start: 0, end: 0 });
    buf = '';
    kind = null;
  };
  for (const ch of text) {
    const k: 'cjk' | 'latin' | 'punct' | 'other' = CJK_RE.test(ch) ? 'cjk' : PUNCT_RE.test(ch) ? 'punct' : /[a-zA-Z0-9]/.test(ch) ? 'latin' : 'other';
    if (kind === null || k === kind) {
      buf += ch;
      kind = k;
    } else {
      flush();
      buf = ch;
      kind = k;
    }
  }
  flush();
  let cursor = 0;
  for (const t of tokens) {
    t.start = cursor;
    t.end = cursor + t.text.length;
    cursor = t.end;
  }
  return tokens;
}

/** Split text into sentences on Chinese/latin terminators, keeping offsets. */
export function splitSentences(text: string): string[] {
  const clean = text.replace(/\r/g, '');
  const parts = clean
    .split(/(?<=[。！？!?…])|(?=\n)/u)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : [clean.trim()].filter(Boolean);
}

/** Merge boundary operation: join tokens [i, i+1] into one. */
export function mergeTokens(tokens: SegToken[], i: number): SegToken[] {
  if (i < 0 || i >= tokens.length - 1) return tokens;
  const merged: SegToken = {
    ...tokens[i],
    text: tokens[i].text + tokens[i + 1].text,
    end: tokens[i + 1].end,
  };
  return [...tokens.slice(0, i), merged, ...tokens.slice(i + 2)];
}

/** Split a token at a char index (split  important into 2 tokens at offset). */
export function splitToken(tokens: SegToken[], i: number, at: number): SegToken[] {
  const t = tokens[i];
  if (at <= 0 || at >= t.text.length) return tokens;
  const left: SegToken = { ...t, text: t.text.slice(0, at), end: t.start + at };
  const right: SegToken = { ...t, text: t.text.slice(at), start: t.start + at };
  return [...tokens.slice(0, i), left, right, ...tokens.slice(i + 1)];
}
