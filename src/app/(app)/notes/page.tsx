'use client';

/**
 * /notes — Master Notes Board (workstream 5 revamp).
 *
 * A personal Chinese study hub where OCR/PDF ingestion is ONE import source
 * among several. Top view tabs:
 *   All · My Notes & Sections · Hanzi & Vocab Groups · Saved From Lessons ·
 *   Imported Docs / Textbooks
 * Search box + tag filters live in the header and drive every board. The
 * "Imported Docs / Textbooks" tab is the ORIGINAL 3-pane Scholar's Archive
 * workspace (SourcesPane | ExtractionLedger | NoteEditorPane) with zero
 * functionality removed — it now also benefits from the extended editor
 * (section picker + clickable Hanzi preview).
 *
 * AI actions (notes-organize / note-lesson) run through NotesAiPanel — a
 * Mode A manual web-chat exchange with Zod validation, additive-only apply.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { NotebookText, Search, X } from 'lucide-react';
import { db } from '@/lib/db/db';
import { Segmented, Input } from '@/components/ui/controls';
import { cn } from '@/lib/utils';
import type { DocumentRow, NoteRow } from '@/lib/domain/types';
import { SourcesPane } from '@/components/notes/SourcesPane';
import { ExtractionLedger } from '@/components/notes/ExtractionLedger';
import { NoteEditorPane } from '@/components/notes/NoteEditorPane';
import { OverviewBoard } from '@/components/notes/OverviewBoard';
import { SectionsBoard } from '@/components/notes/SectionsBoard';
import { GroupsBoard } from '@/components/notes/GroupsBoard';
import { SavedFromLessons } from '@/components/notes/SavedFromLessons';
import { NotesAiPanel, type NotesAiRequest } from '@/components/notes/NotesAiPanel';
import { NOTE_LESSON_TASK, NOTES_ORGANIZE_TASK } from '@/lib/notes/ai';
import { Toaster } from '@/components/notes/toast';

type Tab = 'all' | 'notes' | 'groups' | 'lessons' | 'sources';

const TAB_SUBTITLES: Record<Tab, string> = {
  all: 'one workspace — sections · notes · groups · lesson backlinks',
  notes: 'markdown notes assigned to sections · clickable hanzi',
  groups: 'custom hanzi / word / structure sets · practice + AI lessons',
  lessons: 'what lesson surfaces saved here, and where it came from',
  sources: 'local ingestion · md / txt / pdf / docx / paste → deterministic extraction',
};

export default function NotesPage() {
  const [tab, setTab] = React.useState<Tab>('all');
  const [query, setQuery] = React.useState('');
  const [tagFilter, setTagFilter] = React.useState<string | null>(null);

  // sources-tab state (the original Scholar's Archive selection model)
  const [selectedDocumentId, setSelectedDocumentId] = React.useState<string | null>(null);
  const [selectedNoteId, setSelectedNoteId] = React.useState<string | null>(null);

  // notes AI panel (Mode A exchange drawer)
  const [aiOpen, setAiOpen] = React.useState(false);
  const [aiRequest, setAiRequest] = React.useState<NotesAiRequest | null>(null);

  const documents = useLiveQuery(() => db.documents.orderBy('createdAt').reverse().toArray(), [], [] as DocumentRow[]);
  const notes = useLiveQuery(() => db.notes.toArray(), [], [] as NoteRow[]);
  const groupsCount = useLiveQuery(() => db.vocabGroups.count(), [], 0);

  // Derived selection (no effect): the chosen document, else the newest source
  // as the Day-1 default; null when the library is empty.
  const selectedDoc = documents?.find((d) => d.id === selectedDocumentId) ?? documents?.[0] ?? null;
  const effectiveDocId = selectedDoc?.id ?? null;

  const allTags = React.useMemo(() => {
    const set = new Set<string>();
    for (const n of notes ?? []) for (const t of n.tags) set.add(t);
    return [...set].sort().slice(0, 14);
  }, [notes]);

  function openOrganize() {
    setAiRequest({ task: NOTES_ORGANIZE_TASK });
    setAiOpen(true);
  }

  async function openLessonFromGroup(groupId: string, groupName: string) {
    setAiRequest({ task: NOTE_LESSON_TASK, source: { kind: 'group', groupId }, sourceLabel: groupName });
    setAiOpen(true);
  }

  async function openLessonFromNote(noteId: string) {
    const note = await db.notes.get(noteId);
    setAiRequest({
      task: NOTE_LESSON_TASK,
      source: { kind: 'note', noteId },
      sourceLabel: note?.title ?? 'note',
    });
    setAiOpen(true);
  }

  function goToNotes(noteId: string | null) {
    setTab('notes');
    setSelectedNoteId(noteId);
  }

  return (
    <div className="flex min-h-full flex-col lg:h-full">
      <header className="flex shrink-0 flex-col gap-2 border-b border-hairline bg-surface px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <NotebookText size={15} className="text-cinnabar" />
          <h1 className="text-[15px] font-semibold text-ink">Notes — Master Study Board</h1>
          <span className="ml-auto hidden font-mono text-[11px] text-ink-3 sm:inline">{TAB_SUBTITLES[tab]}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<Tab>
            size="sm"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'all', label: 'All' },
              { value: 'notes', label: `My Notes & Sections${(notes ?? []).length ? ` ${(notes ?? []).length}` : ''}` },
              { value: 'groups', label: `Hanzi & Vocab Groups${groupsCount ? ` ${groupsCount}` : ''}` },
              { value: 'lessons', label: 'Saved From Lessons' },
              { value: 'sources', label: 'Imported Docs / Textbooks' },
            ]}
          />
          <div className="relative ml-auto w-full max-w-[280px] sm:w-auto">
            <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search notes, groups, hanzi, tags…"
              aria-label="Search the notes hub"
              className="h-8 pl-8 text-[13px]"
            />
            {query && (
              <button
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-chip p-0.5 text-ink-3 hover:bg-subtle"
                aria-label="Clear search"
              >
                <X size={11} />
              </button>
            )}
          </div>
        </div>
        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <span className="font-mono text-[10px] uppercase tracking-wide text-ink-3">tags</span>
            {tagFilter && (
              <button
                onClick={() => setTagFilter(null)}
                className="rounded-chip border border-cinnabar/40 bg-cinnabar-soft px-1.5 py-px font-mono text-[10px] text-cinnabar state-change"
              >
                clear #{tagFilter}
              </button>
            )}
            {allTags
              .filter((t) => t !== tagFilter)
              .slice(0, tagFilter ? 12 : 11)
              .map((tag) => (
                <button
                  key={tag}
                  onClick={() => setTagFilter(tag)}
                  className={cn(
                    'rounded-chip border border-hairline bg-inspector px-1.5 py-px font-mono text-[10px] text-ink-2 state-change hover:border-strong',
                  )}
                >
                  #{tag}
                </button>
              ))}
          </div>
        )}
      </header>

      {tab === 'sources' ? (
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:h-full lg:grid-cols-[minmax(240px,22fr)_minmax(0,46fr)_minmax(300px,32fr)] lg:grid-rows-[minmax(0,1fr)]">
          <SourcesPane
            selectedDocumentId={effectiveDocId}
            selectedNoteId={selectedNoteId}
            onSelectDocument={(id) => {
              setSelectedDocumentId(id);
              setSelectedNoteId(null);
            }}
            onSelectNote={(id) => setSelectedNoteId(id)}
          />
          <div className="flex min-h-0 flex-col lg:overflow-y-auto">
            <ExtractionLedger document={selectedDoc} />
          </div>
          <NoteEditorPane
            selectedNoteId={selectedNoteId}
            linkedDocumentId={effectiveDocId}
            onNoteSaved={(id) => setSelectedNoteId(id)}
            onSelectDocument={(id) => setSelectedDocumentId(id)}
          />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {tab === 'all' && (
            <OverviewBoard
              query={query}
              onOpenNote={(id) => goToNotes(id)}
              onNewNote={() => goToNotes('__new__')}
              onGoNotes={() => goToNotes(null)}
              onGoGroups={() => setTab('groups')}
              onGoSources={() => setTab('sources')}
              onOrganize={openOrganize}
            />
          )}
          {tab === 'notes' && (
            <SectionsBoard
              query={query}
              tagFilter={tagFilter}
              selectedNoteId={selectedNoteId}
              onSelectNote={(id) => setSelectedNoteId(id)}
              onNoteSaved={(id) => setSelectedNoteId(id)}
              onSelectDocument={(id) => {
                setSelectedDocumentId(id);
                setTab('sources');
              }}
              onGenerateLessonFromNote={(noteId) => void openLessonFromNote(noteId)}
            />
          )}
          {tab === 'groups' && (
            <GroupsBoard query={query} onGenerateLesson={(id, name) => void openLessonFromGroup(id, name)} />
          )}
          {tab === 'lessons' && <SavedFromLessons query={query} />}
        </div>
      )}

      {/* key = per-request remount: every exchange starts with a clean 3-step flow */}
      <NotesAiPanel
        key={`${aiOpen}-${aiRequest ? JSON.stringify(aiRequest) : 'none'}`}
        open={aiOpen}
        request={aiRequest}
        onClose={() => setAiOpen(false)}
      />
      <Toaster />
    </div>
  );
}
