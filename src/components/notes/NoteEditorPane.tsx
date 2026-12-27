'use client';

/**
 * PANE 3 "Note & links" — markdown note editor (title / body / comma tags),
 * the section assignment (db v7 knowledge layer — note ↔ section mapping
 * lives in db.meta `noteSection:<noteId>`), the "Hanzi in this note"
 * clickable preview (segmented CJK runs open the ConfirmedWordInspector),
 * the "In Your Textbooks" chips (every textbook reference whose word appears
 * in the note body — clicking opens the exact passage in a bordered snippet
 * card and selects that textbook as the ledger source), plus the "Words
 * confirmed from sources" list grouped by document with live learner-state
 * badges and the small inspector card.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ulid } from 'ulid';
import { BookOpenText, Save } from 'lucide-react';
import { db } from '@/lib/db/db';
import { ensureSegmenter, segmentSentence, splitSentences } from '@/lib/segmentation/segment';
import type { DocumentRow, ExtractionRow, LearnerItem, NoteRow, NoteSectionRow, TextbookReferenceRow } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel, Textarea } from '@/components/ui/controls';
import { LearnerStateBadge, SealBadge } from '@/components/ui/SealBadge';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { cn, fmtDate } from '@/lib/utils';
import { getNoteSectionMap, setNoteSection } from '@/lib/notes/clips';
import { ConfirmedWordInspector } from './ConfirmedWordInspector';
import { SaveToNotesPopover } from './SaveToNotesPopover';
import type { TextbookStructure } from './textbookDetect';
import { toast } from './toast';

const SECTION_LABEL: Record<string, string> = {
  lesson: 'lesson',
  vocab: 'vocab',
  grammar: 'grammar',
  text: 'text',
  exercise: 'exercise',
};

export function NoteEditorPane({
  selectedNoteId,
  linkedDocumentId,
  onNoteSaved,
  onSelectDocument,
}: {
  selectedNoteId: string | null;
  linkedDocumentId: string | null;
  onNoteSaved: (id: string) => void;
  /** Select another source document (textbook passage chips switch the ledger). */
  onSelectDocument: (id: string) => void;
}) {
  const isNew = selectedNoteId === '__new__';
  const note = useLiveQuery(
    async () => (isNew || !selectedNoteId ? undefined : await db.notes.get(selectedNoteId)),
    [selectedNoteId, isNew],
  );

  const [title, setTitle] = React.useState('');
  const [body, setBody] = React.useState('');
  const [tags, setTags] = React.useState('');
  const [dirty, setDirty] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [passageRef, setPassageRef] = React.useState<TextbookReferenceRow | null>(null);
  const passageCardRef = React.useRef<HTMLDivElement | null>(null);
  // section chosen for the CURRENT note (or for a brand-new note before save)
  const [pendingSectionId, setPendingSectionId] = React.useState<string | null>(null);

  // Editor inputs re-hydrate during render whenever the note identity changes
  // (switch / async load / after-save updatedAt bump) — no effect needed.
  const editorKey = isNew ? '__new__' : note ? `${note.id}:${note.updatedAt}` : 'none';
  const [lastKey, setLastKey] = React.useState('');
  if (lastKey !== editorKey) {
    setLastKey(editorKey);
    setTitle(isNew ? '' : (note?.title ?? ''));
    setBody(isNew ? '' : (note?.body ?? ''));
    setTags(isNew ? '' : (note?.tags ?? []).join(', '));
    setDirty(false);
    // the pending section belongs to whichever note the picker last touched —
    // never carried over to the next note (existing notes write meta directly).
    setPendingSectionId(null);
  }

  async function save() {
    setSaving(true);
    try {
      const now = Date.now();
      if (isNew) {
        const row: NoteRow = {
          id: ulid(),
          title: title.trim() || 'Untitled note',
          body,
          tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
          documentId: linkedDocumentId ?? undefined,
          createdAt: now,
          updatedAt: now,
        };
        await db.notes.put(row);
        // new notes created from the editor inherit the section picked below
        if (pendingSectionId) await setNoteSection(row.id, pendingSectionId);
        onNoteSaved(row.id);
        toast(`Note "${row.title}" created.`, 'success');
      } else if (note) {
        await db.notes.put({
          ...note,
          title: title.trim() || 'Untitled note',
          body,
          tags: tags.split(',').map((t) => t.trim()).filter(Boolean),
          updatedAt: now,
        });
        toast(`Note "${note.title || 'Untitled note'}" saved.`, 'success');
      }
      setDirty(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-label="Note and links" className="flex min-h-0 flex-col gap-4 bg-inspector p-4 lg:overflow-y-auto">
      <div className="flex min-h-0 flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <SectionLabel>Note editor {isNew ? '· new' : ''}</SectionLabel>
          <Button variant="primary" size="sm" disabled={saving || (!dirty && !isNew) || (!isNew && !note)} onClick={save}>
            <Save size={13} /> {isNew ? 'Create note' : 'Save note'}
          </Button>
        </div>
        {isNew || note ? (
          <div className="flex flex-col gap-2">
            <Input
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setDirty(true);
              }}
              placeholder="Note title"
              aria-label="Note title"
            />
            <Textarea
              value={body}
              onChange={(e) => {
                setBody(e.target.value);
                setDirty(true);
              }}
              rows={8}
              placeholder="Markdown body… # headings, bullet lists, Chinese passages"
              aria-label="Note body (markdown)"
              className="min-h-40 font-mono text-[13px]"
            />
            <Input
              value={tags}
              onChange={(e) => {
                setTags(e.target.value);
                setDirty(true);
              }}
              placeholder="tags, comma separated"
              aria-label="Note tags"
            />
            <NoteSectionPicker noteId={isNew ? null : (note?.id ?? null)} onPick={(id) => setPendingSectionId(id)} />
            {note && (
              <p className="font-mono text-[11px] text-ink-3">
                updated {fmtDate(note.updatedAt)} · {note.body.length} chars · {note.tags.length} tags
                {dirty ? ' · unsaved changes' : ''}
              </p>
            )}
          </div>
        ) : (
          <EmptyStateCard title="No note selected">
            Pick a note from the left rail or press &ldquo;New&rdquo; to start one — notes are plain markdown stored locally.
          </EmptyStateCard>
        )}
      </div>

      <HanziInNote body={body} />

      <InYourTextbooks
        body={body}
        onOpenPassage={(ref) => {
          setPassageRef(ref);
          onSelectDocument(ref.documentId);
          window.setTimeout(() => {
            passageCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }, 60);
        }}
      />

      {passageRef && (
        <div ref={passageCardRef} className="drawer-enter rounded-card border border-strong bg-surface p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-baseline gap-2">
              <BookOpenText size={14} className="shrink-0 text-ochre" />
              <span className="truncate text-[13px] font-semibold text-ink" title={passageRef.bookTitle}>
                {passageRef.bookTitle} · Lesson {passageRef.chapterNumber} · p.{passageRef.pageNumber} ·{' '}
                {SECTION_LABEL[passageRef.sectionType] ?? passageRef.sectionType}
              </span>
            </div>
            <Button variant="ghost" size="xs" onClick={() => setPassageRef(null)} aria-label="Close passage snippet">
              ✕
            </Button>
          </div>
          <div className="mt-2 border-t border-hairline pt-2">
            <span className="font-hanzi text-[18px] text-ink">{passageRef.value}</span>
            <span className="ml-2 font-mono text-[11px] text-ink-3">{passageRef.chapterTitle}</span>
            <p className="mt-1.5 border-l-2 border-hairline pl-2 text-xs leading-relaxed text-ink-2">
              {passageRef.snippet || '(empty section snippet)'}
            </p>
          </div>
          <p className="mt-2 font-mono text-[10px] text-ink-3">exact passage · source textbook now selected in the ledger</p>
        </div>
      )}

      <ConfirmedWordsList />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Note section picker (db v7) + clickable Hanzi preview
// ---------------------------------------------------------------------------

/**
 * Section assignment for the edited note. For an existing note the select's
 * value is DERIVED from the live noteSection map (no local state to sync);
 * picking an option writes db.meta immediately (additive). For a new note
 * the choice is handed back to the parent and applied on save.
 */
function NoteSectionPicker({ noteId, onPick }: { noteId: string | null; onPick: (sectionId: string | null) => void }) {
  // noteSections only indexes id/updatedAt (db v7) — sort client-side
  const sections = useLiveQuery(async () => (await db.noteSections.toArray()).sort((a, b) => a.name.localeCompare(b.name)), [], [] as NoteSectionRow[]);
  const sectionMap = useLiveQuery(() => getNoteSectionMap(), [], {} as Record<string, string>);

  const assigned = noteId ? (sectionMap[noteId] ?? '') : '';
  const noneLabel = (sections ?? []).length === 0 ? 'no sections yet — create one in My Notes & Sections' : 'no section';

  async function assign(sectionId: string | null) {
    onPick(sectionId);
    if (!noteId) return; // new note: applied at save time
    try {
      await setNoteSection(noteId, sectionId);
      toast(sectionId ? 'Note moved into its section.' : 'Note removed from its section.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Section assignment failed.', 'error');
    }
  }

  return (
    <div className="flex items-center gap-2">
      <SectionLabel className="shrink-0">Section</SectionLabel>
      <select
        aria-label="Note section"
        value={assigned}
        onChange={(e) => void assign(e.target.value || null)}
        className="h-8 min-w-0 flex-1 rounded-card border border-hairline bg-surface px-2 text-[12px] text-ink focus:border-strong"
      >
        <option value="">{noneLabel}</option>
        {(sections ?? []).map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * "Hanzi in this note" — the note body's CJK runs, segmented exactly the way
 * the extraction pipeline does it, rendered as clickable chips. Clicking a
 * token opens the ConfirmedWordInspector card inline (dictionary data, add
 * to FSRS review tracks) — the notes-surface word inspector.
 */
const HANZI_CAP = 160;
const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff]/;

function HanziInNote({ body }: { body: string }) {
  const [tokens, setTokens] = React.useState<string[]>([]);
  const [inspectWord, setInspectWord] = React.useState<string | null>(null);

  React.useEffect(() => {
    const b = body ?? '';
    // debounced segmentation — every setState happens inside the timer/async
    // callback (never synchronously in the effect body)
    const t = window.setTimeout(async () => {
      if (!b.trim()) {
        setTokens([]);
        return;
      }
      try {
        await ensureSegmenter();
        const out: string[] = [];
        for (const sentence of splitSentences(b)) {
          for (const token of segmentSentence(sentence)) {
            if (token.isPunct) continue;
            if (!CJK_RE.test(token.text)) continue;
            out.push(token.text);
            if (out.length >= HANZI_CAP) break;
          }
          if (out.length >= HANZI_CAP) break;
        }
        setTokens(out);
      } catch {
        // segmenter unavailable — the preview stays empty (honest, not fake)
        setTokens([]);
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [body]);

  return (
    <div className="flex flex-col gap-2 border-t border-hairline pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <SectionLabel>Hanzi in this note · clickable</SectionLabel>
        <span className="font-mono text-[11px] text-ink-3">{tokens.length > 0 ? `${tokens.length} runs` : 'none yet'}</span>
      </div>
      {inspectWord && (
        <div className="drawer-enter">
          <ConfirmedWordInspector key={inspectWord} word={inspectWord} onClose={() => setInspectWord(null)} />
        </div>
      )}
      {tokens.length === 0 ? (
        <p className="rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">
          No Chinese runs in this note body yet — paste or type hanzi and they appear here, clickable.
        </p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {tokens.map((t, i) => (
            <li key={`${t}-${i}`}>
              <button
                onClick={() => setInspectWord(t === inspectWord ? null : t)}
                title={`Inspect ${t}`}
                className={cn(
                  'rounded-chip border px-2 py-1 font-hanzi text-[16px] leading-none state-change',
                  t === inspectWord
                    ? 'border-cinnabar/60 bg-cinnabar-soft text-ink'
                    : 'border-hairline bg-surface text-ink hover:border-strong',
                )}
              >
                {t}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// In Your Textbooks — refs cache (all `textbookChapters:*` meta keys) + body scan
// ---------------------------------------------------------------------------

function InYourTextbooks({ body, onOpenPassage }: { body: string; onOpenPassage: (ref: TextbookReferenceRow) => void }) {
  // One client cache across all indexed textbooks — live query over meta keys.
  const refs = useLiveQuery(
    async () => {
      const rows = await db.meta.where('key').startsWith('textbookChapters:').toArray();
      const out: TextbookReferenceRow[] = [];
      for (const row of rows) {
        const v = row.value as TextbookStructure | undefined;
        if (v && Array.isArray(v.refs)) out.push(...v.refs);
      }
      return out;
    },
    [],
    [] as TextbookReferenceRow[],
  );

  const matched = React.useMemo(() => {
    const b = body ?? '';
    if (!b.trim()) return [] as TextbookReferenceRow[];
    return refs.filter((r) => b.includes(r.value)).slice(0, 40);
  }, [body, refs]);

  return (
    <div className="flex flex-col gap-2 border-t border-hairline pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <SectionLabel>In Your Textbooks</SectionLabel>
        <span className="font-mono text-[11px] text-ink-3">
          {refs.length} refs indexed{matched.length ? ` · ${matched.length} in this note` : ''}
        </span>
      </div>
      {refs.length === 0 ? (
        <p className="rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">
          No textbooks indexed yet — index one from the Sources pane; every word of a note body that appears in an indexed
          textbook gets a lesson + page reference here.
        </p>
      ) : matched.length === 0 ? (
        <p className="rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">
          None of the indexed textbook words appear in this note body yet.
        </p>
      ) : (
        <ul className="flex flex-wrap gap-1.5">
          {matched.map((r) => (
            <li key={r.id}>
              <button
                onClick={() => onOpenPassage(r)}
                title={`Open the exact passage — ${r.bookTitle} · ${r.chapterTitle} (p.${r.pageNumber})`}
                className="flex items-center gap-1.5 rounded-chip border border-ochre/40 bg-ochre-soft px-2 py-1 text-[11px] text-ochre state-change hover:border-ochre"
              >
                <span className="font-hanzi text-[14px] leading-none">{r.value}</span>
                <span className="font-mono tracking-wide">
                  {r.bookTitle} · Lesson {r.chapterNumber} · p.{r.pageNumber} · {SECTION_LABEL[r.sectionType] ?? r.sectionType}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Words confirmed from sources — grouped by document, live learner states
// ---------------------------------------------------------------------------

function ConfirmedWordsList() {
  const [inspectWord, setInspectWord] = React.useState<string | null>(null);

  const confirmed = useLiveQuery(() => db.extractions.where('state').equals('confirmed').toArray(), [], [] as ExtractionRow[]);
  const documents = useLiveQuery(() => db.documents.orderBy('createdAt').reverse().toArray(), [], [] as DocumentRow[]);
  const learnerMap = useLiveQuery(
    async () => {
      // compound [type+key] index — never raw-key/prefixed lookups.
      const values = [...new Set((confirmed ?? []).map((r) => r.value))];
      if (values.length === 0) return {} as Record<string, LearnerItem | undefined>;
      const items = await db.learnerItems
        .where('[type+key]')
        .anyOf(values.map((v) => ['word', v]))
        .toArray();
      const map: Record<string, LearnerItem | undefined> = {};
      for (const it of items) map[it.key] = it;
      return map;
    },
    [confirmed],
    {} as Record<string, LearnerItem | undefined>,
  );

  const groups = React.useMemo(() => {
    const byDoc = new Map<string, ExtractionRow[]>();
    for (const row of confirmed ?? []) {
      const arr = byDoc.get(row.documentId) ?? [];
      arr.push(row);
      byDoc.set(row.documentId, arr);
    }
    const docOrder = new Map((documents ?? []).map((d) => [d.id, d]));
    return [...byDoc.entries()].sort((a, b) => (docOrder.get(b[0])?.createdAt ?? 0) - (docOrder.get(a[0])?.createdAt ?? 0));
  }, [confirmed, documents]);

  return (
    <div className="flex min-h-0 flex-col gap-2 border-t border-hairline pt-3">
      <div className="flex items-baseline justify-between gap-2">
        <SectionLabel>Words confirmed from sources</SectionLabel>
        <span className="font-mono text-[11px] text-ink-3">{confirmed?.length ?? 0} linked</span>
      </div>

      {inspectWord && (
        <div className="drawer-enter">
          <ConfirmedWordInspector key={inspectWord} word={inspectWord} onClose={() => setInspectWord(null)} />
        </div>
      )}

      {groups.length === 0 ? (
        <p className="rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">
          Nothing confirmed yet — confirm ledger rows in the middle pane and they appear here grouped by source document.
        </p>
      ) : (
        <div className="flex max-h-[26rem] flex-col gap-3 overflow-y-auto pr-0.5">
          {groups.map(([docId, rows]) => {
            const doc = documents?.find((d) => d.id === docId);
            return (
              <div key={docId} className="rounded-card border border-hairline bg-surface">
                <div className="flex items-baseline justify-between gap-2 border-b border-hairline px-3 py-2">
                  <span className="truncate text-[13px] font-semibold text-ink" title={doc?.title ?? docId}>
                    {doc?.title ?? 'Deleted source'}
                  </span>
                  <span className="font-mono text-[10px] text-ink-3">{rows.length} words</span>
                </div>
                <ul className="flex flex-wrap gap-1.5 p-2">
                  {rows.map((row) => {
                    const item = learnerMap?.[row.value];
                    return (
                      <li key={row.id} className="flex items-center gap-1">
                        <button
                          onClick={() => setInspectWord(row.value === inspectWord ? null : row.value)}
                          className="flex items-center gap-1.5 rounded-chip border border-hairline bg-inspector px-2 py-1 state-change hover:border-strong"
                          title={`Inspect ${row.value}`}
                        >
                          <span className="font-hanzi text-[16px] text-ink">{row.value}</span>
                          <LearnerStateBadge state={item?.dimensions.overall?.state} />
                        </button>
                        {/* dogfooded shared clip contract: any confirmed source
                            word can be saved to a note / section / vocab group */}
                        <SaveToNotesPopover
                          payload={{
                            kind: 'vocab',
                            word: row.value,
                            pinyin: row.pinyin,
                            meaning: row.meaning,
                          }}
                          sourceLessonId={undefined}
                          triggerLabel="Save"
                        />
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
      <p className="font-mono text-[10px] text-ink-3">
        confirmations mark <SealBadge tone="ochre" mono>ENCOUNTERED</SealBadge> — never Mastered; only graded review advances state.
      </p>
    </div>
  );
}
