'use client';

/**
 * SaveToNotesPopover — the SHARED "Save to Notes" affordance (workstream 5).
 *
 * Contract used by the lesson runner / dialogue / structure / exam surfaces
 * (parallel agents D/F/E import exactly this file):
 *
 *   import { SaveToNotesPopover, type SaveToNotesPayload } from '@/components/notes/SaveToNotesPopover';
 *   <SaveToNotesPopover payload={{ kind: 'vocab', word: '了解', pinyin: 'liǎo jiě', meaning: 'to understand' }} sourceLessonId={lesson.id} />
 *
 * The popover lets the learner pick a destination for the clip: an existing
 * note (markdown append), an existing section (creates a note inside it), an
 * existing Hanzi & Vocab group (appends a VocabGroupItem — with the
 * sourceLessonId backlink preserved), or an inline "+ Create new Note/Group".
 * All writes go through saveToNotes() in @/lib/notes/clips (tested in
 * tests/notes-groups.test.ts) so this component stays thin.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Pin, FilePlus2, FolderPlus, Loader2, X } from 'lucide-react';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel } from '@/components/ui/controls';
import { cn } from '@/lib/utils';
import { saveToNotes, payloadLabel, type SaveToNotesPayload, type SaveTarget } from '@/lib/notes/clips';
import type { DocumentRow, NoteRow, NoteSectionRow, VocabGroupRow } from '@/lib/domain/types';

export type { SaveToNotesPayload, SaveTarget } from '@/lib/notes/clips';

type Selection = { kind: 'note' | 'section' | 'group'; id: string } | null;

export function SaveToNotesPopover({
  payload,
  sourceLessonId,
  triggerLabel = 'Save to Notes',
}: {
  payload: SaveToNotesPayload;
  sourceLessonId?: string;
  triggerLabel?: string;
}) {
  const [open, setOpen] = React.useState(false);
  const [creating, setCreating] = React.useState<'note' | 'group' | null>(null);
  const [selected, setSelected] = React.useState<Selection>(null);
  const [newTitle, setNewTitle] = React.useState('');
  const [newName, setNewName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [done, setDone] = React.useState<string | null>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const panelRef = React.useRef<HTMLDivElement | null>(null);

  const notes = useLiveQuery(() => db.notes.orderBy('updatedAt').reverse().limit(30).toArray(), [], [] as NoteRow[]);
  const sections = useLiveQuery(() => db.noteSections.orderBy('updatedAt').reverse().toArray(), [], [] as NoteSectionRow[]);
  const groups = useLiveQuery(() => db.vocabGroups.orderBy('updatedAt').reverse().toArray(), [], [] as VocabGroupRow[]);
  const documents = useLiveQuery(() => db.documents.orderBy('createdAt').reverse().limit(50).toArray(), [], [] as DocumentRow[]);

  // close on outside pointer / Escape
  React.useEffect(() => {
    if (!open) return;
    const onPointer = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // the popover lives inside panes that scroll independently (e.g. the notes
  // editor pane) — when it opens near a pane's bottom edge, reveal it with a
  // minimal 'nearest' scroll instead of leaving it clipped
  React.useEffect(() => {
    if (open) panelRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [open]);

  function reset() {
    setSelected(null);
    setCreating(null);
    setNewTitle('');
    setNewName('');
    setError(null);
    setDone(null);
  }

  async function run(target: SaveTarget) {
    setBusy(true);
    setError(null);
    try {
      const res = await saveToNotes(target, payload, sourceLessonId);
      if (res.ok) {
        setDone(res.message);
        window.setTimeout(() => {
          setOpen(false);
          reset();
        }, 900);
      } else {
        setError(res.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Saving failed — nothing was written.');
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (creating === 'note') {
      if (!newTitle.trim()) {
        setError('Give the new note a title first.');
        return;
      }
      const sectionId = selected?.kind === 'section' ? selected.id : null;
      await run({ type: 'new-note', title: newTitle, sectionId });
      return;
    }
    if (creating === 'group') {
      if (!newName.trim()) {
        setError('Give the new group a name first.');
        return;
      }
      const sectionId = selected?.kind === 'section' ? selected.id : null;
      await run({ type: 'new-group', name: newName, sectionId });
      return;
    }
    if (!selected) {
      setError('Pick a destination above first.');
      return;
    }
    if (selected.kind === 'note') await run({ type: 'note', noteId: selected.id });
    else if (selected.kind === 'section') await run({ type: 'section', sectionId: selected.id });
    else await run({ type: 'group', groupId: selected.id });
  }

  const canSave =
    !busy &&
    (creating === 'note'
      ? !!newTitle.trim()
      : creating === 'group'
        ? !!newName.trim()
        : selected !== null);

  return (
    <div ref={rootRef} className="relative inline-flex">
      <Button
        variant="outline"
        size="xs"
        onClick={() => {
          setOpen((o) => !o);
          if (!open) reset();
        }}
        aria-expanded={open}
        title={`Save this ${payload.kind} to your notes, a section, or a vocab group`}
      >
        <Pin size={12} className="text-cinnabar" />
        {triggerLabel}
      </Button>

      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Save to Notes destination"
          className="drawer-enter absolute right-0 top-full z-50 mt-1 w-[300px] rounded-card border border-strong bg-surface p-3 text-left shadow-lg"
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <SectionLabel>Save to Notes</SectionLabel>
              <p className="truncate font-hanzi text-[15px] text-ink" title={payloadLabel(payload)}>
                {payloadLabel(payload)}
              </p>
            </div>
            <button onClick={() => setOpen(false)} className="rounded-chip p-1 text-ink-3 hover:bg-subtle" aria-label="Close">
              <X size={12} />
            </button>
          </div>

          {done ? (
            <p className="mt-2 rounded-card border border-jade/40 bg-jade-soft px-2 py-1.5 text-[12px] text-jade">{done}</p>
          ) : (
            <>
              <div className="mt-2 max-h-64 overflow-y-auto pr-0.5">
                {/* destination: notes */}
                <SectionLabel className="mb-1">Notes — append markdown</SectionLabel>
                {(notes ?? []).length === 0 ? (
                  <p className="mb-2 text-[11px] text-ink-3">No notes yet — create one below.</p>
                ) : (
                  <ul className="mb-2 space-y-0.5">
                    {(notes ?? []).slice(0, 8).map((note) => (
                      <li key={note.id}>
                        <DestinationRow
                          label={note.title || 'Untitled note'}
                          hint={note.documentId ? linkedDocTitle(documents, note.documentId) : undefined}
                          active={selected?.kind === 'note' && selected.id === note.id}
                          onClick={() => {
                            setSelected({ kind: 'note', id: note.id });
                            setCreating(null);
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                )}

                {/* destination: sections */}
                <SectionLabel className="mb-1">Sections — creates a note inside</SectionLabel>
                {(sections ?? []).length === 0 ? (
                  <p className="mb-2 text-[11px] text-ink-3">No sections yet.</p>
                ) : (
                  <ul className="mb-2 space-y-0.5">
                    {(sections ?? []).map((section) => (
                      <li key={section.id}>
                        <DestinationRow
                          label={section.name}
                          active={selected?.kind === 'section' && selected.id === section.id}
                          onClick={() => {
                            setSelected({ kind: 'section', id: section.id });
                            setCreating(null);
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                )}

                {/* destination: groups */}
                <SectionLabel className="mb-1">Hanzi &amp; Vocab groups — add item{sourceLessonId ? ' (lesson backlink kept)' : ''}</SectionLabel>
                {(groups ?? []).length === 0 ? (
                  <p className="mb-2 text-[11px] text-ink-3">No groups yet — create one below.</p>
                ) : (
                  <ul className="mb-2 space-y-0.5">
                    {(groups ?? []).slice(0, 12).map((group) => (
                      <li key={group.id}>
                        <DestinationRow
                          label={group.name}
                          hint={`${group.items.length} items`}
                          active={selected?.kind === 'group' && selected.id === group.id}
                          onClick={() => {
                            setSelected({ kind: 'group', id: group.id });
                            setCreating(null);
                          }}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* inline creation */}
              <div className="mt-1 flex flex-wrap gap-1.5 border-t border-hairline pt-2">
                <Button
                  variant="subtle"
                  size="xs"
                  onClick={() => {
                    setCreating(creating === 'note' ? null : 'note');
                    setSelected(null);
                    setError(null);
                  }}
                  aria-expanded={creating === 'note'}
                >
                  <FilePlus2 size={12} /> New note
                </Button>
                <Button
                  variant="subtle"
                  size="xs"
                  onClick={() => {
                    setCreating(creating === 'group' ? null : 'group');
                    setSelected(null);
                    setError(null);
                  }}
                  aria-expanded={creating === 'group'}
                >
                  <FolderPlus size={12} /> New group
                </Button>
                {(sections ?? []).length > 0 && creating && (
                  <select
                    aria-label="Optional section"
                    className="h-6 max-w-[120px] rounded-card border border-hairline bg-surface px-1.5 text-[11px] text-ink"
                    value={selected?.kind === 'section' ? selected.id : ''}
                    onChange={(e) => setSelected(e.target.value ? { kind: 'section', id: e.target.value } : null)}
                  >
                    <option value="">no section</option>
                    {(sections ?? []).map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              {creating === 'note' && (
                <Input
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="New note title"
                  aria-label="New note title"
                  className="mt-2 h-8 text-[12px]"
                />
              )}
              {creating === 'group' && (
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="New group name (e.g. Particle 着 examples)"
                  aria-label="New group name"
                  className="mt-2 h-8 text-[12px]"
                />
              )}

              {error && (
                <p role="alert" className="mt-2 text-[11px] leading-relaxed text-cinnabar">
                  {error}
                </p>
              )}

              <div className="mt-2 flex items-center gap-2">
                <Button variant="primary" size="sm" disabled={!canSave} onClick={() => void save()}>
                  {busy ? <Loader2 size={13} className="animate-spin" /> : <Pin size={13} />} Save
                </Button>
                <span className="text-[10px] leading-tight text-ink-3">
                  {creating === 'note'
                    ? 'creates a note with this clip'
                    : creating === 'group'
                      ? 'creates a group holding this item'
                      : selected?.kind === 'group'
                        ? 'appends the item to the group'
                        : selected?.kind === 'section'
                          ? 'creates a note in the section'
                          : 'pick a destination'}
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function DestinationRow({
  label,
  hint,
  active,
  onClick,
}: {
  label: string;
  hint?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2 rounded-card border px-2 py-1 text-left text-[12px] state-change',
        active ? 'border-cinnabar/50 bg-cinnabar-soft text-ink' : 'border-hairline bg-inspector text-ink-2 hover:border-strong',
      )}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {hint && <span className="shrink-0 font-mono text-[10px] text-ink-3">{hint}</span>}
    </button>
  );
}

function linkedDocTitle(documents: DocumentRow[] | undefined, documentId: string): string | undefined {
  return documents?.find((d) => d.id === documentId)?.title;
}
