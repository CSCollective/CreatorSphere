import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, openPage } from './kit.js';

let server, browser;
before(async () => { server = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

const demos = [{ id: 'abc', title: 'Loop app', note: 'v2', updated_at: '2026-11-20' }];
const HOOK = "We couldn't send a code to that email.";
const NEUTRAL = 'If this email has been invited, a code is on its way.';

test('OTP flow: email, code, then demo list', async () => {
  const page = await openPage(browser, 'client.html', { session: null, tables: { demos } });
  await page.fill('#email', 'client@x.com'); await page.click('text=Send code');
  await page.waitForSelector('#code');
  assert.ok(await page.isVisible('text=' + NEUTRAL));
  await page.fill('#code', '123456'); await page.click('text=Log in');
  await page.waitForSelector('a[href="demo.html#abc"]');
  assert.ok(await page.isVisible('text=v2'));
  const calls = await page.evaluate(() => window.__calls);
  assert.deepEqual(calls.find(c => c[0] === 'signInWithOtp')[1], { email: 'client@x.com', options: { shouldCreateUser: true } });
  assert.deepEqual(calls.find(c => c[0] === 'verifyOtp')[1], { email: 'client@x.com', token: '123456', type: 'email' });
});

test('uninvited email gets the same neutral copy as an invited one', async () => {
  const page = await openPage(browser, 'client.html', { session: null, otpError: HOOK, tables: {} });
  await page.fill('#email', 'stranger@x.com'); await page.click('text=Send code');
  await page.waitForSelector('#code');
  assert.equal(await page.textContent('#sent'), NEUTRAL);
  assert.equal(await page.textContent('#msg'), '');
});

test('existing session shows the list, log out returns to email', async () => {
  const page = await openPage(browser, 'client.html', { session: { user: { email: 'client@x.com' } }, tables: { demos } });
  await page.waitForSelector('a[href="demo.html#abc"]');
  await page.click('text=Log out');
  await page.waitForSelector('#email', { state: 'visible' });
});

test('no demos shows the empty message', async () => {
  const page = await openPage(browser, 'client.html', { session: { user: { email: 'client@x.com' } }, tables: { demos: [] } });
  await page.waitForSelector('text=Nothing has been shared with client@x.com yet.');
});

test('page never mentions Claude', async () => {
  const page = await openPage(browser, 'client.html', { session: { user: { email: 'client@x.com' } }, tables: { demos } });
  await page.waitForSelector('a[href="demo.html#abc"]');
  assert.doesNotMatch(await page.content(), /claude/i);
});
