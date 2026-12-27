/**
 * HANZI LAB — passage analysis pipeline (shared by Reader, Notes ingestion and
 * OCR downstream). Segments text, joins learner state, and provides per-word
 * pinyin from the dictionary (fallback: pinyin-pro).
 */
import { db } from '../db/db';
import { ensureSegmenter, segmentSentence, splitSentences, mergeTokens, splitToken, type SegToken } from '../segmentation/segment';
import { lookupWord } from '../dictionary/dictionary';
import { pinyinForText } from '../pinyin/pinyin';
import type { DictionaryWord, LearnerItem, LearnerState } from '../domain/types';

export type AnalyzedToken = {
  i: number; // token index in passage
  sentenceIdx: number;
  text: string;
  isPunct: boolean;
  start: number; // global char offset in raw text
  end: number;
  pinyinMarked?: string;
  pinyinNumbered?: string;
  dictionary?: DictionaryWord;
  learnerState?: LearnerState;
  itemId?: string;
  hsk?: number;
};

export type AnalyzedSentence = {
  i: number;
  text: string;
  tokens: AnalyzedToken[];
  translation?: string;
};

export type AnalyzedPassage = {
  sentences: AnalyzedSentence[];
  tokenCount: number;
  knownCount: number;
  learningCount: number;
  newCount: number;
  dueKeys: Set<string>;
};

const TRACKED_STATE_ORDER: Record<LearnerState, number> = {
  unseen: 0,
  encountered: 1,
  learning: 2,
  familiar: 3,
  mastered: 4,
  dormant: 4,
};

/** Analyze a raw passage against the local learner database. */
export async function analyzePassage(
  text: string,
  opts: { recordSightings?: boolean; passageRef?: string } = {},
): Promise<AnalyzedPassage> {
  await ensureSegmenter();
  const sentenceTexts = splitSentences(text);
  const sentences: AnalyzedSentence[] = [];
  let globalOffset = 0;
  let tokenIdx = 0;
  const wordSet = new Set<string>();

  for (let sIdx = 0; sIdx < sentenceTexts.length; sIdx++) {
    const sentenceText = sentenceTexts[sIdx];
    const rawTokens = segmentSentence(sentenceText);
    // absolute position of this sentence in the raw text (search after last sentence)
    const absSentenceStart = Math.max(0, text.indexOf(sentenceText, globalOffset));
    globalOffset = absSentenceStart + sentenceText.length;
    const analyzed: AnalyzedToken[] = [];
    for (const t of rawTokens) {
      const token: AnalyzedToken = {
        i: tokenIdx++,
        sentenceIdx: sIdx,
        text: t.text,
        isPunct: t.isPunct,
        start: absSentenceStart + t.start,
        end: absSentenceStart + t.end,
      };
      if (!t.isPunct && t.text.trim().length > 0) {
        wordSet.add(t.text);
        const dictWord = await lookupWord(t.text);
        if (dictWord) {
          token.dictionary = dictWord;
          token.pinyinMarked = dictWord.r[0]?.p
            ? dictWord.r.map((r) => r.p).join(' / ')
            : undefined;
          token.hsk = dictWord.h ?? dictWord.r.find((r) => r.h)?.h;
        } else if (/[\u4e00-\u9fff]/.test(t.text)) {
          const fallbackPinyin = pinyinForText(t.text, 'tone').join(' ');
          token.pinyinMarked = fallbackPinyin || undefined;
        }
      }
      analyzed.push(token);
    }
    sentences.push({ i: sIdx, text: sentenceText, tokens: analyzed });
  }

  // join learner states (one bulk query for all words)
  const wordList = [...wordSet];
  const items = await db.learnerItems.bulkGet(wordList.map((w) => `word:${w}`));
  const itemsByWord = new Map<string, LearnerItem>();
  items.forEach((it) => {
    if (it) itemsByWord.set(it.key, it);
  });

  // due review keys (for the Reader "due for review" underline)
  const dueRows = await db.reviewCards.toArray();
  const now = Date.now();
  const dueItemIds = new Set<string>(
    dueRows.filter((r) => !r.suspended && new Date(r.card.due).getTime() <= now).map((r) => r.itemId),
  );
  const dueKeys = new Set<string>();

  let knownCount = 0;
  let learningCount = 0;
  let newCount = 0;

  for (const sentence of sentences) {
    for (const token of sentence.tokens) {
      if (token.isPunct || !token.text.trim()) continue;
      const item = itemsByWord.get(token.text);
      if (item) {
        token.itemId = item.id;
        token.learnerState = item.dimensions.overall?.state ?? 'unseen';
        if (dueItemIds.has(item.id)) dueKeys.add(token.text);
      } else {
        token.learnerState = 'unseen';
      }
      if (token.learnerState === 'mastered' || token.learnerState === 'familiar' || token.learnerState === 'dormant') {
        knownCount++;
      } else if (token.learnerState === 'learning' || token.learnerState === 'encountered') {
        learningCount++;
      } else {
        newCount++;
      }
    }
  }

  if (opts.recordSightings) {
    const { recordSighting } = await import('../learner/model');
    for (const w of wordList) {
      await recordSighting('word', w, { kind: 'reader', ref: opts.passageRef, at: Date.now() });
    }
  }

  return {
    sentences,
    tokenCount: wordList.length,
    knownCount,
    learningCount,
    newCount,
    dueKeys,
  };
}

export function tokenStateColor(state: LearnerState | undefined): 'jade' | 'ochre' | 'indigo' | 'cinnabar' | 'none' {
  switch (state) {
    case 'mastered':
    case 'familiar':
    case 'dormant':
      return 'jade';
    case 'learning':
    case 'encountered':
      return 'ochre';
    case 'unseen':
      return 'indigo';
    default:
      return 'none';
  }
}

export { splitSentences, segmentSentence, mergeTokens, splitToken, ensureSegmenter };
export type { SegToken };
