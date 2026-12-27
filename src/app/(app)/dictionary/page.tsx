'use client';
/** Dictionary & Character Lab — 62/38 split workspace (Stream B). */
import { Suspense } from 'react';
import { DictionaryWorkspace } from '@/components/dictionary/DictionaryWorkspace';

export default function DictionaryPage() {
  return (
    <Suspense fallback={<div className="h-full" aria-busy="true" />}>
      <DictionaryWorkspace />
    </Suspense>
  );
}
