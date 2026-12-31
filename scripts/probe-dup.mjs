import { chromium } from 'playwright';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto('http://localhost:3457/learn', { waitUntil: 'networkidle' });
await page.waitForTimeout(800);
const info = await page.evaluate(() => {
  const navs = Array.from(document.querySelectorAll('nav[aria-label="Primary navigation"]'));
  const bars = Array.from(document.querySelectorAll('[data-tour="pinned-bar"]'));
  const describe = (el) => {
    const path = [];
    let n = el;
    while (n && n !== document.body) {
      const cls = (n.className && typeof n.className === 'string') ? n.className.split(' ').slice(0, 2).join('.') : n.tagName;
      path.unshift(`${n.tagName.toLowerCase()}${cls ? '.' + cls : ''}`);
      n = n.parentElement;
    }
    return path.join(' > ');
  };
  return {
    navs: navs.map(describe),
    bars: bars.map(describe),
    bodyChildren: Array.from(document.body.children).map((c) => c.tagName + '.' + String(c.className).split(' ').slice(0, 3).join('.')),
  };
});
console.log(JSON.stringify(info, null, 2));
await browser.close();
