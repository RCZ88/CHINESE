'use client';

/**
 * Recent activity ledger — last ~12 audit events (mono rows
 * "ts · category · detail") with a semantic dot per category.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import type { AuditEventRow } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

const CATEGORY_DOT: Record<AuditEventRow['category'], string> = {
  review: 'bg-cinnabar',
  'learner-state': 'bg-jade',
  import: 'bg-jade',
  'item-create': 'bg-ochre',
  lesson: 'bg-ochre',
  note: 'bg-ochre',
  settings: 'bg-ink-3',
  sync: 'bg-ink-3',
};

function fmtLedgerTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (sameDay) return hm;
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${hm}`;
}

export function ActivityLedger() {
  const events = useLiveQuery(() => db.auditEvents.orderBy('id').reverse().limit(12).toArray(), []);

  return (
    <section aria-label="Recent activity ledger" className="rounded-card border border-hairline bg-surface p-6">
      <header className="flex items-center justify-between gap-2 border-b border-hairline pb-2">
        <h2 className="seal-label text-ink-3">Recent activity</h2>
        <span className="font-mono text-[12px] text-ink-3">AUDIT LEDGER</span>
      </header>
      {events === undefined ? (
        <div className="mt-3 flex flex-col gap-2" aria-label="Loading activity">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton h-3.5" style={{ width: `${90 - i * 12}%` }} />
          ))}
        </div>
      ) : events.length === 0 ? (
        <p className="mt-3 font-mono text-[12px] text-ink-3">
          No activity yet — imports, state changes and review ratings land here.
        </p>
      ) : (
        <ul className="mt-1 max-h-72 overflow-y-auto" aria-label="Audit event rows">
          {events.map((e) => (
            <li
              key={e.id}
              className="flex items-center gap-2 border-b border-hairline py-1.5 last:border-b-0"
            >
              <span
                className={cn('h-1.5 w-1.5 shrink-0 rounded-full', CATEGORY_DOT[e.category] ?? 'bg-ink-3')}
                aria-hidden
              />
              <span className="shrink-0 font-mono text-[12px] text-ink-3 tabular-nums">
                {fmtLedgerTime(e.ts)}
              </span>
              <span className="shrink-0 font-mono text-[12px] uppercase text-ink-2">{e.category}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-ink-2" title={e.detail}>
                {e.detail}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
