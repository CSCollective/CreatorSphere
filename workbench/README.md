# Claude Workbench

A local, browser-based workbench that drives your Claude subscription through the official `claude` CLI.

## Run it (Mac or Windows)
1. Install Node 20+ and Git. Install Claude Code: `npm i -g @anthropic-ai/claude-code`, then run `claude` once and log in.
2. In this folder: `node server.mjs` (from the CreatorSphere repo: `cd workbench && node server.mjs`)
3. Open http://localhost:4777

Tests: `node --test tests/*.test.mjs` (Node 22+; no packages).

No packages to install, no login screen. It listens on 127.0.0.1 only. Projects live in `~/ClaudeWorkbench/projects`; folders you open stay where they are.

## Layout
Four floating panels (collapse to icons below ~1100px):
1. **Projects rail:** all projects with coloured initials, All projects, New / open folder, Settings. Collapsible.
2. **Parts rail:** the parts of the selected project: apps found in subfolders (`apps/*`, `packages/*` with a package.json / build.gradle / app.json / wrangler.toml / index.html; otherwise one chip for the root) plus the parts you add with **+**: Product Listing, Portfolio Entry, Demo, Design/Theming, App, Website, or a Custom part you name. Each part has its own folder (`creatorsphere/<name>`, `apps/<name>`, `parts/<name>`); picking one scopes preview, architecture, emulator and chat to that folder (always confined inside the project). Parts are stored in `~/ClaudeWorkbench/items.json`, not in the project.
   - A Product Listing or Portfolio Entry part can link to one CreatorSphere row. **Publish custom page** sends the part's `index.html` as that row's custom page, replacing the default page; **Default page** goes back. **Design with Claude** only fills the chat box. The Preview tab shows the page in the shop frame.
   - **Remove…** on a part, and the bin at the bottom of the rail for a whole project, show a warning and need the name typed. They delete the linked CreatorSphere row (a demo is revoked), and for a project every part's row. Folders on your computer are never deleted. If CreatorSphere can't be reached, nothing is removed.
3. **Chat + git:** branch, ahead/behind, Fetch / Pull / Push, and an "uncommitted changes, review & commit" bar that opens the Git view as a drawer. Multiple chats per app (new, rename, delete, history). Chat titles, session ids and transcripts are stored in `~/ClaudeWorkbench/chats.json` and `chats/`, never in the project. Mode and subagent pickers, plus "+ agent" (opens the agents/skills form, saved to `.claude/`).
   - **Demo** parts publish their `index.html` as a client demo (**Publish demo**), standalone or tied to a portfolio entry; **Design/Theming** parts open the Design tab. **Design with Claude** only fills the chat box.
4. **Workspace tabs:** Preview (device frames), Code (read-only tree and viewer; no dotfiles, node_modules or secret-looking files), Architecture, Design, Database, Emulator (Android projects only), Links.

## What works
- **Projects:** list, new from 7 templates, open any existing folder. Every screen after that is scoped to the chosen project.
- **Overview:** stack, structure, Claude analysis, create CLAUDE.md
- **Attachments:** attach any file type to a chat with the 📎 button, by pasting (screenshots too) or by dropping files on the chat. Each uploads at once (100 MB max each) into `~/ClaudeWorkbench/uploads/<project>/`, outside your project, and its path goes into the message; Claude reads it with its own tools, so images, PDFs and text work best.
- **Chat + live preview:** streams the CLI, resumable sessions, three permission modes, subagent picker; dev-server preview in phone/tablet/desktop frames (Expo Go address shown for Expo)
- **Emulator (Kotlin):** finds the Android SDK, boots virtual devices, Gradle build + install + launch, screen mirror with click-to-tap, back/home/recents/rotate, live logcat with filters, "fix with Claude" on crashes and failed builds
- **Design:** Claude writes HTML mock-ups into `design/` (sandboxed preview); paste a published embed link; side window for the Claude Design editor
- **Git:** stage, commit (Claude-written messages), push, pull, fetch, branches, switch, merge, conflict hand-off; GitHub card with open PR and build status; draft pull request written by Claude and created on GitHub
- **Diagrams:** folder tree, import graph (with circular-import detection), Expo route map, Android modules, database ERD, deployment map; export SVG/PNG, save as Mermaid in `docs/diagrams/`, explain with Claude
- **Database:** linked Supabase project, tables, rows (filter, sort, paging, CSV), structure, row-level-security rules, migrations, SQL runner, Claude writes SQL
- **Project links + Settings:** one GitHub, Supabase and Cloudflare account (tokens kept in the macOS Keychain, Windows DPAPI, or libsecret/0600 file); per-project repo / database / Cloudflare link
- **Agents and skills** per project (saved in `.claude/`)
- **Publish to CreatorSphere:** send a design or any .html file to a CreatorSphere demo (shared by email) or a listing/project custom page; import Claude Design artifacts into design/ (uses `claude -p` with only the Artifact tool, about $0.25–0.50 per import). Crew PIN in the keychain, token in memory only.

A linked project's `CONTRACT.md` is refreshed from `site/docs/custom-page-contract.md` every time the project opens, under a first-line comment saying so. Edits to it are overwritten; change the source or put notes in `CLAUDE.md`. A symlinked `CONTRACT.md` is replaced by a real file, never written through.

## Master chat (per project)
Each project has a **Master** tab. It plans work across that project's parts and hands each task to a chat of its own part; every part also keeps its own chat as before. The master sees a short digest of this project only (stack, branch, part folders, agents, first lines of CLAUDE.md), sent only when it changes. Three modes: **Plan** (Opus, proposes a task list, nothing runs), **Build** (change the plan by typing, then **approve & run**), **Ask** (read-only questions, Sonnet). Approved tasks run one after another, each in a new chat of the task's part (Sonnet, accept-edits mode, optional agent), so every change is visible there; **stop** ends the running task. The master itself never edits files. State lives in `~/ClaudeWorkbench/master/<project>.json`.

## Models

Every `claude` run gets an explicit `--model` from a job class (`models.mjs`; `spawnClaude` throws without one): build = sonnet (chat, SQL, analysis, PR drafts, conflict fixes), design = sonnet, fetch = haiku (artifact pull, list, import), mechanical = haiku (commit messages, diagram explanations), plan = opus (chat in plan permission mode, master Plan mode). Settings > Models overrides each class; a model picked in a chat or an agent beats Settings, which beats the built-in table.

## Production database guardrails
Reads use Supabase's read-only endpoint. Sensitive-looking columns (email, phone, token...) are hidden by default. Changes need an unlock (type the project name, 15 minutes), only INSERT/UPDATE/DELETE with a WHERE are allowed, each is previewed with EXPLAIN and confirmed, and DROP/TRUNCATE/ALTER/GRANT/CREATE are always blocked. Every statement is logged to `~/ClaudeWorkbench/audit.log`.

## Not included
Desktop-app packaging (Electron). iOS. A live Claude Design editor frame (claude.ai refuses to be framed).
CreatorSphere demos are single-file HTML; window.claude artifact features don't work there.
Chats may use Claude's Artifact tool, so Claude can read an artifact you give it a link to; Claude Code has no rule limiting that tool to reading, so a chat could also publish or update one of your private claude.ai artifacts (a delete still asks, so it is refused). Artifact import limits `claude -p` to the Artifact tool (no Bash, Write, web or MCP tools; anything that would prompt is denied), but Claude Code has no rule that limits that tool to reading, so the read-only limit is the prompt's instruction. Delete still always asks, so it is denied.

## Safety
Host/Origin checks, confined paths, git run without a shell, designs served sandboxed, dotfiles never served, no bypass-permissions mode, tokens never written to project files.
