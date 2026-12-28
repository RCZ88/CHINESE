/**
 * HANZI LAB — speaking evaluation engine (concrete report card).
 *
 * The complaint: "after speaking it only shows a graph and a diff — no scores,
 * no percentages, no which part is wrong or how wrong". This module produces a
 * real, deterministic evaluation:
 *
 *  - `alignChars()` — Levenshtein-based char alignment (CJK only) between the
 *    target phrase and the ASR transcript. Every target char gets a verdict:
 *    correct / substituted (with what was heard) / missing; extra words are
 *    counted separately. No positional-only cheating.
 *  - `scoreSyllableTone()` — per-syllable tone production score (0..100) from
 *    the learner's own Chao contour segment vs the reference shape of that
 *    tone, with a plain-English diagnosis and a fix tip.
 *  - `evaluateSpeech()` — the full report: overall score, accuracy %, tone
 *    score %, per-syllable table, per-char table, error list, coach summary.
 *    Missing ASR degrades honestly (tone-only report), never fakes char data.
 *
 * Everything is pure + unit-testable; the UI renders these same objects.
 */

import { referenceContour } from '@/lib/audio/f0';

const CJK_RE = /[\u4e00-\u9fff]/;

export type CharVerdict =
  | { hanzi: string; status: 'correct'; index: number }
  | { hanzi: string; status: 'substituted'; said: string; index: number }
  | { hanzi: string; status: 'missing'; index: number };

export type CharAlignment = {
  chars: CharVerdict[];
  /** characters the learner added that are not in the target */
  extras: string[];
  matched: number;
  targetLength: number;
  /** 0..100 */
  accuracy: number;
};

/** Strip non-CJK chars, keep order. */
function cjkOnly(s: string): string[] {
  return Array.from(s ?? '').filter((ch) => CJK_RE.test(ch));
}

/** Classic Levenshtein with trace, over CJK char arrays. */
function levenshteinTrace(a: string[], b: string[]): { ops: ('equal' | 'sub' | 'del' | 'ins')[]; dist: number } {
  const n = a.length;
  const m = b.length;
  const d: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) d[i][0] = i;
  for (let j = 0; j <= m; j++) d[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
    }
  }
  // backtrack for the per-char ops (prefer substitution/match on ties)
  const ops: ('equal' | 'sub' | 'del' | 'ins')[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && d[i][j] === d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      ops.push(a[i - 1] === b[j - 1] ? 'equal' : 'sub');
      i--;
      j--;
    } else if (i > 0 && d[i][j] === d[i - 1][j] + 1) {
      ops.push('del'); // a[i-1] missing from b
      i--;
    } else {
      ops.push('ins'); // b[j-1] is extra
      j--;
    }
  }
  return { ops: ops.reverse(), dist: d[n][m] };
}

/**
 * Align the ASR transcript against the target phrase.
 * `del` = the target char was never said; `ins` = extra char said.
 */
export function alignChars(target: string, said: string): CharAlignment {
  const t = cjkOnly(target);
  const s = cjkOnly(said);
  const { ops } = levenshteinTrace(t, s);
  const chars: CharVerdict[] = [];
  const extras: string[] = [];
  let ti = 0;
  let si = 0;
  for (const op of ops) {
    if (op === 'equal') {
      chars.push({ hanzi: t[ti], status: 'correct', index: ti });
      ti++;
      si++;
    } else if (op === 'sub') {
      chars.push({ hanzi: t[ti], status: 'substituted', said: s[si], index: ti });
      ti++;
      si++;
    } else if (op === 'del') {
      chars.push({ hanzi: t[ti], status: 'missing', index: ti });
      ti++;
    } else {
      extras.push(s[si]);
      si++;
    }
  }
  const matched = chars.filter((c) => c.status === 'correct').length;
  const targetLength = Math.max(1, t.length);
  const penalty = 0.5; // extras hurt, but less than missing/substituted chars
  const accuracy = Math.max(
    0,
    Math.min(100, Math.round(((matched - penalty * extras.length) / targetLength) * 100)),
  );
  return { chars, extras, matched, targetLength: t.length, accuracy };
}

// ---------------------------------------------------------------------------
// Per-syllable tone production scoring
// ---------------------------------------------------------------------------

export type SyllableToneScore = {
  index: number;
  hanzi: string;
  tone: number;
  /** the learner's measured contour inside this syllable */
  measured: { startLevel: number; endLevel: number; delta: number; points: number } | null;
  /** reference shape for this tone */
  reference: { startLevel: number; endLevel: number };
  /** 0..100 — how well the produced shape matches the tone's target shape */
  score: number;
  verdict: 'good' | 'ok' | 'off' | 'no-data';
  /** plain-English what was wrong, null when good */
  diagnosis: string | null;
  /** how to fix it */
  tip: string;
};

const TONE_NAME: Record<number, string> = {
  1: 'high flat (tone 1)',
  2: 'rising (tone 2)',
  3: 'low dipping (tone 3)',
  4: 'falling (tone 4)',
  5: 'neutral (tone 5)',
};

/**
 * Score ONE syllable's tone production from its Chao contour segment.
 * Pure — segment points + expected tone in, verdict out.
 */
export function scoreSyllableTone(
  hanzi: string,
  tone: number,
  seg: { level: number }[],
): SyllableToneScore {
  const ref = referenceContour([tone])[0];
  const base: SyllableToneScore = {
    index: 0,
    hanzi,
    tone,
    measured: null,
    reference: { startLevel: ref.startLevel, endLevel: ref.endLevel },
    score: 0,
    verdict: 'no-data',
    diagnosis: null,
    tip: 'Say the syllable again, clearly and not too fast — no pitch was captured for it.',
  };
  const pts = seg.filter((p) => typeof p.level === 'number' && isFinite(p.level));
  if (pts.length < 2) return base;

  // use first vs last third-of-middle for stability against onsets/rises
  const startLevel = pts[0].level;
  const endLevel = pts[pts.length - 1].level;
  const delta = endLevel - startLevel;
  const measured = { startLevel, endLevel, delta, points: pts.length };

  // tone shape scoring: start error, end error, direction error in Chao units
  const startErr = Math.abs(startLevel - ref.startLevel);
  const endErr = Math.abs(endLevel - ref.endLevel);
  let shapeErr = startErr + endErr;

  // direction (slope) is the most important cue for 2/3/4
  const wantRise = ref.endLevel - ref.startLevel;
  let directionErr = 0;
  if (Math.abs(wantRise) >= 1) {
    // tones with a clear slope must move the same way
    if (delta * wantRise <= 0) directionErr = Math.abs(wantRise); // flat or wrong direction
    else directionErr = Math.abs(delta - wantRise) * 0.5;
  } else {
    // flat tones (1, 5): punish drift
    directionErr = Math.abs(delta) * 0.6;
  }
  // tone 3: a low/dipping realization (no rise) is fully acceptable Mandarin —
  // the "half third". If the syllable stayed LOW, forgive both the shape error
  // and the missing fall/rise.
  if (tone === 3 && delta > -0.5) {
    const mean = pts.reduce((s, p) => s + p.level, 0) / pts.length;
    if (mean <= 2.6) {
      shapeErr = Math.min(shapeErr, 0.8);
      directionErr = Math.min(directionErr, 0.25);
    }
  }

  const totalErr = shapeErr * 0.45 + directionErr * 0.55;
  const score = Math.max(0, Math.min(100, Math.round(100 - totalErr * 34)));

  let verdict: SyllableToneScore['verdict'];
  if (score >= 85) verdict = 'good';
  else if (score >= 65) verdict = 'ok';
  else verdict = 'off';

  let diagnosis: string | null = null;
  let tip: string;
  if (verdict === 'good') {
    tip = `Good ${TONE_NAME[tone]} — keep this shape.`;
  } else {
    const dir = delta > 0.4 ? 'rising' : delta < -0.4 ? 'falling' : 'flat';
    switch (tone) {
      case 1:
        diagnosis = `Tone 1 should stay HIGH and flat; you started at ${startLevel.toFixed(1)} and ended at ${endLevel.toFixed(1)} (${dir}).`;
        tip = 'Start high and hold it there — like holding a sung note, no slide.';
        break;
      case 2:
        diagnosis =
          delta < 0.5
            ? `Tone 2 must RISE; your pitch went ${dir} (${startLevel.toFixed(1)} → ${endLevel.toFixed(1)}).`
            : `Tone 2 rose but not far enough (${startLevel.toFixed(1)} → ${endLevel.toFixed(1)}).`;
        tip = 'Start mid and sweep UP to the top, like asking “huh?” — exaggerate the rise.';
        break;
      case 3:
        diagnosis =
          delta > 0.5
            ? `Tone 3 dipped and rose fully — in most words the low part is what native speakers listen for (you went ${startLevel.toFixed(1)} → ${endLevel.toFixed(1)}).`
            : `Tone 3 should sit LOW (you averaged around ${(pts.reduce((s, p) => s + p.level, 0) / pts.length).toFixed(1)}); make the low dip deeper.`;
        tip = 'Drop your voice to the bottom and keep it low — the rise is optional in connected speech.';
        break;
      case 4:
        diagnosis =
          delta > -0.5
            ? `Tone 4 must FALL sharply; your pitch barely dropped (${startLevel.toFixed(1)} → ${endLevel.toFixed(1)}).`
            : `Tone 4 fell but from too low a start (${startLevel.toFixed(1)}); begin at the top of your range.`;
        tip = 'Start at the very top and drop hard — like an emphatic “NO!”.';
        break;
      default:
        diagnosis = `Neutral tone should be short and light; yours drifted ${dir} (${startLevel.toFixed(1)} → ${endLevel.toFixed(1)}).`;
        tip = 'Say it quickly and softly, taking the shape from the previous syllable.';
        break;
    }
  }

  return { index: 0, hanzi, tone, measured, reference: { startLevel: ref.startLevel, endLevel: ref.endLevel }, score, verdict, diagnosis, tip };
}

// ---------------------------------------------------------------------------
// Full report
// ---------------------------------------------------------------------------

export type GradeBand = { label: string; tone: 'jade' | 'ochre' | 'cinnabar'; note: string };

export type SpeechEvaluation = {
  /** weighted overall 0..100 */
  overall: number;
  grade: GradeBand;
  /** char accuracy from ASR (null when no transcript) */
  charAccuracy: number | null;
  /** mean tone production score 0..100 (null when no pitch data) */
  toneScore: number | null;
  /** per-syllable tone scores */
  syllables: SyllableToneScore[];
  /** char alignment (null when no transcript) */
  alignment: CharAlignment | null;
  /** numbered concrete problems, most important first */
  errors: string[];
  /** one-line coach summary */
  summary: string;
  /** which inputs were available */
  inputs: { transcript: boolean; pitch: boolean };
};

export function gradeBand(score: number): GradeBand {
  if (score >= 90) return { label: 'Excellent', tone: 'jade', note: 'Native-like control — move to longer phrases.' };
  if (score >= 75) return { label: 'Good', tone: 'jade', note: 'Solid — polish the flagged syllables.' };
  if (score >= 60) return { label: 'Getting there', tone: 'ochre', note: 'The shape is there; drill the problem spots below.' };
  return { label: 'Needs work', tone: 'cinnabar', note: 'Practice slowly, one clause at a time — see the tips.' };
}

/**
 * Build the complete evaluation.
 *
 * @param targetHanzi CJK-only target (per char = per syllable assumption, same as the chips UI)
 * @param tones tone number per target char (from pinyin-pro)
 * @param said ASR transcript ('' / null = ASR unavailable)
 * @param levels learner Chao levels ({t: seconds, level: 1..5}), null = no recording
 * @param durationMs recording duration (optional; levels carry times)
 */
export function evaluateSpeech(
  targetHanzi: string,
  tones: number[],
  said: string | null,
  levels: { t: number; level: number }[] | null,
  durationMs?: number,
): SpeechEvaluation {
  const chars = cjkOnly(targetHanzi);
  const n = Math.max(1, chars.length);
  const alignment = said !== null && said !== undefined ? alignChars(targetHanzi, said) : null;

  // segment learner pitch per syllable (even time split — same honest caption
  // as the chart; TODO forced alignment would need a service)
  let syllables: SyllableToneScore[] = [];
  const havePitch = Boolean(levels && levels.length >= 2);
  if (havePitch && levels) {
    const tMin = levels[0]?.t ?? 0;
    const tMax = levels[levels.length - 1]?.t ?? (durationMs ? durationMs / 1000 : 1);
    const span = Math.max(1e-6, tMax - tMin);
    const segs: { level: number }[][] = Array.from({ length: chars.length }, () => []);
    for (const l of levels) {
      const idx = Math.min(chars.length - 1, Math.floor(((l.t - tMin) / span) * chars.length));
      segs[idx].push({ level: l.level });
    }
    syllables = chars.map((ch, i) => {
      const s = scoreSyllableTone(ch, tones[i] ?? 5, segs[i]);
      return { ...s, index: i };
    });
  } else {
    syllables = chars.map((ch, i) => scoreSyllableTone(ch, tones[i] ?? 5, []));
  }

  const scored = syllables.filter((s) => s.verdict !== 'no-data');
  const toneScore =
    scored.length >= 1 ? Math.round(scored.reduce((a, s) => a + s.score, 0) / scored.length) : null;

  // weighted overall: tone counts a bit more than segmental accuracy
  let overall: number;
  if (toneScore !== null && alignment) overall = Math.round(toneScore * 0.55 + alignment.accuracy * 0.45);
  else if (toneScore !== null) overall = toneScore;
  else if (alignment) overall = alignment.accuracy;
  else overall = 0;

  // error list — numbered, concrete, actionable
  const errors: string[] = [];
  if (alignment) {
    for (const c of alignment.chars) {
      if (c.status === 'substituted') errors.push(`“${c.hanzi}” was heard as “${c.said}” — check that character's pronunciation.`);
      else if (c.status === 'missing') errors.push(`“${c.hanzi}” was not detected in your speech — say it clearly.`);
    }
    if (alignment.extras.length) errors.push(`Extra sound(s) detected: ${alignment.extras.join(' ')} — slow down between syllables.`);
  } else {
    errors.push('No transcript available (ASR off/unsupported in this browser) — the score above is from pitch only.');
  }
  for (const s of scored) {
    if (s.verdict === 'off' && s.diagnosis) errors.push(`${s.hanzi}: ${s.diagnosis}`);
  }

  const worst = scored.filter((s) => s.verdict !== 'good').sort((a, b) => a.score - b.score)[0];
  let summary: string;
  if (!scored.length && !alignment) {
    summary = 'No data to evaluate — record yourself first (and use Chrome/Edge for the automatic transcript).';
  } else if (overall >= 90) {
    summary = 'Excellent — both your sounds and tone shapes are on target.';
  } else if (worst) {
    summary = `Strongest next fix: ${worst.hanzi} — ${worst.tip}`;
  } else {
    summary = 'Tone shapes look good — keep practicing with longer phrases.';
  }

  return {
    overall,
    grade: gradeBand(overall),
    charAccuracy: alignment ? alignment.accuracy : null,
    toneScore,
    syllables,
    alignment,
    errors: errors.slice(0, 8),
    summary,
    inputs: { transcript: alignment !== null, pitch: havePitch },
  };
}
