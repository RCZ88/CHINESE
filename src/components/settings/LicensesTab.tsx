'use client';

/**
 * Settings → Licenses — the dataset license ledger. Runtime fetch of the raw
 * files is impossible (they are build-time inputs), so the table is hardcoded
 * to match DATA_SOURCES_AND_LICENSES.md exactly; live per-pack counts come
 * from the build manifest at /data/manifest.json.
 */
import * as React from 'react';
import { ExternalLink, Scale } from 'lucide-react';
import Link from 'next/link';
import { SettingsCard, MonoNote, StatusChip } from '@/components/settings/SettingsCard';

type LicenseRow = {
  dataset: string;
  role: string;
  license: string;
  licenseTone: 'jade' | 'ochre' | 'indigo' | 'neutral';
  notes: string;
};

const LICENSE_ROWS: LicenseRow[] = [
  {
    dataset: 'CC-CEDICT',
    role: 'Core bilingual lexicon — 121,863 headwords / 125,640 readings (hanzi, pinyin, definitions)',
    license: 'CC BY-SA 4.0',
    licenseTone: 'jade',
    notes: 'ShareAlike applies to redistributed derivatives; the derived pack ships under the same terms.',
  },
  {
    dataset: 'Make Me a Hanzi — graphics',
    role: 'Stroke SVG paths + medians for 9,574 characters (Tian-Zi-Ge rendering, quizzes)',
    license: 'Arphic Public License',
    licenseTone: 'indigo',
    notes: 'Font-derived glyph data; the Arphic notice must be preserved (full text: data-raw/mmah-license.txt).',
  },
  {
    dataset: 'Make Me a Hanzi — dictionary',
    role: 'Radical, decomposition and stroke counts for 11,730 characters',
    license: 'LGPL 3.0',
    licenseTone: 'indigo',
    notes: 'Character metadata dictionary.',
  },
  {
    dataset: 'HSK 3.0 / 2026 word lists',
    role: 'Curriculum bands, difficulty tagging, baseline import',
    license: 'CC BY 4.0',
    licenseTone: 'jade',
    notes: 'Official HSK vocabulary lists.',
  },
  {
    dataset: 'Jun Da character frequency list',
    role: 'Character frequency rank (9,900 chars) for search ranking',
    license: '© Jun Da, MTSU',
    licenseTone: 'ochre',
    notes: 'Free for educational/research use — cite Jun Da’s list when redistributing derived rankings.',
  },
  {
    dataset: 'SUBTLEX-CH',
    role: 'Word frequency per million (45,803 matched headwords)',
    license: 'Free for research use',
    licenseTone: 'ochre',
    notes: 'Cite: Cai, Q., & Brysbaert, M. (2010). SUBTLEX-CH. PLoS ONE, 5(6), e10729.',
  },
  {
    dataset: 'Tatoeba (cmn + eng)',
    role: 'Example sentences (65,472 pairs) indexed by 22,584 words/characters',
    license: 'CC BY 2.0 FR / CC0 mix',
    licenseTone: 'neutral',
    notes: 'Attribute Tatoeba.org contributors; sentences converted to simplified at build time.',
  },
  {
    dataset: 'hanzi_lookup (vendored WASM recognizer)',
    role: 'Primary handwriting recognizer — prebuilt Rust/WASM build of gugray/hanzi_lookup, loaded at runtime via Web Worker; the built-in geometric matcher is the fallback',
    license: 'GNU LGPL-3.0 (code) / Arphic (data)',
    licenseTone: 'indigo',
    notes: 'Unmodified, separately served assets (byte-identical to upstream commit 01f90c3); embedded stroke data derived from Make Me a Hanzi graphics.txt under the Arphic Public License. Upstream: github.com/gugray/hanzi_lookup. Full texts: public/vendor/hanzi-lookup/LICENSE and LICENSE-APL.',
  },
];

type ManifestPack = {
  file: string;
  license?: string;
  source?: string;
  sourceHash?: string;
  [k: string]: unknown;
};

export function LicensesTab() {
  const [manifest, setManifest] = React.useState<{ builtAt: string; packs: Record<string, ManifestPack> } | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    fetch('/data/manifest.json')
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json();
      })
      .then((j) => {
        if (!cancelled) setManifest(j as { builtAt: string; packs: Record<string, ManifestPack> });
      })
      .catch((e) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-4 lg:space-y-6">
      <SettingsCard title="Dataset licenses" label="Attribution ledger" badge={<StatusChip tone="jade">8 datasets</StatusChip>}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse text-left">
            <thead>
              <tr className="border-b border-strong">
                {['Dataset', 'Role in the app', 'License', 'Notes'].map((h) => (
                  <th key={h} className="seal-label px-2 py-2 text-ink-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {LICENSE_ROWS.map((row) => (
                <tr key={row.dataset} className="border-b border-hairline align-top">
                  <td className="px-2 py-2.5 text-[13px] font-semibold text-ink">{row.dataset}</td>
                  <td className="px-2 py-2.5 text-xs leading-relaxed text-ink-2">{row.role}</td>
                  <td className="px-2 py-2.5">
                    <span
                      className={`seal-label inline-flex items-center rounded-chip border px-1.5 py-0.5 font-mono ${
                        row.licenseTone === 'jade'
                          ? 'border-jade/40 bg-jade-soft text-jade'
                          : row.licenseTone === 'indigo'
                            ? 'border-indigo/40 bg-indigo-soft text-indigo'
                            : row.licenseTone === 'ochre'
                              ? 'border-ochre/40 bg-ochre-soft text-ochre'
                              : 'border-strong bg-subtle text-ink-2'
                      }`}
                    >
                      {row.license}
                    </span>
                  </td>
                  <td className="px-2 py-2.5 text-xs leading-relaxed text-ink-3">{row.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex items-start gap-2 text-xs text-ink-2">
          <Scale size={14} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <p>
            Full ledger — raw source file names, sha256 prefixes and the deterministic reproduction script — lives in{' '}
            <span className="font-mono text-[11px] text-ink">DATA_SOURCES_AND_LICENSES.md</span> in the repository.
            Attribution also appears inline in the app via provenance tags (CC-CEDICT, Tatoeba, MMA Hanzi).
          </p>
        </div>
      </SettingsCard>

      <SettingsCard
        title="Build manifest"
        label="/data/manifest.json"
        badge={<StatusChip tone={manifest ? 'jade' : 'ochre'}>{manifest ? 'Loaded' : error ? 'Unreachable' : 'Loading…'}</StatusChip>}
      >
        {manifest ? (
          <>
            <MonoNote>built at: {manifest.builtAt ? new Date(manifest.builtAt).toISOString().slice(0, 16).replace('T', ' ') : 'not recorded'}</MonoNote>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {Object.entries(manifest.packs).map(([name, pack]) => (
                <div key={name} className="rounded-card border border-hairline bg-inspector p-2.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-semibold text-ink">{name}</span>
                    <span className="font-mono text-[10px] text-ink-3">{pack.sourceHash}</span>
                  </div>
                  <MonoNote className="mt-1">{pack.file}</MonoNote>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {Object.entries(pack)
                      .filter((entry): entry is [string, number] => !['file', 'license', 'source', 'sourceHash'].includes(entry[0]) && typeof entry[1] === 'number')
                      .map(([k, v]) => (
                        <span key={k} className="rounded-chip border border-hairline bg-surface px-1.5 py-0.5 font-mono text-[10px] text-ink-2">
                          {k} {v.toLocaleString()}
                        </span>
                      ))}
                  </div>
                  <MonoNote className="mt-1.5">{pack.license}</MonoNote>
                </div>
              ))}
            </div>
          </>
        ) : error ? (
          <p className="text-xs leading-relaxed text-ochre" role="status">
            Could not fetch /data/manifest.json ({error}). Pack counts are unavailable right now — the license table
            above still stands.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton h-20 rounded-card" />
            ))}
          </div>
        )}
        <div className="mt-3">
          <Link href="/reader" className="inline-flex items-center gap-1.5 text-xs text-ink-2 underline-offset-2 hover:text-cinnabar hover:underline">
            <ExternalLink size={12} /> See provenance tags live in the Reader
          </Link>
        </div>
      </SettingsCard>
    </div>
  );
}
