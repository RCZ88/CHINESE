'use client';

/**
 * readerModel — view-model + live join for the Reader screen.
 *
 * analyzePassage() re-segments raw text and cannot accept stored, user-edited
 * boundaries, so the reader stores minimal PassageSegment[] rows (per contract)
 * and re-joins them here against the dictionary, learner model and FSRS due set.
 * All reads go through Dexie tables → a useLiveQuery wrapper gets live
 * recoloring when learner state or review cards change.
 */
import { db } from '@/lib/db/db';
import { numberedToMarked, pinyinForText } from '@/lib/pinyin/pinyin';
import type { DictionaryWord, LearnerItem, LearnerState, PassageRow } from '@/lib/domain/types';

export type PinyinMode = 'learning' | 'all' | 'numbered' | 'off';

export type ReaderToken = {
  i: number; // index within its sentence
  text: string;
  isPunct: boolean;
  dictionary?: DictionaryWord;
  /** tone-marked pinyin of the first dictionary reading (fallback: pinyin-pro) */
  pinyinMarked?: string;
  /** numbered pinyin ("zhu4 yi4") for the Numbered mode */
  pinyinNumbered?: string;
  learnerState: LearnerState;
  /** an FSRS review card for this word is due today */
  due: boolean;
};

export type ReaderSentence = { i: number; text: string; tokens: ReaderToken[] };

export type ReaderAnalysis = {
  sentences: ReaderSentence[];
  uniqueWords: number;
  known: number;
  learning: number;
  new: number;
};

const CJK_RE = /[\u4e00-\u9fff]/;

/** Join a stored PassageRow with dictionary + learner state + due set. */
export async function enrichPassage(p: PassageRow): Promise<ReaderAnalysis> {
  const wordSet = new Set<string>();
  for (const s of p.sentences) {
    for (const seg of s.segments) {
      if (!seg.isPunct && seg.text.trim()) wordSet.add(seg.text);
    }
  }
  const words = [...wordSet];
  const [dicts, items, dueRows] = await Promise.all([
    db.dictionaryWords.bulkGet(words),
    // NOTE (lib gap): learnerItems is keyed by ULID `id` with a unique `key`
    // index — `bulkGet("word:<w>")` by primary key NEVER matches (the lib's
    // analyze.ts join has the same bug). Look the items up by the indexed raw
    // key + type instead so reader tokens get their live learner state.
    db.learnerItems.where('key').anyOf(words).toArray(),
    db.reviewCards.toArray(),
  ]);
  const dictBy = new Map<string, DictionaryWord>();
  words.forEach((w, i) => {
    const d = dicts[i];
    if (d) dictBy.set(w, d);
  });
  const itemByWord = new Map<string, LearnerItem>();
  items.forEach((it) => {
    if (it.type === 'word') itemByWord.set(it.key, it);
  });
  const now = Date.now();
  const dueIds = new Set<string>(
    dueRows.filter((r) => !r.suspended && new Date(r.card.due).getTime() <= now).map((r) => r.itemId),
  );

  let known = 0;
  let learning = 0;
  let fresh = 0;
  const sentences: ReaderSentence[] = p.sentences.map((s) => ({
    i: s.i,
    text: s.text,
    tokens: s.segments.map((seg, ti): ReaderToken => {
      const isWord = !seg.isPunct && seg.text.trim().length > 0;
      const dictionary = isWord ? dictBy.get(seg.text) : undefined;
      let pinyinMarked: string | undefined;
      let pinyinNumbered: string | undefined;
      if (isWord && dictionary?.r[0]) {
        pinyinNumbered = dictionary.r[0].p;
        pinyinMarked = numberedToMarked(dictionary.r[0].p);
      } else if (isWord && CJK_RE.test(seg.text)) {
        // not in CC-CEDICT: char-level fallback via pinyin-pro
        pinyinMarked = pinyinForText(seg.text, 'tone').join(' ') || undefined;
        pinyinNumbered = pinyinForText(seg.text, 'num').join(' ') || undefined;
      }
      const item = isWord ? itemByWord.get(seg.text) : undefined;
      const learnerState = item?.dimensions.overall?.state ?? 'unseen';
      const due = item ? dueIds.has(item.id) : false;
      if (isWord) {
        if (learnerState === 'mastered' || learnerState === 'familiar' || learnerState === 'dormant') known++;
        else if (learnerState === 'learning' || learnerState === 'encountered') learning++;
        else fresh++;
      }
      return { i: ti, text: seg.text, isPunct: seg.isPunct, dictionary, pinyinMarked, pinyinNumbered, learnerState, due };
    }),
  }));

  return { sentences, uniqueWords: words.length, known, learning, new: fresh };
}

/** Learner-state → reader token color class (task spec mapping). */
export function stateTextClass(state: LearnerState): string {
  switch (state) {
    case 'mastered':
    case 'dormant':
      return 'text-jade';
    case 'familiar':
    case 'learning':
      return 'text-ochre';
    case 'encountered':
      return 'text-ink';
    default:
      return 'text-indigo';
  }
}

/** Ruby text for a token under a pinyin mode (null = no ruby). */
export function rubyFor(t: ReaderToken, mode: PinyinMode): string | null {
  if (mode === 'off' || t.isPunct || !t.text.trim()) return null;
  if (mode === 'learning') {
    const learner = t.learnerState === 'learning' || t.learnerState === 'encountered' || t.learnerState === 'unseen';
    if (!learner) return null;
  }
  if (mode === 'numbered') return t.pinyinNumbered ?? t.pinyinMarked ?? null;
  return t.pinyinMarked ?? t.pinyinNumbered ?? null;
}
