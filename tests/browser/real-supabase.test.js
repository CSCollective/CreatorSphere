// Loads the REAL supabase-js the pages load (jsdelivr @2) and mocks only the
// network, so call chains and return shapes the fake assumes are checked for real.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer } from './kit.js';

const SB = 'https://emhtpgfgmtbmscwvpzqq.supabase.co';
const PROBE = '<!doctype html><html><head><title>p</title></head><body>hello-demo</body></html>';
let server, browser;
const hits = [];

async function open(path, { session } = {}) {
  const ctx = await browser.newContext();
  await ctx.route('**/*', async route => {
    const req = route.request(), url = req.url();
    if (url.startsWith(server.url) || url.startsWith('https://cdn.jsdelivr.net/npm/@supabase/')) return route.continue();
    if (!url.startsWith(SB)) return route.abort();
    hits.push([req.method(), url.slice(SB.length), req.postData()]);
    const json = (b, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(b) });
    const u = new URL(url);
    if (u.pathname === '/auth/v1/otp') return json({});
    if (u.pathname === '/auth/v1/verify') {
      return json({ access_token: 'a.b.c', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: 'r', user: { id: '00000000-0000-0000-0000-000000000001', email: 'client@x.com', aud: 'authenticated' } });
    }
    if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204 });
    if (u.pathname === '/rest/v1/demos') {
      const rows = [{ id: 'abc', title: 'Loop app', note: 'hi', path: 'demo/aa.html', updated_at: '2026-11-20T00:00:00Z' }];
      const wantOne = (req.headers()['accept'] || '').includes('vnd.pgrst.object');
      return json(wantOne ? rows[0] : rows);
    }
    if (u.pathname.startsWith('/storage/v1/object/')) return route.fulfill({ status: 200, contentType: 'text/plain', body: PROBE });
    if (u.pathname === '/rest/v1/rpc/client_log_view') return json({ ok: true });
    return json({ message: 'unmocked ' + u.pathname }, 404);
  });
  if (session) {
    await ctx.addInitScript(s => {
      localStorage.setItem('sb-emhtpgfgmtbmscwvpzqq-auth-token', JSON.stringify(s));
    }, { access_token: 'a.b.c', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: 'r', user: { id: '00000000-0000-0000-0000-000000000001', email: 'client@x.com', aud: 'authenticated' } });
  }
  const page = await ctx.newPage();
  await page.goto(server.url + path);
  return page;
}

before(async () => { server = await startServer(); browser = await chromium.launch(); });
after(async () => { await browser?.close(); server?.stop(); });

test('real supabase-js exposes every call the pages use', async () => {
  const page = await open('client.html');
  const r = await page.evaluate(async () => {
    const v = window.sb;
    const s = await v.auth.getSession();
    const q = v.from('demos').select('title,path').eq('id', 'abc');
    const dl = v.storage.from('demos');
    const rp = v.rpc('client_log_view', { p_demo_id: 'abc' });
    return {
      fns: [typeof v.auth.signInWithOtp, typeof v.auth.verifyOtp, typeof v.auth.signOut, typeof q.maybeSingle,
        typeof v.from('demos').select('x').order, typeof dl.download, typeof dl.upload],
      sessionShape: Object.keys(s).sort().join(','), session: s.data.session,
      rpcThen: typeof rp.then, rpcCatch: typeof rp.catch,
    };
  });
  assert.deepEqual(r.fns, Array(7).fill('function'));
  assert.equal(r.sessionShape, 'data,error');
  assert.equal(r.session, null);
  assert.equal(r.rpcThen, 'function');
});

test('client.html login flow works against real supabase-js', async () => {
  hits.length = 0;
  const page = await open('client.html');
  await page.fill('#email', ' Client@X.com ');
  await page.click('text=Send code');
  await page.waitForSelector('#v-code:not([hidden])');
  const otp = hits.find(h => h[1].startsWith('/auth/v1/otp'));
  assert.ok(otp, 'otp request sent');
  const body = JSON.parse(otp[2]);
  assert.equal(body.email, 'client@x.com');
  assert.equal(body.create_user, true);
  await page.fill('#code', '123456');
  await page.click('text=Log in');
  await page.waitForSelector('#list a');
  const verify = JSON.parse(hits.find(h => h[1].startsWith('/auth/v1/verify'))[2]);
  assert.deepEqual([verify.type, verify.email, verify.token], ['email', 'client@x.com', '123456']);
  assert.equal(await page.textContent('#list a strong'), 'Loop app');
});

test('demo.html renders the file and logs the view with real supabase-js', async () => {
  hits.length = 0;
  const page = await open('demo.html#abc', { session: true });
  await page.waitForSelector('#demo[srcdoc]', { state: 'attached' });
  assert.match(await page.getAttribute('#demo', 'srcdoc'), /hello-demo/);
  assert.equal(await page.textContent('#title'), 'Loop app');
  await page.waitForTimeout(300);
  assert.ok(hits.some(h => h[1] === '/rest/v1/rpc/client_log_view'), 'view logged');
  assert.ok(hits.some(h => /\/storage\/v1\/object\/(authenticated\/)?demos\/demo\/aa\.html/.test(h[1])), 'downloaded from demos bucket');
});

test('demo.html with no session redirects to client.html', async () => {
  const page = await open('demo.html#abc');
  await page.waitForURL(/client\.html/);
});
