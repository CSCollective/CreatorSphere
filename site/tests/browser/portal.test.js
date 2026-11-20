import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer, openPage } from './kit.js';

const probe = readFileSync(new URL('fixtures/probe.html', import.meta.url));
const PATH = 'demo/' + 'a'.repeat(24) + '.html';
const fake = {
  session: null,
  tables: {
    crew: [{ id: 'c1', name: 'Ana', status: '', bio: '', photo_url: null }],
    // index.html's productVals needs at least one product to render.
    products: [{ id: 'p1', cat: 'print', name: 'Zine', price_amount: 5, price_from: false, digital: false, blurb: '', description: '', specs: [], images: [] }],
  },
  rpc: {
    crew_has_pin: true,
    crew_login: { ok: true, crew_id: 'c1', token: 't' },
    crew_session: { ok: true, crew_id: 'c1' },
    crew_my_products: { ok: true, products: [] },
    crew_my_projects: { ok: true, projects: [] },
    crew_list_demos: { ok: true, demos: [{ id: 'd1', title: 'Loop app', note: '', expires_at: null, revoked_at: null, has_file: true,
      shares: ['client@x.com'], views: [{ email: 'client@x.com', at: '2026-11-20T10:00:00Z' }] }] },
    crew_demo_upload_ticket: { ok: true, path: PATH },
    crew_save_demo: args => ({ ok: true, demo: { id: 'd1', title: args.p_data.title, note: '', expires_at: null, revoked_at: null, has_file: true,
      shares: ['client@x.com'], views: [{ email: 'client@x.com', at: '2026-11-20T10:00:00Z' }] } }),
  },
};
const FILE_INPUT = 'input[type=file][accept=".html,text/html"]';

let server, browser, page;
before(async () => {
  server = await startServer(); browser = await chromium.launch();
  page = await openPage(browser, 'index.html', fake);
  await page.click('.cs-door');
  await page.click('text=Ana');
  await page.fill('input[aria-label="PIN"]', '123456');
  await page.press('input[aria-label="PIN"]', 'Enter');
});
after(async () => { await browser?.close(); server?.stop(); });

test('Demos section renders a demo with its shares and views', async () => {
  await page.waitForSelector('text=Client');
  await page.click('text=Loop app');
  assert.ok(await page.isVisible('text=client@x.com'));
  assert.ok(await page.isVisible('text=Recent views'));
});

test('picking a file shows a sandboxed preview', async () => {
  await page.setInputFiles(FILE_INPUT, { name: 'd.html', mimeType: 'text/html', buffer: probe });
  const frame = page.locator('iframe[title="Demo preview"]');
  await frame.waitFor({ state: 'attached' });
  assert.ok(!(await frame.getAttribute('sandbox')).includes('allow-same-origin'));
  assert.ok((await frame.getAttribute('srcdoc')).includes('Content-Security-Policy'));
});

test('save uploads through a ticket then saves the path', async () => {
  await page.click('button:text-is("Save")');
  await page.waitForSelector('text=Saved ✓');
  const calls = await page.evaluate(() => window.__calls);
  const ti = calls.findIndex(c => c[0] === 'rpc' && c[1] === 'crew_demo_upload_ticket');
  const ui = calls.findIndex(c => c[0] === 'upload');
  const si = calls.findIndex(c => c[0] === 'rpc' && c[1] === 'crew_save_demo');
  assert.ok(ti >= 0 && ti < ui && ui < si, `order ${ti} ${ui} ${si}`);
  assert.deepEqual(calls[ui].slice(1), [PATH, 'd.html', { contentType: 'text/html' }]);
  assert.equal(calls[si][2].p_data.path, PATH);
  assert.equal(calls[si][2].p_id, 'd1');
});

test('a non-html file is refused', async () => {
  await page.setInputFiles(FILE_INPUT, { name: 'x.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
  await page.waitForSelector('text=Pick a single .html file.');
});
