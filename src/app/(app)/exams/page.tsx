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
import { FileCheck2 } from 'lucide-react';
import { ExamComposer } from '@/components/exams/ExamComposer';
import { ExamList, ExamBrandNote } from '@/components/exams/ExamList';
import { ExamToaster } from '@/components/exams/toast';

export default function ExamsPage() {
  return (
    <div className="mx-auto w-full max-w-[860px] px-4 py-4">
      <header className="flex flex-wrap items-center gap-2 border-b border-hairline pb-3">
        <FileCheck2 size={15} className="text-cinnabar" />
        <h1 className="text-[16px] font-semibold text-ink">Dynamic Exams &amp; Certificate Studio</h1>
        <span className="ml-auto font-mono text-[11px] text-ink-3">HANZI LAB Self-Proctored Proficiency Assessment · /exams</span>
      </header>
      <p className="mt-2 text-[12px] leading-relaxed text-ink-2">
        Timed, self-proctored benchmarks with transparent integrity meters (tab switches, paste events, dictionary lock) and a
        SHA-256 verification hash over the attempt record. Completed runs open the Certificate &amp; Share Studio.
      </p>

      <div className="mt-4">
        <ExamComposer />
      </div>

      <ExamList />

      <ExamBrandNote className="mt-6" />

      <ExamToaster />
    </div>
  );
}
