'use client';

/**
 * Textbook structure detection (Stream D, expansion §2) — regex-driven
 * detection of lesson chapters, section markers (vocab / grammar / text /
 * exercise) and ===PAGE:n=== markers (written by the pdfjs parser) so that
 * every detected unit carries its original page number.
 *
 * Exports:
 *   detectTextbookChapters(content)        -> TextbookChapter[]
 *   refsFromChapters(documentId, book, chapters) -> TextbookReferenceRow[]
 * plus the meta-payload type + loader used by the notes workspace
 * (db.meta key `textbookChapters:<docId>`).
 */
import { ulid } from 'ulid';
import { db, getMeta } from '@/lib/db/db';
import { ensureSegmenter, segmentSentence, splitSentences } from '@/lib/segmentation/segment';
import type { DocumentKind, DocumentRow, TextbookChapter, TextbookReferenceRow } from '@/lib/domain/types';

// ---------------------------------------------------------------------------
// Widened document row (types.ts keeps DocumentRow.kind narrow; textbook docs
// carry kind 'textbook' which DocumentKind covers — widen locally, never edit types.ts)
// ---------------------------------------------------------------------------

export type SourceDocument = Omit<DocumentRow, 'kind'> & { kind: DocumentKind };

/** Widen a stored DocumentRow to the full DocumentKind union (safe upcast). */
export function asSourceDocument(row: DocumentRow): SourceDocument {
  return row as SourceDocument;
}

export function isTextbookDocument(row: DocumentRow | null | undefined): boolean {
  return !!row && asSourceDocument(row).kind === 'textbook';
}

// ---------------------------------------------------------------------------
// Structure detection
// ---------------------------------------------------------------------------

const PAGE_MARKER_RE = /^===PAGE:(\d+)===$/;

/** Lesson/chapter headings: 第N课 / Lesson N / 第N章 anchored at line start. */
const CHAPTER_RE = /^(?:第\s*(\d+)\s*课|Lesson\s*(\d+)|第\s*(\d+)\s*章)/iu;

/** Optional list-style prefix before a section marker: "一、" "1." "(2)" … */
const LIST_PREFIX = /^(?:[一二三四五六七八九十\d]+[、.．)）:：]?\s*|\(\d+\)\s*|[-•·]\s*)?/u;

type SectionPattern = { re: RegExp; type: TextbookChapter['sectionType'] };

const SECTION_PATTERNS: SectionPattern[] = [
  { re: /^(?:生词|词汇|New Words|Vocabulary)/iu, type: 'vocab' },
  { re: /^(?:注释|语法|Grammar(?:\s+Notes)?)/iu, type: 'grammar' },
  { re: /^(?:课文|Text|对话|Dialogue)/iu, type: 'text' },
  { re: /^(?:练习|Exercise)/iu, type: 'exercise' },
];

function matchChapter(line: string): { number: number; title: string } | null {
  const m = line.match(CHAPTER_RE);
  if (!m) return null;
  const raw = m[1] ?? m[2] ?? m[3];
  const number = Number(raw);
  if (!Number.isFinite(number) || number <= 0) return null;
  return { number, title: line.trim() };
}

function matchSectionType(line: string): TextbookChapter['sectionType'] | null {
  if (line.length > 40) return null; // long lines are body prose, never headers
  const probe = line.replace(LIST_PREFIX, '');
  for (const p of SECTION_PATTERNS) {
    if (p.re.test(probe) || p.re.test(line)) return p.type;
  }
  return null;
}

type SectionAcc = {
  chapterNumber: number;
  chapterTitle: string;
  sectionType: TextbookChapter['sectionType'];
  pageNumber: number;
  lines: string[];
};

/**
 * Detect textbook structure from raw content (regex-driven, honest: returns
 * [] when nothing matches). Dictionary-known tokens inside each section
 * become its `items` (single hanzi -> 'char'); async because dictionary
 * membership is checked against IndexedDB.
 */
export async function detectTextbookChapters(content: string): Promise<TextbookChapter[]> {
  const lines = content.replace(/\r/g, '').split('\n');
  let page = 1; // running page counter, updated by ===PAGE:n=== markers
  let current: SectionAcc | null = null;
  const sections: SectionAcc[] = [];

  for (const raw of lines) {
    const line = raw.trim();

    const pm = line.match(PAGE_MARKER_RE);
    if (pm) {
      page = Number(pm[1]);
      if (current) current.pageNumber = Math.max(current.pageNumber, page);
      continue;
    }

    const chapter = matchChapter(line);
    if (chapter) {
      // a fresh chapter opens a 'lesson' section that absorbs its body until
      // the first explicit section marker (or the next chapter) appears.
      current = {
        chapterNumber: chapter.number,
        chapterTitle: chapter.title,
        sectionType: 'lesson',
        pageNumber: page,
        lines: [],
      };
      sections.push(current);
      continue;
    }

    if (current) {
      const st = matchSectionType(line);
      if (st) {
        current = {
          chapterNumber: current.chapterNumber,
          chapterTitle: current.chapterTitle,
          sectionType: st,
          pageNumber: page,
          lines: [],
        };
        sections.push(current);
        continue;
      }
      current.lines.push(raw);
    }
    // content before the first chapter heading (front matter) is not indexed.
  }

  const chapters: TextbookChapter[] = [];
  await ensureSegmenter();

  // one dictionary membership pass for every section's tokens (bulkGet).
  const tokensBySection: string[][] = sections.map((s) => uniqueCjkTokens(s.lines.join('\n')));
  const allTokens = [...new Set(tokensBySection.flat())];
  const dictRows = allTokens.length ? await db.dictionaryWords.bulkGet(allTokens) : [];
  const known = new Set<string>();
  for (let i = 0; i < allTokens.length; i++) {
    if (dictRows[i]) known.add(allTokens[i]);
  }

  for (let i = 0; i < sections.length; i++) {
    const s = sections[i];
    const snippet = normalizeSnippet(s.lines.join('\n'));
    if (!snippet) continue; // empty sections (e.g. a chapter heading immediately
    // followed by a 课文 marker) are not stored — nothing to reference.
    const items = tokensBySection[i]
      .filter((t) => known.has(t))
      .map((t) => ({ value: t, kind: t.length === 1 ? ('char' as const) : ('word' as const) }));
    chapters.push({
      chapterNumber: s.chapterNumber,
      chapterTitle: s.chapterTitle,
      sectionType: s.sectionType,
      pageNumber: s.pageNumber,
      snippet,
      items,
    });
  }
  return chapters;
}

function uniqueCjkTokens(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const sentence of splitSentences(text)) {
    for (const token of segmentSentence(sentence)) {
      if (token.isPunct) continue;
      if (!/[\u3400-\u4dbf\u4e00-\u9fff]/.test(token.text)) continue;
      if (seen.has(token.text)) continue;
      seen.add(token.text);
      out.push(token.text);
    }
  }
  return out;
}

function normalizeSnippet(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Build cross-app reference rows (entity -> where it appears in the book). */
export function refsFromChapters(
  documentId: string,
  bookTitle: string,
  chapters: TextbookChapter[],
): TextbookReferenceRow[] {
  const createdAt = Date.now();
  const refs: TextbookReferenceRow[] = [];
  for (const ch of chapters) {
    for (const item of ch.items) {
      refs.push({
        id: ulid(),
        documentId,
        bookTitle,
        chapterNumber: ch.chapterNumber,
        chapterTitle: ch.chapterTitle,
        sectionType: ch.sectionType,
        pageNumber: ch.pageNumber,
        value: item.value,
        snippet: ch.snippet,
        createdAt,
      });
    }
  }
  return refs;
}

// ---------------------------------------------------------------------------
// Meta persistence (no Dexie table exists for textbook structures — db.meta)
// ---------------------------------------------------------------------------

export type TextbookStructure = { chapters: TextbookChapter[]; refs: TextbookReferenceRow[] };

export const textbookStructureKey = (documentId: string) => `textbookChapters:${documentId}`;

export async function loadTextbookStructure(documentId: string): Promise<TextbookStructure | undefined> {
  const value = await getMeta<TextbookStructure>(textbookStructureKey(documentId));
  return value && Array.isArray(value.chapters) && Array.isArray(value.refs) ? value : undefined;
}
