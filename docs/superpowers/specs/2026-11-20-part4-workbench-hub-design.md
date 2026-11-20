# Part 4: Workbench as the CreatorSphere hub (monorepo, products, templates, design loop, restyle)

Date: 2026-11-20 · Status: draft, awaiting owner approval
Builds on: `2026-11-19-workbench-creatorsphere-design.md` (Parts 1–3).

## Intent

The owner develops everything in workbench, which runs locally on their Claude subscription. CreatorSphere is where crew work is shown and sold, and where clients see demos.

Workbench becomes the hub:
- manage your CreatorSphere listings, portfolio entries and client demos;
- start projects from templates;
- iterate on Claude Design artifacts with Claude until approved;
- publish the approved design to CreatorSphere.

Real client websites and apps are *not* published to CreatorSphere. They go to their own repo, Supabase project and hosting.

## Owner decisions (verbatim intent)

- **One repo:** the site goes into `site/`. Workbench goes into `workbench/`, with full git history kept. The old workbench repo becomes an archive.
- **Hosting:** the site is not hosted yet, so the move breaks nothing live. Deploy setup is out of scope.
- **Accounts:** one owner GitHub account has access to every repo. This is a hard rule the owner enforces for users. Each workbench project links to its own repo and Supabase project, all reachable through that account. CreatorSphere is a separate, global connection (crew login).
- **Product management:** a product (listing) or portfolio entry is created as a CreatorSphere instance. Optional templates then start workbench projects for it. Workbench integrates listings, portfolios and demos directly.
- **The crew portal keeps** the default listing and portfolio forms. Custom designs are steered to workbench.
- **Artifacts:** the claude.ai artifact is always the master copy. Local files are pulled copies.
- **Demos:** a demo can belong to a portfolio entry, or stand alone (early-stage client work). It can be attached later.
- **Look:** restyle workbench to look like CreatorSphere.

## Goals

1. **Monorepo:** `site/` (static site and its tests), `workbench/` (the app and its tests, history kept), and `supabase/` at the root. A short root README.
2. **Products view in workbench:**
   - list, create and edit the crew member's own listings and portfolio entries, in the default format: name, price, category, images, specs, makers, blurb;
   - publish and unpublish;
   - set or clear a custom page.
   This uses the existing crew RPCs and the image ticket upload.
3. **Demos view in workbench:**
   - list, create, share, unshare and revoke demos, and see views;
   - optionally link a demo to one of the crew's portfolio entries, or leave it unlinked;
   - attach or detach later.
   The portfolio entry shows its demos.
4. **Templates, the first row of "New project":**
   - **Product listing page:** a custom shop page with the contract built in. Linked to a CreatorSphere listing.
   - **Portfolio page:** a custom project page. Linked to a CreatorSphere portfolio entry.
   - **Website:** static HTML/CSS/JS.
   - **React Native app:** Expo.
   The existing templates stay under "More".
   Listing and portfolio projects store their link in `.workbench.json` as `creatorsphere: {kind, id}`. They preview inside the real shop frame (CSDemo, with the contract check live). Publish targets that item with no picker.
5. **Design loop (artifact = master):**
   1. In a project's Design tab, either describe a design or paste an artifact link.
      - Describe: Claude, via the `claude` CLI, creates a Claude Design artifact in the owner's claude.ai account.
      - The link is saved in `.workbench.json` as `designs: [{url, board, file}]`.
   2. **Pull:** the Part 3 import builds `design/<file>.html`. Pull is incremental: it compares the artifact's file sha256 list with the last pull and fetches only changed files.
   3. Preview the pulled file in device frames. "Open in Claude Design" opens the editor in a side window.
   4. **Request changes:** type the change. Claude updates the same artifact, and workbench re-pulls and previews.
   5. **Approve:** commit the pulled file. Then optionally Publish to CreatorSphere: a demo (linked or standalone), the linked listing page, or the linked portfolio page.
   - Pulled files carry a header comment: "Generated from <url>. Edit the artifact, not this file." Workbench never pushes local edits back.
6. **Crew portal:** the default forms are unchanged. The Custom page field gets a note: "Designing a custom page? Use Workbench." Paste and upload stay as a fallback.
7. **Restyle workbench** with CreatorSphere's visual language:
   - cream `#f4f3ef` and black `#0b0b0a`;
   - JetBrains Mono for labels and buttons, Archivo for body text, wide 900-weight headings;
   - hard offset shadows in yellow `oklch(0.8 0.17 95)`;
   - 2px black borders, uppercase mono buttons.
   Every panel keeps its layout and function.

## Non-goals

- Deploying or hosting the site.
- Real payments.
- Client-owned GitHub or Supabase accounts.
- Two-way artifact sync: local edits are never pushed back.
- Publishing real websites or apps to CreatorSphere.
- Multi-file web demos.

## Anti-goals

- Losing any of the owner's uncommitted workbench edits, or any git history.
- Workbench editing another crew member's items or demos.
- Local design files silently diverging from the artifact. The header plus the re-pull make the artifact authoritative.
- The site breaking because of the move: relative paths, the tests and the dev server must all still work.

## Design

### 4a. Monorepo move. Do this first; it is mechanical.

1. In `~/Documents/GitHub/workbench`, commit the owner's uncommitted edits (`android.mjs`, `public/app.js`, `server.mjs`) as "WIP from owner". Then merge `creatorsphere-publish` into the workbench default branch, resolving conflicts in the owner's favour where both changed the same lines and the intent conflicts. The tests must pass.
2. In CreatorSphere, on a new branch:
   - `git mv` the site files (`index.html`, `client.html`, `demo.html`, `*.js`, `assets/`, `*.dc.html`, `.thumbnail`, `.image-slots.state.json`) and `tests/` into `site/`;
   - then `git subtree add --prefix=workbench ../workbench <branch>`, which keeps history;
   - update `.claude/launch.json` (serve `site/`), the paths in the `tests/` kit, and workbench's default CreatorSphere path, which becomes `<repo>/site` when run from the monorepo.
3. Remove the `workbench-creatorsphere` worktree afterwards.

### 4b. Database: `0009_demo_project_link.sql`

- `demos.project_id text null references projects(id) on delete set null`.
- `crew_save_demo` accepts `project_id`: null, or a project where the caller is in `project_crew`.
- New `crew_link_demo(p_token, p_id, p_project_id)` attaches or detaches a demo.
- `crew_list_demos` returns `project_id`.
- Clients don't see `project_id`.

### 4c. Workbench Products and Demos views

These are new top-level views next to Projects, scoped to the connected crew member. All calls are server-side in `creatorsphere.mjs`, reusing Part 3's login and lockout guard.

### 4d. Templates

See goal 4. The listing and portfolio templates contain:
- `index.html`, a starter page that meets the contract;
- `CLAUDE.md`, which includes `site/docs/custom-page-contract.md` by reference;
- `.workbench.json` with `creatorsphere: {kind, id}`.

Creating one asks which item to link: pick an existing one, or create a draft.

### 4e. Design loop

See goal 5. **Spike first:** confirm that `claude -p` can create a Design-type artifact (Artifact quickstart with intent "design", or a type_url publish) and update it. Record the exact args.

The create and update runs need Artifact publish rights. Run them in a separate run, with a separate argument set from the read-only import. Only Artifact is allowed, and the prompt names the one URL being updated.

Pull, list and import use the `fetch` class and design create/update the `design` class, via `claudePass({ model })` and `spawnClaude`; `DESIGN_ARGS` must not name a model.

### 4f. Restyle

See goal 7. Make CSS-token changes in `workbench/public/` first, then fix any component that doesn't fit. Take before and after screenshots.

## Process

Same loop as before: a plan agent, then an implement agent, then a test agent, looping until PASS. Commit per sub-part on branch `monorepo-workbench-hub`. No push, and no live migration without the owner's OK.

Order:
1. 4a.
2. 4f (restyle), and 4b+4c (data and views). These two run in parallel only if they touch separate files; otherwise in sequence.
3. 4d.
4. 4e (spike first).

## Left to the builder

- Exact layout of the Products and Demos views, within the CreatorSphere style.
- The incremental pull cache format.
- How the template starter pages look.

## Builder-check resolutions (my calls)

- **Base branch:** Part 2 must reach PASS and be committed first. Branch `monorepo-workbench-hub` starts from `client-demos-custom-pages`, so `0009` follows `0008`.
- **Docs:** `docs/superpowers/` (specs and plans) stays at the repo root. `docs/custom-page-contract.md` moves to `site/docs/custom-page-contract.md`, because the site fetches it relative to the page (`index.html` Copy prompt).
- **Workbench finding the site:**
  - When workbench runs from the monorepo, it resolves the site as `<workbench dir>/../site`.
  - A saved `repo` setting that has no `support.js` but does have `site/support.js` is migrated to `<repo>/site` on load.
  - Settings shows the resolved path.
  - After 4a, the owner runs workbench from the monorepo's `workbench/`. The old checkout is archived.
- **Linked demos are visible only in workbench** (and the crew portal), never on public project pages. Clients never see `project_id`.
- **The contract in templates:** copy `custom-page-contract.md` into the project as `CONTRACT.md` when the project is created. Each time workbench opens a project, refresh that copy if the source has changed. The template's `CLAUDE.md` references `CONTRACT.md` locally. Design prompts keep injecting the live contract (Part 3).
- **Path fixes the move must cover:**
  - `site/tests/sql/db.js` points to `../../../supabase/migrations/`.
  - `unit/contract.test.js` points to `site/docs`.
  - `.gitignore` uses the unanchored `**/node_modules/`.
  - `.claude/launch.json` adds `--directory site` to `http.server`.
  - The full site suite and the workbench suite must pass after the move.
- **Verified by the reviewer:** in a scratch clone, committing the owner's WIP and merging `creatorsphere-publish` was clean, and 41/41 tests pass. `git subtree add` from the local path keeps history once the merge is on workbench `main`.

## Part 4g: model tiers (owner decision, 2026-11-20)

Workbench picks a model per job. A Settings "Models" card shows one default per job class. The owner can still override per chat and per agent.

- **Sonnet (default):** normal chat building, design create/update, SQL writing, project analysis, and any job not listed below.
- **Haiku:** anything that only fetches or performs a mechanical step: artifact pulls and listings, import, file/sha checks, commit messages, diagram explanations.
- **Opus:** complex planning only (architecture and multi-step plans, hard debugging, security review).

All internal `claude -p` runs (import, pull, design create/update, commit messages, SQL, analysis) get an explicit `--model` from this table, with no run left on the CLI default. Order: after 4d (templates), before 4e (design loop), so 4e uses it.
