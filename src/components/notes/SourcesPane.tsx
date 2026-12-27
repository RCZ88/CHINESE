'use client';

/**
 * PANE 1 "Sources" — Scholar's Archive left rail: drag-drop / file-picker /
 * paste-text ingestion, the document list (db.documents) and the markdown
 * notes list (db.notes). Collapsible via the pane header button.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ulid } from 'ulid';
import { BookOpenCheck, ChevronDown, ChevronRight, ClipboardPaste, FilePlus2, Loader2, Upload } from 'lucide-react';
import { db } from '@/lib/db/db';
import type { DocumentKind, DocumentRow, NoteRow } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { SectionLabel, Input, Textarea } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { cn, fmtBytes, fmtDate } from '@/lib/utils';
import { isAcceptedFile, parseFileToDocument } from './parse';
import { TextbookIndexForm } from './TextbookIndexForm';
import { asSourceDocument } from './textbookDetect';
import { toast } from './toast';

const KIND_LABEL: Record<DocumentKind, string> = {
  textbook: 'BOOK',
  md: 'MD',
  txt: 'TXT',
  pdf: 'PDF',
  docx: 'DOCX',
  paste: 'PASTE',
};

export function SourcesPane({
  selectedDocumentId,
  selectedNoteId,
  onSelectDocument,
  onSelectNote,
}: {
  selectedDocumentId: string | null;
  selectedNoteId: string | null;
  onSelectDocument: (id: string) => void;
  onSelectNote: (id: string) => void;
}) {
  const [collapsed, setCollapsed] = React.useState(false);
  const [parsing, setParsing] = React.useState(false);
  const [dragOver, setDragOver] = React.useState(false);
  const [pasteOpen, setPasteOpen] = React.useState(false);
  const [textbookOpen, setTextbookOpen] = React.useState(false);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const documents = useLiveQuery(() => db.documents.orderBy('createdAt').reverse().toArray(), [], [] as DocumentRow[]);
  const notes = useLiveQuery(() => db.notes.orderBy('updatedAt').reverse().toArray(), [], [] as NoteRow[]);

  async function ingestFiles(files: File[]) {
    if (!files.length) return;
    for (const file of files) {
      if (!isAcceptedFile(file)) {
        toast(`Skipped "${file.name}" — only .md / .txt / .pdf / .docx are supported.`, 'error');
        continue;
      }
      setParsing(true);
      try {
        const parsed = await parseFileToDocument(file);
        const row: DocumentRow = {
          id: ulid(),
          title: parsed.originName ?? 'Imported document',
          kind: parsed.kind,
          content: parsed.text,
          sizeBytes: parsed.sizeBytes,
          createdAt: Date.now(),
          originName: parsed.originName,
        };
        await db.documents.put(row);
        onSelectDocument(row.id);
        toast(`Imported "${row.title}" (${parsed.kind.toUpperCase()}, ${fmtBytes(parsed.sizeBytes)}).`, 'success');
      } catch (err) {
        toast(err instanceof Error ? err.message : 'Import failed.', 'error');
      } finally {
        setParsing(false);
      }
    }
  }

  async function savePaste(title: string, body: string) {
    const row: DocumentRow = {
      id: ulid(),
      title: title.trim() || 'Pasted note',
      kind: 'paste',
      content: body,
      sizeBytes: new Blob([body]).size,
      createdAt: Date.now(),
    };
    try {
      await db.documents.put(row);
      setPasteOpen(false);
      onSelectDocument(row.id);
      toast(`Pasted text stored (${fmtBytes(row.sizeBytes)}).`, 'success');
    } catch (err) {
      // keep the paste form open — nothing was stored, the user can retry
      toast(err instanceof Error ? err.message : 'Failed to store the pasted text.', 'error');
    }
  }

  return (
    <section aria-label="Sources" className="flex min-h-0 flex-col gap-3 border-b border-hairline bg-surface p-4 lg:overflow-y-auto lg:border-b-0 lg:border-r">
      <header className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <SectionLabel>Sources</SectionLabel>
          <h2 className="text-[15px] font-semibold text-ink">
            Library <span className="font-mono text-xs font-normal text-ink-3">{documents.length} doc{documents.length === 1 ? '' : 's'} · {notes.length} note{notes.length === 1 ? '' : 's'}</span>
          </h2>
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => setCollapsed((c) => !c)}
          aria-expanded={!collapsed}
          title={collapsed ? 'Expand sources' : 'Collapse sources'}
        >
          {collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
          <span className="hidden sm:inline">Sources</span>
        </Button>
      </header>

      {!collapsed && (
        <div className="flex min-h-0 flex-col gap-3">
          {/* Upload zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              void ingestFiles([...e.dataTransfer.files]);
            }}
            className={cn(
              'rounded-card border border-dashed border-strong p-3 text-center state-change',
              dragOver && 'border-cinnabar/50 bg-cinnabar-soft',
            )}
          >
            <input
              ref={fileRef}
              type="file"
              accept=".md,.markdown,.txt,.pdf,.docx"
              multiple
              className="sr-only"
              onChange={(e) => {
                void ingestFiles([...(e.target.files ?? [])]);
                e.target.value = '';
              }}
            />
            {parsing ? (
              <div className="flex items-center justify-center gap-2 py-1 text-xs text-ink-2">
                <Loader2 size={14} className="animate-spin" /> Parsing document…
              </div>
            ) : (
              <>
                <button
                  onClick={() => fileRef.current?.click()}
                  className="flex w-full flex-col items-center gap-1 py-1 text-ink-2 hover:text-ink"
                >
                  <Upload size={16} className="text-ink-3" />
                  <span className="text-xs font-medium">Drop .md / .txt / .pdf / .docx</span>
                  <span className="text-[11px] text-ink-3">or click to browse — parsed locally, stored in IndexedDB</span>
                </button>
                <div className="mt-2 flex flex-wrap justify-center gap-2">
                  <Button variant="subtle" size="sm" onClick={() => setPasteOpen((p) => !p)}>
                    <ClipboardPaste size={13} /> Paste text
                  </Button>
                  <Button variant="subtle" size="sm" onClick={() => setTextbookOpen((p) => !p)}>
                    <BookOpenCheck size={13} /> Index a Textbook
                  </Button>
                </div>
              </>
            )}
          </div>

          {pasteOpen && <PasteForm onCancel={() => setPasteOpen(false)} onSave={savePaste} />}

          {textbookOpen && (
            <TextbookIndexForm
              onCancel={() => setTextbookOpen(false)}
              onIndexed={(docId) => {
                setTextbookOpen(false);
                onSelectDocument(docId);
              }}
            />
          )}

          {/* Document list */}
          {documents.length === 0 && notes.length === 0 ? (
            <EmptyStateCard title="No sources yet">
              Drop a .md / .txt / .pdf / .docx file or paste text — extraction runs deterministically against the local CC-CEDICT index.
            </EmptyStateCard>
          ) : (
            <>
              {documents.length > 0 && (
                <div className="min-h-0">
                  <SectionLabel className="mb-1">Documents</SectionLabel>
                  <ul className="max-h-80 overflow-y-auto divide-y divide-hairline border-y border-hairline lg:max-h-none">
                    {documents.map((doc) => (
                      <li key={doc.id}>
                        <button
                          onClick={() => onSelectDocument(doc.id)}
                          className={cn(
                            'flex w-full flex-col gap-1 px-2 py-2 text-left state-change hover:bg-inspector',
                            selectedDocumentId === doc.id && 'bg-inspector border-l-2 border-cinnabar',
                          )}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <KindChip kind={asSourceDocument(doc).kind} />
                            <span className="font-mono text-[10px] text-ink-3">
                              {fmtBytes(doc.sizeBytes)} · {fmtDate(doc.createdAt)}
                            </span>
                          </span>
                          <span className="truncate text-[13px] font-medium text-ink" title={doc.title}>
                            {asSourceDocument(doc).kind === 'textbook' ? 'Textbook · ' : ''}
                            {doc.title}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Notes list */}
              <div className="min-h-0">
                <div className="mb-1 flex items-center justify-between">
                  <SectionLabel>Notes (markdown)</SectionLabel>
                  <Button variant="ghost" size="xs" onClick={() => onSelectNote('__new__')} title="Create a new note">
                    <FilePlus2 size={12} /> New
                  </Button>
                </div>
                {notes.length === 0 ? (
                  <p className="px-2 text-xs text-ink-3">No notes yet — create one with &ldquo;New&rdquo;.</p>
                ) : (
                  <ul className="max-h-80 divide-y divide-hairline overflow-y-auto border-y border-hairline lg:max-h-none">
                    {notes.map((note) => (
                      <li key={note.id}>
                        <button
                          onClick={() => onSelectNote(note.id)}
                          className={cn(
                            'flex w-full flex-col gap-0.5 px-2 py-2 text-left state-change hover:bg-inspector',
                            selectedNoteId === note.id && 'bg-inspector border-l-2 border-cinnabar',
                          )}
                        >
                          <span className="truncate text-[13px] font-medium text-ink">{note.title || 'Untitled note'}</span>
                          <span className="truncate text-[11px] text-ink-3">
                            {note.tags.length ? `#${note.tags.join(' #')} · ` : ''}
                            {fmtDate(note.updatedAt)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function KindChip({ kind }: { kind: DocumentKind }) {
  return (
    <span className="rounded-chip border border-hairline bg-surface px-1 py-px font-mono text-[10px] tracking-wide text-ink-2">
      {KIND_LABEL[kind]}
    </span>
  );
}

function PasteForm({ onCancel, onSave }: { onCancel: () => void; onSave: (title: string, body: string) => void }) {
  const [title, setTitle] = React.useState('');
  const [body, setBody] = React.useState('');
  return (
    <div className="flex flex-col gap-2 rounded-card border border-hairline bg-inspector p-3">
      <SectionLabel>Paste text</SectionLabel>
      <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title (optional)" aria-label="Pasted document title" />
      <Textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={6}
        placeholder="Paste Chinese text here…"
        aria-label="Pasted document content"
        className="min-h-28"
      />
      <div className="flex gap-2">
        <Button variant="primary" size="sm" disabled={!body.trim()} onClick={() => onSave(title, body)}>
          Store pasted text
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
