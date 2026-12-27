'use client';

/**
 * CertificateStudio — share card composer (Stream F, expansion §3.2).
 *
 * Three card types: the Exam certificate (certificateFromRun over the
 * completed run + its verification hash), Module Mastery (curriculum modules
 * from db.meta + verified-word counts) and Weekly Effectiveness
 * (effectivenessSnapshot(30)). Live canvas preview via renderCard, high-res
 * PNG export, clipboard image copy (guarded honestly). Branding is always
 * honest: a self-proctored practice assessment, never an official Hanban/CTI
 * credential.
 */
import * as React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, Copy, Loader2 } from 'lucide-react';
import { db } from '@/lib/db/db';
import { CARD_SIZES, certificateFromRun, downloadCardPng, renderCard } from '@/lib/certs/renderer';
import type { CardAspect, CertificateData, PrivacyToggles } from '@/lib/certs/renderer';
import { effectivenessSnapshot } from '@/lib/analytics/effectiveness';
import { Button } from '@/components/ui/button';
import { Input, Segmented, SectionLabel, Toggle } from '@/components/ui/controls';
import { listCurriculumModules } from './blueprint';
import { examToast } from './toast';
import type { ExamRunRow } from '@/lib/domain/types';
import { cn } from '@/lib/utils';

type CardKind = 'exam' | 'module' | 'stats';

async function sha256Canonical(obj: unknown): Promise<string> {
  const canonical = JSON.stringify(obj);
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function CertificateStudio({ run }: { run: ExamRunRow }) {
  const [kind, setKind] = React.useState<CardKind>('exam');
  const [aspect, setAspect] = React.useState<CardAspect>('landscape');
  const [showName, setShowName] = React.useState(false);
  const [showBreakdown, setShowBreakdown] = React.useState(true);
  const [showHash, setShowHash] = React.useState(true);
  const [name, setName] = React.useState('');
  const [moduleIdx, setModuleIdx] = React.useState(0);
  const [cert, setCert] = React.useState<CertificateData | null>(null);
  const [rendering, setRendering] = React.useState(false);
  const previewRef = React.useRef<HTMLDivElement | null>(null);

  // Weekly effectiveness inputs (live): snapshot + per-dimension accuracy + mastered count
  const stats = useLiveQuery(
    async () => {
      const [snap, attempts, items] = await Promise.all([
        effectivenessSnapshot(30),
        db.attempts.toArray(),
        db.learnerItems.toArray(),
      ]);
      const cutoff = Date.now() - 30 * 86400000;
      const byDim = new Map<string, { c: number; n: number }>();
      for (const a of attempts) {
        if (a.ts < cutoff) continue;
        const cur = byDim.get(a.dimension) ?? { c: 0, n: 0 };
        cur.n += 1;
        if (a.correct) cur.c += 1;
        byDim.set(a.dimension, cur);
      }
      const dims = [...byDim.entries()]
        .filter(([, v]) => v.n >= 3)
        .sort((a, b) => b[1].n - a[1].n)
        .slice(0, 5)
        .map(([d, v]) => ({ label: d, pct: Math.round((v.c / v.n) * 100) }));
      const mastered = items.filter((i) => i.dimensions.overall?.state === 'mastered').length;
      const hasData = snap.activeMinutes30 >= 5 || attempts.length > 0;
      return { snap, dims, mastered, hasData };
    },
    [],
    null,
  );

  // module mastery inputs (live): verified words per module + latest checkpoint score
  const moduleData = useLiveQuery(
    async () => {
      const mods = await listCurriculumModules();
      if (!mods) return null;
      const checkpointRuns = (await db.examRuns.toArray())
        .filter((r) => r.blueprint === 'module-checkpoint' && r.status === 'completed' && r.score !== undefined && r.of)
        .sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0));
      const latestPct = checkpointRuns[0] ? Math.round(((checkpointRuns[0].score ?? 0) / Math.max(1, checkpointRuns[0].of ?? 1)) * 100) : null;
      const items = await db.learnerItems.where('type').equals('word').toArray();
      const stateByKey = new Map(items.map((i) => [i.key, i.dimensions.overall?.state ?? 'unseen']));
      const perModule = mods.map((m) => {
        const words = [...new Set(m.lessons.flatMap((l) => l.words))];
        const verified = words.filter((w) => stateByKey.get(w) === 'mastered').length;
        const grammar = m.lessons.reduce((a, l) => a + l.grammar.length, 0);
        return { module: m, words: words.length, verified, grammar };
      });
      return { perModule, latestPct };
    },
    [],
    null,
  );

  const moduleOptions = moduleData?.perModule ?? null;
  const safeModuleIdx = moduleOptions ? Math.min(moduleIdx, Math.max(0, moduleOptions.length - 1)) : 0;

  // availability notes
  const moduleAvailable = (moduleOptions?.length ?? 0) > 0;
  const statsAvailable = stats?.hasData ?? false;

  // ----- build CertificateData + render live preview ------------------------
  React.useEffect(() => {
    let alive = true;
    let canvasEl: HTMLCanvasElement | null = null;
    (async () => {
      setRendering(true);
      const privacy: PrivacyToggles = { showName, showBreakdown, showHash };
      const candidateName = showName && name.trim() ? name.trim().slice(0, 40) : undefined;
      let data: CertificateData | null = null;
      try {
        if (kind === 'exam') {
          const hash = run.verificationHash ?? '';
          if (!hash) return;
          data = certificateFromRun(run, hash);
        } else if (kind === 'module' && moduleOptions) {
          const entry = moduleOptions[safeModuleIdx];
          if (!entry) return;
          const checkpointPct = moduleData?.latestPct ?? 0;
          const hash = await sha256Canonical({
            kind: 'module',
            moduleId: entry.module.id,
            title: entry.module.title,
            verified: entry.verified,
            words: entry.words,
            grammar: entry.grammar,
            checkpointPct,
          });
          data = {
            kind: 'module',
            title: `Module Mastery — ${entry.module.title}`.slice(0, 60),
            subtitle: 'Curriculum module · verified evidence from local records · HANZI LAB',
            candidateName,
            module: { words: entry.verified, grammar: entry.grammar, checkpointPct },
            date: new Date().toISOString().slice(0, 10),
            verificationHash: hash,
            integrityBadge: `Self-Proctored · ${entry.verified} of ${entry.words} module words verified · not an official credential`,
          };
        } else if (kind === 'stats' && stats) {
          const hash = await sha256Canonical({ kind: 'stats', activeMinutes30: Math.round(stats.snap.activeMinutes30), mastered: stats.mastered, weightedAccuracy: stats.snap.weightedAccuracy, dims: stats.dims });
          data = {
            kind: 'stats',
            title: 'Weekly Effectiveness',
            subtitle: '30-day learning effectiveness snapshot · HANZI LAB',
            candidateName,
            stats: {
              activeHours: stats.snap.activeMinutes30 / 60,
              mastered: stats.mastered,
              dimensions: stats.dims.map((d) => ({ label: d.label, pct: d.pct })),
              retentionPct: Math.round(stats.snap.weightedAccuracy * 100),
              windowDays: 30,
            },
            date: new Date().toISOString().slice(0, 10),
            verificationHash: hash,
            integrityBadge: 'Self-Proctored · derived from local study records · 30-day window · not a credential',
          };
        }
      } catch {
        data = null;
      }
      if (!alive || !data) {
        setCert(null);
        if (previewRef.current) previewRef.current.replaceChildren();
        return;
      }
      const canvas = await renderCard(data, { aspect, privacy });
      if (!alive) return;
      canvas.style.maxWidth = '100%';
      canvas.style.maxHeight = '520px';
      canvas.style.width = 'auto';
      canvas.style.height = 'auto';
      canvas.style.display = 'block';
      canvas.style.margin = '0 auto';
      canvasEl = canvas;
      if (previewRef.current) previewRef.current.replaceChildren(canvas);
      setCert({ ...data, candidateName });
    })().finally(() => {
      if (alive) setRendering(false);
    });
    return () => {
      alive = false;
      void canvasEl;
    };
  }, [kind, aspect, showName, showBreakdown, showHash, name, safeModuleIdx, run, moduleOptions, moduleData, stats]);

  const privacy: PrivacyToggles = { showName, showBreakdown, showHash };
  const aspectClass = aspect === 'landscape' ? 'aspect-video' : 'aspect-[4/5]';

  async function exportPng() {
    if (!cert) return;
    const filename = `hanzi-lab-${cert.kind}-${cert.verificationHash.slice(0, 8)}`;
    await downloadCardPng(cert, filename, { aspect, privacy });
    examToast(`Exported ${filename}.png (${CARD_SIZES[aspect].w}×${CARD_SIZES[aspect].h}).`, 'success');
  }

  async function copyImage() {
    if (!cert) return;
    try {
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('clipboard image API unsupported in this browser');
      }
      const canvas = await renderCard(cert, { aspect, privacy });
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), 'image/png'));
      if (!blob) throw new Error('PNG encoding failed');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      examToast('Card image copied to the clipboard.', 'success');
    } catch (e) {
      examToast(`Clipboard image copy failed (${e instanceof Error ? e.message : 'unknown'}) — use Export High-Res PNG instead.`, 'error');
    }
  }

  return (
    <section className="mt-4 rounded-card border border-hairline bg-surface p-4 sm:p-6" aria-label="Certificate and share studio">
      <SectionLabel>Certificate &amp; share studio</SectionLabel>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-[16px] font-semibold text-ink">HANZI LAB Self-Proctored Proficiency Assessment</h3>
        <span className="text-[11px] text-ink-3">not an official Hanban / CTI credential</span>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2">
          <span className="seal-label text-ink-3">Card type</span>
          <Segmented<CardKind>
            size="sm"
            value={kind}
            onChange={(v) => {
              if (v === 'module' && !moduleAvailable) {
                examToast('No curriculum modules in db.meta yet — generate them through the AI Bridge first.', 'error');
                return;
              }
              if (v === 'stats' && !statsAvailable) {
                examToast('No study history in the 30-day window yet — nothing to certify honestly.', 'error');
                return;
              }
              setKind(v);
            }}
            options={[
              { value: 'exam', label: 'Exam Certificate' },
              { value: 'module', label: 'Module Mastery' },
              { value: 'stats', label: 'Weekly Effectiveness' },
            ]}
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="seal-label text-ink-3">Aspect</span>
          <Segmented<CardAspect>
            size="sm"
            value={aspect}
            onChange={setAspect}
            options={[
              { value: 'landscape', label: '16:9 Landscape' },
              { value: 'portrait', label: '4:5 Portrait' },
            ]}
          />
        </div>
      </div>

      {(kind === 'module' || kind === 'stats') && (
        <div className="mt-2 text-[11px] text-ink-3">
          {kind === 'module'
            ? moduleAvailable
              ? 'module card: verified words from db.meta curriculumModules × learner masteries · checkpoint score from your latest completed module exam'
              : 'no curriculum modules exist yet — the card type stays on Exam Certificate (honest)'
            : statsAvailable
              ? 'stats card: effectivenessSnapshot(30) + per-dimension attempt accuracy from db.attempts'
              : 'no 30-day study history yet — the card type stays on Exam Certificate (honest)'}
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Toggle id="cert-name" checked={showName} onChange={setShowName} label="Show learner name" />
        {showName && (
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="learner name (kept local)" className="w-48" maxLength={40} aria-label="Learner name" />
        )}
        <Toggle id="cert-breakdown" checked={showBreakdown} onChange={setShowBreakdown} label="Show section breakdown" />
        <Toggle id="cert-hash" checked={showHash} onChange={setShowHash} label="Show verification hash" />
      </div>

      {kind === 'module' && moduleOptions && moduleOptions.length > 1 && (
        <div className="mt-3 flex items-center gap-2">
          <span className="seal-label text-ink-3">Module</span>
          <select
            value={safeModuleIdx}
            onChange={(e) => setModuleIdx(Number(e.target.value))}
            className="h-8 max-w-[280px] rounded-card border border-hairline bg-surface px-2 text-[13px] text-ink focus:border-strong focus:outline-none"
            aria-label="Curriculum module"
          >
            {moduleOptions.map((m, i) => (
              <option key={m.module.id} value={i}>
                {m.module.title} ({m.verified}/{m.words} verified)
              </option>
            ))}
          </select>
        </div>
      )}

      <div className={cn('mt-4 rounded-card border border-hairline bg-inspector p-3', aspectClass)}>
        <div ref={previewRef} className="flex items-center justify-center" aria-label="Live card preview" />
        {rendering && (
          <div className="flex items-center justify-center gap-2 py-6 text-[12px] text-ink-3">
            <Loader2 size={13} className="animate-spin" /> rendering card…
          </div>
        )}
        {!cert && !rendering && (
          <div className="py-6 text-center text-[12px] text-ink-3">no card data — this card type has nothing honest to show yet</div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="primary" size="sm" onClick={() => void exportPng()} disabled={!cert}>
          <Download size={13} /> Export High-Res PNG
        </Button>
        <Button variant="outline" size="sm" onClick={() => void copyImage()} disabled={!cert}>
          <Copy size={13} /> Copy Image
        </Button>
        <span className="text-[11px] text-ink-3">
          {CARD_SIZES[aspect].w}×{CARD_SIZES[aspect].h} · rendered locally from the run record · privacy toggles apply live
        </span>
      </div>
    </section>
  );
}
