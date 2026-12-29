'use client';

/**
 * Settings → Study — session cadence, lesson difficulty preference, FSRS
 * desired retention, theme pointer, onboarding reset. All writes go through
 * the Dexie-backed settings store (the difficulty preference lives in
 * db.meta — the AppSettings type is lead-owned and stays untouched).
 */
import * as React from 'react';
import { RotateCcw, Palette, Gauge } from 'lucide-react';
import { useSettings } from '@/lib/settings/store';
import { db } from '@/lib/db/db';
import { Button } from '@/components/ui/button';
import { Input, Segmented } from '@/components/ui/controls';
import { SettingsCard, FieldRow, MonoNote, FeedbackLine } from '@/components/settings/SettingsCard';
import {
  getPreferredDifficultyDefault,
  setPreferredDifficultyDefault,
  type DifficultyPreference,
} from '@/lib/lessons/difficulty';
import { LESSON_DIFFICULTIES, LESSON_DIFFICULTY_LABELS } from '@/lib/domain/types';

const SESSION_MIN = 6;
const SESSION_MAX = 40;
const RETENTION_MIN = 0.7;
const RETENTION_MAX = 0.95;

export function StudyTab() {
  const { settings, update } = useSettings();

  // ---- session length: draft + commit (clamped 6..40) ----
  const [sessionDraft, setSessionDraft] = React.useState<string | null>(null);
  const sessionValue = sessionDraft ?? String(settings?.sessionLength ?? 18);

  const commitSession = () => {
    const parsed = Number.parseInt(sessionValue, 10);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(SESSION_MAX, Math.max(SESSION_MIN, parsed));
      void update({ sessionLength: clamped });
    }
    setSessionDraft(null);
  };

  // ---- FSRS desired retention: slider + number, both clamped ----
  const [retentionDraft, setRetentionDraft] = React.useState<string | null>(null);
  const retentionValue = settings?.fspDesiredRetention ?? 0.9;
  // toFixed(2) keeps binary-float artifacts (0.8999999…) out of the inputs
  const retentionDisplay = retentionDraft ?? retentionValue.toFixed(2);

  const commitRetention = () => {
    const parsed = Number.parseFloat(retentionDisplay);
    if (Number.isFinite(parsed)) {
      const clamped = Math.min(RETENTION_MAX, Math.max(RETENTION_MIN, parsed));
      void update({ fspDesiredRetention: clamped });
    }
    setRetentionDraft(null);
  };

  // ---- WS5: new-lesson difficulty preference (db.meta, default 'auto') ----
  // 'auto' = the AI decides the tier per lesson; a fixed tier is surfaced to
  // the lesson-generation prompt builders (handoff — those are WS1's files).
  const [difficultyPref, setDifficultyPref] = React.useState<DifficultyPreference | null>(null);
  const [difficultyNote, setDifficultyNote] = React.useState<string | null>(null);
  const [difficultyError, setDifficultyError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let alive = true;
    getPreferredDifficultyDefault()
      .then((v) => {
        if (alive) setDifficultyPref(v);
      })
      .catch(() => {
        if (alive) setDifficultyPref('auto'); // honest fallback — Auto is the default
      });
    return () => {
      alive = false;
    };
  }, []);

  const changeDifficultyPref = async (v: DifficultyPreference) => {
    setDifficultyError(null);
    setDifficultyNote(null);
    try {
      await setPreferredDifficultyDefault(v);
      setDifficultyPref(v);
      setDifficultyNote(
        v === 'auto'
          ? 'The AI will pick the tier per lesson.'
          : `New-lesson generation will ask the AI for ${LESSON_DIFFICULTY_LABELS[v]} difficulty.`,
      );
    } catch (err) {
      setDifficultyError(err instanceof Error ? err.message : 'Failed to save the preference.');
    }
  };

  // ---- onboarding reset ----
  const [onboardingNote, setOnboardingNote] = React.useState<string | null>(null);
  const [onboardingError, setOnboardingError] = React.useState<string | null>(null);
  const resetOnboarding = async () => {
    setOnboardingError(null);
    // clear BOTH storage spots the marker could live in: db.meta key + the
    // persisted settings row (AppSettings.onboardingDismissed).
    try {
      await db.meta.delete('onboardingDismissed');
      await update({ onboardingDismissed: false });
      setOnboardingNote('Day-1 dismiss marker cleared — the onboarding card reappears on the Dashboard whenever your tracked library is empty.');
    } catch (err) {
      setOnboardingError(err instanceof Error ? err.message : 'Failed to reset the onboarding marker.');
    }
  };

  if (!settings) {
    return (
      <div className="space-y-4">
        <div className="skeleton h-40 rounded-card" />
        <div className="skeleton h-32 rounded-card" />
      </div>
    );
  }

  return (
    <div className="space-y-4 lg:space-y-6">
      <SettingsCard title="Study session" label="Cadence">
        <div className="space-y-4">
          <FieldRow
            label="Session length"
            hint="Minutes per study session before the runner suggests a break (6–40)."
            htmlFor="setting-session-length"
          >
            <div className="flex items-center gap-2">
              <Input
                id="setting-session-length"
                type="number"
                min={SESSION_MIN}
                max={SESSION_MAX}
                step={1}
                inputMode="numeric"
                className="w-24"
                value={sessionValue}
                onChange={(e) => setSessionDraft(e.target.value)}
                onBlur={commitSession}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitSession();
                }}
                aria-label="Session length in minutes"
              />
              <MonoNote>minutes · currently {settings.sessionLength} min</MonoNote>
            </div>
          </FieldRow>
        </div>
      </SettingsCard>

      <SettingsCard title="Lesson difficulty" label="Per lesson" badge={<Gauge size={14} className="text-ink-3" aria-hidden />}>
        <div className="space-y-3">
          <div className="min-w-0">
            <Segmented
              value={difficultyPref ?? 'auto'}
              onChange={(v) => void changeDifficultyPref(v)}
              size="sm"
              options={[
                { value: 'auto' as DifficultyPreference, label: 'Auto (AI Decides)', title: 'The AI picks the difficulty tier for each new lesson' },
                ...LESSON_DIFFICULTIES.map((tier) => ({
                  value: tier as DifficultyPreference,
                  label: LESSON_DIFFICULTY_LABELS[tier],
                  title: `Ask the AI for ${LESSON_DIFFICULTY_LABELS[tier]} difficulty on new lessons`,
                })),
              ]}
            />
          </div>
          <p className="text-sm leading-relaxed text-ink-2">
            Difficulty is chosen per lesson by the AI. Set a preference for new lessons, or adjust it any time inside the
            lesson.
          </p>
          {difficultyPref && difficultyPref !== 'auto' ? (
            <MonoNote>
              stored as <span className="text-ink-2">prefs:defaultLessonDifficulty</span> — new-lesson prompts surface the
              {` ${LESSON_DIFFICULTY_LABELS[difficultyPref]}`} tier; the live toggle inside each lesson always wins.
            </MonoNote>
          ) : null}
          {difficultyNote ? <FeedbackLine tone="ok">{difficultyNote}</FeedbackLine> : null}
          {difficultyError ? (
            <FeedbackLine tone="error">Could not save — {difficultyError}. Nothing was changed — try again.</FeedbackLine>
          ) : null}
        </div>
      </SettingsCard>

      <SettingsCard title="FSRS scheduler" label="Memory model">
        <div className="space-y-4">
          <FieldRow
            label="Desired retention"
            hint="Target probability of recalling a card when it comes due (0.70–0.95)."
            htmlFor="setting-retention"
          >
            <div className="space-y-2">
              <div className="flex items-center gap-3">
                <input
                  type="range"
                  min={RETENTION_MIN}
                  max={RETENTION_MAX}
                  step={0.01}
                  value={retentionValue}
                  onChange={(e) => void update({ fspDesiredRetention: Number.parseFloat(e.target.value) })}
                  className="h-1.5 w-full max-w-xs cursor-pointer appearance-none rounded-chip bg-subtle accent-jade"
                  aria-label="FSRS desired retention slider"
                />
                <Input
                  id="setting-retention"
                  type="number"
                  min={RETENTION_MIN}
                  max={RETENTION_MAX}
                  step={0.01}
                  className="w-24"
                  value={retentionDisplay}
                  onChange={(e) => setRetentionDraft(e.target.value)}
                  onBlur={commitRetention}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRetention();
                  }}
                  aria-label="FSRS desired retention value"
                />
              </div>
              <MonoNote>
                Higher retention costs exponentially more reviews — 0.85–0.92 is the efficient band. Stored as{' '}
                <span className="text-ink-2">fspDesiredRetention</span>.
              </MonoNote>
            </div>
          </FieldRow>
        </div>
      </SettingsCard>

      <SettingsCard title="Appearance" label="Theme & Skin">
        <div className="flex items-start gap-3">
          <Palette size={16} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
          <p className="text-sm leading-relaxed text-ink-2">
            Day 宣纸素笺 / Night 漆夜华灯 / System, the Sanctuary↔Classic design skin (设计), the 行图 Atlas ↔ 侧栏
            Sidebar navigation, and the micro-pinyin mode all live in the{' '}
            <span className="text-ink">Appearance 工坊 tab</span>. The quick theme toggle also stays in the top utility
            bar.
          </p>
        </div>
      </SettingsCard>

      <SettingsCard title="Onboarding" label="Day-1 card">
        <div className="space-y-3">
          <p className="text-sm leading-relaxed text-ink-2">
            Reset the Day-1 dismiss marker. The onboarding card (HSK baseline import + first passage) shows again on the
            Dashboard whenever your tracked library is empty. This never deletes learning data.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="subtle" size="sm" onClick={() => void resetOnboarding()}>
              <RotateCcw size={13} /> Reset onboarding marker
            </Button>
            {onboardingNote ? <FeedbackLine tone="ok">{onboardingNote}</FeedbackLine> : null}
            {onboardingError ? (
              <FeedbackLine tone="error">Reset failed — {onboardingError}. Nothing was changed — try again.</FeedbackLine>
            ) : null}
          </div>
        </div>
      </SettingsCard>
    </div>
  );
}
