import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, crewToken, rpc, as, upload } from './db.js';

let db, ana, d1, p1, d2, p2;

const demoIds = () => db.query('select id from public.demos order by id').then(r => r.rows.map(x => x.id));
const demoObjects = () => db.query(`select name from storage.objects where bucket_id='demos' order by name`).then(r => r.rows.map(x => x.name));
const save = (id, data) => rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: id, p_data: data });

before(async () => {
  db = await freshDb();
  ana = await crewToken(db, 'Ana');
  p1 = await upload(db, ana.token);
  d1 = (await save(null, { title: 'Shared', path: p1 })).demo.id;
  await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: d1, p_email: 'client@x.com' });
  d2 = (await save(null, { title: 'Private', path: await upload(db, ana.token) })).demo.id;
});

test('shared client selects the demo row and storage object', async () => {
  await as(db, 'authenticated', 'client@x.com', async () => {
    assert.deepEqual(await demoIds(), [d1]);
    assert.deepEqual(await demoObjects(), [p1]);
  });
});

test('email match ignores case', async () => {
  await as(db, 'authenticated', 'Client@X.com', async () => assert.deepEqual(await demoIds(), [d1]));
});

test('other email sees no rows and no objects', async () => {
  await as(db, 'authenticated', 'other@x.com', async () => {
    assert.deepEqual(await demoIds(), []);
    assert.deepEqual(await demoObjects(), []);
  });
});

test('anon sees no demos, shares or demo objects', async () => {
  await as(db, 'anon', null, async () => {
    assert.deepEqual(await demoIds(), []);
    assert.equal((await db.query('select * from public.demo_shares')).rows.length, 0);
    assert.deepEqual(await demoObjects(), []);
  });
});

test('authenticated cannot read demo_shares or insert demos', async () => {
  await as(db, 'authenticated', 'client@x.com', async () => {
    assert.equal((await db.query('select * from public.demo_shares')).rows.length, 0);
    await assert.rejects(db.query(`insert into public.demos (id, crew_id, title) values ('x', $1, 'x')`, [ana.id]));
  });
});

test('expired demo is hidden', async () => {
  await db.query(`update public.demos set expires_at = now() - interval '1 minute' where id = $1`, [d1]);
  await as(db, 'authenticated', 'client@x.com', async () => {
    assert.deepEqual(await demoIds(), []);
    assert.deepEqual(await demoObjects(), []);
  });
  await db.query('update public.demos set expires_at = null where id = $1', [d1]);
});

test('old version path is unreadable after a swap', async () => {
  p2 = await upload(db, ana.token);
  assert.equal((await save(d1, { title: 'Shared', path: p2 })).ok, true);
  await as(db, 'authenticated', 'client@x.com', async () => assert.deepEqual(await demoObjects(), [p2]));
});

test('demos bucket insert needs a demo ticket', async () => {
  const media = (await rpc(db, 'crew_upload_ticket', { p_token: ana.token, p_kind: 'product', p_ext: 'jpg' })).path;
  await as(db, 'anon', null, async () => {
    await assert.rejects(db.query(`insert into storage.objects(bucket_id,name) values('demos',$1)`, ['demo/' + 'b'.repeat(24) + '.html']));
    await assert.rejects(db.query(`insert into storage.objects(bucket_id,name) values('demos',$1)`, [media]));
  });
});

test('media bucket refuses a demo ticket', async () => {
  const { path } = await rpc(db, 'crew_demo_upload_ticket', { p_token: ana.token });
  await as(db, 'anon', null, () => assert.rejects(db.query(`insert into storage.objects(bucket_id,name) values('media',$1)`, [path])));
});

test('client_log_view records only visible demos and crew sees it', async () => {
  await as(db, 'authenticated', 'client@x.com', async () => {
    assert.equal((await rpc(db, 'client_log_view', { p_demo_id: d1 })).ok, true);
    assert.equal((await rpc(db, 'client_log_view', { p_demo_id: d2 })).error, 'forbidden');
  });
  const list = await rpc(db, 'crew_list_demos', { p_token: ana.token });
  assert.equal(list.demos.find(d => d.id === d1).views[0].email, 'client@x.com');
});

test('anon cannot call client_log_view', async () => {
  await as(db, 'anon', null, () => assert.rejects(rpc(db, 'client_log_view', { p_demo_id: d1 }), /permission denied/));
});

test('hook rejects unknown emails and accepts shared ones in any case', async () => {
  await as(db, 'supabase_auth_admin', null, async () => {
    const q = e => db.query('select public.hook_before_user_created($1) r', [{ user: { email: e } }]).then(x => x.rows[0].r);
    assert.equal((await q('stranger@x.com')).error.http_code, 403);
    assert.deepEqual(await q('CLIENT@x.com'), {});
  });
});

test('hook is not callable by anon or authenticated', async () => {
  for (const role of ['anon', 'authenticated']) {
    await as(db, role, null, () => assert.rejects(
      db.query('select public.hook_before_user_created($1) r', [{ user: { email: 'client@x.com' } }]), /permission denied/));
  }
});

test('revoked demo is hidden', async () => {
  await rpc(db, 'crew_revoke_demo', { p_token: ana.token, p_id: d1 });
  await as(db, 'authenticated', 'client@x.com', async () => {
    assert.deepEqual(await demoIds(), []);
    assert.deepEqual(await demoObjects(), []);
  });
});
