import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto('http://localhost:3457/review', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
const info = await page.evaluate(() => {
  const cards = Array.from(document.querySelectorAll('.glass-card')).slice(0, 6);
  return cards.map((el) => ({
    cls: el.className.slice(0, 60),
    bg: getComputedStyle(el).backgroundColor,
    blur: getComputedStyle(el).backdropFilter,
    parent: el.parentElement?.tagName + '.' + String(el.parentElement?.className ?? '').slice(0, 30),
  }));
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
