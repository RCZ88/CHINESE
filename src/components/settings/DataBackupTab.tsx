'use client';

/**
 * Settings → Data & Backup — data pack stats + re-index, full-archive
 * export/import (REPLACE semantics with an explicit confirm), and the HSK
 * track default. Everything operates on the local IndexedDB; no server calls.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Upload, RefreshCw, TriangleAlert, FileJson } from 'lucide-react';
import { db, getMeta } from '@/lib/db/db';
import { dataPackStats, resetDataPacks, ensureDataPacks } from '@/lib/data/ingest';
import type { IngestProgress } from '@/lib/data/ingest';
import type { HskTrack } from '@/lib/domain/types';
import { HSK_TRACK_LABELS, SYLLABUS_CUMULATIVE } from '@/lib/hsk/tracks';
import { Button } from '@/components/ui/button';
import { Segmented } from '@/components/ui/controls';
import { SettingsCard, MonoNote, StatCell, FeedbackLine } from '@/components/settings/SettingsCard';

/** Every table serialized into a full backup (and wiped on import-replace). */
const BACKUP_TABLES = [
  'settings',
  'learnerItems',
  'reviewCards',
  'reviewLogs',
  'attempts',
  'auditEvents',
  'events',
  'lessons',
  'lessonProgress',
  'passages',
  'notes',
  'documents',
  'extractions',
  'examRuns',
  'stagedChangesets',
  'aiActions',
  // knowledge layer (db v7)
  'noteSections',
  'vocabGroups',
  'aiEnrichments',
  'passageAnalyses',
  // lesson network graph + AI orchestration (db v8/v9)
  'curriculumNodes',
  'lessonRelations',
  'aiChatSessions',
  'exclusionConfig',
  // user-authored study assets that predate the v10 pack (completeness fix)
  'curriculumChapters',
  'lessonGenHistory',
  'hwCorrections',
  'speakingExercises',
  // V5 relay loop + v5.5 handwriting scoring (db v10)
  'aiRelaySessions',
  'hwAttempts',
] as const;
type BackupTable = (typeof BACKUP_TABLES)[number];
type BackupPayload = Partial<Record<BackupTable, unknown[]>>;

function formatBytes(n: number): string {
  if (n < 1024) return `${n} bytes`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB (${n.toLocaleString()} bytes)`;
  return `${(n / 1024 / 1024).toFixed(2)} MB (${n.toLocaleString()} bytes)`;
}

function stamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

export function DataBackupTab() {
  // ---- pack stats (live) ----
  const stats = useLiveQuery(() => dataPackStats(), []);

  // ---- re-index ----
  const [reindexProgress, setReindexProgress] = React.useState<IngestProgress | null>(null);
  const [reindexing, setReindexing] = React.useState(false);
  const [reindexNote, setReindexNote] = React.useState<string | null>(null);
  const reindex = async () => {
    if (reindexing) return;
    setReindexing(true);
    setReindexNote(null);
    setReindexProgress({ phase: 'downloading', pack: '-', pct: 0, detail: 'Clearing local packs…' });
    try {
      await resetDataPacks();
      const result = await ensureDataPacks((p) => setReindexProgress(p), { force: true });
      setReindexNote(`Rebuilt local index — ${result.dictionaryWords.toLocaleString()} dictionary words ready.`);
    } catch (e) {
      setReindexProgress(null);
      setReindexNote(`Re-index failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setReindexing(false);
    }
  };

  // ---- export ----
  const [lastExport, setLastExport] = React.useState<number | null>(null);
  const [exportNote, setExportNote] = React.useState<string | null>(null);
  const exportAll = async () => {
    const payload: BackupPayload = {};
    for (const t of BACKUP_TABLES) {
      payload[t] = await db.table(t).toArray();
    }
    const json = JSON.stringify(payload);
    const blob = new Blob([json], { type: 'application/json' });
    setLastExport(blob.size);
    setExportNote(`hanzi-lab-backup-${stamp()}.json downloaded.`);
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = `hanzi-lab-backup-${stamp()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
  };

  // ---- import (REPLACE with confirm) ----
  const fileRef = React.useRef<HTMLInputElement | null>(null);
  const [pending, setPending] = React.useState<{ payload: BackupPayload; bytes: number; counts: { table: BackupTable; rows: number }[] } | null>(null);
  const [importNote, setImportNote] = React.useState<string | null>(null);
  const [importing, setImporting] = React.useState(false);

  const onFileChosen = (file: File | undefined) => {
    setImportNote(null);
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as Record<string, unknown>;
        const payload: BackupPayload = {};
        const counts: { table: BackupTable; rows: number }[] = [];
        let any = false;
        for (const t of BACKUP_TABLES) {
          if (Array.isArray(parsed[t])) {
            payload[t] = parsed[t] as unknown[];
            counts.push({ table: t, rows: payload[t]!.length });
            any = true;
          }
        }
        if (!any) {
          setImportNote('No recognizable HANZI LAB tables in that file — import aborted.');
          return;
        }
        setPending({ payload, bytes: file.size, counts });
      } catch (e) {
        setImportNote(`That file is not valid JSON — import aborted (${e instanceof Error ? e.message : String(e)}).`);
      }
    };
    reader.onerror = () => setImportNote('Could not read the selected file.');
    reader.readAsText(file);
  };

  const runImport = async (payload: BackupPayload) => {
    if (importing) return;
    setImporting(true);
    setImportNote('Replacing local data…');
    try {
      await Promise.all(BACKUP_TABLES.map((t) => db.table(t).clear()));
      for (const t of BACKUP_TABLES) {
        const rows = payload[t];
        if (rows && rows.length) await db.table(t).bulkPut(rows);
      }
      setImportNote('Import complete — reloading…');
      setTimeout(() => window.location.reload(), 400);
    } catch (e) {
      setImporting(false);
      setImportNote(`Import failed mid-way — data may be partially replaced: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // ---- HSK track default ----
  const hskTrack = useLiveQuery(() => getMeta<HskTrack>('hskTrack'), [], undefined);
  const effectiveTrack: HskTrack = hskTrack ?? '3';
  const setTrack = async (t: HskTrack) => {
    await db.meta.put({ key: 'hskTrack', value: t });
  };

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* ---------------- data packs ---------------- */}
      <SettingsCard
        title="Local data packs"
        label="IndexedDB"
        badge={<StatusChipPacks stats={stats ?? null} />}
      >
        {stats == null ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="skeleton h-14 rounded-chip" aria-label="Loading pack counts" />
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <StatCell label="Dictionary words" value={stats.dictionaryWords.toLocaleString()} />
              <StatCell label="Characters (graphics)" value={stats.characters.toLocaleString()} />
              <StatCell label="Character metadata" value={stats.characterMeta.toLocaleString()} />
              <StatCell label="HSK words" value={stats.hskWords.toLocaleString()} />
              <StatCell label="Tatoeba examples" value={stats.examples.toLocaleString()} />
              <StatCell label="HSK track rows" value={stats.hskTracks.toLocaleString()} />
            </div>
            <MonoNote className="mt-2">
              built: {stats.builtAt ? new Date(stats.builtAt).toISOString().slice(0, 16).replace('T', ' ') : 'not recorded'}
            </MonoNote>
          </>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button variant="subtle" size="sm" onClick={() => void reindex()} disabled={reindexing}>
            <RefreshCw size={13} className={reindexing ? 'animate-spin' : undefined} />
            {reindexing ? 'Re-indexing…' : 'Re-index packs'}
          </Button>
          {reindexNote ? <FeedbackLine tone={reindexNote.startsWith('Rebuilt') || reindexNote.includes('complete') ? 'ok' : 'error'}>{reindexNote}</FeedbackLine> : null}
        </div>
        {reindexProgress ? (
          <div className="mt-3">
            <MonoNote>
              {reindexProgress.phase} · {reindexProgress.pack} · {Math.round(reindexProgress.pct * 100)}% · {reindexProgress.detail}
            </MonoNote>
            <div className="mt-1 h-1 w-full max-w-sm overflow-hidden rounded-chip bg-subtle" role="progressbar" aria-valuenow={Math.round(reindexProgress.pct * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div className="h-full bg-jade state-change" style={{ width: `${Math.round(reindexProgress.pct * 100)}%` }} />
            </div>
          </div>
        ) : null}
      </SettingsCard>

      {/* ---------------- export / import ---------------- */}
      <SettingsCard title="Full archive export & import" label="Sovereignty">
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-ink-2">
            Export serializes every table — settings, learner items, FSRS cards and logs, attempts, audit + event logs,
            lessons, passages, notes, extractions, exam runs, and the AI bridge queues — into one JSON file you own.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" size="sm" onClick={() => void exportAll()}>
              <Download size={13} /> Export everything
            </Button>
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <Upload size={13} /> Choose backup file
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                onFileChosen(e.target.files?.[0]);
                e.target.value = '';
              }}
              aria-label="Backup JSON file"
            />
          </div>
          <div className="flex flex-col gap-1">
            {lastExport !== null ? <MonoNote>last export: {formatBytes(lastExport)}</MonoNote> : null}
            {exportNote ? <FeedbackLine tone="ok">{exportNote}</FeedbackLine> : null}
            {importNote && !pending ? <FeedbackLine tone={importNote.startsWith('Import complete') || importNote.startsWith('Replacing') ? 'info' : 'error'}>{importNote}</FeedbackLine> : null}
          </div>

          {pending ? (
            <div className="rounded-card border border-cinnabar/50 bg-cinnabar-soft p-3" role="alertdialog" aria-label="Confirm import replace">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-cinnabar">
                <TriangleAlert size={14} aria-hidden /> REPLACE — this wipes ALL local data
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-ink-2">
                Import does not merge: every table listed below is cleared, then filled with this file&apos;s contents.
                Your current learner model, reviews and logs in this browser are discarded. File size:{' '}
                <span className="font-mono">{formatBytes(pending.bytes)}</span>
              </p>
              <div className="mt-2 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                {pending.counts
                  .filter((c) => c.rows > 0)
                  .map((c) => (
                    <div key={c.table} className="rounded-chip border border-hairline bg-surface px-2 py-1 font-mono text-[11px] text-ink-2">
                      {c.table}: {c.rows.toLocaleString()}
                    </div>
                  ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="danger" size="sm" onClick={() => void runImport(pending.payload)} disabled={importing}>
                  <FileJson size={13} /> {importing ? 'Replacing…' : 'Replace everything'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setPending(null)} disabled={importing}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </SettingsCard>

      {/* ---------------- HSK track default ---------------- */}
      <SettingsCard title="HSK track default" label="Syllabus anchor">
        <div className="space-y-2">
          <Segmented<HskTrack>
            value={effectiveTrack}
            options={[
              { value: '2', label: 'HSK 2.0' },
              { value: '3', label: 'HSK 3.0' },
              { value: '26', label: 'HSK 2026' },
            ]}
            onChange={(t) => void setTrack(t)}
          />
          <MonoNote>
            {HSK_TRACK_LABELS[effectiveTrack]} · levels 1–{SYLLABUS_CUMULATIVE[effectiveTrack].length} · cumulative
            ceiling {SYLLABUS_CUMULATIVE[effectiveTrack][SYLLABUS_CUMULATIVE[effectiveTrack].length - 1].toLocaleString()}{' '}
            words{hskTrack ? '' : ' (not set yet — HSK 3.0 shown as default)'}
          </MonoNote>
          <p className="text-xs leading-relaxed text-ink-3">
            Anchors readiness targets, curriculum grouping, and exam blueprints to one syllabus. Stored locally under the{' '}
            <span className="font-mono">hskTrack</span> meta key.
          </p>
        </div>
      </SettingsCard>
    </div>
  );
}

function StatusChipPacks({ stats }: { stats: Awaited<ReturnType<typeof dataPackStats>> }) {
  const ready = stats !== null;
  return (
    <span
      className={`seal-label inline-flex items-center rounded-chip border px-1.5 py-0.5 font-mono ${
        ready ? 'border-jade/40 bg-jade-soft text-jade' : 'border-ochre/40 bg-ochre-soft text-ochre'
      }`}
    >
      {ready ? 'Indexed locally' : 'Not indexed'}
    </span>
  );
}
