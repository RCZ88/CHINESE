'use client';

/**
 * Guide — the interactive tutorial: every feature, how to use it, and what to do
 * when something breaks.
 *
 * Structure per section: what it is (one line) · step-by-step how-to · pro tips ·
 * link to open it. Plus a LIVE diagnostics panel (checks your browser's TTS
 * voices, ASR support, mic permission, server AI key — with concrete fixes for
 * each failure) and the global keyboard shortcut table.
 */
import * as React from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { SectionLabel } from '@/components/ui/controls';
import { waitForVoices, pickChineseVoice, chineseVoiceInstallHint } from '@/components/ui/SpeakerButton';
import { asrBrowserSupport, micPermissionState } from '@/lib/speech/asr';
import { serverProviders } from '@/lib/providers/registry';
import {
  LayoutGrid,
  BookMarked,
  BookOpenText,
  NotebookText,
  DatabaseZap,
  PenLine,
  Speech,
  FileCheck2,
  TrendingUp,
  Settings2,
  ScanText,
  ArrowRight,
  Check,
  X,
  Loader2,
  BookOpen,
  Sparkles,
} from 'lucide-react';

type Section = {
  id: string;
  title: string;
  icon: React.ComponentType<{ size?: number | string; className?: string }>;
  href: string;
  hrefLabel: string;
  what: string;
  steps: string[];
  tips?: string[];
};

const SECTIONS: Section[] = [
  {
    id: 'dashboard',
    title: 'Dashboard',
    icon: LayoutGrid,
    href: '/',
    hrefLabel: 'Open Dashboard',
    what: 'Your daily cockpit: what to do next, due-review counts and the live activity ledger.',
    steps: [
      'Start with the Next Action card — it points at the single most useful thing (due review, next lesson, a weak spot).',
      'The Due strip shows review cards across tracks; click any chip to jump straight in.',
      'The Activity ledger records every attempt locally — audit what you did any day.',
      'First time here? The Day-1 onboarding ingests the CC-CEDICT + example packs in the background (a few seconds) — search unlocks automatically.',
    ],
    tips: ['Everything on this app is stored in YOUR browser (IndexedDB) — nothing is uploaded unless you configure a key.'],
  },
  {
    id: 'review',
    title: 'Review (FSRS)',
    icon: BookMarked,
    href: '/review',
    hrefLabel: 'Start a review session',
    what: 'Spaced-repetition practice with real exercise types (recognition, pinyin recall, cloze, writing, meaning recall).',
    steps: [
      'Click Start session — cards are scheduled by the FSRS algorithm across separate dimensions (recognition, production, tones…).',
      'Answer each exercise; the rating you give at the end schedules the next repetition.',
      'Writing exercises open the Tian-Zi-Ge canvas; your drawn strokes are checked, not just multiple choice.',
      'The session summary shows exactly what improved.',
    ],
    tips: ['Reviews drive the learner model that AI lesson generation uses — do them before generating lessons.'],
  },
  {
    id: 'learn',
    title: 'Learn — Lesson Studio',
    icon: BookOpenText,
    href: '/learn',
    hrefLabel: 'Open Lesson Studio',
    what: 'Five ways to build lessons: offline curriculum, AI studio (fully customizable), manual import, writing clinic, and Context Chat.',
    steps: [
      'Offline Curriculum: deterministic lessons built from the local HSK syllabus — works with zero keys.',
      'AI Lesson Studio: set level, focus, structures, vocabulary, lesson DEPTH (compact/standard/deep) and exercise count — then either copy the complete prompt to any free AI chat (Step 1 → paste the reply in Step 2) or click Generate with server AI when a key is configured.',
      'The DO-NOT-RETEACH list (auto-derived from your mastered grammar) is EDITABLE in Step 1: click × on a chip to allow re-teaching, or add your own exclusions. Edits apply to both the manual prompt AND the server AI — nothing is static.',
      'Step 3 previews the lesson with the real renderer and quick-edit (title, block reorder, text fields) BEFORE anything is saved.',
      'Context Chat: a tutor that ALREADY knows your level, known words, weaknesses and past lessons — no instructions needed, just ask. (Needs a server AI key.)',
      'From the Dictionary Text Scan, “Use in a lesson” sends selected words straight here as vocabulary targets.',
    ],
    tips: ['No API key at all? Mode A (copy prompt → paste answer) always works and carries the exact same learner context.'],
  },
  {
    id: 'reader',
    title: 'Reader',
    icon: BookOpen,
    href: '/reader',
    hrefLabel: 'Open Reader',
    what: 'Read real passages with per-sentence translation, tap-any-word dictionary and AI passage analysis.',
    steps: [
      'Pick a passage (your OCR extractions land here too) or paste one into the composer.',
      'Tap any word for pinyin + meaning in the inspector; sentences translate on demand.',
      'AI analysis produces sentence translations, grammar spans and vocab notes (server key needed; manual path otherwise).',
    ],
  },
  {
    id: 'dictionary',
    title: 'Dictionary & Character Lab',
    icon: BookOpen,
    href: '/dictionary',
    hrefLabel: 'Open Dictionary',
    what: 'Offline CC-CEDICT search (hanzi / pinyin / English), character constellation, AI deep-dives — and TEXT SCAN.',
    steps: [
      'Search by hanzi, numbered pinyin (zhu4yi4), tone-marked pinyin (zhùyì) or English; results are frequency-ranked.',
      'Scan text mode: paste ANY string of hanzi (a sentence, a chat message, notebook lines). Every word inside is detected, marked by learner status (new/learning/mastered), and selectable.',
      'Select the words you want, then: Save to Notes (a vocab-table note), Use in a lesson (AI studio pre-filled with them), or Add to review (FSRS cards).',
      'Double-click a chip to open the full entry; the AI Deep Dive gives usage, collocations and common mistakes for any word.',
    ],
    tips: ['Text Scan is the fastest path from “I found this text” to “this is my next lesson”.'],
  },
  {
    id: 'notes',
    title: 'Notes — Scholar’s Archive',
    icon: NotebookText,
    href: '/notes',
    hrefLabel: 'Open Notes',
    what: 'Your notebook is PHOTOS: drop page photos, AI-vision OCR extracts the text, then confirm extractions into your learner model.',
    steps: [
      'Sources pane → “Drop / add a PHOTO of your notebook page”. The image goes to the server vision model and comes back as a source document (needs an AI key; the PaddleOCR sidecar and manual paste are the honest fallbacks).',
      'Every extracted word is quarantined until YOU confirm it — low-confidence items carry cinnabar chips and cannot enter the learner model until confirmed.',
      'The extraction ledger tracks value → pinyin → meaning per confirmed word; the Groups board organizes study sets.',
      'AI panel: organize notes into groups, or build a whole lesson from them (note-lesson task).',
    ],
    tips: [
      'Better photos = better OCR: straight angle, even light, one page per photo.',
      'Photos can also be OCR’d from Handwriting → Photo OCR — same engine, with word boxes on the image.',
    ],
  },
  {
    id: 'context',
    title: 'Context — learner data',
    icon: DatabaseZap,
    href: '/context',
    hrefLabel: 'Open Context',
    what: 'Inspect and move the whole learner model: knowledge items, history, import/export.',
    steps: [
      'Knowledge tab — every tracked word/character/structure with its dimensions and evidence.',
      'History tab — the attempt ledger.',
      'Export/Import — JSON snapshots of everything, for backup or moving devices.',
    ],
  },
  {
    id: 'handwriting',
    title: 'Handwriting Lab',
    icon: PenLine,
    href: '/handwriting',
    hrefLabel: 'Open Handwriting Lab',
    what: 'Free-draw character lookup with LIVE recognition while you write, guided practice, stroke reveal and the recognition report.',
    steps: [
      'Free draw: write one character stroke by stroke. Candidates update WHILE you draw (both engines fused — the WASM hanzi_lookup engine and the geometric matcher agree-rank), not only after you lift the pen.',
      'Click a candidate to open its detail plate: stroke animations, etymology, related compounds.',
      'Undo (Z) removes the last stroke and re-ranks instantly; type a character directly if recognition misses.',
      'Guided practice: quiz mode with per-stroke feedback. Photo OCR tab: photograph a page → extract words.',
      'The recognition report shows REAL top-1/top-5 accuracy from your own corrections (local-only ledger).',
    ],
    tips: [
      'Recognition accuracy improves dramatically when strokes are drawn at normal size in order — stray taps are auto-rejected.',
      'If the WASM engine is still loading (first ~seconds), the built-in matcher answers meanwhile.',
    ],
  },
  {
    id: 'speaking',
    title: 'Speaking & Tone Studio',
    icon: Speech,
    href: '/speaking',
    hrefLabel: 'Open Speaking Studio',
    what: 'Three studios: tone-pair trainer (LISTEN + SAY IT), sentence practice with a concrete evaluation report, and AI speaking drills.',
    steps: [
      'Tone-Pair Trainer: pick any of the 20 tone pairs (colored by YOUR live accuracy) or a sandhi drill. Two modes per word: LISTEN TEST (identify the tones you hear) and SAY IT (record yourself — your pitch is classified per syllable, scored against the target tone, and recorded into your confusion matrix as production practice).',
      'Sentence Studio: type or pick a phrase → play the reference (normal/slow) → record yourself → get the EVALUATION REPORT: overall score, sound accuracy %, tone score %, a per-syllable tone table (target vs your contour, verdict, fix tip) and a numbered what-to-fix list. Transcribe (ASR) adds the transcript diff with word-level alignment.',
      'ASR errors are DECODED: every error code explains why it happened and gives numbered fix steps (permission recovery per browser, network, no-speech…).',
      'AI Practice: generate structured speaking drills from your level/weaknesses — editable, savable, with the same evaluation report after recording.',
    ],
    tips: [
      'ASR (automatic transcription) works in Chrome/Edge; recording + pitch analysis + the tone scores work in every modern browser.',
      'The reference speaker needs a Chinese system voice — run the diagnostics below if audio is silent; the button itself now tells you what to install.',
    ],
  },
  {
    id: 'exams',
    title: 'Exams & Certificates',
    icon: FileCheck2,
    href: '/exams',
    hrefLabel: 'Open Exams',
    what: 'Compose and run integrity-checked exams (HSK mock, weakness checkpoints), with certificates.',
    steps: [
      'Compose an exam from a blueprint or generate a dynamic one via AI (novel items, fingerprint-checked against past runs).',
      'Run it: timed, tab-switch/paste monitored, dictionary disabled.',
      'Results come with per-section grading; passing runs can be printed as certificates.',
    ],
  },
  {
    id: 'progress',
    title: 'Progress',
    icon: TrendingUp,
    href: '/progress',
    hrefLabel: 'Open Progress',
    what: 'The auditable learner model: FSRS health, per-dimension matrices, effectiveness analytics, event history.',
    steps: [
      'Dimension matrix — your state per word/character across recognition, production, tones.',
      'Effectiveness panel — which exercise kinds actually move items to mastered.',
      'Dormancy panel — items at risk of being forgotten; override when needed.',
    ],
  },
  {
    id: 'settings',
    title: 'Settings',
    icon: Settings2,
    href: '/settings',
    hrefLabel: 'Open Settings',
    what: 'AI providers (server key setup), speech & OCR engines, study preferences, data backup and diagnostics.',
    steps: [
      'AI Providers: server AI status (OPENAI_API_KEY / HANZI_LAB_AI_KEY, optional BASE_URL and model overrides — HANZI_LAB_AI_VISION_MODEL for photo OCR, HANZI_LAB_AI_CHAT_MODEL for chat).',
      'Speech & OCR: the PaddleOCR sidecar URL, TTS/ASR provider status.',
      'Data backup: export/import everything; storage stats.',
    ],
  },
];

const SHORTCUTS: { keys: string; where: string; action: string }[] = [
  { keys: '⌘K / Ctrl+K', where: 'Anywhere', action: 'Command palette (search hanzi, words, notes, pages)' },
  { keys: '[', where: 'Anywhere', action: 'Collapse / expand the sidebar' },
  { keys: 'Space (hold)', where: 'Sentence Studio', action: 'Hold to record, release to stop' },
  { keys: '1–5', where: 'Tone-pair drill', action: 'Set the tone answer (listen mode)' },
  { keys: '↵', where: 'Tone-pair drill', action: 'Submit, then next word' },
  { keys: 'Z / X', where: 'Handwriting', action: 'Undo last stroke / clear canvas' },
  { keys: '←→ · ↵', where: 'Handwriting', action: 'Cycle candidates · select focused' },
];

export default function GuidePage() {
  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
      <header className="mb-6">
        <SectionLabel>Guide</SectionLabel>
        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em] text-ink">How everything works</h1>
        <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-ink-2">
          A show-and-tell walkthrough of every feature in HANZI LAB — what it does, exactly how to use it, what to do when
          something breaks, and a live check of your browser’s speech setup. Offline-first: your data stays in this
          browser.
        </p>
      </header>

      {/* live diagnostics */}
      <DiagnosticsPanel />

      {/* sections */}
      <div className="mt-6 space-y-3">
        {SECTIONS.map((s) => (
          <details key={s.id} className="group rounded-card border border-hairline bg-surface" open={s.id === 'speaking'}>
            <summary className="flex cursor-pointer select-none items-center gap-3 px-4 py-3 state-change hover:border-strong">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-card border border-hairline bg-inspector text-ink-2">
                <s.icon size={15} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold leading-tight text-ink">{s.title}</span>
                <span className="mt-0.5 block truncate text-[12px] leading-snug text-ink-3">{s.what}</span>
              </span>
              <ArrowRight size={14} className="shrink-0 text-ink-3 transition-transform group-open:rotate-90" />
            </summary>
            <div className="border-t border-hairline px-4 py-3">
              <ol className="list-decimal space-y-1.5 pl-5 text-[13px] leading-relaxed text-ink-2">
                {s.steps.map((step, i) => (
                  <li key={i}>{step}</li>
                ))}
              </ol>
              {s.tips?.length ? (
                <div className="mt-2.5 space-y-1">
                  {s.tips.map((t, i) => (
                    <p key={i} className="flex items-start gap-1.5 text-[12px] leading-relaxed text-jade">
                      <Sparkles size={12} className="mt-0.5 shrink-0" />
                      {t}
                    </p>
                  ))}
                </div>
              ) : null}
              <div className="mt-3">
                <Link
                  href={s.href}
                  className="inline-flex items-center gap-1.5 rounded-card border border-hairline bg-subtle px-2.5 py-1.5 text-xs font-medium text-ink-2 state-change hover:border-strong hover:text-ink"
                >
                  <s.icon size={13} /> {s.hrefLabel}
                </Link>
              </div>
            </div>
          </details>
        ))}
      </div>

      {/* troubleshooting */}
      <section className="mt-8 rounded-card border border-hairline bg-surface p-4">
        <h2 className="text-[16px] font-semibold text-ink">Troubleshooting — when something breaks</h2>
        <div className="mt-3 space-y-3">
          <Fix
            problem="Speech recognition (ASR) shows an error"
            fixes={[
              'Every ASR error card now carries the reason AND numbered fix steps — follow those first.',
              'ASR is a Chrome/Edge feature: Firefox does not implement it; Safari is partial. Use a Chromium browser for the automatic transcript.',
              '“Permission denied” is fixed from the ADDRESS BAR (mic/lock icon → Microphone → Allow → reload), not from the app.',
              'Chrome’s ASR needs the network (it is a service). Recording + pitch analysis + tone scores work fully offline.',
            ]}
          />
          <Fix
            problem="I can’t hear the speaker / reference audio is silent"
            fixes={[
              'The app now waits for system voices and explicitly selects a Chinese one; if none exists, the speaker button shows exactly that with install steps.',
              'Windows: Settings → Time & Language → Language & Region → add 中文(简体) with its speech pack. macOS: System Settings → Accessibility → Spoken Content → System Voice → Manage Voices → download a Chinese voice. Then reload.',
              'Run the “Check my speech setup” panel above — it lists every Chinese voice your system has.',
            ]}
          />
          <Fix
            problem="Photo OCR says “needs a key”"
            fixes={[
              'Photo OCR runs a vision model on the server — set OPENAI_API_KEY (or HANZI_LAB_AI_KEY) in the app’s .env and restart. Use a vision-capable model (default gpt-4o-mini works).',
              'Until then: paste the page text via Notes → Paste text, or configure the PaddleOCR sidecar in Settings → Speech & OCR.',
            ]}
          />
          <Fix
            problem="Handwriting recognition feels inaccurate"
            fixes={[
              'Candidates now update LIVE while you write, and TWO engines (WASM hanzi_lookup + geometric matcher) are rank-fused — agreement pushes a character to the top.',
              'Draw strokes at normal size and in the correct order; avoid cursive merges where possible (the matcher tolerates some).',
              'Z undoes a stroke; typing the character directly is always available as an escape hatch — and your correction trains the local ledger.',
            ]}
          />
          <Fix
            problem="Where is my data?"
            fixes={[
              'All learner data (reviews, notes, extractions, attempts) lives in this browser’s IndexedDB — nothing is uploaded.',
              'AI features send only the compact Learner Context Packet (level, word states, mistakes) to the model you configure. Handwriting strokes NEVER leave the device.',
              'Back it up anytime: Settings → Data Backup → export JSON.',
            ]}
          />
        </div>
      </section>

      {/* shortcuts */}
      <section className="mt-6 rounded-card border border-hairline bg-surface p-4">
        <h2 className="text-[16px] font-semibold text-ink">Keyboard shortcuts</h2>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[520px] text-left text-[13px]">
            <thead>
              <tr className="text-[10px] uppercase tracking-wide text-ink-3">
                <th className="py-1.5 pr-3 font-medium">keys</th>
                <th className="py-1.5 pr-3 font-medium">where</th>
                <th className="py-1.5 font-medium">action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-hairline">
              {SHORTCUTS.map((s) => (
                <tr key={s.keys + s.where}>
                  <td className="py-1.5 pr-3"><span className="keycap">{s.keys}</span></td>
                  <td className="py-1.5 pr-3 text-ink-3">{s.where}</td>
                  <td className="py-1.5 text-ink-2">{s.action}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Fix({ problem, fixes }: { problem: string; fixes: string[] }) {
  return (
    <div className="rounded-card border border-hairline bg-inspector p-3">
      <p className="text-[13px] font-semibold text-ink">{problem}</p>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[12px] leading-relaxed text-ink-2">
        {fixes.map((f, i) => (
          <li key={i}>{f}</li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Live diagnostics — checks TTS voices, ASR, mic permission, server AI
// ---------------------------------------------------------------------------

type CheckState = 'idle' | 'running' | { ok: boolean; label: string; detail: string };

function DiagnosticsPanel() {
  const [tts, setTts] = React.useState<CheckState>('idle');
  const [asr, setAsr] = React.useState<CheckState>('idle');
  const [mic, setMic] = React.useState<CheckState>('idle');
  const [ai, setAi] = React.useState<CheckState>('idle');
  const [running, setRunning] = React.useState(false);

  async function runChecks() {
    setRunning(true);
    setTts('running');
    setAsr('running');
    setMic('running');
    setAi('running');
    // TTS
    try {
      const voices = await waitForVoices(2500);
      const zh = pickChineseVoice(voices);
      const zhCount = voices.filter((v) => /^zh/i.test(v.lang)).length;
      setTts(
        zh
          ? { ok: true, label: 'Chinese text-to-speech ready', detail: `${zhCount} zh voice(s) — using “${zh.name}” (${zh.lang}). Reference audio will play.` }
          : { ok: false, label: 'No Chinese TTS voice installed', detail: `That is why speakers are silent. ${chineseVoiceInstallHint()}` },
      );
    } catch {
      setTts({ ok: false, label: 'Speech synthesis unavailable', detail: 'This browser exposes no speechSynthesis at all.' });
    }
    // ASR
    try {
      const sup = asrBrowserSupport();
      setAsr(
        sup.supported
          ? { ok: true, label: 'Speech recognition (ASR) supported', detail: 'Transcription and evaluation transcripts available (Chrome/Edge family).' }
          : { ok: false, label: 'ASR not supported in this browser', detail: sup.hint ?? 'Use Chrome or Edge for automatic transcription.' },
      );
    } catch {
      setAsr({ ok: false, label: 'ASR check failed', detail: 'Could not probe SpeechRecognition.' });
    }
    // mic
    try {
      const st = await micPermissionState();
      setMic(
        st === 'granted'
          ? { ok: true, label: 'Microphone allowed', detail: 'Recording and pitch analysis ready.' }
          : st === 'denied'
            ? { ok: false, label: 'Microphone permission denied', detail: 'Re-allow it from the address-bar mic/lock icon → Microphone → Allow, then reload.' }
            : { ok: true, label: 'Microphone not asked yet', detail: 'The app will request it the first time you record — grant it there.' },
      );
    } catch {
      setMic({ ok: false, label: 'Microphone check failed', detail: 'Permissions API unavailable here.' });
    }
    // server AI
    try {
      const list = await serverProviders();
      const p = list.find((x) => x.kind === 'ai');
      setAi(
        p?.available
          ? { ok: true, label: 'Server AI configured', detail: 'Context Chat, server generation, AI deep dives and photo OCR are live.' }
          : { ok: false, label: 'No server AI key', detail: 'Context Chat / server generation / photo OCR need OPENAI_API_KEY (or HANZI_LAB_AI_KEY). Everything else works offline; the AI studios keep the copy-prompt path.' },
      );
    } catch {
      setAi({ ok: false, label: 'Provider status unreachable', detail: 'Could not reach /api/providers.' });
    }
    setRunning(false);
  }

  const Row = ({ state, name }: { state: CheckState; name: string }) => (
    <li className="flex items-start gap-2 text-[12px] leading-relaxed">
      {state === 'idle' ? (
        <span className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-chip border border-hairline" aria-hidden />
      ) : state === 'running' ? (
        <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin text-ink-3" />
      ) : (
        state.ok ? <Check size={14} className="mt-0.5 shrink-0 text-jade" /> : <X size={14} className="mt-0.5 shrink-0 text-cinnabar" />
      )}
      <span className="min-w-0">
        <span className="font-medium text-ink">{name}: </span>
        {state === 'idle' ? <span className="text-ink-3">not checked yet</span> : state === 'running' ? <span className="text-ink-3">checking…</span> : (
          <>
            <span className={state.ok ? 'text-jade' : 'text-cinnabar'}>{state.label}</span>
            <span className="text-ink-2"> — {state.detail}</span>
          </>
        )}
      </span>
    </li>
  );

  return (
    <section className="rounded-card border border-hairline bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[16px] font-semibold text-ink">Check my setup (live)</h2>
        <Button size="sm" variant="primary" onClick={() => void runChecks()} disabled={running}>
          {running ? <Loader2 size={13} className="animate-spin" /> : <ScanText size={13} />}
          {running ? 'Checking…' : 'Run speech & AI checks'}
        </Button>
      </div>
      <ul className="mt-3 space-y-2">
        <Row state={tts} name="Text-to-speech" />
        <Row state={asr} name="Speech recognition" />
        <Row state={mic} name="Microphone" />
        <Row state={ai} name="Server AI" />
      </ul>
    </section>
  );
}
