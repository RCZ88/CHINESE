'use client';

/**
 * HISTORY tab — the context event log: db.events rows of type ContextImported
 * / ContextExported with mono timestamps and the honest counts each action
 * recorded. Live query — nothing cached or faked.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '@/lib/db/db';
import type { EventRow } from '@/lib/domain/types';
import { SectionLabel } from '@/components/ui/controls';
import { SealBadge } from '@/components/ui/SealBadge';
import { StatChip } from '@/components/learn/toast';
import { fmtDateTime } from '@/lib/utils';
import { IMPORT_FORMAT_LABELS } from '@/lib/context/import';

const IMPORTED_LABELS: Record<string, string> = {
  'context-pack': 'Learner context pack',
  'app-backup': 'App backup data',
  'ai-text': 'AI tutoring report',
  unknown: 'Unrecognized input',
};

function importSourceLabel(source: string): string {
  return IMPORTED_LABELS[source] ?? IMPORT_FORMAT_LABELS[source as keyof typeof IMPORT_FORMAT_LABELS] ?? source;
}

export function HistoryTab() {
  const rows = useLiveQuery(
    async () => {
      const recent = await db.events.orderBy('id').reverse().limit(500).toArray();
      return recent.filter((e) => e.type === 'ContextImported' || e.type === 'ContextExported');
    },
    [],
    [] as EventRow[],
  );

  const imports = rows.filter((r) => r.type === 'ContextImported').length;
  const exports = rows.filter((r) => r.type === 'ContextExported').length;

  return (
    <section className="rounded-card border border-hairline bg-surface">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-hairline px-4 py-3">
        <div>
          <SectionLabel>Context ledger · append-only</SectionLabel>
          <h3 className="text-[14px] font-semibold text-ink">Imports &amp; exports (latest {rows.length})</h3>
        </div>
        <div className="flex gap-2">
          <StatChip label="imports" value={imports} tone="ochre" />
          <StatChip label="exports" value={exports} tone="jade" />
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="px-4 py-6 text-xs leading-relaxed text-ink-3">
          No context imports or exports recorded yet. Every pack download, AI-context copy, and confirmed import lands
          here with its exact counts — the same ledger the audit trail mirrors.
        </p>
      ) : (
        <ul className="max-h-[28rem] divide-y divide-hairline overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 font-mono text-[11px] leading-relaxed">
              <span className="shrink-0 tabular-nums text-ink-3">{fmtDateTime(r.ts)}</span>
              {r.type === 'ContextImported' ? (
                <>
                  <SealBadge tone="ochre" mono>import</SealBadge>
                  <span className="text-ink-2">{r.label}</span>
                  <span className="text-ink-3">{importSourceLabel(r.source)}</span>
                  <span className="ml-auto flex flex-wrap gap-1">
                    <span className="rounded-chip border border-hairline bg-subtle px-1 text-ink-2">+{r.added} add</span>
                    <span className="rounded-chip border border-hairline bg-subtle px-1 text-ink-2">~{r.updated} upd</span>
                    <span className="rounded-chip border border-hairline bg-subtle px-1 text-ink-2">={r.unchanged} same</span>
                    {r.unresolved ? <span className="rounded-chip border border-ochre/40 bg-ochre-soft px-1 text-ochre">{r.unresolved} unres</span> : null}
                    {r.conflicts ? <span className="rounded-chip border border-cinnabar/40 bg-cinnabar-soft px-1 text-cinnabar">{r.conflicts} confl</span> : null}
                  </span>
                </>
              ) : r.type === 'ContextExported' ? (
                <>
                  <SealBadge tone="jade" mono>export</SealBadge>
                  <span className="text-ink-2">scope {r.scope}</span>
                  <span className="ml-auto rounded-chip border border-hairline bg-subtle px-1 text-ink-2">{r.items} items</span>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
