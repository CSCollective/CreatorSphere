import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { startServer, openPage } from './kit.js';

const probe = readFileSync(new URL('fixtures/probe.html', import.meta.url), 'utf8');
const fake = {
  session: { user: { email: 'client@x.com' } },
  tables: { demos: [{ id: 'abc', title: 'Loop app', path: 'demo/aa.html' }] },
  files: { 'demo/aa.html': probe },
  rpc: { client_log_view: { ok: true } },
};
// Only the top page: the sandboxed frame has no storage to write to.
const init = "if (window === window.top) sessionStorage.setItem('cs-crew-session', 'secret');";

let server, browser, page;
before(async () => {
  server = await startServer(); browser = await chromium.launch();
  page = await openPage(browser, 'demo.html#abc', fake, init);
  await page.waitForSelector('#demo[srcdoc]', { state: 'attached' });
});
after(async () => { await browser?.close(); server?.stop(); });

test('iframe is sandboxed without allow-same-origin', async () => {
  const sb = await page.getAttribute('#demo', 'sandbox');
  assert.deepEqual(sb.split(/\s+/).sort(), ['allow-forms', 'allow-modals', 'allow-popups', 'allow-popups-to-escape-sandbox', 'allow-scripts']);
});

test('CSP meta comes after doctype, first inside head', async () => {
  const doc = await page.getAttribute('#demo', 'srcdoc');
  assert.match(doc, /^<!doctype html><meta http-equiv="Content-Security-Policy"/);
  const f = page.frameLocator('#demo');
  assert.equal(await f.locator('head > :first-child').getAttribute('http-equiv'), 'Content-Security-Policy');
});

test('localStorage shim works inside the frame', async () => {
  assert.equal(await page.frameLocator('#demo').locator('body').getAttribute('data-ls'), 'v');
});

test('parent sessionStorage is unreachable from the frame', async () => {
  assert.equal(await page.frameLocator('#demo').locator('body').getAttribute('data-leak'), 'blocked');
});

test('top bar shows the title and logs a view', async () => {
  assert.ok(await page.isVisible('text=Loop app'));
  assert.ok(await page.isVisible('text=Log out'));
  const calls = await page.evaluate(() => window.__calls);
  assert.ok(calls.some(c => c[0] === 'rpc' && c[1] === 'client_log_view' && c[2].p_demo_id === 'abc'));
});

test('no session goes to client.html', async () => {
  const p = await openPage(browser, 'demo.html#abc', { ...fake, session: null });
  await p.waitForURL(/\/client\.html$/);
  assert.ok(p.url().endsWith('/client.html'));
});

test('unknown id shows the unavailable message', async () => {
  const p = await openPage(browser, 'demo.html#zzz', fake);
  await p.waitForSelector("text=This demo isn't available");
  assert.equal(await p.locator('#demo[srcdoc]').count(), 0);
});

test('page chrome never mentions Claude', async () => {
  const outer = (await page.content()).replace(/srcdoc="[^"]*"/, '');
  assert.doesNotMatch(outer, /claude/i);
});

const fixed = readFileSync(new URL('fixtures/fixed-app.html', import.meta.url), 'utf8');
const boxRect = (p) => p.frameLocator('#demo').locator('div').first().evaluate(b => { const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });

test('a fixed-size demo wider than the screen is scaled to fit, same ratio, centred', async () => {
  const p = await openPage(browser, 'demo.html#abc', { ...fake, files: { 'demo/aa.html': fixed } });
  await p.setViewportSize({ width: 400, height: 700 });
  await p.waitForSelector('#demo[srcdoc]', { state: 'attached' });
  await p.frameLocator('#demo').locator('#nav').waitFor();
  await p.waitForTimeout(800);
  const r = await boxRect(p);
  const frameH = await p.locator('#demo').evaluate(f => f.getBoundingClientRect().height);
  assert.ok(Math.abs(r.w - 400) < 1 && Math.abs(r.h - 300) < 1, JSON.stringify(r)); // 800x600 at 0.5
  assert.ok(Math.abs(r.y - (frameH - 300) / 2) < 1, JSON.stringify([r, frameH])); // centred, blank space round it
  assert.ok(await p.frameLocator('#demo').locator('#nav').isVisible());
});

test('a demo that already fits is not scaled', async () => {
  const p = await openPage(browser, 'demo.html#abc', fake);
  await p.setViewportSize({ width: 400, height: 700 });
  await p.waitForSelector('#demo[srcdoc]', { state: 'attached' });
  await p.waitForTimeout(800);
  assert.equal(await p.frameLocator('#demo').locator('body').evaluate(b => b.style.transform), '');
});
