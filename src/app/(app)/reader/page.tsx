'use client';
/**
 * /reader — 阅卷 · Passage Reader / Intelligent Reader (v5.5).
 *
 * Bilingual page title lockup (HanziChrome 3-tier) above the 62/38 workspace:
 * passage canvas on the left, the word-inspector dock (with the ONE quiet
 * 深究 · Deep Dive link) on the right.
 */
import { HanziChrome } from '@/components/ui/HanziChrome';
import { ReaderWorkspace } from '@/components/reader/ReaderWorkspace';

export default function ReaderPage() {
  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 border-b border-hairline bg-surface px-4 pb-2.5 pt-3.5">
        <div
          className="font-mono text-[10px] font-semibold uppercase tracking-[0.16em]"
          style={{ color: 'var(--accent-gold)' }}
        >
          Passage Reader · 阅卷
        </div>
        <div className="mt-1.5">
          <HanziChrome hanzi="阅卷" en="Passage Reader" size={26} />
        </div>
      </header>
      <div className="min-h-0 flex-1">
        <ReaderWorkspace />
      </div>
    </div>
  );
}
