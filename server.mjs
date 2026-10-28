// Claude Workbench: local server. Zero dependencies. Run: node server.mjs
// Wraps the official `claude` CLI so your logged-in subscription does the work.

import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { templates } from "./templates.mjs";
import * as integ from "./integrations.mjs";
import * as db from "./db.mjs";
import * as dg from "./diagrams.mjs";
import * as droid from "./android.mjs";
import { backend as secretBackend } from "./secrets.mjs";

const PORT = Number(process.env.PORT || 4777);
const HOST = "127.0.0.1"; // never expose this beyond your own machine
const HOME = path.join(os.homedir(), "ClaudeWorkbench");
const ROOT = process.env.WORKBENCH_PROJECTS || path.join(HOME, "projects");
const CONFIG = path.join(HOME, "config.json");
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const CLAUDE_BIN = process.env.CLAUDE_BIN || "claude";
const WIN = process.platform === "win32";

await fs.mkdir(ROOT, { recursive: true });

// ---------- helpers ----------
const MIME = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript",
  ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};
const httpError = (status, message) => Object.assign(new Error(message), { status });
const safeName = (s) => typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,60}$/.test(s);
const safeBranch = (s) => typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9._/-]{0,100}$/.test(s) && !s.includes("..");
const exists = (p) => existsSync(p);

const json = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => {
      data += c;
      if (data.length > 2_000_000) reject(httpError(413, "Body too large"));
    });
    req.on("end", () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { reject(httpError(400, "Bad JSON")); }
    });
  });

// Block other websites from driving this server (CSRF / DNS rebinding).
function originAllowed(req) {
  const host = req.headers.host || "";
  if (host !== `localhost:${PORT}` && host !== `127.0.0.1:${PORT}`) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  return origin === `http://localhost:${PORT}` || origin === `http://127.0.0.1:${PORT}`;
}

// Run a command with an argument list (no shell, so messages and file names are never interpreted).
function run(cmd, args, cwd, { shell = false, input } = {}) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(cmd, args, { cwd, shell, windowsHide: true }); } catch (e) { return resolve({ code: -1, out: String(e.message) }); }
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", (e) => resolve({ code: -1, out: String(e.message) }));
    p.on("close", (code) => resolve({ code, out }));
    p.stdin.on("error", () => {});
    p.stdin.end(input);
  });
}
const git = (dir, args) => run("git", args, dir);

// Native folder picker (the server runs on the user's own machine). Returns "" if cancelled.
async function pickFolder() {
  let r;
  if (process.platform === "darwin") {
    r = await run("osascript", ["-e", 'POSIX path of (choose folder with prompt "Choose a project folder")']);
  } else if (WIN) {
    const ps = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; if ($d.ShowDialog() -eq 'OK') { $d.SelectedPath }";
    r = await run("powershell", ["-NoProfile", "-STA", "-Command", ps]);
  } else {
    r = await run("zenity", ["--file-selection", "--directory"]);
  }
  if (r.code !== 0) return "";
  const p = r.out.trim();
  return p.length > 1 ? p.replace(/[\\/]+$/, "") : p;
}

// ---------- config + project registry ----------
async function loadConfig() {
  try { return JSON.parse(await fs.readFile(CONFIG, "utf8")); } catch { return { projects: [] }; }
}
async function saveConfig(c) {
  await fs.mkdir(HOME, { recursive: true });
  await fs.writeFile(CONFIG, JSON.stringify(c, null, 2));
}

// Projects = the registry (opened existing folders) + anything inside the projects folder.
async function allProjects() {
  const cfg = await loadConfig();
  const map = new Map();
  for (const e of await fs.readdir(ROOT, { withFileTypes: true })) {
    if (e.isDirectory() && !e.name.startsWith(".")) map.set(e.name, path.join(ROOT, e.name));
  }
  for (const p of cfg.projects || []) if (exists(p.path)) map.set(p.name, p.path);
  return map;
}
async function projectDir(name) {
  if (!safeName(name)) throw httpError(400, "Invalid project name");
  const dir = (await allProjects()).get(name);
  if (!dir) throw httpError(404, "No such project");
  return dir;
}

async function detectStack(dir) {
  const has = (f) => exists(path.join(dir, f));
  const tags = [];
  let pkg = null;
  if (has("package.json")) { try { pkg = JSON.parse(await fs.readFile(path.join(dir, "package.json"), "utf8")); } catch {} }
  const deps = { ...(pkg?.dependencies || {}), ...(pkg?.devDependencies || {}) };
  if (deps.expo) tags.push("Expo");
  else if (deps["react-native"]) tags.push("React Native");
  if (deps.vite) tags.push("Vite");
  if (deps.react && !deps.expo && !deps["react-native"]) tags.push("React");
  if (deps.typescript) tags.push("TypeScript");
  if (has("wrangler.toml") || has("wrangler.jsonc") || has("wrangler.json") || deps.wrangler) tags.push("Cloudflare");
  if (has("supabase") || deps["@supabase/supabase-js"]) tags.push("Supabase");
  if (has("build.gradle.kts") || has("build.gradle") || has("settings.gradle.kts") || has("settings.gradle")) tags.push("Android/Gradle");
  if (pkg && !tags.length) tags.push("Node");
  if (!tags.length && has("index.html")) tags.push("Static");
  return { tags, primary: tags[0] || "Unknown", hasPackage: !!pkg, scripts: pkg?.scripts || {} };
}

const SKIP = new Set(["node_modules", ".git", "dist", "build", ".gradle", ".expo", ".next", ".idea", "__pycache__", "Pods"]);
async function tree(dir, depth = 2, rel = "") {
  const out = [];
  let entries = [];
  try { entries = await fs.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return out; }
  entries.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
  for (const e of entries.slice(0, 60)) {
    if (SKIP.has(e.name) || e.name === ".DS_Store") continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push({ name: e.name, dir: true, children: depth > 1 ? await tree(dir, depth - 1, r) : [] });
    else out.push({ name: e.name });
  }
  return out;
}
async function countFiles(dir, limit = 5000) {
  let n = 0;
  async function walk(d) {
    if (n >= limit) return;
    let es = [];
    try { es = await fs.readdir(d, { withFileTypes: true }); } catch { return; }
    for (const e of es) {
      if (SKIP.has(e.name)) continue;
      if (e.isDirectory()) await walk(path.join(d, e.name)); else n++;
    }
  }
  await walk(dir);
  return n;
}

async function summarise(name, dir) {
  const stack = await detectStack(dir);
  let branch = "";
  if (exists(path.join(dir, ".git"))) {
    const r = await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (r.code === 0) branch = r.out.trim();
  }
  return { name, path: dir, stack: stack.primary, tags: stack.tags, branch };
}

async function listProjects() {
  const m = await allProjects();
  return Promise.all([...m.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([n, d]) => summarise(n, d)));
}

async function createProject({ name, template }) {
  if (!safeName(name)) throw httpError(400, "Name: letters, numbers, . _ - only");
  const dir = path.join(ROOT, name);
  if (exists(dir) || (await allProjects()).has(name)) throw httpError(409, "A project with that name already exists");
  const t = templates[template];
  if (!t) throw httpError(400, "Unknown template");
  for (const [rel, content] of Object.entries(t.files)) {
    const file = path.join(dir, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content.replaceAll("{{name}}", name));
  }
  await fs.mkdir(path.join(dir, ".claude", "agents"), { recursive: true });
  await git(dir, ["init", "-b", "main"]);
  await git(dir, ["add", "-A"]);
  await git(dir, ["commit", "-m", `Initial commit from ${template} template`]);
  return summarise(name, dir);
}

async function openProject({ path: p, name }) {
  if (!p || typeof p !== "string") throw httpError(400, "Folder path is required");
  const dir = path.resolve(p.replace(/^~(?=$|[\\/])/, os.homedir()));
  if (!exists(dir) || !statSync(dir).isDirectory()) throw httpError(400, "That folder does not exist");
  const n = name || path.basename(dir).replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^[^a-zA-Z0-9]+/, "") || "project";
  if (!safeName(n)) throw httpError(400, "Could not make a valid project name; pass one");
  const projects = await allProjects();
  if (projects.has(n) && projects.get(n) !== dir) throw httpError(409, "A project with that name already exists");
  const cfg = await loadConfig();
  cfg.projects = (cfg.projects || []).filter((x) => x.name !== n).concat({ name: n, path: dir });
  await saveConfig(cfg);
  return summarise(n, dir);
}

async function removeProject(name) {
  const cfg = await loadConfig();
  const before = (cfg.projects || []).length;
  cfg.projects = (cfg.projects || []).filter((x) => x.name !== name);
  await saveConfig(cfg);
  if (cfg.projects.length === before) throw httpError(400, "Only opened folders can be removed from the list. Projects inside the projects folder are deleted by hand.");
}

async function overview(name) {
  const dir = await projectDir(name);
  const stack = await detectStack(dir);
  const claudeMd = exists(path.join(dir, "CLAUDE.md"));
  const log = exists(path.join(dir, ".git")) ? (await git(dir, ["log", "-1", "--format=%cr"])).out.trim() : "";
  const branches = exists(path.join(dir, ".git")) ? (await git(dir, ["branch", "--list"])).out.split("\n").filter(Boolean).length : 0;
  return {
    name, path: dir, stack, claudeMd, files: await countFiles(dir), lastCommit: log, branches,
    tree: await tree(dir, 2), preview: await previewPlan(dir, stack),
    agents: (await listAgents(name)).length, skills: (await listSkills(name)).length,
  };
}

// ---------- per-project settings (.workbench.json: links, preview command; never secrets) ----------
async function readWb(dir) {
  try { return JSON.parse(await fs.readFile(path.join(dir, ".workbench.json"), "utf8")); } catch { return {}; }
}
async function writeWb(dir, patch) {
  const allowed = ["githubRepo", "supabaseRef", "supabaseEnv", "cloudflareProject", "previewCommand"];
  const cur = await readWb(dir);
  for (const k of allowed) if (k in patch) cur[k] = String(patch[k] ?? "").slice(0, 300);
  await fs.writeFile(path.join(dir, ".workbench.json"), JSON.stringify(cur, null, 2) + "\n");
  return cur;
}

// ---------- agents (.claude/agents/<name>.md) and skills (.claude/skills/<name>/SKILL.md) ----------
function parseFront(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta = {};
  if (m) for (const line of m[1].split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return { meta, body: (m ? m[2] : text).trim() };
}
const oneLine = (s) => String(s ?? "").replace(/\s+/g, " ").trim();

async function listAgents(project) {
  const dir = path.join(await projectDir(project), ".claude", "agents");
  if (!exists(dir)) return [];
  const files = (await fs.readdir(dir)).filter((f) => f.endsWith(".md"));
  return Promise.all(files.map(async (f) => {
    const { meta, body } = parseFront(await fs.readFile(path.join(dir, f), "utf8"));
    return { name: meta.name || f.replace(/\.md$/, ""), description: meta.description || "", tools: meta.tools || "", model: meta.model || "", prompt: body };
  }));
}
async function saveAgent(project, a) {
  if (!safeName(a.name)) throw httpError(400, "Agent name: letters, numbers, - _ only");
  if (!a.description || !a.prompt) throw httpError(400, "Description and instructions are required");
  const front = [`name: ${a.name}`, `description: ${oneLine(a.description)}`];
  if (a.tools) front.push(`tools: ${oneLine(a.tools)}`);
  if (a.model) front.push(`model: ${oneLine(a.model)}`);
  const dir = path.join(await projectDir(project), ".claude", "agents");
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, `${a.name}.md`), `---\n${front.join("\n")}\n---\n\n${a.prompt.trim()}\n`);
}

async function listSkills(project) {
  const dir = path.join(await projectDir(project), ".claude", "skills");
  if (!exists(dir)) return [];
  const out = [];
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name, "SKILL.md");
    if (e.isDirectory() && exists(f)) {
      const { meta, body } = parseFront(await fs.readFile(f, "utf8"));
      out.push({ name: meta.name || e.name, description: meta.description || "", prompt: body });
    }
  }
  return out;
}
async function saveSkill(project, s) {
  if (!safeName(s.name)) throw httpError(400, "Skill name: letters, numbers, - _ only");
  if (!s.description || !s.prompt) throw httpError(400, "Description and instructions are required");
  const dir = path.join(await projectDir(project), ".claude", "skills", s.name);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, "SKILL.md"), `---\nname: ${s.name}\ndescription: ${oneLine(s.description)}\n---\n\n${s.prompt.trim()}\n`);
}

// ---------- git ----------
async function gitStatus(project) {
  const dir = await projectDir(project);
  if (!exists(path.join(dir, ".git"))) return { repo: false };
  const r = await git(dir, ["status", "--porcelain=v1", "-b", "-uall"]);
  const lines = r.out.split("\n").filter(Boolean);
  const head = lines.shift() || "";
  const staged = [], unstaged = [];
  for (const l of lines) {
    const x = l[0], y = l[1];
    let file = l.slice(3);
    if (file.length > 1 && file.startsWith('"') && file.endsWith('"')) file = file.slice(1, -1);
    if (x === "?" && y === "?") { unstaged.push({ file, code: "A", untracked: true }); continue; }
    if (x !== " " && x !== "?") staged.push({ file, code: x });
    if (y !== " ") unstaged.push({ file, code: y });
  }
  const ahead = +(head.match(/ahead (\d+)/)?.[1] || 0), behind = +(head.match(/behind (\d+)/)?.[1] || 0);
  const branch = head.replace(/^## /, "").split("...")[0].replace(/^No commits yet on /, "");
  const conflicts = (await git(dir, ["diff", "--name-only", "--diff-filter=U"])).out.split("\n").filter(Boolean);
  const rr = await git(dir, ["remote", "get-url", "origin"]);
  const remote = rr.code === 0 ? rr.out.trim() : "";
  return { repo: true, branch, ahead, behind, staged, unstaged, conflicts, remote };
}
const cleanFiles = (arr) => {
  if (!Array.isArray(arr) || !arr.length) throw httpError(400, "No files given");
  for (const f of arr) if (typeof f !== "string" || f.startsWith("-") || f.includes("\0")) throw httpError(400, "Bad file name");
  return arr;
};
async function gitDiff(project, file, staged) {
  const dir = await projectDir(project);
  if (file && (file.startsWith("-") || file.includes("\0"))) throw httpError(400, "Bad file name");
  const args = ["diff", "--no-color"];
  if (staged) args.push("--cached");
  if (file) args.push("--", file);
  let out = (await git(dir, args)).out;
  if (!out && file && !staged) { // untracked file: show its content as additions
    try { out = (await fs.readFile(path.join(dir, file), "utf8")).split("\n").map((l) => "+" + l).join("\n"); } catch {}
  }
  return { diff: out.slice(0, 200_000) };
}
async function gitAction(project, action, body) {
  const dir = await projectDir(project);
  let r;
  switch (action) {
    case "stage": r = await git(dir, ["add", "--", ...cleanFiles(body.files)]); break;
    case "unstage": r = await git(dir, ["restore", "--staged", "--", ...cleanFiles(body.files)]); break;
    case "stage-all": r = await git(dir, ["add", "-A"]); break;
    case "commit":
      if (!oneLine(body.message)) throw httpError(400, "Write a commit message first");
      r = await git(dir, ["commit", "-m", String(body.message)]); break;
    case "fetch": r = await git(dir, ["fetch", "--all", "--prune"]); break;
    case "pull": r = await git(dir, ["pull", "--no-rebase"]); break;
    case "push": {
      r = await git(dir, ["push", "-u", "origin", "HEAD"]); break;
    }
    case "checkout":
      if (!safeBranch(body.branch)) throw httpError(400, "Bad branch name");
      r = await git(dir, body.create ? ["checkout", "-b", body.branch] : ["checkout", body.branch]); break;
    case "merge":
      if (!safeBranch(body.branch)) throw httpError(400, "Bad branch name");
      r = await git(dir, ["merge", "--no-edit", body.branch]); break;
    case "merge-abort": r = await git(dir, ["merge", "--abort"]); break;
    default: throw httpError(404, "Unknown git action");
  }
  return { ok: r.code === 0, output: r.out.trim() };
}
async function gitBranches(project) {
  const dir = await projectDir(project);
  const r = await git(dir, ["branch", "--format=%(HEAD)|%(refname:short)"]);
  return r.out.split("\n").filter(Boolean).map((l) => ({ current: l[0] === "*", name: l.slice(2) }));
}
async function gitLog(project) {
  const dir = await projectDir(project);
  const r = await git(dir, ["log", "-20", "--format=%h|%s|%cr"]);
  return r.out.split("\n").filter(Boolean).map((l) => { const [hash, subject, when] = l.split("|"); return { hash, subject, when }; });
}

// ---------- chat: stream the claude CLI as server-sent events ----------
async function chat(req, res, { project, prompt, sessionId, agent, permissionMode }) {
  const cwd = await projectDir(project);
  if (!prompt || typeof prompt !== "string") throw httpError(400, "Empty prompt");
  const modes = ["default", "acceptEdits", "plan"]; // bypassPermissions deliberately not offered
  const mode = modes.includes(permissionMode) ? permissionMode : "acceptEdits";

  const args = ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", mode];
  if (sessionId && /^[0-9a-f-]{8,}$/i.test(sessionId)) args.push("--resume", sessionId);
  const finalPrompt = agent && safeName(agent) ? `Use the ${agent} subagent for this task:\n\n${prompt}` : prompt;

  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  // shell is needed on Windows because `claude` is a .cmd shim; the prompt goes via stdin, never the command line.
  const child = spawn(CLAUDE_BIN, args, { cwd, shell: WIN, windowsHide: true });
  child.stdin.on("error", () => {});
  child.stdin.end(finalPrompt);

  let buf = "";
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try { send(JSON.parse(line)); } catch { send({ type: "raw", text: line }); }
    }
  });
  child.stderr.on("data", (d) => send({ type: "stderr", text: String(d) }));
  child.on("error", (e) => {
    send({ type: "fatal", text: `Could not start "${CLAUDE_BIN}": ${e.message}. Install Claude Code (npm i -g @anthropic-ai/claude-code) and run "claude" once to log in.` });
    res.end();
  });
  child.on("close", (code) => { send({ type: "done", code }); res.end(); });
  res.on("close", () => { if (child.exitCode === null) child.kill(); });
}

// ---------- preview: run the project's dev server and report its URL ----------
const previews = new Map(); // project -> { child, url, log[], command }

// Empty CI breaks Expo's env parser ("is not a boolean"), so remove it instead of blanking it.
function previewEnv() {
  const env = { ...process.env, BROWSER: "none" };
  delete env.CI;
  return env;
}
async function previewPlan(dir, stack) {
  const wb = await readWb(dir);
  if (wb.previewCommand) return { kind: "custom", command: wb.previewCommand };
  const t = stack.tags;
  const s = stack.scripts || {};
  if (t.includes("Expo")) return { kind: "expo", command: "npx expo start --web" };
  if (t.includes("Vite")) return { kind: "vite", command: s.dev ? "npm run dev" : "npx vite" };
  if (t.includes("Cloudflare")) return { kind: "worker", command: s.dev ? "npm run dev" : "npx wrangler dev" };
  if (stack.hasPackage && s.dev) return { kind: "node", command: "npm run dev" };
  if (stack.hasPackage && s.start) return { kind: "node", command: "npm start" };
  if (t.includes("Static")) return { kind: "static", command: null };
  if (t.includes("Android/Gradle")) return { kind: "android", command: null };
  return { kind: "none", command: null };
}
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (WIN) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true });
    else process.kill(-child.pid, "SIGTERM");
  } catch {}
}
// Turn a dead dev server's log into a plain-English reason, plus an optional one-click fix (only "npx expo install ..." is ever offered).
function diagnosePreview(p) {
  const text = p.log.join("\n");
  const inst = text.match(/^\s*(npx expo install [\w@^~.\/ -]+)$/m);
  if (/required\s+dependencies installed/i.test(text) && inst) return { error: "Web support packages are missing from this project (react-dom / react-native-web).", fix: inst[1].trim() };
  if (/EADDRINUSE|already in use|Port \d+ is (?:running|being used)/i.test(text)) return { error: "The dev server's port is already in use. Stop the other dev server (or close the other terminal) and retry." };
  if (/not found|not recognized|ENOENT/i.test(text)) return { error: "A tool needed to start the preview is not installed or not on PATH. See the console for which one." };
  if (/npm install failed/.test(text) || /ERESOLVE|npm ERR!/.test(text)) return { error: "Installing the project's packages failed. See the console, fix the problem, then retry." };
  const last = p.log.filter((l) => /error/i.test(l) && !/^\s+at /.test(l)).pop();
  return { error: "The dev server stopped before it was ready." + (last ? " " + last.trim().slice(0, 200) : " See the console for details.") };
}
async function previewStatus(project) {
  const dir = await projectDir(project);
  const stack = await detectStack(dir);
  const plan = await previewPlan(dir, stack);
  const p = previews.get(project);
  const running = !!p && p.child.exitCode === null;
  let url = running ? p.url : null;
  if (plan.kind === "static") url = `/s/${encodeURIComponent(project)}/`;
  const failed = !!p && !running && p.child.exitCode !== null && !p.url;
  const diag = failed ? diagnosePreview(p) : null;
  return { plan, running: running || plan.kind === "static", url, expo: p?.expo || null, log: p ? p.log.slice(-60) : [], error: diag?.error || null, fix: diag?.fix || null };
}
async function previewStart(project, { fix } = {}) {
  const dir = await projectDir(project);
  const stack = await detectStack(dir);
  const plan = await previewPlan(dir, stack);
  if (plan.kind === "static") return previewStatus(project);
  if (!plan.command) throw httpError(400, plan.kind === "android" ? "Android projects run from the Emulator screen, not the web preview." : "Nothing to run for this project.");
  const old = previews.get(project);
  if (old && old.child.exitCode === null) return previewStatus(project);
  if (fix) {
    const cmd = old && diagnosePreview(old).fix;
    if (!cmd) throw httpError(400, "No automatic fix available.");
    const entry = { child: { exitCode: null, pid: 0, kill() {} }, url: null, log: [`$ ${cmd}`] };
    previews.set(project, entry);
    const r = await run("npx", cmd.split(/\s+/).slice(1), dir, { shell: WIN });
    entry.log.push(...r.out.split("\n").slice(-15));
    if (r.code !== 0) { entry.child = { exitCode: 1 }; entry.log.push("npm install failed"); return previewStatus(project); }
  }
  if (stack.hasPackage && !exists(path.join(dir, "node_modules"))) {
    const entry = { child: { exitCode: null, pid: 0, kill() {} }, url: null, log: ["Installing packages (npm install)..."] };
    previews.set(project, entry);
    const inst = await run("npm", ["install"], dir, { shell: WIN });
    entry.log.push(...inst.out.split("\n").slice(-15));
    if (inst.code !== 0) { entry.child = { exitCode: 1 }; entry.log.push("npm install failed"); return previewStatus(project); }
  }
  const child = spawn(plan.command, { cwd: dir, shell: true, detached: !WIN, windowsHide: true, env: previewEnv() });
  const entry = { child, url: null, log: [`$ ${plan.command}`], command: plan.command };
  previews.set(project, entry);
  const onData = (d) => {
    for (const line of String(d).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n/)) {
      if (!line.trim()) continue;
      entry.log.push(line);
      if (entry.log.length > 300) entry.log.shift();
      const ex = line.match(/exp:\/\/[^\s]+/);
      if (ex) entry.expo = ex[0];
      const m = line.match(/https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):\d+[^\s]*/);
      if (m && !entry.url) entry.url = m[0].replace("[::1]", "localhost").replace(/[)\]'"]+$/, "");
    }
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", onData);
  child.on("close", (c) => entry.log.push(`(process ended, code ${c})`));
  return previewStatus(project);
}
function previewStop(project) {
  const p = previews.get(project);
  if (p) killTree(p.child);
  return { ok: true };
}
process.on("exit", () => { for (const p of previews.values()) killTree(p.child); });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(0));

// ---------- designs: self-contained HTML files Claude writes into <project>/design ----------
async function listDesigns(project) {
  const dir = path.join(await projectDir(project), "design");
  if (!exists(dir)) return [];
  const files = (await fs.readdir(dir)).filter((f) => /\.html?$/i.test(f));
  return Promise.all(files.map(async (f) => ({ file: f, modified: (await fs.stat(path.join(dir, f))).mtimeMs })))
    .then((a) => a.sort((x, y) => y.modified - x.modified));
}

// ---------- system check ----------
async function systemCheck() {
  const ver = async (name, cmd, args, opts) => {
    const r = await run(cmd, args, undefined, opts);
    return { name, ok: r.code === 0, detail: r.code === 0 ? r.out.trim().split("\n")[0].slice(0, 80) : "not found" };
  };
  const adb = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(os.homedir(), WIN ? "AppData/Local/Android/Sdk" : (process.platform === "darwin" ? "Library/Android/sdk" : "Android/Sdk"));
  return [
    await ver("Claude CLI", CLAUDE_BIN, ["--version"], { shell: WIN }),
    await ver("Git", "git", ["--version"]),
    await ver("Node", "node", ["--version"]),
    await ver("npm", "npm", ["--version"], { shell: WIN }),
    { name: "Android SDK", ok: exists(adb), detail: exists(adb) ? adb : "not found (needed only for Kotlin emulator)" },
  ];
}


// ---------- database viewer routes ----------
async function dbCtx(project) {
  const dir = await projectDir(project), wb = await readWb(dir);
  if (!wb.supabaseRef) throw httpError(400, "Link a Supabase project first (Project links).");
  return { dir, ref: wb.supabaseRef, prod: (wb.supabaseEnv || "production") === "production" };
}
async function dbRoutes(req, res, m, project, action, url) {
  const { ref, prod } = await dbCtx(project);
  const q = url.searchParams;
  const doMask = q.get("mask") !== "0";
  const schema = q.get("schema") || "public";
  if (m === "GET") {
    if (action === "status") return json(res, 200, { ref, prod, unlocked: db.isUnlocked(project), schemas: await db.schemas(ref) });
    if (action === "tables") return json(res, 200, await db.tables(ref, schema));
    if (action === "rows") return json(res, 200, await db.rows(ref, { schema, table: q.get("table"), filter: q.get("filter"), sort: q.get("sort"), dir: q.get("dir"), limit: q.get("limit"), offset: q.get("offset") }, doMask));
    if (action === "structure") return json(res, 200, await db.structure(ref, schema, q.get("table")));
    if (action === "policies") return json(res, 200, await db.policies(ref, schema, q.get("table")));
    if (action === "migrations") return json(res, 200, await db.migrations(ref));
  }
  if (m === "POST") {
    const body = await readBody(req);
    if (action === "query") return json(res, 200, await db.runRead(ref, project, body.sql, body.mask !== false));
    if (action === "unlock") {
      let expected = ref;
      try { expected = (await integ.sbProjects()).find((x) => x.ref === ref)?.name || ref; } catch {}
      db.unlock(project, String(body.typed || ""), expected);
      await db.audit({ project, ref, kind: "unlock" });
      return json(res, 200, { ok: true, minutes: 15 });
    }
    if (action === "lock") { db.lock(project); return json(res, 200, { ok: true }); }
    if (action === "preview") return json(res, 200, await db.previewWrite(ref, project, body.sql));
    if (action === "write") return json(res, 200, { rows: await db.runWrite(ref, project, body.sql, body.confirm) });
  }
  return json(res, 404, { error: "Not found" });
}

// ---------- diagram routes ----------
async function diagramRoutes(req, res, m, project, type) {
  const dir = await projectDir(project);
  const build = async (t) => {
    if (t === "arch") return dg.architecture(dir, project);
    if (t === "tree") return dg.folderTree(dir, project);
    if (t === "imports") return dg.importGraph(dir, project);
    if (t === "routes") return dg.routeMap(dir, project);
    if (t === "android") return dg.androidModules(dir, project);
    if (t === "deploy") {
      const rr = exists(path.join(dir, ".git")) ? await git(dir, ["remote", "get-url", "origin"]) : { code: 1 };
      return dg.deploymentMap(project, await readWb(dir), rr.code === 0 ? rr.out.trim().replace(/^.*github\.com[:/]/, "").replace(/\.git$/, "") : "");
    }
    if (t === "erd") { const { ref } = await dbCtx(project); return dg.erd(await db.tables(ref), await db.foreignKeys(ref)); }
    throw httpError(404, "Unknown diagram type");
  };
  if (m === "GET") return json(res, 200, await build(type));
  if (m === "POST" && type === "save") {
    const t = (await readBody(req)).type;
    const d = await build(t);
    const out = path.join(dir, "docs", "diagrams");
    await fs.mkdir(out, { recursive: true });
    await fs.writeFile(path.join(out, `${t}.md`), `# ${d.title}\n\n` + dg.toMermaid(d));
    return json(res, 200, { saved: `docs/diagrams/${t}.md` });
  }
  return json(res, 404, { error: "Not found" });
}

// ---------- android routes ----------
async function androidRoutes(req, res, m, project, action) {
  const dir = await projectDir(project);
  const serial = new URL(req.url, "http://x").searchParams.get("serial") || "";
  if (m === "GET" && action === "status") return json(res, 200, await droid.status(dir));
  if (m === "GET" && action === "screenshot") { const png = await droid.screenshot(serial); res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }); return res.end(png); }
  if (m === "GET" && action === "size") return json(res, 200, await droid.screenSize(serial) || {});
  if (m === "GET" && action === "logcat") return droid.logcat(res, serial);
  if (m === "POST" && action === "build") return droid.build(res, dir, serial);
  if (m === "POST") {
    const body = await readBody(req);
    if (action === "boot") return json(res, 200, droid.boot(body.avd));
    if (action === "stop") return json(res, 200, { ok: await droid.stop(body.serial) });
    if (action === "input") { await droid.input(body.serial, body); return json(res, 200, { ok: true }); }
    if (action === "launch") { const r = await droid.launch(body.serial, dir); return json(res, 200, { ok: r.code === 0, output: r.out.trim() }); }
  }
  return json(res, 404, { error: "Not found" });
}

// ---------- routing ----------
async function serveFile(res, base, rel, extraHeaders = {}) {
  const file = path.resolve(base, rel);
  if (file !== base && !file.startsWith(base + path.sep)) throw httpError(403, "Forbidden");
  if (base !== PUBLIC && path.relative(base, file).split(path.sep).some((s) => s.startsWith(".") || s === "node_modules")) throw httpError(403, "Forbidden");
  let target = file;
  if (exists(target) && statSync(target).isDirectory()) target = path.join(target, "index.html");
  const data = await fs.readFile(target);
  res.writeHead(200, { "content-type": MIME[path.extname(target).toLowerCase()] || "application/octet-stream", ...extraHeaders });
  res.end(data);
}

const server = http.createServer(async (req, res) => {
  try {
    if (!originAllowed(req)) return json(res, 403, { error: "Forbidden origin" });
    const url = new URL(req.url, `http://${req.headers.host}`);
    const parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const m = req.method;

    if (parts[0] === "api") {
      const [, a, p, b, c] = parts;
      if (m === "GET" && a === "system") return json(res, 200, await systemCheck());
      if (m === "GET" && a === "templates") return json(res, 200, Object.entries(templates).map(([id, t]) => ({ id, label: t.label })));
      if (a === "projects" && !p) {
        if (m === "GET") return json(res, 200, await listProjects());
        if (m === "POST") return json(res, 201, await createProject(await readBody(req)));
      }
      if (a === "projects" && p === "pick-folder" && m === "POST") return json(res, 200, { path: await pickFolder() });
      if (a === "projects" && p === "open" && m === "POST") return json(res, 201, await openProject(await readBody(req)));
      if (a === "projects" && p && !b) {
        if (m === "DELETE") { await removeProject(p); return json(res, 200, { ok: true }); }
      }
      if (a === "projects" && p && b === "overview" && m === "GET") return json(res, 200, await overview(p));
      if (a === "projects" && p && b === "links") {
        const dir = await projectDir(p);
        if (m === "GET") {
          const wb = await readWb(dir);
          const rr = exists(path.join(dir, ".git")) ? await git(dir, ["remote", "get-url", "origin"]) : { code: 1 };
          const remote = rr.code === 0 ? rr.out.trim() : "";
          return json(res, 200, { ...wb, remote });
        }
        if (m === "PUT") return json(res, 200, await writeWb(dir, await readBody(req)));
      }
      if (a === "projects" && p && b === "agents") {
        if (m === "GET") return json(res, 200, await listAgents(p));
        if (m === "POST") { await saveAgent(p, await readBody(req)); return json(res, 201, { ok: true }); }
        if (m === "DELETE" && safeName(c)) { await fs.rm(path.join(await projectDir(p), ".claude", "agents", `${c}.md`), { force: true }); return json(res, 200, { ok: true }); }
      }
      if (a === "projects" && p && b === "skills") {
        if (m === "GET") return json(res, 200, await listSkills(p));
        if (m === "POST") { await saveSkill(p, await readBody(req)); return json(res, 201, { ok: true }); }
        if (m === "DELETE" && safeName(c)) { await fs.rm(path.join(await projectDir(p), ".claude", "skills", c), { recursive: true, force: true }); return json(res, 200, { ok: true }); }
      }
      if (a === "projects" && p && b === "git") {
        if (m === "GET" && c === "status") return json(res, 200, await gitStatus(p));
        if (m === "GET" && c === "branches") return json(res, 200, await gitBranches(p));
        if (m === "GET" && c === "log") return json(res, 200, await gitLog(p));
        if (m === "GET" && c === "diff") return json(res, 200, await gitDiff(p, url.searchParams.get("file"), url.searchParams.get("staged") === "1"));
        if (m === "POST" && c) return json(res, 200, await gitAction(p, c, await readBody(req)));
      }
      if (a === "projects" && p && b === "preview") {
        if (m === "GET") return json(res, 200, await previewStatus(p));
        if (m === "POST" && c === "start") return json(res, 200, await previewStart(p, await readBody(req)));
        if (m === "POST" && c === "stop") return json(res, 200, previewStop(p));
      }
      if (a === "projects" && p && b === "designs" && m === "GET") return json(res, 200, await listDesigns(p));
      if (a === "accounts") {
        const cfg = await loadConfig();
        if (m === "GET" && !p) return json(res, 200, { accounts: await integ.status(cfg), storage: secretBackend() });
        if (m === "GET" && p === "github" && b === "repos") return json(res, 200, await integ.ghRepos());
        if (m === "GET" && p === "supabase" && b === "projects") return json(res, 200, await integ.sbProjects());
        if (m === "GET" && p === "cloudflare" && b === "projects") return json(res, 200, await integ.cfProjects(cfg));
        if (m === "PUT" && p) { const r = await integ.connect(p, (await readBody(req)).token, cfg); await saveConfig(cfg); return json(res, 200, r); }
        if (m === "DELETE" && p) { await integ.disconnect(p, cfg); await saveConfig(cfg); return json(res, 200, { ok: true }); }
      }
      if (a === "projects" && p && b === "github") {
        const dir = await projectDir(p), wb = await readWb(dir);
        const g = await gitStatus(p);
        const repo = wb.githubRepo || g.remote?.match(/github\.com[:/](.+?)(\.git)?$/)?.[1];
        if (m === "GET") return json(res, 200, await integ.ghInfo(repo, g.branch));
        if (m === "POST" && c === "pr") return json(res, 200, await integ.ghCreatePr(repo, await readBody(req)));
      }
      if (a === "projects" && p && b === "db") return await dbRoutes(req, res, m, p, c, url);
      if (a === "projects" && p && b === "diagrams") return await diagramRoutes(req, res, m, p, c);
      if (a === "projects" && p && b === "android") return await androidRoutes(req, res, m, p, c);
      if (a === "chat" && m === "POST") return await chat(req, res, await readBody(req));
      return json(res, 404, { error: "Not found" });
    }

    // Static preview of a project folder: /s/<project>/...
    if (parts[0] === "s" && parts[1]) {
      const dir = await projectDir(parts[1]);
      return await serveFile(res, dir, parts.slice(2).join("/"), { "cache-control": "no-store" });
    }
    // Designs Claude wrote: /d/<project>/<file>. Sandboxed so a design can never reach the workbench API.
    if (parts[0] === "d" && parts[1]) {
      const dir = path.join(await projectDir(parts[1]), "design");
      return await serveFile(res, dir, parts.slice(2).join("/"), {
        "cache-control": "no-store",
        "content-security-policy": "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data: https:",
      });
    }

    const rel = url.pathname === "/" ? "index.html" : parts.join("/");
    return await serveFile(res, PUBLIC, rel);
  } catch (e) {
    if (res.headersSent) return res.end();
    if (e.code === "ENOENT") return json(res, 404, { error: "Not found" });
    json(res, e.status || 500, { error: e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Claude Workbench running at http://localhost:${PORT}`);
  console.log(`Projects folder: ${ROOT}`);
});
