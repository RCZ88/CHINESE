'use client';

/**
 * DockedInspector — flush 1px-bordered right-hand inspector on desktop
 * (≥1024px); transitions to a clean slide-over bottom sheet on narrow
 * viewports.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { X } from 'lucide-react';

export function DockedInspector({
  title,
  children,
  open,
  onClose,
  className,
  footer,
}: {
  title: React.ReactNode;
  children: React.ReactNode;
  open: boolean;
  onClose: () => void;
  className?: string;
  footer?: React.ReactNode;
}) {
  // desktop: docked panel always rendered in-flow when open
  return (
    <>
      {/* ≥1024px: flush docked panel */}
      <aside
        className={cn(
          'hidden lg:flex min-w-0 shrink-0 flex-col border-l border-hairline bg-inspector',
          open ? 'w-[340px]' : 'w-0',
          'drawer-enter overflow-hidden',
          className,
        )}
        aria-label={typeof title === 'string' ? title : 'Inspector'}
      >
        {open && (
          <div className="flex h-full min-h-0 flex-col">
            <header className="flex items-center justify-between border-b border-hairline px-4 py-3">
              <div className="min-w-0 truncate text-[13px] font-semibold text-ink">{title}</div>
              <button onClick={onClose} className="rounded-chip p-1 text-ink-3 hover:bg-subtle hover:text-ink" aria-label="Close inspector">
                <X size={14} />
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">{children}</div>
            {footer && <div className="border-t border-hairline px-4 py-3">{footer}</div>}
          </div>
        )}
      </aside>

      {/* <1024px: slide-over sheet */}
      <div
        className={cn(
          'fixed inset-0 z-40 lg:hidden',
          open ? 'pointer-events-auto' : 'pointer-events-none',
        )}
        aria-hidden={!open}
      >
        <div
          className={cn('absolute inset-0 bg-black/20 transition-opacity duration-150', open ? 'opacity-100' : 'opacity-0')}
          onClick={onClose}
        />
        <div
          className={cn(
            'drawer-enter absolute inset-x-0 bottom-0 max-h-[82vh] overflow-y-auto rounded-t-card border border-b-0 border-hairline bg-inspector',
            open ? 'translate-y-0' : 'translate-y-full',
          )}
          role="dialog"
          aria-label={typeof title === 'string' ? title : 'Inspector'}
        >
          <header className="sticky top-0 z-10 flex items-center justify-between border-b border-hairline bg-inspector px-4 py-3">
            <div className="min-w-0 truncate text-[13px] font-semibold text-ink">{title}</div>
            <button onClick={onClose} className="rounded-chip p-1 text-ink-3 hover:bg-subtle hover:text-ink" aria-label="Close inspector">
              <X size={14} />
            </button>
          </header>
          <div className="px-4 py-4">{children}</div>
          {footer && <div className="border-t border-hairline px-4 py-3">{footer}</div>}
        </div>
      </div>
    </>
  );
}
