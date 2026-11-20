# CreatorSphere

Layout:
- `site/`: the static site (`index.html`, `client.html`, `demo.html`, scripts, assets) and its tests in `site/tests/`.
- `workbench/`: Claude Workbench, the crew's local app (history kept via `git subtree`).
- `supabase/`: database migrations.
- `docs/superpowers/`: specs and plans.

Run the site: `python3 -m http.server 8765 --directory site`, then open http://localhost:8765.
Run workbench: `cd workbench && node server.mjs`.

Tests:
- site: `cd site/tests && npm test`
- workbench: `cd workbench && node --test tests/*.test.mjs`

Migrations are applied to live only with the owner's OK.
