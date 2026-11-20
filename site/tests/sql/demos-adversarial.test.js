// Adversarial checks on 0007_client_demos.sql written by the test agent.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, crewToken, rpc, as, upload } from './db.js';

let db, ana, ben, dA, pA;
const save = (t, id, data) => rpc(db, 'crew_save_demo', { p_token: t, p_id: id, p_data: data });
const hook = e => as(db, 'supabase_auth_admin', null, () =>
  db.query('select public.hook_before_user_created($1) r', [e]).then(x => x.rows[0].r));

before(async () => {
  db = await freshDb();
  ana = await crewToken(db, 'Ana');
  ben = await crewToken(db, 'Ben');
  pA = await upload(db, ana.token);
  dA = (await save(ana.token, null, { title: 'A', path: pA })).demo.id;
  await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: dA, p_email: 'client@x.com' });
});

test('every security definer function in public/private pins search_path', async () => {
  const r = await db.query(`select n.nspname||'.'||p.proname f from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.prosecdef and not exists (
      select 1 from unnest(coalesce(p.proconfig,'{}')) c where c like 'search_path=%')`);
  assert.deepEqual(r.rows, []);
});

test('no new function is executable by PUBLIC', async () => {
  // A null ACL means default privileges, which include PUBLIC execute.
  const acl = await db.query(`select p.proname, p.proacl::text acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and (p.proname like '%demo%' or p.proname like 'hook_%' or p.proname like 'client_%')`);
  const open = acl.rows.filter(x => x.acl == null || /(^|[{,])=X/.test(x.acl)).map(x => x.proname);
  assert.deepEqual(open, [], 'functions with default/PUBLIC execute: ' + open.join(','));
});

test('RLS is on for every table in public and private', async () => {
  const r = await db.query(`select n.nspname||'.'||c.relname t from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where c.relkind='r' and n.nspname in ('public','private') and not c.relrowsecurity`);
  assert.deepEqual(r.rows, []);
});

test('client cannot touch demo_views, demo_shares or demos rows directly', async () => {
  await as(db, 'authenticated', 'client@x.com', async () => {
    await assert.rejects(db.query('select * from private.demo_views'));
    await assert.rejects(db.query(`insert into public.demo_shares (demo_id, email) values ($1, 'evil@x.com')`, [dA]));
    const up = await db.query(`update public.demos set expires_at = null, revoked_at = null where id = $1`, [dA]);
    assert.equal(up.affectedRows, 0);
    const del = await db.query(`delete from public.demos where id = $1`, [dA]);
    assert.equal(del.affectedRows, 0);
  });
});

test('client cannot overwrite, rename or delete the live demo object', async () => {
  await as(db, 'authenticated', 'client@x.com', async () => {
    const u = await db.query(`update storage.objects set metadata = '{"x":1}' where bucket_id='demos' and name=$1`, [pA]);
    assert.equal(u.affectedRows, 0);
    const d = await db.query(`delete from storage.objects where bucket_id='demos' and name=$1`, [pA]);
    assert.equal(d.affectedRows, 0);
  });
});

test('crew B cannot point a new demo at crew A live path', async () => {
  const r = await save(ben.token, null, { title: 'steal', path: pA });
  assert.equal(r.error, 'invalid');
});

test('crew B cannot reuse crew A path on B own demo update', async () => {
  const pB = await upload(db, ben.token);
  const dB = (await save(ben.token, null, { title: 'B', path: pB })).demo.id;
  const r = await save(ben.token, dB, { title: 'B', path: pA });
  assert.equal(r.error, 'invalid');
});

test('crew B list never includes A demo views or shares', async () => {
  const l = await rpc(db, 'crew_list_demos', { p_token: ben.token });
  assert.ok(l.demos.every(d => d.id !== dA));
});

test('wrong-case/whitespace jwt email does not grant extra access', async () => {
  for (const e of [' client@x.com', 'client@x.com ', 'client@x.com\n', 'client@x.co']) {
    await as(db, 'authenticated', e, async () => {
      assert.equal((await db.query('select id from public.demos')).rows.length, 0, JSON.stringify(e));
    });
  }
});

test('hook fails closed on bad input', async () => {
  for (const e of [{}, { user: {} }, { user: { email: null } }, { user: { email: '' } }, { user: { email: ' client@x.com' } }, { user: { email: '%' } }]) {
    const r = await hook(e);
    assert.equal(r.error?.http_code, 403, JSON.stringify(e));
  }
});

test('hook with a null event fails closed', async () => {
  const r = await as(db, 'supabase_auth_admin', null, () => db.query('select public.hook_before_user_created(null) r').then(x => x.rows[0].r));
  assert.equal(r?.error?.http_code, 403);
});

test('hook lets in an email whose only share is on a revoked demo (finding: low)', async () => {
  const p = await upload(db, ana.token);
  const d = (await save(ana.token, null, { title: 'R', path: p })).demo.id;
  await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: d, p_email: 'revoked-only@x.com' });
  await rpc(db, 'crew_revoke_demo', { p_token: ana.token, p_id: d });
  const r = await hook({ user: { email: 'revoked-only@x.com' } });
  assert.equal(r.error?.http_code, 403, 'revoked-only invitee can still create an account');
});

test('client_log_view is unbounded per caller (finding: low)', async () => {
  await as(db, 'authenticated', 'client@x.com', async () => {
    for (let i = 0; i < 200; i++) await rpc(db, 'client_log_view', { p_demo_id: dA });
  });
  const n = (await db.query('select count(*)::int n from private.demo_views where demo_id=$1', [dA])).rows[0].n;
  assert.ok(n <= 50, `one client wrote ${n} view rows with no throttle`);
});

test('an expired demo ticket still commits on save (finding: low)', async () => {
  const { path } = await rpc(db, 'crew_demo_upload_ticket', { p_token: ana.token });
  await as(db, 'anon', null, () => db.query("insert into storage.objects(bucket_id,name) values('demos',$1)", [path]));
  await db.query(`update private.upload_tickets set expires_at = now() - interval '1 hour' where path = $1`, [path]);
  const r = await save(ana.token, null, { title: 'late', path });
  assert.equal(r.error, 'invalid', 'expired ticket accepted');
});

test('anon cannot read a demo object even by exact path', async () => {
  await as(db, 'anon', null, async () => {
    assert.equal((await db.query(`select 1 from storage.objects where bucket_id='demos' and name=$1`, [pA])).rows.length, 0);
  });
});
