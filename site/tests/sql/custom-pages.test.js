import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, crewToken, rpc, as } from './db.js';

let db, ana, ben, cat;
before(async () => {
  db = await freshDb();
  ana = await crewToken(db, 'Ana');
  ben = await crewToken(db, 'Ben');
  cat = await crewToken(db, 'Cat');
});

const PAGE = '<!doctype html><h1>Hi</h1><span data-cs="price"></span><button data-cs="add-to-cart">Buy</button>';
const draft = (extra = {}) => ({ name: 'Riser', cat: 'print', price_amount: '24', makers: [], ...extra });
const save = (who, data, id = null, publish = false) =>
  rpc(db, 'crew_save_product', { p_token: who.token, p_id: id, p_data: data, p_publish: publish });
const saveProj = (who, data, id = null) =>
  rpc(db, 'crew_save_project', { p_token: who.token, p_id: id, p_data: data, p_publish: false });
const TOO_BIG = ['invalid', 'Custom page is too big (200 KB max).'];

test('service category is accepted', async () => {
  const r = await save(ana, draft({ cat: 'service' }));
  assert.equal(r.ok, true); assert.equal(r.product.cat, 'service');
});

test('unknown category is refused', async () => {
  const r = await save(ana, draft({ cat: 'nope' }));
  assert.deepEqual([r.error, r.message], ['invalid', 'Pick a category.']);
});

test('listing page with both markers saves and round-trips', async () => {
  const r = await save(ana, draft({ custom_html: PAGE }));
  assert.equal(r.ok, true); assert.equal(r.product.custom_html, PAGE);
});

test('listing page missing a marker is refused', async () => {
  for (const html of [PAGE.replace('data-cs="price"', ''), PAGE.replace('data-cs="add-to-cart"', '')]) {
    const r = await save(ana, draft({ custom_html: html }));
    assert.equal(r.error, 'invalid'); assert.ok(r.message.includes('data-cs="add-to-cart"'), r.message);
  }
});

test('marker check is not fooled by a longer name', async () => {
  const r = await save(ana, draft({ custom_html: '<b data-cs="price-x"></b><button data-cs="add-to-cart-now">' }));
  assert.equal(r.error, 'invalid');
});

test('single-quoted markers pass; unquoted ones are refused (fix round 1: quotes required)', async () => {
  assert.equal((await save(ana, draft({ custom_html: "<b data-cs='price'></b><button data-cs='add-to-cart'>Buy</button>" }))).ok, true);
  assert.equal((await save(ana, draft({ custom_html: '<b data-cs="price"></b><button data-cs=add-to-cart>Buy</button>' }))).error, 'invalid');
});

test('page over 200 KB is refused', async () => {
  const r = await save(ana, draft({ custom_html: PAGE + 'x'.repeat(204800) }));
  assert.deepEqual([r.error, r.message], TOO_BIG);
});

test('page of exactly 204800 bytes is accepted', async () => {
  const html = PAGE + '<!--' + ' '.repeat(204800 - PAGE.length - 8) + 'x-->';
  assert.equal(Buffer.byteLength(html), 204800);
  const r = await save(ana, draft({ custom_html: html }));
  assert.equal(r.ok, true);
});

test('table constraint backs the cap', async () => {
  const id = (await save(ana, draft())).product.id;
  await assert.rejects(db.query(`update public.products set custom_html = repeat('x', 204801) where id = $1`, [id]), /products_custom_html_size/);
  const pid = (await saveProj(ana, { title: 'Cap' })).project.id;
  await assert.rejects(db.query(`update public.projects set custom_html = repeat('x', 204801) where id = $1`, [pid]), /projects_custom_html_size/);
});

test('missing custom_html key keeps the page', async () => {
  const id = (await save(ana, draft({ custom_html: PAGE }))).product.id;
  const r = await save(ana, draft(), id);
  assert.equal(r.ok, true); assert.equal(r.product.custom_html, PAGE);
});

test('empty or null custom_html clears the page', async () => {
  for (const v of ['', null, '   ']) {
    const id = (await save(ana, draft({ custom_html: PAGE }))).product.id;
    const r = await save(ana, draft({ custom_html: v }), id);
    assert.equal(r.ok, true); assert.equal(r.product.custom_html, null);
  }
});

test('co-maker can edit the custom page', async () => {
  const id = (await save(ana, draft({ makers: [ben.id] }))).product.id;
  const r = await save(ben, draft({ makers: [ana.id], custom_html: PAGE }), id);
  assert.equal(r.ok, true); assert.equal(r.product.custom_html, PAGE);
});

test("non-maker can't edit the custom page", async () => {
  const id = (await save(ana, draft())).product.id;
  assert.equal((await save(cat, draft({ custom_html: PAGE }), id)).error, 'forbidden');
});

test('project page needs no markers and is capped', async () => {
  const r = await saveProj(ana, { title: 'Loop', custom_html: '<p>x</p>' });
  assert.equal(r.ok, true); assert.equal(r.project.custom_html, '<p>x</p>');
  const big = await saveProj(ana, { title: 'Loop', custom_html: 'x'.repeat(204801) });
  assert.deepEqual([big.error, big.message], TOO_BIG);
});

test('project co-maker edit and missing-key keep', async () => {
  const id = (await saveProj(ana, { title: 'Loop', crew: [ben.id], custom_html: '<p>x</p>' })).project.id;
  const r = await saveProj(ben, { title: 'Loop 2', crew: [ana.id], custom_html: '<p>y</p>' }, id);
  assert.equal(r.ok, true); assert.equal(r.project.custom_html, '<p>y</p>');
  const kept = await saveProj(ben, { title: 'Loop 3', crew: [ana.id] }, id);
  assert.equal(kept.project.custom_html, '<p>y</p>');
  assert.equal((await saveProj(cat, { title: 'X', custom_html: '' }, id)).error, 'forbidden');
  assert.equal((await saveProj(ana, { title: 'X', custom_html: '' }, id)).project.custom_html, null);
});

test('crew_my_products and crew_my_projects return custom_html', async () => {
  const ps = (await rpc(db, 'crew_my_products', { p_token: ana.token })).products;
  const js = (await rpc(db, 'crew_my_projects', { p_token: ana.token })).projects;
  assert.ok(ps.length && js.length);
  for (const x of [...ps, ...js]) assert.ok('custom_html' in x);
});

test('anon reads custom_html only on published rows', async () => {
  const pub = (await save(ana, draft({ custom_html: PAGE, images: [] }))).product.id;
  await db.query('update public.products set published = true where id = $1', [pub]);
  const rows = await as(db, 'anon', null, () => db.query('select id, custom_html from public.products'));
  assert.deepEqual(rows.rows.map(r => [r.id, r.custom_html]), [[pub, PAGE]]);
});

test('comments around real markers do not hide them', async () => {
  const r = await save(ana, draft({ custom_html: '<!-- a -->\n' + PAGE + '\n<!-- b\n -->' }));
  assert.equal(r.ok, true);
});
