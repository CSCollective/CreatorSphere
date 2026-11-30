// Phone layout: every page fits the screen (no sideways scroll), headings aren't clipped,
// the booking dialog stays inside the screen, and inputs are 16px (iOS zooms the page on smaller ones).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, openPage } from './kit.js';

const fake = {
  session: null,
  tables: {
    crew: [{ id: 'c1', name: 'Ana', status: '', bio: '', photo_url: null }],
    products: [{ id: 'p1', cat: 'print', name: 'A Very Long Product Name For A Small Screen', price_amount: 5, price_from: false, digital: false, blurb: 'b', description: 'd', specs: [], images: [] }],
    projects: [{ id: 'j1', title: 'Loop Rollout', client: 'Loop Mobility', year: '2026', blurb: 'City launch', image: null, custom_html: null }],
    project_services: [{ project_id: 'j1', service_id: 'eng' }],
    project_crew: [{ project_id: 'j1', crew_id: 'c1' }],
    services: [{ id: 'eng', name: 'Systems Engineering', short: 'Engineering', hue: 340, blurb: '', subs: [] }],
  },
  rpc: {},
};
const LOGIC = `(() => { for (const el of document.querySelectorAll('body *')) { const k = Object.keys(el).find(x => x.startsWith('__reactFiber$')); if (!k) continue; for (let f = el[k]; f; f = f.return) { const L = f.stateNode && f.stateNode.logic; if (L && L.viewProduct) return L; } } return null; })()`;

let server, browser;
before(async () => { server = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const widths = (p) => p.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }));

for (const W of [320, 390]) {
  test(`${W}px: pages fit the screen and headings are not clipped`, async () => {
    const page = await openPage(browser, 'index.html', fake);
    await page.setViewportSize({ width: W, height: 800 });
    await page.waitForFunction(`(() => { const L = ${LOGIC}; return L && L.state.data === 'ok'; })()`);
    const stops = [['home', 'L.go("home")'], ['crew', 'L.go("crew")'], ['about', 'L.go("about")'], ['store', 'L.go("store")'], ['door', 'L.go("door")'],
      ['service page', 'L.go("eng")'], ['product', 'L.viewProduct("p1")']];
    for (const [name, js] of stops) {
      await page.evaluate(`(() => { const L = ${LOGIC}; ${js}; })()`);
      await page.waitForTimeout(250);
      const w = await widths(page);
      assert.ok(w.sw <= W, `${name}: page is ${w.sw}px wide on a ${W}px screen`);
    }
    await page.evaluate(`(() => { ${LOGIC}.go("eng"); })()`);
    await page.waitForSelector('h1.cs-h1');
    const h1 = await page.$eval('h1.cs-h1', (e) => ({ sw: e.scrollWidth, cw: e.clientWidth, r: e.getBoundingClientRect().right }));
    assert.ok(h1.sw <= h1.cw + 1 && h1.r <= W, `service title fits: ${JSON.stringify(h1)}`);
    await page.close();
  });
}

test('390px: the booking dialog fits and its fields are 16px', async () => {
  const page = await openPage(browser, 'index.html', fake);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.waitForFunction(`(() => { const L = ${LOGIC}; return L && L.state.data === 'ok'; })()`);
  await page.evaluate(`(() => { ${LOGIC}.openBook(); })()`);
  await page.waitForSelector('.cs-book');
  const box = await page.$eval('.cs-book', (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, b: r.bottom }; });
  assert.ok(box.l >= 0 && box.r <= 390 && box.b <= 800, JSON.stringify(box));
  const fields = await page.$$eval('.cs-book input, .cs-book textarea', (els) => els.map((e) => ({ r: e.getBoundingClientRect().right, fs: getComputedStyle(e).fontSize })));
  assert.ok(fields.length >= 3);
  for (const f of fields) assert.ok(f.r <= 390 && f.fs === '16px', JSON.stringify(f));
  await page.close();
});

test('desktop keeps the two-column service page', async () => {
  const page = await openPage(browser, 'index.html', fake);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForFunction(`(() => { const L = ${LOGIC}; return L && L.state.data === 'ok'; })()`);
  await page.evaluate(`(() => { ${LOGIC}.go("eng"); })()`);
  await page.waitForSelector('.cs-split');
  assert.equal(await page.$eval('.cs-split', (e) => getComputedStyle(e).gridTemplateColumns.split(' ').length), 2);
  await page.close();
});
