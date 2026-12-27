'use client';

/**
 * Client-side document parsing for the Notes ingestion pipeline:
 *   .md / .txt -> raw text
 *   .pdf       -> pdfjs-dist (v6, dynamic import, worker via import.meta.url)
 *                 with '\n===PAGE:n===\n' markers so page numbers survive in
 *                 the content (textbook structure detection needs them)
 *   .docx      -> mammoth extractRawText (dynamic import)
 * Failures are surfaced honestly (thrown Error with a plain message) — never
 * silently faked content.
 */

export type ParsedKind = 'md' | 'txt' | 'pdf' | 'docx' | 'paste';

export type ParsedDocument = {
  kind: ParsedKind;
  text: string;
  sizeBytes: number;
  originName?: string;
};

const ACCEPT_EXT = /\.(md|markdown|txt|pdf|docx)$/i;

export function fileKindOf(name: string): ParsedKind | undefined {
  const m = name.toLowerCase().match(ACCEPT_EXT);
  if (!m) return undefined;
  switch (m[1].toLowerCase()) {
    case 'md':
    case 'markdown':
      return 'md';
    case 'txt':
      return 'txt';
    case 'pdf':
      return 'pdf';
    case 'docx':
      return 'docx';
    default:
      return undefined;
  }
}

export function isAcceptedFile(file: File): boolean {
  return fileKindOf(file.name) !== undefined;
}

/** Parse one uploaded file to plain text. Throws Error with honest message. */
export async function parseFileToDocument(file: File): Promise<ParsedDocument> {
  const kind = fileKindOf(file.name);
  if (!kind) {
    throw new Error(`Unsupported file type "${file.name}" — .md / .txt / .pdf / .docx only.`);
  }
  const sizeBytes = file.size;
  const originName = file.name;
  if (kind === 'md' || kind === 'txt') {
    const text = await file.text();
    return { kind, text: text.replace(/\r\n/g, '\n'), sizeBytes, originName };
  }
  if (kind === 'pdf') {
    const text = await parsePdf(file);
    return { kind, text, sizeBytes, originName };
  }
  const text = await parseDocx(file);
  return { kind, text, sizeBytes, originName };
}

/** pdfjs-dist v6: dynamic import, worker URL from import.meta.url asset. */
async function parsePdf(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  try {
    const pdfjs = await import('pdfjs-dist');
    try {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
    } catch {
      // worker URL setup failed — pdfjs will still try; if it fails below we report honestly.
    }
    const doc = await pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) }).promise;
    const chunks: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      // Page marker so downstream structure detection (textbook lessons) can
      // assign page numbers; also keeps page boundaries visible in content.
      chunks.push(`\n===PAGE:${p}===\n`);
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if ('str' in item) {
          chunks.push(item.str);
          if (item.hasEOL) chunks.push('\n');
        }
      }
      chunks.push('\n');
    }
    return chunks.join('') || '';
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`PDF text extraction failed (${detail}). Scanned/image-only PDFs need OCR — try the OCR pipeline instead.`);
  }
}

/** mammoth (docx) — raw text extraction in the browser. */
async function parseDocx(file: File): Promise<string> {
  const arrayBuffer = await file.arrayBuffer();
  try {
    const mammoth = await import('mammoth');
    const result = await mammoth.extractRawText({ arrayBuffer });
    return result.value ?? '';
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`DOCX text extraction failed (${detail}).`);
  }
}
