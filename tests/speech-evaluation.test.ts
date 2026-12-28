/**
 * Tests for the speaking evaluation engine (src/lib/speech/scoring.ts):
 *  - char alignment (Levenshtein verdicts: correct/substituted/missing/extra)
 *  - per-syllable tone scoring against reference Chao shapes
 *  - the full report: overall, tone score, char accuracy, error list, grade bands
 * and the ASR error decoder contract (src/lib/speech/asr.ts).
 */
import { describe, expect, it } from 'vitest';
import { alignChars, evaluateSpeech, gradeBand, scoreSyllableTone } from '@/lib/speech/scoring';
import { decodeAsrError, decodeAsrEventError, asrBrowserSupport, type AsrErrorKind } from '@/lib/speech/asr';

describe('alignChars — word-level alignment, not positional', () => {
  it('perfect match → all correct, 100%', () => {
    const al = alignChars('学习中文', '学习中文');
    expect(al.matched).toBe(4);
    expect(al.accuracy).toBe(100);
    expect(al.chars.every((c) => c.status === 'correct')).toBe(true);
    expect(al.extras).toEqual([]);
  });

  it('substitution is detected with what was said', () => {
    const al = alignChars('学习', '学些');
    expect(al.matched).toBe(1);
    const sub = al.chars.find((c) => c.status === 'substituted');
    expect(sub && sub.status === 'substituted' ? sub.said : null).toBe('些');
    expect(al.accuracy).toBeLessThan(100);
  });

  it('an omission is MISSING, not a cascade of positional mismatches', () => {
    // old positional diff: 你学习中文 vs 您学习中文 scored 4/5 with wrong mapping.
    // Levenshtein: exactly one substitution, everything else aligned.
    const al = alignChars('你学习中文', '您学习中文');
    const subs = al.chars.filter((c) => c.status === 'substituted');
    expect(subs).toHaveLength(1);
    expect(al.matched).toBe(4);
  });

  it('extra chars are counted separately and penalized, not merged into the target', () => {
    const al = alignChars('学习', '学习学习');
    expect(al.matched).toBe(2);
    expect(al.extras).toEqual(['学', '习']);
    expect(al.accuracy).toBeLessThan(100);
    expect(al.accuracy).toBeGreaterThan(0);
  });

  it('empty transcript → everything missing, accuracy 0 (honest)', () => {
    const al = alignChars('学习', '');
    expect(al.accuracy).toBe(0);
    expect(al.chars.every((c) => c.status === 'missing')).toBe(true);
  });
});

describe('scoreSyllableTone — per-syllable production scoring', () => {
  it('a clean high-flat contour scores high on tone 1', () => {
    const seg = Array.from({ length: 8 }, () => ({ level: 5 }));
    const s = scoreSyllableTone('妈', 1, seg);
    expect(s.score).toBeGreaterThanOrEqual(85);
    expect(s.verdict).toBe('good');
    expect(s.diagnosis).toBeNull();
  });

  it('a rising contour scores high on tone 2 but badly on tone 4', () => {
    const rise = Array.from({ length: 8 }, (_, i) => ({ level: 2.5 + (i / 7) * 2.5 }));
    const t2 = scoreSyllableTone('麻', 2, rise);
    const t4 = scoreSyllableTone('骂', 4, rise);
    expect(t2.score).toBeGreaterThanOrEqual(80);
    expect(t4.score).toBeLessThan(60);
    expect(t4.verdict).toBe('off');
    expect(t4.diagnosis).toBeTruthy();
    expect(t4.tip).toBeTruthy();
  });

  it('a falling contour scores high on tone 4', () => {
    const fall = Array.from({ length: 8 }, (_, i) => ({ level: 5 - (i / 7) * 3.5 }));
    const s = scoreSyllableTone('骂', 4, fall);
    expect(s.score).toBeGreaterThanOrEqual(85);
  });

  it('half-third (low, no rise) is forgiven for tone 3', () => {
    const low = Array.from({ length: 8 }, () => ({ level: 1.8 }));
    const s = scoreSyllableTone('马', 3, low);
    expect(s.score).toBeGreaterThanOrEqual(70);
  });

  it('too few points → no-data with a retry tip, never a fake score', () => {
    const s = scoreSyllableTone('吗', 5, [{ level: 3 }]);
    expect(s.verdict).toBe('no-data');
    expect(s.score).toBe(0);
    expect(s.tip).toBeTruthy();
  });
});

describe('evaluateSpeech — the full report card', () => {
  const tones4 = [3, 2, 4, 4]; // 学习中文
  const levelsPerfect = [1, 2, 2, 3, 4, 4].map((l, i) => ({ t: i * 0.2, level: l }));

  it('produces overall + tone score + char accuracy together', () => {
    const ev = evaluateSpeech('学习中文', tones4, '学习中文', levelsPerfect);
    expect(ev.inputs.transcript).toBe(true);
    expect(ev.inputs.pitch).toBe(true);
    expect(ev.charAccuracy).toBe(100);
    expect(typeof ev.toneScore).toBe('number');
    expect(ev.overall).toBeGreaterThan(0);
    expect(ev.overall).toBeLessThanOrEqual(100);
    expect(ev.syllables).toHaveLength(4);
    expect(ev.grade.label).toBeTruthy();
  });

  it('missing chars surface in the numbered error list', () => {
    const ev = evaluateSpeech('学习中文', tones4, '学习', levelsPerfect);
    expect(ev.charAccuracy).toBeLessThan(100);
    expect(ev.errors.some((e) => e.includes('中') || e.includes('文'))).toBe(true);
  });

  it('no transcript degrades honestly to pitch-only (charAccuracy null)', () => {
    const ev = evaluateSpeech('学习中文', tones4, null, levelsPerfect);
    expect(ev.charAccuracy).toBeNull();
    expect(ev.toneScore).not.toBeNull();
    expect(ev.overall).toBe(ev.toneScore);
    expect(ev.errors.some((e) => e.includes('No transcript'))).toBe(true);
  });

  it('grade bands cover the scale', () => {
    expect(gradeBand(95).tone).toBe('jade');
    expect(gradeBand(80).tone).toBe('jade');
    expect(gradeBand(66).tone).toBe('ochre');
    expect(gradeBand(30).tone).toBe('cinnabar');
  });
});

describe('decodeAsrError — every code carries WHY + numbered fixes', () => {
  const kinds: AsrErrorKind[] = [
    'not-allowed',
    'service-not-allowed',
    'audio-capture',
    'no-speech',
    'aborted',
    'network',
    'language-not-supported',
    'no-support',
    'mic-unavailable',
    'timeout',
    'unknown',
  ];

  it('all known kinds decode with title, why, and ≥1 fix step', () => {
    for (const k of kinds) {
      const info = decodeAsrError(k);
      expect(info.title).toBeTruthy();
      expect(info.why).toBeTruthy();
      expect(info.fixes.length).toBeGreaterThanOrEqual(1);
      expect(typeof info.retryable).toBe('boolean');
    }
  });

  it('permission denial names the browser recovery paths (address bar)', () => {
    const info = decodeAsrError('not-allowed');
    expect(info.fixes.join(' ')).toMatch(/address bar/i);
  });

  it('raw event codes route through the same decoder', () => {
    const info = decodeAsrEventError({ error: 'no-speech' });
    expect(info.kind).toBe('no-speech');
    const unknown = decodeAsrEventError(undefined);
    expect(unknown.kind).toBe('unknown');
  });

  it('asrBrowserSupport never throws and reports a hint', () => {
    const sup = asrBrowserSupport();
    expect(typeof sup.supported).toBe('boolean');
    if (!sup.supported) expect(sup.hint).toBeTruthy();
  });
});
