// Test-agent proofs for 0009: every client route to demos.project_id is closed,
// and the things that still read demos (client pages, storage policy, auth hook) work.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, crewToken, rpc, as, upload } from './db.js';

let db, ana, ben, pa, pshared, d1;
const project = async (t, title, crew = []) =>
  (await rpc(db, 'crew_save_project', { p_token: t, p_id: null, p_data: { title, crew }, p_publish: false })).project.id;

before(async () => {
  db = await freshDb();
  ana = await crewToken(db, 'Ana');
  ben = await crewToken(db, 'Ben');
  pa = await project(ana.token, 'Ana work');
  pshared = await project(ben.token, 'Shared', [ana.id]);
  const r = await rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: null, p_data: { title: 'D', path: await upload(db, ana.token), project_id: pa } });
  d1 = r.demo.id;
  await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: d1, p_email: 'client@x.com' });
});

test('client: every SQL shape that touches project_id is denied', async () => {
  await as(db, 'authenticated', 'client@x.com', async () => {
    for (const q of [
      'select id from public.demos where project_id is not null',      // PostgREST filter
      'select id from public.demos order by project_id',               // PostgREST order
      'select d from public.demos d',                                  // whole-row ref
      'select to_jsonb(d) from public.demos d',
      'select s.email, d.project_id from public.demo_shares s join public.demos d on d.id = s.demo_id', // embedding
      "update public.demos set title = title where id = 'x' returning project_id",
    ]) await assert.rejects(db.query(q), /permission denied/, q);
    await assert.rejects(db.query("select private.demo_project_ok(null, 'x')"), /permission denied/);
    // Storage policy subquery (path, id) still works for a shared client.
    const n = (await db.query("select count(*)::int n from storage.objects where bucket_id = 'demos'")).rows[0].n;
    assert.equal(n, 1);
  });
});

test('auth hook still reads demos as supabase_auth_admin', async () => {
  await db.query('set role supabase_auth_admin');
  try {
    const r = (await db.query(`select public.hook_before_user_created('{"user":{"email":"client@x.com"}}'::jsonb) r`)).rows[0].r;
    assert.deepEqual(r, {});
  } finally { await db.query('reset role'); }
});

test('co-crew can link own demo to a shared project; non-crew cannot', async () => {
  const r = await rpc(db, 'crew_link_demo', { p_token: ana.token, p_id: d1, p_project_id: pshared });
  assert.equal(r.demo.project_id, pshared);
  const s = await rpc(db, 'crew_save_demo', { p_token: ben.token, p_id: d1, p_data: { title: 'hijack', project_id: pshared } });
  assert.equal(s.error, 'forbidden');
});

test('crew_link_demo is not callable by anon without a token', async () => {
  await as(db, 'anon', null, async () => {
    const r = (await db.query("select public.crew_link_demo(null, $1, null) r", [d1])).rows[0].r;
    assert.equal(r.error, 'session');
  });
});

test('co-crew deleting the shared project nulls Ana\'s link', async () => {
  await rpc(db, 'crew_delete_project', { p_token: ben.token, p_id: pshared });
  const l = await rpc(db, 'crew_list_demos', { p_token: ana.token });
  assert.equal(l.demos.find(d => d.id === d1).project_id, null);
});
