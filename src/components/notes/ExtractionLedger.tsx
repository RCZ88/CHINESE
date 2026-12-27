'use client';

/**
 * PANE 2 "Extraction ledger" — deterministic candidates extracted from the
 * selected document, with provenance, confidence, per-row Confirm/Dismiss,
 * and the mandatory batch-confirm for deterministic hits (confidence >= 0.9).
 * Manual candidates are never batch-confirmed — one by one, honestly.
 *
 * Textbook mode: when the selected document is an indexed textbook, its
 * lesson structure is detected once (detectTextbookChapters) and the cross-
 * app reference rows are persisted in db.meta `textbookChapters:<docId>`;
 * ledger rows that also appear in the book get an ochre TEXTBOOK chip with
 * lesson + page. Confirmations always go through the learner-model lib
 * (recordSighting) — imports only ever mark Encountered.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpenCheck, Check, Loader2, ShieldCheck, X } from 'lucide-react';
import { db, setMeta } from '@/lib/db/db';
import { recordSighting } from '@/lib/learner/model';
import { logEvents } from '@/lib/events/events';
import type { DocumentRow, ExtractionRow, TextbookChapter, TextbookReferenceRow } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { SectionLabel, Segmented } from '@/components/ui/controls';
import { ConfidenceBadge, SealBadge } from '@/components/ui/SealBadge';
import { EmptyStateCard } from '@/components/ui/StateCards';
import { cn } from '@/lib/utils';
import { isBatchEligible, runExtraction } from './extraction';
import { detectTextbookChapters, isTextbookDocument, refsFromChapters, textbookStructureKey } from './textbookDetect';
import { toast } from './toast';

type LedgerFilter = 'all' | 'pending' | 'confirmed' | 'dismissed';

const VISIBLE_CAP = 250;

const SECTION_LABEL: Record<TextbookChapter['sectionType'], string> = {
  lesson: 'lesson',
  vocab: 'vocab',
  grammar: 'grammar',
  text: 'text',
  exercise: 'exercise',
};

export function ExtractionLedger({ document }: { document: DocumentRow | null }) {
  const [filter, setFilter] = React.useState<LedgerFilter>('all');
  const [extracting, setExtracting] = React.useState(false);
  const ranFor = React.useRef<Set<string>>(new Set());
  const [busy, setBusy] = React.useState(false);

  const isTextbook = isTextbookDocument(document);

  const rows = useLiveQuery(
    () => (document ? db.extractions.where('documentId').equals(document.id).toArray() : Promise.resolve([] as ExtractionRow[])),
    [document?.id],
    [] as ExtractionRow[],
  );

  // Textbook structure (chapters + refs) persisted in db.meta — live once written.
  const structure = useLiveQuery(
    async (): Promise<{ chapters?: TextbookChapter[]; refs?: TextbookReferenceRow[] } | undefined> => {
      if (!isTextbook || !document) return undefined;
      const row = await db.meta.get(textbookStructureKey(document.id));
      const value = row?.value as { chapters?: TextbookChapter[]; refs?: TextbookReferenceRow[] } | undefined;
      return value && Array.isArray(value.chapters) && Array.isArray(value.refs) ? value : undefined;
    },
    [isTextbook, document?.id],
    undefined,
  );
  const textbookRefs: TextbookReferenceRow[] = React.useMemo(() => structure?.refs ?? [], [structure]);
  const textbookChapters: TextbookChapter[] = structure?.chapters ?? [];
  const refByValue = React.useMemo(() => {
    const m = new Map<string, TextbookReferenceRow>();
    for (const r of textbookRefs) if (!m.has(r.value)) m.set(r.value, r);
    return m;
  }, [textbookRefs]);

  // Run extraction once per document (idempotent — rows persist in db.extractions),
  // plus textbook structure detection for textbook docs (idempotent via meta key).
  // All setState calls live in async callbacks, never synchronously in the effect.
  React.useEffect(() => {
    if (!document || rows === undefined) return;
    if ((rows.length > 0 && !(isTextbook && !structure)) || ranFor.current.has(document.id)) return;
    ranFor.current.add(document.id);
    let cancelled = false;
    const run = async () => {
      setExtracting(true);
      try {
        if (rows.length === 0) {
          const res = await runExtraction(document);
          if (res.created && res.rows.length > 0) {
            toast(`Extracted ${res.rows.length} candidate words from "${document.title}".`, 'success');
          }
        }
        if (isTextbook && !structure) {
          const chapters = await detectTextbookChapters(document.content);
          const refs = refsFromChapters(document.id, document.title, chapters);
          await setMeta(textbookStructureKey(document.id), { chapters, refs });
          toast(
            chapters.length > 0
              ? `Textbook structure detected: ${chapters.length} sections · ${refs.length} word references (pages preserved).`
              : 'No lesson headings (第N课 / Lesson N / 第N章) detected in this textbook — extraction still ran on the full text.',
            chapters.length > 0 ? 'success' : 'info',
          );
        }
      } catch (err) {
        if (!cancelled) toast(err instanceof Error ? err.message : 'Extraction failed.', 'error');
      } finally {
        if (!cancelled) setExtracting(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [document, rows, isTextbook, structure]);

  if (!document) {
    return (
      <section aria-label="Extraction ledger" className="flex min-h-0 flex-col gap-3 border-b border-hairline bg-canvas p-4 lg:border-b-0 lg:border-r">
        <SectionLabel>Extraction ledger</SectionLabel>
        <EmptyStateCard title="No document selected">
          Select a source on the left — HANZI LAB segments it locally and lists every dictionary-verifiable word as a candidate.
        </EmptyStateCard>
      </section>
    );
  }

  const pending = rows?.filter((r) => r.state === 'extracted') ?? [];
  const confirmed = rows?.filter((r) => r.state === 'confirmed') ?? [];
  const dismissed = rows?.filter((r) => r.state === 'dismissed') ?? [];
  const batchEligible = pending.filter(isBatchEligible);

  const filtered =
    filter === 'all'
      ? (rows ?? [])
      : filter === 'pending'
        ? pending
        : filter === 'confirmed'
          ? confirmed
          : dismissed;

  async function confirmRow(row: ExtractionRow): Promise<string> {
    // learner-model lib path: sightings cap at Encountered, are evented + audited.
    const item = await recordSighting('word', row.value, { kind: 'note', ref: row.documentId, at: Date.now() });
    await logEvents({
      type: 'NoteEntityConfirmed',
      extractionId: row.id,
      value: row.value,
      provenance: row.provenance,
    });
    await db.extractions.update(row.id, { confirmed: true, state: 'confirmed', linkedItemId: item.id });
    return item.id;
  }

  async function onConfirm(row: ExtractionRow) {
    setBusy(true);
    try {
      await confirmRow(row);
      toast(`Confirmed "${row.value}" as Encountered (audited).`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Confirmation failed.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function onDismiss(row: ExtractionRow) {
    try {
      await db.extractions.update(row.id, { state: 'dismissed', confirmed: false });
    } catch (err) {
      // the row stays listed (its state never changed) — dismissing again retries
      toast(err instanceof Error ? err.message : 'Dismiss failed.', 'error');
    }
  }

  async function onBatchConfirm() {
    if (!batchEligible.length) return;
    setBusy(true);
    let count = 0;
    let failed = 0;
    try {
      for (const row of batchEligible) {
        try {
          await confirmRow(row);
          count++;
        } catch {
          failed++; // per-row resilience: one bad row never aborts the batch
        }
      }
      if (count > 0) {
        toast(`Batch confirmed ${count} deterministic word${count === 1 ? '' : 's'} as Encountered — each logged and audited.`, 'success');
      }
      if (failed > 0) {
        toast(`${failed} row${failed === 1 ? '' : 's'} could not be confirmed — check the audit log.`, 'error');
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Extraction ledger" className="flex min-h-0 flex-col gap-3 border-b border-hairline bg-canvas p-4 lg:border-b-0 lg:border-r">
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="min-w-0">
            <SectionLabel>Extraction ledger {isTextbook ? '· textbook mode' : ''}</SectionLabel>
            <h2 className="truncate text-[15px] font-semibold text-ink" title={document.title}>
              {document.title}
            </h2>
          </div>
          <span className="font-mono text-[11px] text-ink-3">
            {pending.length} pending · {confirmed.length} confirmed · {dismissed.length} dismissed
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="primary" size="sm" disabled={busy || batchEligible.length === 0} onClick={onBatchConfirm}>
            {busy ? <Loader2 size={13} className="animate-spin" /> : <ShieldCheck size={13} />}
            Batch confirm {batchEligible.length} deterministic as Encountered
          </Button>
        </div>
        <p className="text-[11px] leading-relaxed text-ink-3">
          Batch covers <span className="font-mono">deterministic</span> dictionary hits with confidence ≥ 0.9 only. AI-suggested /
          manual items stay one-by-one.
        </p>
        <Segmented<LedgerFilter>
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: `All ${rows?.length ?? 0}` },
            { value: 'pending', label: `Pending ${pending.length}` },
            { value: 'confirmed', label: `Confirmed ${confirmed.length}` },
            { value: 'dismissed', label: `Dismissed ${dismissed.length}` },
          ]}
        />
      </header>

      {isTextbook && (
        <TextbookStructureSummary chapters={textbookChapters} refsCount={textbookRefs.length} extracting={extracting} />
      )}

      {extracting ? (
        <div className="flex items-center gap-2 rounded-card border border-hairline bg-surface p-4 text-xs text-ink-2">
          <Loader2 size={14} className="animate-spin" /> Segmenting and matching against the local dictionary…
        </div>
      ) : filtered.length === 0 ? (
        <EmptyStateCard title={rows?.length ? 'Nothing in this filter' : 'No candidates extracted'}>
          {rows?.length
            ? 'Switch the filter above to see other ledger rows.'
            : 'No dictionary-trackable Chinese text was found in this source. PDFs without a text layer need the OCR pipeline.'}
        </EmptyStateCard>
      ) : (
        <ul className="flex max-h-[min(60vh,32rem)] flex-col gap-2 overflow-y-auto pr-0.5 lg:max-h-none">
          {filtered.slice(0, VISIBLE_CAP).map((row) => (
            <LedgerRow key={row.id} row={row} busy={busy} textbookRef={refByValue.get(row.value)} onConfirm={onConfirm} onDismiss={onDismiss} />
          ))}
          {filtered.length > VISIBLE_CAP && (
            <li className="py-1 text-center font-mono text-[11px] text-ink-3">
              showing first {VISIBLE_CAP} of {filtered.length}
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

function TextbookStructureSummary({
  chapters,
  refsCount,
  extracting,
}: {
  chapters: TextbookChapter[];
  refsCount: number;
  extracting: boolean;
}) {
  if (extracting && chapters.length === 0) {
    return (
      <div className="rounded-card border border-hairline bg-surface p-3 text-xs text-ink-2">
        Detecting lesson structure (第N课 / Lesson N / 第N章, 生词 / 课文 / 练习 sections, page markers)…
      </div>
    );
  }
  return (
    <div className="rounded-card border border-hairline bg-surface p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <BookOpenCheck size={13} className="text-ochre" />
          <span className="text-[13px] font-semibold text-ink">Textbook structure</span>
        </div>
        <span className="font-mono text-[11px] text-ink-3">
          {chapters.length} sections · {refsCount} word refs
        </span>
      </div>
      {chapters.length === 0 ? (
        <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
          No lesson headings detected — word extraction still ran on the full document body.
        </p>
      ) : (
        <details className="mt-1.5">
          <summary className="cursor-pointer font-mono text-[11px] text-ink-3 hover:text-ink-2">
            show detected sections (lesson · section · page · items)
          </summary>
          <ul className="mt-1.5 max-h-56 overflow-y-auto pr-1">
            {chapters.map((ch, i) => (
              <li key={`${ch.chapterNumber}-${ch.sectionType}-${i}`} className="flex items-baseline gap-2 py-0.5 font-mono text-[11px]">
                <span className="shrink-0 tabular-nums text-ink-2">L{ch.chapterNumber}</span>
                <span className="min-w-0 flex-1 truncate text-ink-3" title={ch.snippet}>
                  {SECTION_LABEL[ch.sectionType]} · p.{ch.pageNumber} · {ch.items.length} items · {ch.chapterTitle}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function LedgerRow({
  row,
  busy,
  textbookRef,
  onConfirm,
  onDismiss,
}: {
  row: ExtractionRow;
  busy: boolean;
  textbookRef?: TextbookReferenceRow;
  onConfirm: (row: ExtractionRow) => void;
  onDismiss: (row: ExtractionRow) => void;
}) {
  return (
    <li
      className={cn(
        'flex flex-col gap-1.5 rounded-card border border-hairline bg-surface p-3 state-change',
        row.state === 'confirmed' && 'border-jade/40 bg-jade-soft/40',
        row.state === 'dismissed' && 'opacity-60',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="font-hanzi text-[18px] font-medium leading-snug text-ink">{row.value}</span>
          <span className="font-mono text-[11px] text-ink-2">{row.pinyin ?? '—'}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {textbookRef && (
            <SealBadge tone="ochre" mono title={`${textbookRef.bookTitle} — ${textbookRef.chapterTitle} (p.${textbookRef.pageNumber})`}>
              TEXTBOOK · L{textbookRef.chapterNumber} · p.{textbookRef.pageNumber}
            </SealBadge>
          )}
          <SealBadge tone={row.provenance === 'deterministic' ? 'jade' : 'indigo'} mono>
            {row.provenance === 'deterministic' ? 'DETERMINISTIC' : 'MANUAL'}
          </SealBadge>
          <ConfidenceBadge confidence={row.confidence} />
        </div>
      </div>
      <p className="truncate text-xs text-ink-2" title={row.meaning}>
        {row.meaning}
      </p>
      <div className="flex items-center gap-2 border-t border-hairline pt-2">
        {row.state === 'confirmed' ? (
          <span className="inline-flex items-center gap-1 font-mono text-[11px] text-jade">
            <Check size={12} /> confirmed · encountered
          </span>
        ) : row.state === 'dismissed' ? (
          <span className="font-mono text-[11px] text-ink-3">dismissed</span>
        ) : (
          <>
            <Button variant="primary" size="xs" disabled={busy} onClick={() => onConfirm(row)}>
              Confirm as Encountered
            </Button>
            <Button variant="ghost" size="xs" disabled={busy} onClick={() => onDismiss(row)}>
              <X size={11} /> Dismiss
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
