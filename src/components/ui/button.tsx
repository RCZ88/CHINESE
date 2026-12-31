'use client';

import * as React from 'react';
import { cn } from '@/lib/utils';

/**
 * Architectural button — 4px radius, hairline borders, one crisp tactile
 * whisper (`.sheet-tactile`, 1px elevation) on every filled variant.
 * Cinnabar is reserved for primary actions only (≤5% screen area).
 * V5.6: a 1.5% press-settle on :active — the fingertip feels the paper.
 */
type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'outline' | 'ghost' | 'danger' | 'subtle';
  size?: 'sm' | 'md' | 'icon' | 'xs';
};

export function Button({ className, variant = 'outline', size = 'md', ...props }: ButtonProps) {
  return (
    <button
      className={cn(
        'inline-flex items-center justify-center gap-1.5 rounded-card border font-medium',
        'transition-[color,background-color,border-color,transform] duration-100 ease-out disabled:pointer-events-none disabled:opacity-50',
        'active:scale-[0.985]',
        size === 'md' && 'h-9 px-3.5 text-sm',
        size === 'sm' && 'h-7 px-2.5 text-xs',
        size === 'xs' && 'h-6 px-2 text-[11px]',
        size === 'icon' && 'h-9 w-9',
        variant === 'primary' && 'sheet-tactile border-cinnabar bg-cinnabar text-white hover:bg-cinnabar/90',
        variant === 'outline' && 'sheet-tactile border-strong bg-surface text-ink hover:bg-subtle',
        variant === 'ghost' && 'border-transparent text-ink-2 hover:bg-subtle hover:text-ink',
        variant === 'subtle' && 'sheet-tactile border-hairline bg-subtle text-ink hover:bg-rail',
        variant === 'danger' && 'sheet-tactile border-cinnabar bg-cinnabar-soft text-cinnabar hover:bg-cinnabar/10',
        className,
      )}
      {...props}
    />
  );
}
