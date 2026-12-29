'use client';

/**
 * SavedFromLessons — the "Saved From Lessons" tab of the /notes study hub.
 *
 * Two real backlink surfaces:
 *  1. vocab-group items saved via SaveToNotesPopover with a sourceLessonId —
 *     grouped by lesson, each linking to /learn/<id> (the lesson runner).
 *  2. lessons generated from a group/note through the AI Copilot / AI Bridge
 *     exchange — the origin meta (`noteLesson:group:<id>` /
 *     `noteLesson:note:<id>`) written at import time links them back.
 */
import * as React from 'react';
import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpenCheck, GraduationCap } from 'lucide-react';
import { db } from '@/lib/db/db';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { SectionLabel } from '@/components/ui/controls';
import { cn, fmtDate } from '@/lib/utils';
import { loadNoteLessonOrigins } from '@/lib/notes/ai';
import { accentChip } from './GroupsBoard';
import type { LessonRow, VocabGroupItem, VocabGroupRow } from '@/lib/domain/types';

export function SavedFromLessons({ query }: { query: string }) {
  const groups = useLiveQuery(() => db.vocabGroups.toArray(), [], [] as VocabGroupRow[]);
  const lessons = useLiveQuery(() => db.lessons.toArray(), [], [] as LessonRow[]);
  const origins = useLiveQuery(() => loadNoteLessonOrigins(), [], [] as Awaited<ReturnType<typeof loadNoteLessonOrigins>>);

  const q = query.trim().toLowerCase();

  // 1 — group items carrying a sourceLessonId backlink
  const byLesson = React.useMemo(() => {
    const m = new Map<string, { group: VocabGroupRow; items: VocabGroupItem[] }[]>();
    for (const g of groups ?? []) {
      for (const item of g.items) {
        if (!item.sourceLessonId) continue;
        if (q && !item.key.toLowerCase().includes(q) && !g.name.toLowerCase().includes(q)) continue;
        const arr = m.get(item.sourceLessonId) ?? [];
        const existing = arr.find((e) => e.group.id === g.id);
        if (existing) existing.items.push(item);
        else arr.push({ group: g, items: [item] });
        m.set(item.sourceLessonId, arr);
      }
    }
    return m;
  }, [groups, q]);

  // 2 — lessons generated from groups/notes (origin meta)
  const generated = React.useMemo(() => {
    const out: { lesson: LessonRow; fromLabel: string }[] = [];
    for (const origin of origins ?? []) {
      const source =
        origin.kind === 'group'
          ? (groups ?? []).find((g) => g.id === origin.sourceId)?.name
          : `note`;
      if (q && !(source ?? '').toLowerCase().includes(q)) continue;
      for (const lessonId of origin.lessonIds) {
        const lesson = (lessons ?? []).find((l) => l.id === lessonId);
        if (lesson) out.push({ lesson, fromLabel: origin.kind === 'group' ? `group “${source ?? origin.sourceId}”` : 'a note' });
      }
    }
    return out.sort((a, b) => b.lesson.createdAt - a.lesson.createdAt);
  }, [origins, lessons, groups, q]);

  const hasBacklinks = byLesson.size > 0;
  const hasGenerated = generated.length > 0;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <SectionLabel>Saved from lessons</SectionLabel>
        <h2 className="text-[15px] font-semibold text-ink">
          Lesson backlinks{' '}
          <span className="font-mono text-xs font-normal text-ink-3">
            {[...byLesson.values()].flat().reduce((n, e) => n + e.items.length, 0)} saved items · {generated.length} generated lesson{generated.length === 1 ? '' : 's'}
          </span>
        </h2>
      </div>

      {!hasBacklinks && !hasGenerated ? (
        <EmptyStateCard title="Nothing saved from a lesson yet">
          <p>
            Lesson surfaces carry a <strong>Save to Notes</strong> pin (SaveToNotesPopover) — saving a word, structure or
            example from a lesson stores it here with a backlink to that lesson. Lessons generated from your notes
            material through the AI Copilot / AI Bridge also file the result here.
          </p>
        </EmptyStateCard>
      ) : (
        <>
          {hasBacklinks && (
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline gap-2">
                <BookOpenCheck size={14} className="text-indigo" />
                <h3 className="text-[14px] font-semibold text-ink">Items saved from lessons</h3>
              </div>
              <ul className="flex flex-col gap-2">
                {[...byLesson.entries()].map(([lessonId, entries]) => {
                  const lesson = (lessons ?? []).find((l) => l.id === lessonId);
                  return (
                    <li key={lessonId} className="rounded-card border border-hairline bg-surface">
                      <div className="flex items-center justify-between gap-2 border-b border-hairline px-3 py-2">
                        <Link
                          href={`/learn/${encodeURIComponent(lessonId)}`}
                          className="min-w-0 truncate text-[13px] font-semibold text-ink underline decoration-hairline underline-offset-2 state-change hover:decoration-strong"
                          title="Open the lesson this was saved from"
                        >
                          {lesson?.title ?? lessonId}
                        </Link>
                        <span className="shrink-0 font-mono text-[10px] text-ink-3">
                          {entries.reduce((n, e) => n + e.items.length, 0)} items
                        </span>
                      </div>
                      <ul className="flex flex-col gap-1.5 p-2">
                        {entries.map((entry) => (
                          <li key={entry.group.id} className="flex flex-wrap items-center gap-1.5">
                            <span className={cn('rounded-chip border px-1.5 py-px font-mono text-[10px]', accentChip(entry.group.colorAccent))} title={`Group: ${entry.group.name}`}>
                              {entry.group.name}
                            </span>
                            {entry.items.map((item) => (
                              <span key={`${item.entityType}:${item.key}`} className="font-hanzi text-[15px] text-ink" title={item.personalNote ?? item.key}>
                                {item.key}
                              </span>
                            ))}
                          </li>
                        ))}
                      </ul>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {hasGenerated && (
            <div className="flex flex-col gap-2">
              <div className="flex items-baseline gap-2">
                <GraduationCap size={14} className="text-jade" />
                <h3 className="text-[14px] font-semibold text-ink">AI lessons generated from your notes material</h3>
              </div>
              <ul className="divide-y divide-hairline rounded-card border border-hairline bg-surface">
                {generated.map(({ lesson, fromLabel }) => (
                  <li key={lesson.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                    <Link
                      href={`/learn/${encodeURIComponent(lesson.id)}`}
                      className="min-w-0 truncate text-[13px] font-medium text-ink underline decoration-hairline underline-offset-2 state-change hover:decoration-strong"
                    >
                      {lesson.title}
                    </Link>
                    <span className="font-mono text-[10px] text-ink-3">
                      from {fromLabel} · {lesson.targetVocab.length} targets · {fmtDate(lesson.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
