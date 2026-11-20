import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../../demo-frame.js', import.meta.url), 'utf8');
const ctx = { window: {} };
vm.runInNewContext(src, ctx);
const CSDemo = ctx.window.CSDemo;
const wrap = html => CSDemo.wrap(html);
const META = '<meta http-equiv="Content-Security-Policy"';

test('injects first thing after the doctype', () => {
  const out = wrap('<!doctype html><html><head><title>t</title></head><body></body></html>');
  assert.ok(out.startsWith('<!doctype html>' + META));
  assert.ok(out.endsWith('<html><head><title>t</title></head><body></body></html>'));
});
test('doctype with leading whitespace keeps the doctype first', () => assert.ok(wrap('\n <!DOCTYPE html><html lang="en"><body>x</body></html>').startsWith('\n <!DOCTYPE html>' + META)));
test('no doctype: injected at position 0', () => assert.ok(wrap('<p>x</p>').startsWith(META)));
test('<header> does not change placement', () => assert.ok(wrap('<!doctype html><header>h</header>').startsWith('<!doctype html>' + META)));
test('sandbox and CSP constants', () => {
  assert.equal(CSDemo.SANDBOX, 'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox');
  assert.ok(!CSDemo.SANDBOX.includes('allow-same-origin'));
  assert.match(CSDemo.CSP, /connect-src https:/); assert.match(CSDemo.CSP, /default-src 'none'/);
});
