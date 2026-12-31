/**
 * V5.8 §1.5 — Review blind-front (zero spoilers).
 *
 * The contract: before reveal the card front renders ONLY the hanzi (plus
 * the optional user-toggled Front Pinyin, default OFF). Senses, pinyin,
 * example content and FSRS metadata are strictly NOT in the pre-reveal DOM.
 * On reveal the cinnabar wax seal (印证) stamps in with the back face.
 */
import { describe, it, expect } from 'vitest';
import * as React from 'react';
import * as ReactDOMServer from 'react-dom/server';
import { revealsMetadata, isSelfAssessed, reviewDockAction } from '@/app/(app)/review/page';
import { MeaningRecall } from '@/components/review/MeaningRecall';
import { WritingExercise } from '@/components/review/WritingExercise';
import type { ReviewExercise } from '@/components/review/exercise-data';

const h = React.createElement;

const meaningEx: Extract<ReviewExercise, { kind: 'meaning-recall' }> = {
  kind: 'meaning-recall',
  hanzi: '坚持',
  english: 'to persist',
  numbered: 'jian1 chi2',
  marked: 'jiān chí',
  senses: ['to persist', 'to uphold (a principle)'],
  hint: 'think of daily practice',
};

const writingEx: Extract<ReviewExercise, { kind: 'writing' }> = {
  kind: 'writing',
  hanzi: '灯',
  english: 'lamp; light',
  numbered: 'deng1',
  marked: 'dēng',
  senses: ['lamp', 'light'],
  hint: 'fire radical + ding',
};

function render(el: React.ReactElement): string {
  return ReactDOMServer.renderToStaticMarkup(el);
}

describe('revealsMetadata — the FSRS/due-info gate', () => {
  it('hides metadata before reveal and shows it after', () => {
    expect(revealsMetadata(false)).toBe(false);
    expect(revealsMetadata(true)).toBe(true);
  });

  it('classifies the self-assessed kinds (front/back flip exercises)', () => {
    expect(isSelfAssessed('writing')).toBe(true);
    expect(isSelfAssessed('meaning-recall')).toBe(true);
    expect(isSelfAssessed('recognition-mc')).toBe(false);
    expect(isSelfAssessed('pinyin-recall')).toBe(false);
    expect(isSelfAssessed('contextual-cloze')).toBe(false);
  });

  it('dock gating regression still intact (audit §4)', () => {
    expect(reviewDockAction('error', false)).toBe('recovery');
    expect(reviewDockAction('ready', false)).toBe('submit');
    expect(reviewDockAction('ready', true)).toBe('rate');
  });
});

describe('meaning-recall blind front', () => {
  it('front renders ONLY the hanzi — no senses, no pinyin, no example content', () => {
    const markup = render(h(MeaningRecall, { ex: meaningEx, submitted: false }));
    expect(markup).toContain('坚持');
    expect(markup).not.toContain('to persist');
    expect(markup).not.toContain('to uphold');
    expect(markup).not.toContain('jiān chí');
    expect(markup).not.toContain('jiānchí');
    expect(markup).not.toContain('印证'); // no wax seal before reveal
  });

  it('Front Pinyin defaults OFF — turning it on is the ONLY way pinyin appears pre-reveal', () => {
    const off = render(h(MeaningRecall, { ex: meaningEx, submitted: false }));
    expect(off).not.toContain('jiān');
    const on = render(h(MeaningRecall, { ex: meaningEx, submitted: false, frontPinyin: true }));
    expect(on).toContain('jiān');
    expect(on).toContain('data-testid="front-pinyin"');
  });

  it('reveal stamps the wax seal and shows pinyin + senses', () => {
    const markup = render(h(MeaningRecall, { ex: meaningEx, submitted: true }));
    expect(markup).toContain('印证');
    expect(markup).toContain('seal-slam');
    expect(markup).toContain('jiān chí');
    expect(markup).toContain('to persist');
    expect(markup).toContain('to uphold');
  });
});

describe('writing blind front', () => {
  it('front shows the English/pinyin prompt but NEVER the target hanzi', () => {
    const markup = render(h(WritingExercise, { ex: writingEx, submitted: false }));
    expect(markup).toContain('lamp');
    expect(markup).toContain('dēng');
    // the answer — the hanzi itself — must not appear anywhere pre-reveal
    expect(markup).not.toContain('data-char="灯"');
    expect(markup).not.toContain('>灯<');
    expect(markup).not.toContain('印证');
  });

  it('reveal shows the hanzi on the plate + senses + wax seal', () => {
    const markup = render(h(WritingExercise, { ex: writingEx, submitted: true }));
    expect(markup).toContain('印证');
    expect(markup).toContain('lamp');
  });
});
