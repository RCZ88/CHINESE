'use client';

/**
 * /exams — Dynamic Exams & Certificate Studio (Stream F).
 *
 * The launcher: blueprint composer (HSK mock / weakness checkpoint / module
 * checkpoint — locally generated from real data, or novel AI items through the
 * universal AIBridge) plus the live exam-run ledger. All branding is honest
 * self-proctored assessment — never an official Hanban/CTI diploma.
 */
import * as React from 'react';
import { HanziChrome } from '@/components/ui/HanziChrome';
import { ExamComposer } from '@/components/exams/ExamComposer';
import { ExamList, ExamBrandNote } from '@/components/exams/ExamList';
import { ExamToaster } from '@/components/exams/toast';

export default function ExamsPage() {
  return (
    <div className="mx-auto w-full max-w-[860px] px-4 py-6">
      {/* v5.5 bilingual page title lockup — 考场 / Exams & Certificates */}
      <header className="border-b border-hairline pb-5">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <div>
            <div
              className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
              style={{ color: 'var(--accent-gold)' }}
            >
              Exam Hall · 考场
            </div>
            <div className="mt-2">
              <HanziChrome hanzi="考场" en="Exams & Certificates" size={26} />
            </div>
          </div>
          <span className="font-mono text-[11px] text-ink-3">
            HANZI LAB Self-Proctored Proficiency Assessment · /exams
          </span>
        </div>
        <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
          Timed, self-proctored benchmarks with transparent integrity meters (tab switches, paste events, dictionary lock) and
          a SHA-256 verification hash over the attempt record. Completed runs open the Certificate &amp; Share Studio.
        </p>
      </header>

      <div className="mt-4">
        <ExamComposer />
      </div>

      <ExamList />

      <ExamBrandNote className="mt-6" />

      <ExamToaster />
    </div>
  );
}
