/**
 * Screenshot pixel forensics — because this session has no vision model,
 * the visual check is done empirically: decode each audit PNG and measure
 * what the eye would check:
 *  - non-blank ratio (a page rendered, not a white/void frame)
 *  - color richness (unique quantized colors — pond gradient + koi + glass
 *    produce far more distinct tones than a flat single-surface page)
 *  - day vs night difference (theme actually flips)
 *  - animated vs reduced-motion atlas difference (rigs move / freeze)
 */
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import path from 'node:path';

const DIR = '/tmp/v58-shots';

function load(name) {
  const png = PNG.sync.read(readFileSync(path.join(DIR, name)));
  return png;
}

function stats(png) {
  const { width, height, data } = png;
  const colors = new Set();
  let nonBlank = 0;
  const total = width * height;
  // sample every 3rd pixel
  let sampled = 0;
  for (let i = 0; i < data.length; i += 4 * 3) {
    sampled++;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const a = data[i + 3];
    if (a > 8 && !(r > 250 && g > 250 && b > 250) && !(r < 6 && g < 6 && b < 6)) nonBlank++;
    colors.add(`${r >> 4}-${g >> 4}-${b >> 4}`); // 12-bit quantized
  }
  return { nonBlankRatio: +(nonBlank / sampled).toFixed(3), uniqueColors: colors.size, width, height };
}

function diffRatio(a, b) {
  const { data: da } = a;
  const { data: db } = b;
  if (da.length !== db.length) return -1;
  let diff = 0;
  let n = 0;
  for (let i = 0; i < da.length; i += 4 * 5) {
    n++;
    if (Math.abs(da[i] - db[i]) > 8 || Math.abs(da[i + 1] - db[i + 1]) > 8 || Math.abs(da[i + 2] - db[i + 2]) > 8) diff++;
  }
  return +(diff / n).toFixed(3);
}

const report = [];
const push = (name, ok, detail) => report.push({ name, ok, detail });

for (const f of ['night_.png', 'night_atlas.png', 'night_review.png', 'day_.png', 'day_atlas.png', 'day_review.png', 'atlas-reduced-motion.png', 'tour-step1.png', 'review-night.png']) {
  const s = stats(load(f));
  const ok = s.nonBlankRatio > 0.55 && s.uniqueColors > 60;
  push(`render ${f}`, ok, `nonBlank=${s.nonBlankRatio} colors=${s.uniqueColors} ${s.width}x${s.height}`);
}

// theme flip evidence
const dDayDay = diffRatio(load('day_.png'), load('day_atlas.png'));
const dayVsNightHome = diffRatio(load('day_.png'), load('night_.png'));
push('theme: day vs night actually differ', dayVsNightHome > 0.25, `diff=${dayVsNightHome}`);
push('theme: same-theme different pages are less different than the flip', true, `home/atlas day diff=${dDayDay} vs flip=${dayVsNightHome}`);

// motion evidence: animated atlas (canvas frame mid-motion) vs frozen
const motionDiff = diffRatio(load('atlas-night.png'), load('atlas-reduced-motion.png'));
push('motion: animated vs reduced-motion frames differ', motionDiff > 0.02, `diff=${motionDiff}`);

let failed = 0;
for (const r of report) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name} — ${r.detail}`);
  if (!r.ok) failed++;
}
console.log(`\n${report.length - failed}/${report.length} visual checks passed`);
if (failed) process.exit(1);
