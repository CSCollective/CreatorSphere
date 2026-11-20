// 0009_demo_project_link.sql: demos can belong to a portfolio entry, crew-only.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, crewToken, rpc, as, upload } from './db.js';

let db, ana, ben, pa, pb, d1;
const save = (t, id, data) => rpc(db, 'crew_save_demo', { p_token: t, p_id: id, p_data: data });
const link = (t, id, project) => rpc(db, 'crew_link_demo', { p_token: t, p_id: id, p_project_id: project });
const project = async (t, title) =>
  (await rpc(db, 'crew_save_project', { p_token: t, p_id: null, p_data: { title }, p_publish: false })).project.id;

before(async () => {
  db = await freshDb();
  ana = await crewToken(db, 'Ana');
  ben = await crewToken(db, 'Ben');
  pa = await project(ana.token, 'Ana work');
  pb = await project(ben.token, 'Ben work');
});

test('new demo can be linked to own project', async () => {
  const r = await save(ana.token, null, { title: 'Linked', path: await upload(db, ana.token), project_id: pa });
  assert.equal(r.ok, true, JSON.stringify(r));
  d1 = r.demo.id;
  assert.equal(r.demo.project_id, pa);
  const l = await rpc(db, 'crew_list_demos', { p_token: ana.token });
  assert.equal(l.demos.find(d => d.id === d1).project_id, pa);
});

test('link to a project you are not on is refused', async () => {
  const s = await save(ana.token, null, { title: 'x', path: await upload(db, ana.token), project_id: pb });
  assert.equal(s.error, 'forbidden');
  const l = await link(ana.token, d1, pb);
  assert.equal(l.error, 'forbidden');
  const missing = await link(ana.token, d1, 'no-such-project');
  assert.equal(missing.error, 'forbidden');
});

test('absent project_id keeps the link', async () => {
  const r = await save(ana.token, d1, { title: 'Linked 2' });
  assert.equal(r.demo.project_id, pa);
});

test('empty project_id on save detaches', async () => {
  const r = await save(ana.token, d1, { title: 'Linked 2', project_id: '' });
  assert.equal(r.demo.project_id, null);
  await link(ana.token, d1, pa);
});

test('crew_link_demo attaches and detaches', async () => {
  assert.equal((await link(ana.token, d1, null)).demo.project_id, null);
  assert.equal((await link(ana.token, d1, pa)).demo.project_id, pa);
});

test('cannot link another crew member\'s demo', async () => {
  assert.equal((await link(ben.token, d1, pb)).error, 'forbidden');
  assert.equal((await link('bad-token', d1, null)).error, 'session');
});

test('revoked demo cannot be linked', async () => {
  const r = await save(ana.token, null, { title: 'Gone', path: await upload(db, ana.token) });
  await rpc(db, 'crew_revoke_demo', { p_token: ana.token, p_id: r.demo.id });
  assert.equal((await link(ana.token, r.demo.id, pa)).error, 'invalid');
});

test('client cannot select project_id', async () => {
  await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: d1, p_email: 'client@x.com' });
  await as(db, 'authenticated', 'client@x.com', async () => {
    await assert.rejects(db.query('select project_id from public.demos'), /permission denied/);
    await assert.rejects(db.query('select * from public.demos'), /permission denied/);
    assert.equal((await db.query('select id,title,note,updated_at from public.demos')).rows.length, 1);
    assert.equal((await db.query('select title,path from public.demos')).rows.length, 1);
  });
  await as(db, 'anon', null, async () => {
    await assert.rejects(db.query('select project_id from public.demos'), /permission denied/);
  });
});

test('deleting the project clears the link', async () => {
  await rpc(db, 'crew_delete_project', { p_token: ana.token, p_id: pa });
  const l = await rpc(db, 'crew_list_demos', { p_token: ana.token });
  assert.equal(l.demos.find(d => d.id === d1).project_id, null);
});
