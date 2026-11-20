# Part 1: Client Demos and OTP Login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crew upload single-file HTML demos to a private bucket and share them by email. Invited clients log in with an emailed 6-digit code and use the demos in a sandboxed iframe.

**Architecture:** One migration (`0007_client_demos.sql`) adds `demos`, `demo_shares`, `private.demo_views`, a private `demos` bucket, token-checked crew RPCs, client RLS on `auth.jwt()->>'email'`, and a Before User Created hook. Two new static pages (`client.html`, `demo.html`) use Supabase Auth OTP. A shared `demo-frame.js` builds the sandboxed `srcdoc` (CSP meta + storage shim). The crew portal in `index.html` gets a Demos section.

**Tech Stack:** Postgres/Supabase (plpgsql, RLS, storage), supabase-js v2 from the CDN, plain HTML/JS for the new pages, the DC template runtime (`support.js`) for the portal. Tests: Node 22 `node:test`, `@electric-sql/pglite` (with pgcrypto), `playwright@1.61.1` (chromium 1228 is cached).

**Spec:** `docs/superpowers/specs/2026-11-19-workbench-creatorsphere-design.md`, sections "Part 1" and "Builder-check resolutions". Where they differ, the resolutions win.

## Global Constraints

- Migration file: `supabase/migrations/0007_client_demos.sql`. Do not edit 0001–0006.
- Never apply anything to the live project (`emhtpgfgmtbmscwvpzqq`). The owner does that from the "Live rollout" section.
- Crew RPCs: `security definer set search_path = ''`, first arg `p_token text`, `private.crew_from_token`, errors via `private.fail(code, message)`, return `jsonb` with `ok`. Then `revoke all … from public` and `grant execute … to anon, authenticated`.
- Session error copy is verbatim: `private.fail('session', 'Your session has ended. Log in again.')`.
- Ownership error: `private.fail('forbidden', 'That demo isn''t yours.')`.
- Bucket `demos`: `public = false`, `file_size_limit = 10485760`, `allowed_mime_types = array['text/html']`.
- Demo file paths: `demo/<24 hex>.html`, minted by `crew_demo_upload_ticket`. Every upload gets a new path.
- Revoke sets `revoked_at = now()` and `path = null`. Nothing deletes storage objects. Keep this comment in the migration: `-- shortcut: orphaned demo files are never removed; add a cleanup Edge Function or a dashboard purge when storage use matters.`
- Emails: plain `text`, stored `lower(btrim())`, compared with `lower()`. No citext.
- Iframe sandbox, exact: `allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox`. Never `allow-same-origin`.
- Demo CSP, exact (one line in the meta `content`):
  `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://cdn.tailwindcss.com https://code.jquery.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net data:; img-src https: data: blob:; media-src https: data: blob:; connect-src https:; frame-src 'none'`
- The CSP meta and bridge script go right after `<head>`. Nothing ever goes before `<!doctype>`.
- No "Claude" or claude.ai text or links anywhere in `client.html` or `demo.html`.
- New pages: no DC runtime. Plain HTML, inline `<style>` and `<script>`. Load `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2` then `./supabase-client.js`, like `index.html:7-8`. Site look: `background:#0b0b0a; color:#f4f3ef`, Archivo body, JetBrains Mono uppercase labels, 2px `#f4f3ef` borders, `border-radius:0`, accent `oklch(0.8 0.17 95)`, primary button with `box-shadow:4px 4px 0 oklch(0.8 0.17 95)`. Same Google Fonts link as `index.html:13`.
- Render all DB text with `textContent` (or template interpolation in the portal). Never `innerHTML` with data.
- Commits go to branch `client-demos-custom-pages`, only when the orchestrator allows. Nothing is pushed.

## Review Focus

1. **Mixed-case email.** A client logs in as `Ana@Example.com` and was shared as `ana@example.com`. They must see the demo. Test: Task 3 `email match ignores case`.
2. **Demo with no `<head>` or no doctype** (many hand-written files). The CSP must still be the first thing in the head, and nothing may precede a doctype. Test: Task 4 `wrap` cases 2–4.
3. **Re-upload replaces the file.** The client must get the new file, and the old path must become unreadable. Test: Task 3 `old version path is unreadable after a swap`.
4. **A demo ticket used against the public `media` bucket** (HTML published publicly under a fake image type). It must be refused. Test: Task 3 `media bucket refuses a demo ticket`.
5. **Hook rejection shown to a client.** An uninvited email must get a clear message, not a silent "code sent". Test: Task 5 `uninvited email shows the hook message`.

---

### Task 1: Test harness and Supabase stubs

**Files:**
- Create: `tests/package.json`
- Create: `tests/sql/stub.sql`
- Create: `tests/sql/db.js`
- Create: `tests/sql/migrations.test.js`
- Modify: `.gitignore` (add `tests/node_modules/`)

**Interfaces:**
- Produces:
  - `freshDb(): Promise<PGlite>` loads `stub.sql`, then every `supabase/migrations/*.sql` in name order (so 0007 is picked up when it exists).
  - `crewToken(db, name): Promise<{ id: string, token: string }>` inserts `public.crew(name)` and calls `public.crew_set_pin(id, '123456')`.
  - `as(db, role, email|null, fn): Promise<any>` runs `set role <role>`, sets `request.jwt.claims` to `{"email": email, "role": role}` (or clears it), awaits `fn()`, and always runs `reset role` and clears the claims.
  - `rpc(db, fn, args): Promise<object>` runs `select public.<fn>(...)` with named args and returns the jsonb.

- [ ] **Step 1: Write `tests/package.json`**

```json
{
  "name": "creatorsphere-tests",
  "private": true,
  "type": "module",
  "scripts": { "test": "node --test --test-concurrency=1" },
  "devDependencies": { "@electric-sql/pglite": "^0.3.0", "playwright": "1.61.1" }
}
```

Run: `cd tests && npm install`. Expected: installs. `npx playwright --version` prints `Version 1.61.1`. Do not run `playwright install`, because chromium-1228 is already in `~/Library/Caches/ms-playwright`.

- [ ] **Step 2: Write `tests/sql/stub.sql`**

This stands in for what Supabase provides before migrations run. It is decision-heavy, so here it is in full:

```sql
create role anon nologin; create role authenticated nologin;
create role service_role nologin bypassrls; create role supabase_auth_admin nologin;
create schema extensions; create schema auth; create schema storage;
grant usage on schema public, auth, storage to anon, authenticated, service_role, supabase_auth_admin;
-- Supabase grants these by default; mirror it so missing revokes show up in tests.
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create table auth.users (id uuid primary key default gen_random_uuid(), email text);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub', '')::uuid $$;

create table storage.buckets (id text primary key, name text not null, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets,
  name text, owner uuid, metadata jsonb, created_at timestamptz default now(), unique (bucket_id, name));
alter table storage.objects enable row level security;
grant select, insert, update, delete on storage.objects to anon, authenticated, service_role;
grant select on storage.buckets to anon, authenticated, service_role;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
```

- [ ] **Step 3: Write `tests/sql/db.js`** with the four helpers above. `new PGlite({ extensions: { pgcrypto } })`, importing `pgcrypto` from `@electric-sql/pglite/contrib/pgcrypto`. Use `db.exec(fileText)` per file. Resolve the migrations folder from `import.meta.url` (`../../supabase/migrations`).

- [ ] **Step 4: Write `tests/sql/migrations.test.js`**

```js
test('existing migrations load on the stub', async () => {
  const db = await freshDb();
  const { id, token } = await crewToken(db, 'Ana');
  assert.equal((await rpc(db, 'crew_session', { p_token: token })).crew_id, id);
  assert.equal((await db.query(`select public from storage.buckets where id = 'media'`)).rows[0].public, true);
});
```

- [ ] **Step 5: Run it.** `cd tests && node --test sql/migrations.test.js`. Expected: PASS. If a 0001–0006 statement fails on the stub, fix the stub, never the migration.

- [ ] **Step 6: Commit** `tests/package.json tests/package-lock.json tests/sql .gitignore` with message `test: PGlite harness with auth/storage stubs`.

---

### Task 2: Migration 0007, part A (tables, bucket, crew RPCs)

**Files:**
- Create: `supabase/migrations/0007_client_demos.sql`
- Test: `tests/sql/demos-crew.test.js`

**Interfaces:**
- Consumes: Task 1 helpers.
- Produces (SQL, all `returns jsonb`):
  - `public.crew_list_demos(p_token text)` returns `{ok, demos:[demo_json…]}`, newest `updated_at` first, own rows only.
  - `public.crew_demo_upload_ticket(p_token text)` returns `{ok, path}`, with path `demo/<24 hex>.html`.
  - `public.crew_save_demo(p_token text, p_id text, p_data jsonb)` returns `{ok, demo}`. `p_data` is `{title, note, expires_at, path}`.
  - `public.crew_share_demo(p_token text, p_id text, p_email text)` returns `{ok, demo}`.
  - `public.crew_unshare_demo(p_token text, p_id text, p_email text)` returns `{ok, demo}`.
  - `public.crew_revoke_demo(p_token text, p_id text)` returns `{ok, demo}`.
  - `private.demo_json(p_id text)` returns `{id, title, note, expires_at, revoked_at, created_at, updated_at, has_file, shares:[email] (sorted), views:[{email, at}] (latest 20, newest first)}`.

Schema (the header comment lists the two owner dashboard steps from "Live rollout"):
- `public.demos(id text pk, crew_id uuid not null references public.crew on delete cascade, title text not null, note text not null default '', path text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(), expires_at timestamptz, revoked_at timestamptz)`, plus an index on `crew_id`.
- `public.demo_shares(demo_id text references public.demos on delete cascade, email text not null check (email = lower(email)), created_at timestamptz not null default now(), primary key (demo_id, email))`.
- `private.demo_views(demo_id text not null references public.demos on delete cascade, email text not null, at timestamptz not null default now(), user_agent text)`, plus an index on `(demo_id, at desc)`.
- RLS is enabled on all three. This task adds no policies.
- Upload tickets: drop `upload_tickets_kind_check`, then re-add it as `kind in ('crew','product','project','demo')`.
- Bucket: `insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('demos','demos',false,10485760,array['text/html']) on conflict (id) do nothing;`
- Storage insert: `create or replace private.upload_ticket_ok(p_name text)` with the same body plus `and kind <> 'demo'`. This keeps demo tickets out of the public `media` bucket. Add `private.demo_ticket_ok(p_name text)` (`kind = 'demo' and expires_at > now()`, security definer). Add a policy `"crew demo uploads"` on `storage.objects for insert to anon, authenticated with check (bucket_id = 'demos' and private.demo_ticket_ok(name))`.

RPC rules:
- `crew_demo_upload_ticket`: same body as `crew_upload_ticket` in 0005 (purge expired, cap of 10 tickets per crew, 5-minute expiry), with `kind = 'demo'` and the `.html` extension.
- `crew_save_demo`:
  - `title`: `btrim`, 1–80 chars, else `invalid` "Give the demo a title (80 characters max)."
  - `note`: up to 500 chars, else `invalid` "Note is too long (500 characters max)."
  - `expires_at`: `nullif(…,'')::timestamptz` inside `begin … exception when others` → `invalid` "Pick a valid expiry date."
  - Existing `p_id`: must have `crew_id = v_crew`, else `forbidden`. If `revoked_at is not null`, `invalid` "This demo was revoked. Make a new one."
  - `path`: a new demo needs one (`invalid` "Upload the HTML file first."). On an existing demo, a missing or empty path keeps the current file. A path that differs from the current one must match `^demo/[0-9a-f]{24}\.html$`, have a `private.upload_tickets` row for this crew with `kind='demo'`, and exist in `storage.objects` with `bucket_id='demos'`. Otherwise `invalid` "The file didn't upload properly. Try again." On success, set `path` and delete the ticket.
  - New id: `encode(extensions.gen_random_bytes(8),'hex')`. Set `updated_at = now()` on every save.
- `crew_share_demo`: own demo, not revoked. Email is `lower(btrim())`, at most 254 chars, and matches `^[^@\s]+@[^@\s]+\.[^@\s]+$`, else `invalid` "That doesn't look like an email address." Insert with `on conflict do nothing`.
- `crew_unshare_demo`: own demo; delete the row (`lower(btrim(p_email))`).
- `crew_revoke_demo`: own demo; `revoked_at = coalesce(revoked_at, now()), path = null, updated_at = now()`.
- Grants: `revoke all on function private.demo_json(text), private.demo_ticket_ok(text) from public, anon, authenticated`, then `grant execute on function private.demo_ticket_ok(text) to anon, authenticated`. Apply the 0001 pattern to the six public RPCs.

- [ ] **Step 1: Write the failing tests** in `tests/sql/demos-crew.test.js`. Use one `freshDb()` in `before`, with crew `Ana` and `Ben`. A helper `upload(db, token)` gets a ticket, then runs `as(db,'anon',null, () => db.query("insert into storage.objects(bucket_id,name) values('demos',$1)",[path]))` and returns the path.

```js
test('new demo needs an uploaded file', async () => {
  const r = await rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: null, p_data: { title: 'Pitch' } });
  assert.deepEqual([r.ok, r.error], [false, 'invalid']);
});
test('crew creates a demo from their own ticket', async () => {
  const path = await upload(db, ana.token);
  const r = await rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: null, p_data: { title: ' Pitch ', path } });
  assert.equal(r.ok, true); assert.equal(r.demo.title, 'Pitch'); assert.equal(r.demo.has_file, true);
  assert.match(r.demo.id, /^[0-9a-f]{16}$/);
});
test("another crew member's ticket path is refused", async () => {
  const path = await upload(db, ben.token);
  const r = await rpc(db, 'crew_save_demo', { p_token: ana.token, p_id: null, p_data: { title: 'X', path } });
  assert.equal(r.error, 'invalid');
});
test('crew_list_demos returns only own demos', /* Ana sees 1, Ben sees 0 */);
test("crew cannot save, share, unshare or revoke another crew member's demo", /* each returns error 'forbidden' */);
test('share lowercases, dedupes and validates email', /* ' Ana@X.COM ' twice -> shares ['ana@x.com']; 'nope' -> 'invalid' */);
test('unshare removes the email', /* shares [] */);
test('revoke nulls the path and blocks later save and share', /* has_file false, revoked_at set; save/share -> 'invalid' */);
test('bad token returns session error', /* error 'session', message 'Your session has ended. Log in again.' */);
test('bucket demos is private, html only, 10 MB', /* row = { public:false, file_size_limit:10485760, allowed_mime_types:['text/html'] } */);
```

- [ ] **Step 2: Run them.** `cd tests && node --test sql/demos-crew.test.js`. Expected: FAIL (`function public.crew_save_demo … does not exist`).

- [ ] **Step 3: Write the part-A content of `0007_client_demos.sql`** as specified above.

- [ ] **Step 4: Run them again.** `node --test sql/` is expected to PASS. That run includes `migrations.test.js`, which now loads 0007 too.

- [ ] **Step 5: Commit** `supabase/migrations/0007_client_demos.sql tests/sql/demos-crew.test.js` with message `feat(db): demos tables, private bucket and crew demo RPCs`.

---

### Task 3: Migration 0007, part B (client access, view log, invite hook)

**Files:**
- Modify: `supabase/migrations/0007_client_demos.sql` (append)
- Test: `tests/sql/demos-client.test.js`

**Interfaces:**
- Consumes: the Task 2 tables and RPCs.
- Produces:
  - `private.client_demo_ok(p_id text) returns boolean`: `stable security definer set search_path = ''`. It is true when the demo exists, `revoked_at is null`, `path is not null`, `expires_at` is null or in the future, and a `demo_shares` row has `email = lower(auth.jwt()->>'email')`.
  - Policy `"shared client read"` on `public.demos for select to authenticated using (private.client_demo_ok(id))`.
  - Policy `"shared client read"` on `storage.objects for select to authenticated using (bucket_id = 'demos' and exists (select 1 from public.demos d where d.path = objects.name and private.client_demo_ok(d.id)))`.
  - `public.client_log_view(p_demo_id text) returns jsonb`: security definer. If `client_demo_ok` is false, return `private.fail('forbidden','That demo isn''t available.')`. Otherwise insert `(p_demo_id, lower(auth.jwt()->>'email'), now(), left(current_setting('request.headers', true)::jsonb->>'user-agent', 300))` and return `{ok:true}`. Wrap the header read so a missing setting yields null.
  - `public.hook_before_user_created(event jsonb) returns jsonb`: `language sql stable`, security **invoker** (as the Supabase hook docs recommend). It returns `'{}'::jsonb` when `exists (select 1 from public.demo_shares where email = lower(event->'user'->>'email'))`. Otherwise it returns `jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'That email hasn''t been invited. Ask the person who shared a demo with you.'))`.
  - Grants:
    - `private.client_demo_ok`: revoke from public, anon, authenticated; grant to authenticated.
    - `client_log_view`: revoke from public, anon; grant to authenticated.
    - Hook: revoke from public, anon, authenticated; grant execute to supabase_auth_admin.
    - `grant usage on schema public to supabase_auth_admin; grant select on public.demo_shares to supabase_auth_admin;`
    - Policy `"auth hook read"` on `public.demo_shares for select to supabase_auth_admin using (true)`. RLS is on, so the grant alone returns no rows.
  - Crew `demo_json.views` now reads `private.demo_views`. Task 2 already defines this, so nothing changes there.

- [ ] **Step 1: Write the failing tests** in `tests/sql/demos-client.test.js`. In `before`, Ana has demo `d1` (path `p1`) shared with `client@x.com`, and demo `d2` that is not shared.

```js
test('shared client selects the demo row and storage object', async () => {
  await as(db, 'authenticated', 'client@x.com', async () => {
    assert.deepEqual((await db.query('select id from public.demos')).rows.map(r => r.id), [d1]);
    assert.deepEqual((await db.query(`select name from storage.objects where bucket_id='demos'`)).rows.map(r => r.name), [p1]);
  });
});
test('email match ignores case', /* claims 'Client@X.com' -> sees d1 */);
test('other email sees no rows and no objects', /* 'other@x.com' -> [] and [] */);
test('anon sees no demos, shares or demo objects', /* as anon -> 0 rows each */);
test('authenticated cannot read demo_shares or insert demos', /* select -> 0 rows; insert -> throws */);
test('expired demo is hidden', /* postgres sets expires_at = now() - interval '1 minute' -> client sees [] ; then reset to null */);
test('old version path is unreadable after a swap', /* crew_save_demo with new path p2 -> client objects = [p2] only, p1 hidden */);
test('revoked demo is hidden', /* crew_revoke_demo -> client sees no row, no object */); // run last, or on its own demo
test('demos bucket insert needs a demo ticket', /* anon insert 'demos' + random 'demo/…html' -> throws; + a media ticket path from crew_upload_ticket(p_kind:'product',p_ext:'jpg') -> throws */);
test('media bucket refuses a demo ticket', /* anon insert bucket 'media' with a crew_demo_upload_ticket path -> throws */);
test('client_log_view records only visible demos and crew sees it', /* d1 -> ok, crew_list_demos views[0].email = 'client@x.com'; d2 -> error 'forbidden' */);
test('anon cannot call client_log_view', /* as anon -> throws permission denied */);
test('hook rejects unknown emails and accepts shared ones in any case', async () => {
  await as(db, 'supabase_auth_admin', null, async () => {
    const q = e => db.query('select public.hook_before_user_created($1) r', [{ user: { email: e } }]).then(x => x.rows[0].r);
    assert.equal((await q('stranger@x.com')).error.http_code, 403);
    assert.deepEqual(await q('CLIENT@x.com'), {});
  });
});
test('hook is not callable by anon or authenticated', /* both throw permission denied */);
```

- [ ] **Step 2: Run them.** `node --test sql/demos-client.test.js`. Expected: FAIL.

- [ ] **Step 3: Append part B to `0007_client_demos.sql`.**

- [ ] **Step 4: Run them again.** `node --test sql/`. Expected: all PASS.

- [ ] **Step 5: Commit** with message `feat(db): client RLS for shared demos, view log, invite-only hook`.

---

### Task 4: `demo-frame.js` (srcdoc builder)

**Files:**
- Create: `demo-frame.js` (repo root, next to `supabase-client.js`)
- Test: `tests/unit/demo-frame.test.js`

**Interfaces:**
- Produces: `window.CSDemo = { SANDBOX: string, CSP: string, wrap(html: string): string }`. `SANDBOX` and `CSP` are the exact strings from Global Constraints. `wrap` returns `html` with `INJECT` placed so that:
  1. If `/<head(\s[^>]*)?>/i` matches (it must not match `<header>`), `INJECT` goes right after that tag.
  2. Else if `/<html(\s[^>]*)?>/i` matches, `<head>INJECT</head>` goes right after it.
  3. Else if `/^\s*<!doctype[^>]*>/i` matches, `<head>INJECT</head>` goes right after it.
  4. Else `<head>INJECT</head>` is prepended.
- `INJECT` is `<meta http-equiv="Content-Security-Policy" content="${CSP}">` followed by an inline `<script>`. For `localStorage` and `sessionStorage`, the script reads `window[n].length` inside a try block. If that throws, it runs `Object.defineProperty(window, n, { value: memStore(), configurable: true })`, where `memStore` implements `getItem/setItem/removeItem/clear/key/length` over a plain object.

- [ ] **Step 1: Write the failing tests.** Load the file with `vm.runInNewContext(src, { window: {} })` and read `ctx.window.CSDemo`.

```js
const META = '<meta http-equiv="Content-Security-Policy"';
test('injects right after <head>', () => {
  const out = wrap('<!doctype html><html><head><title>t</title></head><body></body></html>');
  assert.ok(out.startsWith('<!doctype html><html><head>' + META));
});
test('no head: adds one after <html>', () => assert.ok(wrap('<!DOCTYPE html><html lang="en"><body>x</body></html>').startsWith('<!DOCTYPE html><html lang="en"><head>' + META)));
test('doctype only: head goes after doctype', () => assert.ok(wrap('<!doctype html><p>x</p>').startsWith('<!doctype html><head>' + META)));
test('bare fragment: head is prepended', () => assert.ok(wrap('<p>x</p>').startsWith('<head>' + META)));
test('<header> is not mistaken for <head>', () => assert.ok(wrap('<!doctype html><header>h</header>').startsWith('<!doctype html><head>' + META)));
test('sandbox and CSP constants', () => {
  assert.equal(CSDemo.SANDBOX, 'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox');
  assert.ok(!CSDemo.SANDBOX.includes('allow-same-origin'));
  assert.match(CSDemo.CSP, /connect-src https:/); assert.match(CSDemo.CSP, /default-src 'none'/);
});
```

- [ ] **Step 2: Run them.** `node --test unit/`. Expected: FAIL (file missing).
- [ ] **Step 3: Implement `demo-frame.js`** as an IIFE that sets `window.CSDemo`.
- [ ] **Step 4: Run them again.** `node --test unit/`. Expected: PASS.
- [ ] **Step 5: Commit** with message `feat: sandboxed demo srcdoc builder`.

---

### Task 5: Browser test kit and `client.html`

**Files:**
- Create: `tests/browser/kit.js`
- Create: `tests/browser/fake-supabase.js`
- Create: `client.html`
- Test: `tests/browser/client.test.js`

**Interfaces:**
- Produces:
  - `kit.js` exports `startServer(): Promise<{ url, stop }>`. It spawns `python3 -m http.server 8765` with `cwd` at the repo root and polls until `http://localhost:8765/` answers.
  - `kit.js` exports `openPage(browser, path, fake, init?)`. It creates a context and serves `fake-supabase.js` for `https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2*`. It lets `localhost:8765` and `unpkg.com` (React for `index.html`) through and aborts every other request. Before load it sets `window.__fake = fake` and `window.__calls = []` with `addInitScript`, runs the optional `init` script, then goes to `http://localhost:8765/<path>`.
  - `fake-supabase.js` sets `window.supabase.createClient()` to a fake `sb` that reads `window.__fake` and pushes `[method, ...args]` to `window.__calls`. Its surface:
    - `auth.getSession()` returns `{data:{session: __fake.session||null}}`.
    - `auth.signInWithOtp(a)` returns `{error: __fake.otpError ? {message: __fake.otpError} : null}`.
    - `auth.verifyOtp(a)` returns `{data:{session:{user:{email:a.email}}}, error:null}` and sets `__fake.session`.
    - `auth.signOut()` clears the session.
    - `from(t)` is a thenable chain with `.select() .eq(col,val) .order() .maybeSingle()`. It reads `__fake.tables[t] || []`, applies `eq` filters, and resolves `{data, error:null}`.
    - `rpc(fn, args)` resolves `{data: typeof v === 'function' ? v(args) : v, error:null}` from `__fake.rpc[fn]`, or `{data:null, error:{message:'nope'}}` when `fn` is missing.
    - `storage.from(b).download(p)` returns a `Blob` of `__fake.files[p]`, or an error.
    - `storage.from(b).upload(p, f, o)` records the call and returns `{data:{path:p}, error:null}`.

`client.html` behavior:
- Head: the CDN supabase-js, then `./supabase-client.js`, the fonts link and inline styles. The title is `CreatorSphere · Client demos`.
- On load, `sb.auth.getSession()`. A session shows the **list** view; no session shows the **email** view.
- Email view: `<input type="email" id="email">` and a "Send code" button. It calls `sb.auth.signInWithOtp({ email, options:{ shouldCreateUser:true } })`. On error, `#msg` shows `error.message`. On success, the code view shows "We sent a 6-digit code to <email>".
- Code view: `<input id="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code">`, a "Log in" button and "Use a different email". It calls `sb.auth.verifyOtp({ email, token, type:'email' })`. On error, `#msg` shows "That code didn't work. Check it, or send a new one."
- List view: "Your demos". `sb.from('demos').select('id,title,note,updated_at').order('updated_at', { ascending:false })`. Each demo is an `<a href="demo.html#<id>">` with the title and, if present, the note. With no demos it shows "Nothing has been shared with <email> yet." There is a "Log out" button (`sb.auth.signOut()`, then the email view).

- [ ] **Step 1: Write the failing tests** (`before`: `startServer()` and `chromium.launch()`).

```js
test('OTP flow: email, code, then demo list', async () => {
  const page = await openPage(browser, 'client.html', { session: null, tables: { demos: [{ id: 'abc', title: 'Loop app', note: 'v2', updated_at: '2026-11-20' }] } });
  await page.fill('#email', 'client@x.com'); await page.click('text=Send code');
  await page.waitForSelector('#code');
  await page.fill('#code', '123456'); await page.click('text=Log in');
  await page.waitForSelector('a[href="demo.html#abc"]');
  const calls = await page.evaluate(() => window.__calls);
  assert.deepEqual(calls.find(c => c[0] === 'signInWithOtp')[1], { email: 'client@x.com', options: { shouldCreateUser: true } });
  assert.deepEqual(calls.find(c => c[0] === 'verifyOtp')[1], { email: 'client@x.com', token: '123456', type: 'email' });
});
test('uninvited email shows the hook message', /* otpError: "That email hasn't been invited…" -> #msg has that text; #code absent */);
test('existing session shows the list, log out returns to email', /* session set -> list visible; click Log out -> #email visible */);
test('no demos shows the empty message', /* tables.demos [] -> text "Nothing has been shared with" */);
test('page never mentions Claude', /* (await page.content()) !~ /claude/i */);
```

- [ ] **Step 2: Run them.** `node --test browser/client.test.js`. Expected: FAIL (404 on `client.html`).
- [ ] **Step 3: Write `kit.js`, `fake-supabase.js` and `client.html`.**
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat: client OTP login page`.

---

### Task 6: `demo.html`

**Files:**
- Create: `demo.html`
- Test: `tests/browser/demo.test.js`

**Interfaces:**
- Consumes: `CSDemo` (Task 4), `client_log_view` (Task 3), the Task 5 kit.
- Behavior:
  - Head: the CDN supabase-js, `./supabase-client.js` and `./demo-frame.js`.
  - Body: a top bar of 44px or less: "CreatorSphere · <title> · Log out". "CreatorSphere" links to `client.html`. Below it, `<iframe id="demo" title="Demo">` fills the rest of the viewport (`height: calc(100vh - bar)`, no border).
  - Set `iframe.sandbox` from `CSDemo.SANDBOX` in script before any `srcdoc` is set. Also write the same literal attribute in the HTML.
  - Flow:
    1. No session: `location.replace('client.html')`.
    2. `id = decodeURIComponent(location.hash.slice(1))`. Run `sb.from('demos').select('title,path').eq('id', id).maybeSingle()`. If there is no row, show "This demo isn't available. Back to your demos" with a link to `client.html` and no iframe.
    3. `sb.storage.from('demos').download(path)`. On error, show the same message.
    4. `iframe.srcdoc = CSDemo.wrap(await blob.text())`, and set `document.title` to the demo title.
    5. `sb.rpc('client_log_view', { p_demo_id: id })`, without awaiting. Errors are ignored.
  - `hashchange` reloads the page.
  - Log out: `await sb.auth.signOut()`, then go to `client.html`.

Test fixture HTML (`tests/browser/fixtures/probe.html`):

```html
<!doctype html><html><head><title>probe</title></head><body><script>
localStorage.setItem('k','v'); document.body.dataset.ls = localStorage.getItem('k');
try { document.body.dataset.leak = String(parent.sessionStorage.getItem('cs-crew-session')); } catch (e) { document.body.dataset.leak = 'blocked'; }
</script></body></html>
```

- [ ] **Step 1: Write the failing tests.** The fake has a session for `client@x.com`, `tables.demos = [{ id:'abc', title:'Loop app', path:'demo/aa.html' }]` and `files['demo/aa.html'] = <probe.html>`. The `init` script runs `sessionStorage.setItem('cs-crew-session','secret')`. Open `demo.html#abc`.

```js
test('iframe is sandboxed without allow-same-origin', async () => {
  const sb = await page.getAttribute('#demo', 'sandbox');
  assert.deepEqual(sb.split(/\s+/).sort(), ['allow-forms','allow-modals','allow-popups','allow-popups-to-escape-sandbox','allow-scripts']);
});
test('CSP meta comes after doctype, first inside head', async () => {
  const doc = await page.getAttribute('#demo', 'srcdoc');
  assert.match(doc, /^<!doctype html><html><head><meta http-equiv="Content-Security-Policy"/);
  const f = page.frameLocator('#demo');
  assert.equal(await f.locator('head > :first-child').getAttribute('http-equiv'), 'Content-Security-Policy');
});
test('localStorage shim works inside the frame', /* frameLocator body data-ls === 'v' */);
test('parent sessionStorage is unreachable from the frame', /* body data-leak === 'blocked' */);
test('top bar shows the title and logs a view', /* text 'Loop app' and 'Log out' visible; __calls has ['rpc','client_log_view',{p_demo_id:'abc'}] */);
test('no session goes to client.html', /* session null -> page.url() ends with '/client.html' */);
test('unknown id shows the unavailable message', /* demo.html#zzz -> text "This demo isn't available" ; no #demo[srcdoc] */);
test('page chrome never mentions Claude', /* outer page.content() minus the srcdoc attribute !~ /claude/i */);
```

- [ ] **Step 2: Run them.** `node --test browser/demo.test.js`. Expected: FAIL.
- [ ] **Step 3: Write `demo.html`.**
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat: sandboxed demo viewer page`.

---

### Task 7: Crew portal Demos section (`index.html`)

**Files:**
- Modify: `index.html`
  - head, line 8: add `<script src="./demo-frame.js"></script>` after `supabase-client.js`.
  - template: add a new `<section>` after the Store listings section, before `</main>` (about line 924). Copy the Previous-work markup style (`index.html:737-812`).
  - `class Component`: `enter` (about line 1234), `loadMine` (about line 1240), `logout` (about line 1247), `portalVals` return (about line 1342), and the `state` initializer (about line 1422).
- Test: `tests/browser/portal.test.js`

**Interfaces:**
- Consumes: the Task 2 RPCs and `CSDemo`.
- State: `demos: []`, `editingD: null`. Reset both in `enter`, `logout` and the initial state.
- `demoDraft(r)` returns `{ key:r.id, id:r.id, title:r.title, note:r.note, expires:(r.expires_at||'').slice(0,10), revoked:!!r.revoked_at, hasFile:r.has_file, shares:r.shares, views:r.views, file:null, html:'', email:'', msg:'', busy:false, confirm:false, dirty:false }`.
- `loadMine` adds `this.rpc('crew_list_demos', {})` to its `Promise.all` and sets `demos: c.demos.map(demoDraft)`.
- New methods on `Component`:
  - `async pickDemo(key, file)`: rejects a file over 10 MB ("Demo is over 10 MB.") or one not named `.html`/`.htm` ("Pick a single .html file."). Then sets `{ file, html: await file.text(), dirty:true }`.
  - `async saveDemo(key)`: if `file` is set, call `t = rpc('crew_demo_upload_ticket', {})`, then `sb.storage.from('demos').upload(t.path, file, { contentType:'text/html' })` (on error: "Upload failed. Try again."). Then `rpc('crew_save_demo', { p_id, p_data:{ title, note, expires_at: expires ? expires + 'T23:59:59Z' : null, path: t?.path } })`. Replace the draft with `demoDraft(r.demo)` and keep `html` so the preview stays. msg: "Saved ✓".
  - `async shareDemo(key)` calls `crew_share_demo { p_id, p_email: email }`. `async unshareDemo(key, email)` calls `crew_unshare_demo`. Both replace the draft from `r.demo` and clear `email`.
  - `async revokeDemo(key)`: the first click sets `confirm` with msg "The client loses access for good." The second click calls `crew_revoke_demo`.
- `portalVals` adds:
  - `addDemo`: a new draft with `{ title:'', note:'', expires:'', shares:[], views:[], hasFile:false }`, `key:'new-'+Date.now()`, `id:null`.
  - `noDemos`.
  - `demos`: per row, `title`, `sub` ("N shared · M views · expires D" or "Revoked"), `badge`/`badgeBg` (Unsaved yellow, Revoked `#8a8882`, Expired `#8a8882`, Live green, as in the existing `row()`), `toggle`/`toggleLabel`, `open`, and `fld('title'|'note'|'expires'|'email')`.
  - `pickFile` (onChange; files[0]; reset value) and `fileLabel` ("Replace HTML file", or "Pick HTML file" when there is no file yet).
  - `hasPreview: !!html` and `previewDoc: CSDemo.wrap(html)`.
  - `shares: [{ email, remove }]`, `share`, `views: [{ email, at: new Date(at).toLocaleString('en-GB') }]` and `noViews`.
  - `save`, `revoke`, `revokeLabel`, `msg`, `canEdit: !revoked`.
  - `clientLink: location.origin + location.pathname.replace(/[^/]*$/, '') + 'client.html'`.
- Template, inside `<sc-if value="{{ d.open }}">`:
  - Inputs for title (maxlength 80), note (textarea, maxlength 500) and expiry (`type="date"`).
  - A file label with `<input type="file" accept=".html,text/html" style="display:none">`.
  - In `<sc-if value="{{ d.hasPreview }}">`: `<iframe title="Demo preview" sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox" srcdoc="{{ d.previewDoc }}" style="width:100%;height:420px;border:2px solid #f4f3ef;background:#fff">`. If the runtime drops `srcdoc`, use a React ref that sets `iframe.srcdoc` instead, and keep the test.
  - The share list with ✕ buttons, an email input with a "Share" button, a "Recent views" list ("No views yet."), the client link line ("Clients log in at <clientLink>"), and the action bar (msg, Revoke, Save).
  - Section heading `Client<br>demos`. Intro copy: "Upload a single HTML file, then share it by email. Clients log in with a code sent to that email and only see demos shared with them."
  - Button: `+ New demo`. Empty text: "No demos yet."

- [ ] **Step 1: Write the failing tests.**
  - Fake tables: `crew: [{ id:'c1', name:'Ana', status:'', bio:'', photo_url:null }]`, with the other loadData tables empty.
  - Fake RPCs: `crew_has_pin: true` and `crew_login: { ok:true, crew_id:'c1', token:'t' }`. `crew_session`, `crew_my_products` (`{ ok:true, products:[] }`) and `crew_my_projects` (`{ ok:true, projects:[] }`) are ok.
  - `crew_list_demos: { ok:true, demos:[{ id:'d1', title:'Loop app', note:'', expires_at:null, revoked_at:null, has_file:true, shares:['client@x.com'], views:[{ email:'client@x.com', at:'2026-11-20T10:00:00Z' }] }] }`.
  - `crew_demo_upload_ticket: { ok:true, path:'demo/' + 'a'.repeat(24) + '.html' }`. `crew_save_demo: args => ({ ok:true, demo:{ …d1, title: args.p_data.title } })`.
  - Log in through the UI: click `.cs-door`, click `text=Ana`, fill the PIN input with `123456`, press Enter.

```js
test('Demos section renders a demo with its shares and views', async () => {
  await page.waitForSelector('text=Client');
  await page.click('text=Loop app');
  assert.ok(await page.isVisible('text=client@x.com'));
  assert.ok(await page.isVisible('text=Recent views'));
});
test('picking a file shows a sandboxed preview', /* setInputFiles({ name:'d.html', mimeType:'text/html', buffer: probe }) -> iframe[title="Demo preview"] sandbox lacks allow-same-origin and its srcdoc contains 'Content-Security-Policy' */);
test('save uploads through a ticket then saves the path', /* click Save -> __calls order: rpc crew_demo_upload_ticket, upload('demo/aaa…html', file, {contentType:'text/html'}), rpc crew_save_demo with p_data.path === that path */);
test('a non-html file is refused', /* setInputFiles x.txt -> text 'Pick a single .html file.' */);
```

- [ ] **Step 2: Run them.** `node --test browser/portal.test.js`. Expected: FAIL (no Demos section).
- [ ] **Step 3: Implement the index.html changes.**
- [ ] **Step 4: Run the whole suite.** `cd tests && npm test`. Expected: all PASS.
- [ ] **Step 5: Commit** with message `feat(portal): crew Demos section`.

---

## Live rollout (owner-approved only)

Do these after all tests pass and the owner says yes. Order matters.

1. **Apply the migration via MCP:** `mcp__supabase__apply_migration` with `name: "client_demos"` and `query:` set to the full text of `supabase/migrations/0007_client_demos.sql`, unchanged. Do not use `execute_sql` for it, because the migration must be recorded.
2. **Verify via MCP** (`execute_sql`):
   ```sql
   select id, public, file_size_limit, allowed_mime_types from storage.buckets where id = 'demos';
   -- expect: demos | false | 10485760 | {text/html}
   select proname from pg_proc where proname in ('crew_list_demos','crew_demo_upload_ticket','crew_save_demo','crew_share_demo',
     'crew_unshare_demo','crew_revoke_demo','client_log_view','hook_before_user_created','client_demo_ok','demo_ticket_ok');
   -- expect: 10 rows
   select polname from pg_policy where polrelid = 'storage.objects'::regclass and polname in ('crew demo uploads','shared client read');
   -- expect: 2 rows
   select has_function_privilege('anon', 'public.hook_before_user_created(jsonb)', 'execute');  -- expect false
   select has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created(jsonb)', 'execute');  -- expect true
   ```
   Then run `mcp__supabase__get_advisors` (security) and confirm it reports nothing new for `demos`, `demo_shares` or the new functions.
3. **Dashboard steps (owner):**
   - Authentication → Hooks → **Before User Created** → enable. Type: Postgres. Schema `public`, function `hook_before_user_created`.
   - Authentication → Emails → Templates: in **both** "Magic Link" and "Confirm signup", put the code in the body as `{{ .Token }}` (for example, `Your CreatorSphere code is {{ .Token }}`). Remove `{{ .ConfirmationURL }}`. New invitees get "Confirm signup" and returning clients get "Magic Link".
   - Authentication → Providers → Email: check that **Email OTP length is 6**, because `client.html` takes 6 digits. Check that **Confirm email is ON**.
   - Authentication → URL Configuration: no change needed. The OTP code flow uses no redirect.
4. **Smoke test on live:** in the portal, create a demo and share it with an address you own. Log in at `client.html` with the code, open the demo, and confirm a view appears in the portal. Then try `client.html` with an unshared address and expect the "hasn't been invited" message.
