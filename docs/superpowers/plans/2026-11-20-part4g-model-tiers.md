# Part 4g Model Tiers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every `claude -p` run workbench starts carries an explicit `--model` chosen by job class, with Sonnet as the default, Haiku for fetch and mechanical jobs, Opus for complex planning only.

**Architecture:** One new module `workbench/models.mjs` owns the class table, validation, `modelFor`, and the only function allowed to spawn `claude` (`spawnClaude`, which refuses args without `--model`). Chat requests carry a `job` class; the server resolves the model (explicit choice > Settings override > built-in table). Settings gets a "Models" card backed by `GET/PUT /api/models` and `config.json`.

**Tech Stack:** Node 22 ESM, `node:test`, no packages (matches `workbench/README.md`: `node --test tests/*.test.mjs`).

**Spec:** `docs/superpowers/specs/2026-11-20-part4-workbench-hub-design.md`, section "Part 4g: model tiers".

## Global Constraints

- Sonnet is the default. Haiku: "anything that only fetches or performs a mechanical step: artifact pulls and listings, import, file/sha checks, commit messages, diagram explanations". Opus: "complex planning only (architecture and multi-step plans, hard debugging, security review)".
- "All internal `claude -p` runs ... get an explicit `--model` from this table, with no run left on the CLI default."
- "A Settings 'Models' card shows one default per job class. The owner can still override per chat and per agent."
- Order: after 4d, before 4e. 4e uses this table.
- Only validated values reach the command line (claude is spawned with a shell on Windows). Reuse the existing allowed-model regex.
- No new packages. Branch `monorepo-workbench-hub`. No push.

## Audit (read-only, by function name; line numbers drift)

### Where `claude` is actually spawned: exactly two sites

| # | Site | Today's model |
|---|------|---------------|
| 1 | `chat()` in `workbench/server.mjs` (`spawn(CLAUDE_BIN, args, ...)`) | `--model` only if the request body `model` matches the regex; else the CLI default (Opus on this account) |
| 2 | `claudePass()` in `workbench/creatorsphere.mjs` (`spawn(bin, ["-p", ...IMPORT_ARGS], ...)`), called by `importArtifact()` and its pull/list passes | none. `IMPORT_ARGS` has no `--model`, so CLI default (Opus). The spike's pull cost about $0.15. |

Other `spawn` calls (`run()` in server.mjs, `android.mjs`, `secrets.mjs`, `systemCheck` `ver("Claude CLI", ..., ["--version"])`) are not model runs and are out of scope. `--version` must stay exempt from the guard.

### Jobs that look separate but all go through site 1

The client calls `streamChat()` in `workbench/public/app.js`, which POSTs `/api/chat`. Server code has no commit, PR, SQL or diagram generator of its own. Each is a prompt sent to `chat()` with no `model`, so each runs on the CLI default today.

| Caller in `public/app.js` | Job | Class |
|---|---|---|
| main chat `send` (`pick("model")` select, `chatId`) | normal building | `build` (or `plan` when mode is `plan`, see Task 3) |
| `overviewCard` `ask` (project analysis) | analysis | `build` |
| design create/update in the design view (`designing...` run, `app: ""`) | design generation | `design` |
| `draft()` pull-request dialog (`Draft pull request`) | PR draft | `build` |
| `writeMsg` (staged diff, `mode: "plan"`, read-only) | commit message | `mechanical` |
| `makeSql` ("write the SQL") | SQL writing | `build` |
| diagram "Explain this ... diagram" via `draft()` | diagram explanation | `mechanical` |
| merge-conflict resolve button via `draft()` | conflict resolution | `build` |
| `importArtifact` pass (read `canvas.json`, copy files) | import | `fetch` |
| 4e artifact pull / list | pull, list | `fetch` |
| 4e design create/update (Artifact publish) | design | `design` |

Agents and subagents: `chat()` only prefixes the prompt with "Use the <agent> subagent". The subagent is spawned by `claude` itself and uses the `model:` front matter in `.claude/agents/<name>.md` (written by `agentFile`/the agents route, edited via the `MODEL` select with options `["", "sonnet", "opus", "haiku"]`, blank labelled "same as chat"). Blank means inherits the chat's `--model`, which is now always explicit. Workbench never spawns subagents directly.

### Existing model picker and regex

- UI: `pick("model", "", ..., [["", "Default model"], ["claude-fable-5-1",...], ["claude-opus-5-5",...], ["claude-sonnet-5-5",...], ["claude-haiku-5-5",...]])` in the chat view of `public/app.js`, also settable by `/model <x>` slash command (`pickOpt`). `""` sends `model: undefined`.
- Server: in `chat()`: `if (typeof model === "string" && /^(opus|sonnet|haiku|fable|claude-[a-z0-9.-]{3,40})$/.test(model)) args.push("--model", model);`. A non-matching value is silently dropped (so it fell to the CLI default). Aliases and full ids both pass.

### Config

`CONFIG = path.join(HOME, "config.json")` (`~/ClaudeWorkbench/config.json`) in `server.mjs`, read by `loadConfig()` (returns `{ projects: [] }` on error), written by `saveConfig(c)`. Existing keys: `projects`, `creatorsphere {repo, pinRejected, ...}`, integration accounts. Settings is `viewSettings()` in `public/app.js`: it builds provider cards plus `csSettingsCard()`, a "System check" card and a "Where things live" card, loading from `GET /api/system` and `GET /api/accounts`.

## Job-class table (the one source of truth)

| Class | Default | Spawn sites / jobs |
|---|---|---|
| `build` | `sonnet` | chat, SQL writing, project analysis, PR draft, conflict resolve, any unlisted job |
| `design` | `sonnet` | design create/update (4d form, and 4e Artifact publish run) |
| `fetch` | `haiku` | `claudePass` import, 4e artifact pull and list, sha/file checks |
| `mechanical` | `haiku` | commit message, diagram explanation |
| `plan` | `opus` | chat in `plan` permission mode with no explicit job, architecture and multi-step plans |

Table values are aliases (`sonnet`, `haiku`, `opus`), which the regex already allows and which track the newest model. Owners can override to a full id in Settings.

## Review Focus

- Saved override is hand-edited to garbage (`"sonnet; rm -rf"`, number, object): ignored, table value used, no crash, never reaches argv.
- Unknown `job` string from the client: falls to `build`, not undefined.
- Explicit per-chat model that fails the regex: today silently dropped. Now it falls to the Settings default, not the CLI default.
- `config.json` missing or has no `models` key: table values apply.
- Settings save races a running chat: chat reads config per request, so a run in flight is unaffected.

---

### Task 1: `models.mjs` (table, validation, `modelFor`, guarded spawn)

**Files:**
- Create: `workbench/models.mjs`
- Test: `workbench/tests/models.test.mjs`

**Interfaces:**
- Produces:
  - `export const JOB_CLASSES = ["build","design","fetch","mechanical","plan"]`
  - `export const MODEL_TABLE = { build: "sonnet", design: "sonnet", fetch: "haiku", mechanical: "haiku", plan: "opus" }`
  - `export const MODEL_RE = /^(opus|sonnet|haiku|fable|claude-[a-z0-9.-]{3,40})$/` (moved verbatim from `chat()`)
  - `export function validModel(m: unknown): string | ""` returns `m` if it is a string matching `MODEL_RE`, else `""`.
  - `export function modelFor(jobClass: string, cfg?: object): string` returns `validModel(cfg?.models?.[jobClass])` if non-empty, else `MODEL_TABLE[jobClass]`, else `MODEL_TABLE.build` for an unknown class.
  - `export function resolveModel({ explicit, job, cfg }): string` returns `validModel(explicit) || modelFor(job, cfg)`.
  - `export function spawnClaude(bin: string, args: string[], opts: object): ChildProcess` throws `Error("claude run without --model")` unless `args` contains `"--model"` followed by a `validModel` value, or `args` is exactly `["--version"]`. Otherwise `child_process.spawn(bin, args, opts)`.

- [ ] **Step 1: Write failing unit tests** in `tests/models.test.mjs`:
  - `modelFor("fetch", {}) === "haiku"`, `modelFor("build", {}) === "sonnet"`, `modelFor("plan") === "opus"`, `modelFor("mechanical") === "haiku"`, `modelFor("design") === "sonnet"`.
  - override wins: `modelFor("fetch", { models: { fetch: "sonnet" } }) === "sonnet"`; full id `claude-opus-5-5` accepted.
  - invalid overrides ignored: for each of `"sonnet; rm -rf /"`, `"$(x)"`, `42`, `{}`, `null`, `""`, `"Opus"` the result equals the table value.
  - unknown class: `modelFor("nope", {}) === "sonnet"`; `modelFor(undefined) === "sonnet"`.
  - precedence: `resolveModel({ explicit: "opus", job: "fetch", cfg: { models: { fetch: "sonnet" } } }) === "opus"`; `explicit: ""` gives `sonnet` (Settings beats table); explicit `"bad;"` falls through to Settings, then table.
  - `spawnClaude("claude", ["-p"], {})` throws; `["-p","--model"]` throws; `["-p","--model","x y"]` throws; `["--version"]` does not throw (use `process.execPath` as bin with `["--version"]`... call with bin `node` to avoid needing claude; kill/ignore the child).
  - table completeness: `Object.keys(MODEL_TABLE)` equals `JOB_CLASSES` and every value passes `MODEL_RE`.
- [ ] **Step 2:** Run `cd workbench && node --test tests/models.test.mjs`. Expect FAIL (module missing).
- [ ] **Step 3:** Implement `models.mjs` to the signatures above.
- [ ] **Step 4:** Rerun. Expect PASS.
- [ ] **Step 5:** `git add workbench/models.mjs workbench/tests/models.test.mjs && git commit -m "4g: model table, modelFor, guarded claude spawn"`.

### Task 2: Route site 2 (import/pull/list) through the fetch class

**Files:**
- Modify: `workbench/creatorsphere.mjs` (`claudePass`, `importArtifact`, comment above `IMPORT_ARGS`), `workbench/server.mjs` (the `cs.importArtifact({...})` call)
- Test: `workbench/tests/creatorsphere-import.test.mjs` (extend), uses `tests/fake-claude.mjs` (it already logs `argv` to `prompts.log`)

**Interfaces:**
- Consumes: `spawnClaude`, `modelFor` from Task 1.
- Produces: `importArtifact({ bin, shell, cwd, url, board, repo, timeoutMs, model })`. `model` is optional and defaults to `modelFor("fetch")`. `IMPORT_ARGS` stays model-free; `claudePass` builds `["-p", "--model", model, ...IMPORT_ARGS]`. Add a general `claudePass({ ..., model })` so 4e pull and list reuse it.

- [ ] **Step 1: Write failing test:** in the import test, run `importArtifact` with the fake bin and read the last `prompts.log` line. Assert `argv` contains `--model` then `haiku`. Second test: pass `model: "sonnet"`, assert `sonnet`. Third: pass `model: "bad;"`, assert it still logs `haiku` (validated through `spawnClaude` guard, so either throws 422-fallback or falls back; pick fallback via `validModel(model) || modelFor("fetch")`).
- [ ] **Step 2:** Run `node --test tests/creatorsphere-import.test.mjs`. Expect FAIL (no `--model` in argv).
- [ ] **Step 3:** Implement as above. In `server.mjs` pass `model: modelFor("fetch", await loadConfig())` in the import route.
- [ ] **Step 4:** Rerun the whole suite `node --test tests/*.test.mjs`. Expect PASS (existing import tests unchanged).
- [ ] **Step 5:** Commit `4g: import runs use the fetch class`.

### Task 3: Route site 1 (`chat()`) through `resolveModel`, with a `job` field

**Files:**
- Modify: `workbench/server.mjs` (`chat()` signature gains `job`; replace the inline regex line; replace `spawn(CLAUDE_BIN, args, ...)` with `spawnClaude`), `workbench/public/app.js` (`streamChat` gains `job` and sends it; each caller passes its class)
- Test: `workbench/tests/models-chat.test.mjs` (new)

**Interfaces:**
- Consumes: `resolveModel`, `spawnClaude`, `JOB_CLASSES`.
- Produces: `/api/chat` body accepts `job` (one of `JOB_CLASSES`, else treated as absent). Resolution inside `chat()`:
  `const jobClass = JOB_CLASSES.includes(job) ? job : mode === "plan" ? "plan" : "build"` then `const m = resolveModel({ explicit: model, job: jobClass, cfg: await loadConfig() })`; always `args.push("--model", m)`.
  Caller mapping in `app.js`: `writeMsg` and the diagram-explain `draft` pass `job: "mechanical"`; design create/update passes `job: "design"`; `makeSql`, `overviewCard.ask`, PR `draft`, conflict `draft` pass `job: "build"` (explicit, so their `mode: "plan"` or read-only mode never selects Opus); main chat passes none (so mode `plan` selects `plan`). Chat picker `""` label becomes "Settings default"; the `/model` command and picker values unchanged.

- [ ] **Step 1: Write failing tests** `models-chat.test.mjs`: start `server.mjs` the way `templates-server.test.mjs` does (scratch `HOME`, `CLAUDE_BIN` set to `tests/fake-claude.mjs`, a project in the scratch root), POST `/api/chat` and read `argv` from the fake's log. Cases and expected `--model` value:
  - no `model`, no `job`, mode `acceptEdits`: `sonnet`
  - mode `plan`, no job: `opus`
  - `job: "mechanical"`, mode `plan`: `haiku`
  - `job: "design"`: `sonnet`
  - `job: "nonsense"`: `sonnet`
  - `model: "claude-haiku-5-5", job: "design"`: `claude-haiku-5-5` (per-chat beats default)
  - `model: "bad;"`: `sonnet`
  - config `models.mechanical = "sonnet"` written to `~/config.json`: `job: "mechanical"` gives `sonnet`; explicit `model: "opus"` still gives `opus`.
  - Extend `fake-claude.mjs` minimally so chat mode (stdin prompt without "absolute path:") logs argv and emits one `{"type":"result"}` line instead of throwing on the `match(...)[1]`.
- [ ] **Step 2:** Run `node --test tests/models-chat.test.mjs`. Expect FAIL.
- [ ] **Step 3:** Implement. Remove the old inline regex line (use `MODEL_RE` via `validModel`).
- [ ] **Step 4:** Run full suite. Expect PASS.
- [ ] **Step 5:** Commit `4g: chat runs resolve model by job class`.

### Task 4: Settings "Models" card and `/api/models`

**Files:**
- Modify: `workbench/server.mjs` (routes next to `a === "system"`), `workbench/public/app.js` (`viewSettings`: add `modelsCard()` after `csSettingsCard`), agent form select label
- Test: `workbench/tests/models-settings.test.mjs` (new)

**Interfaces:**
- Produces:
  - `GET /api/models` returns `{ classes: [{ id, label, default, override, effective, jobs }] }` for `JOB_CLASSES`, where `jobs` is a short string of what the class covers (copy from the table above), `override` is `validModel(cfg.models?.[id])`, `effective = modelFor(id, cfg)`.
  - `PUT /api/models` body `{ id, model }`: `model === ""` deletes `cfg.models[id]`; a valid model sets it; anything else is `httpError(400, "Not a model name")`; unknown `id` is 400. Saves with `saveConfig`, returns the same shape as GET.
  - Card: title "Models", one row per class: label, jobs hint, a select of `["", "sonnet", "haiku", "opus", ...full ids from the chat picker]` where `""` reads "Default (Sonnet)" (the table value, not hard-coded), a change saves immediately and toasts "Saved". Hint line: "A model you pick in a chat or an agent beats these."
  - Agent form `MODEL` select: blank option label changes from "same as chat" to "same as chat (Settings default)". Values unchanged.

- [ ] **Step 1: Write failing tests:** GET returns 5 classes with `default` matching `MODEL_TABLE`; PUT `{id:"fetch",model:"sonnet"}` then GET shows `override: "sonnet"`, `effective: "sonnet"` and `config.json` on disk has `models.fetch === "sonnet"`; PUT `""` clears the key; PUT `"x;y"` returns 400 and leaves the file untouched; PUT unknown `id` returns 400; a hand-edited `config.json` with `models.build = 5` GETs as `override: ""`; other config keys (`projects`, `creatorsphere`) survive a PUT.
- [ ] **Step 2:** Run it. Expect FAIL (404).
- [ ] **Step 3:** Implement routes (reload config, mutate only `models`, save) and the card (follow the `csSettingsCard` pattern; no `innerHTML`, per `chat.js` rule).
- [ ] **Step 4:** Run full suite. Expect PASS. Add a panel to `tests/screens/shoot.mjs` run only if it lists Settings already; otherwise skip.
- [ ] **Step 5:** Commit `4g: Settings Models card`.

### Task 5: No-spawn-without-model guard tests, docs, 4e hand-off

**Files:**
- Test: `workbench/tests/models-spawn-guard.test.mjs` (new)
- Modify: `workbench/README.md` (one paragraph), `docs/superpowers/specs/2026-11-20-part4-workbench-hub-design.md` 4e section (one line)

**Interfaces:** Consumes everything above.

- [ ] **Step 1: Write the static scan test.** Read every `workbench/*.mjs` file except `models.mjs`. Assert none contains a `spawn(` call whose first argument is `CLAUDE_BIN`, `bin`, or the string `"claude"`, `'claude'` or `CLAUDE_BIN`-like variables (regex `/\bspawn\(\s*(CLAUDE_BIN|bin|["'`]claude)/`). Assert `server.mjs` and `creatorsphere.mjs` each import `spawnClaude`. Assert `IMPORT_ARGS` and any exported `*_ARGS` array (search exports whose name ends `_ARGS`) contain no `--model` element (model comes from the table only, never hard-coded), and no source file contains a literal `"--model", "haiku"`/`"opus"`/`"sonnet"` string outside `models.mjs`.
- [ ] **Step 2: Write the runtime instrumentation test.** For each site, run it against `fake-claude.mjs` and assert every logged `argv` has `--model` followed by a `validModel` value: all 5 `job` classes through `/api/chat`; chat with no job; `importArtifact` (both the canvas read pass and the board pass; the log has one line per pass). Final assertion: count of log lines equals count of runs (no run missed by the log).
- [ ] **Step 3:** Run the whole suite `node --test tests/*.test.mjs`. Expect PASS.
- [ ] **Step 4: Docs.** README: the table and "Settings > Models; per-chat and per-agent beat Settings". Spec 4e: add "Pull/list/import use `fetch`, design create/update use `design`, via `claudePass({ model })` and `spawnClaude`; `DESIGN_ARGS` must not name a model."
- [ ] **Step 5:** Commit `4g: spawn guard tests and docs`.

## 4e interaction

- The 4e spike will add `DESIGN_ARGS` containing `--model haiku` (spike convenience). That must be removed when 4e lands: `DESIGN_ARGS` carries the permission, tool and MCP flags only, and the model is supplied by the caller.
- 4e implementer calls `claudePass({ ..., args: DESIGN_ARGS, model: modelFor("design", cfg) })` for design create and update (Sonnet by default), and `claudePass({ ..., model: modelFor("fetch", cfg) })` for pull, list and import (Haiku). Both go through `spawnClaude`, so a missing model fails fast in 4e's own tests and in the Task 5 scan (which forbids a hard-coded `--model` literal in any `*_ARGS`).
- Spike check owed to 4e: a Haiku run must still be able to call the Artifact tool for pull/list. If Haiku fails at pull, change only `MODEL_TABLE.fetch` to `sonnet` (one line, tests keyed to the table via `MODEL_TABLE`, except the explicit `haiku` literals in Tasks 1 to 3, which the implementer should write as `MODEL_TABLE.fetch` where possible).
- Design publish with Sonnet is untested by the spike (spike ran Haiku). Run one real design create at 4e start.

## Cost impact (estimate)

Baseline from the spike: one artifact pull, about $0.15 on the CLI default (Opus).

Assumed list-price ratios, to be verified against the `total_cost_usd` already shown in the chat footer (`foot` message) or the CLI JSON result: Sonnet is about one fifth of Opus per token, Haiku about one fifteenth. Token counts per job are model-independent to first order.

| Job | Opus (today) | Sonnet | Haiku |
|---|---|---|---|
| Pull / list / import | $0.15 | about $0.03 | about $0.01 |
| Design create/update | about $0.15 to $0.50 (guess) | about $0.03 to $0.10 | n/a |
| Commit message, diagram explain | about $0.05 (guess, small diff) | about $0.01 | about $0.003 |

Net: fetch-class runs drop about 15x (about $0.14 saved per pull); everything that was on the default drops about 5x; only `plan` mode chats stay on Opus. Caveat: a smaller model may need more turns or retries (import runs allow `--max-turns 30`); if Haiku averages 3x the turns, savings are still about 5x. Real numbers: after Task 3, compare `total_cost_usd` for the same pull on `fetch=haiku` versus `fetch=opus` using the Settings override, and update this section.

## Self-review notes

- Spec coverage: table (Tasks 1, header table), explicit `--model` everywhere (Tasks 2, 3, 5), Settings card (Task 4), per-chat/per-agent override and precedence (Tasks 1, 3, 4), 4e hand-off (section above), cost (section above).
- Decisions for the owner to confirm: (1) permission mode `plan` in the main chat selects Opus; if undesired, drop the `mode === "plan"` branch in Task 3 and `plan` becomes Settings-only; (2) PR drafts, conflict resolve, SQL, analysis share the `build` class instead of getting their own rows; (3) alias values (`sonnet`) rather than pinned ids, so they track new releases.
- Type consistency: `modelFor(jobClass, cfg)`, `resolveModel({explicit, job, cfg})`, `spawnClaude(bin, args, opts)`, `validModel(m)` are the only names, used identically in Tasks 1 to 5.
- Not covered: subagent models set in agent front matter are honoured by `claude` itself; workbench cannot guarantee them beyond the existing form field.
