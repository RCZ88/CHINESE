/**
 * Direct koi-pond motion measurement: diff the #living-world-canvas pixels
 * at t and t+1.2s in-page (isolated from page overlays). Animated → the pond
 * changes (koi swim, caustics drift); reduced-motion → identical static frame.
 */
import { chromium } from 'playwright';

const browser = await chromium.launch();

async function canvasDelta(reduced) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: 'dark',
    ...(reduced ? { reducedMotion: 'reduce' } : {}),
  });
  const page = await ctx.newPage();
  await page.goto('http://localhost:3457/atlas', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const delta = await page.evaluate(async () => {
    const canvas = document.querySelector('#living-world-canvas');
    if (!canvas) return -1;
    const ctx2 = canvas.getContext('2d');
    const grab = () => ctx2.getImageData(0, 0, canvas.width, canvas.height).data;
    const a = grab();
    await new Promise((r) => setTimeout(r, 2400));
    const b = grab();
    let diff = 0;
    let n = 0;
    for (let i = 0; i < a.length; i += 4 * 7) {
      n++;
      if (Math.abs(a[i] - b[i]) > 4 || Math.abs(a[i + 1] - b[i + 1]) > 4 || Math.abs(a[i + 2] - b[i + 2]) > 4) diff++;
    }
    return +(diff / n).toFixed(4);
  });
  await ctx.close();
  return delta;
}

const live = await canvasDelta(false);
const frozen = await canvasDelta(true);
const liveOk = live > 0.003;
const frozenOk = frozen === 0;
console.log(`${liveOk ? 'PASS' : 'FAIL'}  koi pond animates (koi + caustics live): canvas pixels changed ${(live * 100).toFixed(2)}% in 2.4s (full canvas)`);
console.log(`${frozenOk ? 'PASS' : 'FAIL'}  koi pond freezes under reduced motion (delta=${frozen})`);
await browser.close();
process.exit(liveOk && frozenOk ? 0 : 1);
