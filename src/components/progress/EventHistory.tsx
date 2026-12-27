'use client';

/**
 * EventHistory — auditable timeline: latest 100 audit events (mono rows with
 * category dots) plus the raw append-only event-log stats and the first ~30
 * raw events, collapsed as <details> JSON for full inspectability.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import { eventLogStats, listEvents } from '@/lib/events/events';
import type { AuditEventRow } from '@/lib/domain/types';
import { SectionLabel } from '@/components/ui/controls';
import { fmtDateTime } from '@/lib/utils';

const CATEGORY_DOT: Record<AuditEventRow['category'], string> = {
  'learner-state': 'bg-jade',
  review: 'bg-ochre',
  'item-create': 'bg-indigo',
  lesson: 'bg-indigo',
  note: 'bg-jade',
  import: 'bg-ochre',
  settings: 'bg-ink-3',
  sync: 'bg-ink-3',
};

export function EventHistory() {
  const audit = useLiveQuery(() => db.auditEvents.orderBy('id').reverse().limit(100).toArray(), [], [] as AuditEventRow[]);
  const stats = useLiveQuery(() => eventLogStats(), [], { events: 0 } as { events: number; oldest?: number; newest?: number });
  const rawEvents = useLiveQuery(() => listEvents({ limit: 30 }), [], []);

  return (
    <section aria-label="Event history" className="rounded-card border border-hairline bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline px-4 py-3">
        <div>
          <SectionLabel>Event history · auditable</SectionLabel>
          <h3 className="text-[14px] font-semibold text-ink">Audit timeline (latest {audit?.length ?? 0})</h3>
        </div>
        <span className="font-mono text-[11px] text-ink-3">
          raw event log: {stats?.events ?? 0} events
          {stats?.oldest ? ` · oldest ${fmtDateTime(stats.oldest)}` : ''}
          {stats?.newest ? ` · newest ${fmtDateTime(stats.newest)}` : ''}
        </span>
      </div>

      {audit && audit.length > 0 ? (
        <ul className="max-h-96 divide-y divide-hairline overflow-y-auto">
          {audit.map((row) => (
            <li key={row.id} className="flex items-start gap-2 px-4 py-1.5 font-mono text-[11px] leading-relaxed">
              <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${CATEGORY_DOT[row.category] ?? 'bg-ink-3'}`} aria-hidden />
              <span className="shrink-0 tabular-nums text-ink-3">{fmtDateTime(row.ts)}</span>
              <span className="shrink-0 uppercase tracking-wide text-ink-3">{row.category}</span>
              <span className="min-w-0 break-words text-ink-2">{row.detail}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-4 py-3 text-xs text-ink-3">
          No audit entries yet — every state transition, import, review and override lands here automatically.
        </p>
      )}

      {rawEvents && rawEvents.length > 0 && (
        <div className="border-t border-hairline px-4 py-3">
          <SectionLabel className="mb-1.5">Raw event log — first {rawEvents.length} (append-only)</SectionLabel>
          <ul className="flex flex-col gap-1">
            {rawEvents.map((e) => (
              <li key={e.id}>
                <details className="group">
                  <summary className="cursor-pointer font-mono text-[11px] text-ink-3 hover:text-ink-2">
                    raw event · {e.type} · {fmtDateTime(e.ts)}
                  </summary>
                  <pre className="mt-1 overflow-x-auto rounded-card border border-hairline bg-subtle p-2 font-mono text-[10px] leading-relaxed text-ink-2">
                    {JSON.stringify(e, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
