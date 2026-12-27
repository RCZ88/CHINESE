'use client';

/**
 * SpeakerButton — circular audio trigger (the ONLY rounded-full control in the
 * design system) using Web Speech synthesis when available; honestly disabled
 * when the browser has no speechSynthesis.
 */
import * as React from 'react';
import { Volume2 } from 'lucide-react';
import { cn } from '@/lib/utils';

export function SpeakerButton({
  text,
  className,
  label = 'Play audio',
}: {
  text: string;
  className?: string;
  label?: string;
}) {
  const [supported, setSupported] = React.useState(true);
  const [speaking, setSpeaking] = React.useState(false);

  React.useEffect(() => {
    setSupported(typeof window !== 'undefined' && 'speechSynthesis' in window);
  }, []);

  const speak = () => {
    if (!supported) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'zh-CN';
    u.rate = 0.85;
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  };

  return (
    <button
      onClick={speak}
      disabled={!supported}
      title={supported ? label : 'speechSynthesis unavailable in this browser'}
      aria-label={label}
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-hairline bg-surface text-ink-2 state-change',
        'hover:border-strong hover:text-ink disabled:opacity-40 disabled:cursor-not-allowed',
        speaking && 'border-jade text-jade',
        className,
      )}
    >
      <Volume2 size={14} />
    </button>
  );
}
