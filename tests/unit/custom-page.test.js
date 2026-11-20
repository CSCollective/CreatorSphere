import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const ctx = { window: {} };
vm.runInNewContext(readFileSync(new URL('../../demo-frame.js', import.meta.url), 'utf8'), ctx);
const CSDemo = ctx.window.CSDemo;
const META = '<meta http-equiv="Content-Security-Policy" content="';

test('wrap without opts is unchanged (demo mode)', () => {
  const out = CSDemo.wrap('<p>x</p>');
  assert.ok(out.startsWith(META + CSDemo.CSP + '">'));
  assert.match(out, /connect-src https:/);
  assert.doesNotMatch(out, /CreatorSphere/);
});

test('page uses the no-network CSP, first after the doctype', () => {
  const out = CSDemo.page('<!doctype html><html><head></head><body></body></html>', { kind: 'product', data: { price: '£24' } });
  assert.ok(out.startsWith('<!doctype html>' + META + CSDemo.PAGE_CSP + '">'));
  assert.match(CSDemo.PAGE_CSP, /connect-src 'none'/); assert.doesNotMatch(CSDemo.PAGE_CSP, /connect-src https:/);
});

test('page CSP blocks forms and outside images; page sandbox is scripts only', () => {
  const P = CSDemo.PAGE_CSP, MEDIA = 'data: blob: https://emhtpgfgmtbmscwvpzqq.supabase.co';
  assert.match(P, /form-action 'none'/);
  assert.match(P, new RegExp('img-src ' + MEDIA + ';')); assert.match(P, new RegExp('media-src ' + MEDIA + ';'));
  assert.doesNotMatch(P, /https: /);
  // Everything else (scripts, styles, fonts) is the demo policy unchanged.
  for (const d of ['script-src', 'style-src', 'font-src', 'default-src', 'frame-src'])
    assert.equal(P.split('; ').find(x => x.startsWith(d)), CSDemo.CSP.split('; ').find(x => x.startsWith(d)), d);
  assert.equal(CSDemo.PAGE_SANDBOX, 'allow-scripts');
  assert.match(CSDemo.SANDBOX, /allow-forms/); // demos keep the 5-flag sandbox
});

test('bridge sends add and open only during a user activation', () => {
  const sent = [], w = { parent: { postMessage: m => sent.push(m.type) }, addEventListener() {}, setTimeout,
    navigator: { userActivation: { isActive: false } } };
  w.window = w;
  const doc = { addEventListener() {}, querySelector() {}, querySelectorAll: () => [] };
  vm.runInNewContext(CSDemo.page('', { kind: 'product', data: {} }).match(/<script>(\(function bridge[\s\S]*?)<\/script>/)[1],
    { window: w, parent: w.parent, navigator: w.navigator, document: doc, setTimeout, Object, Number, console });
  w.CreatorSphere.addToCart(9); w.CreatorSphere.openCart();
  assert.deepEqual(sent, []);
  w.navigator.userActivation.isActive = true;
  w.CreatorSphere.addToCart(1); w.CreatorSphere.openCart();
  assert.deepEqual(sent, ['add', 'open']);
});

test('bridge data cannot close the script tag', () => {
  const out = CSDemo.page('<p>x</p>', { kind: 'product', data: { name: '</script><script>evil()</script>' } });
  assert.ok(!out.includes('</script><script>evil()'));
  assert.ok(out.includes('\\u003c/script>'));
});

test('bridge runs before crew code', () => {
  const out = CSDemo.page('<head><script>crew()</script>', { kind: 'project', data: {} });
  assert.ok(out.indexOf('window.CreatorSphere') < out.indexOf('crew()'));
});

test('bridge script holds no closing script tag of its own', () => {
  const out = CSDemo.page('', { kind: 'product', data: {} });
  assert.equal(out.split('</script>').length - 1, 2); // shim + bridge
});

test('frameHeight clamps', () => {
  assert.deepEqual([CSDemo.frameHeight(50), CSDemo.frameHeight(1e9), CSDemo.frameHeight('abc'), CSDemo.frameHeight(812.4)], [200, 6000, 200, 812]);
});

test('MAX_PAGE_BYTES matches the SQL cap', () => assert.equal(CSDemo.MAX_PAGE_BYTES, 204800));
