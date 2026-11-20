import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { readFileSync, readdirSync } from 'node:fs';

const here = new URL('.', import.meta.url);
const migrations = new URL('../../../supabase/migrations/', import.meta.url);

export async function freshDb() {
  const db = new PGlite({ extensions: { pgcrypto } });
  await db.exec(readFileSync(new URL('stub.sql', here), 'utf8'));
  for (const f of readdirSync(migrations).filter(f => f.endsWith('.sql')).sort()) {
    try { await db.exec(readFileSync(new URL(f, migrations), 'utf8')); }
    catch (e) { e.message = `${f}: ${e.message}`; throw e; }
  }
  return db;
}

export async function rpc(db, fn, args) {
  const keys = Object.keys(args);
  const list = keys.map((k, i) => `${k} => $${i + 1}`).join(', ');
  const r = await db.query(`select public.${fn}(${list}) as r`, keys.map(k => args[k]));
  return r.rows[0].r;
}

export async function crewToken(db, name) {
  const id = (await db.query('insert into public.crew (name) values ($1) returning id', [name])).rows[0].id;
  const r = await rpc(db, 'crew_set_pin', { p_crew: id, p_pin: '123456' });
  return { id, token: r.token };
}

export async function as(db, role, email, fn) {
  await db.query(`set role ${role}`);
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [email == null ? '' : JSON.stringify({ email, role })]);
  try { return await fn(); }
  finally {
    await db.query('reset role');
    await db.query(`select set_config('request.jwt.claims', '', false)`);
  }
}

// Gets a demo ticket and uploads to it as anon, like the portal does.
export async function upload(db, token) {
  const { path } = await rpc(db, 'crew_demo_upload_ticket', { p_token: token });
  await as(db, 'anon', null, () => db.query("insert into storage.objects(bucket_id,name) values('demos',$1)", [path]));
  return path;
}
