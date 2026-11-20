# Part 3: Workbench "Publish to CreatorSphere" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From workbench, a crew member publishes a project `.html` file, or a Claude artifact, as a CreatorSphere demo (shared by email), a listing's custom page or a project's custom page.

**Architecture:**
- One new server module, `creatorsphere.mjs`, does every Supabase call with `fetch`: PostgREST `/rest/v1/...` and Storage `/storage/v1/object/...`. It keeps the crew token in memory and logs in again when the token expires.
- `server.mjs` adds `/api/creatorsphere/...` routes. The PIN goes into `secrets.mjs` (Keychain), and the other settings go into `~/ClaudeWorkbench/config.json`.
- `public/app.js` adds a Settings card, a Publish dialog (opened from the Design tab and from `.html` files in the Code view), an artifact import box, and a contract-aware Design prompt.
- The page contract is read from the CreatorSphere repo on disk.

**Tech Stack:** Node 20+ built-ins only (`node:http`, `fetch`, `node:child_process`, `node:test`). Plain browser JS in `public/app.js` with the existing `h()` helper. No npm packages.

**Spec:** `/Users/joshuamilsom/Documents/GitHub/CreatorSphere/docs/superpowers/specs/2026-11-19-workbench-creatorsphere-design.md`, sections "Part 3" and "Builder-check resolutions". Where they differ, the resolutions win. The RPCs come from `docs/superpowers/plans/2026-11-20-part1-client-demos.md` (Task 2) and `2026-11-20-part2-custom-pages.md` (Task 1), plus migrations 0001–0005.

## Global Constraints

- Repo: workbench. Work only in the worktree `/Users/joshuamilsom/Documents/GitHub/workbench-creatorsphere`, on branch `creatorsphere-publish`, created from workbench `HEAD`. Never touch `/Users/joshuamilsom/Documents/GitHub/workbench`, which has the owner's uncommitted edits in `android.mjs`, `public/app.js` and `server.mjs`.
- Commit in the worktree only. Never push.
- No npm dependencies and no `package.json`. Tests use `node:test` and run with `node --test tests/creatorsphere.test.mjs`.
- Supabase: `https://emhtpgfgmtbmscwvpzqq.supabase.co`, with the publishable key `sb_publishable_jbkJ6iDiIE1ZjzOzbarwtg_83tHRXAs` (from `CreatorSphere/supabase-client.js`).
  - Every request sends `apikey: <key>` and `authorization: Bearer <key>`. Both work against live REST (checked: `GET /rest/v1/crew` returned 200).
  - The env var `CREATORSPHERE_URL` overrides the base URL, so tests can use a fake server. This follows `integrations.mjs`.
- The crew token lives only in `creatorsphere.mjs` memory. It is never written to disk, never logged and never sent to the browser.
- The PIN secret is named `creatorsphere-pin`. The config key is `cfg.creatorsphere = { crewId, crewName, repo, site }`.
- `claude` is spawned the way `chat()` spawns it: `spawn(CLAUDE_BIN, args, { cwd, shell: WIN, windowsHide: true })`, with the prompt on stdin. Never use `bypassPermissions` or `--dangerously-skip-permissions`. Workbench's README promises "no bypass-permissions mode".
- UI text goes through `h()` and `textContent`, never `innerHTML`.
- Size caps, checked before any network call:
  - demo: 10485760 bytes, message `Demos are 10 MB max.`
  - custom page: 204800 bytes, message `Custom page is too big (200 KB max).`
- Copy, verbatim:
  - Import fallback: `Couldn't import that artifact automatically. Download the HTML from claude.ai and drop it into design/, then pick it here.`
  - Publish dialog hint: `Claude artifact features (window.claude) don't work on CreatorSphere.`
- Live data: Part 1 (0007) and Part 2 (0008) are not live until the owner applies them. Tests never call the live project. Manual checks against live are limited to the crew list and login (0001, already live).

## Review Focus

1. **A wrong or changed PIN during automatic re-login.** Four wrong tries lock the crew account for 15 minutes (`crew_login`, 0001). After one failed login, workbench must stop retrying until the settings change. Test: Task 1 `a failed login is not retried until settings change`.
2. **Re-publishing to an existing demo.** `crew_save_demo` replaces `title`, `note` and `expires_at` from `p_data`, so a bare `{path}` would wipe them. Test: Task 2 `existing demo keeps title, note and expiry`.
3. **Saving a listing or project page.** `crew_save_product` and `crew_save_project` replace the whole row, and `p_publish:false` unpublishes it. The save must resend the full row and its current `published`. Test: Task 2 `product page save resends the full row and keeps published` (the project variant is in the same task).
4. **A bad email in the share list after the demo has saved.** The user must learn that the demo saved and which email failed. Test: Task 2 `bad share email reports that the demo was saved`.
5. **An artifact import that writes nothing, writes non-HTML, or hangs.** The user gets the fallback copy, not a broken file. Test: Task 5 `import that writes nothing gives the fallback copy`, plus the timeout.

---

### Task 0: Spike: can `claude -p` read an artifact? (no product code)

This task decides the exact argv for Task 5. Run every command from a scratch directory, never inside a project.

Already checked read-only, with `claude` 2.1.329 on 2026-11-20:
- `claude -p --help` lists `--allowedTools`, `--tools`, `--permission-mode` and `--output-format`.
- The print-mode tool list includes `Artifact`. The init event of `claude -p "Reply with the single word ok." --output-format stream-json --verbose --max-turns 1` lists `"Artifact"`, plus `"Write"` and `"DesignSync"`.
- Dummy URL: `claude -p '<read https://claude.ai/artifact/00000000-0000-0000-0000-000000000000 with Artifact action "read", write it to design/dummy.html, else reply IMPORT_FAILED: <error>>' --allowedTools "Artifact Write" --output-format json --max-turns 4` exited 0.
  - The result was `IMPORT_FAILED: Claude couldn't check who made this artifact. Let Claude read it?`.
  - `permission_denials` held the `Artifact` read, and no file was written.
  - So in print mode, an `Artifact` read can need a permission answer that `--allowedTools Artifact` does not give. Whether an artifact you own skips that prompt is still unknown.
  - Without `< /dev/null` or a stdin prompt, the CLI also prints `Warning: no stdin data received in 3s`. Always pass the prompt on stdin.

- [ ] **Step 1: Re-check the CLI.** Run `claude --version` and `claude -p --help | grep -n -E "allowedTools|permission-mode|--tools"`. Then run `printf 'Reply ok.' | claude -p --output-format stream-json --verbose --max-turns 1 | head -1 | grep -o '"Artifact"'`. Expected: `"Artifact"`. If it's missing, the verdict is **NO-TOOL**.
- [ ] **Step 2: Get one real artifact URL from the owner** (ask the orchestrator). It must be a claude.ai artifact the owner made. Do not guess one. If none arrives, the verdict is **UNVERIFIED**.
- [ ] **Step 3: Try the variants in order.** Use `mkdir -p design` in a scratch dir, and the prompt that Task 5 specifies for `importPrompt(url, name)` (write it by hand from that spec), with name `spike`. Stop at the first variant that leaves a `design/spike.html` starting with `<!doctype` or `<html` (case-insensitive) and containing the page's real markup, not a summary:
  - a. `--output-format json --max-turns 6 --permission-mode acceptEdits --allowedTools "Artifact,Write"`
  - b. the same with `--permission-mode auto`
  - c. a or b with `Bash(cp *)` added to `--allowedTools`, with the prompt asking Claude to `cp` the file the Artifact read saved, instead of re-typing it with Write. This matters for big pages.
- [ ] **Step 4: Record the verdict** in the Task 5 commit message, and in a one-line comment above `IMPORT_ARGS` in `creatorsphere.mjs`. The verdict is one of: `WORKS (variant x)`, `DENIED`, `UNVERIFIED` or `NO-TOOL`.
  - NO-TOOL: Task 5 ships only the fallback copy, with no spawn.
  - Every other verdict: Task 5 ships the attempt plus the fallback, using the variant that worked, or variant a.

---

### Task 1: `creatorsphere.mjs` core: crew list, login, token, re-login

**Files:**
- Create: `creatorsphere.mjs`
- Create: `tests/fake-supabase.mjs`
- Create: `tests/creatorsphere.test.mjs`

**Interfaces:**
- Produces (`creatorsphere.mjs`). Errors are `Object.assign(new Error(message), { status })`, as in `integrations.mjs`.
  - `export const BASE` (`process.env.CREATORSPHERE_URL || "https://emhtpgfgmtbmscwvpzqq.supabase.co"`) and `export const KEY`.
  - `export function configure(creds: () => Promise<{crewId: string, pin: string} | null>): void`. It stores the creds function and clears the in-memory token and the failed-login block. Call it again whenever the settings change.
  - `export async function listCrew(): Promise<{id: string, name: string}[]>`. Calls `GET /rest/v1/crew?select=id,name&order=sort.asc,name.asc`.
  - `export async function login(crewId: string, pin: string): Promise<string>`. Calls `POST /rest/v1/rpc/crew_login {p_crew, p_pin}`. On `ok:false` it throws a 401 with the server's `message`.
  - `export async function crewRpc(fn: string, args?: object): Promise<object>`. Adds `p_token`. It logs in first if there is no token. On `{ok:false, error:'session'}` it logs in once and retries once. It returns the jsonb when `ok`, and otherwise throws `message`: status 403 for `forbidden`, 400 for anything else.
    - With no creds: 400 `Connect CreatorSphere in Settings first.`
    - After a failed login, every later call throws, without any network call, 401 `CreatorSphere login failed: <server message> Update the PIN in Settings.`. This lasts until `configure` runs again.
    - Concurrent calls share one in-flight login promise.
  - Network failure: 502 `Could not reach CreatorSphere: <e.message>`. A non-2xx response: 502 `CreatorSphere: <body.message || body.error || statusText>`. Timeout: `AbortSignal.timeout(25000)`.
- Produces (`tests/fake-supabase.mjs`): `export async function startFake(): Promise<{url, calls, state, close}>`, built on `node:http` and listening on `127.0.0.1:0`.
  - `calls` holds `{method, path, headers, body}`. `body` is parsed JSON for `/rest`, and the raw `Buffer` for `/storage`.
  - `state` is `{ pin:'123456', tokens:Set, demos:[], products:[], projects:[], uploads:Map, failUpload:false, forced:{} }`. `state.tokens.clear()` simulates expiry.
  - Routes:
    - `GET /rest/v1/crew` returns `[{id:'c1',name:'Ana'}]`.
    - `crew_login`: a right PIN mints `'t'+n` into `tokens`. A wrong PIN returns `{ok:false,error:'wrong_pin',message:'Wrong PIN. 3 tries left.'}`.
    - Every other `/rest/v1/rpc/*` returns the session failure unless `p_token` is in `tokens`.
    - `crew_list_demos` returns `{ok:true, demos: state.demos}` from Task 1 on. Task 2 adds the other Part 1 and Part 2 RPCs, with the shapes from those plans.
    - `state.forced[fn]`, when set, is returned as-is for that RPC. The `forbidden` test uses it. A share whose email lacks `@` returns `invalid` `That doesn't look like an email address.`.
    - `POST /storage/v1/object/demos/<path>` stores the bytes, or returns 400 `{message:'mime type not supported'}` when `failUpload` is set.

- [ ] **Step 1: Write the failing tests.** In `before`: `const fake = await startFake(); process.env.CREATORSPHERE_URL = fake.url; cs = await import('../creatorsphere.mjs');`. Each test resets `fake.calls.length = 0` and calls `cs.configure(async () => ({ crewId:'c1', pin:'123456' }))`.

```js
test('listCrew sends the key as apikey and Bearer', async () => {
  assert.deepEqual(await cs.listCrew(), [{ id: 'c1', name: 'Ana' }]);
  const h = fake.calls[0].headers;
  assert.equal(h.apikey, cs.KEY); assert.equal(h.authorization, 'Bearer ' + cs.KEY);
});
test('crewRpc logs in once and sends the token', async () => {
  await cs.crewRpc('crew_list_demos'); await cs.crewRpc('crew_list_demos');
  assert.equal(fake.calls.filter((c) => c.path.endsWith('/crew_login')).length, 1);
  assert.match(fake.calls.at(-1).body.p_token, /^t\d+$/);
});
test('expired token triggers one re-login and a retry', async () => {
  await cs.crewRpc('crew_list_demos'); fake.state.tokens.clear(); fake.calls.length = 0;
  const r = await cs.crewRpc('crew_list_demos');
  assert.equal(r.ok, true);
  assert.deepEqual(fake.calls.map((c) => c.path.split('/').pop()), ['crew_list_demos', 'crew_login', 'crew_list_demos']);
});
test('a failed login is not retried until settings change', async () => {
  cs.configure(async () => ({ crewId: 'c1', pin: '000000' }));
  await assert.rejects(cs.crewRpc('crew_list_demos'), /Wrong PIN\. 3 tries left\..*Update the PIN in Settings/);
  await assert.rejects(cs.crewRpc('crew_list_demos'), /login failed/);
  assert.equal(fake.calls.filter((c) => c.path.endsWith('/crew_login')).length, 1);
  cs.configure(async () => ({ crewId: 'c1', pin: '123456' }));
  assert.equal((await cs.crewRpc('crew_list_demos')).ok, true);
});
test('no creds asks to connect', /* configure(async () => null) -> rejects 'Connect CreatorSphere in Settings first.', fake.calls empty */);
test('forbidden maps to 403', /* state.forced.crew_list_demos = {ok:false,error:'forbidden',message:'x'} -> err.status 403, message 'x' */);
```

- [ ] **Step 2: Run them.** `node --test tests/creatorsphere.test.mjs`. Expected: FAIL (`Cannot find module '../creatorsphere.mjs'`).
- [ ] **Step 3: Implement** `tests/fake-supabase.mjs` and the Task 1 exports in `creatorsphere.mjs`. Use one internal `rest(method, path, body)` helper. It handles the headers, the timeout and the error mapping, and JSON-encodes `body`.
- [ ] **Step 4: Run them again.** Expected: PASS.
- [ ] **Step 5: Commit** with message `feat: creatorsphere client (crew list, login, in-memory token, re-login)`.

---

### Task 2: `publish()`: demos, listing pages, project pages

**Files:**
- Modify: `creatorsphere.mjs`
- Modify: `tests/fake-supabase.mjs`
- Modify: `tests/creatorsphere.test.mjs`

**Interfaces:**
- Consumes: `crewRpc` and the internal `rest`, from Task 1.
- Consumes these RPCs (from the Part 1 and Part 2 plans):
  - `crew_list_demos(p_token)` returns `{ok, demos:[{id,title,note,expires_at,revoked_at,has_file,shares,…}]}`.
  - `crew_demo_upload_ticket(p_token)` returns `{ok, path:'demo/<24 hex>.html'}`.
  - `crew_save_demo(p_token, p_id, p_data:{title,note,expires_at,path})` returns `{ok, demo}`.
  - `crew_share_demo(p_token, p_id, p_email)` returns `{ok, demo}`.
  - `crew_my_products(p_token)` returns `{ok, products:[product_json + custom_html]}`, and `crew_my_projects(p_token)` returns `{ok, projects:[project_json + custom_html]}`.
  - `crew_save_product(p_token, p_id, p_data, p_publish)` and `crew_save_project(...)` return `{ok, product}` or `{ok, project}`. Each **replaces the whole row**, and a missing `custom_html` key keeps the page.
- Produces:
  - `export async function items(): Promise<{demos, products, projects}>`. It runs the three list RPCs in parallel. Demos with `revoked_at` are dropped. Each product is `{id,name,published}` and each project is `{id,title,published}`.
  - `export function warnings(html: string): string[]`:
    - `/window\.claude\b/` adds `Uses window.claude, which CreatorSphere does not support.`
    - `/claude\.ai/i` adds `Mentions claude.ai. Clients should not see Claude branding.`
  - `export async function publish(html: Buffer, target): Promise<{kind, id, title, shares?: string[], published?: boolean, warnings: string[]}>`. `target` is one of:
    - `{kind:'demo', id:null, title, emails?:string[]}`
    - `{kind:'demo', id, emails?}`
    - `{kind:'product'|'project', id}`

Flow rules:
- Demo:
  1. Check the 10 MB cap.
  2. For an existing `id`, find it in `crew_list_demos`. If it's not there, 404 `That demo is gone or isn't yours.`
  3. Get a ticket, then `POST /storage/v1/object/demos/<path>` with `content-type: text/html` and `x-upsert: false`. A non-2xx response throws 502 `Upload failed: <message>`, and nothing is saved.
  4. Call `crew_save_demo` with `p_data` = `{title, note, expires_at}` copied from the existing demo (for a new one, `{title: target.title, note:'', expires_at:null}`), plus `path`.
  5. Share each trimmed, non-empty email in order. On the first failure, throw 400 `Saved the demo, but sharing with <email> failed: <message>`.
- Product or project:
  1. Check the 200 KB cap.
  2. Find the row in `crew_my_products` or `crew_my_projects`. If it's not there, 404 `That listing isn't yours to edit.` or `That project isn't yours to edit.`
  3. Call save with `p_id: row.id`, `p_data: { ...row, custom_html: html.toString('utf8') }` and `p_publish: row.published`.

- [ ] **Step 1: Write the failing tests.**

```js
test('new demo: ticket, upload, save, then share', async () => {
  const r = await cs.publish(Buffer.from('<!doctype html><p>hi'), { kind: 'demo', id: null, title: 'Pitch', emails: [' a@x.com ', ''] });
  const seq = fake.calls.map((c) => c.path.replace(/^\/(rest\/v1\/rpc|storage\/v1\/object)\//, ''));
  assert.deepEqual(seq.filter((s) => s !== 'crew_login'), ['crew_demo_upload_ticket', 'demos/demo/' + 'a'.repeat(24) + '.html', 'crew_save_demo', 'crew_share_demo']);
  const up = fake.calls.find((c) => c.path.startsWith('/storage'));
  assert.equal(up.headers['content-type'], 'text/html'); assert.equal(up.body.toString(), '<!doctype html><p>hi');
  assert.deepEqual(fake.calls.find((c) => c.path.endsWith('crew_save_demo')).body.p_data, { title: 'Pitch', note: '', expires_at: null, path: 'demo/' + 'a'.repeat(24) + '.html' });
  assert.equal(fake.calls.find((c) => c.path.endsWith('crew_share_demo')).body.p_email, 'a@x.com');
  assert.equal(r.kind, 'demo');
});
test('existing demo keeps title, note and expiry', /* state.demos=[{id:'d1',title:'Old',note:'n',expires_at:'2027-01-01T00:00:00Z',…}] -> save p_id 'd1', p_data {title:'Old',note:'n',expires_at:'2027-01-01T00:00:00Z',path} */);
test('unknown demo id is refused before upload', /* id 'nope' -> 404, no storage call */);
test('upload failure saves nothing', /* state.failUpload=true -> rejects /Upload failed: mime type not supported/, no crew_save_demo call */);
test('demo over 10 MB is refused before any call', /* Buffer.alloc(10485761) -> 'Demos are 10 MB max.', fake.calls empty */);
test('bad share email reports that the demo was saved', /* emails ['ok@x.com','bad'] -> rejects 'Saved the demo, but sharing with bad failed: That doesn't look like an email address.' */);
test('product page save resends the full row and keeps published', async () => {
  fake.state.products = [{ id: 'p1', name: 'Riser', cat: 'print', price_amount: 24, price_from: false, digital: false, blurb: 'b', description: '', specs: [], images: [], published: true, makers: ['c1'], custom_html: null }];
  await cs.publish(Buffer.from('<b data-cs="price"></b><button data-cs="add-to-cart">'), { kind: 'product', id: 'p1' });
  const b = fake.calls.find((c) => c.path.endsWith('crew_save_product')).body;
  assert.equal(b.p_id, 'p1'); assert.equal(b.p_publish, true);
  assert.deepEqual(b.p_data, { ...fake.state.products[0], custom_html: '<b data-cs="price"></b><button data-cs="add-to-cart">' });
});
test('project page save resends the full row and keeps published', /* same shape with crew_my_projects/crew_save_project, published:false -> p_publish false */);
test('page over 200 KB is refused', /* Buffer.alloc(204801) kind product -> 'Custom page is too big (200 KB max).' */);
test('items drops revoked demos', /* demos [{id:'d1'},{id:'d2',revoked_at:'…'}] -> items().demos ids ['d1'] */);
test('warnings flag window.claude and claude.ai', /* warnings('<script>window.claude.complete()</script>') has 1; plain html -> [] */);
```

- [ ] **Step 2: Run them.** `node --test tests/creatorsphere.test.mjs`. Expected: the Task 2 tests FAIL (`cs.publish is not a function`), and the Task 1 tests PASS.
- [ ] **Step 3: Implement** `items`, `warnings` and `publish`, and extend the fake with the RPCs it now needs.
- [ ] **Step 4: Run them again.** Expected: all PASS.
- [ ] **Step 5: Commit** with message `feat: publish HTML to CreatorSphere demos and custom pages`.

---

### Task 3: Server routes and the Settings card

**Files:**
- Modify: `server.mjs`. Add an import, one `cs.configure(...)` at startup, and a `creatorsphere` branch in the `/api` router next to `a === "accounts"`.
- Modify: `public/app.js`, in `viewSettings`.

**Interfaces:**
- Consumes: Task 1 and Task 2 exports, plus `getSecret`, `setSecret` and `deleteSecret` from `secrets.mjs`, and `loadConfig`/`saveConfig`, `resolveInApp` and `projectDir` from `server.mjs`.
- `const csCreds = async () => { const c = (await loadConfig()).creatorsphere; const pin = await getSecret("creatorsphere-pin"); return c?.crewId && pin ? { crewId: c.crewId, pin } : null; };` Call `cs.configure(csCreds)` at startup and after every PUT or DELETE below.
- `const CS_REPO_DEFAULT = path.join(os.homedir(), "Documents", "GitHub", "CreatorSphere");`
- Routes. Bodies are JSON, and errors use the existing `{error}` shape.
  - `GET /api/creatorsphere` returns `{ connected: boolean, crewId, crewName, repo: cfg.repo || CS_REPO_DEFAULT, site: cfg.site || "" }`.
  - `GET /api/creatorsphere/crew` returns `cs.listCrew()`.
  - `PUT /api/creatorsphere` with `{crewId, pin, repo, site}`:
    - `crewId` must match a UUID regex, and `pin` must match `^\d{6}$` (else 400 `Your PIN must be exactly 6 digits.`). The exception: `pin` may be empty when only `repo` or `site` changes and a PIN is already stored.
    - `site` is empty or `^https?://`.
    - On a new PIN: `await cs.login(crewId, pin)` (a failure surfaces its message), then `setSecret("creatorsphere-pin", pin)`.
    - `crewName` is taken from `listCrew()`, never from the client. Then save `cfg.creatorsphere` and return `{ ok: true, crewName }`.
  - `DELETE /api/creatorsphere`: `deleteSecret("creatorsphere-pin")`, then delete `cfg.creatorsphere.crewId` and `crewName` (keep `repo` and `site`).
  - `GET /api/creatorsphere/items` returns `cs.items()`.
  - `POST /api/creatorsphere/publish` with `{project, app, file, target}`:
    - `const { target: f } = await resolveInApp(project, app || "", file)`. If `!/\.html?$/i.test(f)`, 400 `Pick an .html file.`.
    - `r = await cs.publish(await fs.readFile(f), target)`.
    - Return `{ ...r, link: r.kind === "demo" ? (site ? new URL("client.html", site.replace(/\/?$/, "/")).href : "client.html") : null }`.
- Settings card, in `viewSettings`, after the three account cards: a `card` titled `CreatorSphere`.
  - Connected: `● <crewName>` and a `disconnect` button (it asks `confirm` first).
  - Not connected: a crew `<select>` filled from `/creatorsphere/crew`, with the hint `Couldn't load the crew list.` if the request fails, and a PIN `<input type=password inputmode=numeric maxlength=6 autocomplete=off>`.
  - Always: the `CreatorSphere folder` input (used for the page contract), the `Site address (optional)` input, and a `save` / `connect` button.
  - Hint: `Your PIN is kept in <storage>. The login token stays in memory only.`

- [ ] **Step 1: Add the routes and the card**, as specified.
- [ ] **Step 2: Run the unit tests.** `node --test tests/creatorsphere.test.mjs`. Expected: PASS (nothing in them changed).
- [ ] **Step 3: Check against live, read-only paths only.** Start the server from the worktree with `PORT=4778 node server.mjs`. Then run `curl -s -H 'Host: localhost:4778' localhost:4778/api/creatorsphere/crew`. Expected: a JSON array of `{id,name}` with real crew names. Open `http://localhost:4778/#/settings` and confirm the card renders with the dropdown filled. Do not enter a PIN unless the owner is present. Wrong PINs count toward the lockout.
- [ ] **Step 4: Commit** with message `feat: CreatorSphere settings (crew picker, PIN in keychain) and publish routes`.

---

### Task 4: Publish dialog (Design tab and Code view)

**Files:**
- Modify: `public/app.js`. Add a new `openPublish(proj, app, file)` near `viewDesign`. Add one button in `viewDesign`'s "Use a design in the app" card. Add one button in `viewCode`'s header row, shown only when `current` matches `/\.html?$/i`.

**Interfaces:**
- Consumes: Task 3 routes.
- Produces: `openPublish(proj: object, app: string, file: string): Promise<void>`. It builds a `<dialog>` the way `openNewDialog` does. The Design tab passes `("", "design/" + current)`, and the Code view passes `(ui.app, current)`.

Dialog contents, top to bottom:
1. If `/creatorsphere` says not connected: the text `Connect CreatorSphere in Settings first.` plus a link to `#/settings`. Nothing else.
2. **Source:** a `<select>`. It holds the passed `file` first, then every `design/<file>` from `/projects/<p>/designs` (deduped). Below it is the import box from Task 5 (Task 4 leaves a placeholder `div` for it).
3. **Target:** one `<select>` with optgroups, filled from `/creatorsphere/items`:
   - `New demo`
   - `Demos` (`<title>`, value `demo:<id>`)
   - `Listing pages` (`<name>`, value `product:<id>`)
   - `Project pages` (`<title>`, value `project:<id>`)
4. Shown only for `New demo`: a `Title` input, 80 chars max, prefilled from the file name.
5. Shown only for demos: `Share with (emails, one per line or comma-separated)` in a `<textarea>`.
6. The verbatim hint `Claude artifact features (window.claude) don't work on CreatorSphere.`
7. A `publish` button that disables while busy, and a result area.
   - On success, the result shows each `warnings[]` line, plus one of:
     - for demos: `Published. Client link: <link>`, with the link as an `<a target=_blank rel=noopener>` when it starts with `http`, and the shares joined;
     - for pages: `Saved to <name>. ` plus `It's live.` or `It's a draft.`, from `published`.
   - Errors show in the result area in `.err`, not only as a toast, so the "saved, but sharing failed" text stays visible.

- [ ] **Step 1: Implement** `openPublish` and the two entry buttons.
- [ ] **Step 2: Check it manually** with `PORT=4778 node server.mjs` and the fake server from Task 1. Run `node -e "import('./tests/fake-supabase.mjs').then(async m => { const f = await m.startFake(); console.log(f.url) })"`, then start the server with `CREATORSPHERE_URL=<that url>`. Use the fake crew `Ana` and PIN `123456`. Check all three:
  - From the Design tab, publish to `New demo` with one email. The result shows `Published. Client link: client.html`.
  - From the Code view on an `.html` file, the button shows. On a `.js` file, it doesn't.
  - Publishing to a listing shows `Saved to …`.
- [ ] **Step 3: Commit** with message `feat: Publish to CreatorSphere dialog from Design tab and Code view`.

---

### Task 5: Artifact import

**Files:**
- Modify: `creatorsphere.mjs`
- Create: `tests/fake-claude.mjs`, an executable `#!/usr/bin/env node` script
- Modify: `tests/creatorsphere.test.mjs`
- Modify: `server.mjs`, adding the route `POST /api/creatorsphere/import`
- Modify: `public/app.js`, filling the import box placeholder from Task 4

**Interfaces:**
- Produces:
  - `export function importPrompt(url: string, name: string): string`. It tells Claude to:
    - use its Artifact tool with action `"read"` on `url`;
    - write the page's raw HTML, byte for byte, to `design/<name>.html` (or `cp` the saved file, if the spike picked variant c);
    - change nothing else and not summarise.
    - If the read fails or returns a summary instead of HTML, reply exactly `IMPORT_FAILED: <reason>` and write no file.
  - `export const IMPORT_ARGS: string[]`. This is the spike's argv without `-p`. The default is variant a: `["--output-format","json","--max-turns","6","--permission-mode","acceptEdits","--allowedTools","Artifact,Write"]`. A one-line comment above it holds the spike verdict.
  - `export async function importArtifact({ bin, shell, cwd, url, name, timeoutMs = 180000 }): Promise<{ file: string }>`:
    - It runs `spawn(bin, ["-p", ...IMPORT_ARGS], { cwd, shell, windowsHide: true })` with the prompt on stdin, and kills the process after `timeoutMs`.
    - Success: `design/<name>.html` exists, is non-empty, and its first 2 KB match `/<!doctype html|<html/i`. Then it returns `{ file: "design/<name>.html" }`.
    - Anything else (a bad exit, a timeout, `IMPORT_FAILED`, `permission_denials`, a missing or non-HTML file) deletes any file it wrote and throws 422 with the verbatim fallback copy. The first line of the reason goes in parentheses: the `IMPORT_FAILED` text, the first denial's tool name, or `timed out`.
    - It deletes the file only if the import created it. Before spawning, refuse with 409 `design/<name>.html already exists. Pick another name.`.
  - If the spike verdict is NO-TOOL: `importArtifact` throws the fallback copy at once, and `IMPORT_ARGS` is not exported.
- Route `POST /api/creatorsphere/import` with `{project, url, name}`:
  - `url` must match `^https://claude\.ai/\S+$`, else 400 `Paste a claude.ai artifact link.`.
  - `name` must match `^[a-z0-9][a-z0-9-]{0,40}$`, else 400 `Use lowercase letters, numbers and dashes for the name.`.
  - `cwd = await projectDir(project)`. Run `mkdir design`, then `cs.importArtifact({ bin: CLAUDE_BIN, shell: WIN, cwd, url, name })`.
- UI, in the dialog's source section: `or import a Claude artifact`, a URL input, a name input (slugged from the URL's last path segment), and an `import` button.
  - While running, it shows `Importing with Claude… this can take a minute.`
  - On success, add `design/<name>.html` to the source select and select it.
  - On error, show the message (the fallback copy) in the dialog.
  - Also add the same box to the Design tab's `paste an embed link` tab. It reuses one helper, `importBox(proj, onDone)`.

- [ ] **Step 1: Write the failing tests.** `tests/fake-claude.mjs` reads stdin. With `FAKE_CLAUDE=ok`, it writes `<!doctype html><p>art</p>` to the `design/<name>.html` named in the prompt, then prints `{"type":"result","result":"done","permission_denials":[]}`. With `deny`, it prints `{"type":"result","result":"IMPORT_FAILED: Claude couldn't check who made this artifact.","permission_denials":[{"tool_name":"Artifact"}]}` and writes nothing. With `junk`, it writes `just a summary`. With `hang`, it sleeps 10 s. In `before`, `chmod 0o755` it, and give each test a fresh `mkdtemp` cwd with `design/`.

```js
test('import writes the artifact into design/', /* FAKE_CLAUDE=ok -> { file: 'design/art.html' }, file content starts '<!doctype html>' */);
test('import that writes nothing gives the fallback copy', /* deny -> rejects status 422, message starts "Couldn't import that artifact automatically. Download the HTML from claude.ai and drop it into design/" and contains 'IMPORT_FAILED' reason */);
test('non-HTML output is removed', /* junk -> rejects 422, design/art.html does not exist */);
test('a hung import is killed', /* hang, timeoutMs 300 -> rejects 422 /timed out/ */);
test('an existing file is never overwritten', /* pre-create design/art.html -> rejects 409, content unchanged */);
test('prompt names the url, the file and IMPORT_FAILED', /* importPrompt(u,'art') includes u, 'design/art.html', 'IMPORT_FAILED', '"read"' */);
```

Pass `env` to the fake through `process.env.FAKE_CLAUDE`. `importArtifact` inherits the env.

- [ ] **Step 2: Run them.** `node --test tests/creatorsphere.test.mjs`. Expected: the Task 5 tests FAIL, and the earlier tests PASS.
- [ ] **Step 3: Implement** with the spike's argv, then add the route and the UI.
- [ ] **Step 4: Run them again.** Expected: all PASS.
- [ ] **Step 5: Real check, if the spike verdict was WORKS.** Import the owner's artifact URL from the dialog into a throwaway project, and confirm it shows in the Design tab preview.
- [ ] **Step 6: Commit** with message `feat: import Claude artifacts into design/ (spike: <verdict>)`.

---

### Task 6: Contract-aware Design prompt

**Decision: read the contract from the configured CreatorSphere repo folder, not from a copy bundled with workbench.** The spec makes `docs/custom-page-contract.md` "the single source of the contract", and the CreatorSphere portal reads the same file. A bundled copy would silently drift every time Part 2 changes the bridge or the CSP, and workbench would then generate pages the server rejects. Workbench and the repo live on the same Mac. The folder defaults to `~/Documents/GitHub/CreatorSphere` and can be changed in the Settings card (Task 3). A missing file is a clear error, never a silent fallback.

**Files:**
- Modify: `creatorsphere.mjs`
- Modify: `server.mjs`
- Modify: `public/app.js` (`viewDesign`'s `makeIt`, and the brief card)
- Modify: `tests/creatorsphere.test.mjs`

**Interfaces:**
- Produces:
  - `export async function readContract(repo: string): Promise<string>`. It reads `path.join(repo, "docs", "custom-page-contract.md")`. On ENOENT it throws 404 `Can't find docs/custom-page-contract.md in <repo>. Set the CreatorSphere folder in Settings.`
  - Route `GET /api/creatorsphere/contract` returns `{ text }`, using `cfg.creatorsphere?.repo || CS_REPO_DEFAULT`.
- UI: in the "Ask Claude to design it" card, add a `<select>` before the button: `For: general` (value `""`), `For: CreatorSphere listing page` (`product`), `For: CreatorSphere project page` (`project`). Remember the choice with `store.set("csfor:" + proj.name, v)`.
  - `""`: the prompt stays exactly as in HEAD (`app.js:673`).
  - `product` or `project`: fetch `/creatorsphere/contract`, and send this prompt instead:
    `${text}\n\n---\nDesign request: ${brief}\n\nWrite ONE self-contained HTML file at design/${slug}.html that follows the contract above for a CreatorSphere ${kind === "product" ? "listing" : "project"} page. Create only that file and change nothing else.`
  - After a contract-aware design finishes, the status line adds: `Publish it to the ${kind} from "publish to CreatorSphere".`

- [ ] **Step 1: Write the failing test.**

```js
test('readContract reads the repo copy and explains a missing one', /* mkdtemp with docs/custom-page-contract.md 'X' -> 'X'; empty dir -> rejects 404 /Set the CreatorSphere folder in Settings/ */);
```

- [ ] **Step 2: Run it.** Expected: FAIL.
- [ ] **Step 3: Implement** `readContract`, the route and the UI.
- [ ] **Step 4: Run all tests.** `node --test tests/creatorsphere.test.mjs`. Expected: PASS.
  - Manual check: in the Design tab, pick `For: CreatorSphere listing page` and design something. The chat transcript shows the contract text at the top of the prompt.
  - If Part 2 hasn't written `docs/custom-page-contract.md` yet, confirm the error message shows instead.
- [ ] **Step 5: Commit** with message `feat: contract-aware Design prompt for CreatorSphere pages`.

---

### Task 7: Docs and final verification

**Files:**
- Modify: `README.md`. Add one "What works" bullet: `**Publish to CreatorSphere:** send a design or any .html file to a CreatorSphere demo (shared by email) or a listing/project custom page; import Claude artifacts into design/. Crew PIN in the keychain, token in memory only.` Add one line under "Not included": `CreatorSphere demos are single-file HTML; window.claude artifact features don't work there.`

- [ ] **Step 1: Run the full suite.** `node --test tests/creatorsphere.test.mjs`. Expected: all PASS, with 0 failures.
- [ ] **Step 2: Grep for leaks.** `grep -n -E "console\.(log|error)\(.*(token|pin)" creatorsphere.mjs server.mjs`. Expected: no output. `grep -n "innerHTML" public/app.js`. Expected: no new hits compared with HEAD.
- [ ] **Step 3: Confirm the main checkout is untouched.** `git -C /Users/joshuamilsom/Documents/GitHub/workbench status --short`. Expected: exactly ` M android.mjs`, ` M public/app.js` and ` M server.mjs`, as before.
- [ ] **Step 4: Commit** with message `docs: Publish to CreatorSphere`. Do not push. The live publish check waits until the owner has applied 0007 and 0008.
