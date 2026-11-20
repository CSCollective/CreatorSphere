import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, openPage } from './kit.js';

const RISER = { id: 'p1', name: 'Riser', cat: 'print', price_amount: 24, price_from: false, digital: false, blurb: 'b', description: '', specs: [],
  images: ['x'], makers: ['c1'], published: true, custom_html: null };
const LOOP = { id: 'j1', title: 'Loop', client: 'Loop Mobility', year: '2026', blurb: 'City launch', image: null, services: ['web'], crew: ['c1'], published: true, custom_html: null };
const fake = {
  session: null,
  tables: {
    crew: [{ id: 'c1', name: 'Ana', status: '', bio: '', photo_url: null }],
    products: [{ id: 'p0', cat: 'print', name: 'Zine', price_amount: 5, price_from: false, digital: false, blurb: '', description: '', specs: [], images: [] }],
  },
  rpc: {
    crew_has_pin: true,
    crew_login: { ok: true, crew_id: 'c1', token: 't' },
    crew_session: { ok: true, crew_id: 'c1' },
    crew_my_products: { ok: true, products: [RISER] },
    crew_my_projects: { ok: true, projects: [LOOP] },
    crew_list_demos: { ok: true, demos: [] },
    // Handlers are sent as source, so they rebuild the row from the request.
    crew_save_product: a => ({ ok: true, product: { id: 'p1', name: a.p_data.name, cat: a.p_data.cat, price_amount: Number(a.p_data.price_amount), price_from: a.p_data.price_from,
      digital: a.p_data.digital, blurb: a.p_data.blurb, description: a.p_data.description, specs: a.p_data.specs, images: a.p_data.images, makers: a.p_data.makers,
      published: a.p_publish, custom_html: a.p_data.custom_html || null } }),
    crew_save_project: a => ({ ok: true, project: { id: 'j1', title: a.p_data.title, client: a.p_data.client, year: a.p_data.year, blurb: a.p_data.blurb, image: null,
      services: a.p_data.services, crew: a.p_data.crew, published: a.p_publish, custom_html: a.p_data.custom_html || null } }),
  },
};
const CLIP = "Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => (window.__clip = t, Promise.resolve()) } });";
const GOOD = '<!doctype html><span data-cs="price"></span><button data-cs="add-to-cart">Buy</button>';
const NOPRICE = '<!doctype html><button data-cs="add-to-cart">Buy</button>';
const AREA = 'textarea[placeholder="Paste a full HTML page"]';
const PREVIEW = 'iframe[title="Custom page preview"]';
const saves = fn => page.evaluate(fn => window.__calls.filter(c => c[0] === 'rpc' && c[1] === fn), fn);

let server, browser, page;
before(async () => {
  server = await startServer(); browser = await chromium.launch();
  page = await openPage(browser, 'index.html', fake, CLIP);
  await page.click('.cs-door');
  await page.click('text=Ana');
  await page.fill('input[aria-label="PIN"]', '123456');
  await page.press('input[aria-label="PIN"]', 'Enter');
  await page.click('text=Riser');
  await page.waitForSelector(AREA);
});
after(async () => { await browser?.close(); server?.stop(); });

test('custom page field points to Workbench', async () => {
  assert.ok(await page.getByText('Designing a custom page? Use Workbench.').isVisible());
});

test('pasting a page shows a sandboxed preview that reports ready', async () => {
  await page.fill(AREA, GOOD);
  await page.waitForSelector('text=Preview ready ✓');
  assert.ok(!(await page.getAttribute(PREVIEW, 'sandbox')).includes('allow-same-origin'));
});

test('publish is blocked until the preview handshake', async () => {
  // Navigates its frame away before load, so the srcdoc bridge never sends `ready`.
  await page.fill(AREA, GOOD + "<script>location.replace('about:blank')</script>");
  await page.click('text=Save changes');
  await page.waitForSelector('text=Publishing needs the preview to load');
  await page.waitForTimeout(300);
  assert.ok(await page.isVisible('text=Publishing needs the preview to load'));
  assert.equal((await saves('crew_save_product')).length, 0);
});

test('missing marker blocks publish and names it', async () => {
  await page.fill(AREA, NOPRICE);
  await page.waitForSelector('text=Preview loaded, but missing data-cs="price"');
  await page.click('text=Save changes');
  await page.waitForSelector('text=Publishing needs the preview to load');
  assert.equal((await saves('crew_save_product')).length, 0);
});

test('stale ready from an older revision is ignored', async () => {
  await page.fill(AREA, NOPRICE + ' ');
  await page.waitForSelector('text=missing data-cs="price"');
  const frame = await (await page.$(PREVIEW)).contentFrame();
  await frame.evaluate(() => parent.postMessage({ cs: 1, type: 'ready', rev: 0, marks: { cart: true, price: true } }, '*'));
  await page.waitForTimeout(200);
  assert.ok(await page.isVisible('text=missing data-cs="price"'));
  await page.click('text=Save changes');
  await page.waitForSelector('text=Publishing needs the preview to load');
  assert.equal((await saves('crew_save_product')).length, 0);
});

test('publish sends custom_html after a good handshake', async () => {
  await page.fill(AREA, GOOD);
  await page.waitForSelector('text=Preview ready ✓');
  await page.click('text=Save changes');
  await page.waitForSelector('text=Saved ✓');
  const s = await saves('crew_save_product');
  assert.equal(s.length, 1);
  assert.equal(s[0][2].p_data.custom_html, GOOD); assert.equal(s[0][2].p_publish, true);
});

test('publish twice without editing the page', async () => {
  assert.ok(await page.isVisible('text=Preview ready ✓'));
  await page.click('text=Save changes');
  await page.waitForFunction(() => window.__calls.filter(c => c[1] === 'crew_save_product').length === 2);
  await page.waitForSelector('text=Saved ✓');
  assert.ok(!(await page.isVisible('text=Publishing needs the preview to load')));
});

test('save draft is not gated', async () => {
  await page.fill(AREA, '<p>no markers</p>');
  await page.click('text=Unpublish');
  await page.waitForFunction(() => window.__calls.filter(c => c[1] === 'crew_save_product').length === 3);
  const s = await saves('crew_save_product');
  assert.equal(s[2][2].p_publish, false); assert.equal(s[2][2].p_data.custom_html, '<p>no markers</p>');
});

test('upload rejects non-html and >200 KB files', async () => {
  const input = 'input[type=file][accept=".html,text/html"]';
  await page.setInputFiles(input, { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
  await page.waitForSelector('text=Pick a single .html file.');
  await page.setInputFiles(input, { name: 'big.html', mimeType: 'text/html', buffer: Buffer.alloc(204801, 'x') });
  await page.waitForSelector('text=Custom page is over 200 KB.');
  await page.setInputFiles(input, { name: 'ok.html', mimeType: 'text/html', buffer: Buffer.from(GOOD) });
  await page.waitForSelector('text=Preview ready ✓');
  assert.equal(await page.inputValue(AREA), GOOD);
});

test('Copy prompt copies the contract plus listing JSON', async () => {
  await page.click('text=Copy prompt');
  await page.waitForSelector('text=Prompt copied');
  const clip = await page.evaluate(() => window.__clip);
  assert.ok(clip.includes('data-cs="add-to-cart"'));
  assert.ok(clip.includes('"name": "Riser"') && clip.includes('"price": "£24"'));
  assert.ok(!clip.includes('custom_html'));
});

test('project editor has the same field without the marker gate', async () => {
  await page.click('text=Close ✕');
  await page.click('text=Loop');
  assert.ok(await page.getByText('Designing a custom page? Use Workbench.').isVisible());
  await page.fill(AREA, '<p>x</p>');
  await page.waitForSelector('text=Preview ready ✓');
  await page.click('text=Save changes');
  await page.waitForFunction(() => window.__calls.some(c => c[1] === 'crew_save_project'));
  const s = await saves('crew_save_project');
  assert.equal(s[0][2].p_data.custom_html, '<p>x</p>'); assert.equal(s[0][2].p_publish, true);
});
