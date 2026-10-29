# Claude Workbench

A local, browser-based workbench that drives your Claude subscription through the official `claude` CLI.

## Run it (Mac or Windows)
1. Install Node 20+ and Git. Install Claude Code: `npm i -g @anthropic-ai/claude-code`, then run `claude` once and log in.
2. In this folder: `node server.mjs`
3. Open http://localhost:4777

No packages to install, no login screen. It listens on 127.0.0.1 only. Projects live in `~/ClaudeWorkbench/projects`; folders you open stay where they are.

## Layout
Four floating panels (collapse to icons below ~1100px):
1. **Projects rail:** all projects with coloured initials, All projects, New / open folder, Settings. Collapsible.
2. **Apps rail:** apps inside the selected project (subfolders, `apps/*`, `packages/*` with a package.json / build.gradle / app.json / wrangler.toml / index.html; otherwise one chip for the root). Picking one scopes preview, architecture, emulator and chat to that folder (always confined inside the project).
3. **Chat + git:** branch, ahead/behind, Fetch / Pull / Push, and an "uncommitted changes, review & commit" bar that opens the Git view as a drawer. Multiple chats per app (new, rename, delete, history). Chat titles, session ids and transcripts are stored in `~/ClaudeWorkbench/chats.json` and `chats/`, never in the project. Mode and subagent pickers, plus "+ agent" (opens the agents/skills form, saved to `.claude/`).
4. **Workspace tabs:** Preview (device frames), Code (read-only tree and viewer; no dotfiles, node_modules or secret-looking files), Architecture, Design, Database, Emulator (Android projects only), Links.

## What works
- **Projects:** list, new from 7 templates, open any existing folder. Every screen after that is scoped to the chosen project.
- **Overview:** stack, structure, Claude analysis, create CLAUDE.md
- **Chat + live preview:** streams the CLI, resumable sessions, three permission modes, subagent picker; dev-server preview in phone/tablet/desktop frames (Expo Go address shown for Expo)
- **Emulator (Kotlin):** finds the Android SDK, boots virtual devices, Gradle build + install + launch, screen mirror with click-to-tap, back/home/recents/rotate, live logcat with filters, "fix with Claude" on crashes and failed builds
- **Design:** Claude writes HTML mock-ups into `design/` (sandboxed preview); paste a published embed link; side window for the Claude Design editor
- **Git:** stage, commit (Claude-written messages), push, pull, fetch, branches, switch, merge, conflict hand-off; GitHub card with open PR and build status; draft pull request written by Claude and created on GitHub
- **Diagrams:** folder tree, import graph (with circular-import detection), Expo route map, Android modules, database ERD, deployment map; export SVG/PNG, save as Mermaid in `docs/diagrams/`, explain with Claude
- **Database:** linked Supabase project, tables, rows (filter, sort, paging, CSV), structure, row-level-security rules, migrations, SQL runner, Claude writes SQL
- **Project links + Settings:** one GitHub, Supabase and Cloudflare account (tokens kept in the macOS Keychain, Windows DPAPI, or libsecret/0600 file); per-project repo / database / Cloudflare link
- **Agents and skills** per project (saved in `.claude/`)

## Production database guardrails
Reads use Supabase's read-only endpoint. Sensitive-looking columns (email, phone, token...) are hidden by default. Changes need an unlock (type the project name, 15 minutes), only INSERT/UPDATE/DELETE with a WHERE are allowed, each is previewed with EXPLAIN and confirmed, and DROP/TRUNCATE/ALTER/GRANT/CREATE are always blocked. Every statement is logged to `~/ClaudeWorkbench/audit.log`.

## Not included
Desktop-app packaging (Electron). iOS. A live Claude Design editor frame (claude.ai refuses to be framed).

## Safety
Host/Origin checks, confined paths, git run without a shell, designs served sandboxed, dotfiles never served, no bypass-permissions mode, tokens never written to project files.
