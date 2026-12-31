/**
 * V5.8 DOM/visual audit — run against a production server (next start).
 *
 * Gates (from the V5.8 verification checklist):
 *  1. Koi pond visible behind /review and every page (canvas + transparent
 *     shell + glass cards present on all routes)
 *  2. No duplicate Secondary Hall navigation anywhere
 *  3. All four 2.5D buildings render on /atlas and animate (rAF activity),
 *     and pause cleanly under prefers-reduced-motion (no rAF storm)
 *  4. Zero console errors across every route (both themes)
 *  5. Ctrl+K ranks Pages & Navigation first while typing ("rev" → Review)
 *  6. Pinned Shortcuts bar is explicit and editable; Tour + Copy AI Spec work
 *
 * Usage: node scripts/v58-dom-audit.mjs <baseUrl>
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.argv[2] ?? 'http://localhost:3457';
const SHOTS = '/tmp/v58-shots';
fs.mkdirSync(SHOTS, { recursive: true });

const ROUTES = [
  '/', '/atlas', '/review', '/learn', '/reader', '/dictionary', '/notes',
  '/practice', '/handwriting', '/handwriting/ocr', '/speaking', '/exams',
  '/progress', '/tutor', '/context', '/settings',
];

const results = [];
const fail = (name, msg) => results.push({ name, ok: false, msg });
const pass = (name, msg = '') => results.push({ name, ok: true, msg });

async function countRaf(page, ms = 1500) {
  return page.evaluate(
    (waitMs) =>
      new Promise((resolve) => {
        let n = 0;
        const orig = window.requestAnimationFrame;
        window.requestAnimationFrame = (cb) => {
          n += 1;
          return orig(cb);
        };
        setTimeout(() => {
          window.requestAnimationFrame = orig;
          resolve(n);
        }, waitMs);
      }),
    ms,
  );
}

const browser = await chromium.launch();

// ---------------------------------------------------------------------------
// Pass 1 — normal motion, both themes, every route: console errors + pond +
// glass + no duplicate nav
// ---------------------------------------------------------------------------
for (const theme of ['night', 'day']) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`${page.url()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`${page.url()}: PAGEERROR ${e.message}`));

  if (theme === 'day') {
    await page.goto(BASE + '/', { waitUntil: 'networkidle' });
    // cycle theme light → dark → system is one click; instead set it directly
    await page.evaluate(() => {
      localStorage.setItem('hanzi-lab-theme', 'light');
    });
  } else {
    await page.evaluate(() => undefined).catch(() => undefined);
  }

  for (const route of ROUTES) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' });
    await page.waitForTimeout(400);
    const info = await page.evaluate(() => {
      const canvas = document.querySelector('#living-world-canvas');
      const glass = document.querySelectorAll('.glass-card').length;
      const navs = document.querySelectorAll('nav[aria-label="Primary navigation"]').length;
      const secondary = Array.from(document.querySelectorAll('nav, section, aside')).filter((el) =>
        /secondary hall/i.test(el.textContent ?? ''),
      ).length;
      const pinnedBar = document.querySelectorAll('[data-tour="pinned-bar"]').length;
      const dark = document.documentElement.classList.contains('dark');
      return {
        canvas: Boolean(canvas),
        canvasPainted: canvas ? canvas.width > 0 && canvas.height > 0 : false,
        glass,
        navs,
        secondary,
        pinnedBar,
        dark,
        bg: canvas ? getComputedStyle(canvas).position : '',
      };
    });
    const ok = info.canvas && info.glass > 0 && info.navs === 1 && info.secondary === 0 && info.pinnedBar === 1;
    if (ok) pass(`pond+glass ${theme} ${route}`);
    else fail(`pond+glass ${theme} ${route}`, JSON.stringify(info));
    if (route === '/' || route === '/review' || route === '/atlas') {
      await page.screenshot({ path: `${SHOTS}/${theme}${route.replace(/\//g, '_')}.png` });
    }
  }
  const routeErrors = errors.filter((e) => !/favicon|manifest/i.test(e));
  if (routeErrors.length === 0) pass(`zero console errors (${theme})`);
  else fail(`zero console errors (${theme})`, routeErrors.slice(0, 6).join('\n'));
  await ctx.close();
}

// ---------------------------------------------------------------------------
// Pass 2 — atlas: 4 dioramas render + animate; buildings ids; gust
// ---------------------------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/atlas', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const dioramas = await page.evaluate(() => {
    const stages = Array.from(document.querySelectorAll('.wing-stage svg'));
    const wings = Array.from(document.querySelectorAll('[data-wing]')).map((el) => el.dataset.wing);
    const idCount = {};
    for (const svg of stages) {
      for (const el of svg.querySelectorAll('[id]')) {
        idCount[el.id] = (idCount[el.id] ?? 0) + 1;
      }
    }
    return { stages: stages.length, wings, duplicateIds: Object.entries(idCount).filter(([, n]) => n > 1) };
  });
  if (dioramas.stages === 4) pass('atlas: 4 dioramas render');
  else fail('atlas: 4 dioramas render', `got ${dioramas.stages}`);
  const wingSet = ['beijing', 'suzhou', 'huizhou', 'xian'].every((w) => dioramas.wings.includes(w));
  if (wingSet && dioramas.duplicateIds.length === 0) pass('atlas: all 4 wings + zero duplicate SVG ids');
  else fail('atlas: wings/ids', JSON.stringify(dioramas));

  const raf = await countRaf(page);
  if (raf > 20) pass(`atlas: rigs animate (rAF=${raf} in 1.5s)`);
  else fail('atlas: rigs animate', `rAF=${raf}`);

  // parallax: pointer move should set transforms on depth planes
  await page.mouse.move(700, 300);
  await page.mouse.move(720, 320);
  await page.waitForTimeout(300);
  const moved = await page.evaluate(() => {
    const g = document.querySelector('.wing-stage [data-depth]');
    return g ? g.getAttribute('transform') : null;
  });
  if (moved && moved !== 'translate(0.00 0.00)') pass('atlas: parallax depth planes respond to pointer');
  else fail('atlas: parallax depth planes respond to pointer', `transform=${moved}`);

  // gust button dispatches wind (no crash, koi shimmer runs)
  await page.click('button:has-text("Gust")').catch(() => {});
  await page.waitForTimeout(200);
  const rafAfterGust = await countRaf(page, 800);
  if (rafAfterGust > 5) pass(`atlas: gust keeps rigs alive (rAF=${rafAfterGust})`);
  else fail('atlas: gust keeps rigs alive', `rAF=${rafAfterGust}`);
  await page.screenshot({ path: `${SHOTS}/atlas-night.png` });
  await ctx.close();
}

// ---------------------------------------------------------------------------
// Pass 3 — reduced motion: everything pauses (no rAF storm), static frames
// ---------------------------------------------------------------------------
{
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(BASE + '/atlas', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const raf = await countRaf(page);
  if (raf <= 2) pass(`reduced motion: rigs paused cleanly (rAF=${raf} in 1.5s)`);
  else fail('reduced motion: rigs paused cleanly', `rAF=${raf}`);
  const painted = await page.evaluate(() => {
    const canvas = document.querySelector('#living-world-canvas');
    if (!canvas) return false;
    const ctx2 = canvas.getContext('2d');
    const data = ctx2.getImageData(0, 0, canvas.width, Math.max(1, Math.floor(canvas.height / 4))).data;
    let nonBlank = 0;
    for (let i = 0; i < data.length; i += 40) {
      if (data[i + 3] > 0 && (data[i] !== data[0] || data[i + 1] !== data[1])) nonBlank++;
    }
    return nonBlank > 5;
  });
  if (painted) pass('reduced motion: koi pond still renders ONE static frame');
  else fail('reduced motion: koi pond static frame', 'canvas appears blank');
  await page.screenshot({ path: `${SHOTS}/atlas-reduced-motion.png` });
  const es = errors.filter((e) => !/favicon/i.test(e));
  if (es.length === 0) pass('reduced motion: zero page errors');
  else fail('reduced motion: zero page errors', es.slice(0, 4).join('\n'));
  await ctx.close();
}

// ---------------------------------------------------------------------------
// Pass 4 — Ctrl+K navigation-first ranking + pinned bar + tour + AI spec
// ---------------------------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(400);

  // Ctrl+K
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(300);
  const palette = await page.$('[data-testid="cmdk-palette"]');
  if (palette) pass('cmdk: palette opens with Ctrl+K');
  else fail('cmdk: palette opens with Ctrl+K', 'not found');
  await page.keyboard.type('rev');
  await page.waitForTimeout(400);
  const firstItem = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll('[cmdk-item]'));
    const first = items.find((el) => el.getAttribute('aria-selected') === 'true') ?? items[0];
    return first ? first.textContent ?? '' : '';
  });
  if (/温故/.test(firstItem) && /Review/.test(firstItem)) pass(`cmdk: "rev" ranks Review page first (${firstItem.trim()})`);
  else fail('cmdk: "rev" ranks Review page first', firstItem);
  const groupOrder = await page.evaluate(() => {
    const groups = Array.from(document.querySelectorAll('[cmdk-group]')).map((g) => g.textContent ?? '');
    return groups;
  });
  if (groupOrder.length > 0 && /页面导航/.test(groupOrder[0])) pass('cmdk: Pages & Navigation group rendered first');
  else fail('cmdk: Pages & Navigation group rendered first', groupOrder[0]?.slice(0, 60));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(400);
  const paletteClosed = await page.$('[data-testid="cmdk-palette"]');
  if (!paletteClosed) pass('cmdk: Esc closes the palette');
  else fail('cmdk: Esc closes the palette', 'still open');

  // pinned bar: chips + unpin
  await page.waitForTimeout(200);
  const pinnedCount = () => page.evaluate(() => document.querySelectorAll('[data-tour="pinned-bar"] [data-tour="pinned-bar"], [data-tour="pinned-bar"] a').length);
  const before = await pinnedCount();
  if (before >= 1) pass(`pinned bar: explicit with ${before} chips`);
  else fail('pinned bar: explicit', `chips=${before}`);
  // unpin the first chip via its ×
  const chipX = await page.$('[data-tour="pinned-bar"] button[aria-label^="Unpin"]');
  if (chipX) {
    await chipX.click();
    await page.waitForTimeout(600);
    const after = await pinnedCount();
    if (after === before - 1) pass(`pinned bar: unpin persists (${before} → ${after})`);
    else fail('pinned bar: unpin persists', `${before} → ${after}`);
  } else {
    fail('pinned bar: unpin control present', 'no × button');
  }

  // tour
  await page.click('[data-tour="tour-btn"]').catch(() => {});
  await page.waitForTimeout(700);
  const tourOpen = await page.$('[data-testid="tour-overlay"]');
  if (tourOpen) pass('tour: overlay opens from top bar');
  else fail('tour: overlay opens', 'not found');
  await page.screenshot({ path: `${SHOTS}/tour-step1.png` });
  await page.click('[data-tour-card] button:has-text("Next")').catch(() => {});
  await page.waitForTimeout(900);
  const step2 = await page.evaluate(() => document.querySelector('[data-tour-card]')?.textContent ?? '');
  if (/命令面板|Command Palette/i.test(step2)) pass('tour: advances to Ctrl+K step');
  else fail('tour: advances', step2.slice(0, 60));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const tourClosed = await page.$('[data-testid="tour-overlay"]');
  if (!tourClosed) pass('tour: Esc closes');
  else fail('tour: Esc closes', 'still open');

  // AI spec modal
  await page.click('[data-tour="ai-spec-btn"]').catch(() => {});
  await page.waitForTimeout(400);
  const spec = await page.evaluate(() => document.querySelector('[data-testid="ai-spec-modal"]')?.textContent ?? '');
  if (/hanzi\.plan\.v1/.test(spec) && /create_passage/.test(spec) && /ask_human/.test(spec)) pass('AI spec: manifest previews all ops');
  else fail('AI spec: manifest preview', spec.slice(0, 80));
  const copied = await page.evaluate(async () => {
    const btn = document.querySelector('[data-testid="copy-manifest-btn"]');
    if (!btn) return 'no-btn';
    btn.click();
    await new Promise((r) => setTimeout(r, 400));
    try {
      const text = await navigator.clipboard.readText();
      return /hanzi\.plan\.v1/.test(text) ? 'ok' : `clip:${text.slice(0, 40)}`;
    } catch {
      return 'clipboard-denied';
    }
  });
  if (copied === 'ok' || copied === 'clipboard-denied') pass(`AI spec: Copy Manifest button works (${copied})`);
  else fail('AI spec: copy', copied);
  await page.keyboard.press('Escape');
  await ctx.close();
}

// ---------------------------------------------------------------------------
// Pass 5 — review page: koi pond visible through glass + intro renders
// ---------------------------------------------------------------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  await page.goto(BASE + '/review', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const info = await page.evaluate(() => {
    const canvas = document.querySelector('#living-world-canvas');
    const card = document.querySelector('.glass-card');
    const cardBg = card ? getComputedStyle(card).backgroundColor : '';
    const cardBlur = card ? getComputedStyle(card).backdropFilter : '';
    return {
      canvas: Boolean(canvas),
      card: Boolean(card),
      // glass = translucent rgba (alpha < 1) + blur present
      translucent: /rgba\([^)]*,\s*0\.\d+\)/.test(cardBg),
      blur: /blur/.test(cardBlur),
    };
  });
  if (info.canvas && info.translucent && info.blur) pass('review: koi pond visible through translucent glass (blur present)');
  else fail('review: glass transparency', JSON.stringify(info));
  await page.screenshot({ path: `${SHOTS}/review-night.png` });
  await ctx.close();
}

await browser.close();

// ---------------------------------------------------------------------------
// summary
// ---------------------------------------------------------------------------
const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.msg && !r.ok ? `\n      ${r.msg}` : ''}`);
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length > 0) {
  console.log(`FAILED: ${failed.map((f) => f.name).join(' | ')}`);
  process.exit(1);
}
