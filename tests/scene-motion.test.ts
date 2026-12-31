import { describe, expect, it } from 'vitest';
import { navDirection, sceneDirAttribute } from '@/lib/motion/scene';

describe('navDirection — handscroll navigation grammar', () => {
  it('same path → same (no scene animation)', () => {
    expect(navDirection('/learn', '/learn')).toBe('same');
    expect(navDirection('/', '/')).toBe('same');
  });

  it('descending one level → forward (the scroll unrolls)', () => {
    expect(navDirection('/learn', '/learn/l-42')).toBe('forward');
    expect(navDirection('/handwriting', '/handwriting/ocr')).toBe('forward');
    expect(navDirection('/exams', '/exams/run/ex-1')).toBe('forward');
  });

  it('ascending one level → back (the scroll rewinds)', () => {
    expect(navDirection('/learn/l-42', '/learn')).toBe('back');
    expect(navDirection('/handwriting/ocr', '/handwriting')).toBe('back');
    expect(navDirection('/exams/run/ex-1', '/exams')).toBe('back');
  });

  it('the dashboard is a lateral sibling, not a parent of everything', () => {
    expect(navDirection('/', '/learn')).toBe('lateral');
    expect(navDirection('/learn', '/')).toBe('lateral');
    expect(navDirection('/', '/atlas')).toBe('lateral');
  });

  it('wing-to-wing and sibling moves are lateral (page turns)', () => {
    expect(navDirection('/learn', '/dictionary')).toBe('lateral');
    expect(navDirection('/practice', '/handwriting')).toBe('lateral');
    expect(navDirection('/learn', '/exams/run/ex-1')).toBe('lateral');
  });

  it('prefix collisions do not misfire (shared string heads)', () => {
    // '/learn' is NOT a prefix-path of '/learner' style routes
    expect(navDirection('/learn', '/learner')).toBe('lateral');
    expect(navDirection('/handwriting', '/handwriting-2/ocr')).toBe('lateral');
    // but deep nesting under an identical head is still forward
    expect(navDirection('/exams/run', '/exams/run/ex-1')).toBe('forward');
  });
});

describe('sceneDirAttribute', () => {
  it('collapses same/unknown onto lateral for the data-dir attribute', () => {
    expect(sceneDirAttribute('forward')).toBe('forward');
    expect(sceneDirAttribute('back')).toBe('back');
    expect(sceneDirAttribute('lateral')).toBe('lateral');
    expect(sceneDirAttribute('same')).toBe('lateral');
  });
});
