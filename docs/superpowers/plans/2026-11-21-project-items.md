# Workbench Project Items (steps a + b) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Put CreatorSphere content under workbench projects (a "Parts" column with a "+" for items) and let a Product Listing item publish a fully custom page that replaces the basic product view.

**Architecture:** A small item store (`items.mjs`, JSON in `~/ClaudeWorkbench/items.json`) holds typed items per project, each optionally linked to one CreatorSphere row. Items with a folder merge into the existing `detectApps` list, so chat, preview and confinement keep working unchanged. Publishing reuses `creatorsphere.mjs` (`publish`, `clearPage`, `saveItem`).

**Tech Stack:** Node 22 ESM, no packages, vanilla JS front end (`public/app.js`), `node --test` with `tests/fake-supabase.mjs`.

**Spec:** `docs/superpowers/specs/2026-11-21-project-items-design.md`

## Global Constraints

- No new dependencies. Node 22. Tests run with `cd workbench && node --test tests/*.test.mjs`.
- Every `claude` run needs an explicit job-class model (`models.mjs`); this plan starts no `claude` run itself.
- Item folders are relative, POSIX, no `..`, no segment starting with `.`, always resolved through `scopedDir` (server.mjs:435).
- Custom page max 200 KB (`PAGE_MAX` in creatorsphere.mjs); `CONTRACT.md` is the page contract and is never edited by hand.
- Items live only in `~/ClaudeWorkbench/items.json`; nothing new is written into the project repo except the item's own folder.
- Removing an item deletes its linked CreatorSphere row (product -> `deleteItem`, portfolio -> `deleteItem`, demo -> `revoke`, since demos have no delete) and its record, never the local folder. Removing a whole workbench project does that for every item of the project, then unlists it. The UI shows a large warning and the user must type the item or project name. If CreatorSphere cannot be reached, nothing is removed. A row already gone on CreatorSphere counts as deleted.
- Commit per task, never push. Live Supabase only through the Supabase MCP after the owner OKs it (Task 5 smoke test).
- UI copy: the column heading is exactly `Parts`; type labels exactly `Product Listing`, `Portfolio Entry`, `Demo`, `Design/Theming`, `App`, `Website`, `Custom...` (asks for a name; a custom part has no CreatorSphere link).

## Review Focus

- Linked CreatorSphere row deleted elsewhere: item shows "missing on CreatorSphere", publish gives the 404 message, no crash.
- Two items linking the same CreatorSphere row: second link refused.
- CreatorSphere not connected (no PIN / pin rejected): item pane shows the connect prompt; Parts column still works.
- Folder name collision (two items titled "Choon Deck"): second gets `choon-deck-2`, never overwrites.
- Title with `/`, `..`, unicode or only symbols: slug is safe and non-empty (`item`).
- Custom page over 200 KB or empty `index.html`: clear error, row untouched.
- A project with no items behaves exactly as today (root chip, existing apps).
- Project deleted/renamed in config: its items are ignored, not shown under another project.

---

### Task 1: Item store

**Files:**
- Create: `workbench/items.mjs`
- Test: `workbench/tests/items.test.mjs`

**Interfaces:**
- Produces: `ITEM_TYPES = ["listing","portfolio","demo","design","app","website","custom"]`; `CS_KIND = { listing: "product", portfolio: "project", demo: "demo" }`; `slug(title: string): string`; `createItemStore(file: string)` returning `{ list(project): Promise<Item[]>, add(project, { type, title, cs? }): Promise<Item>, update(project, id, patch: { title?, cs? }): Promise<Item>, remove(project, id): Promise<void> }`.
- `Item = { id: string /* 8 hex */, type, title: string, label?: string /* custom only, 1-40 chars, required for custom */, folder: string, cs: { kind: "product"|"project"|"demo", id: string } | null, createdAt: string /* ISO */ }`.
- `add` picks `folder` = `creatorsphere/<slug>` for listing/portfolio/demo/design, `apps/<slug>` for app and website, `parts/<slug>` for custom, with `-2`, `-3` on collision within the project; it does not touch the disk.

- [ ] **Step 1: Write failing tests** in `items.test.mjs` using a temp file: `slug("Choon Deck")==="choon-deck"`; `slug("../x/ ")==="x"`; `slug("!!!")==="item"`; add listing -> folder `creatorsphere/choon-deck`, second same title -> `creatorsphere/choon-deck-2`; unknown type rejects `/type/i`; title `""` and 81 chars reject; `cs.kind` that does not match the type (`demo` item with `product`) rejects; same `{kind,id}` linked on a second item (any project) rejects `/already linked/i`; `update` can set and clear `cs`; `remove` unknown id rejects `/not found/i`; a corrupt file reads as empty and the next write keeps the corrupt copy as `<file>.bak`; two concurrent `add` calls both persist.
- [ ] **Step 2: Run** `node --test tests/items.test.mjs`. Expected: FAIL, module missing.
- [ ] **Step 3: Implement** `workbench/items.mjs`. Serialize writes with a promise chain; write to `<file>.tmp` then rename (same pattern as `saveConfig`, server.mjs near line 142).
- [ ] **Step 4: Run** the same command. Expected: all PASS.
- [ ] **Step 5: Commit** `git add workbench/items.mjs workbench/tests/items.test.mjs && git commit -m "workbench: item store"` (add the Co-Authored-By trailer).

### Task 2: Item routes and Parts list on the server

**Files:**
- Modify: `workbench/server.mjs` (near `detectApps` line 419; routes near line 1127)
- Test: `workbench/tests/items-server.test.mjs` (copy the server start pattern from `templates-server.test.mjs`)

**Interfaces:**
- Consumes: `createItemStore` from Task 1; `scopedDir`, `projectDir`, `detectApps`.
- Produces routes:
  - `GET /api/projects/:p/items` -> `Item[]`.
  - `POST /api/projects/:p/items` body `{ type, title, cs? }` -> `Item`; creates the folder on disk and a stub: `index.html` (a minimal HTML shell with the title) for listing, portfolio, demo and website; `README.md` for design and app.
  - `PATCH /api/projects/:p/items/:id` body `{ title?, cs? }` -> `Item`.
  - `DELETE /api/projects/:p/items/:id` -> `{ ok: true }`; deletes the linked CreatorSphere row first (see Global Constraints), then the record. Needs `?confirm=1`, else 400.
  - `DELETE /api/projects/:p` (existing, `removeProject`) first runs the same removal for every item of the project (any failure -> 502 naming the items, project stays listed), then unlists the project and drops its items.
  - `GET /api/projects/:p/apps` now returns each detected app plus one entry per item with a folder: `{ id: item.folder, name: item.title, kind: <type label>, item: Item }`. An item folder already detected as an app is not listed twice (the entry gains `item`).
- Item store file: `path.join(HOME, "items.json")` next to `CONFIG` (server.mjs:26).

- [ ] **Step 1: Write failing tests**: POST listing "Choon Deck" -> 200, folder exists with `index.html`; GET apps includes an entry with `id: "creatorsphere/choon-deck"` and `item.type === "listing"`; same folder not duplicated; POST with type `bogus` -> 400; a project with no items returns the same apps as before (compare with a pre-change fixture); DELETE without `confirm=1` -> 400; DELETE of a linked listing removes the fake product and the record but the folder remains; DELETE of a demo item revokes it; row already gone -> still removes the record; CreatorSphere unreachable -> 502 and the record stays; project DELETE removes every item row and record;  items of another project are never returned; the `/apps` call still works when `items.json` is corrupt.
- [ ] **Step 2: Run** `node --test tests/items-server.test.mjs`. Expected: FAIL (404 on routes).
- [ ] **Step 3: Implement** the routes and the `detectApps` merge in `server.mjs`. Folder creation uses `fs.mkdir(..., {recursive:true})` under `projectDir(project)` after checking the resolved path stays inside it. Do not overwrite an existing `index.html`/`README.md`.
- [ ] **Step 4: Run** the new test file and the full suite. Expected: PASS.
- [ ] **Step 5: Commit** `workbench: item routes and Parts list`.

### Task 3: Parts column, "+" menu, and rail cleanup

**Files:**
- Modify: `workbench/public/app.js` (rail lines 101-103, `render` line 80, `renderAppRail` line 123, `viewProducts` 1607, `viewDemos` 1698); `workbench/public/style.css` if the "+" chip needs a rule
- Test: manual run plus update any `tests/screens` / `p4d-proof.test.mjs` assertion that names the Products or Demos nav

**Interfaces:**
- Consumes: `GET/POST/DELETE /api/projects/:p/items`, extended `/apps` (Task 2).
- Produces: `openAddPart(proj)` dialog; Parts chips show `a.item.type` as the small label. Item chips get a type glyph; app chips look as today.

- [ ] **Step 1: Remove** the Products and Demos `nav` links and their `products`/`demos` entries in the `render` route map; delete `viewProducts`/`viewDemos` only after Task 4 reuses their pieces (move `openItemEditor`, `csCatalog`, `linkedDemos` out untouched; they are needed to create/link rows).
- [ ] **Step 2: Rename** the column heading in `renderAppRail` to `Parts`; add a `+` button at its end that calls `openAddPart(proj)`.
- [ ] **Step 3: Implement `openAddPart(proj)`**: a dialog listing the six types (labels from Global Constraints) and a title input; on create it POSTs the item and then `selectApp(item.folder)`. For Product Listing and Portfolio Entry and Demo, a second choice "Link an existing CreatorSphere row" lists rows from `GET /api/creatorsphere/items` that are not already linked; picking one sets `cs`. If CreatorSphere is not connected, that choice is disabled with the text "Connect CreatorSphere in Settings".
- [ ] **Step 3b: Implement the removal dialog** `confirmRemove({ what, name, lines })`: large red warning, the list of what will be deleted (CreatorSphere rows by name, number of items), and a field where the exact item/project name must be typed before the delete button enables. Used by a "remove" button in the item pane and by the existing project remove button.
- [ ] **Step 4: Verify** in the browser at http://localhost:4777: left rail shows only All projects, New / open folder, projects, Settings; MobileMusicApp shows the Parts column with the current app chip and a "+"; creating an item adds a chip and opens its chat scope; a project with no items looks unchanged; reload keeps items.
- [ ] **Step 5: Run** the full suite, then commit `workbench: Parts column and add-part menu`.

### Task 4: Product Listing item pane (link, create, publish, revert)

**Files:**
- Modify: `workbench/server.mjs` (new routes), `workbench/public/app.js` (item pane shown above the tabs when `ui.app` is a listing item)
- Test: `workbench/tests/listing-flow.test.mjs` (use `fake-supabase.mjs`)

**Interfaces:**
- Consumes: `cs.publish(html: Buffer, { kind: "product", id })`, `cs.clearPage("product", id)`, `cs.items()`, the existing item-save route used by `openItemEditor`.
- Produces routes:
  - `POST /api/projects/:p/items/:id/publish` -> `{ title, published, warnings }`; reads `<folder>/index.html` through `scopedDir`; 400 `"Link or create the CreatorSphere listing first."` when `cs` is null.
  - `POST /api/projects/:p/items/:id/revert` -> `{ ok: true }` (calls `clearPage`; the item stays linked).
- UI: pane shows the linked row name, `live`/`draft`, `custom page`/`default page`, and buttons: `Link / create listing`, `Design the page with Claude`, `Preview in shop frame`, `Publish custom page`, `Back to default page`.
- `Design the page with Claude` only fills the chat draft: `Design the custom product page for "<title>" in <folder>/index.html. Follow CONTRACT.md. Use what the app in this project shows.` It never sends.

- [ ] **Step 1: Write failing tests**: publish with a linked product saves `custom_html` equal to the file (assert via `fake.calls` on `crew_save_product`, `p_data.custom_html`) and keeps `published` and the other fields; publish when `cs` is null -> 400 with the exact text above; a 200 KB+ file -> 400 `/too big/i` and no save call; an empty file -> 400 `/empty/i`; revert sends `custom_html: ""`; publish after the row was deleted in the fake -> 404 with the row-gone message; a path-escaping `folder` stored in `items.json` by hand is refused.
- [ ] **Step 2: Run** `node --test tests/listing-flow.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the two routes (thin wrappers over `cs.publish`/`cs.clearPage`; map `cs` errors through the existing error handler used by the other creatorsphere routes).
- [ ] **Step 4: Implement the pane** in `app.js`. `Link / create listing` reuses `openItemEditor("product", null, cat)` for creating a basic draft row (then PATCHes the item's `cs`) or the link picker from Task 3. `Preview in shop frame` reuses the Preview tab's shop frame (`public/cs-frame.js`) pointed at the item's `index.html`.
- [ ] **Step 5: Run** the full suite. Expected: PASS.
- [ ] **Step 6: Commit** `workbench: product listing item pane`.

### Task 5: Docs, memory, and the Choon Deck smoke test

**Files:**
- Modify: `workbench/README.md` (Layout section: Parts column and items; remove Products/Demos screens from "What works"), `docs/superpowers/specs/2026-11-21-project-items-design.md` only if behavior changed

- [ ] **Step 1: Update README** to match what shipped (column name, "+" types, items.json location, publish flow).
- [ ] **Step 2: Run** `cd workbench && node --test tests/*.test.mjs`. Expected: all pass; report the count.
- [ ] **Step 3: Owner smoke test** (ask the owner first; this touches live CreatorSphere): in the browser, open MobileMusicApp, add a Product Listing, link the existing Choon Deck row, have Claude design the page, preview in the shop frame, publish, and confirm the live product page changed; then `Back to default page` and re-publish. If the Supabase MCP is authorized, check via MCP that migration 0008 is applied before publishing.
- [ ] **Step 4: Commit** `workbench: docs for project items`.

## Self-review notes

- Spec coverage: rail cleanup, Parts rename, six types, link-existing (Choon Deck), custom page replace, token rule (button only fills draft), items.json location are each in a task. Portfolio/demo/design/master chat are out of scope and listed in the spec.
- Types: `Item`, `ITEM_TYPES`, `CS_KIND`, `createItemStore` names are used identically in Tasks 2-4.
