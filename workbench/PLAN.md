# Claude Workbench: Final Plan (v2)

A local, browser-based coding workbench that drives your Claude subscription through the official Claude Code CLI. Runs on **macOS and Windows** at `localhost`. Opens existing projects or starts new ones, with a live preview of the app or site as it's built.

---

## 1. Decisions locked

| Topic | Decision |
|---|---|
| Platforms | macOS and Windows (same code, OS-specific handling isolated) |
| Engine | Official `claude` CLI, installed by you on each machine, shared login |
| Delivery | Local Node server + browser UI at `http://localhost:4777`, desktop packaging later |
| Login | None. Localhost-only, origin-checked |
| Projects | Sync between machines via git. Workbench can open existing projects anywhere on disk and analyse them, as well as create new ones |
| Cloud accounts | One Supabase account and one Cloudflare account, many projects each |
| Database viewer | Works against production, with strong guardrails (section 5.9) |
| Preview | Built-in pane for web, Expo and Kotlin Android |
| Mobile targets | Expo and Kotlin both first-class. Android only (no iOS simulator) |
| Android tooling | Android Studio already installed on both machines |

---

## 2. Priorities

**Paramount (Phase 1)**
1. Create new projects from templates **and open/analyse existing ones**.
2. Create and manage agents (Claude Code subagents).
3. Claude Design embedded in the UI.
4. Live preview pane (web first).

**Then:** skills manager, git, GitHub/Supabase/Cloudflare, Expo and Android preview, diagrams, database viewer.

---

## 3. Key decisions and caveats

### 3.1 Engine: wrap the `claude` CLI
The CLI provides the agent loop, file edits, skills, subagents, MCP and your subscription. The workbench spawns it inside the project folder:

- `claude -p --output-format stream-json --verbose`
- Continue a conversation: `--resume <session_id>`
- Safety: `--permission-mode default | acceptEdits | plan`
- Prompt sent over stdin (avoids quoting problems, vital on Windows)

The UI parses the event stream (init, text, tool calls, tool results, final result and cost).

**Caveats**
- Anthropic has restricted using subscription logins inside third-party apps. Launching the official binary on your own machine is the safest pattern, but re-check current terms. All engine calls go through one `runAgent()` interface so an API-key engine can be added as a fallback.
- First-run check: the server runs `claude --version` and shows clear install/login instructions if it fails (per-OS).

### 3.2 Claude Design embedding
Claude Design lives on claude.ai, which will most likely refuse to be framed (`X-Frame-Options` / CSP `frame-ancestors`). Browsers enforce this and a local page cannot override it. Untested, so Phase 0 verifies it.

Fallback ladder:
1. Try the iframe.
2. If blocked: "Open in side window" (sized popup beside the workbench).
3. When packaged with Electron: `webview` / `BrowserView` with its own persistent login. This is true embedding.
4. Handoff loop: export from Claude Design, drop files into the project, an agent wires them in.

No header-stripping proxies (they break login and are fragile).

### 3.3 Security (it runs commands on your machine)
- Bind to `127.0.0.1` only. Reject any request with a non-localhost `Host`/`Origin`.
- Only registered project folders are accessible. All paths are resolved and checked to stay inside them (no `..` escapes, symlink-aware).
- Default permission mode: accept edits, ask before shell.
- Secrets in the OS keychain (macOS Keychain, Windows Credential Manager), never in project files. Project config stores only references.
- Production DB: read-only by default (section 5.9).

---

## 4. Architecture

```
Browser UI (HTML/CSS/JS now, React + TS later)
        │ fetch + Server-Sent Events (+ WebSocket for terminals/streams)
Local server (Node)
  ├─ Projects     create from template, import existing, registry
  ├─ Analyzer     stack detection, structure scan, Claude analysis
  ├─ Agents       .claude/agents/*.md
  ├─ Skills       .claude/skills/*/SKILL.md
  ├─ Chat         spawn `claude`, stream events, sessions
  ├─ Git          git CLI wrapper
  ├─ Connections  MCP config (.mcp.json) + keychain secrets
  ├─ Preview      dev-server runner, port detection, emulator control
  ├─ Diagrams     code/DB → Mermaid
  └─ DB           Supabase/Postgres queries with guardrails
        │
  claude CLI · git · adb/emulator/scrcpy · Gradle · Expo · wrangler · MCP servers
```

**Principle:** the filesystem is the source of truth. Agents, skills, `CLAUDE.md` and `.mcp.json` are plain files in each project, so everything works identically from the terminal or VS Code.

### Cross-platform rules
- Use `path`/`os` APIs only. No hard-coded separators.
- Spawn with `shell: true` on Windows and pass long text via stdin.
- Detect tools per OS: `claude`, `git`, `node`, `adb`, `emulator`, `scrcpy`, `java`.
- Android SDK: read `ANDROID_HOME` / `ANDROID_SDK_ROOT`, else default locations (`~/Library/Android/sdk` on Mac, `%LOCALAPPDATA%\Android\Sdk` on Windows).
- Gradle via the project wrapper (`./gradlew` or `gradlew.bat`).
- Machine-local settings (project paths, tool locations) are stored per machine, never synced.

### Layout
```
workbench/
  server.mjs, templates.mjs
  public/                 index.html, app.js, style.css
  services/               projects, analyzer, agents, skills, git, preview, db, diagrams
  data/                   local registry + settings (per machine)
<each project>/
  .workbench.json         per-project links: Supabase ref, Cloudflare project, preview command
  .claude/agents, .claude/skills, CLAUDE.md, .mcp.json
```

Optional: a private `workbench-config` GitHub repo for your agents, skills, templates and saved queries, so both machines share them.

---

## 5. Features

### 5.1 Projects: new and existing
**New:** name + template, then `git init` and a first commit.
Templates: Static site, Vite + React + TS, Cloudflare Worker, Node API + Supabase, **Expo app**, **Kotlin Android app (Compose)**, Blank. Later: Next.js, Python CLI. Each ships with a tuned `CLAUDE.md`, `.gitignore`, `.env.example`, empty `.claude/agents/`.

**Existing:** "Open folder" (anywhere on disk) or "Clone from GitHub". The workbench registers the path (per machine) and runs the analyzer.

### 5.2 Existing project analysis
Runs automatically on open, read-only first:
1. **Detect stack** from marker files: `package.json` (+ `app.json`/`expo` = Expo), `build.gradle(.kts)` (Android), `wrangler.toml`, `supabase/`, `vite.config`, `next.config`, etc.
2. **Scan structure:** folder tree, entry points, scripts, dependencies, env var names (never values), git branch and recent history.
3. **Claude analysis** (plan-mode agent): architecture summary, key modules, data flow, risks and tech debt, test coverage, missing docs, suggested next tasks.
4. **Outputs:** an overview panel, an auto-generated diagram set (5.8), and an offer to create or improve `CLAUDE.md` so future sessions start informed.
5. Detects the preview command and connection hints (Supabase/Cloudflare refs found in config) and offers to link them.

### 5.3 Agents
List, create, edit, delete project agents (name, description, tools, model, prompt). Pick an agent per chat task. Starter library: code-reviewer, test-writer, debugger, refactorer, docs-writer, security-auditor, migration-writer, UI-polisher, project-analyst. Later: agent chains and global agents (`~/.claude/agents`).

### 5.4 Chat pane
Streaming transcript with collapsible tool cards, file-edit diffs, cost per turn. Sessions per project (resume/new/list), stop button, permission-mode selector. Later: inline approve/deny, image paste, `@file` mentions.

### 5.5 Claude Design tab
URL bar + iframe with the fallback ladder in 3.2. "Import design" lets an agent integrate exported files into the open project.

### 5.6 Skills manager
Browse and edit project and global skills (`.claude/skills/<name>/SKILL.md`), enable/disable, one-click starter pack (code review, test generation, migrations, refactor, debug, docs, commit messages, PR descriptions), and "draft a skill with Claude".

### 5.7 Git panel
Real git CLI: status, stage/unstage, commit, push, pull, fetch, branch list/create/switch, merge. Diff viewer, conflict view with "ask Claude to resolve", Claude-written commit messages and PR descriptions. Confirmations on anything destructive; force-push and hard reset are not offered initially.

### 5.8 Structure diagrams
Mermaid, regenerated on demand or on commit. Views: folder tree, module/import graph, component tree, DB ERD, deployment map (app, Worker, DB, repo), Android module/navigation graph, Expo route map. "Explain" and "redraw simpler" via Claude. Export SVG/PNG.

### 5.9 Database viewer (production-safe)
- Connects to your **one Supabase account**; pick a project from a list per workbench project.
- Table list, paged grid, sort/filter, schema, indexes, foreign keys, RLS policies, migrations list.
- SQL editor with history and saved queries.
- **Guardrails for production:**
  - Connect through a dedicated **read-only Postgres role** by default.
  - Environment badge (PROD in red) always visible.
  - Writes disabled until switched on per session. Every write shows the SQL, runs a dry run / `EXPLAIN`, and requires typing the project name to confirm.
  - Query limits and statement timeouts on by default.
  - Destructive statements (`DROP`, `TRUNCATE`, `DELETE` without `WHERE`) blocked outright in the editor.
  - Claude-generated SQL is never auto-run.
- "Ask Claude for a query or migration" writes migration files into `supabase/migrations/` for review.

### 5.10 Integrations (single Connections screen)
- **GitHub:** clone, issues, PRs, Actions status.
- **Supabase:** one account token, many projects, each linked per workbench project.
- **Cloudflare:** one account token, many Workers/Pages projects, deploy and logs.
- Writes `.mcp.json` entries, stores secrets in the keychain, "Test connection" per provider. Verify each provider's current official MCP server and install command at build time.

### 5.11 Preview pane (core feature)
A pane beside the chat, mode chosen by project type. Start/stop buttons run the project's dev command, the server detects the port, and the pane refreshes after Claude edits.

| Project type | Preview |
|---|---|
| Static / Vite / Next | Iframe of the dev server. Device frames (phone/tablet/desktop), rotate, zoom, refresh, open in new tab |
| Cloudflare Worker | Iframe of `wrangler dev` plus a small request tester and log tail |
| **Expo** | (a) Expo web in the iframe for instant feedback, (b) QR code for Expo Go on your phone, (c) Android emulator launched via `expo start --android` with a streamed view |
| **Kotlin Android** | Android Studio emulator: list AVDs, boot with `emulator -avd`, build/install with `gradlew installDebug`, launch via `adb`. Screen streamed into the pane (scrcpy-based) or opened as a docked window. Logcat panel with filtering. Build errors fed straight back to Claude ("fix this build error") |
| Real device | USB/Wi-Fi `adb` device list and the same streaming |

Notes: web preview ships in Phase 1; Expo and Android emulator streaming are Phases 2 and 3 because emulator control and streaming are the heaviest part. Embedding a streamed emulator in a browser is doable but needs a small WebSocket relay, so a "docked window" fallback ships first.

### 5.12 Project-aware dev loop
"Run → see → ask Claude → see" in one screen: edit by chat, preview updates, console/Logcat errors can be sent to Claude with one click.

---

## 6. Data model (local, per machine)
- `registry`: project name, absolute path, template/stack, lastOpened.
- `settings`: default permission mode, theme, tool paths.
- `sessions`: Claude session id, project, title, agent, cost, timestamps.
- `saved_queries`: project, name, sql.
- Per project (synced via git): `.workbench.json` with preview command, Supabase ref, Cloudflare project name. No secrets.

---

## 7. Roadmap

| Phase | Scope | Done when |
|---|---|---|
| **0. Spike** (½ day) | Run `claude -p` from Node with streaming; test iframe on claude.ai; test on both OSes | Streamed output visible; iframe verdict known; works on Mac and Windows |
| **1. Core** (~1-2 weeks) | Project registry, new-from-template, **open existing + analyzer**, agents CRUD, chat pane + sessions, Claude Design tab, **web preview pane** | Open an existing repo, get an analysis, create an agent, ask for a change, and watch the web preview update |
| **2. Dev loop** (~2 weeks) | Skills manager, git panel, GitHub/Supabase/Cloudflare connections, **Expo preview** (web + Expo Go QR + emulator launch) | Branch, edit, preview, commit, push, PR, deploy from one screen |
| **3. Data and Android** (~2 weeks) | Database viewer with production guardrails, diagrams, **Kotlin emulator build/run/stream + Logcat** | Browse a prod table read-only; build and see a Kotlin app in the pane |
| **4. Polish** (ongoing) | User templates, agent chains, config-repo sync, inline approvals, Electron/Tauri packaging with true Claude Design embed | One-click desktop app on both OSes |

Stack: plain JS to start; move the front end to React + TypeScript + Vite once Phase 2 makes the UI worth structuring.

---

## 8. Risks and mitigations
- **Subscription terms change** → engine interface, API-key fallback.
- **CLI output format changes** → single tolerant parser, pin a tested CLI version.
- **Claude Design iframe blocked** → fallback ladder, Electron later.
- **Production DB mistakes** → read-only role, typed confirmation, blocked destructive statements, dry runs.
- **Emulator streaming complexity** → docked-window fallback first, streaming second.
- **Windows quirks** → stdin prompts, `path` everywhere, test on Windows from Phase 0.
- **MCP server churn** → provider config in one file.
- **Dev servers left running** → tracked processes, stop-all button, clean shutdown on exit.

---

## 9. Assumptions
- You install and log in to the `claude` CLI on both machines (`claude --version` works).
- Node 20+ and git are installed on both.
- Android Studio, an AVD and `adb` are available on both machines.
- iOS is out of scope (I read "zwift" in your message as iOS).
- Single user, single machine at a time, no network exposure.

## 10. Next step
Start **Phase 0**, then Phase 1. A partial scaffold already exists next to this plan: `server.mjs` (projects, agents, streaming chat) and `templates.mjs`. Still to do for Phase 1: browser UI, existing-project import/analyzer, and the web preview pane.

---
## Update (v3): what changed after the design pass
- **Project scoping rule:** once a project is open, every screen shows only that project's content. Account-wide items (tokens, system check, defaults) live in Settings; "All projects" is the home screen.
- **Settings screen:** accounts (one GitHub, Supabase, Cloudflare), system check, storage location.
- **Design tab:** Claude writes mock-ups as HTML files into the project (private, sandboxed). Published embed links can be pasted too. The Claude Design editor itself opens in a side window.
- **Emulator screen:** adb screencap mirroring (not scrcpy), Gradle build and install, logcat with fix-with-Claude.
- **Production database:** read-only endpoint, masking, unlock by typed name, EXPLAIN preview, audit log.
- **Still out of scope:** Electron packaging, iOS.
