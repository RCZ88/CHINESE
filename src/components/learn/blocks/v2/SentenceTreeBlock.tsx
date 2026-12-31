/**
 * sentence-tree — a labeled constituent tree as indented rows with pure-CSS
 * connector rails (vertical border lines + horizontal elbow dashes). The
 * root sentence sits above; each node shows a label chip, its text and note.
 */
import { SectionLabel } from '@/components/ui/controls';
import type { z } from 'zod';
import type { sentenceTreeBlockSchema, SentenceTreeNode } from '@/lib/lessons/v2/schema';

type TreeBlock = z.infer<typeof sentenceTreeBlockSchema>;

function TreeNode({ node, depth }: { node: SentenceTreeNode; depth: number }) {
  return (
    <li className="relative">
      {/* horizontal elbow into this row */}
      <span
        className="absolute -left-3 top-[15px] hidden h-px w-3 bg-hairline sm:block"
        aria-hidden
      />
      <div className="flex flex-wrap items-baseline gap-1.5 py-0.5">
        <span className="seal-carved rounded-chip border border-strong bg-subtle px-1.5 py-0.5 text-[11px] font-medium text-ink-2">
          {node.label}
        </span>
        {node.text ? <span className="font-hanzi text-[16px] leading-[1.7] text-ink">{node.text}</span> : null}
        {node.note ? <span className="text-[11px] leading-relaxed text-ink-3">{node.note}</span> : null}
      </div>
      {node.children?.length ? (
        <ul className="relative ml-2 mt-0.5 space-y-0.5 border-l border-hairline pl-3 sm:ml-3 sm:pl-4">
          {node.children.map((child, i) => (
            <TreeNode key={i} node={child} depth={depth + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export function SentenceTreeBlock({ block }: { block: TreeBlock }) {
  return (
    <div className="space-y-2.5">
      <SectionLabel>constituents</SectionLabel>
      <p className="zh-example text-ink">{block.sentence}</p>
      {block.translation ? <p className="text-[13px] leading-relaxed text-ink-2">{block.translation}</p> : null}

      <div className="rounded-card border border-hairline bg-inspector px-3 py-2.5">
        <ul className="space-y-0.5">
          <TreeNode node={block.tree} depth={0} />
        </ul>
      </div>
      <p className="font-mono text-[11px] leading-relaxed text-ink-3">tree — label · text · note per node</p>
    </div>
  );
}
