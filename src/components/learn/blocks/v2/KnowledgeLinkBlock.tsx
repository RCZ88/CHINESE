'use client';

/**
 * knowledge-link — a cross-reference preview card to a character / word /
 * grammar pattern / lesson / chapter. Calls `onOpenEntity(ref)` when the host
 * provides a handler; without one it renders as a static preview (no dead
 * buttons — the honest degradation for previews and tests).
 */
import { Button } from '@/components/ui/button';
import { SealBadge } from '@/components/ui/SealBadge';
import { ArrowUpRight, BookOpen, Braces, FileText, FolderTree, Type } from 'lucide-react';
import type { z } from 'zod';
import type { knowledgeLinkBlockSchema } from '@/lib/lessons/v2/schema';
import type { KnowledgeEntityRef } from '@/lib/domain/types';

type LinkBlock = z.infer<typeof knowledgeLinkBlockSchema>;

const TYPE_META: Record<
  LinkBlock['target']['type'],
  { label: string; icon: typeof Type; tone: 'cinnabar' | 'jade' | 'indigo' | 'ochre' | 'neutral' }
> = {
  character: { label: 'character', icon: Type, tone: 'cinnabar' },
  word: { label: 'word', icon: BookOpen, tone: 'jade' },
  grammar: { label: 'grammar', icon: Braces, tone: 'indigo' },
  lesson: { label: 'lesson', icon: FileText, tone: 'ochre' },
  chapter: { label: 'chapter', icon: FolderTree, tone: 'neutral' },
};

export function KnowledgeLinkBlock({
  block,
  onOpenEntity,
}: {
  block: LinkBlock;
  onOpenEntity?: (ref: KnowledgeEntityRef) => void;
}) {
  const meta = TYPE_META[block.target.type];
  const Icon = meta.icon;
  const open = () => onOpenEntity?.(block.target);

  return (
    <div className="flex flex-col gap-2.5 sm:flex-row sm:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <SealBadge tone={meta.tone}>
            <Icon size={11} className="mr-1 -translate-y-px" aria-hidden />
            {meta.label}
          </SealBadge>
          <span className="truncate font-hanzi text-[17px] font-medium leading-[1.4] text-ink">
            {block.target.key}
          </span>
        </div>
        {block.title ? <p className="seal-label text-ink-3">{block.title}</p> : null}
        <p className="text-[13px] leading-relaxed text-ink-2">{block.reason}</p>
      </div>
      {onOpenEntity ? (
        <Button variant="outline" size="sm" className="shrink-0 self-start sm:self-auto" onClick={open}>
          <ArrowUpRight size={13} /> Open {meta.label}
        </Button>
      ) : (
        <p className="shrink-0 text-[11px] leading-relaxed text-ink-3 sm:max-w-[140px]">
          cross-reference — open from the lesson view
        </p>
      )}
    </div>
  );
}
