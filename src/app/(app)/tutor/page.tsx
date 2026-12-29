'use client';

/**
 * /tutor — 问师 · Consult the Teacher (v5.5 Pan-Chinese Sanctuary).
 *
 * The calm single-input AI tutor with zero-key copy/paste support: this page
 * is offline-first and API-key-free by default. Ask a question, read the
 * transparent locally-computed intent strip, copy the compiled prompt into
 * ANY AI chat (ChatGPT / Claude / Gemini), paste the reply back, and it
 * renders as rich modular answer cards — nuance comparisons, head-to-head
 * verdicts, speakable Chinese lines, micro-checks, and a real Save-to-Notes.
 * The AI-ness is in the workflow, not in the decoration.
 */

import { HanziChrome } from '@/components/ui/HanziChrome';
import { TutorWorkspace } from '@/components/tutor/TutorWorkspace';

export default function TutorPage() {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 lg:p-8">
      <header className="mb-6 border-b border-hairline pb-5">
        <div
          className="font-mono text-[10px] tracking-[0.16em]"
          style={{ color: 'var(--accent-plum)', marginBottom: 8 }}
        >
          AI TUTOR · 问师
        </div>
        <HanziChrome hanzi="问师" en="Consult the Teacher" size={26} />
        <p className="mt-2.5 max-w-xl text-[12.5px] leading-relaxed text-ink-2">
          Ask anything about Mandarin — nuance, grammar, usage, pronunciation. The lab reads your intent locally,
          compiles your learner context into a prompt you can paste into any free AI chat, and renders the reply
          back as calm answer cards. No keys, no accounts, nothing leaves your device.
        </p>
      </header>
      <TutorWorkspace />
    </div>
  );
}
