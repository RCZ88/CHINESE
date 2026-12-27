'use client';

/**
 * GroupsBoard — the "Hanzi & Vocab Groups" tab of the /notes study hub:
 * named custom groups (e.g. "Particle 着 examples", "Confusing tone-3 words",
 * "Connectors for speaking") with manual item management — add (char / word /
 * structure + personal memory note), reorder, move between groups, remove —
 * plus per-group actions:
 *  - "Practice in Review" — queueGroupForReview (lib/notes/clips) ensures every
 *    word/character item has an FSRS review card (idempotent) and routes to
 *    /review; the documented sessionStorage hand-off (PRACTICE_GROUP_KEY in
 *    the lib) is available for when /review grows group-scoped sessions.
 *  - "Generate AI Lesson" — hands the group to the notes AI panel (page-owned).
 * All writes go through @/lib/notes/clips (transactions included there).
 */
import * as React from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDown, ArrowUp, BookOpenCheck, FolderPlus, GraduationCap, Layers, Pencil, Trash2, X } from 'lucide-react';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { Input, SectionLabel } from '@/components/ui/controls';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { cn, fmtDate } from '@/lib/utils';
import {
  addGroupItem,
  createGroup,
  deleteGroup,
  moveGroupItem,
  queueGroupForReview,
  removeGroupItem,
  reorderGroupItem,
  updateGroup,
} from '@/lib/notes/clips';
import type { NoteSectionRow, VocabGroupItem, VocabGroupRow } from '@/lib/domain/types';
import { toast } from './toast';

/** Re-exported for the GroupsBoard + docs — the documented hand-off key. */
export { PRACTICE_GROUP_KEY } from '@/lib/notes/clips';

export const ACCENTS = [
  { id: 'cinnabar', label: 'Cinnabar', chip: 'border-cinnabar/40 bg-cinnabar-soft text-cinnabar' },
  { id: 'ochre', label: 'Ochre', chip: 'border-ochre/40 bg-ochre-soft text-ochre' },
  { id: 'jade', label: 'Jade', chip: 'border-jade/40 bg-jade-soft text-jade' },
  { id: 'indigo', label: 'Indigo', chip: 'border-indigo/40 bg-indigo-soft text-indigo' },
] as const;

export function accentChip(colorAccent?: string): string {
  return (ACCENTS.find((a) => a.id === colorAccent) ?? ACCENTS[3]).chip;
}

const ENTITY_LABEL: Record<VocabGroupItem['entityType'], string> = {
  character: 'char',
  word: 'word',
  structure: 'struct',
};

export function GroupsBoard({
  query,
  onGenerateLesson,
}: {
  query: string;
  onGenerateLesson: (groupId: string, groupName: string) => void;
}) {
  const router = useRouter();
  const [creating, setCreating] = React.useState(false);
  const [busyGroup, setBusyGroup] = React.useState<string | null>(null);

  const groups = useLiveQuery(() => db.vocabGroups.orderBy('updatedAt').reverse().toArray(), [], [] as VocabGroupRow[]);
  // noteSections only indexes id/updatedAt (db v7) — sort client-side
  const sections = useLiveQuery(async () => (await db.noteSections.toArray()).sort((a, b) => a.name.localeCompare(b.name)), [], [] as NoteSectionRow[]);

  const filtered = React.useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return groups ?? [];
    return (groups ?? []).filter(
      (g) =>
        g.name.toLowerCase().includes(q) ||
        (g.description ?? '').toLowerCase().includes(q) ||
        g.items.some((it) => it.key.toLowerCase().includes(q)),
    );
  }, [groups, query]);

  async function practiceGroup(group: VocabGroupRow) {
    if (busyGroup) return;
    setBusyGroup(group.id);
    try {
      const res = await queueGroupForReview(group);
      toast(
        res.queued > 0
          ? `Queued ${res.queued} word${res.queued === 1 ? '' : 's'} from “${group.name}” for review${res.skipped ? ` · ${res.skipped} structure item${res.skipped === 1 ? '' : 's'} can’t be scheduled` : ''}.`
          : 'This group has no word/character items to schedule — structures are studied in lessons, not FSRS cards.',
        res.queued > 0 ? 'success' : 'info',
      );
      router.push('/review');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Queuing the group failed — nothing was scheduled.', 'error');
    } finally {
      setBusyGroup(null);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <SectionLabel>Hanzi &amp; Vocab Groups</SectionLabel>
          <h2 className="text-[15px] font-semibold text-ink">
            Custom groups{' '}
            <span className="font-mono text-xs font-normal text-ink-3">
              {(groups ?? []).length} group{(groups ?? []).length === 1 ? '' : 's'} · {(groups ?? []).reduce((n, g) => n + g.items.length, 0)} items
            </span>
          </h2>
        </div>
        <Button variant="primary" size="sm" onClick={() => setCreating((c) => !c)} aria-expanded={creating}>
          <FolderPlus size={13} /> New group
        </Button>
      </div>

      {creating && (
        <NewGroupForm
          sections={sections ?? []}
          onCancel={() => setCreating(false)}
          onCreated={() => {
            setCreating(false);
            toast('Group created — add items below.', 'success');
          }}
        />
      )}

      {(groups ?? []).length === 0 ? (
        <EmptyStateCard title="No groups yet">
          <p>Create named groups — “Particle 着 examples”, “Confusing tone-3 words”, “Connectors for speaking” — and collect hanzi, words and structures with your own memory notes. Lesson surfaces save here via “Save to Notes”.</p>
        </EmptyStateCard>
      ) : filtered.length === 0 ? (
        <p className="rounded-card border border-hairline bg-surface p-3 text-xs text-ink-3">No group matches “{query}”.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {filtered.map((group) => (
            <li key={group.id}>
              <GroupCard
                group={group}
                sections={sections ?? []}
                allGroups={groups ?? []}
                busy={busyGroup === group.id}
                onPractice={() => void practiceGroup(group)}
                onGenerateLesson={() => onGenerateLesson(group.id, group.name)}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// New group form
// ---------------------------------------------------------------------------

function NewGroupForm({
  sections,
  onCancel,
  onCreated,
}: {
  sections: NoteSectionRow[];
  onCancel: () => void;
  onCreated: () => void;
}) {
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [sectionId, setSectionId] = React.useState('');
  const [accent, setAccent] = React.useState<string>(ACCENTS[3].id);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (!name.trim()) {
      setError('Give the group a name first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await createGroup({
        name,
        description,
        sectionId: sectionId || null,
        colorAccent: accent,
      });
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Creating the group failed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 rounded-card border border-strong bg-surface p-3">
      <SectionLabel>New Hanzi / vocab group</SectionLabel>
      <Input value={name} onChange={(e) => setName(e.target.value)} placeholder='e.g. "Particle 着 examples"' aria-label="Group name" />
      <Input
        value={description}
        onChange={(e) => setDescription(e.target.value)}
        placeholder="What belongs here? (optional)"
        aria-label="Group description"
      />
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Section"
          value={sectionId}
          onChange={(e) => setSectionId(e.target.value)}
          className="h-8 rounded-card border border-hairline bg-surface px-2 text-[12px] text-ink focus:border-strong"
        >
          <option value="">no section</option>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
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
      </div>
      {error && <p role="alert" className="text-[11px] text-cinnabar">{error}</p>}
      <div className="flex gap-2">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>
          Create group
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Group card — items + per-group actions
// ---------------------------------------------------------------------------

function GroupCard({
  group,
  sections,
  allGroups,
  busy,
  onPractice,
  onGenerateLesson,
}: {
  group: VocabGroupRow;
  sections: NoteSectionRow[];
  allGroups: VocabGroupRow[];
  busy: boolean;
  onPractice: () => void;
  onGenerateLesson: () => void;
}) {
  const [renaming, setRenaming] = React.useState(false);
  const [nameDraft, setNameDraft] = React.useState(group.name);
  const [addOpen, setAddOpen] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [moving, setMoving] = React.useState<{ key: string; entityType: VocabGroupItem['entityType'] } | null>(null);

  const section = sections.find((s) => s.id === group.sectionId);
  const others = allGroups.filter((g) => g.id !== group.id);

  async function rename() {
    if (!nameDraft.trim() || nameDraft.trim() === group.name) {
      setRenaming(false);
      return;
    }
    try {
      await updateGroup(group.id, { name: nameDraft.trim() });
      toast(`Group renamed to “${nameDraft.trim()}”.`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Renaming failed.', 'error');
    } finally {
      setRenaming(false);
    }
  }

  async function moveSection(sectionId: string | null) {
    try {
      await updateGroup(group.id, { sectionId });
      toast(sectionId ? 'Group moved.' : 'Group left its section.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Moving the group failed.', 'error');
    }
  }

  return (
    <article className={cn('rounded-card border bg-surface p-3 state-change', accentChip(group.colorAccent))}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {renaming ? (
            <div className="flex items-center gap-1.5">
              <Input
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                className="h-8 w-56 text-[13px]"
                aria-label="Group name"
                autoFocus
              />
              <Button variant="primary" size="xs" onClick={() => void rename()}>
                Save name
              </Button>
              <Button variant="ghost" size="xs" onClick={() => setRenaming(false)}>
                <X size={11} />
              </Button>
            </div>
          ) : (
            <div className="flex min-w-0 items-center gap-2">
              <Layers size={14} className="shrink-0 text-ink-3" />
              <h3 className="truncate text-[14px] font-semibold text-ink" title={group.name}>
                {group.name}
              </h3>
              <Button variant="ghost" size="xs" onClick={() => setRenaming(true)} title="Rename group" aria-label="Rename group">
                <Pencil size={11} />
              </Button>
            </div>
          )}
          <p className="mt-0.5 font-mono text-[10px] text-ink-3">
            {group.items.length} item{group.items.length === 1 ? '' : 's'} · updated {fmtDate(group.updatedAt)}
            {section ? ` · ${section.name}` : ' · no section'}
          </p>
          {group.description && <p className="mt-1 text-[12px] leading-relaxed text-ink-2">{group.description}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button variant="outline" size="xs" disabled={busy || group.items.length === 0} onClick={onPractice} title="Ensure every word/char item has an FSRS card, then open /review">
            <BookOpenCheck size={12} /> Practice in Review
          </Button>
          <Button variant="primary" size="xs" disabled={busy} onClick={onGenerateLesson} title="Open the notes AI panel with this group packed">
            <GraduationCap size={12} /> AI lesson
          </Button>
        </div>
      </header>

      <ul className="mt-3 flex flex-col gap-1.5">
        {group.items.length === 0 && (
          <li className="rounded-card border border-hairline bg-inspector px-2 py-2 text-[12px] text-ink-3">
            Empty group — add your first char / word / structure below.
          </li>
        )}
        {group.items.map((item, i) => (
          <li key={`${item.entityType}:${item.key}`} className="rounded-card border border-hairline bg-inspector px-2 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={cn('rounded-chip border px-1 font-mono text-[10px]', accentChip(group.colorAccent))}>{ENTITY_LABEL[item.entityType]}</span>
              <span className={cn('font-hanzi text-[16px] leading-snug text-ink', item.entityType === 'structure' && 'text-[14px] font-sans')}>{item.key}</span>
              {item.personalNote && (
                <span className="min-w-0 flex-1 truncate text-[11px] text-ink-3" title={item.personalNote}>
                  {item.personalNote}
                </span>
              )}
              {item.sourceLessonId && (
                <Link
                  href={`/learn/${encodeURIComponent(item.sourceLessonId)}`}
                  className="shrink-0 rounded-chip border border-indigo/40 bg-indigo-soft px-1.5 py-px font-mono text-[10px] text-indigo state-change hover:border-indigo"
                  title="Open the lesson this was saved from"
                >
                  ↗ lesson
                </Link>
              )}
              <span className="ml-auto flex shrink-0 items-center gap-0.5">
                <button
                  onClick={() => void reorderGroupItem(group.id, i, -1)}
                  disabled={i === 0}
                  className="rounded-chip p-1 text-ink-3 state-change hover:bg-subtle disabled:opacity-30"
                  aria-label={`Move ${item.key} up`}
                >
                  <ArrowUp size={11} />
                </button>
                <button
                  onClick={() => void reorderGroupItem(group.id, i, 1)}
                  disabled={i === group.items.length - 1}
                  className="rounded-chip p-1 text-ink-3 state-change hover:bg-subtle disabled:opacity-30"
                  aria-label={`Move ${item.key} down`}
                >
                  <ArrowDown size={11} />
                </button>
                {others.length > 0 && (
                  <button
                    onClick={() => setMoving(moving?.key === item.key ? null : { key: item.key, entityType: item.entityType })}
                    className="rounded-chip border border-hairline px-1.5 py-0.5 font-mono text-[10px] text-ink-3 state-change hover:border-strong hover:text-ink"
                    aria-label={`Move ${item.key} to another group`}
                  >
                    move →
                  </button>
                )}
                <button
                  onClick={() => void removeGroupItem(group.id, item.entityType, item.key)}
                  className="rounded-chip p-1 text-ink-3 state-change hover:bg-subtle hover:text-cinnabar"
                  aria-label={`Remove ${item.key} from group`}
                >
                  <Trash2 size={11} />
                </button>
              </span>
            </div>
            {moving?.key === item.key && moving.entityType === item.entityType && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-hairline pt-1.5">
                <span className="font-mono text-[10px] text-ink-3">move to:</span>
                {others.map((target) => (
                  <button
                    key={target.id}
                    onClick={() => {
                      setMoving(null);
                      void moveGroupItem(group.id, item.entityType, item.key, target.id).then((res) => {
                        if (res.ok) toast(res.message, 'success');
                        else toast(res.error, 'error');
                      });
                    }}
                    className="rounded-chip border border-hairline px-1.5 py-0.5 text-[11px] text-ink-2 state-change hover:border-strong hover:text-ink"
                  >
                    {target.name}
                  </button>
                ))}
              </div>
            )}
          </li>
        ))}
      </ul>

      <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-hairline pt-2">
        <Button variant="subtle" size="xs" onClick={() => setAddOpen((a) => !a)} aria-expanded={addOpen}>
          + Add item
        </Button>
        <select
          aria-label="Group section"
          value={group.sectionId ?? ''}
          onChange={(e) => void moveSection(e.target.value || null)}
          className="h-6 rounded-card border border-hairline bg-surface px-1.5 text-[11px] text-ink focus:border-strong"
          title="Move this group to another section"
        >
          <option value="">no section</option>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        {confirmDelete ? (
          <span className="flex items-center gap-1.5">
            <span className="text-[11px] text-cinnabar">delete this group + its items?</span>
            <Button
              variant="danger"
              size="xs"
              onClick={() => {
                setConfirmDelete(false);
                void deleteGroup(group.id).then(() => toast(`Group “${group.name}” deleted.`, 'success'));
              }}
            >
              Delete
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setConfirmDelete(false)}>
              Keep
            </Button>
          </span>
        ) : (
          <Button variant="ghost" size="xs" onClick={() => setConfirmDelete(true)} className="ml-auto text-cinnabar" title="Delete this group (its items go with it)">
            <Trash2 size={11} /> Delete group
          </Button>
        )}
      </div>

      {addOpen && <AddItemForm groupId={group.id} onDone={() => setAddOpen(false)} />}
    </article>
  );
}

function AddItemForm({ groupId, onDone }: { groupId: string; onDone: () => void }) {
  const [entityType, setEntityType] = React.useState<VocabGroupItem['entityType']>('word');
  const [key, setKey] = React.useState('');
  const [note, setNote] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit() {
    if (!key.trim()) {
      setError('Enter a hanzi, word or structure first.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await addGroupItem(groupId, entityType, key, note);
      if (res.ok) {
        toast(res.message, 'success');
        setKey('');
        setNote('');
        onDone();
      } else {
        setError(res.error);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 flex flex-col gap-2 rounded-card border border-hairline bg-inspector p-2">
      <SectionLabel>Add item manually</SectionLabel>
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="inline-flex rounded-card border border-hairline bg-subtle p-0.5">
          {(['character', 'word', 'structure'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setEntityType(t)}
              className={cn(
                'rounded-[3px] px-2 py-0.5 text-[11px] font-medium state-change',
                entityType === t ? 'bg-surface text-ink border border-hairline' : 'text-ink-3 hover:text-ink-2',
              )}
            >
              {ENTITY_LABEL[t]}
            </button>
          ))}
        </div>
        <Input
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={entityType === 'structure' ? 'structure / pattern, e.g. 一边…一边…' : entityType === 'character' ? 'single hanzi' : 'word, e.g. 了解'}
          className="h-8 w-48 text-[12px] font-hanzi"
          aria-label="Item key"
        />
      </div>
      <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="personal memory note (optional)" className="h-8 text-[12px]" aria-label="Personal note" />
      {error && <p role="alert" className="text-[11px] text-cinnabar">{error}</p>}
      <div className="flex gap-1.5">
        <Button variant="primary" size="sm" disabled={busy} onClick={() => void submit()}>
          Add to group
        </Button>
        <Button variant="ghost" size="sm" onClick={onDone}>
          Close
        </Button>
      </div>
    </div>
  );
}

/** Re-exported for the overview board (item counts + accent chips). */
export function groupItemCount(group: VocabGroupRow): number {
  return group.items.length;
}
