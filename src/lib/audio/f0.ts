/**
 * HANZI LAB — acoustic F0 (pitch) analysis for the Speaking & Tone Studio.
 *
 * Autocorrelation pitch tracking over recorded PCM frames, then speaker-relative
 * normalization onto the Chao 5-level tone scale (1 low .. 5 high) computed
 * from each speaker's own pitch range. Pure DSP functions, unit-testable.
 */

export type F0Point = { t: number; hz: number };

/** Detect F0 per frame via autocorrelation. Returns time (s) + hz points. */
export function extractF0(
  samples: Float32Array,
  sampleRate: number,
  opts: { minHz?: number; maxHz?: number; frameMs?: number; hopMs?: number; silenceThreshold?: number } = {},
): F0Point[] {
  const minHz = opts.minHz ?? 70;
  const maxHz = opts.maxHz ?? 400;
  const frameLen = Math.floor((opts.frameMs ?? 40) / 1000 * sampleRate);
  const hop = Math.floor((opts.hopMs ?? 10) / 1000 * sampleRate);
  const silence = opts.silenceThreshold ?? 0.008;
  const points: F0Point[] = [];

  for (let start = 0; start + frameLen <= samples.length; start += hop) {
    const frame = samples.subarray(start, start + frameLen);
    // energy gate
    let energy = 0;
    for (let i = 0; i < frame.length; i++) energy += frame[i] * frame[i];
    const rms = Math.sqrt(energy / frame.length);
    if (rms < silence) continue;
    const f0 = autocorrelate(frame, sampleRate, minHz, maxHz);
    if (f0 > 0) {
      points.push({ t: start / sampleRate, hz: f0 });
    }
  }
  return points;
}

function autocorrelate(buf: Float32Array, sampleRate: number, minHz: number, maxHz: number): number {
  const SIZE = buf.length;
  const rms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / SIZE);
  if (rms < 0.008) return -1;
  const c = new Float32Array(SIZE).fill(0);
  for (let lag = 0; lag < SIZE; lag++) {
    let sum = 0;
    for (let i = 0; i < SIZE - lag; i++) sum += buf[i] * buf[i + lag];
    c[lag] = sum;
  }
  let d = 0;
  while (d < SIZE - 1 && c[d] > c[d + 1]) d++;
  let maxval = -1;
  let maxpos = -1;
  for (let i = d; i < SIZE / 2; i++) {
    if (c[i] > maxval) {
      maxval = c[i];
      maxpos = i;
    }
  }
  if (maxval <= 0) return -1;
  // parabolic interpolation around the peak
  let T = maxpos;
  if (maxpos > 0 && maxpos < SIZE / 2 - 1) {
    const y1 = c[maxpos - 1];
    const y2 = c[maxpos];
    const y3 = c[maxpos + 1];
    const denom = 2 * y2 - y1 - y3;
    if (denom !== 0) T = maxpos + (0.5 * (y3 - y1)) / denom;
  }
  const hz = sampleRate / T;
  if (hz < minHz || hz > maxHz) return -1;
  return hz;
}

/** Convert hz values to Chao scale 1..5 relative to the speaker's range. */
export function toChaoScale(points: F0Point[], range?: { p10: number; p90: number }): { t: number; level: number }[] {
  if (points.length === 0) return [];
  const hzs = points.map((p) => p.hz).sort((a, b) => a - b);
  const p10 = range?.p10 ?? percentile(hzs, 0.1);
  const p90 = range?.p90 ?? percentile(hzs, 0.9);
  // Chao 1..5 linear in log-frequency (semitone-like) between p10..p90 with clamping
  return points.map((p) => {
    const logMin = Math.log2(p10 || 1);
    const logMax = Math.log2(p90 || p10 * 1.5 || 1);
    const v = (Math.log2(p.hz) - logMin) / (logMax - logMin || 1);
    const level = clamp(1 + 4 * v, 1, 5);
    return { t: p.t, level };
  });
}

function percentile(sorted: number[], q: number): number {
  const idx = Math.floor(q * (sorted.length - 1));
  return sorted[idx];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Smooth a Chao contour with a moving median (removes octave jitter). */
export function smoothLevels(levels: { t: number; level: number }[], window = 5): { t: number; level: number }[] {
  if (levels.length === 0) return [];
  const out: { t: number; level: number }[] = [];
  for (let i = 0; i < levels.length; i++) {
    const from = Math.max(0, i - Math.floor(window / 2));
    const to = Math.min(levels.length, i + Math.floor(window / 2) + 1);
    const slice = levels.slice(from, to).map((l) => l.level).sort((a, b) => a - b);
    out.push({ t: levels[i].t, level: slice[Math.floor(slice.length / 2)] });
  }
  return out;
}

/**
 * Synthesize the reference contour for a tone sequence on the Chao scale.
 * tone numbers per syllable: 1..5 (5 = neutral).
 */
export function referenceContour(tones: number[]): { startLevel: number; endLevel: number; tone: number }[] {
  return tones.map((tone) => {
    switch (tone) {
      case 1:
        return { startLevel: 5, endLevel: 5, tone };
      case 2:
        return { startLevel: 3, endLevel: 5, tone };
      case 3:
        return { startLevel: 2, endLevel: 1, tone: 3 };
      case 4:
        return { startLevel: 5, endLevel: 1, tone };
      default:
        return { startLevel: 3, endLevel: 3, tone: 5 };
    }
  });
}

/**
 * Plain-English coaching cue comparing learner contour against target tones.
 */
export function coachingCue(learnerLevels: { t: number; level: number }[], tones: number[]): string {
  if (!learnerLevels.length) return 'No pitch detected — try recording again closer to the microphone.';
  const segs = segmentBySyllable(learnerLevels, tones.length);
  const problems: string[] = [];
  segs.forEach((seg, i) => {
    const tone = tones[i];
    if (!seg || seg.length === 0) return;
    const first = seg[0];
    const last = seg[seg.length - 1];
    const delta = last.level - first.level;
    switch (tone) {
      case 1:
        if (Math.abs(delta) > 0.8) problems.push(`syllable ${i + 1}: keep tone 1 flat, it drifted ${delta > 0 ? 'up' : 'down'}`);
        break;
      case 2:
        if (delta < 0.5) problems.push(`syllable ${i + 1}: tone 2 must rise — end higher than you start`);
        break;
      case 3:
        if (delta > -0.3) problems.push(`syllable ${i + 1}: tone 3 should dip low before rising (or stay low)`);
        break;
      case 4:
        if (delta > -1) problems.push(`syllable ${i + 1}: tone 4 must fall sharply — drop your pitch decisively`);
        break;
      default:
        break; // neutral — no cue
    }
  });
  if (problems.length === 0) return 'Tone shapes match the targets — good control. Keep practicing with longer phrases.';
  return `Focus next: ${problems.slice(0, 2).join('; ')}.`;
}

function segmentBySyllable(levels: { t: number; level: number }[], syllableCount: number): { t: number; level: number }[][] {
  if (syllableCount <= 0) return [];
  const tMin = levels[0]?.t ?? 0;
  const tMax = levels[levels.length - 1]?.t ?? 1;
  const span = tMax - tMin || 1;
  const out: { t: number; level: number }[][] = Array.from({ length: syllableCount }, () => []);
  for (const l of levels) {
    const idx = Math.min(syllableCount - 1, Math.floor(((l.t - tMin) / span) * syllableCount));
    out[idx].push(l);
  }
  return out;
}
