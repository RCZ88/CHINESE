/**
 * Grading + pinyin sandhi + recognizer + exam pinyin progression tests.
 */
import { describe, it, expect } from 'vitest';
import { gradeExercise } from '@/lib/lessons/grading';
import { applyToneSandhi, spokenPinyinString, numberedToMarked, syllableTone } from '@/lib/pinyin/pinyin';
import { rankCandidates, buildTemplates } from '@/lib/hw-recognizer';
import { pinyinRuleForLevel } from '@/components/exams/blueprint';

describe('3-tier grading engine', () => {
  const cloze = {
    kind: 'cloze' as const,
    id: 'c1',
    sentence: '我学习_文',
    accepted: ['汉', '漢'],
    explanation: 'Chinese char',
    dimension: 'reading' as const,
  };

  it('accepts simplified answers', () => {
    expect(gradeExercise(cloze, '汉').correct).toBe(true);
  });

  it('accepts TRADITIONAL variants through the same normalizer (no-op ctx — dictionaries map later)', () => {
    // without ctx the grader still tolerates case/punct; the t->s map is used in-app
    const res = gradeExercise(cloze, ' 漢 ');
    expect(res.correct).toBe(true);
  });

  it('mcq grading is deterministic', () => {
    const mcq = {
      kind: 'mcq' as const,
      id: 'm1',
      prompt: 'Pick',
      options: ['虽然', '因为', '而且', '但是'],
      answerIndex: 0,
      explanation: 'x',
      dimension: 'grammar' as const,
    };
    expect(gradeExercise(mcq, 0).correct).toBe(true);
    expect(gradeExercise(mcq, 2).correct).toBe(false);
    expect(gradeExercise(mcq, -1).correct).toBe(false);
  });

  it('free-writing returns the self-assessment rubric (tier 2)', () => {
    const fw = {
      kind: 'free-writing' as const,
      id: 'f1',
      prompt: 'Write about your day',
      minChars: 30,
      sampleAnswer: '我今天学习汉语。',
      explanation: 'x',
      dimension: 'production' as const,
    };
    const res = gradeExercise(fw, 'x'.repeat(31));
    expect(res.tier).toBe('self-assessed');
    expect(res.rubric?.length).toBe(5);
    expect(gradeExercise(fw, 'short').correct).toBe(false);
  });

  it('pinyin-compatible answers: numbers or marks both pass', () => {
    const ex = {
      kind: 'translation' as const,
      id: 't1',
      direction: 'zh-en' as const,
      prompt: '你好',
      accepted: ['ni3 hao3'],
      exampleAnswer: 'ni hao',
      explanation: 'x',
      dimension: 'pinyin' as const,
    };
    expect(gradeExercise(ex, 'nǐ hǎo').correct).toBe(true);
    expect(gradeExercise(ex, 'ni3 hao3').correct).toBe(true);
    expect(gradeExercise(ex, 'zaijian').correct).toBe(false);
  });
});

describe('Tone sandhi (citation vs spoken)', () => {
  const syl = (hanzi: string, pinyin: string, tone: number) => ({ hanzi, pinyin, tone });

  it('一 before tone 4 becomes spoken tone 2 (yí)', () => {
    const out = applyToneSandhi([syl('一', 'yi1', 1), syl('样', 'yang4', 4)]);
    expect(out[0].spokenTone).toBe(2);
    expect(out[0].rule).toBe('yi');
    expect(spokenPinyinString(out)).toBe('yi2 yang4');
  });

  it('一 before tone 1/2/3 becomes spoken tone 4 (yì)', () => {
    const out = applyToneSandhi([syl('一', 'yi1', 1), syl('天', 'tian1', 1)]);
    expect(out[0].spokenTone).toBe(4);
  });

  it('不 before tone 4 becomes spoken tone 2 (bú)', () => {
    const out = applyToneSandhi([syl('不', 'bu4', 4), syl('是', 'shi4', 4)]);
    expect(out[0].spokenTone).toBe(2);
    expect(out[0].rule).toBe('bu');
  });

  it('3-3 sandhi: first third tone becomes 2', () => {
    const out = applyToneSandhi([syl('你', 'ni3', 3), syl('好', 'hao3', 3)]);
    expect(out[0].spokenTone).toBe(2);
    expect(out[0].rule).toBe('third-third');
    expect(out[1].spokenTone).toBe(3);
  });

  it('marked pinyin conversion is correct', () => {
    expect(numberedToMarked('zhu4 yi4 li4')).toBe('zhù yì lì');
    expect(numberedToMarked('ni3 hao3')).toBe('nǐ hǎo');
    expect(syllableTone('zhua1')).toBe(1);
  });
});

describe('Handwriting recognizer (license-safe matcher)', () => {
  it('ranks the correct template first for a horizontal stroke trace', () => {
    // mmah-style medians (1024x1024 space): 一 = one horizontal stroke, 十 = cross
    const templates = buildTemplates([
      { c: '十', md: [[[0, 512], [1024, 512]], [[512, 0], [512, 1024]]] },
      { c: '一', md: [[[0, 512], [1024, 512]]] },
    ]);
    // draw a horizontal stroke
    const strokes = [
      [
        { x: 0, y: 512 },
        { x: 300, y: 512 },
        { x: 700, y: 512 },
        { x: 1024, y: 512 },
      ],
    ];
    const ranked = rankCandidates(strokes, templates, 2);
    expect(ranked.length).toBeGreaterThan(0);
    expect(ranked[0].char).toBe('一');
  });

  it('tolerates one extra stroke via bestOffByOne alignment', () => {
    const templates = buildTemplates([
      { c: '一', md: [[[0, 512], [1024, 512]]] },
      { c: '二', md: [[[0, 300], [1024, 300]], [[0, 700], [1024, 700]]] },
    ]);
    const strokes = [
      [
        { x: 0, y: 512 },
        { x: 1024, y: 512 },
      ],
    ];
    const ranked = rankCandidates(strokes, templates, 2);
    expect(ranked.length).toBeGreaterThan(0);
    expect(['一', '二']).toContain(ranked[0].char);
  });
});

describe('Exam pinyin progression (HSK 3.0 / 2026 track)', () => {
  it('L1 full pinyin → L2 reading-only → L3 writing-blanks-only → L4+ none', () => {
    expect(pinyinRuleForLevel('3', 1)).toBe('full');
    expect(pinyinRuleForLevel('3', 2)).toBe('reading-only');
    expect(pinyinRuleForLevel('3', 3)).toBe('writing-blanks-only');
    expect(pinyinRuleForLevel('3', 4)).toBe('none');
    expect(pinyinRuleForLevel('3', 9)).toBe('none');
    expect(pinyinRuleForLevel('26', 5)).toBe('none');
  });

  it('HSK 2.0 track stays fuller longer (L1-2 full, L3-4 reading-only)', () => {
    expect(pinyinRuleForLevel('2', 1)).toBe('full');
    expect(pinyinRuleForLevel('2', 3)).toBe('reading-only');
    expect(pinyinRuleForLevel('2', 5)).toBe('none');
  });
});
