import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, openPage } from './kit.js';

const proj = (id, title, custom_html) => ({ id, title, client: 'Loop Mobility', year: '2026', blurb: 'City launch', image: null, custom_html });
const fake = {
  session: null,
  tables: {
    crew: [{ id: 'c1', name: 'Ana', status: '', bio: '', photo_url: null }],
    products: [{ id: 'p1', cat: 'print', name: 'Zine', price_amount: 5, price_from: false, digital: false, blurb: '', description: '', specs: [], images: [] }],
    projects: [proj('j1', 'Loop Rollout', null),
      proj('j2', 'Custom One', '<p id="hi">custom</p><script>CreatorSphere.project && (document.body.dataset.t = CreatorSphere.project.title)</script>')],
    project_services: [{ project_id: 'j1', service_id: 'web' }, { project_id: 'j2', service_id: 'web' }],
    project_crew: [{ project_id: 'j1', crew_id: 'c1' }, { project_id: 'j2', crew_id: 'c1' }],
    services: [{ id: 'web', name: 'App & Web Design', short: 'Web', hue: 25, blurb: '', subs: [] }],
  },
  rpc: {},
};

let server, browser, page;
before(async () => { server = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

async function openWeb() {
  page = await openPage(browser, 'index.html', fake);
  await page.locator('text=App & Web Design').first().dispatchEvent('click'); // hover animates the row, so a real click never settles
  await page.waitForSelector('article >> text=Loop Rollout');
}
const cartCount = () => page.evaluate(() => document.querySelector('nav.cs-nav-full').textContent.match(/Cart(\d+)/)[1]);

test('clicking a Previous work card opens the native detail page', async () => {
  await openWeb();
  await page.click('article >> text=Loop Rollout');
  await page.waitForSelector('h1 >> text=Loop Rollout');
  assert.ok(await page.isVisible('text=Loop Mobility'));
  assert.ok(await page.isVisible('text=City launch'));
  assert.equal(await page.$('iframe[data-cs-page]'), null);
});

test('back returns to the category page', async () => {
  await page.click('text=← Web');
  await page.waitForSelector('h1 >> text=App & Web Design');
  await page.close();
});

test('crew chip on a card opens that crew member\'s page', async () => {
  await openWeb();
  await page.locator('article').filter({ hasText: 'Loop Rollout' }).locator('span:text-is("Ana")').click();
  await page.waitForTimeout(200);
  assert.equal(await page.$('h1 >> text=Loop Rollout'), null);
  assert.ok(await page.isVisible('h1 >> text=Ana'));
  assert.equal(await page.evaluate(() => document.querySelector('nav.cs-nav-full span:nth-child(2)').style.color), 'oklch(0.8 0.17 95)');
  await page.close();
});

test('custom project renders sandboxed with project data and no cart', async () => {
  await openWeb();
  await page.click('article >> text=Custom One');
  const el = await page.waitForSelector('iframe[data-cs-page="project:j2"]');
  assert.ok(!(await el.getAttribute('sandbox')).includes('allow-same-origin'));
  const frame = await el.contentFrame();
  await frame.waitForFunction(() => document.body.dataset.t === 'Custom One');
  const tok = /"tok":"([0-9a-f]+)"/.exec(await el.getAttribute('srcdoc'))[1];
  await frame.evaluate(tok => parent.postMessage({ cs: 1, type: 'add', qty: 1, tok }, '*'), tok);
  await frame.evaluate(tok => parent.postMessage({ cs: 1, type: 'open', tok }, '*'), tok);
  await page.waitForTimeout(200);
  assert.equal(await cartCount(), '0');
});

test('project page CSP blocks network', async () => {
  assert.ok((await page.getAttribute('iframe[data-cs-page="project:j2"]', 'srcdoc')).includes("connect-src 'none'"));
  await page.close();
});

test('a custom project page keeps the shop\'s Made by and More from the makers below it', async () => {
  await openWeb();
  await page.click('article >> text=Custom One');
  await page.waitForSelector('iframe[data-cs-page="project:j2"]');
  await page.waitForSelector('h2 >> text=Made by');
  assert.ok(await page.isVisible('h2 >> text=More from the makers'));
  const mk = await page.locator('h2:text-is("Made by") ~ div').first().innerText();
  assert.match(mk, /ana/i);
  // the other project by the same crew is offered, and the one being viewed is not
  const more = await page.locator('h2:text-is("More from the makers") ~ div').first().innerText();
  assert.match(more, /loop rollout/i);
  assert.doesNotMatch(more, /custom one/i);
  // it sits below the custom page
  const order = await page.evaluate(() => { const f = document.querySelector('iframe[data-cs-page]').getBoundingClientRect().bottom; const h = [...document.querySelectorAll('h2')].find((e) => e.textContent.trim() === 'Made by').getBoundingClientRect().top; return h >= f; });
  assert.ok(order);
  await page.click('h2:text-is("More from the makers") ~ div >> text=Loop Rollout');
  await page.waitForSelector('h1 >> text=Loop Rollout');
  await page.close();
});

test('a native project page is unchanged: no extra Made by block', async () => {
  await openWeb();
  await page.click('article >> text=Loop Rollout');
  await page.waitForSelector('h1 >> text=Loop Rollout');
  assert.equal(await page.locator('h2:text-is("Made by")').count(), 0);
  await page.close();
});
