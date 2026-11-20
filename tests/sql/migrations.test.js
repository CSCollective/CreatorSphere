import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, crewToken, rpc } from './db.js';

test('existing migrations load on the stub', async () => {
  const db = await freshDb();
  const { id, token } = await crewToken(db, 'Ana');
  assert.equal((await rpc(db, 'crew_session', { p_token: token })).crew_id, id);
  assert.equal((await db.query(`select public from storage.buckets where id = 'media'`)).rows[0].public, true);
});
