'use client';

/**
 * TextbookIndexForm — "Index a Textbook" ingestion sheet: file (.pdf/.md/.txt)
 * + bookTitle / edition / HSK track / level. Stores a DocumentRow with kind
 * 'textbook' (widened locally — types.ts is read-only) plus its TextbookMeta
 * in db.meta key `textbook:<docId>`. Honest about unsupported formats: EPUB
 * and other containers are not parsed (export to PDF, or paste text instead).
 */
import * as React from 'react';
import { Loader2, BookOpenCheck } from 'lucide-react';
import { db, setMeta } from '@/lib/db/db';
import { HSK_TRACK_LABELS } from '@/lib/hsk/tracks';
import type { DocumentRow, HskTrack, TextbookMeta } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel } from '@/components/ui/controls';
import { fmtBytes } from '@/lib/utils';
import { parseFileToDocument } from './parse';
import { type SourceDocument } from './textbookDetect';
import { toast } from './toast';

const TEXTBOOK_ACCEPT = /\.(pdf|md|markdown|txt)$/i;

function isTextbookFile(file: File): boolean {
  return TEXTBOOK_ACCEPT.test(file.name.toLowerCase());
}

export function TextbookIndexForm({
  onCancel,
  onIndexed,
}: {
  onCancel: () => void;
  onIndexed: (documentId: string) => void;
}) {
  const fileRef = React.useRef<HTMLInputElement>(null);
  const [file, setFile] = React.useState<File | null>(null);
  const [bookTitle, setBookTitle] = React.useState('');
  const [edition, setEdition] = React.useState('');
  const [hskTrack, setHskTrack] = React.useState<HskTrack>('2');
  const [hskLevel, setHskLevel] = React.useState(1);
  const [busy, setBusy] = React.useState(false);

  async function pickFile(f: File | null) {
    setFile(f ?? null);
    if (f && !isTextbookFile(f)) {
      toast(`"${f.name}" is not a .pdf / .md / .txt — EPUB and other containers are not parsed yet (export to PDF or paste text).`, 'error');
    }
    if (f && !bookTitle.trim()) {
      setBookTitle(f.name.replace(/\.[^.]+$/, ''));
    }
  }

  async function submit() {
    if (!file) {
      toast('Choose a .pdf / .md / .txt file of the textbook first.', 'error');
      return;
    }
    if (!isTextbookFile(file)) {
      toast('Only .pdf / .md / .txt textbook files are supported right now.', 'error');
      return;
    }
    setBusy(true);
    try {
      const parsed = await parseFileToDocument(file);
      const meta: TextbookMeta = {
        bookTitle: bookTitle.trim() || file.name.replace(/\.[^.]+$/, ''),
        edition: edition.trim() || undefined,
        hskTrack,
        hskLevel,
      };
      const docId = crypto.randomUUID();
      // kind 'textbook' widens DocumentRow.kind locally (DocumentKind covers it)
      const row: SourceDocument = {
        id: docId,
        title: meta.bookTitle,
        kind: 'textbook',
        content: parsed.text,
        sizeBytes: parsed.sizeBytes,
        createdAt: Date.now(),
        originName: file.name,
      };
      await db.documents.put(row as DocumentRow);
      await setMeta(`textbook:${docId}`, meta);
      toast(
        `Indexed "${meta.bookTitle}" (${fmtBytes(parsed.sizeBytes)}) — lesson structure and page refs will be detected on select.`,
        'success',
      );
      onIndexed(docId);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Textbook indexing failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-card border border-hairline bg-inspector p-3">
      <SectionLabel>Index a Textbook</SectionLabel>
      <input
        ref={fileRef}
        type="file"
        accept=".pdf,.md,.markdown,.txt"
        className="sr-only"
        onChange={(e) => {
          void pickFile(e.target.files?.[0] ?? null);
          e.target.value = '';
        }}
      />
      <button
        onClick={() => fileRef.current?.click()}
        className="rounded-card border border-dashed border-strong px-3 py-2 text-left text-xs text-ink-2 state-change hover:border-strong hover:text-ink"
        title="Choose a .pdf / .md / .txt export of the textbook"
      >
        {file ? (
          <span className="font-mono">
            {file.name} · {fmtBytes(file.size)}
          </span>
        ) : (
          <span>Choose .pdf / .md / .txt — page markers survive PDF extraction</span>
        )}
      </button>
      <p className="text-[11px] leading-relaxed text-ink-3">
        EPUB and other e-book containers are not parsed yet — export to PDF or paste the text instead.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Input
          value={bookTitle}
          onChange={(e) => setBookTitle(e.target.value)}
          placeholder="Book title"
          aria-label="Textbook title"
        />
        <Input
          value={edition}
          onChange={(e) => setEdition(e.target.value)}
          placeholder="Edition (optional)"
          aria-label="Textbook edition"
        />
        <label className="flex flex-col gap-1">
          <span className="seal-label text-ink-3">HSK track</span>
          <select
            value={hskTrack}
            onChange={(e) => setHskTrack(e.target.value as HskTrack)}
            aria-label="HSK track"
            className="h-9 rounded-card border border-hairline bg-surface px-2 text-sm text-ink focus:border-strong focus:outline-none"
          >
            {(['2', '3', '26'] as HskTrack[]).map((t) => (
              <option key={t} value={t}>
                {HSK_TRACK_LABELS[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="seal-label text-ink-3">HSK level</span>
          <Input
            type="number"
            min={1}
            max={9}
            value={hskLevel}
            onChange={(e) => setHskLevel(Math.max(1, Math.min(9, Number(e.target.value) || 1)))}
            aria-label="HSK level"
            className="font-mono"
          />
        </label>
      </div>
      <div className="flex gap-2">
        <Button variant="primary" size="sm" disabled={busy || !file} onClick={submit}>
          {busy ? <Loader2 size={13} className="animate-spin" /> : <BookOpenCheck size={13} />}
          Index textbook
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
