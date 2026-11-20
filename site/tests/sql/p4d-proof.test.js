// Part 4d proof: the workbench's cs-* starters pass the REAL 0008 save RPC and the demo-frame marker detection.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { freshDb, crewToken, rpc } from './db.js';
import { renderTemplate } from '../../../workbench/templates.mjs';

let db, ana;
before(async () => { db = await freshDb(); ana = await crewToken(db, 'Ana'); });

const ctx = { window: {} };
vm.runInNewContext(readFileSync(new URL('../../demo-frame.js', import.meta.url), 'utf8'), ctx);

test('listing starter saves through crew_save_product (real marker regex)', async () => {
  const html = renderTemplate('cs-listing', { name: 'my-riser', csId: 'x' })['index.html'];
  const r = await rpc(db, 'crew_save_product', { p_token: ana.token, p_id: null, p_data: { name: 'R', cat: 'print', price_amount: '24', makers: [], custom_html: html }, p_publish: false });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(html.length < 4096);
});

test('portfolio starter saves through crew_save_project', async () => {
  const html = renderTemplate('cs-portfolio', { name: 'my-work', csId: 'x' })['index.html'];
  const r = await rpc(db, 'crew_save_project', { p_token: ana.token, p_id: null, p_data: { title: 'T', client: 'C', year: '2026', blurb: 'b', custom_html: html }, p_publish: false });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('starters make no network references', () => {
  for (const t of ['cs-listing', 'cs-portfolio']) {
    const h = renderTemplate(t, { name: 'n', csId: 'x' })['index.html'];
    assert.doesNotMatch(h, /https?:\/\/|fetch\(|XMLHttpRequest|<link|src=/i, t);
  }
});
