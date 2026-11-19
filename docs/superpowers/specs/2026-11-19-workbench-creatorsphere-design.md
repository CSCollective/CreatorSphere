# Workbench → CreatorSphere: client demos, custom pages, publishing

Date: 2026-11-19 · Status: draft, awaiting owner approval

## Intent

The owner builds apps, sites, mock-ups and Claude Design artifacts in **workbench** (`~/Documents/GitHub/workbench`, a local Node app that drives the `claude` CLI). CreatorSphere (this repo: a static site plus Supabase) is where that work reaches people:

- **Clients** log in with an emailed one-time code and use interactive demos made for them. They never see claude.ai.
- **Shoppers** see listing and portfolio pages whose look a crew member fully controls with their own HTML/CSS/JS, while price and "Add to cart" keep working.
- **Crew members** each manage only their own listings, portfolio and demos.

Workbench gets one "Publish to CreatorSphere" action, so creating something and putting it in front of a client is a single step.

## Goals

1. Clients log in with an email OTP and see only the demos shared with their email.
2. Crew create, update, share, unshare and revoke their own demos (single-file HTML).
3. Listings get an optional custom page; checkout stays guaranteed by a contract.
4. Projects get a detail page, which can be fully custom.
5. Workbench publishes a local HTML file or a Claude Design artifact as a demo, listing page or project page.

## Non-goals (this round)

- Real payments. Checkout stays a mock (`placeOrder`, index.html:1414). The contract is shaped so Stripe can slot in later.
- Multi-file web builds, APK/IPA, video demos. Demos are single-file HTML only.
- In-portal AI generation. Workbench is the AI tool.
- Custom SMTP. The built-in Supabase email sender is used (rate-limited, a few per hour); Resend can be set later in the dashboard with no code changes.
- Building the client's real apps. Workbench already does that.
- Owner/admin roles. All crew are equal; each is scoped to their own content.

## Anti-goals (a failure even if it "works")

- Crew- or demo-supplied JS running on the main origin. It could read `sessionStorage['cs-crew-session']` (index.html:1096) or the client's Supabase session.
- A demo reachable without login, by guessing or leaking a public URL.
- A custom listing page able to set its own price or break the cart.
- A client seeing claude.ai branding or links in the demo flow.
- A crew member able to read or edit another crew member's demos.

## Constraints

- Static hosting (likely GitHub Pages, unconfirmed). No server rewrites, so use `demo.html#<id>` / `client.html`, not `/demo/<slug>`.
- Crew auth is custom: a PIN gives a 12h bearer token, and security-definer RPCs take `p_token` (0001_crew_portal.sql:98). Crew have no Supabase Auth user. Keep it that way.
- Clients use **Supabase Auth** email OTP (`sb.auth.signInWithOtp`, then `verifyOtp`). It is a separate identity from crew.
- Uploads use the existing ticket pattern (`private.upload_ticket_ok`, 0001:122; the issue/commit RPCs).
- No Supabase CLI, Docker or psql on this Mac.
- Existing bug to fix in part 2: the category check in 0005_listing_media.sql:48 omits `'service'`.

## Approaches considered

**Demos**
- A. External-link vault: the password reveals a URL hosted elsewhere. Rejected: the URL leaks, and Claude artifacts would show claude.ai.
- **B. Private Supabase bucket plus sandboxed iframe (chosen).** The HTML sits in a private bucket. The client downloads it through their authenticated session, and the page renders it in `<iframe sandbox="allow-scripts" srcdoc>`. No Edge Function. This sidesteps Supabase serving HTML as `text/plain`.
- C. B plus a service worker for multi-file builds. Deferred; it costs about 3x the code.

**Client access:** a per-demo link and password vs **an invite-only client account with email OTP (chosen by owner)**.

**Custom pages**
- **A. Sandboxed srcdoc iframe plus postMessage contract (chosen).**
- B. CSS-only theming. Rejected as too weak.
- C. A separate sandbox origin. Rejected as overkill for now.

**AI help:** in-portal Edge Function vs copy-paste prompt vs **workbench as the generator (owner's direction)**. The contract spec lives in one markdown file that workbench feeds to Claude.

**Testing DB:** PGlite (Postgres in Node) with stubbed `auth` and `storage` schemas for agent test loops (my call). Final verification on the live project only via Supabase MCP, and only after the owner approves each migration.

## Design

### Part 1: Client demos and OTP login (CreatorSphere)

Migration `0006_client_demos.sql`:
- `public.demos(id text pk, crew_id uuid → crew, title, note, path text, created_at, updated_at, expires_at null, revoked_at null)`
- `public.demo_shares(demo_id → demos on delete cascade, email citext, created_at, pk(demo_id,email))`
- `private.demo_views(demo_id, email, at, user_agent)`. No IP (UK GDPR).
- Private bucket `demos`: `text/html` only, 10 MB cap.
- Crew RPCs (token-checked, own rows only): `crew_list_demos`, `crew_save_demo(p_token, p_id, p_data)`, `crew_demo_upload_ticket` / commit (reusing the ticket pattern for bucket `demos`), `crew_share_demo(p_token, p_id, p_email)`, `crew_unshare_demo`, `crew_revoke_demo` (sets `revoked_at` and deletes the object).
- Client access, by RLS on `auth.jwt()->>'email'`:
  - `demos` select where shared with that email, not revoked, and not expired.
  - storage `select` on bucket `demos` uses the same check.
  - `client_log_view(p_demo_id)` records a view.
- **Invite-only:** a Supabase "Before User Created" auth hook (a Postgres function) rejects emails that are not in `demo_shares`. The login page also calls `signInWithOtp({ shouldCreateUser: true })`. The hook is the gate. The owner enables the hook in the dashboard (one step, documented in the migration header).

Front end:
- `client.html`: an email field sends the code, a 6-digit field verifies it, then the client sees a list of their demos and a log-out button. It uses the site's existing look and fonts.
- `demo.html#<id>`: requires a session, downloads the HTML, and renders it full-viewport in `sandbox="allow-scripts allow-forms allow-modals"`. **Never** `allow-same-origin`. A CSP meta is prepended to srcdoc. It allows inline scripts and styles plus cdnjs.cloudflare.com, cdn.jsdelivr.net, unpkg.com, fonts.googleapis.com and fonts.gstatic.com (the CDNs artifacts use), and sets `connect-src 'none'`. A thin top bar shows "CreatorSphere · <title> · Log out" and nothing about Claude.
- Crew portal (index.html): a "Demos" section beside listings and projects. It handles create, upload HTML, preview (same sandbox), share by email, unshare, revoke, and shows recent views.

### Part 2: Custom listing and portfolio pages (CreatorSphere)

Migration `0007_custom_pages.sql`:
- `custom_html text` (max 200 KB) on `products` and `projects`.
- `crew_save_product` and `crew_save_project` accept and validate it. Products require both `data-cs="add-to-cart"` and `data-cs="price"` markers.
- Fix the `'service'` category bug.

**Listing contract**
- The parent injects `window.CreatorSphere = { product:{…read-only fields…}, addToCart(qty), openCart(), onCartChange(fn) }` ahead of the crew code. Calls become `postMessage`.
- The parent checks `e.source`, and takes the price only from its own data. Nothing from the iframe is trusted.
- The native price and "Add to cart" bar always renders under the iframe, so checkout survives broken crew code.
- An iframe auto-height message caps the height.
- The CSP is the same as for demos, plus the Supabase media domain for images.

**Product page:** if `custom_html` is set, the iframe replaces the native hero and body. The breadcrumb, makers, related items and native CTA bar stay.

**Project detail page:** new. Clicking a "Previous work" card opens it. It shows a native template by default, or the full custom iframe if `custom_html` is set.

**Portal editor:**
- A "Custom page" field: paste or upload `.html`, with a live preview.
- Publish is blocked unless the preview handshake fires and the markers exist.
- A "Copy prompt" button copies `docs/custom-page-contract.md` plus the listing JSON, for use with any AI.

**Spec file:** `docs/custom-page-contract.md` is the single source of the contract. Workbench and the portal both use it.

### Part 3: Workbench "Publish to CreatorSphere" (workbench repo)

- **Settings:** a "CreatorSphere" link with crew name and PIN. It calls the `crew_login` RPC over REST with the publishable key. The token is held in memory only and re-login happens on expiry. The PIN is stored via `secrets.mjs` (Keychain).
- **Publish dialog**, reachable from the Design tab and from any `.html` in the project:
  - **Source:** a local HTML file (for example `design/*.html`), or a Claude Design artifact URL.
  - **Target:** new or existing demo (plus share emails), a listing's custom page, or a project's custom page.
  - **Flow:** upload ticket, then storage PUT, then commit or save RPC. The result shows the client link (`client.html`) or the product page.
- **Artifact import:** run `claude -p` asking it to read the artifact URL with its Artifact tool and save the raw HTML to `design/<name>.html`. If the CLI can't (the tool is unavailable in print mode, or the artifact is not owned), fall back to "download HTML from claude.ai and drop it in `design/`". The builder must verify which works.
- When the target is a listing or project, the contract spec is put into the workbench chat context, so Claude writes compliant pages.
- Work happens in a git worktree on branch `creatorsphere-publish`, leaving the owner's uncommitted changes untouched.

### Process (owner's direction)

The parts are built in order: 1, 2, 3. Each part runs:
1. A plan agent writes a task plan.
2. An implement agent builds it.
3. A test agent tests it: PGlite SQL tests for migrations and RLS, plus a headless browser check of the pages against the local server (`python -m http.server 8765`).
4. Failures loop back to the implement agent until the tests pass.

Then:
- **CreatorSphere:** commit to branch `client-demos-custom-pages`.
- **Workbench:** commit to `creatorsphere-publish` in its worktree.
- Nothing is pushed.
- Migrations are not applied to live without the owner's OK.

## Left to the builder

- Exact RPC signatures, error codes (`private.fail`) and column sizes within the limits above.
- PGlite test harness shape and stubs for `auth.jwt()` and `storage.objects`.
- Portal UI layout, following the existing listing and project editor patterns (index.html:1313-1372).
- Iframe height protocol details.

## Owner actions needed

- Enable the "Before User Created" auth hook and the email OTP template (6-digit code, not a magic link) in the Supabase dashboard.
- Approve each migration before it touches live.
- Optional: connect Supabase MCP for live verification.

## Builder-check resolutions (my calls unless marked)

- **Replace/delete demo files:** every upload gets a new random path. `crew_save_demo` swaps `demos.path`. Revoke sets `revoked_at` and nulls `path`. Supabase blocks SQL deletes on `storage.objects`, crew have no auth user, and the doc rules out an Edge Function. Old files stay in the bucket but are unreadable, because the storage select policy requires the path to be a live, shared, unrevoked `demos.path`. `shortcut: orphaned demo files are never removed; add a cleanup Edge Function or a dashboard purge when storage use matters.`
- **CSP placement:** inject the CSP `<meta>` and bridge script right after `<head>`. If there is no `<head>`, wrap the document in one. Never put anything before `<!doctype>`.
- **CSP sources:** allow `cdnjs.cloudflare.com`, `cdn.jsdelivr.net`, `unpkg.com`, `cdn.tailwindcss.com`, `code.jquery.com`, `fonts.googleapis.com` and `fonts.gstatic.com` for both demos and custom pages.
  - Demos: `connect-src https:`, so demos can call APIs. Demos are crew-authored for one client, and the sandbox already stops access to our session.
  - Custom listing and project pages: `connect-src 'none'`, because those are public pages.
  - `window.claude.*` artifact features are unsupported. The doc says so in the publish dialog.
- **Sandbox:** `allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox`, never `allow-same-origin`. The injected bridge installs an in-memory `localStorage`/`sessionStorage` shim, so demos that use storage don't crash.
- **Invite-only:** the hook gates first-time account creation. Content access is always gated by RLS on `demo_shares`, so an unshared returning client sees nothing. The hook needs `grant execute … to supabase_auth_admin` and `grant select on demo_shares to supabase_auth_admin`. Emails are compared with `lower()` on plain text, not citext.
- **Bucket check:** the `demos` insert policy checks `bucket_id = 'demos'` itself, plus the ticket.
- **Co-makers:** any crew listed as a maker on a product or project can edit its `custom_html`. This is the existing rule in `crew_save_product`. Demos have a single owner, `demos.crew_id`.
- **Workbench login:** the settings show a dropdown of crew names from the public `crew` table, plus a PIN field. The dropdown resolves the name to an id for `crew_login`.
- **Workbench Design-tab prompt:** when the publish target is a listing or project, use the contract-aware prompt from `docs/custom-page-contract.md`. Otherwise keep the existing prompt (`public/app.js:675`).
