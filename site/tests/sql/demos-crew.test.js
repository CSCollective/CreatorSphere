import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, crewToken, rpc, upload } from './db.js';

let db, ana, ben, demoId;

before(async () => {
  db = await freshDb();
  ana = await crewToken(db, 'Ana');
  ben = await crewToken(db, 'Ben');
});

test('new demo needs an uploaded file', async () => {
  const r = await rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: null, p_data: { title: 'Pitch' } });
  assert.deepEqual([r.ok, r.error], [false, 'invalid']);
});

test('crew creates a demo from their own ticket', async () => {
  const path = await upload(db, ana.token);
  const r = await rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: null, p_data: { title: ' Pitch ', path } });
  assert.equal(r.ok, true); assert.equal(r.demo.title, 'Pitch'); assert.equal(r.demo.has_file, true);
  assert.match(r.demo.id, /^[0-9a-f]{16}$/);
  demoId = r.demo.id;
});

test("another crew member's ticket path is refused", async () => {
  const path = await upload(db, ben.token);
  const r = await rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: null, p_data: { title: 'X', path } });
  assert.equal(r.error, 'invalid');
});

test('crew_list_demos returns only own demos', async () => {
  assert.equal((await rpc(db, 'crew_list_demos', { p_token: ana.token })).demos.length, 1);
  assert.equal((await rpc(db, 'crew_list_demos', { p_token: ben.token })).demos.length, 0);
});

test("crew cannot save, share, unshare or revoke another crew member's demo", async () => {
  const t = ben.token, id = demoId;
  assert.equal((await rpc(db, 'crew_save_demo', { p_token: t, p_id: id, p_data: { title: 'Mine' } })).error, 'forbidden');
  assert.equal((await rpc(db, 'crew_share_demo', { p_token: t, p_id: id, p_email: 'a@b.co' })).error, 'forbidden');
  assert.equal((await rpc(db, 'crew_unshare_demo', { p_token: t, p_id: id, p_email: 'a@b.co' })).error, 'forbidden');
  assert.equal((await rpc(db, 'crew_revoke_demo', { p_token: t, p_id: id })).error, 'forbidden');
});

test('share lowercases, dedupes and validates email', async () => {
  await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: demoId, p_email: ' Ana@X.COM ' });
  const r = await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: demoId, p_email: ' Ana@X.COM ' });
  assert.deepEqual(r.demo.shares, ['ana@x.com']);
  assert.equal((await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: demoId, p_email: 'nope' })).error, 'invalid');
});

test('unshare removes the email', async () => {
  const r = await rpc(db, 'crew_unshare_demo', { p_token: ana.token, p_id: demoId, p_email: 'ANA@x.com' });
  assert.deepEqual(r.demo.shares, []);
});

test('revoke nulls the path and blocks later save and share', async () => {
  const r = await rpc(db, 'crew_revoke_demo', { p_token: ana.token, p_id: demoId });
  assert.equal(r.demo.has_file, false); assert.ok(r.demo.revoked_at);
  assert.equal((await rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: demoId, p_data: { title: 'Again' } })).error, 'invalid');
  assert.equal((await rpc(db, 'crew_share_demo', { p_token: ana.token, p_id: demoId, p_email: 'c@x.com' })).error, 'invalid');
});

test('bad token returns session error', async () => {
  const r = await rpc(db, 'crew_list_demos', { p_token: 'nope' });
  assert.deepEqual([r.error, r.message], ['session', 'Your session has ended. Log in again.']);
});

test('bucket demos is private, html only, 10 MB', async () => {
  const row = (await db.query(`select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'demos'`)).rows[0];
  assert.deepEqual({ ...row, file_size_limit: Number(row.file_size_limit) },
    { public: false, file_size_limit: 10485760, allowed_mime_types: ['text/html'] });
});
