'use client';

/**
 * PassageSwitcher — passage library dropdown: list of db.passages (most recent
 * first), open on click, per-passage two-step delete confirm, live via Dexie.
 */
import * as React from 'react';
import { ChevronDown, FileText, Trash2 } from 'lucide-react';
import type { PassageRow } from '@/lib/domain/types';
import { cn, fmtDate } from '@/lib/utils';
import { Button } from '@/components/ui/button';

export function PassageSwitcher({
  passages,
  currentId,
  onOpen,
  onDelete,
}: {
  passages: PassageRow[];
  currentId: string | null;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const [confirmId, setConfirmId] = React.useState<string | null>(null);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const current = passages.find((p) => p.id === currentId);

  React.useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant="subtle"
        size="sm"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="max-w-[280px]"
      >
        <FileText size={14} className="shrink-0 text-ink-3" />
        <span className="truncate">{current ? current.title : 'Passage library'}</span>
        <ChevronDown size={14} className="shrink-0 text-ink-3" />
      </Button>
      {open && (
        <div
          role="listbox"
          aria-label="Passages"
          className="absolute left-0 top-9 z-30 w-[min(92vw,340px)] rounded-card border border-strong bg-surface p-1 drawer-enter"
        >
          <div className="px-2 pb-1 pt-1.5 seal-label text-ink-3">Passage library · {passages.length}</div>
          <div className="max-h-72 overflow-y-auto">
            {passages.length === 0 && <div className="px-2 py-3 text-xs text-ink-3">No passages yet.</div>}
            {passages.map((p) => {
              const active = p.id === currentId;
              return (
                <div
                  key={p.id}
                  role="option"
                  aria-selected={active}
                  className={cn(
                    'flex items-center gap-2 rounded-chip px-2 py-1.5 state-change',
                    active ? 'bg-subtle' : 'hover:bg-subtle',
                  )}
                >
                  <button
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    onClick={() => {
                      onOpen(p.id);
                      setOpen(false);
                    }}
                  >
                    <span className={cn('truncate text-xs', active ? 'font-semibold text-ink' : 'text-ink-2')}>{p.title}</span>
                    <span className="ml-auto shrink-0 font-mono text-[10px] text-ink-3">{fmtDate(p.createdAt)}</span>
                    {p.boundariesEdited && (
                      <span className="shrink-0 rounded-chip border border-hairline bg-subtle px-1 font-mono text-[9px] uppercase tracking-wide text-ink-3">
                        edited
                      </span>
                    )}
                  </button>
                  {confirmId === p.id ? (
                    <span className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={() => {
                          onDelete(p.id);
                          setConfirmId(null);
                        }}
                        className="rounded-chip border border-cinnabar/50 bg-cinnabar-soft px-1.5 py-0.5 text-[10px] font-semibold text-cinnabar state-change"
                      >
                        delete
                      </button>
                      <button
                        onClick={() => setConfirmId(null)}
                        className="rounded-chip border border-hairline px-1.5 py-0.5 text-[10px] text-ink-3 state-change"
                      >
                        keep
                      </button>
                    </span>
                  ) : (
                    <button
                      onClick={() => setConfirmId(p.id)}
                      aria-label={`Delete passage ${p.title}`}
                      title="Delete passage (two-step confirm)"
                      className="shrink-0 rounded-chip p-1 text-ink-3 hover:bg-cinnabar-soft hover:text-cinnabar state-change"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
