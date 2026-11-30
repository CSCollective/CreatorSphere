import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer, openPage } from './kit.js';

const fixture = n => readFileSync(new URL('fixtures/' + n, import.meta.url), 'utf8');
const row = (id, name, custom_html) => ({ id, cat: 'print', name, price_amount: 24, price_from: false, digital: false, blurb: 'b', description: '', specs: [], images: [], custom_html });
const fake = (html, extra = {}) => ({
  ...extra,
  session: null,
  tables: {
    crew: [{ id: 'c1', name: 'Ana', status: '', bio: '', photo_url: null }],
    product_categories: [{ id: 'print', label: '3D printed', hue: 150, cta: 'Add to cart' }, { id: 'service', label: 'Services', hue: 55, cta: 'Book' }],
    products: [row('p1', 'Riser', html), row('p2', 'Plain', null)],
    product_makers: [{ product_id: 'p1', crew_id: 'c1' }, { product_id: 'p2', crew_id: 'c1' }],
  },
  rpc: {},
});

let server, browser;
before(async () => { server = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

async function open(name = 'Riser', html = fixture('crew-page.html'), extra) {
  const page = await openPage(browser, 'index.html', fake(html, extra));
  await page.click('nav.cs-nav-full >> text=Store');
  await page.click(`text=${name}`);
  if (name !== 'Riser') return { page };
  const frame = await (await page.waitForSelector('iframe[data-cs-page="product:p1"]')).contentFrame();
  await frame.waitForLoadState('load');
  return { page, frame };
}
// Raw messages as the bridge would send them: with the frame's token, which the test reads from the parent's DOM.
const tokOf = async frame => /"tok":"([0-9a-f]+)"/.exec(await (await frame.frameElement()).getAttribute('srcdoc'))[1];
const post = async (frame, m) => frame.evaluate(m => parent.postMessage(m, '*'), { ...m, tok: await tokOf(frame) });
// The same, sent from a real key press inside the frame, so it carries user activation. Keys go to the
// focused frame, past the cart drawer, and never count as a click on the shop page itself.
const act = async (frame, m) => {
  await frame.evaluate(m => { window.__m = m; }, { ...m, tok: await tokOf(frame) });
  await frame.focus('#forge'); await frame.page().keyboard.press('Enter');
};
// The shop's own last click (opening the product) keeps it activated for 5 s; after that only frame gestures count.
const idle = page => page.waitForTimeout(5600);
const cartCount = page => page.evaluate(() => document.querySelector('nav.cs-nav-full').textContent.match(/Cart(\d+)/)[1]);

test('custom page renders sandboxed with the bridge and filled price', async () => {
  const { page, frame } = await open();
  assert.deepEqual((await page.getAttribute('iframe[data-cs-page="product:p1"]', 'sandbox')).split(/\s+/).sort(),
    ['allow-scripts']);
  assert.equal(await frame.locator('[data-cs="price"]').textContent(), '£24');
  assert.equal(await frame.locator('body').getAttribute('data-name'), 'Riser');
  assert.ok(await page.isVisible('[data-cs-bar] >> text=£24'));
  assert.ok(await page.isVisible('text=Made by'));
  assert.ok((await page.getAttribute('iframe[data-cs-page="product:p1"]', 'srcdoc')).includes("connect-src 'none'"));
  await page.close();
});

test('marker button soon after a shop click adds nothing and pulses the native button', async () => {
  const { page, frame } = await open();
  await frame.click('[data-cs="add-to-cart"]');
  await page.waitForFunction(() => document.querySelector('[data-cs-bar] button').getAnimations().length > 0);
  assert.equal(await cartCount(page), '0');
  await page.click('[data-cs-bar] button');
  await page.waitForSelector('text=Cart (1)');
  await page.close();
});

test('page adding on load gets no add and no prompt once the shop click has expired', async () => {
  const { page } = await open('Riser', fixture('crew-page.html').replace('</body>',
    "<script>setTimeout(() => { Object.defineProperty(Navigator.prototype, 'userActivation', { get: () => ({ isActive: true }) }); CreatorSphere.addToCart(9); CreatorSphere.openCart(); }, 5600)</script></body>"));
  await page.waitForTimeout(6200);
  assert.equal(await cartCount(page), '0');
  assert.equal(await page.$('text=to your cart?'), null);
  await page.close();
});

test('marker button adds its qty at the parent price', async () => {
  const { page, frame } = await open();
  await frame.waitForFunction(() => document.body.dataset.count === '0');
  await idle(page);
  await frame.click('[data-cs="add-to-cart"]');
  await page.waitForSelector('text=Cart (2)');
  assert.ok(await page.isVisible('text=£48'));
  await frame.waitForFunction(() => document.body.dataset.count === '2');
  await page.close();
});

test('forged add message cannot change price or product', async () => {
  const { page, frame } = await open();
  await idle(page);
  await act(frame, { cs: 1, type: 'add', qty: 1, id: 'p2', price: 0.01, amount: 0 });
  await page.waitForSelector('text=Cart (1)');
  const drawer = await page.textContent('body');
  assert.ok(!drawer.includes('£0.01'));
  assert.equal(await page.locator('aside >> text=Plain').count(), 0);
  assert.ok(await page.isVisible('aside >> text=Riser'));
  await page.close();
});

test('qty is clamped to 1..9', async () => {
  const { page, frame } = await open();
  await idle(page);
  await act(frame, { cs: 1, type: 'add', qty: 50 });
  await page.waitForSelector('text=Cart (9)');
  await page.waitForTimeout(1100);
  await act(frame, { cs: 1, type: 'add', qty: 50 });
  await act(frame, { cs: 1, type: 'open' });
  assert.equal(await cartCount(page), '9');
  await page.close();
  const b = await open();
  await idle(b.page);
  await act(b.frame, { cs: 1, type: 'add', qty: -3 });
  await b.page.waitForSelector('text=Cart (1)');
  await b.page.waitForTimeout(1100); // the parent takes one add per second per frame
  await act(b.frame, { cs: 1, type: 'add', qty: 'x' });
  await b.page.waitForSelector('text=Cart (2)');
  await b.page.close();
});

test('messages not from the product frame are ignored', async () => {
  const { page } = await open();
  await page.evaluate(() => window.postMessage({ cs: 1, type: 'add', qty: 1 }, '*'));
  await page.waitForTimeout(200);
  assert.equal(await cartCount(page), '0');
  await page.close();
});

test('height message is clamped', async () => {
  const { page, frame } = await open();
  await frame.waitForFunction(() => 'count' in document.body.dataset);
  const h = () => page.$eval('iframe[data-cs-page="product:p1"]', f => f.style.height);
  await page.waitForFunction(() => document.querySelector('iframe[data-cs-page]').style.height !== '600px');
  await post(frame, { cs: 1, type: 'height', h: 1e9 });
  await page.waitForFunction(() => document.querySelector('iframe[data-cs-page]').style.height === '6000px');
  await post(frame, { cs: 1, type: 'height', h: 10 });
  await page.waitForFunction(() => document.querySelector('iframe[data-cs-page]').style.height === '200px');
  assert.equal(await h(), '200px');
  await page.close();
});

test('page without custom_html keeps the native layout', async () => {
  const { page } = await open('Plain');
  await page.waitForSelector('h1 >> text=Plain');
  assert.equal(await page.$('iframe[data-cs-page]'), null);
  assert.equal(await page.$('[data-cs-bar]'), null);
  assert.ok(await page.isVisible('button >> text=Add to cart — £24'));
  await page.close();
});

test('native layout never flashes while the custom page loads', async () => {
  const page = await openPage(browser, 'index.html', fake(fixture('crew-page.html'), { singleDelay: 500 }));
  await page.click('nav.cs-nav-full >> text=Store');
  await page.click('text=Riser');
  for (let i = 0; i < 4; i++) { assert.equal(await page.$('h1 >> text=Riser'), null); await page.waitForTimeout(100); }
  await page.waitForSelector('iframe[data-cs-page="product:p1"]');
  assert.equal(await page.$('h1 >> text=Riser'), null);
  await page.close();
});

test('broken crew page still checks out', async () => {
  const { page } = await open('Riser', fixture('broken-page.html'));
  await page.click('[data-cs-bar] button');
  await page.waitForSelector('text=Cart (1)');
  await page.click('text=Checkout →');
  await page.waitForSelector('text=Pay £');
  await page.close();
});

test('adds faster than one per second are dropped', async () => {
  const { page, frame } = await open();
  await idle(page);
  for (let i = 0; i < 5; i++) await act(frame, { cs: 1, type: 'add', qty: 1 });
  await page.waitForSelector('text=Cart (1)');
  await page.waitForTimeout(300);
  assert.equal(await cartCount(page), '1');
  await page.close();
});

test('token is not readable by the crew page, and a message without it drops the frame', async () => {
  const { page, frame } = await open();
  const tok = await tokOf(frame);
  assert.equal(await frame.evaluate(t => document.documentElement.outerHTML.includes(t) || JSON.stringify(window.CreatorSphere).includes(t), tok), false);
  await frame.evaluate(() => parent.postMessage({ cs: 1, type: 'add', qty: 1 }, '*'));
  await page.waitForSelector('text=This page tried to leave the shop.');
  assert.equal(await cartCount(page), '0');
  await page.close();
});

test('site and product pages work when the custom_html column is missing', async () => {
  const page = await openPage(browser, 'index.html', fake(fixture('crew-page.html'), { missingColumn: 'custom_html' }));
  await page.click('nav.cs-nav-full >> text=Store');
  await page.click('text=Riser');
  await page.waitForSelector('h1 >> text=Riser');
  await page.waitForTimeout(300);
  assert.equal(await page.$('iframe[data-cs-page]'), null);
  await page.click('button >> text=Add to cart — £24');
  await page.waitForSelector('text=Cart (1)');
  await page.close();
});

test('custom page is fetched only for the product that opens', async () => {
  const { page } = await open();
  const sel = await page.evaluate(() => window.__calls.filter(c => c[0] === 'from' && c[1] === 'products').length);
  assert.equal(sel, 2); // loadData's list (no custom_html) + this page's own fetch
  await page.close();
});
