'use client';

/**
 * Settings → Tutor Preferences (V4, Stream D) — the full TutorPreferences
 * editor. Every field steers how the AI tutor teaches: explanation language
 * mix, pinyin visibility, vocab density, exercise difficulty, example domain,
 * explanation depth, response length and preferred learning modalities.
 *
 * Reads via getSetting() (settings row key 'app'), saves the whole tutor
 * object via saveSetting({ tutor }) with honest inline feedback — busy state
 * on save, "Saved" on success, a cinnabar error line on failure. Styling
 * mirrors StudyTab (stone-paper cards, .micro-label section labels).
 */
import * as React from 'react';
import { Save, GraduationCap } from 'lucide-react';
import { getSetting, saveSetting } from '@/lib/db/db';
import type { TutorPreferences } from '@/lib/domain/types';
import { Button } from '@/components/ui/button';
import { Segmented, Toggle } from '@/components/ui/controls';
import { SettingsCard, FieldRow, MonoNote, FeedbackLine } from '@/components/settings/SettingsCard';

/** Sensible starting point shown before the learner ever saves anything. */
export const DEFAULT_TUTOR_PREFERENCES: TutorPreferences = {
  explanationLanguage: 'mixed',
  chineseToEnglishRatio: 0.5,
  pinyinVisibility: 'new-only',
  charBreakdown: true,
  newVocabDensity: 'medium',
  exerciseDifficulty: 'balanced',
  exampleDomain: 'everyday',
  explanationDepth: 'standard',
  pronunciationEmphasis: false,
  responseLength: 'medium',
  preferredModalities: ['reading'],
};

const MODALITY_OPTIONS = ['visual', 'auditory', 'reading', 'writing', 'kinesthetic'] as const;

function ratioLabel(ratio: number): string {
  const pct = Math.round(ratio * 100);
  if (pct <= 15) return 'English explanations dominate';
  if (pct <= 40) return 'Mostly English, Chinese mixed in';
  if (pct <= 60) return 'Balanced English / Chinese';
  if (pct <= 85) return 'Mostly Chinese, English for nuance';
  return 'Chinese explanations dominate';
}

export default function TutorPrefsTab() {
  // ---- load (getSetting, with honest load-error + retry) ----
  const [loaded, setLoaded] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [prefs, setPrefs] = React.useState<TutorPreferences | null>(null);
  const [snapshot, setSnapshot] = React.useState('');

  /** Read the settings row: the stored tutor object or the documented defaults. */
  const fetchPrefs = React.useCallback(async (): Promise<TutorPreferences | string> => {
    try {
      const settings = await getSetting();
      return settings.tutor ?? DEFAULT_TUTOR_PREFERENCES;
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  }, []);

  const applyLoaded = React.useCallback((next: TutorPreferences) => {
    setPrefs(next);
    setSnapshot(JSON.stringify(next));
    setLoaded(true);
    setLoadError(null);
  }, []);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await fetchPrefs();
      if (cancelled) return;
      if (typeof result === 'string') setLoadError(result);
      else applyLoaded(result);
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchPrefs, applyLoaded]);

  /** Retry from the load-error banner (user action, never an effect). */
  const retryLoad = async () => {
    setLoadError(null);
    const result = await fetchPrefs();
    if (typeof result === 'string') setLoadError(result);
    else applyLoaded(result);
  };

  // ---- save (busy state, inline "Saved" / error) ----
  const [busy, setBusy] = React.useState(false);
  const [savedNote, setSavedNote] = React.useState<string | null>(null);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const dirty = prefs !== null && JSON.stringify(prefs) !== snapshot;

  const save = async () => {
    if (!prefs || busy || !dirty) return;
    setBusy(true);
    setSavedNote(null);
    setSaveError(null);
    try {
      await saveSetting({ tutor: prefs });
      setSnapshot(JSON.stringify(prefs));
      setSavedNote(`Saved — the tutor carries these preferences in every request packet.`);
    } catch (err) {
      setSaveError(
        `Save failed — ${err instanceof Error ? err.message : String(err)}. Nothing was changed — try again.`,
      );
    } finally {
      setBusy(false);
    }
  };

  const patch = <K extends keyof TutorPreferences>(key: K, value: TutorPreferences[K]) => {
    setPrefs((p) => (p ? { ...p, [key]: value } : p));
    setSavedNote(null);
    setSaveError(null);
  };

  const toggleModality = (m: string) => {
    if (!prefs) return;
    const has = prefs.preferredModalities.includes(m);
    patch(
      'preferredModalities',
      has ? prefs.preferredModalities.filter((x) => x !== m) : [...prefs.preferredModalities, m],
    );
  };

  if (loadError) {
    return (
      <SettingsCard title="Tutor preferences" label="Teaching style">
        <div className="space-y-3">
          <FeedbackLine tone="error">Could not read the local settings row — {loadError}.</FeedbackLine>
          <Button variant="subtle" size="sm" onClick={() => void retryLoad()}>
            Try again
          </Button>
        </div>
      </SettingsCard>
    );
  }

  if (!loaded || !prefs) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-40 rounded-card" />
        <div className="skeleton h-32 rounded-card" />
      </div>
    );
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* ---------------- explanation style ---------------- */}
      <SettingsCard title="Explanation style" label="Language & display">
        <div className="space-y-4">
          <FieldRow
            label="Explanation language"
            hint="The language the tutor explains new material in."
          >
            <div className="space-y-2" role="group" aria-label="Explanation language">
              <Segmented<'en' | 'zh' | 'mixed'>
                value={prefs.explanationLanguage}
                options={[
                  { value: 'en', label: 'English' },
                  { value: 'zh', label: '中文' },
                  { value: 'mixed', label: 'Mixed' },
                ]}
                onChange={(v) => patch('explanationLanguage', v)}
              />
              <MonoNote>stored as explanationLanguage</MonoNote>
            </div>
          </FieldRow>

          <FieldRow
            label="Chinese ↔ English ratio"
            hint="How much of each explanation is Chinese rather than English."
            htmlFor="tutor-ratio"
          >
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <input
                  id="tutor-ratio"
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={prefs.chineseToEnglishRatio}
                  onChange={(e) => patch('chineseToEnglishRatio', Number.parseFloat(e.target.value))}
                  className="h-1.5 w-full max-w-xs cursor-pointer appearance-none rounded-chip bg-subtle accent-jade"
                  aria-label="Chinese to English explanation ratio"
                />
                <span className="w-12 shrink-0 font-mono text-[12px] text-ink-2" aria-live="polite">
                  {Math.round(prefs.chineseToEnglishRatio * 100)}%
                </span>
              </div>
              <MonoNote>{ratioLabel(prefs.chineseToEnglishRatio)}</MonoNote>
            </div>
          </FieldRow>

          <FieldRow
            label="Pinyin visibility"
            hint="When pinyin appears alongside Chinese text."
          >
            <div className="space-y-2" role="group" aria-label="Pinyin visibility">
              <Segmented<'always' | 'new-only' | 'hover' | 'never'>
                value={prefs.pinyinVisibility}
                options={[
                  { value: 'always', label: 'Always' },
                  { value: 'new-only', label: 'New only' },
                  { value: 'hover', label: 'Hover' },
                  { value: 'never', label: 'Never' },
                ]}
                onChange={(v) => patch('pinyinVisibility', v)}
              />
              <MonoNote>stored as pinyinVisibility</MonoNote>
            </div>
          </FieldRow>

          <FieldRow
            label="Character breakdowns"
            hint="Show component breakdowns of new characters by default."
          >
            <Toggle
              checked={prefs.charBreakdown}
              onChange={(v) => patch('charBreakdown', v)}
              label={prefs.charBreakdown ? 'Show by default' : 'Hidden unless requested'}
              id="tutor-char-breakdown"
            />
          </FieldRow>
        </div>
      </SettingsCard>

      {/* ---------------- lesson generation ---------------- */}
      <SettingsCard title="Lesson generation" label="Difficulty & pace">
        <div className="space-y-4">
          <FieldRow label="New vocabulary density" hint="How many new words per lesson feels right.">
            <Segmented<'low' | 'medium' | 'high'>
              value={prefs.newVocabDensity}
              options={[
                { value: 'low', label: 'Low' },
                { value: 'medium', label: 'Medium' },
                { value: 'high', label: 'High' },
              ]}
              onChange={(v) => patch('newVocabDensity', v)}
            />
          </FieldRow>

          <FieldRow label="Exercise difficulty" hint="How hard generated exercises should push.">
            <Segmented<'gentle' | 'balanced' | 'challenging'>
              value={prefs.exerciseDifficulty}
              options={[
                { value: 'gentle', label: 'Gentle' },
                { value: 'balanced', label: 'Balanced' },
                { value: 'challenging', label: 'Challenging' },
              ]}
              onChange={(v) => patch('exerciseDifficulty', v)}
            />
          </FieldRow>

          <FieldRow label="Example domain" hint="Where examples are drawn from.">
            <Segmented<'everyday' | 'technical' | 'mixed'>
              value={prefs.exampleDomain}
              options={[
                { value: 'everyday', label: 'Everyday' },
                { value: 'technical', label: 'Technical' },
                { value: 'mixed', label: 'Mixed' },
              ]}
              onChange={(v) => patch('exampleDomain', v)}
            />
          </FieldRow>

          <FieldRow label="Explanation depth" hint="How deeply each concept is unpacked.">
            <Segmented<'concise' | 'standard' | 'deep'>
              value={prefs.explanationDepth}
              options={[
                { value: 'concise', label: 'Concise' },
                { value: 'standard', label: 'Standard' },
                { value: 'deep', label: 'Deep' },
              ]}
              onChange={(v) => patch('explanationDepth', v)}
            />
          </FieldRow>
        </div>
      </SettingsCard>

      {/* ---------------- interaction ---------------- */}
      <SettingsCard title="Interaction" label="Responses & practice">
        <div className="space-y-4">
          <FieldRow label="Pronunciation emphasis" hint="Coach tones and pronunciation alongside vocabulary.">
            <Toggle
              checked={prefs.pronunciationEmphasis}
              onChange={(v) => patch('pronunciationEmphasis', v)}
              label={prefs.pronunciationEmphasis ? 'Emphasize pronunciation' : 'Standard emphasis'}
              id="tutor-pronunciation"
            />
          </FieldRow>

          <FieldRow label="Response length" hint="How long tutor answers should run.">
            <Segmented<'short' | 'medium' | 'long'>
              value={prefs.responseLength}
              options={[
                { value: 'short', label: 'Short' },
                { value: 'medium', label: 'Medium' },
                { value: 'long', label: 'Long' },
              ]}
              onChange={(v) => patch('responseLength', v)}
            />
          </FieldRow>

          <FieldRow
            label="Preferred modalities"
            hint="How you learn best — the tutor leans on these formats."
          >
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Preferred learning modalities">
              {MODALITY_OPTIONS.map((m) => {
                const active = prefs.preferredModalities.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => toggleModality(m)}
                    aria-pressed={active}
                    className={`sheet-tactile rounded-chip border px-2.5 py-1 font-mono text-[11px] transition-colors duration-100 ${
                      active
                        ? 'border-jade/50 bg-jade-soft text-jade'
                        : 'border-hairline bg-surface text-ink-3 hover:text-ink-2'
                    }`}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          </FieldRow>
        </div>
      </SettingsCard>

      {/* ---------------- save ---------------- */}
      <SettingsCard title="Save preferences" label="Local only">
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-ink-2">
            Preferences are stored locally on the settings row (key{' '}
            <span className="font-mono text-[12px]">app.tutor</span>) and embedded in every tutor
            context packet — no telemetry, no upload.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" size="sm" onClick={() => void save()} disabled={busy || !dirty}>
              <Save size={13} /> {busy ? 'Saving…' : 'Save preferences'}
            </Button>
            {prefs.explanationLanguage === 'mixed' && Math.abs(prefs.chineseToEnglishRatio - 0.5) < 0.01 ? (
              <MonoNote>
                <GraduationCap size={11} className="mr-1 inline align-[-2px]" aria-hidden />
                defaults shown — adjust and save to make them yours
              </MonoNote>
            ) : null}
            {savedNote ? <FeedbackLine tone="ok">{savedNote}</FeedbackLine> : null}
            {saveError ? <FeedbackLine tone="error">{saveError}</FeedbackLine> : null}
          </div>
          {!dirty && snapshot === JSON.stringify(DEFAULT_TUTOR_PREFERENCES) ? (
            <MonoNote>defaults active — not yet saved to the settings row</MonoNote>
          ) : null}
        </div>
      </SettingsCard>
    </div>
  );
}
