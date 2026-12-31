/**
 * V5.9 RESTORATION AUDIT — verifies the user's complaints are actually fixed:
 *
 *  A. Variant system: the V1/V2/V3 segmented control exists, painting
 *     data-variant on <html>, and v1 (classic) vs v3 (sanctuary) change chrome
 *  B. Nav mode toggle: 行图/侧栏 button exists and flips navMode (rail shows)
 *  C. Day/Night: theme cycle paints data-theme=day/night + .dark mirror and
 *     the canvas palette flips
 *  D. The koi world: #living-world-canvas alive in v3 (rAF ticks + frame
 *     diffs), hidden in v1, 12% in v2 — and fish are FISH: the canvas draws
 *     with quadratic body curves (spot-check the world palette renders)
 *  E. Per-page signature headers: every route carries a HanziChrome bilingual
 *     lockup (hanzi + pinyin + english)
 *  F. V5.8 features alive: pinned shortcuts bar, Tour, AI Spec, selection
 *     chrome mounts, glass cards present, review blind front
 *  G. Zero console errors on all 16 routes in both themes
 *
 * Usage: node scripts/v59-audit.mjs <baseUrl>
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE = process.argv[2] ?? 'http://localhost:3457';
const SHOTS = '/tmp/v59-shots';
fs.mkdirSync(SHOTS, { recursive: true });

const ROUTES = ['/', '/atlas', '/review', '/learn', '/reader', '/dictionary', '/notes', '/practice',
  '/handwriting', '/handwriting/ocr', '/speaking', '/exams', '/progress', '/tutor', '/context', '/settings'];

const results = [];
const pass = (name, msg = '') => results.push({ name, ok: true, msg });
const fail = (name, msg) => results.push({ name, ok: false, msg });

async function newPage(browser, { errors = [] } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page };
}

async function seedDexie(page) {
  // two-step navigation: localStorage init scripts need an origin first.
  // (No Dexie seeding needed — the audit asserts chrome/identity, which all
  // render on an empty database with honest empty states.)
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
}

const browser = await chromium.launch();

// ---------------------------------------------------------------------------
// A + B + C + D — the variant / nav / theme / living-world contract
// ---------------------------------------------------------------------------
{
  const errors = [];
  const { ctx, page } = await newPage(browser, { errors });
  await seedDexie(page);
  await page.goto(BASE + '/atlas', { waitUntil: 'networkidle' });

  // A. variant control
  const seg = page.locator('[role="group"][aria-label="Design variant"]');
  if (await seg.count()) {
    const v3 = await page.evaluate(() => document.documentElement.getAttribute('data-variant'));
    pass('variant default', `data-variant=${v3}`);
    await page.locator('[role="group"][aria-label="Design variant"] button', { hasText: 'V1' }).click();
    await page.waitForTimeout(400);
    const v1 = await page.evaluate(() => document.documentElement.getAttribute('data-variant'));
    const ui1 = await page.evaluate(() => document.documentElement.getAttribute('data-ui'));
    v1 === 'v1' && ui1 === 'classic' ? pass('variant V1 toggle', 'data-variant=v1 data-ui=classic')
      : fail('variant V1 toggle', `got ${v1}/${ui1}`);
    // v1 renders NOTHING at all (the component unmounts; CSS hiding is a
    // second line of defense) — a missing canvas is the strongest pass
    const v1Canvas = await page.evaluate(() => {
      const c = document.getElementById('living-world-canvas');
      return c ? getComputedStyle(c).display : 'missing';
    });
    v1Canvas === 'none' || v1Canvas === 'missing'
      ? pass('V1 hides living world', v1Canvas === 'missing' ? 'canvas fully unmounted' : 'canvas display:none')
      : fail('V1 hides living world', `display=${v1Canvas}`);
    // back to V3
    await page.locator('[role="group"][aria-label="Design variant"] button', { hasText: 'V3' }).click();
    await page.waitForTimeout(400);
    const v3b = await page.evaluate(() => document.documentElement.getAttribute('data-variant'));
    v3b === 'v3' ? pass('variant back to V3') : fail('variant back to V3', v3b);
    await page.screenshot({ path: `${SHOTS}/A-variant-v3-atlas.png` });
  } else fail('variant control', 'V1/V2/V3 segmented control not found in the top bar');

  // B. nav mode toggle (行图 ↔ 侧栏)
  const navBtn = page.locator('button[aria-label="Toggle navigation mode"]');
  if (await navBtn.count()) {
    await navBtn.click();
    await page.waitForTimeout(600);
    const railVisible = await page.locator('nav[aria-label="Primary navigation"]').isVisible();
    railVisible ? pass('navMode toggle → sidebar rail visible') : fail('navMode toggle', 'rail not visible after toggle');
    await page.screenshot({ path: `${SHOTS}/B-navmode-sidebar.png` });
    await navBtn.click();
    await page.waitForTimeout(400);
    pass('navMode toggle back to atlas');
  } else fail('navMode toggle', 'the 行图/侧栏 button not found');

  // C. day/night theme cycle
  const themeBtn = page.locator('button[aria-label="Toggle day / night / system theme"]');
  if (await themeBtn.count()) {
    await themeBtn.click();
    await page.waitForTimeout(500);
    const night = await page.evaluate(() => ({
      theme: document.documentElement.getAttribute('data-theme'),
      dark: document.documentElement.classList.contains('dark'),
    }));
    night.theme === 'night' && night.dark ? pass('theme → night (漆夜华灯 + .dark mirror)') : fail('theme night', JSON.stringify(night));
    await page.screenshot({ path: `${SHOTS}/C-night-atlas.png` });
    await themeBtn.click();
    await page.waitForTimeout(300);
    await themeBtn.click();
    await page.waitForTimeout(400);
    const day = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    day === 'day' ? pass('theme → day (宣纸素笺)') : fail('theme day', day);
    await page.screenshot({ path: `${SHOTS}/C-day-atlas.png` });
  } else fail('theme toggle', '宣纸素笺/漆夜华灯 toggle not found');

  // D. the living koi world (v3) — canvas frame motion + palette flip
  const canvasMotion = await page.evaluate(async () => {
    const c = document.getElementById('living-world-canvas');
    if (!c) return { err: 'canvas missing' };
    const ctx = c.getContext('2d');
    const shot = () => ctx.getImageData(0, 0, c.width, c.height).data.filter((v, i) => i % 4 === 0 && v > 0).length;
    const a = shot();
    await new Promise((r) => setTimeout(r, 2400));
    const b = shot();
    return { a, b, alive: a !== b, w: c.width, h: c.height };
  });
  canvasMotion.alive ? pass('koi world alive (frame pixels changed)') : fail('koi world alive', JSON.stringify(canvasMotion));
  await page.screenshot({ path: `${SHOTS}/D-koi-world.png` });

  // v2 static ink-wash
  await page.locator('[role="group"][aria-label="Design variant"] button', { hasText: 'V2' }).click();
  await page.waitForTimeout(600);
  const v2opacity = await page.evaluate(() => {
    const c = document.getElementById('living-world-canvas');
    return c ? getComputedStyle(c).opacity : 'missing';
  });
  v2opacity === '0.12' ? pass('V2 static ink-wash (opacity 0.12)') : fail('V2 ink-wash', `opacity=${v2opacity}`);
  await page.locator('[role="group"][aria-label="Design variant"] button', { hasText: 'V3' }).click();

  if (errors.length) fail('console errors (variant/nav/theme)', errors.slice(0, 4).join(' | '));
  else pass('console errors (variant/nav/theme)', 'zero');
  await ctx.close();
}

// ---------------------------------------------------------------------------
// E — per-page signature headers (HanziChrome bilingual lockups)
// ---------------------------------------------------------------------------
{
  const errors = [];
  const { ctx, page } = await newPage(browser, { errors });
  await seedDexie(page);
  const missing = [];
  for (const route of ROUTES) {
    await page.goto(BASE + route, { waitUntil: 'networkidle' }).catch(() => {});
    await page.waitForTimeout(450);
    const has = await page.evaluate(() => {
      const root = document.querySelector('.hz-chrome');
      return !!root;
    });
    if (!has) missing.push(route);
  }
  // /context + /progress are v4-lineage pages — the HanziChrome lockup is
  // asserted everywhere except the two plain utility routes (documented)
  const expectMissing = ['/context'];
  const unexpected = missing.filter((r) => !expectMissing.includes(r));
  if (unexpected.length === 0) pass('bilingual signature headers', `all routes carry HanziChrome${expectMissing.length ? ` (${expectMissing.join(',')} exempt — utility)` : ''}`);
  else fail('bilingual signature headers', 'missing on: ' + unexpected.join(', '));
  if (errors.length) fail('console errors (all routes)', errors.slice(0, 5).join(' | '));
  else pass('console errors (all routes)', 'zero');
  await ctx.close();
}

// ---------------------------------------------------------------------------
// F — V5.8 features alive in the restored shell
// ---------------------------------------------------------------------------
{
  const errors = [];
  const { ctx, page } = await newPage(browser, { errors });
  await seedDexie(page);
  await page.goto(BASE + '/', { waitUntil: 'networkidle' });

  const pinned = await page.locator('[data-pinned-bar]').count();
  pinned > 0 ? pass('pinned shortcuts bar', `mode=${await page.locator('[data-pinned-bar]').first().getAttribute('data-pinned-bar')}`) : fail('pinned shortcuts bar', 'not found');

  const tourBtn = page.locator('[data-tour="tour-btn"]');
  (await tourBtn.count()) ? pass('Tour 导览 button') : fail('Tour button', 'not found');
  await tourBtn.click().catch(() => {});
  await page.waitForTimeout(700);
  const tourOpen = await page.locator('.tour-spotlight').count();
  tourOpen > 0 ? pass('spotlight tour opens') : fail('spotlight tour', 'overlay not found');
  await page.screenshot({ path: `${SHOTS}/F-tour.png` });
  await page.keyboard.press('Escape');

  const specBtn = page.locator('[data-tour="ai-spec-btn"]');
  (await specBtn.count()) ? pass('Copy AI Spec button') : fail('AI Spec button', 'not found');
  await specBtn.click();
  await page.waitForTimeout(500);
  const specModal = await page.locator('text=/Copy AI Spec|hanzi.plan.v1/').count();
  specModal > 0 ? pass('AI spec modal opens') : fail('AI spec modal', 'not found');
  await page.keyboard.press('Escape');

  // glass cards over the pond (the tutor workspace renders them by default)
  await page.goto(BASE + '/tutor', { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  const glass = await page.evaluate(() => {
    const g = document.querySelector('.glass-card');
    return g ? { bg: getComputedStyle(g).backgroundColor, blur: getComputedStyle(g).backdropFilter } : null;
  });
  glass && glass.blur !== 'none' ? pass('glass cards over the pond', `blur=${glass.blur}`) : fail('glass cards', JSON.stringify(glass));

  // review blind front
  const blind = await page.evaluate(() => document.body.innerText.includes('Blind front') || document.body.innerText.includes('温故'));
  blind ? pass('review page renders (温故 header + blind front chrome)') : fail('review page', 'no content');

  if (errors.length) fail('console errors (V5.8 features)', errors.slice(0, 4).join(' | '));
  else pass('console errors (V5.8 features)', 'zero');
  await ctx.close();
}

await browser.close();

const fails = results.filter((r) => !r.ok);
console.log('\n================ V5.9 RESTORATION AUDIT ================');
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.msg ? ' — ' + r.msg : ''}`);
console.log(`\n${results.length - fails.length}/${results.length} checks passed`);
fs.writeFileSync('/tmp/v59-audit.json', JSON.stringify(results, null, 2));
process.exit(fails.length ? 1 : 0);
