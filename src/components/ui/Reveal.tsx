'use client';

/**
 * Reveal — staggered first paint (V5.6 移步换景 pass).
 *
 * Wraps a section; content stays invisible (.reveal) until it enters the
 * viewport, then rises once with the inkRise curve. One-shot: the observer
 * disconnects after the first intersection. Under reduced motion (either the
 * OS media query or the app's 动静 toggle) the wrapper renders plainly —
 * content is never hidden behind an animation the user has opted out of.
 *
 * The `delay` (ms) staggers above-the-fold siblings; keep it ≤ ~240 so
 * below-fold sections that reveal on scroll still feel immediate.
 */
import * as React from 'react';
import { cn } from '@/lib/utils';
import { useChrome } from '@/components/shell/ChromeProvider';

export function Reveal({
  children,
  delay = 0,
  className,
  as: Tag = 'div',
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
  as?: 'div' | 'section' | 'article' | 'aside';
}) {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [shown, setShown] = React.useState(false);
  const { reducedMotion } = useChrome();

  React.useEffect(() => {
    if (reducedMotion) return; // render plainly; CSS keeps opacity 1
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShown(true);
          io.disconnect();
        }
      },
      { threshold: 0.06 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [reducedMotion]);

  if (reducedMotion) {
    return <Tag className={className}>{children}</Tag>;
  }

  return (
    <Tag
      ref={ref as React.Ref<HTMLDivElement>}
      className={cn('reveal', shown && 'reveal-in', className)}
      style={delay ? { animationDelay: `${delay}ms` } : undefined}
    >
      {children}
    </Tag>
  );
}
