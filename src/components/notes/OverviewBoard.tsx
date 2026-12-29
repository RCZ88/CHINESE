'use client';

/**
 * OverviewBoard — the default "All" tab of the /notes Master Notes Board: one
 * scannable workspace. Sections/notebooks with live item counts + color
 * accents, recent notes, vocab-group summaries, the ONE quiet AI action
 * (整理 · Organize — v5.5 Quiet AI purge: no per-row AI buttons anywhere;
 * the whole-panel notes AI drawer opens only from this single quiet link),
 * and quick jumps into the other tabs (including the ingestion workspace).
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { FilePlus2, FolderPlus, NotebookText, Upload } from 'lucide-react';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { cn, fmtDate } from '@/lib/utils';
import { getNoteSectionMap } from '@/lib/notes/clips';
import { accentChip } from './GroupsBoard';
import type { DocumentRow, NoteRow, NoteSectionRow, VocabGroupRow } from '@/lib/domain/types';

export function OverviewBoard({
  query,
  onOpenNote,
  onNewNote,
  onGoNotes,
  onGoGroups,
  onGoSources,
  onOrganize,
}: {
  query: string;
  onOpenNote: (id: string) => void;
  onNewNote: () => void;
  onGoNotes: () => void;
  onGoGroups: () => void;
  onGoSources: () => void;
  onOrganize: () => void;
}) {
  const notes = useLiveQuery(() => db.notes.orderBy('updatedAt').reverse().toArray(), [], [] as NoteRow[]);
  // noteSections only indexes id/updatedAt (db v7) — sort client-side
  const sections = useLiveQuery(async () => (await db.noteSections.toArray()).sort((a, b) => a.name.localeCompare(b.name)), [], [] as NoteSectionRow[]);
  const groups = useLiveQuery(() => db.vocabGroups.orderBy('updatedAt').reverse().toArray(), [], [] as VocabGroupRow[]);
  const documents = useLiveQuery(() => db.documents.orderBy('createdAt').reverse().limit(3).toArray(), [], [] as DocumentRow[]);
  const sectionMap = useLiveQuery(() => getNoteSectionMap(), [], {} as Record<string, string>);

  const q = query.trim().toLowerCase();
  const noteMatches = (n: NoteRow) =>
    !q || n.title.toLowerCase().includes(q) || n.body.toLowerCase().includes(q) || n.tags.some((t) => t.toLowerCase().includes(q));
  const groupMatches = (g: VocabGroupRow) =>
    !q || g.name.toLowerCase().includes(q) || (g.description ?? '').toLowerCase().includes(q) || g.items.some((it) => it.key.toLowerCase().includes(q));

  const notesBySection = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const n of notes ?? []) {
      const sid = sectionMap[n.id];
      if (sid) m.set(sid, (m.get(sid) ?? 0) + 1);
    }
    return m;
  }, [notes, sectionMap]);

  const groupsBySection = React.useMemo(() => {
    const m = new Map<string, number>();
    for (const g of groups ?? []) {
      if (g.sectionId) m.set(g.sectionId, (m.get(g.sectionId) ?? 0) + 1);
    }
    return m;
  }, [groups]);

  const recentNotes = (notes ?? []).filter(noteMatches).slice(0, 6);
  const topGroups = (groups ?? []).filter(groupMatches).slice(0, 8);
  const totalItems = (groups ?? []).reduce((n, g) => n + g.items.length, 0);

  return (
    <div className="flex flex-col gap-4">
      {/* quick actions */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={onNewNote}>
          <FilePlus2 size={13} /> + New Note
        </Button>
        <Button variant="outline" size="sm" onClick={onGoGroups}>
          <FolderPlus size={13} /> New Vocab Group
        </Button>
        <Button variant="outline" size="sm" onClick={onGoSources}>
          <Upload size={13} /> Import doc / textbook
        </Button>
        {/* v5.5 Quiet AI — the ONE quiet entry into the whole-panel notes AI
            drawer (Mode A exchange): a text-weight link, never a filled button */}
        <button
          type="button"
          onClick={onOrganize}
          className="state-change ml-auto self-center text-[12.5px] font-medium underline-offset-4 hover:underline"
          style={{ color: 'var(--accent-plum)' }}
          title="整理 — open the notes AI drawer: organize unorganized items into groups + enrich notes (manual exchange)"
          aria-label="Organize my notes and groups with AI"
        >
          <span className="font-hanzi text-[13.5px] font-semibold">整理</span>
          <span aria-hidden="true" className="mx-1.5 opacity-60">·</span>
          Organize with AI
        </button>
      </div>

      {/* sections grid */}
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <SectionLabel>Sections / notebooks</SectionLabel>
          <span className="font-mono text-[11px] text-ink-3">
            {(sections ?? []).length} section{(sections ?? []).length === 1 ? '' : 's'} · {(groups ?? []).length} group{(groups ?? []).length === 1 ? '' : 's'} · {totalItems} items
          </span>
        </div>
        {(sections ?? []).length === 0 ? (
          <div className="mt-2 rounded-card border border-hairline bg-surface p-3 text-xs leading-relaxed text-ink-3">
            No sections yet — create notebooks like <strong>Grammar Patterns</strong>, <strong>Daily Expressions</strong>, <strong>HSK 3 Study</strong>, <strong>AI &amp; Tech Chinese</strong>, <strong>Mistake Log</strong> from the “My Notes &amp; Sections” tab.
          </div>
        ) : (
          <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {(sections ?? []).map((section) => (
              <li key={section.id}>
                <button
                  onClick={onGoNotes}
                  className={cn('w-full rounded-card border p-3 text-left state-change hover:border-strong', accentChip(section.colorAccent))}
                  title={`Open ${section.name} notes`}
                >
                  <div className="flex items-center gap-2">
                    <NotebookText size={14} className="shrink-0 text-ink-3" />
                    <span className="truncate text-[14px] font-semibold text-ink">{section.name}</span>
                  </div>
                  <p className="mt-1 font-mono text-[10px] text-ink-3">
                    {notesBySection.get(section.id) ?? 0} note{(notesBySection.get(section.id) ?? 0) === 1 ? '' : 's'} · {groupsBySection.get(section.id) ?? 0} group{(groupsBySection.get(section.id) ?? 0) === 1 ? '' : 's'}
                  </p>
                  {section.description && <p className="mt-1 truncate text-[11px] text-ink-2">{section.description}</p>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* recent notes */}
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <SectionLabel>Recent notes</SectionLabel>
          <span className="font-mono text-[11px] text-ink-3">{(notes ?? []).length} total</span>
        </div>
        {(notes ?? []).length === 0 ? (
          <p className="mt-2 rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">
            No notes yet — press “+ New Note”. Notes are markdown, assign to sections, tag freely; every hanzi inside becomes clickable.
          </p>
        ) : recentNotes.length === 0 ? (
          <p className="mt-2 rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">No note matches “{query}”.</p>
        ) : (
          <ul className="mt-2 divide-y divide-hairline rounded-card border border-hairline bg-surface">
            {recentNotes.map((note) => {
              const section = (sections ?? []).find((s) => s.id === sectionMap[note.id]);
              return (
                <li key={note.id}>
                  <button
                    onClick={() => onOpenNote(note.id)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left state-change hover:bg-inspector"
                  >
                    <span className="min-w-0">
                      <span className="truncate text-[13px] font-medium text-ink">{note.title || 'Untitled note'}</span>
                      <span className="mt-0.5 block truncate text-[11px] text-ink-3">
                        {section ? `${section.name} · ` : ''}
                        {note.tags.length ? `#${note.tags.join(' #')} · ` : ''}
                        {fmtDate(note.updatedAt)}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-ink-3">{note.body.length} chars</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* groups summary */}
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <SectionLabel>Hanzi &amp; vocab groups</SectionLabel>
          <button onClick={onGoGroups} className="font-mono text-[11px] text-ink-3 underline decoration-hairline state-change hover:text-ink-2">
            manage →
          </button>
        </div>
        {(groups ?? []).length === 0 ? (
          <p className="mt-2 rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">
            No groups yet — e.g. “Particle 着 examples”, “Confusing tone-3 words”, “Connectors for speaking”. Manage them in the Hanzi &amp; Vocab Groups tab.
          </p>
        ) : topGroups.length === 0 ? (
          <p className="mt-2 rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">No group matches “{query}”.</p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {topGroups.map((group) => (
              <li key={group.id}>
                <button
                  onClick={onGoGroups}
                  className={cn('rounded-chip border px-2 py-1 text-[11px] state-change hover:border-strong', accentChip(group.colorAccent))}
                  title={group.description ?? group.name}
                >
                  {group.name} · {group.items.length}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ingestion sources */}
      <div>
        <div className="flex items-baseline justify-between gap-2">
          <SectionLabel>Imported docs / textbooks</SectionLabel>
          <button onClick={onGoSources} className="font-mono text-[11px] text-ink-3 underline decoration-hairline state-change hover:text-ink-2">
            ingestion workspace →
          </button>
        </div>
        {(documents ?? []).length === 0 ? (
          <p className="mt-2 rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">
            No sources imported yet — the Imported Docs / Textbooks tab parses .md / .txt / .pdf / .docx locally with deterministic extraction.
          </p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {(documents ?? []).map((doc) => (
              <li key={doc.id}>
                <button
                  onClick={onGoSources}
                  className="rounded-chip border border-hairline bg-surface px-2 py-1 text-[11px] text-ink-2 state-change hover:border-strong"
                  title={`${doc.title} · ${doc.kind.toUpperCase()} — opens the ingestion workspace`}
                >
                  {doc.title.slice(0, 40)} · {doc.kind.toUpperCase()}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
