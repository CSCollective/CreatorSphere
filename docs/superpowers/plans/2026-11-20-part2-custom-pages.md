# Part 2: Custom Listing and Portfolio Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Crew can give a listing or a project its own HTML page. The page renders in a sandboxed iframe on the public site. Price and checkout always come from the parent page, and they keep working even when the crew page is broken.

**Architecture:**
- Migration `0008_custom_pages.sql` adds a `custom_html` column (200 KB max) to `products` and `projects`.
- It replaces `crew_save_product` and `crew_save_project` so they validate the page. This also fixes the `'service'` category bug.
- Part 1's `demo-frame.js` gets a second mode, `CSDemo.page()`. It uses a stricter CSP (`connect-src 'none'`) and injects a `window.CreatorSphere` bridge that talks to the parent over `postMessage`.
- `index.html` gets:
  - a custom render of the product page, with a native sticky CTA bar;
  - a new project detail page;
  - one parent `message` handler that trusts only `e.source` and its own data;
  - a "Custom page" field in both portal editors, with a preview handshake gate and a "Copy prompt" button.
- `docs/custom-page-contract.md` is the single contract spec.

**Tech Stack:** Postgres/Supabase (plpgsql). The DC template runtime (`support.js`) runs `index.html`. Tests reuse Part 1's harness: Node 22 `node:test`, `@electric-sql/pglite`, `playwright@1.61.1`, `tests/sql/db.js`, `tests/browser/kit.js` and `tests/browser/fake-supabase.js`.

**Spec:** `docs/superpowers/specs/2026-11-19-workbench-creatorsphere-design.md`, sections "Part 2" and "Builder-check resolutions". Where they differ, the resolutions win. Part 1 plan: `docs/superpowers/plans/2026-11-20-part1-client-demos.md`.

## Global Constraints

- Migration file: `supabase/migrations/0008_custom_pages.sql`. Do not edit 0001–0007.
- Never apply anything to the live project (`emhtpgfgmtbmscwvpzqq`). The owner does that from "Live rollout".
- Crew RPC conventions are as in Part 1: `security definer set search_path = ''`, `private.crew_from_token`, `private.fail(code, message)`. The session error copy is verbatim: `'Your session has ended. Log in again.'`.
- Size cap: `octet_length(custom_html) <= 204800` (200 KB). The client checks the same number: `new Blob([html]).size`.
- Listing pages must contain both markers: `data-cs="add-to-cart"` and `data-cs="price"`. Project pages need no markers.
- Iframe sandbox: reuse `CSDemo.SANDBOX` exactly. Never `allow-same-origin`.
- Custom-page CSP (`CSDemo.PAGE_CSP`) is the Part 1 demo CSP with `connect-src https:` replaced by `connect-src 'none'`. Everything else stays the same. The existing `img-src https: data: blob:` already allows the Supabase media domain `https://emhtpgfgmtbmscwvpzqq.supabase.co`.
- The parent never reads a price, product id or product data from a message. The cart stores only `{ id, qty }`, and the id comes from the iframe's own `data-cs-page` attribute.
- Message envelope, both directions: `{ cs: 1, type, ... }`. Child to parent types: `ready`, `add`, `open`, `height`. Parent to child type: `cart`.
- Frame height is clamped to 200–6000 px.
- Checkout stays a mock (`placeOrder`).
- Anchor `index.html` edits by function, template and section names, never by line numbers. Part 1 is editing the same file.
- Render DB text through template interpolation or `textContent`. Crew HTML only ever goes into `srcdoc`.
- Commits go to branch `client-demos-custom-pages`, only when the orchestrator allows. Nothing is pushed.

## Review Focus

1. **Stale handshake.** Crew edit the page while the old preview is still loading. A late `ready` from the old document must not unlock Publish. Test: Task 6 `stale ready from an older revision is ignored`.
2. **Re-publish with an unchanged page.** After a save, "Save changes" must still work without touching the page. The preview is not reloaded, so no new handshake arrives. Test: Task 6 `publish twice without editing the page`.
3. **Product text containing `</script>`.** A name like `</script><script>…` must not break out of the injected bridge script. Test: Task 2 `bridge data cannot close the script tag`.
4. **Crew page that throws, or never sends `ready`.** The shopper must still be able to buy. Test: Task 4 `broken crew page still checks out`.
5. **A save without the `custom_html` key** (Part 3 workbench, or older clients) must keep the existing page, not wipe it. Test: Task 1 `missing custom_html key keeps the page`.

---

### Task 1: Migration 0008 (columns, validation, service category)

**Files:**
- Create: `supabase/migrations/0008_custom_pages.sql`
- Test: `tests/sql/custom-pages.test.js`

**Interfaces:**
- Consumes: Part 1 helpers `freshDb()`, `crewToken(db, name)`, `rpc(db, fn, args)` and `as(db, role, email, fn)` from `tests/sql/db.js`.
- Produces:
  - `public.products.custom_html text` with constraint `products_custom_html_size check (octet_length(custom_html) <= 204800)`. `public.projects.custom_html text` with constraint `projects_custom_html_size`, the same check.
  - `private.product_json` and `private.project_json` (`create or replace`, same bodies as 0002 and 0003) plus a `'custom_html'` key.
  - `public.crew_save_product(text, text, jsonb, boolean)` and `public.crew_save_project(text, text, jsonb, boolean)`: same signatures, `create or replace`.

Body rules (start from the **0005** body of `crew_save_product` and the **0003** body of `crew_save_project`, unchanged except for the following):
- Category: replace `v_cat not in ('print','build','soft','music','photo')` with `not exists (select 1 from public.product_categories pc where pc.id = v_cat)`. 0004 made this fix and 0005 undid it. Add a one-line comment saying so.
- New declares: `v_has boolean := p_data ? 'custom_html'` and `v_html text := nullif(btrim(coalesce(p_data->>'custom_html', '')), '')`.
- Run these checks right after the existing field checks, before the ownership check:
  - `if v_html is not null and octet_length(v_html) > 204800` then `private.fail('invalid', 'Custom page is too big (200 KB max).')`.
  - Products only: `if v_html is not null and (v_html !~* 'data-cs\s*=\s*["'']?add-to-cart\M' or v_html !~* 'data-cs\s*=\s*["'']?price\M')` then `private.fail('invalid', 'A custom listing page needs a data-cs="add-to-cart" button and a data-cs="price" element.')`.
- Insert: write `custom_html` as `v_html`. Update: `custom_html = case when v_has then v_html else custom_html end`. A missing key keeps the page, and `""` or `null` clears it.
- Co-maker editing needs no new code. The existing `product_makers` and `project_crew` checks already let any listed maker edit, and the tests prove it.
- End with the same `revoke all … from public` and `grant execute … to anon, authenticated` lines for both functions as 0003 and 0005. Also keep `revoke all on function private.product_json(text), private.project_json(text) from public, anon, authenticated`.

- [ ] **Step 1: Write the failing tests** in `tests/sql/custom-pages.test.js`. In `before`: `freshDb()`, crew `Ana` and `Ben`, plus crew `Cat` (not a maker).

```js
const PAGE = '<!doctype html><h1>Hi</h1><span data-cs="price"></span><button data-cs="add-to-cart">Buy</button>';
const draft = (extra = {}) => ({ name: 'Riser', cat: 'print', price_amount: '24', makers: [], ...extra });

test('service category is accepted', async () => {
  const r = await rpc(db, 'crew_save_product', { p_token: ana.token, p_id: null, p_data: draft({ cat: 'service' }), p_publish: false });
  assert.equal(r.ok, true); assert.equal(r.product.cat, 'service');
});
test('unknown category is refused', /* cat 'nope' -> error 'invalid', message 'Pick a category.' */);
test('listing page with both markers saves and round-trips', /* custom_html PAGE -> r.product.custom_html === PAGE */);
test('listing page missing a marker is refused', /* PAGE without data-cs="price" -> 'invalid', message contains 'data-cs="add-to-cart"'; same for missing add-to-cart */);
test('single-quoted and unquoted markers pass', /* data-cs='price' and data-cs=add-to-cart -> ok */);
test('page over 200 KB is refused', async () => {
  const big = PAGE + 'x'.repeat(204800);
  const r = await rpc(db, 'crew_save_product', { p_token: ana.token, p_id: null, p_data: draft({ custom_html: big }), p_publish: false });
  assert.deepEqual([r.error, r.message], ['invalid', 'Custom page is too big (200 KB max).']);
});
test('page of exactly 204800 bytes is accepted', /* pad PAGE with spaces inside a comment to 204800 octets -> ok */);
test('table constraint backs the cap', /* as postgres: update products set custom_html = repeat('x', 204801) -> throws products_custom_html_size */);
test('missing custom_html key keeps the page', /* save with PAGE, then save again with draft() (no key) -> custom_html still PAGE */);
test('empty custom_html clears the page', /* custom_html '' -> null */);
test('co-maker can edit the custom page', /* Ana saves with makers:[ben.id]; Ben saves p_id with custom_html PAGE -> ok */);
test("non-maker can't edit the custom page", /* Cat saves p_id -> error 'forbidden' */);
test('project page needs no markers and is capped', /* crew_save_project {title:'Loop', custom_html:'<p>x</p>'} -> ok, project.custom_html '<p>x</p>'; over 204800 -> 'Custom page is too big (200 KB max).' */);
test('project co-maker edit and missing-key keep', /* crew:[ben.id]; Ben edits -> ok; save without key keeps html */);
test('crew_my_products and crew_my_projects return custom_html', /* key present in each row */);
test('anon reads custom_html only on published rows', /* as anon: select custom_html from products -> only rows where published */);
```

- [ ] **Step 2: Run them.** `cd tests && node --test sql/custom-pages.test.js`. Expected: FAIL (`column "custom_html" does not exist`, and 'service' → `invalid`).
- [ ] **Step 3: Write `0008_custom_pages.sql`** as specified. Start the header comment with: `-- Custom listing and project pages (spec Part 2). Also restores the category-table check that 0005 undid, so 'service' works.`
- [ ] **Step 4: Run all SQL tests.** `node --test sql/`. Expected: all PASS, including Part 1's suites with 0008 loaded.
- [ ] **Step 5: Commit** `supabase/migrations/0008_custom_pages.sql tests/sql/custom-pages.test.js` with message `feat(db): custom_html on listings and projects; restore service category`.

---

### Task 2: `demo-frame.js` custom-page mode and bridge

**Files:**
- Modify: `demo-frame.js` (Part 1, Task 4)
- Test: `tests/unit/custom-page.test.js` (new file next to Part 1's `tests/unit/demo-frame.test.js`)

**Interfaces:**
- Consumes: Part 1's `CSDemo.SANDBOX`, `CSDemo.CSP` and `CSDemo.wrap(html)`, plus its internal `INJECT` builder (CSP meta, then the storage-shim script).
- Produces (all on `window.CSDemo`):
  - `wrap(html: string, opts?: { csp?: string, script?: string }): string`. With no `opts`, the output is byte-identical to Part 1's. With `opts`, `INJECT` becomes `<meta … content="${opts.csp || CSP}">` + shim script + `<script>${opts.script}</script>`. The placement rules (head / html / doctype / prepend) are unchanged.
  - `PAGE_CSP: string`, equal to `CSP.replace('connect-src https:', "connect-src 'none'")`.
  - `MAX_PAGE_BYTES = 204800`.
  - `frameHeight(h: any): number` returns `Math.min(6000, Math.max(200, Math.round(Number(h)) || 200))`.
  - `page(html: string, ctx: { kind: 'product'|'project', data: object, rev?: number }): string` returns `wrap(html, { csp: PAGE_CSP, script: '(' + bridge + ')(' + safeJson(ctx) + ')' })`. `safeJson` is `JSON.stringify(x).replace(/</g, '\\u003c')`.
  - `frameOf(win: Window): HTMLIFrameElement|undefined` returns the `iframe[data-cs-page]` in `document` whose `contentWindow === win`.
- `bridge(ctx)` is a plain function inside the IIFE. It is serialized with `Function.prototype.toString`, so it must not reference outer variables. Behavior:
  - `send(m)`: `parent.postMessage(Object.assign({ cs: 1 }, m), '*')`. The target must be `'*'`, because the parent can't name an opaque origin.
  - `window.CreatorSphere = Object.freeze({ [ctx.kind]: deepFreeze(ctx.data), addToCart(qty) → send({type:'add', qty}), openCart() → send({type:'open'}), onCartChange(fn) → keeps fn })`.
  - On `message`, if `e.source === parent && e.data && e.data.cs === 1 && e.data.type === 'cart'`, call each kept fn with `e.data.cart`, each inside try/catch.
  - A document `click` on `closest('[data-cs="add-to-cart"]')` calls `preventDefault()`, then `addToCart(Number(el.getAttribute('data-qty')) || 1)`.
  - Products only: on `DOMContentLoaded` and on `load`, fill every `[data-cs="price"]` with `ctx.data.price` via `textContent`.
  - On `load`, `setTimeout(0)`, then:
    - `send({ type:'ready', rev: ctx.rev, marks: { cart: !!qs('[data-cs="add-to-cart"]'), price: !!qs('[data-cs="price"]') } })`;
    - `send({ type:'height', h: document.documentElement.scrollHeight })`;
    - and the same height message from a `ResizeObserver` on `document.body`.

- [ ] **Step 1: Write the failing tests.** Load the file the way Part 1's unit test does (`vm.runInNewContext(src, { window: {} })`).

```js
test('wrap without opts is unchanged (demo mode)', () => {
  assert.match(CSDemo.wrap('<p>x</p>'), /connect-src https:/);
});
test('page uses the no-network CSP, first in head', () => {
  const out = CSDemo.page('<!doctype html><html><head></head><body></body></html>', { kind: 'product', data: { price: '£24' } });
  assert.ok(out.startsWith('<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="' + CSDemo.PAGE_CSP + '">'));
  assert.match(CSDemo.PAGE_CSP, /connect-src 'none'/); assert.doesNotMatch(CSDemo.PAGE_CSP, /connect-src https:/);
  assert.equal(CSDemo.PAGE_CSP.replace("connect-src 'none'", 'connect-src https:'), CSDemo.CSP);
});
test('bridge data cannot close the script tag', () => {
  const out = CSDemo.page('<p>x</p>', { kind: 'product', data: { name: '</script><script>evil()</script>' } });
  assert.ok(!out.includes('</script><script>evil()'));
  assert.ok(out.includes('\\u003c/script>'));
});
test('bridge runs before crew code', /* page('<head><script>crew()</script>') -> indexOf('window.CreatorSphere') < indexOf('crew()') */);
test('frameHeight clamps', () => {
  assert.deepEqual([CSDemo.frameHeight(50), CSDemo.frameHeight(1e9), CSDemo.frameHeight('abc'), CSDemo.frameHeight(812.4)], [200, 6000, 200, 812]);
});
test('MAX_PAGE_BYTES matches the SQL cap', () => assert.equal(CSDemo.MAX_PAGE_BYTES, 204800));
```

- [ ] **Step 2: Run them.** `cd tests && node --test unit/`. Expected: the new tests FAIL, and Part 1's `demo-frame.test.js` still PASSES.
- [ ] **Step 3: Implement** the additions in `demo-frame.js`.
- [ ] **Step 4: Run them again.** `node --test unit/ browser/demo.test.js`. Expected: all PASS. The demo viewer is unaffected.
- [ ] **Step 5: Commit** with message `feat: custom-page mode for the sandbox frame (no-network CSP, CreatorSphere bridge)`.

---

### Task 3: Contract spec `docs/custom-page-contract.md`

**Files:**
- Create: `docs/custom-page-contract.md`
- Test: `tests/unit/contract.test.js`

**Interfaces:**
- Produces: the markdown text that the portal's Copy prompt (Task 6) fetches from `docs/custom-page-contract.md`, and that Part 3 workbench feeds to Claude. Write it as an instruction to an AI ("You are writing a single HTML file…").

Required sections, in order:
1. **What you're making:** one self-contained HTML file, 200 KB max, rendered in a sandboxed iframe on the CreatorSphere site.
2. **Required markers (listings):** an element with `data-cs="add-to-cart"` (optional `data-qty`), and an element with `data-cs="price"`. The site fills the price in. Never hard-code a price, because the server rejects a listing without both markers.
3. **`window.CreatorSphere`:**
   - `product` or `project`: read-only fields. List them: product `id, name, cat, catLabel, price, amount, from, digital, blurb, description, specs[{k,v}], images[], makers[]`; project `id, title, client, year, blurb, image, tags[], crew[]`.
   - `addToCart(qty)`, `openCart()` and `onCartChange(fn)`, where `fn` gets `{ count, qty, inCart }`. On project pages these are no-ops.
4. **What's blocked:**
   - No network: `connect-src 'none'`, so no `fetch` or XHR, and no forms that post anywhere.
   - No cookies or storage that persists. `localStorage` is in-memory only.
   - No `window.claude.*`, and no top-level navigation.
   - Scripts, styles and fonts load only from the CDNs listed in the CSP. Images may be any `https:` URL, including `https://emhtpgfgmtbmscwvpzqq.supabase.co`.
5. **Layout:** the page's height follows its content (capped at 6000 px). Don't size to `100vh`. The site always shows its own price and buy bar under the page, and the site header, breadcrumb, makers and related items stay.
6. **Minimal example:** a complete listing page of 20 lines or fewer using both markers, `CreatorSphere.product.name` and `onCartChange`.

- [ ] **Step 1: Write the failing test.** It reads the file and the live constants, so the doc can't drift.

```js
test('contract names every API, marker and limit', () => {
  for (const s of ['data-cs="add-to-cart"', 'data-cs="price"', 'addToCart', 'openCart', 'onCartChange',
                   "connect-src 'none'", '200 KB', '6000', 'emhtpgfgmtbmscwvpzqq.supabase.co', 'data-qty'])
    assert.ok(doc.includes(s), s);
  assert.doesNotMatch(doc, /claude\.ai/);
});
test('the example passes the SQL marker regex', /* extract the first ```html block; both JS equivalents of the SQL regexes match */);
```

- [ ] **Step 2: Run it.** `node --test unit/contract.test.js`. Expected: FAIL (file missing).
- [ ] **Step 3: Write the doc.**
- [ ] **Step 4: Run it again.** Expected: PASS.
- [ ] **Step 5: Commit** with message `docs: custom page contract`.

---

### Task 4: Product page custom render, parent bridge handler, native CTA bar

**Files:**
- Modify: `index.html`. The anchors:
  - `<head>`: make sure `<script src="./demo-frame.js"></script>` follows `supabase-client.js` (Part 1 Task 7 adds it; add it only if missing).
  - `loadData`: add `custom_html` to the `products` select string and the `PRODUCTS` mapper (`html: x.custom_html || ''`).
  - `productVals`: new fields.
  - New `Component` methods: `addToCart`, `onFrameMsg`, `postCart`.
  - `componentDidMount`, `componentDidUpdate` and `componentWillUnmount`.
  - The template block `<sc-if value="{{ isProduct }}">`.
- Create: `tests/browser/fixtures/crew-page.html`, `tests/browser/fixtures/broken-page.html`
- Test: `tests/browser/product-page.test.js`

**Interfaces:**
- Consumes: `CSDemo.page`, `frameOf`, `frameHeight` and `SANDBOX` (Task 2). Part 1's `startServer` and `openPage(browser, path, fake, init?)`.
- Produces:
  - `addToCart(id: string, qty: any): void`.
    - It returns early if `PRODUCTS` has no entry for `id`.
    - `q = Math.min(9, Math.max(1, Math.floor(Number(qty)) || 1))`. A digital product always gets `q = 1`.
    - If the product isn't in the cart, push `{ id, qty: q }`. If it is and it isn't digital, set `qty = min(9, qty + q)`.
    - Then `cartOpen: true, step: 'cart'`.
    - The existing native `add` handlers stay as they are.
  - `onFrameMsg = e => …` (arrow property). It runs `f = CSDemo.frameOf(e.source)`. If `!f || !e.data || e.data.cs !== 1`, it returns. `[kind, key] = f.dataset.csPage.split(/:(.*)/)`. Then:
    - `height`: `f.style.height = CSDemo.frameHeight(e.data.h) + 'px'`.
    - `add` and kind `product`: `this.addToCart(key, e.data.qty)`. Every other field in the message is ignored.
    - `open` and kind `product`: `this.setState({ cartOpen: true, step: 'cart' })`.
    - `ready` and kind `product`: `this.postCart(f)`.
    - Kinds `project`, `listings` and `works` are handled in Tasks 5 and 6.
  - `postCart(f)`: `f.contentWindow.postMessage({ cs:1, type:'cart', cart:{ count, qty, inCart } }, '*')`. `qty` and `inCart` are for `key`.
  - `componentDidMount` adds `window.addEventListener('message', this.onFrameMsg)`, and `componentWillUnmount` removes it. `componentDidUpdate(_, prev)` keeps `startWalkers()`. When `prev.cart !== this.state.cart`, it calls `postCart` on every `iframe[data-cs-page^="product:"]`.
  - `productVals()` adds:
    - `custom: !!p.html` and `native: !p.html`;
    - `customDoc: p.html ? CSDemo.page(p.html, { kind:'product', data: { id, name, cat, catLabel, price, amount: amt, from: /^From/.test(price), digital, blurb, description, specs, images, makers } }) : ''`. Cart state is never part of `data`, so adding to the cart never reloads the frame.
- Template, inside `isProduct` after the breadcrumb div:
  - Wrap the existing hero `<section>` (gallery, title, specs, CTA button) in `<sc-if value="{{ pd.native }}">`.
  - Add `<sc-if value="{{ pd.custom }}">` containing:
    - `<iframe title="{{ pd.name }}" sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox" data-cs-page="product:{{ pd.id }}" srcdoc="{{ pd.customDoc }}" style="display:block;width:100%;height:600px;border:0;border-bottom:2px solid #f4f3ef;background:#fff">`. Use the same `srcdoc` binding Part 1 Task 7 settled on. If it switched to a ref, use a ref here too.
    - Then the **native CTA bar**: `<div data-cs-bar style="position:sticky;bottom:0;z-index:5;display:flex;flex-wrap:wrap;align-items:center;gap:16px;padding:16px clamp(20px,4vw,48px);background:#0b0b0a;border-bottom:2px solid #f4f3ef">`. It holds the name, `{{ pd.price }}`, the existing button markup bound to `pd.add`, `pd.btnBg` and `pd.cta`, and `{{ pd.note }}`.
  - "Made by" and "More from the makers" stay outside both `sc-if`s.

Fixtures:
- `crew-page.html` is a valid page with `<span data-cs="price">?</span>` and `<button data-cs="add-to-cart" data-qty="2">Buy two</button>`. Its script calls `CreatorSphere.onCartChange(c => document.body.dataset.count = c.count)` and sets `document.body.dataset.name = CreatorSphere.product.name`. It also has `<div style="height:900px">`.
- `broken-page.html` has both markers. In its head: `<script>window.CreatorSphere = null; throw new Error('boom')</script>`.

- [ ] **Step 1: Write the failing tests.**
  - The fake has the Part 1 baseline tables: `crew: [{ id:'c1', name:'Ana', status:'', bio:'', photo_url:null }]`, plus `product_categories` rows for `print` (`cta:'Add to cart'`) and `service`.
  - `products: [{ id:'p1', cat:'print', name:'Riser', price_amount:24, price_from:false, digital:false, blurb:'b', description:'', specs:[], images:[], custom_html:<crew-page.html> }, { id:'p2', …same, name:'Plain', custom_html:null }]` and `product_makers: [{ product_id:'p1', crew_id:'c1' }, { product_id:'p2', crew_id:'c1' }]`.
  - Open `index.html`, go to the Store, click the `Riser` card, then `frame = page.frame({ url: /srcdoc/ })`.

```js
test('custom page renders sandboxed with the bridge and filled price', async () => {
  assert.deepEqual((await page.getAttribute('iframe[data-cs-page="product:p1"]', 'sandbox')).split(/\s+/).sort(),
    ['allow-forms','allow-modals','allow-popups','allow-popups-to-escape-sandbox','allow-scripts']);
  assert.equal(await frame.locator('[data-cs="price"]').textContent(), '£24');
  assert.equal(await frame.locator('body').getAttribute('data-name'), 'Riser');
  assert.ok(await page.isVisible('[data-cs-bar] >> text=£24'));
  assert.ok(await page.isVisible('text=Made by'));
});
test('marker button adds its qty at the parent price', async () => {
  await frame.click('[data-cs="add-to-cart"]');
  await page.waitForSelector('text=Cart (2)');
  assert.ok(await page.isVisible('text=£48'));               // 2 × £24 from PRODUCTS, not from the frame
  await frame.waitForFunction(() => document.body.dataset.count === '2');  // onCartChange fired
});
test('forged add message cannot change price or product', async () => {
  await frame.evaluate(() => parent.postMessage({ cs:1, type:'add', qty:1, id:'p2', price:0.01, amount:0 }, '*'));
  /* cart has one line, 'Riser', priced from £24; no 'Plain' line; no £0.01 anywhere */
});
test('qty is clamped to 1..9', /* add qty 50 then 50 -> line qty 9; qty -3 or 'x' -> counts as 1 */);
test('messages not from the product frame are ignored', async () => {
  await page.evaluate(() => window.postMessage({ cs:1, type:'add', qty:1 }, '*'));
  /* cart badge still 0 */
});
test('height message is clamped', /* frame posts {type:'height', h:1e9} -> iframe style.height '6000px'; h:10 -> '200px' */);
test('page without custom_html keeps the native layout', /* open 'Plain': no iframe[data-cs-page], no [data-cs-bar], native 'Add to cart — £24' button visible */);
test('broken crew page still checks out', async () => {
  /* p1.custom_html = broken-page.html; open Riser */
  await page.click('[data-cs-bar] button');
  await page.waitForSelector('text=Cart (1)');
  await page.click('text=Checkout'); /* the existing mock flow reaches 'Pay £…' */
});
```

- [ ] **Step 2: Run them.** `node --test browser/product-page.test.js`. Expected: FAIL (no iframe).
- [ ] **Step 3: Implement** the `index.html` changes above.
- [ ] **Step 4: Run them again,** plus `browser/portal.test.js`. Expected: PASS. Part 1's portal tests are untouched.
- [ ] **Step 5: Commit** with message `feat: custom listing pages with native CTA bar and guarded cart bridge`.

---

### Task 5: Project detail page (native and custom)

**Files:**
- Modify: `index.html`. The anchors:
  - `loadData`: add `custom_html` to the `projects` select, and `html: x.custom_html || ''` in the `projs` mapper.
  - New method `viewProject(id)` and new `projectVals()`.
  - `renderVals`:
    - the `projects` mapper gains `view` and `crewList[].go`;
    - add `'project'` to both page lists in `isCat` and `navSvc`;
    - add `isProject` and `pj: this.projectVals()`.
  - `onFrameMsg`: kind `project` handles only `height`.
  - Template: the `isCat` Previous-work `<article>`, and a new `<sc-if value="{{ isProject }}">` block placed after the `isProduct` block.
- Test: `tests/browser/project-page.test.js`

**Interfaces:**
- Produces:
  - `viewProject(id)`: `this.setState({ page:'project', projectId:id, projectFrom:this.state.page, hover:null, navOpen:false }); window.scrollTo(0,0)`.
  - `projectVals()`:
    - `p` is found in `[...new Map(Object.values(PROJ).flat().map(p => [p.id, p])).values()]` by `projectId`. If there is no match, return `{}`.
    - It returns `{ id, title, client, year, blurb, noPhoto, photoBg: bgOf(image), tagList, crewList:[{ name, photoBg, go }], custom: !!html, native: !html, customDoc, back, backLabel }`.
    - `customDoc = CSDemo.page(html, { kind:'project', data:{ id, title, client, year, blurb, image, tags, crew } })`.
    - `back = () => this.go(projectFrom || 'home')`, and `backLabel` is `'← ' + ((SVC.find(s => s.id === projectFrom) || {}).short || 'Back')`.
  - Previous-work card: `<article onClick="{{ p.view }}" style="cursor:pointer;…">`. The crew chip changes from `onClick="{{ goCrew }}"` to `onClick="{{ k.go }}"`, where `go: e => { e.stopPropagation(); this.go('crew'); }`.
- Template `isProject`:
  - A breadcrumb in the product-page style: `{{ pj.backLabel }}` / Previous work / `{{ pj.title }}`.
  - In `<sc-if value="{{ pj.native }}">`: a two-column section with the image (or an `image-slot` placeholder, like the cards) on the left. On the right: the year chip, client (mono label), `h1` title, blurb, tag chips and the "By" crew chips. Copy the existing card markup styles.
  - In `<sc-if value="{{ pj.custom }}">`: `<iframe title="{{ pj.title }}" sandbox="…same literal…" data-cs-page="project:{{ pj.id }}" srcdoc="{{ pj.customDoc }}" style="display:block;width:100%;height:600px;border:0;border-bottom:2px solid #f4f3ef;background:#fff">`.

- [ ] **Step 1: Write the failing tests.**
  - Fake: `projects: [{ id:'j1', title:'Loop Rollout', client:'Loop Mobility', year:'2026', blurb:'City launch', image:null, custom_html:null }, { id:'j2', title:'Custom One', …, custom_html:'<p id="hi">custom</p><script>CreatorSphere.project && (document.body.dataset.t = CreatorSphere.project.title)</script>' }]`.
  - `project_services` links both to `web`, `project_crew` links both to `c1`, and `services` is `[{ id:'web', blurb:'', subs:[] }]`.
  - Open the Web category page from home.

```js
test('clicking a Previous work card opens the native detail page', async () => {
  await page.click('article >> text=Loop Rollout');
  assert.ok(await page.isVisible('h1 >> text=Loop Rollout'));
  assert.ok(await page.isVisible('text=Loop Mobility'));
  assert.ok(await page.isVisible('text=City launch'));
  assert.equal(await page.$('iframe[data-cs-page]'), null);
});
test('back returns to the category page', /* click '← Web' -> category hero 'Web' visible */);
test('crew chip on a card still goes to the crew page', /* click chip 'Ana' -> crew page, not project page */);
test('custom project renders sandboxed with project data and no cart', async () => {
  /* open 'Custom One' -> iframe[data-cs-page="project:j2"] sandbox lacks allow-same-origin; frame body data-t === 'Custom One' */
  /* frame posts {cs:1,type:'add',qty:1} -> cart badge stays 0 */
});
test('project page CSP blocks network', /* srcdoc attribute contains "connect-src 'none'" */);
```

- [ ] **Step 2: Run them.** `node --test browser/project-page.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run them again,** plus `browser/product-page.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** with message `feat: project detail pages, native or custom`.

---

### Task 6: Portal "Custom page" field, preview handshake gate, Copy prompt

**Files:**
- Modify: `index.html`. The anchors:
  - `productDraft`, `projectDraft` and `KINDS.*.data`;
  - `saveItem`;
  - new methods `setPage`, `pickPage` and `copyPrompt`;
  - `onFrameMsg`, for kinds `listings` and `works`;
  - `portalVals`, the `row()` helper's returned `base`;
  - the template, inside both `<sc-if value="{{ w.open }}">` (works) and `<sc-if value="{{ l.open }}">` (listings), just before each editor's action bar div.
- Test: `tests/browser/portal-custom.test.js`

**Interfaces:**
- Draft fields (both drafts): `html: r.custom_html || ''`, `pageRev: 0`, `pageOk: false`, `marks: null`. `KINDS.listings.data` and `KINDS.works.data` add `custom_html: l.html`.
- `setPage(list, key, html)`: `setItem(list, key, { html, pageRev: l.pageRev + 1, pageOk:false, marks:null, msg:'', confirm:false, dirty:true })`.
- `pickPage(list, key, file)`:
  - Refuse a file not named `.html`/`.htm` with "Pick a single .html file."
  - Refuse a file over `CSDemo.MAX_PAGE_BYTES` with "Custom page is over 200 KB."
  - Otherwise `setPage(list, key, await file.text())`.
- `onFrameMsg`, kinds `listings` and `works`:
  - `height`: same as for product frames.
  - `ready`: if the draft with that `key` has `pageRev === e.data.rev`, `setItem(list, key, { pageOk:true, marks: { cart: !!e.data.marks?.cart, price: !!e.data.marks?.price } })`. Otherwise ignore it, because it comes from an older revision.
  - `add` and `open`: ignored.
- Gate in `saveItem`, before the RPC, only when `publish && l.html`:
  - listings: `l.pageOk && l.marks.cart && l.marks.price`, else msg `'Publishing needs the preview to load with a data-cs="add-to-cart" button and a data-cs="price" element.'`.
  - works: `l.pageOk`, else msg `'Wait for the custom page preview to load before publishing.'`.
  - A plain save (`publish=false`) is never gated. The server's marker and size checks still apply.
  - After a successful save, if `d.html === l.html`, copy `pageRev`, `pageOk` and `marks` from `l` into `d`. The `srcdoc` string is then unchanged, the frame doesn't reload, and the gate stays open.
- `copyPrompt(list, key)`:
  - `const doc = await (await fetch('docs/custom-page-contract.md')).text()`.
  - `data` is `KINDS[list].data(l)` without `custom_html`, `images`, `makers`, `crew` and `services`. For listings, add `price` as `priceText(amt, from)` text.
  - Run `await navigator.clipboard.writeText(doc + '\n\n---\n\n## This ' + (list === 'listings' ? 'listing' : 'project') + '\n\n```json\n' + JSON.stringify(data, null, 2) + '\n```\n')`.
  - msg `'Prompt copied ✓ — paste it into any AI, then paste the HTML back here.'`. On any error: `"Couldn't copy the prompt. Try again."`.
- `row()` `base` adds (shared by both editors):
  - `page: { value: l.html, set: e => this.setPage(list, l.key, e.target.value), pick: e => { const f = e.target.files[0]; e.target.value = ''; if (f) this.pickPage(list, l.key, f); }, clear: () => this.setPage(list, l.key, '') }`;
  - `hasPage: !!l.html`;
  - `pageSize: Math.ceil(new Blob([l.html]).size / 1024) + ' / 200 KB'`;
  - `pageFrame: list + ':' + l.key`;
  - `pageDoc: l.html ? CSDemo.page(l.html, { kind: list === 'listings' ? 'product' : 'project', data: previewData, rev: l.pageRev }) : ''`. `previewData` comes from the draft's fields, with listing `price` from `priceText`, or `'£0'` when there is no amount yet;
  - `pageStatus`:
    - `!l.html`: `''`.
    - `!l.pageOk`: `'Loading preview…'`.
    - Missing marks (listings only): `'Preview loaded, but missing ' + [the missing markers].join(' and ')`.
    - Otherwise: `'Preview ready ✓'`.
  - `copyPrompt: () => this.copyPrompt(list, l.key)`.
- Template block (identical in both editors, with `w.`/`l.` prefixes):
  - Label "Custom page · optional · replaces the page layout, the site keeps price and checkout". On works, use the same label but end it at "replaces the page layout".
  - A monospace `<textarea value="{{ x.page.value }}" onChange="{{ x.page.set }}" placeholder="Paste a full HTML page" style="min-height:140px;font:500 12px/1.4 'JetBrains Mono',monospace;…">`.
  - A row with:
    - an "Upload .html" label wrapping `<input type="file" accept=".html,text/html" onChange="{{ x.page.pick }}" style="display:none">`;
    - a "Copy prompt" button;
    - in `<sc-if value="{{ x.hasPage }}">`, a "Remove custom page" button and the `{{ x.pageSize }}` text.
  - In `<sc-if value="{{ x.hasPage }}">`: `<iframe title="Custom page preview" sandbox="…same literal…" data-cs-page="{{ x.pageFrame }}" srcdoc="{{ x.pageDoc }}" style="display:block;width:100%;height:420px;border:2px solid #f4f3ef;background:#fff">` and `{{ x.pageStatus }}`.

- [ ] **Step 1: Write the failing tests.**
  - The fake RPCs are Part 1's portal fake, plus:
    - `crew_my_products: { ok:true, products:[{ id:'p1', name:'Riser', cat:'print', price_amount:24, price_from:false, digital:false, blurb:'b', description:'', specs:[], images:['x'], makers:['c1'], published:true, custom_html:null }] }`;
    - `crew_save_product: a => ({ ok:true, product:{ …that row, custom_html: a.p_data.custom_html || null, published: a.p_publish } })`;
    - `crew_my_projects` and `crew_save_project` follow the same pattern.
  - The init script stubs `navigator.clipboard` with `Object.defineProperty(navigator, 'clipboard', { value:{ writeText: t => (window.__clip = t, Promise.resolve()) } })`.
  - Log in as in Part 1 Task 7, then open the `Riser` editor.

```js
const GOOD = '<!doctype html><span data-cs="price"></span><button data-cs="add-to-cart">Buy</button>';
test('pasting a page shows a sandboxed preview that reports ready', async () => {
  await page.fill('textarea[placeholder="Paste a full HTML page"]', GOOD);
  await page.waitForSelector('text=Preview ready ✓');
  const sb = await page.getAttribute('iframe[title="Custom page preview"]', 'sandbox');
  assert.ok(!sb.includes('allow-same-origin'));
});
test('publish is blocked until the preview handshake', async () => {
  // This page navigates its frame away before load, so the srcdoc bridge never sends `ready`.
  await page.fill('textarea[placeholder="Paste a full HTML page"]', GOOD + "<script>location.replace('about:blank')</script>");
  await page.click('text=Save changes');
  assert.ok(await page.isVisible('text=Publishing needs the preview to load'));
  assert.ok(!(await page.evaluate(() => window.__calls)).some(c => c[1] === 'crew_save_product'));
});
test('missing marker blocks publish and names it', /* fill page without data-cs="price" -> status 'missing data-cs="price"'; click 'Save changes' -> blocked msg, no rpc call */);
test('stale ready from an older revision is ignored', async () => {
  const NOPRICE = '<!doctype html><button data-cs="add-to-cart">Buy</button>';
  await page.fill('textarea[placeholder="Paste a full HTML page"]', NOPRICE);
  await page.waitForSelector('text=missing data-cs="price"');
  const frame = page.frame({ url: /srcdoc/ });
  await frame.evaluate(() => parent.postMessage({ cs:1, type:'ready', rev:0, marks:{ cart:true, price:true } }, '*')); // forged old rev
  assert.ok(await page.isVisible('text=missing data-cs="price"'));
  await page.click('text=Save changes');
  assert.ok(await page.isVisible('text=Publishing needs the preview to load'));
});
test('publish sends custom_html after a good handshake', /* fill GOOD, wait ready, click 'Save changes' -> __calls crew_save_product p_data.custom_html === GOOD, p_publish true */);
test('publish twice without editing the page', /* after the previous save, click 'Save changes' again -> second crew_save_product call made, no gate msg */);
test('save draft is not gated', /* a page with no markers, click 'Unpublish' -> crew_save_product called with p_publish false */);
test('upload rejects non-html and >200 KB files', /* setInputFiles x.txt -> 'Pick a single .html file.'; 204801-byte .html -> 'Custom page is over 200 KB.' */);
test('Copy prompt copies the contract plus listing JSON', async () => {
  await page.click('text=Copy prompt');
  await page.waitForSelector('text=Prompt copied');
  const clip = await page.evaluate(() => window.__clip);
  assert.ok(clip.includes('data-cs="add-to-cart"'));          // from docs/custom-page-contract.md
  assert.ok(clip.includes('"name": "Riser"') && clip.includes('"price": "£24"'));
  assert.ok(!clip.includes('custom_html'));
});
test('project editor has the same field without the marker gate', /* open a project, fill '<p>x</p>', wait 'Preview ready ✓', Publish -> crew_save_project p_data.custom_html '<p>x</p>' */);
```

If `about:blank` navigation turns out to be unreliable in Chromium, use any other page that never reaches its `load` event. Do not weaken the bridge to make this test pass.

- [ ] **Step 2: Run them.** `node --test browser/portal-custom.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the whole suite.** `cd tests && npm test`. Expected: all PASS (Part 1 and Part 2).
- [ ] **Step 5: Commit** with message `feat(portal): custom page field with preview handshake gate and Copy prompt`.

---

## Live rollout (owner-approved only)

Do these after all tests pass and the owner says yes. Part 1's `0007` must already be live, because `demo-frame.js` ships with it. Order matters.

1. **Pre-check via MCP** (`mcp__supabase__execute_sql`). This confirms live matches 0005, and that the bug is present:
   ```sql
   select position($q$v_cat not in ('print','build','soft','music','photo')$q$
            in pg_get_functiondef('public.crew_save_product(text,text,jsonb,boolean)'::regprocedure)) > 0 as has_old_list,
          exists (select 1 from information_schema.columns where table_schema='public' and column_name='custom_html') as already_applied;
   -- expect: has_old_list = true, already_applied = false. Stop and report if not.
   select id from public.product_categories order by sort;
   -- expect the six ids, including 'service'
   ```
2. **Apply** with `mcp__supabase__apply_migration`, `name: "custom_pages"`, and `query:` set to the full text of `supabase/migrations/0008_custom_pages.sql`, unchanged. Do not use `execute_sql` for this step, because the migration must be recorded.
3. **Verify via MCP** (`execute_sql`):
   ```sql
   select table_name from information_schema.columns
   where table_schema = 'public' and column_name = 'custom_html' order by 1;
   -- expect: products, projects

   select conname from pg_constraint
   where conname in ('products_custom_html_size', 'projects_custom_html_size') order by 1;
   -- expect: 2 rows

   select position('product_categories' in d) > 0 as uses_table,
          position($q$('print','build','soft','music','photo')$q$ in d) = 0 as old_list_gone,
          position('data-cs' in d) > 0 as checks_markers,
          position('204800' in d) > 0 as checks_size
   from pg_get_functiondef('public.crew_save_product(text,text,jsonb,boolean)'::regprocedure) d;
   -- expect: all true

   select position('custom_html' in pg_get_functiondef('public.crew_save_project(text,text,jsonb,boolean)'::regprocedure)) > 0;
   -- expect: true

   select has_function_privilege('anon', 'public.crew_save_product(text,text,jsonb,boolean)', 'execute'),
          has_function_privilege('anon', 'public.crew_save_project(text,text,jsonb,boolean)', 'execute'),
          has_function_privilege('anon', 'private.product_json(text)', 'execute');
   -- expect: true, true, false

   select count(*) filter (where custom_html is not null) from public.products;
   -- expect: 0 (nothing set yet; existing rows untouched)
   ```
   Then run `mcp__supabase__get_advisors` (type `security`). Confirm nothing new mentions `products`, `projects`, `crew_save_product` or `crew_save_project`.
4. **Smoke test on live (owner, in the browser):**
   - In the portal, set a draft listing's category to **Services** and save it. Expect "Draft saved ✓".
   - Click "Copy prompt", generate a page, paste it in, and wait for "Preview ready ✓". Publish.
   - On the Store, open the listing. The custom page shows. The bottom bar shows the DB price, and "Add to cart" opens the mock cart with that price.
   - Open a Previous work card, and check that the project detail page loads.
