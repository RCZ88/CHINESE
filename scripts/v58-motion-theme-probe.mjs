/**
 * Motion + theme forensics (V5.8 verification).
 *
 *  1. THEME — night vs day: with a dark colorScheme context (Twilight) vs a
 *     light one (Dawn), the rendered home page must differ substantially.
 *  2. MOTION — two consecutive frames ~1s apart on /atlas:
 *       animated world → frames differ (koi swam, rigs swayed);
 *       reduced-motion world → frames identical (frozen, static frame only).
 */
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';

function diffRatio(a, b) {
  const da = PNG.sync.read(readFileSync(a)).data;
  const db = PNG.sync.read(readFileSync(b)).data;
  let diff = 0;
  let n = 0;
  for (let i = 0; i < da.length; i += 4 * 5) {
    n++;
    if (Math.abs(da[i] - db[i]) > 8 || Math.abs(da[i + 1] - db[i + 1]) > 8 || Math.abs(da[i + 2] - db[i + 2]) > 8) diff++;
  }
  return +(diff / n).toFixed(4);
}

const browser = await chromium.launch();

// --- 1. theme flip ------------------------------------------------------
{
  const night = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark' });
  const np = await night.newPage();
  await np.goto('http://localhost:3457/', { waitUntil: 'networkidle' });
  await np.waitForTimeout(900);
  const isDark = await np.evaluate(() => document.documentElement.classList.contains('dark'));
  await np.screenshot({ path: '/tmp/v58-shots/theme-twilight.png' });
  await night.close();

  const day = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
  const dp = await day.newPage();
  await dp.goto('http://localhost:3457/', { waitUntil: 'networkidle' });
  await dp.waitForTimeout(900);
  const isLight = await dp.evaluate(() => !document.documentElement.classList.contains('dark'));
  await dp.screenshot({ path: '/tmp/v58-shots/theme-dawn.png' });
  await day.close();

  const themeDiff = diffRatio('/tmp/v58-shots/theme-twilight.png', '/tmp/v58-shots/theme-dawn.png');
  console.log(`${isDark && isLight && themeDiff > 0.25 ? 'PASS' : 'FAIL'}  theme flip (dark=${isDark}, light=${isLight}, pixel diff=${themeDiff})`);
}

// --- 2. motion freeze -----------------------------------------------------
async function framePair(reduced) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    ...(reduced ? { reducedMotion: 'reduce' } : {}),
  });
  const page = await ctx.newPage();
  await page.goto('http://localhost:3457/atlas', { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `/tmp/v58-shots/motion-${reduced ? 'frozen' : 'live'}-a.png` });
  await page.waitForTimeout(1100);
  await page.screenshot({ path: `/tmp/v58-shots/motion-${reduced ? 'frozen' : 'live'}-b.png` });
  await ctx.close();
  return diffRatio(`/tmp/v58-shots/motion-${reduced ? 'frozen' : 'live'}-a.png`, `/tmp/v58-shots/motion-${reduced ? 'frozen' : 'live'}-b.png`);
}

const liveDiff = await framePair(false);
const frozenDiff = await framePair(true);
const liveOk = liveDiff > 0.02;
const frozenOk = frozenDiff < 0.002;
console.log(`${liveOk ? 'PASS' : 'FAIL'}  animated world: consecutive frames differ (diff=${liveDiff}) — koi swim, rigs sway`);
console.log(`${frozenOk ? 'PASS' : 'FAIL'}  reduced-motion world: consecutive frames identical (diff=${frozenDiff}) — cleanly paused`);
await browser.close();
process.exit(liveOk && frozenOk ? 0 : 1);
