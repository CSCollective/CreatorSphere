# Part 4: Workbench as the CreatorSphere hub. Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Move CreatorSphere and workbench into one repo, restyle workbench in the CreatorSphere look, and make workbench the place where a crew member manages listings, portfolio entries and demos, starts linked projects from templates, and iterates on Claude Design artifacts until they are approved and published.

**Architecture:**
- Monorepo layout: `site/` (static site and its tests), `workbench/` (the app, with its history kept by `git subtree`), and `supabase/` plus `docs/superpowers/` at the root.
- All CreatorSphere calls stay server-side in `workbench/creatorsphere.mjs`, which reuses Part 3's login, in-memory token and lockout guard. New crew features call existing RPCs plus one new migration, `0009`.
- The design loop is a new module, `workbench/design-loop.mjs`. It runs `claude -p` with a publish-capable argument set (`DESIGN_ARGS`) that is separate from the read-only import set (`IMPORT_ARGS`). It then reuses the Part 3 import to pull the result, adding a header and an incremental cache.

**Tech Stack:**
- Workbench: Node 22 built-ins only (`node:http`, `fetch`, `node:child_process`, `node:test`). Plain browser JS with the `h()` helper. No `package.json`.
- Site: static HTML/JS. Tests use `node:test` with PGlite and Playwright 1.61.1 (`site/tests/package.json`).

**Spec:** `docs/superpowers/specs/2026-11-20-part4-workbench-hub-design.md`. Its "Builder-check resolutions" win on conflicts. Background: `2026-11-19-workbench-creatorsphere-design.md`, plus the Part 1–3 plans in `docs/superpowers/plans/`.

## Global Constraints

- Branch `monorepo-workbench-hub` in `/Users/joshuamilsom/Documents/GitHub/CreatorSphere`, created from `client-demos-custom-pages` once Part 2 has reached PASS and is committed. Commit once per sub-part at least. **No push.**
- No live migration without the owner's OK. `0009` is tested in PGlite only.
- Paths: from Task A4 on, `SITE=/Users/joshuamilsom/Documents/GitHub/CreatorSphere/site` and `WB=/Users/joshuamilsom/Documents/GitHub/CreatorSphere/workbench`.
- The suites must stay green after every sub-part:
  - site: `cd $SITE/tests && npm test`
  - workbench: `cd $WB && node --test tests/*.test.mjs` (41 tests at f9dbb79, and more after each task)
- Never use `bypassPermissions` or `--dangerously-skip-permissions`. Spawn `claude` the way Part 3 does: `spawn(CLAUDE_BIN, args, { cwd, shell: WIN, windowsHide: true })`, with the prompt on stdin.
- `IMPORT_ARGS` stays exactly as in f9dbb79 (`--tools Artifact`). Publish-capable runs use only `DESIGN_ARGS` (Task E1), each run carries `--max-budget-usd`, and the prompt names the one artifact URL being updated.
- Artifact URLs must match `^https://claude\.ai/(code/)?artifact/[A-Za-z0-9_-]+$`. Validate them with `cs.artifactUrl()`.
- Crew data: workbench acts only through the crew token's RPCs, so it can never edit another crew member's items. Clients never see `demos.project_id`.
- The page-save RPCs replace the whole row, and `p_publish:false` unpublishes. Every save resends the full row and the current `published`. A save that does not mean to touch the custom page omits the `custom_html` key, because an absent key keeps the page.
- Pulled design files start with `<!-- Generated from <url>. Edit the artifact, not this file. -->` (placed after `<!doctype …>` if there is one). Workbench never pushes local edits back.
- UI text goes through `h()` and `textContent`, never `innerHTML`.
- Restyle tokens, verbatim from the site's `index.html`:
  - cream `#f4f3ef`, black `#0b0b0a`, mute `#8a8882`, panel `#161615`, line `#2a2a28`;
  - yellow `oklch(0.8 0.17 95)`, red `oklch(0.62 0.2 25)`, green `oklch(0.76 0.17 150)`, blue `oklch(0.76 0.17 210)`;
  - fonts: Archivo (`wdth 62..125`, `wght 300..900`) and JetBrains Mono (400 and 600 from the stylesheet; the site also uses 700, which renders synthesised);
  - buttons: `font:700 12px/1 'JetBrains Mono'`, uppercase, `letter-spacing:.06em`, `border:2px solid`, radius 0;
  - primary button: cream fill, black text, `box-shadow:4px 4px 0 oklch(0.8 0.17 95)`. Its hover is `translate(-2px,-2px)` with `6px 6px 0`;
  - headings: Archivo 900 at `font-stretch:125%`;
  - labels: `700 11px/1.3 'JetBrains Mono'`, uppercase, `.06em`, mute colour.

## Review Focus

1. **Re-pulling over a hand-edited design file.** Edits are lost only if the user forces it. Test: Task E2 `a hand-edited pulled file is not overwritten without force`.
2. **Editing a listing in the Products view.** The save must not wipe the custom page or unpublish the listing. Test: Task C1 `saveItem keeps custom page and published`.
3. **Linking a demo to someone else's portfolio entry, or a client reading `project_id`.** Tests: Task B1 `link to a project you are not on is refused` and `client cannot select project_id`.
4. **A saved CreatorSphere folder that points at the repo root or the archived checkout after the move.** It resolves to `site/`. Test: Task A7 `saved repo root migrates to site`.
5. **A design run that updates the wrong artifact, never reports a URL, or runs up cost.** It is reported, and nothing is saved. Tests: Task E1 `update that reports another URL is refused` and `DESIGN_ARGS carries a budget cap`.

---

## 4a. Monorepo move

Every step is a command sequence with a rollback. Run them in order, and stop at the first unexpected output. `CS=/Users/joshuamilsom/Documents/GitHub/CreatorSphere`, `WBOLD=/Users/joshuamilsom/Documents/GitHub/workbench`, `WT=/Users/joshuamilsom/Documents/GitHub/workbench-creatorsphere`, `SCRATCH=<your scratchpad dir>`.

### Task A0: Preconditions (no changes)

- [ ] **Step 1: Check the gates.**
  ```bash
  git -C $CS status --porcelain            # expect: empty (Part 2 committed)
  git -C $CS branch --show-current         # expect: client-demos-custom-pages
  git -C $WBOLD status --porcelain         # expect exactly: " M android.mjs", " M public/app.js", " M server.mjs"
  git -C $WBOLD branch --show-current      # expect: main
  git -C $WT rev-parse --short HEAD        # expect: f9dbb79
  git subtree 2>&1 | head -1               # expect: usage: git subtree add ...
  (cd $CS/tests && npm test) 2>&1 | grep -E '^# (pass|fail)'   # record the site pass count; fail must be 0
  ```
  If any of these differ, stop and report to the orchestrator.
- Rollback: nothing to undo.

### Task A1: Commit the owner's WIP in workbench

- [ ] **Step 1: Make a safety copy, then commit.**
  ```bash
  git -C $WBOLD diff > $SCRATCH/owner-wip.patch && test -s $SCRATCH/owner-wip.patch
  git -C $WBOLD add android.mjs public/app.js server.mjs
  git -C $WBOLD commit -m "WIP from owner"
  git -C $WBOLD tag part4-pre-merge
  git -C $WBOLD status --porcelain         # expect: empty
  ```
- Rollback: `git -C $WBOLD reset --soft part4-pre-merge~1 && git -C $WBOLD reset && git -C $WBOLD tag -d part4-pre-merge`. The edits come back as uncommitted changes. `$SCRATCH/owner-wip.patch` is the last resort (`git apply`).

### Task A2: Merge `creatorsphere-publish` into workbench `main`

- [ ] **Step 1: Merge and test.**
  ```bash
  git -C $WBOLD merge --no-ff creatorsphere-publish -m "Merge creatorsphere-publish (Part 3)"
  (cd $WBOLD && node --test tests/*.test.mjs)   # expect: pass 41, fail 0
  ```
  The reviewer found the merge clean. If it conflicts anyway, resolve each hunk in the owner's favour where both sides changed the same lines and the intent conflicts, keep both where they don't, and note each resolution in the merge message. Then run the tests again.
- [ ] **Step 2: Check the server boots from the merged tree,** without stopping 4777: `(cd $WBOLD && PORT=4791 timeout 5 node server.mjs; true) | head -2`. Expect `Claude Workbench running at http://localhost:4791`.
- Rollback: `git -C $WBOLD merge --abort` (during a conflict), or `git -C $WBOLD reset --hard part4-pre-merge` (after the commit). Everything is committed at that tag, so nothing is lost.

### Task A3: Create the monorepo branch

- [ ] **Step 1:**
  ```bash
  git -C $CS switch -c monorepo-workbench-hub client-demos-custom-pages
  git -C $CS tag part4-base
  ```
- Rollback: `git -C $CS switch client-demos-custom-pages && git -C $CS branch -D monorepo-workbench-hub && git -C $CS tag -d part4-base`.

### Task A4: `git mv` the site into `site/`

- [ ] **Step 1: Move the files.**
  ```bash
  cd $CS && mkdir -p site/docs
  git mv index.html client.html demo.html blocky-dude.js demo-frame.js doc-page.js image-slot.js supabase-client.js support.js site/
  git mv assets "Crew Breif.dc.html" "Crew Brief Form.dc.html" .thumbnail .image-slots.state.json site/
  git mv tests site/tests
  git mv docs/custom-page-contract.md site/docs/custom-page-contract.md
  ls site/tests/node_modules/.bin/playwright || (cd site/tests && npm ci)   # git mv renames the folder, so node_modules should come along
  git ls-files | grep -v -E '^(site/|supabase/|docs/superpowers/|\.claude/launch\.json|\.gitattributes|\.gitignore|\.mcp\.json)'   # expect: no output
  ```
  Re-list `git ls-files` first. If Part 2 added any other root site file (for example a new `*.js` or `*.html`), add it to the `git mv` lines.
- [ ] **Step 2: Commit.** `git commit -m "Move the static site and its tests into site/"`.
- Rollback: `git -C $CS reset --hard part4-base`. Then, if `site/tests/node_modules` was left behind as untracked files, run `mv site/tests/node_modules tests/ && rm -rf site`.

### Task A5: `git subtree add` workbench

- [ ] **Step 1:**
  ```bash
  cd $CS && git subtree add --prefix=workbench $WBOLD main
  git log --oneline -3 -- workbench/creatorsphere.mjs   # expect: f9dbb79's message appears (history kept)
  git tag part4-subtree
  ```
- Rollback: `git -C $CS reset --hard HEAD~1 && rm -rf $CS/workbench && git -C $CS tag -d part4-subtree`.

### Task A6: Site path fixes

**Files:**
- Modify: `site/tests/sql/db.js`. Change `migrations` to `new URL('../../../supabase/migrations/', import.meta.url)`.
- Modify: `.gitignore`. Replace `tests/node_modules/` with `**/node_modules/`, and keep `uploads/` and `screenshots/`.
- Modify: `.claude/launch.json`. Change `runtimeArgs` to `["-m","http.server","8765","--bind","127.0.0.1","--directory","site"]`.
- Create: `README.md` (root, about 12 lines). Cover the layout (`site/`, `workbench/`, `supabase/`, `docs/superpowers/`), how to run the site (`python3 -m http.server 8765 --directory site`), how to run workbench (`cd workbench && node server.mjs`), the two test commands, and the note "Migrations are applied to live only with the owner's OK."
- No change needed (check only): `site/tests/unit/contract.test.js` (`../../docs/` now resolves to `site/docs`), `site/tests/browser/kit.js` (`root = ../../` is `site/`), and the `site/index.html` Copy prompt (`fetch('docs/custom-page-contract.md')` is page-relative).

- [ ] **Step 1: Run the site suite.** `cd $SITE/tests && npm test`. Expected: the pass count recorded in Task A0, 0 fail.
- [ ] **Step 2: Check the dev server.** `cd $CS && python3 -m http.server 8799 --directory site & sleep 1; curl -s -o /dev/null -w '%{http_code}\n' localhost:8799/docs/custom-page-contract.md; kill %1`. Expected: `200`.
- [ ] **Step 3: Commit** with message `Fix site paths for the monorepo; root README`.
- Rollback: `git -C $CS revert --no-edit HEAD`.

### Task A7: Workbench finds the site

**Files:**
- Modify: `workbench/creatorsphere.mjs`
- Modify: `workbench/server.mjs`, at `CS_REPO_DEFAULT`, `csRoutes` and `csConfigure`
- Modify: `workbench/public/app.js`, in `csSettingsCard`
- Modify: `workbench/README.md`, in "Run it" (`cd workbench && node server.mjs` when run from the CreatorSphere repo)
- Test: `workbench/tests/creatorsphere-site.test.mjs`

**Interfaces:**
- Produces: `export function resolveSite(saved: string | undefined, appDir: string): string`, from `creatorsphere.mjs`. It is synchronous and uses `existsSync`. In order:
  1. If `saved` is set and has `support.js`, return `saved`.
  2. If `saved` is set and has `site/support.js`, return `path.join(saved, "site")`.
  3. If `path.resolve(appDir, "..", "site", "support.js")` exists, return `path.resolve(appDir, "..", "site")`.
  4. Otherwise return `saved || path.join(os.homedir(), "Documents", "GitHub", "CreatorSphere", "site")`.
- In `server.mjs`:
  - `const APP_DIR = path.dirname(fileURLToPath(import.meta.url))`. Every former `c.repo || CS_REPO_DEFAULT` becomes `cs.resolveSite(c.repo, APP_DIR)`.
  - On startup, if `resolveSite(c.repo, APP_DIR) !== c.repo` and `c.repo` is set, save the migrated value to `cfg.creatorsphere.repo`. This is the migration on load.
  - `GET /api/creatorsphere` returns `repo` as the resolved path.
- `readContract(siteDir)` and `importArtifact({repo: siteDir})` keep their signatures. Their argument now means the site folder.
- Settings card: the label `CreatorSphere folder` becomes `CreatorSphere site folder`. Below the input, show the hint `Using: <resolved path>`.

- [ ] **Step 1: Write the failing tests.**
  ```js
  test('saved repo root migrates to site', /* tmp/root with site/support.js -> resolveSite(root, anyAppDir) === root/site */);
  test('saved site folder is kept', /* tmp/x/support.js -> resolveSite(x, …) === x */);
  test('monorepo default when nothing is saved', /* tmp/mono/site/support.js, appDir tmp/mono/workbench -> mono/site */);
  test('missing everything falls back to the saved value', /* resolveSite('/nope', '/nope2') === '/nope' */);
  ```
- [ ] **Step 2:** Run `cd $WB && node --test tests/creatorsphere-site.test.mjs`. Expected: FAIL (`cs.resolveSite is not a function`).
- [ ] **Step 3: Implement** `resolveSite` and the `server.mjs` and `app.js` changes.
- [ ] **Step 4:** Run `cd $WB && node --test tests/*.test.mjs`. Expected: all pass (45). Then boot on a spare port: `cd $WB && PORT=4791 node server.mjs &`, run `curl -s localhost:4791/api/creatorsphere | grep -o '"repo":"[^"]*"'`, and kill it. Expected: `…/CreatorSphere/site`.
- [ ] **Step 5: Commit** with message `workbench: resolve the CreatorSphere site folder in the monorepo`.
- Rollback: `git -C $CS revert --no-edit HEAD`.
  - The startup migration rewrites `~/ClaudeWorkbench/config.json` `creatorsphere.repo`. To undo it, set `repo` back to the old value in Settings.

### Task A8: Both suites, then retire the worktree

- [ ] **Step 1: Run both suites.** `cd $SITE/tests && npm test` and `cd $WB && node --test tests/*.test.mjs`. Both 0 fail.
- [ ] **Step 2: Get the owner's OK, then stop the 4777 server.** It runs from `$WT` (`node server.mjs`, cwd `$WT`).
  ```bash
  lsof -t -iTCP:4777 -sTCP:LISTEN | xargs ps -o pid,command -p   # confirm it is "node server.mjs" running from $WT
  lsof -t -iTCP:4777 -sTCP:LISTEN | xargs kill
  ```
- [ ] **Step 3: Remove the worktree.** The branch stays.
  ```bash
  git -C $WT status --porcelain            # expect: empty; if not, stop and report
  git -C $WBOLD worktree remove $WT
  git -C $WBOLD worktree list              # expect: only $WBOLD
  ```
- [ ] **Step 4: Tell the owner.** Restart workbench from the new place: `cd /Users/joshuamilsom/Documents/GitHub/CreatorSphere/workbench && node server.mjs`. `~/ClaudeWorkbench` (projects, chats, config) is shared, so nothing moves. `$WBOLD` is now an archive. Don't develop there.
- Rollback:
  - Worktree: `git -C $WBOLD worktree add $WT creatorsphere-publish`.
  - Server: `cd $WT && node server.mjs`.
- Commit point: none. Tasks A4–A7 already committed. **4a done:** tag `part4a-done`.

---

## 4f. Restyle (CSS tokens first)

Runs after 4a and before 4b+4c. Both 4f and 4c edit `public/app.js` and `public/style.css`, so they run in sequence.

### Task F1: Screenshot harness and "before" shots

**Files:**
- Create: `workbench/tests/screens/shoot.mjs`. It is not matched by `tests/*.test.mjs`.
- Modify: `workbench/.gitignore`. Add `tests/screens/out/`.

**Interfaces:**
- Produces: `node tests/screens/shoot.mjs <label> [--only name,…] [--assert]`. It writes `tests/screens/out/<label>/<panel>.png` at 1280×800.
  - It loads Playwright from the site's install: `createRequire(new URL("../../../site/tests/package.json", import.meta.url))("playwright")`.
  - It starts `tests/fake-supabase.mjs` and spawns `node server.mjs` with `PORT=4790`, `CREATORSPHERE_URL=<fake>`, and `HOME=<mkdtemp>`, so it gets a fresh `~/ClaudeWorkbench`. It then creates one project through `POST /api/projects {name:"shots", template:"static-site"}` and writes `design/sample.html` into it.
  - Panels (later tasks add more names): `home`, `settings`, `new-project` (dialog), `p-preview`, `p-code`, `p-diagrams`, `p-design`, `p-db`, `p-links`, `chat`, `git-drawer`, `publish-dialog`, `look-menu`.
  - Each panel waits for `networkidle` and then 300 ms.
  - `--assert` makes named checks throw. Task D3 adds one.

- [ ] **Step 1: Implement** `shoot.mjs`.
- [ ] **Step 2:** Run `cd $WB && node tests/screens/shoot.mjs before`. Expected: 13 PNGs in `tests/screens/out/before/`. Open three of them and confirm they show the panel, not an error page.
- [ ] **Step 3: Commit** with message `workbench: screenshot harness`.

### Task F2: CreatorSphere look as tokens

**Files:**
- Modify: `workbench/public/index.html`. Add the Google Fonts link `https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,300..900&family=JetBrains+Mono:wght@400;600&display=swap` with a preconnect.
- Modify: `workbench/public/style.css`. Add a `:root[data-theme=creatorsphere]` block **after** the other `:root[data-theme…]` rules, so it overrides the generic `:root[data-theme] …` font and label rules.
- Modify: `workbench/public/app.js`:
  - `THEMES` gets `["creatorsphere","CreatorSphere"]` first;
  - both `store.get("theme", "graphite")` calls get default `"creatorsphere"`;
  - one-time switch: `if (store.get("lookV","") !== "cs1") { store.set("theme","creatorsphere"); store.set("lookV","cs1"); }`, before the first `applyTheme`.

Token map:

| workbench var | value |
|---|---|
| `--canvas`, `--side` | `#0b0b0a` |
| `--bg` | `#141413` |
| `--panel` | `#161615` |
| `--line` | `#2a2a28` |
| `--edge` (new) | `#f4f3ef` |
| `--hover` | `#1c1c1a` |
| `--text` | `#f4f3ef` |
| `--mute` | `#8a8882` |
| `--accent`, `--amber` | `oklch(0.8 0.17 95)` |
| `--onaccent` | `#0b0b0a` |
| `--go` | `#f4f3ef` |
| `--green` | `oklch(0.76 0.17 150)` |
| `--blue` | `oklch(0.76 0.17 210)` |
| `--red`, `--redbg` | `oklch(0.62 0.2 25)` |
| `--font` | `'Archivo',system-ui,sans-serif` |
| `--mono` (new) | `'JetBrains Mono',ui-monospace,monospace` |
| `--shadow` (new) | `4px 4px 0 oklch(0.8 0.17 95)` |

Component rules inside the block. These are the only per-component rules in this task:
- `body`: font `500 14px/1.5 var(--font)`.
- `h1,h2`: `font-weight:900`, `font-stretch:125%`, uppercase.
- `.lbl, label, .crumb, .brand, .foot`: the label token (mono 700 11px uppercase `.06em`, mute).
- `button, .btn`: the button token; border `2px solid var(--line)`, radius 0; hover `border-color:var(--edge)`.
- `button.go, .btn.go`: `background:var(--go)`, `color:#0b0b0a`, `border-color:var(--go)`, `box-shadow:var(--shadow)`, and the hover translate and `6px 6px 0` shadow. Wrap the hover in `@media (prefers-reduced-motion:no-preference)` for the transform only.
- `input, select, textarea`: `2px solid var(--line)`, radius 0; focus `border-color:var(--edge)`, `outline:none`.
- `.card, .proj-card, dialog, .panel, #sidebar, #apprail`: radius 0, `2px solid var(--line)`. `dialog` and `.proj-card:hover` get `box-shadow:var(--shadow)`.
- `.nav.on, .tab.on, .appchip.on`: `box-shadow:inset 3px 0 0 var(--accent)` (tabs: `inset 0 -3px 0`).
- `pre, code, .mono, .codeview, .diff, .console, .tree`: `font-family:var(--mono)`.
- `.frame`: border colour `var(--line)`, radius kept (device frames).

- [ ] **Step 1: Implement** the changes above.
- [ ] **Step 2:** Run `cd $WB && node tests/screens/shoot.mjs after`. Then compare each `before/x.png` with `after/x.png`, panel by panel. Pass when every panel shows the same controls in the same places, and text stays readable (cream on black; black on cream for primary buttons).
- [ ] **Step 3:** Run `cd $WB && node --test tests/*.test.mjs`. Expected: all pass.

### Task F3: Fix the panels that don't fit

**Files:** `workbench/public/style.css` only. Edit `public/app.js` only where an inline `style` hard-codes a colour or font that fights the theme. Known case: the `connectHint` span in `viewLinks` sets `font-family:Inter`. Replace those inline styles with classes or `var(--…)`.

- [ ] **Step 1:** List the misfits from the "after" shots. Look for hard-coded `#fff` panels, Inter fonts, rounded corners left on cards, and low-contrast text. Grep: `grep -n -E "Inter|#[0-9a-f]{3,6}\b|border-radius" public/app.js | grep style`.
- [ ] **Step 2: Fix each misfit** inside `:root[data-theme=creatorsphere]`, or with a `var(--…)` swap that is neutral for the other themes.
- [ ] **Step 3:** Run `node tests/screens/shoot.mjs after` again, and also with the Look switched to `graphite`: `node tests/screens/shoot.mjs graphite --theme graphite`. The script sets `localStorage.theme` before load. Pass when every CreatorSphere panel fits, and graphite looks as it did in `before`.
- [ ] **Step 4: Run both suites.**
- [ ] **Step 5: Commit** with message `workbench: CreatorSphere look (tokens, fonts, hard shadows); keep other looks`. **4f done.**

---

## 4b + 4c. Data and views

### Task B1: Migration `0009_demo_project_link.sql`

**Files:**
- Create: `supabase/migrations/0009_demo_project_link.sql`
- Create: `site/tests/sql/demo-project-link.test.js`

**Interfaces (SQL):**
- `alter table public.demos add column project_id text null references public.projects(id) on delete set null;`
- `private.demo_json` adds `'project_id', d.project_id` (crew-only).
- `crew_save_demo(p_token, p_id, p_data)`. Use `create or replace` and keep the body from 0007. When `p_data ? 'project_id'`:
  - `nullif(p_data->>'project_id','')` is null: store null.
  - Otherwise it must exist in `public.project_crew` with `crew_id = v_crew`. If not, `private.fail('forbidden','That portfolio entry isn''t yours.')`.
  - An absent key keeps the current value.
- New `crew_link_demo(p_token text, p_id text, p_project_id text) returns jsonb`:
  - session check;
  - the demo must be the caller's and not revoked (`forbidden 'That demo isn''t yours.'` / `invalid 'This demo was revoked. Make a new one.'`);
  - same project check as above. Null detaches;
  - sets `updated_at = now()` and returns `{ok, demo: private.demo_json(id)}`.
- Grants: copy 0007's pattern. `revoke all … from public`, then `grant execute … to anon, authenticated` for `crew_link_demo(text,text,text)`.
- Clients don't see `project_id`:
  ```sql
  revoke select on public.demos from anon, authenticated;
  grant select (id, crew_id, title, note, path, created_at, updated_at, expires_at, revoked_at) on public.demos to authenticated;
  ```
  Header comment: `client.html` selects `id,title,note,updated_at`, `demo.html` selects `title,path`, and the storage policy reads `path`. All of these stay granted.

- [ ] **Step 1: Write the failing tests.** Use `freshDb`, `crewToken`, `rpc`, `as` and `upload` from `db.js`. Create projects through `crew_save_project` (Ana's `pa`, Ben's `pb`).
  ```js
  test('new demo can be linked to own project', /* save {title,path,project_id:pa} -> demo.project_id === pa */);
  test('link to a project you are not on is refused', /* ana save/link with pb -> {ok:false,error:'forbidden'} */);
  test('absent project_id keeps the link', /* save again without the key -> project_id still pa */);
  test('crew_link_demo attaches and detaches', /* link pa -> pa; link null -> null */);
  test('cannot link another crew member\'s demo', /* ben links ana's demo -> forbidden */);
  test('deleting the project clears the link', /* crew_delete_project pa -> demo.project_id null */);
  test('client cannot select project_id', async () => {
    await as(db, 'authenticated', 'client@x.com', async () => {
      await assert.rejects(db.query('select project_id from public.demos'), /permission denied/);
      assert.equal((await db.query('select id,title,note,updated_at from public.demos')).rows.length, 1);
      assert.equal((await db.query('select title,path from public.demos')).rows.length, 1);
    });
  });
  ```
- [ ] **Step 2:** Run `cd $SITE/tests && node --test sql/demo-project-link.test.js`. Expected: FAIL.
- [ ] **Step 3: Write** `0009_demo_project_link.sql`.
- [ ] **Step 4:** Run `cd $SITE/tests && npm test`. Expected: all pass, including `sql/migrations.test.js` and the Part 1 client tests.
- [ ] **Step 5: Commit** with message `0009: link demos to portfolio entries (crew-only)`. Do not apply it live.

### Task C1: `creatorsphere.mjs`: catalog, item saves, images

**Files:**
- Modify: `workbench/creatorsphere.mjs`
- Modify: `workbench/tests/fake-supabase.mjs`. Add the RPCs `crew_upload_ticket` (`{ok,path:p_kind+'/'+'b'.repeat(24)+'.jpg'}`), `crew_unshare_demo`, `crew_revoke_demo` and `crew_link_demo`, with 0007 and 0009 shapes. Add `GET /rest/v1/product_categories` and `/rest/v1/services`. Add `POST /storage/v1/object/media/<path>`. Demos rows carry `project_id`, and `crew_save_demo` honours a `project_id` key.
- Create: `workbench/tests/creatorsphere-items.test.mjs`

**Interfaces:**
- `export async function catalog(): Promise<{products, projects, demos, categories, services, crew}>`:
  - runs `crew_my_products`, `crew_my_projects`, `crew_list_demos`, `product_categories?select=id,label&order=sort.asc`, `services?select=id,name&order=sort.asc` and `listCrew()` in parallel;
  - each product or project has its `custom_html` replaced by `has_page: boolean`;
  - revoked demos are dropped.
- `export const FIELDS = { product: ["name","cat","price_amount","price_from","digital","blurb","description","specs","images","makers"], project: ["title","client","year","blurb","image","services","crew"] }`
- `export async function saveItem(kind, id: string|null, data: object, publish?: boolean): Promise<object>`:
  - picks only `FIELDS[kind]` from `data`;
  - for an existing `id`, finds the row in the list RPC (404 `That listing isn't yours to edit.` / `That project isn't yours to edit.`), sends `{...rowWithoutCustomHtml, ...picked}`, and sets `p_publish` to `publish ?? row.published`;
  - for a new item, sends `picked` with `p_publish: !!publish`;
  - never sends the `custom_html` key, and returns the saved row.
- `export async function clearPage(kind, id)`: resends the full row with `custom_html: ""` and the current `published`. Setting a page reuses `publish()`.
- `export async function uploadImage(kind: "product"|"project", jpg: Buffer): Promise<string>`:
  - needs the JPEG magic `FF D8 FF` (else 400 `Use a JPEG photo.`) and ≤ 10485760 bytes (else 400 `Photos are 10 MB max.`);
  - gets a ticket `{p_kind: kind, p_ext: "jpg"}`, then `POST /storage/v1/object/media/<path>` with `content-type: image/jpeg` and `x-upsert: false`;
  - returns `${BASE}/storage/v1/object/public/media/${path}`;
  - `// shortcut: JPEG only, no crop (the portal crops); add other types if crew ask.`

- [ ] **Step 1: Write the failing tests.**
  ```js
  test('saveItem keeps custom page and published', async () => {
    fake.state.products = [{ id:'p1', name:'Riser', cat:'print', price_amount:24, price_from:false, digital:false, blurb:'b', description:'', specs:[], images:[], published:true, makers:[CREW_ID], custom_html:'<b data-cs="price">' }];
    await cs.saveItem('product', 'p1', { name:'Riser 2', custom_html:'x', published:false });
    const b = fake.calls.find((c) => c.path.endsWith('crew_save_product')).body;
    assert.equal(b.p_publish, true); assert.equal('custom_html' in b.p_data, false); assert.equal(b.p_data.name, 'Riser 2');
  });
  test('saveItem with publish:false unpublishes', /* p_publish false */);
  test('new project saves as a draft by default', /* id null -> p_id null, p_publish false, only FIELDS.project keys */);
  test('unknown id is refused before saving', /* 404, no crew_save_product call */);
  test('clearPage sends empty custom_html and keeps published', /* p_data.custom_html === '' */);
  test('catalog hides custom_html and revoked demos', /* has_page true, no custom_html key, revoked dropped, categories & services present */);
  test('uploadImage refuses non-JPEG before any call', /* Buffer.from('GIF89a') -> 400, fake.calls empty */);
  test('uploadImage returns the public media URL', /* starts with fake.url + '/storage/v1/object/public/media/product/' */);
  ```
- [ ] **Step 2:** Run `cd $WB && node --test tests/creatorsphere-items.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `cd $WB && node --test tests/*.test.mjs`. Expected: all pass.
- [ ] **Step 5: Commit** with message `workbench: CreatorSphere catalog, item saves, photo upload`.

### Task C2: `creatorsphere.mjs`: demo actions and linked demos

**Files:** `workbench/creatorsphere.mjs`, `workbench/tests/creatorsphere-items.test.mjs`

**Interfaces:**
- `export async function demoAction(action: "share"|"unshare"|"revoke"|"link", id: string, arg?: string|null): Promise<object>`. It maps to `crew_share_demo{p_id,p_email}`, `crew_unshare_demo{p_id,p_email}`, `crew_revoke_demo{p_id}` and `crew_link_demo{p_id,p_project_id}`. Any other action is 400 `Unknown demo action.` It returns `demo`.
- `publish(html, {kind:"demo", id:null, title, emails, project_id})`. For a new demo, `p_data` gets `project_id` only when the target has that key. An existing demo never sends it (so the link is kept).

- [ ] **Step 1: Write the failing tests.**
  ```js
  test('new demo can be published linked to a project', /* target.project_id 'pr1' -> crew_save_demo p_data.project_id 'pr1' */);
  test('republishing an existing demo keeps its link', /* existing id -> 'project_id' in p_data === false */);
  test('demoAction link and unlink', /* link 'pr1' then null -> calls crew_link_demo with p_project_id 'pr1' then null */);
  test('demoAction rejects unknown actions', /* 'delete' -> 400, no call */);
  ```
- [ ] **Step 2: Run them. Expected: FAIL. Implement. Run all tests. Expected: pass.**
- [ ] **Step 3: Commit** with message `workbench: demo share/unshare/revoke/link`.

### Task C3: Server routes

**Files:** `workbench/server.mjs`, in `csRoutes`. Add the `readRaw(req, max)` helper next to `readBody`: it collects Buffers, and over `max` it rejects 413 `Body too large`.

Routes. `sub` is the segment after `/api/creatorsphere/`, and query params come from `url.searchParams`, so pass `url` into `csRoutes`.

| Method | Route | Body / query | Calls |
|---|---|---|---|
| GET | `catalog` | none | `cs.catalog()` |
| POST | `save` | JSON `{kind, id, data, publish?}`; kind ∈ product/project | `cs.saveItem` |
| POST | `page` | raw ≤ 204800, `?kind&id` | `cs.publish(buf,{kind,id})` |
| DELETE | `page` | `?kind&id` | `cs.clearPage` |
| POST | `image` | raw ≤ 10485760, `?kind` | `cs.uploadImage` → `{url}` |
| POST | `demo` | JSON `{action, id, arg}` | `cs.demoAction` |
| POST | `demo-upload` | raw ≤ 10485760, `?title&emails&project_id` | `cs.publish(buf,{kind:"demo",id:null,title,emails:emails.split(","),...(project_id?{project_id}:{})})` |

- [ ] **Step 1: Implement.**
- [ ] **Step 2: Smoke test against the fake.**
  - Start the fake (`node -e "import('./tests/fake-supabase.mjs').then(async m=>{const f=await m.startFake();console.log(f.url)})"`).
  - Start `CREATORSPHERE_URL=<url> HOME=$(mktemp -d) PORT=4791 node server.mjs`. Connect as crew `Ana`, PIN `123456`: `curl -X PUT -d '{"crewId":"<CREW_ID>","pin":"123456"}' localhost:4791/api/creatorsphere`.
  - Run `curl localhost:4791/api/creatorsphere/catalog`. Expected keys: `products,projects,demos,categories,services,crew`.
  - Run `curl --data-binary @/dev/null 'localhost:4791/api/creatorsphere/image?kind=product'`. Expected: `{"error":"Use a JPEG photo."}`.
- [ ] **Step 3: Run the workbench suite. Commit** with message `workbench: CreatorSphere catalog, save, page, image and demo routes`.

### Task C4: Products view

**Files:** `workbench/public/app.js`, `workbench/public/style.css`, `workbench/tests/screens/shoot.mjs` (add the panels `products` and `product-edit`).

**Interfaces:**
- Routes:
  - `route()` adds `#/products` → `{view:"products"}` and `#/demos` → `{view:"demos"}`.
  - `render()` dispatches the non-project views through `{home: viewHome, settings: viewSettings, products: viewProducts, demos: viewDemos}`.
  - `renderProjectRail` adds two `.nav` links after "All projects": `▤ Products` and `▶ Demos`.
- `viewProducts(main)`:
  - Not connected: `Connect CreatorSphere in Settings first.` plus a link.
  - Otherwise there are two sections, `Listings` and `Portfolio`, each with a `+ new` button. One card per item shows its name or title, `live`/`draft`, `custom page`/`default page`, and, for portfolio entries, the count of linked demos (`demos.filter(d => d.project_id === id)`).
- `openItemEditor(kind, row|null)` is a `<dialog>` form.
  - Listing fields: name, price (`price_amount`, plus a `from` checkbox), category `<select>` from `categories`, `digital` checkbox, blurb, description, specs (label/value rows, add/remove), photos (thumbs with remove, and `+ photo` → file input `accept=".jpg,.jpeg,image/jpeg"` → `POST image`), makers (checkboxes from `crew`).
  - Portfolio fields: title, client, year, blurb, photo (single), services (checkboxes), crew.
  - Buttons: `save`, `publish`/`unpublish` (save with `publish` true/false), custom page `set from file…` (`.html` file input → `POST page`) and `clear` (asks `confirm` first → `DELETE page`).
  - Portfolio entries also list their linked demos by title, linking to `#/demos`.
  - Errors show in an `.err` line inside the dialog.
- Hint under the custom page row: `Designing a custom page? Start a project from the Product listing or Portfolio template.`

- [ ] **Step 1: Implement.**
- [ ] **Step 2:** Run `node tests/screens/shoot.mjs c4 --only products,product-edit`. In the fake, as Ana: create a listing, add a photo (`tests/screens/fixture.jpg`, a 1×1 JPEG the script writes), publish it, and set and clear its page. Check that each step shows in the list.
- [ ] **Step 3: Run the workbench suite. Commit** with message `workbench: Products view (listings and portfolio)`.

### Task C5: Demos view and the portal note

**Files:** `workbench/public/app.js`, `workbench/tests/screens/shoot.mjs` (add the panel `demos`), `site/index.html`, `site/tests/browser/portal-custom.test.js`.

**Interfaces:**
- `viewDemos(main)`. One card per demo shows:
  - title, `updated_at`, expiry, linked entry (`for <project title>` or `standalone`);
  - shares as chips with `×` (unshare), an email input plus `share`;
  - the last views (`views[]`: email and time);
  - a `link to…` `<select>` (`standalone` plus the crew's portfolio entries) → `demoAction("link")`;
  - `revoke`, which asks `confirm('Revoke "<title>"? Clients lose access and this can\'t be undone.')` first.
  - Top: `+ new demo`, which takes an `.html` file input, a title and an optional entry → `POST demo-upload`.
- Site portal: under both `Custom page · optional…` labels in `site/index.html`, add a mute line: `Designing a custom page? Use Workbench.` Paste and upload stay as they are.

- [ ] **Step 1: Write the failing browser test** in `site/tests/browser/portal-custom.test.js`: `test('custom page field points to Workbench', …)`. Open the listing editor the way the existing tests do, and assert the text `Designing a custom page? Use Workbench.` is visible.
- [ ] **Step 2: Run it. Expected: FAIL. Add the line. Run `cd $SITE/tests && npm test`. Expected: all pass.**
- [ ] **Step 3: Implement** `viewDemos`. Then run `node tests/screens/shoot.mjs c5 --only demos`, and check share, unshare, link, unlink and revoke against the fake.
- [ ] **Step 4: Run both suites. Commit** with message `Demos view in workbench; portal points custom pages to Workbench`. **4b+4c done.**

---

## 4d. Templates

### Task D1: Templates and the contract copy

**Files:**
- Modify: `workbench/templates.mjs`
- Modify: `workbench/creatorsphere.mjs`
- Create: `workbench/tests/templates.test.mjs`

**Interfaces:**
- Each template gets `group: "start" | "more"`. `/api/templates` returns `{id, label, group}`. The order of `start` is:
  1. `cs-listing`: "Product listing page", new;
  2. `cs-portfolio`: "Portfolio page", new;
  3. `static-site`: label "Website (HTML/CSS/JS)";
  4. `expo-app`: label "React Native app (Expo)".

  Every other template is `more`.
- `cs-listing` files:
  - `index.html`: a starter that meets the contract. It has an element with `data-cs="price"` and a `<button data-cs="add-to-cart" data-qty="1">`, reads `window.CreatorSphere.product.name`, and is under 4 KB. It uses no fetch and no external scripts (custom pages get `connect-src 'none'`).
  - `CLAUDE.md`: `claudeMd(...)` text that says the page must follow `CONTRACT.md` in this folder, that it is published to listing `{{csId}}` from workbench, and that it must stay one self-contained HTML file under 200 KB.
  - `.workbench.json`: `{"creatorsphere":{"kind":"product","id":"{{csId}}"}}`.
  - `.gitignore`.
- `cs-portfolio`: the same, with kind `project`, a project-page starter (title, client, year, blurb; no required markers), and `CLAUDE.md` saying portfolio page.
- `export function renderTemplate(id: string, vars: {name: string, csId?: string}): Record<string,string>`. It replaces `{{name}}` and `{{csId}}`. Unknown id: 400 `Unknown template`. A `cs-*` template without `csId`: 400 `Pick the CreatorSphere item to link.`.
- `export async function syncContract(dir: string, siteDir: string): Promise<"created"|"updated"|"same"|"skipped">`, in `creatorsphere.mjs`:
  - `"skipped"` when `.workbench.json` has no `creatorsphere`, or when `readContract(siteDir)` fails. It never throws.
  - Otherwise it writes `CONTRACT.md` when it is missing or different.

- [ ] **Step 1: Write the failing tests.**
  ```js
  test('start row is listing, portfolio, website, RN app', /* Object.entries(templates).filter(g==='start').map(id) deepEqual ['cs-listing','cs-portfolio','static-site','expo-app'] */);
  test('listing starter meets the contract markers', /* renderTemplate('cs-listing',{name:'x',csId:'p1'})['index.html'] matches data-cs="price" and data-cs="add-to-cart", byteLength < 204800 */);
  test('listing link is stored in .workbench.json', /* JSON.parse(files['.workbench.json']).creatorsphere deepEqual {kind:'product',id:'p1'} */);
  test('cs template needs an item', /* renderTemplate('cs-portfolio',{name:'x'}) throws /Pick the CreatorSphere item/ */);
  test('syncContract creates, keeps and refreshes CONTRACT.md', /* tmp site/docs/custom-page-contract.md 'v1' -> created; again -> same; change to 'v2' -> updated and CONTRACT.md === 'v2' */);
  test('syncContract skips unlinked projects and missing sites', /* no .workbench.json -> skipped; linked but siteDir '/nope' -> skipped */);
  ```
- [ ] **Step 2: Run them. Expected: FAIL. Implement. Run `cd $WB && node --test tests/*.test.mjs`. Expected: all pass.**
- [ ] **Step 3: Commit** with message `workbench: CreatorSphere templates and CONTRACT.md sync`.

### Task D2: Create a linked project, and refresh the contract on open

**Files:** `workbench/server.mjs` (`createProject`, `overview`, `/api/templates`), `workbench/public/app.js` (`openNewDialog`).

**Interfaces:**
- `createProject({name, template, creatorsphere})`:
  - `creatorsphere` is `{kind, id}` or `{kind, draft: true}`. `kind` must equal the template's kind (400 `That template links a <listing|portfolio entry>.`).
  - Draft: `cs.saveItem(kind, null, kind === "product" ? {name} : {title: name}, false)` gives the id.
  - Existing id: it must be in `cs.catalog()` (404 `That item isn't yours.`).
  - Then `renderTemplate`, write the files, `cs.syncContract(dir, siteDir)`, and the initial commit (it includes `CONTRACT.md`).
- `overview(name)` calls `await cs.syncContract(dir, siteDir)` first. This is "each time workbench opens a project". It adds `contract: <result>` to the response.
- `GET /projects/:p/links` already returns the whole `.workbench.json`, so `creatorsphere` reaches the UI with no change. `writeWb`'s allow-list stays as it is, so PUT cannot change the link.
- `openNewDialog`:
  - The grid shows the `start` templates as a first row of four. A `More templates` disclosure (`<details>`) holds the rest.
  - Picking `cs-*` reveals `Link to` with `<select>` options `New draft listing` / `New draft portfolio entry` plus the crew's items of that kind from `/creatorsphere/catalog`.
  - Not connected: the select is replaced by `Connect CreatorSphere in Settings first.` and Create is disabled.

- [ ] **Step 1: Implement.**
- [ ] **Step 2: Check against the fake** (server on 4791 as in Task C3). Create `cs-listing` "draft". Then check:
  - `fake.calls` has `crew_save_product` with `p_publish:false`;
  - `~/…/projects/<name>/.workbench.json` has the new id;
  - `CONTRACT.md` equals `site/docs/custom-page-contract.md`.
  Then append a line to a temp copy of the site contract, point the site folder at it, open the project, and confirm `CONTRACT.md` was refreshed.
- [ ] **Step 3: Run the workbench suite. Commit** with message `workbench: new linked listing/portfolio projects; contract refresh on open`.

### Task D3: Shop-frame preview and fixed publish target

**Files:** `workbench/server.mjs` (route `GET /cs/demo-frame.js`), new `workbench/public/cs-frame.html` and `workbench/public/cs-frame.js`, `workbench/public/app.js` (`previewPane`, `openPublish`), `workbench/tests/screens/shoot.mjs` (panel and assert `cs-frame`).

**Interfaces:**
- `GET /cs/demo-frame.js` serves `<siteDir>/demo-frame.js` (`content-type: text/javascript`, `no-store`), or 404 `{error:"Can't find demo-frame.js in <siteDir>. Set the CreatorSphere site folder in Settings."}`.
- `cs-frame.html?p=<project>&f=<file>&kind=<product|project>&id=<id>` loads `/cs/demo-frame.js`, then `cs-frame.js`, which:
  1. fetches `/s/<p>/<f>` as text, and the item from `/api/creatorsphere/catalog`. If not connected, it uses a placeholder `{id, name:"Sample listing", price:"£24", amount:24}`;
  2. builds `ctx = {kind, data, rev: 1, tok: crypto.randomUUID()}`, with `data` shaped as `site/index.html` builds it for that kind (search `CSDemo.page(` there);
  3. renders `<iframe sandbox=CSDemo.PAGE_SANDBOX data-cs-page="<kind>:<id>" srcdoc=CSDemo.page(html, ctx)>`;
  4. accepts messages only when `CSDemo.frameOf(e.source)` is that frame and `e.data.cs === 1 && e.data.tok === ctx.tok`. `height` sets the height through `CSDemo.frameHeight`. `ready` sets the status line:
     - products: `Contract OK: price ✓ add-to-cart ✓`, or `Contract: missing <price|add-to-cart>` in `.err`;
     - projects: `Contract OK`;
  5. shows `Contract: page didn't load (no ready message)` if no `ready` arrives within 3 s;
  6. for products, draws a static native bar under the frame (`<price> · ADD TO CART`), as the shop does.
- `previewPane(proj)`: when `links.creatorsphere` is set, add a `shop frame` toggle next to the device buttons (on by default). It loads `cs-frame.html?p=…&f=index.html&kind&id` in the same device frames.
- `openPublish(proj, app, file)`: when `links.creatorsphere` is set, the target `<select>` holds only `New demo` (linked to the entry when kind is `project`), `Demos`, and the one linked page: `This listing page` or `This portfolio page`. Other listings and projects are not offered.

- [ ] **Step 1: Implement.**
- [ ] **Step 2: Proving check.** `node tests/screens/shoot.mjs d3 --only cs-frame --assert`. The script creates a `cs-listing` project linked to a fake product and opens the Preview, and asserts the status text is `Contract OK: price ✓ add-to-cart ✓`. Then it strips the price marker from `index.html` and asserts `Contract: missing price`.
- [ ] **Step 3: Run both suites. Commit** with message `workbench: shop-frame preview with live contract check; linked publish target`. **4d done.**

---

## 4e. Design loop

### Task E0: Spike: can `claude -p` create and update a Claude Design artifact? (no product code)

Already known (claude 2.1.329, `claude --help`):
- `--max-budget-usd <amount>` (print only);
- `--permission-mode` (choices: acceptEdits, auto, bypassPermissions, manual, dontAsk, plan);
- `--permission-prompts none` (anything that would prompt is denied);
- `--tools`, `--allowedTools`, `--disallowedTools`, `--strict-mcp-config`;
- `--restricted` (removes code-running tools, confines file tools to the working dirs, refuses bypassPermissions);
- `--no-session-persistence`.

The Artifact tool's create flow: `action:"quickstart"` with `intent:"design"`, then `publish` with the returned `type_url` and a `title` and no files. The result gives the artifact `url` and the type's fill instructions. The fill is a publish of Claude's own files to that `url`, written locally first, so the run needs `Write`. Update flow: `action:"read"` on the `url`, then `publish` with `url`.

Run everything in a fresh scratch dir: `mkdir -p $SCRATCH/spike && cd $SCRATCH/spike`. Send prompts on stdin. Use `--output-format json`, and record `total_cost_usd`, `permission_denials`, `num_turns` and `result` from each run in `$SCRATCH/spike/log.md`. **Every run uses `--max-budget-usd 1`. Stop the spike once the summed `total_cost_usd` reaches $4.**

Candidate args. Try in order, and keep the first that passes S1–S3:
- **a:** `--output-format json --no-session-persistence --max-turns 40 --max-budget-usd 1 --permission-mode acceptEdits --permission-prompts none --strict-mcp-config --restricted --tools Artifact,Read,Write,Edit --allowedTools Artifact,Read,Write,Edit --disallowedTools ArtifactComments,ArtifactData`
- **b:** a without `--restricted`
- **c:** b plus `Skill` in `--tools` and `--allowedTools`. Try it only if a denial or the result names a skill the type asked for.

Steps:
- [ ] **S1 create.** Prompt: `Use your Artifact tool. Call action "quickstart" with intent "design". Then create one new artifact from the Design type it names (publish with that type_url and title "wb-spike-<yyyymmdd-hhmm>"), and fill it with one board named Home.html whose page shows a large red heading "SPIKE A". Do not touch any other artifact. Never delete or pin. Reply with exactly one line: ARTIFACT_URL: <the new artifact's url>, or DESIGN_FAILED: <reason>.` Pass when the result has an `ARTIFACT_URL:` that matches the URL regex, and `permission_denials` is empty.
- [ ] **S2 pull.** Import that URL with the current product code: `cd $WB && node -e "import('./creatorsphere.mjs').then(async cs=>console.log(await cs.importArtifact({bin:'claude',shell:false,cwd:'$SCRATCH/spike',url:'<url>',repo:'$SITE'})))"`. Pass when `design/home.html` contains `SPIKE A`.
- [ ] **S3 update.** Prompt: `Use your Artifact tool on exactly this artifact and no other: <url>. Read it, change the heading text "SPIKE A" to "SPIKE B", and publish the change to that same url. Never create, delete or pin anything. Reply with exactly one line: ARTIFACT_URL: <url> or DESIGN_FAILED: <reason>.` Re-run S2 into a new cwd. Pass when the output contains `SPIKE B`, and the reported URL equals `<url>`.
- [ ] **S4 incremental data.** Prompt with `IMPORT_ARGS`: `Use your Artifact tool with action "list", scope "files", url <url>. Reply with the raw listing.` Record whether each file has a sha256, size or version field. Task E2 uses this.
- [ ] **S5 read-only check of IMPORT_ARGS.** Run the S3 prompt (heading → "SPIKE C") with `IMPORT_ARGS` instead of the candidate. Record whether it published: re-pull and look for `SPIKE C`. A publish here is a finding to report, not a failure. IMPORT_ARGS does not change in this plan.
- [ ] **S6 cleanup.** Ask the owner to delete the `wb-spike-…` artifact at claude.ai. Artifact delete needs the person's confirmation.
- [ ] **Verdict.** One of `WORKS (variant x)`, `NO-DESIGN-TYPE` (quickstart offers no Design type: retry S1 with intent `"other"`, and if that works record `WORKS-PAGE (variant x)`), `DENIED (<tool>)` or `OVER-BUDGET`. Record the verdict, the variant's exact argv, and the S4 and S5 findings in Task E1's commit message and in the comment above `DESIGN_ARGS`.
  - `DENIED` or `OVER-BUDGET`: Tasks E1–E4 ship pull, preview and approve with a pasted link only, and "Describe" and "Request changes" show `Ask Claude Design at claude.ai, then paste the link here.`

### Task E1: `design-loop.mjs`: create and update runs

**Files:**
- Create: `workbench/design-loop.mjs`
- Modify: `workbench/creatorsphere.mjs`. Export `claudePass`, adding a parameter `args` (default `IMPORT_ARGS`) so both callers share it.
- Modify: `workbench/tests/fake-claude.mjs`. Add modes:
  - `design-ok`: result `ARTIFACT_URL: https://claude.ai/artifact/abc`;
  - `design-other`: `…/artifact/zzz`;
  - `design-none`: `I made something nice`;
  - `design-fail`: `DESIGN_FAILED: no Design type`.
  
  It always writes its argv as JSON to `process.env.FAKE_ARGV_OUT` when that is set.
- Create: `workbench/tests/design-loop.test.mjs`

**Interfaces:**
- `export const DESIGN_ARGS: string[]`: the spike's argv without `-p`. Default: variant a. The comment above it records the verdict and the S4 and S5 findings.
- `export function designPrompt(o: {mode:"create", title, brief, contract?} | {mode:"update", url, change, contract?}): string`:
  - Create: the S1 wording with `brief` instead of the SPIKE text. With `contract`, prepend it plus `The board must follow this CreatorSphere page contract.`
  - Update: the S3 wording with `url` and `change`.
- `export async function runDesign({bin, shell, projectDir, prompt, expectUrl, timeoutMs = 600000}): Promise<{url: string, cost: number}>`:
  - cwd is a fresh `mkdtemp(path.join(projectDir, ".workbench-design-"))`, removed in `finally`. Runs `claudePass({..., args: DESIGN_ARGS}, prompt)`.
  - Takes the last `ARTIFACT_URL: (\S+)` line and validates it with `artifactUrl`.
  - Errors (all 422):
    - none found: `Claude didn't make the design (<reason>).` (reason: the `DESIGN_FAILED` text, a denial, `timed out`, or `no link in the reply`);
    - `expectUrl` set and the URL differs: `Claude reported a different artifact (<url>) instead of <expectUrl>. Nothing was pulled. Check claude.ai.`
  - `cost` is `total_cost_usd` (0 if absent).

- [ ] **Step 1: Write the failing tests.**
  ```js
  test('DESIGN_ARGS carries a budget cap and no bypass', /* includes '--max-budget-usd'; no 'bypassPermissions', no '--dangerously-skip-permissions'; includes '--permission-prompts','none' */);
  test('IMPORT_ARGS still allows only the Artifact tool', /* IMPORT_ARGS[IMPORT_ARGS.indexOf('--tools')+1] === 'Artifact' */);
  test('create returns the reported URL and uses DESIGN_ARGS', /* FAKE_CLAUDE=design-ok -> url .../abc; argv file deepEqual ['-p', ...DESIGN_ARGS] */);
  test('update that reports another URL is refused', /* design-other with expectUrl .../abc -> 422 /different artifact/ */);
  test('no link in the reply is an error', /* design-none -> 422 /no link in the reply/ */);
  test('scratch dir is removed', /* after any run, no .workbench-design-* left in projectDir */);
  test('update prompt names exactly one URL', /* designPrompt({mode:'update',url:u,change:'x'}) matches u once and contains 'no other' */);
  ```
- [ ] **Step 2: Run them. Expected: FAIL. Implement. Run `cd $WB && node --test tests/*.test.mjs`. Expected: all pass (the Part 3 import tests included).**
- [ ] **Step 3: Commit** with message `workbench: design create/update runs (spike: <verdict>)`.

### Task E2: Incremental pull with the header

**Files:** `workbench/creatorsphere.mjs` (`importArtifact`), `workbench/tests/creatorsphere-import.test.mjs`

**Interfaces:**
- `importArtifact({bin, shell, cwd, url, board, repo, file, force = false, cacheRoot = path.join(os.homedir(), "ClaudeWorkbench", "artifact-cache"), timeoutMs})`. Without `file`, behaviour is exactly as in f9dbb79, so the existing tests are unchanged.
- With `file` (`design/<name>.html`, which must match `^design/[a-z0-9][a-z0-9-]{0,60}\.html$`):
  - Cache: `<cacheRoot>/<sha256(url).slice(0,16)>/`, holding `state.json` = `{url, board, wrote: <sha256 of the last written file>, blobs: {<id>: <filename>}, files?: {<path>: <sha256>}}` and the blob files.
  - Overwrite guard: if `file` exists and its sha256 ≠ `state.wrote`, throw 409 `design/<name>.html was changed by hand. Pull again with "replace my edits" to overwrite it.`, unless `force`.
  - Reads: canvas and the board as now. Blob ids already in `state.blobs` are copied from the cache, and only the missing ids are read. If spike S4 found sha256 values, list the files first and skip the board read when its sha is unchanged and the cached board is present. Store the board file in the cache too.
  - Writes `file` with the header after the doctype, writes it in place (no `-2` suffix), and updates `state.json`.
  - Returns `{file, fetched: <number of blob ids read this time>}`.
- `export function withHeader(html: string, url: string): string`. Idempotent: an existing `Generated from` header is replaced.

- [ ] **Step 1: Write the failing tests.** Use `fake-claude ok` with a board that has two blob ids.
  ```js
  test('pull writes the header once, after the doctype', /* file starts '<!doctype html>\n<!-- Generated from <url>. Edit the artifact, not this file. -->'; withHeader(twice) has one header */);
  test('second pull reads no cached blobs', /* first fetched 2; second fetched 0; fake prompt log has no 'asset ids' line on 2nd run */);
  test('a hand-edited pulled file is not overwritten without force', /* edit file -> 409; force:true -> overwritten, header present */);
  test('pull without file keeps the old never-overwrite behaviour', /* existing test still passes; second import makes design/x-2.html */);
  ```
- [ ] **Step 2: Run them. Expected: FAIL. Implement. Run all tests. Expected: pass.**
- [ ] **Step 3: Commit** with message `workbench: incremental artifact pull with source header`.

### Task E3: Design routes and `.workbench.json` designs

**Files:** `workbench/server.mjs`

**Interfaces:**
- `async function setDesign(dir, {url, board, file})`. It upserts by `url` into `.workbench.json` `designs: [{url, board, file}]`, writing the file directly. `writeWb`'s PUT allow-list stays unchanged.
- Routes under `/api/creatorsphere/design/`, all JSON with `project`. The contract is passed when the project has `creatorsphere`, or when `for` is set.

| sub | body | does |
|---|---|---|
| `create` | `{project, brief, title?, for?}` | `runDesign(designPrompt({mode:"create",…}))`, then pull into `design/<slug>.html`, then `setDesign`; returns `{url, file, cost}` |
| `link` | `{project, url}` | `artifactUrl(url)`, pull, `setDesign`; returns `{file}` (or `{boards}` for a pick) |
| `change` | `{project, url, change}` | `url` must already be in `designs` (404 `That design isn't linked to this project.`); `runDesign(update, expectUrl:url)`, then pull with that entry's `file` |
| `pull` | `{project, url, force?}` | pull with that entry's `file` |
| `approve` | `{project, url}` | `git add <file> .workbench.json` and `git commit -m "Approve design <file> from <url>"` with the existing `git()` helper; returns `{commit}`. Nothing to commit: 409 `Nothing changed since the last approval.` |

- Each run's `cost` is appended to the status reply, for example `Done ($0.42).`
- [ ] **Step 1: Implement.**
- [ ] **Step 2: Check** with the fake CLI. Start the server with `CLAUDE_BIN=$WB/tests/fake-claude.mjs FAKE_CLAUDE=design-ok` (`server.mjs` reads `process.env.CLAUDE_BIN`). On the 4791 server, run create → change → pull → approve against a throwaway project. Check that `.workbench.json` has one `designs` entry and `git log -1` shows the approve commit.
- [ ] **Step 3: Run the workbench suite. Commit** with message `workbench: design create/link/change/pull/approve routes`.

### Task E4: Design tab UI

**Files:** `workbench/public/app.js` (`viewDesign`), `workbench/tests/screens/shoot.mjs` (panel `design-loop`).

**Interfaces.** Change `viewDesign` so its top card has two modes:
- **Describe:** the brief textarea, the `For:` select (kept; it is hidden when the project is linked), and `✦ design it` → `design/create`. Status: `Claude is making the design in your claude.ai account… this can take a few minutes.`
- **Paste a link:** an artifact URL input and `link` → `design/link`. The board picker reuses Part 3's `{boards}` handling.
- The existing "designs for this project" tab lists `designs[]` entries first. Each shows:
  - the file and the URL;
  - `pull` (on 409, show the message plus a `replace my edits` button → `force:true`);
  - `open in Claude Design` (`window.open(url, "claude-design", "popup,width=1100,height=900")`);
  - preview in device frames (phone, tablet, desktop, as `previewPane` does), or the shop frame from Task D3 when the project is linked;
  - `Request changes`: a textarea plus `send` → `design/change`, then re-preview;
  - `approve` → `design/approve`, then open `openPublish(proj, "", file)` (Task D3's fixed target when linked).
- Plain `design/*.html` files without an entry keep the current behaviour.
- Spike verdict `DENIED` or `OVER-BUDGET`: hide Describe and `Request changes`, and show the copy from Task E0.

- [ ] **Step 1: Implement.**
- [ ] **Step 2:** Run `node tests/screens/shoot.mjs e4 --only design-loop` (with fake-claude). Click through describe → change → approve. **Real check (owner present, real `claude`, verdict WORKS):** describe one listing page in a `cs-listing` project, request one change, approve, and publish to the fake or the linked listing. Report the summed cost.
- [ ] **Step 3: Run both suites, then take the final screenshots** with `node tests/screens/shoot.mjs final`, covering all panels, including `products`, `demos`, `cs-frame` and `design-loop`.
- [ ] **Step 4: Commit** with message `workbench: design loop in the Design tab`. **4e done.** Don't push. Report to the orchestrator that 0009 waits for the owner's OK to go live.
