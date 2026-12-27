'use client';

/**
 * SectionsBoard — the "My Notes & Sections" tab of the /notes study hub.
 *
 * Left rail: custom Sections/Notebooks (Grammar Patterns, Daily Expressions,
 * HSK 3 Study…) with note/group counts + color accents, a one-click starter
 * list for an empty workspace (creates REAL sections, never seeded fakes),
 * and the notes list filtered by search + tag (notes appear under their
 * section; the note↔section mapping lives in db.meta `noteSection:<id>`).
 *
 * Right: the existing NoteEditorPane (extended, not rebuilt) — "+ New Note"
 * opens it in create mode with a section picker, and the pane now linkifies
 * the note's Hanzi (clickable → ConfirmedWordInspector).
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { FilePlus2, FolderPlus, NotebookText, Pencil, Trash2, X } from 'lucide-react';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { cn, fmtDate } from '@/lib/utils';
import { createSection, deleteNote, deleteSection, getNoteSectionMap, updateSection } from '@/lib/notes/clips';
import { NoteEditorPane } from './NoteEditorPane';
import { accentChip, ACCENTS } from './GroupsBoard';
import { toast } from './toast';
import type { NoteRow, NoteSectionRow, VocabGroupRow } from '@/lib/domain/types';

/** Starter section suggestions for an empty workspace — one click = one REAL row. */
const STARTER_SECTIONS = ['Grammar Patterns', 'Daily Expressions', 'HSK 3 Study', 'AI & Tech Chinese', 'Mistake Log'];

export function SectionsBoard({
  query,
  tagFilter,
  selectedNoteId,
  onSelectNote,
  onNoteSaved,
  onSelectDocument,
  onGenerateLessonFromNote,
}: {
  query: string;
  tagFilter: string | null;
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onNoteSaved: (id: string) => void;
  /** A textbook-passage chip was clicked — jump to the Imported Docs tab with that source. */
  onSelectDocument: (id: string) => void;
  onGenerateLessonFromNote: (noteId: string) => void;
}) {
  const [creatingSection, setCreatingSection] = React.useState(false);
  const [renamingId, setRenamingId] = React.useState<string | null>(null);
  const [nameDraft, setNameDraft] = React.useState('');

  const notes = useLiveQuery(() => db.notes.orderBy('updatedAt').reverse().toArray(), [], [] as NoteRow[]);
  // noteSections only indexes id/updatedAt (db v7) — sort client-side
  const sections = useLiveQuery(async () => (await db.noteSections.toArray()).sort((a, b) => a.name.localeCompare(b.name)), [], [] as NoteSectionRow[]);
  const groups = useLiveQuery(() => db.vocabGroups.toArray(), [], [] as VocabGroupRow[]);
  const sectionMap = useLiveQuery(() => getNoteSectionMap(), [], {} as Record<string, string>);

  const filteredNotes = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    return (notes ?? []).filter((n) => {
      if (tagFilter && !n.tags.includes(tagFilter)) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.body.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [notes, query, tagFilter]);

  const noteCountBySection = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const n of notes ?? []) {
      const sid = sectionMap[n.id];
      if (sid) m.set(sid, (m.get(sid) ?? 0) + 1);
    }
    return m;
  }, [notes, sectionMap]);

  const groupCountBySection = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const g of groups ?? []) {
      if (g.sectionId) m.set(g.sectionId, (m.get(g.sectionId) ?? 0) + 1);
    }
    return m;
  }, [groups]);

  const unsectionedNotes = filteredNotes.filter((n) => !sectionMap[n.id]);
  const notesIn = (sectionId: string) => filteredNotes.filter((n) => sectionMap[n.id] === sectionId);

  return (
    <div className="grid flex-1 items-start gap-4 lg:grid-cols-[minmax(280px,7fr)_minmax(0,9fr)]">
      {/* left rail — sections + notes */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <SectionLabel>Sections</SectionLabel>
            <h2 className="text-[15px] font-semibold text-ink">
              My Notebooks{' '}
              <span className="font-mono text-xs font-normal text-ink-3">
                {(sections ?? []).length} section{(sections ?? []).length === 1 ? '' : 's'}
              </span>
            </h2>
          </div>
          <Button variant="primary" size="sm" onClick={() => setCreatingSection((c) => !c)} aria-expanded={creatingSection}>
            <FolderPlus size={13} /> New section
          </Button>
        </div>

        {creatingSection && <NewSectionForm onDone={() => setCreatingSection(false)} />}

        {(sections ?? []).length === 0 ? (
          <div className="rounded-card border border-hairline bg-surface p-3">
            <p className="text-xs leading-relaxed text-ink-2">
              No sections yet. Organize your study into notebooks — click a starter to create it (real data, created only on click):
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {STARTER_SECTIONS.map((name) => (
                <button
                  key={name}
                  onClick={() => {
                    void createSection({ name }).then(
                      () => toast(`Section “${name}” created.`, 'success'),
                      (err) => toast(err instanceof Error ? err.message : 'Creating the section failed.', 'error'),
                    );
                  }}
                  className="rounded-chip border border-hairline bg-inspector px-2 py-1 text-[11px] text-ink-2 state-change hover:border-strong"
                >
                  + {name}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <ul className="flex flex-col divide-y divide-hairline rounded-card border border-hairline bg-surface">
            {(sections ?? []).map((section) => {
              const noteCount = noteCountBySection.get(section.id) ?? 0;
              const groupCount = groupCountBySection.get(section.id) ?? 0;
              return (
                <li key={section.id} className={cn('px-3 py-2.5', accentChip(section.colorAccent))}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      {renamingId === section.id ? (
                        <div className="flex items-center gap-1.5">
                          <Input
                            value={nameDraft}
                            onChange={(e) => setNameDraft(e.target.value)}
                            className="h-8 w-48 text-[13px]"
                            aria-label="Section name"
                            autoFocus
                          />
                          <Button
                            variant="primary"
                            size="xs"
                            onClick={() => {
                              if (nameDraft.trim() && nameDraft.trim() !== section.name) {
                                void updateSection(section.id, { name: nameDraft.trim() });
                              }
                              setRenamingId(null);
                            }}
                          >
                            Save
                          </Button>
                          <Button variant="ghost" size="xs" onClick={() => setRenamingId(null)}>
                            <X size={11} />
                          </Button>
                        </div>
                      ) : (
                        <div className="flex min-w-0 items-center gap-2">
                          <NotebookText size={14} className="shrink-0 text-ink-3" />
                          <span className="truncate text-[14px] font-semibold text-ink">{section.name}</span>
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setRenamingId(section.id);
                              setNameDraft(section.name);
                            }}
                            aria-label={`Rename ${section.name}`}
                          >
                            <Pencil size={11} />
                          </Button>
                        </div>
                      )}
                      <p className="mt-0.5 font-mono text-[10px] text-ink-3">
                        {noteCount} note{noteCount === 1 ? '' : 's'} · {groupCount} group{groupCount === 1 ? '' : 's'}
                      </p>
                      {section.description && <p className="mt-1 text-[11px] leading-relaxed text-ink-2">{section.description}</p>}
                    </div>
                    <Button
                      variant="ghost"
                      size="xs"
                      title="Delete the section — notes and groups are kept, only unassigned"
                      onClick={() => {
                        void deleteSection(section.id).then(
                          (res) => toast(`Section deleted — ${res.notes} note(s) and ${res.groups} group(s) kept, unassigned.`, 'success'),
                          (err) => toast(err instanceof Error ? err.message : 'Deleting the section failed.', 'error'),
                        );
                      }}
                    >
                      <Trash2 size={11} className="text-cinnabar" />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {/* notes list */}
        <div className="flex min-h-0 flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <SectionLabel>Notes — markdown</SectionLabel>
            <Button variant="outline" size="xs" onClick={() => onSelectNote('__new__')}>
              <FilePlus2 size={12} /> New Note
            </Button>
          </div>

          {(notes ?? []).length === 0 ? (
            <EmptyStateCard title="No notes yet">
              Press &ldquo;New Note&rdquo; to write your first markdown note — assign it to any section, tag it, and every hanzi in it becomes clickable.
            </EmptyStateCard>
          ) : filteredNotes.length === 0 ? (
            <p className="rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">No note matches the current search{tagFilter ? ` + #${tagFilter}` : ''}.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {unsectionedNotes.length > 0 && (
                <NotesList
                  label={`Unsectioned · ${unsectionedNotes.length}`}
                  notes={unsectionedNotes}
                  selectedNoteId={selectedNoteId}
                  onSelectNote={onSelectNote}
                  onGenerateLessonFromNote={onGenerateLessonFromNote}
                />
              )}
              {(sections ?? []).map((section) => {
                const inSection = notesIn(section.id);
                if (inSection.length === 0) return null;
                return (
                  <NotesList
                    key={section.id}
                    label={`${section.name} · ${inSection.length}`}
                    accent={section.colorAccent}
                    notes={inSection}
                    selectedNoteId={selectedNoteId}
                    onSelectNote={onSelectNote}
                    onGenerateLessonFromNote={onGenerateLessonFromNote}
                  />
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* right — the existing editor (extended) */}
      <NoteEditorPane
        selectedNoteId={selectedNoteId}
        linkedDocumentId={null}
        onNoteSaved={onNoteSaved}
        onSelectDocument={onSelectDocument}
      />
    </div>
  );
}

function NotesList({
  label,
  notes,
  accent,
  selectedNoteId,
  onSelectNote,
  onGenerateLessonFromNote,
}: {
  label: string;
  notes: NoteRow[];
  accent?: string;
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onGenerateLessonFromNote: (noteId: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <SectionLabel className={cn('rounded-chip px-1.5 py-0.5', accentChip(accent))}>{label}</SectionLabel>
      <ul className="divide-y divide-hairline rounded-card border border-hairline bg-surface">
        {notes.map((note) => (
          <li key={note.id}>
            <div
              className={cn(
                'flex w-full flex-col gap-0.5 px-2 py-2 text-left state-change hover:bg-inspector',
                selectedNoteId === note.id && 'bg-inspector border-l-2 border-cinnabar',
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <button onClick={() => onSelectNote(note.id)} className="min-w-0 flex-1 text-left" title="Open this note in the editor">
                  <span className="truncate text-[13px] font-medium text-ink">{note.title || 'Untitled note'}</span>
                  <span className="mt-0.5 block truncate text-[11px] text-ink-3">
                    {note.tags.length ? `#${note.tags.join(' #')} · ` : ''}
                    {fmtDate(note.updatedAt)}
                  </span>
                </button>
                <span className="flex shrink-0 items-center gap-0.5">
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => onGenerateLessonFromNote(note.id)}
                    title="Generate an AI lesson from this note"
                    aria-label={`Generate AI lesson from ${note.title}`}
                  >
                    AI lesson
                  </Button>
                  <button
                    onClick={() => {
                      void deleteNote(note.id).then(() => toast('Note deleted.', 'success'));
                    }}
                    className="rounded-chip p-1 text-ink-3 state-change hover:bg-subtle hover:text-cinnabar"
                    aria-label={`Delete ${note.title}`}
                    title="Delete this note"
                  >
                    <Trash2 size={11} />
                  </button>
                </span>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function NewSectionForm({ onDone }: { onDone: () => void }) {
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [accent, setAccent] = React.useState<string>(ACCENTS[3].id);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (!name.trim()) {
      setError('Give the section a name first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createSection({ name, description, colorAccent: accent });
      toast(`Section “${name.trim()}” created.`, 'success');
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Creating the section failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-card border border-strong bg-surface p-3">
      <SectionLabel>New section / notebook</SectionLabel>
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder='e.g. "Grammar Patterns"' aria-label="Section name" />
      <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What belongs here? (optional)" aria-label="Section description" />
      <div className="flex items-center gap-1">
        {ACCENTS.map((a) => (
          <button
            key={a.id}
            onClick={() => setAccent(a.id)}
            title={a.label}
            aria-label={`Accent ${a.label}`}
            className={cn('h-4 w-4 rounded-chip border state-change', accentChip(a.id), accent === a.id ? 'border-strong ring-1 ring-strong' : '')}
          />
        ))}
      </div>
      {error && <p role="alert" className="text-[11px] text-cinnabar">{error}</p>}
      <div className="flex gap-2">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>
          Create section
        </Button>
        <Button variant="ghost" size="sm" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
