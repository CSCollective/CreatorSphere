import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url).pathname;
const fakeSupabase = readFileSync(new URL('fake-supabase.js', import.meta.url), 'utf8');
const BASE = 'http://localhost:8765/';

export async function startServer() {
  const proc = spawn('python3', ['-m', 'http.server', '8765'], { cwd: root, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(BASE)).ok) return { url: BASE, stop: () => proc.kill() }; } catch {}
    await new Promise(r => setTimeout(r, 100));
  }
  proc.kill();
  throw new Error('http.server did not start on 8765');
}

// Fakes may hold functions (rpc handlers), so they are sent as source, not JSON.
// Handlers must be self-contained: closures do not survive the trip.
function toSource(v) {
  if (typeof v === 'function') return '(' + v.toString() + ')';
  if (Array.isArray(v)) return '[' + v.map(toSource).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ':' + toSource(x)).join(',') + '}';
  return v === undefined ? 'undefined' : JSON.stringify(v);
}

export async function openPage(browser, path, fake, init) {
  const context = await browser.newContext();
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2')) {
      return route.fulfill({ contentType: 'application/javascript', body: fakeSupabase });
    }
    if (url.startsWith(BASE) || url.startsWith('https://unpkg.com/')) return route.continue();
    return route.abort();
  });
  await context.addInitScript(`window.__fake = ${toSource(fake)}; window.__calls = [];`);
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  await page.goto(BASE + path);
  return page;
}
