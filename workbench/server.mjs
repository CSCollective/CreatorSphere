// Claude Workbench: local server. Zero dependencies. Run: node server.mjs
// Wraps the official `claude` CLI so your logged-in subscription does the work.

import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync, statSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import { templates, renderTemplate } from "./templates.mjs";
import * as integ from "./integrations.mjs";
import { getSecret, setSecret, deleteSecret } from "./secrets.mjs";
import * as cs from "./creatorsphere.mjs";
import * as db from "./db.mjs";
import { JOB_CLASSES, MODEL_TABLE, validModel, modelFor, resolveModel, spawnClaude } from "./models.mjs";
import * as dg from "./diagrams.mjs";
import { createItemStore } from "./items.mjs";
import { MODES, parseTasks, buildDigest, digestHash, preface, createMasterStore } from "./master.mjs";
import { EventEmitter } from "node:events";
import * as droid from "./android.mjs";
import { backend as secretBackend } from "./secrets.mjs";

const PORT = Number(process.env.PORT || 4777);
const HOST = "127.0.0.1"; // never expose this beyond your own machine
const HOME = path.join(os.homedir(), "ClaudeWorkbench");
const ROOT = process.env.WORKBENCH_PROJECTS || path.join(HOME, "projects");
const CONFIG = path.join(HOME, "config.json");
const DESIGN_KIT = path.join(path.dirname(fileURLToPath(import.meta.url)), "design-system");
const UPLOADS = path.join(HOME, "uploads"); // files attached in chats live here, outside every project
const itemStore = createItemStore(path.join(HOME, "items.json"));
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

const readRaw = (req, max) =>
  new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on("data", (c) => { size += c.length; if (size > max) reject(httpError(413, "Body too large")); else chunks.push(c); }); // the rest drains unread
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });

// Block other websites from driving this server (CSRF / DNS rebinding).
function originAllowed(req) {
  const host = req.headers.host || "";
  if (host !== `localhost:${PORT}` && host !== `127.0.0.1:${PORT}`) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  // Sandboxed project previews (/s, /d) have an opaque origin; let them fetch their own files, never the API.
  if (origin === "null" && (req.method === "GET" || req.method === "HEAD") && /^\/[sd]\//.test(req.url)) return true;
  return origin === `http://localhost:${PORT}` || origin === `http://127.0.0.1:${PORT}`;
}

// Run a command with an argument list (no shell, so messages and file names are never interpreted).
function run(cmd, args, cwd, { shell = false, input, env } = {}) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(cmd, args, { cwd, shell, windowsHide: true, ...(env ? { env: { ...process.env, ...env } } : {}) }); } catch (e) { return resolve({ code: -1, out: String(e.message) }); }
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
// Network git (push/pull/fetch): use the connected GitHub token for github.com remotes, passed by env only.
async function gitNet(dir, args) {
  const token = await getSecret("github").catch(() => "");
  const env = { GIT_TERMINAL_PROMPT: "0" };
  if (token) {
    const cfg = [["credential.helper", ""], ["http.https://github.com/.extraheader", "AUTHORIZATION: basic " + Buffer.from("x-access-token:" + token).toString("base64")],
      ["url.https://github.com/.insteadOf", "git@github.com:"], ["url.https://github.com/.insteadOf", "ssh://git@github.com/"]];
    env.GIT_CONFIG_COUNT = String(cfg.length);
    cfg.forEach(([k, v], i) => { env[`GIT_CONFIG_KEY_${i}`] = k; env[`GIT_CONFIG_VALUE_${i}`] = v; });
  }
  const r = await run("git", args, dir, { env });
  if (token) r.out = r.out.split(token).join("***").split(env.GIT_CONFIG_VALUE_1 || "\0").join("***");
  if (r.code !== 0) r.out = friendlyGitError(r.out, !!token);
  return r;
}
function friendlyGitError(out, hasToken) {
  if (/Authentication failed|could not read Username|Permission denied|403|401|Invalid username or password|publickey/i.test(out))
    return hasToken ? "Your GitHub token can't push. Create a token with Contents: Read and write (fine-grained) or the repo scope (classic) in Settings." : "Git needs a login for this remote. Connect GitHub in Settings and try again.";
  if (/'origin' does not appear|No such remote/i.test(out)) return "No remote is set up yet. Create a GitHub repo or add a remote first.";
  if (/Repository not found|does not appear to be a git repository/i.test(out)) return "That remote repository wasn't found, or your GitHub account can't see it.";
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(out)) return "The remote has newer commits. Pull first, then push again.";
  if (/no upstream|has no tracking|No remote repository specified|No configured push/i.test(out)) return "No remote is set up yet. Create a GitHub repo or add a remote first.";
  if (/Could not resolve host|unable to access/i.test(out)) return "Couldn't reach the remote. Check your internet connection.";
  return out;
}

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
const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
async function readJsonObj(f) { try { const v = JSON.parse(await fs.readFile(f, "utf8")); return isObj(v) ? v : null; } catch { return null; } }
// A torn or odd main file falls back to the last good copy (.bak), then to an empty registry.
async function loadConfig() {
  return (await readJsonObj(CONFIG)) || (await readJsonObj(CONFIG + ".bak")) || { projects: [] };
}
// All config writes go through one queue; each write is atomic (temp file, then rename).
let cfgQueue = Promise.resolve();
const cfgLock = (fn) => { const r = cfgQueue.then(fn); cfgQueue = r.catch(() => {}); return r; };
async function writeConfig(c) {
  await fs.mkdir(HOME, { recursive: true });
  const tmp = `${CONFIG}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(c, null, 2));
  await fs.rename(tmp, CONFIG);
  await fs.copyFile(CONFIG, CONFIG + ".bak").catch(() => {}); // last good copy, used if the main file is torn
}
const saveConfig = (c) => cfgLock(() => writeConfig(c));
// Read-modify-write inside the lock: fn mutates cfg (and may return a value).
const updateConfig = (fn) => cfgLock(async () => { const cfg = await loadConfig(); const r = await fn(cfg); await writeConfig(cfg); return r; });

// Per-pass import timeout: config.importTimeoutMs (10 s to 30 min), default 300 s.
const importTimeout = (cfg) => (Number.isInteger(cfg?.importTimeoutMs) && cfg.importTimeoutMs >= 10000 && cfg.importTimeoutMs <= 1800000 ? cfg.importTimeoutMs : 300000);

const CLASS_INFO = {
  build: ["Build", "chat, SQL, project analysis, PR drafts, conflict fixes"],
  design: ["Design", "design create and update"],
  fetch: ["Fetch", "artifact pull, list and import"],
  mechanical: ["Mechanical", "commit messages, diagram explanations"],
  plan: ["Plan", "chat in plan mode: architecture and multi-step plans"],
};
function modelsView(cfg) {
  return { classes: JOB_CLASSES.map((id) => ({ id, label: CLASS_INFO[id][0], jobs: CLASS_INFO[id][1], default: MODEL_TABLE[id], override: validModel(cfg?.models?.[id]), effective: modelFor(id, cfg) })) };
}
async function setModel({ id, model }) {
  if (!JOB_CLASSES.includes(id)) throw httpError(400, "Unknown job class");
  if (model !== "" && !validModel(model)) throw httpError(400, "Not a model name");
  return modelsView(await updateConfig((cfg) => {
    const models = isObj(cfg.models) ? cfg.models : {};
    if (model === "") delete models[id]; else models[id] = model;
    cfg.models = models;
  }).then(async () => loadConfig()));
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

async function siteDir() {
  return cs.resolveSite((await loadConfig()).creatorsphere?.repo, APP_DIR);
}

// A cs-* template needs the CreatorSphere item it publishes to: an existing id, or a fresh draft.
async function linkItem(t, link) {
  const what = t.kind === "product" ? "listing" : "portfolio entry";
  if (!link || link.kind !== t.kind) throw httpError(400, `That template links a ${what}.`);
  return link;
}

async function createProject({ name, template, creatorsphere: link }) {
  if (!safeName(name)) throw httpError(400, "Name: letters, numbers, . _ - only");
  const dir = path.join(ROOT, name);
  if (exists(dir) || (await allProjects()).has(name)) throw httpError(409, "A project with that name already exists");
  const t = templates[template];
  if (!t) throw httpError(400, "Unknown template");
  let csId;
  if (t.kind) {
    link = await linkItem(t, link);
    if (link.draft) csId = (await cs.saveItem(t.kind, null, t.kind === "product" ? { name } : { title: name }, false)).id;
    else {
      const cat = await cs.catalog();
      if (!(cat[t.kind === "product" ? "products" : "projects"] || []).some((x) => x.id === link.id)) throw httpError(404, "That item isn't yours.");
      csId = link.id;
    }
  }
  try {
    const files = renderTemplate(template, { name, csId });
    for (const [rel, content] of Object.entries(files)) {
      const file = path.join(dir, rel);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content);
    }
    await fs.mkdir(path.join(dir, ".claude", "agents"), { recursive: true });
    if (t.kind) await cs.syncContract(dir, await siteDir());
    for (const a of [["init", "-b", "main"], ["add", "-A"]]) {
      const r = await git(dir, a);
      if (r.code !== 0) throw httpError(500, `git ${a[0]} failed: ${String(r.out).trim().slice(0, 200)}`);
    }
    await git(dir, ["commit", "-m", `Initial commit from ${template} template`]); // may fail without a git identity; the project still works
  } catch (e) {
    // dir did not exist when we started, so it is ours to remove; also drop the draft we made.
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    if (link?.draft && csId) await cs.deleteItem(t.kind, csId).catch(() => {});
    throw e;
  }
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
  await updateConfig((cfg) => { cfg.projects = (cfg.projects || []).filter((x) => x.name !== n).concat({ name: n, path: dir }); });
  return summarise(n, dir);
}

async function removeProject(name) {
  if (!((await loadConfig()).projects || []).some((x) => x.name === name)) throw httpError(400, "Only opened folders can be removed from the list. Projects inside the projects folder are deleted by hand.");
  await removeAllItems(name); // parts and their CreatorSphere rows first; a failure keeps the project
  const gone = await updateConfig((cfg) => { const b = (cfg.projects || []).length; cfg.projects = (cfg.projects || []).filter((x) => x.name !== name); return b === cfg.projects.length; });
  if (gone) throw httpError(400, "Only opened folders can be removed from the list. Projects inside the projects folder are deleted by hand.");
}

async function overview(name) {
  const dir = await projectDir(name);
  const contract = await cs.syncContract(dir, await siteDir()); // each time a project opens
  for (const it of await itemStore.list(name).catch(() => [])) await refreshPartFiles(name, it); // listing and portfolio parts get CONTRACT.md and their row's details
  const stack = await detectStack(dir);
  const claudeMd = exists(path.join(dir, "CLAUDE.md"));
  const log = exists(path.join(dir, ".git")) ? (await git(dir, ["log", "-1", "--format=%cr"])).out.trim() : "";
  const branches = exists(path.join(dir, ".git")) ? (await git(dir, ["branch", "--list"])).out.split("\n").filter(Boolean).length : 0;
  return {
    name, path: dir, stack, claudeMd, files: await countFiles(dir), lastCommit: log, branches,
    tree: await tree(dir, 2), preview: await previewPlan(dir, stack),
    contract, agents: (await listAgents(name)).length, skills: (await listSkills(name)).length,
  };
}

// ---------- per-project settings (.workbench.json: links, preview command; never secrets) ----------
async function readWb(dir) {
  try {
    const v = JSON.parse(await fs.readFile(path.join(dir, ".workbench.json"), "utf8"));
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch { return {}; }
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
  if (a.model && !validModel(a.model)) throw httpError(400, "Not a model name");
  if (a.model) front.push(`model: ${a.model}`);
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

// ---------- apps inside a project (monorepo-ish) ----------
const APP_MARKERS = ["package.json", "build.gradle", "build.gradle.kts", "app.json", "wrangler.toml", "wrangler.jsonc", "index.html"];
const NOT_APPS = new Set(["design", "docs", "public", "assets", "static", "coverage", "supabase", "scripts", "test", "tests", "e2e", "android", "ios"]);
const isAppDir = (d) => APP_MARKERS.some((f) => exists(path.join(d, f)));
async function subDirs(dir) {
  try { return (await fs.readdir(dir, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.name.startsWith(".") && !SKIP.has(e.name)).map((e) => e.name); } catch { return []; }
}
async function detectBaseApps(project) {
  const dir = await projectDir(project);
  const rootApp = { id: "", name: project, kind: (await detectStack(dir)).primary, root: true };
  if (["settings.gradle", "settings.gradle.kts"].some((f) => exists(path.join(dir, f)))) return [rootApp];
  const ids = [];
  for (const n of await subDirs(dir)) {
    if (n === "apps" || n === "packages") {
      for (const c of await subDirs(path.join(dir, n))) if (isAppDir(path.join(dir, n, c))) ids.push(`${n}/${c}`);
    } else if (!NOT_APPS.has(n) && isAppDir(path.join(dir, n))) ids.push(n);
  }
  if (!ids.length) return [rootApp];
  const apps = await Promise.all(ids.slice(0, 16).map(async (id) => ({ id, name: id.split("/").pop(), kind: (await detectStack(path.join(dir, id))).primary })));
  const rootHasMarker = APP_MARKERS.filter((f) => f !== "index.html").some((f) => exists(path.join(dir, f)));
  return rootHasMarker ? [rootApp, ...apps] : apps;
}
// ---------- parts: typed items of a project, some linked to a CreatorSphere row ----------
const ITEM_LABEL = { listing: "Product Listing", portfolio: "Portfolio Entry", demo: "Demo", design: "Design/Theming", app: "App", website: "Website" };
const itemKind = (it) => (it.type === "custom" ? it.label : ITEM_LABEL[it.type]);
// Apps plus one entry per part folder; a part folder already found as an app gains its `item`.
async function detectApps(project) {
  const apps = await detectBaseApps(project);
  let items = [];
  try { items = await itemStore.list(project); } catch {}
  for (const it of items) {
    const hit = apps.find((a) => a.id === it.folder);
    if (hit) { hit.item = it; hit.kind = itemKind(it); } else apps.push({ id: it.folder, name: it.title, kind: itemKind(it), item: it });
  }
  return [{ id: MASTER_APP, name: "Master", kind: "all parts", master: true }, ...apps];
}
const esc = (t) => String(t).replace(/[<>&"]/g, "");
const STUB = (title) => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>\n<body>\n<h1>${esc(title)}</h1>\n</body></html>\n`;
// A listing starter already meets the contract (price and add-to-cart markers), so the shop frame and Publish work at once.
const LISTING_STUB = (title) => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>\n<style>body{margin:0;padding:32px;font:16px/1.5 system-ui,sans-serif}button{padding:14px 22px;font:700 15px system-ui;cursor:pointer}</style></head>\n<body>\n<h1 id="name"></h1>\n<p>Price: <span data-cs="price"></span></p>\n<button data-cs="add-to-cart" data-qty="1">Add to cart</button>\n<script>document.getElementById("name").textContent = CreatorSphere.product.name;</script>\n</body></html>\n`;
const PORTFOLIO_STUB = (title) => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>\n<style>body{margin:0;padding:32px;font:16px/1.5 system-ui,sans-serif}</style></head>\n<body>\n<h1 id="name"></h1>\n<script>document.getElementById("name").textContent = CreatorSphere.project.title;</script>\n</body></html>\n`;
const rowMd = (it, r) => it.type === "listing"
  ? `# ${r.name}\n\nCategory: ${r.cat || ""}\nPrice: ${r.price_from ? "from " : ""}${r.price_amount ?? ""}${r.digital ? " (digital)" : ""}\n\n${r.blurb || ""}\n\n${r.description || ""}\n\nSpecs:\n${(r.specs || []).map((x) => `- ${x.k}: ${x.v}`).join("\n")}\n\nThe listing has ${(r.images || []).length} image(s). Use them at runtime from CreatorSphere.product.images; do not download or copy them.\n`
  : `# ${r.title}\n\nClient: ${r.client || ""}  Year: ${r.year || ""}\n\n${r.blurb || ""}\n\nThe entry ${r.image ? "has" : "has no"} cover image. Use it at runtime from CreatorSphere.project.image.\n`;
// Claude in a part's chat can only see that folder, so the contract and the linked row's details are copied in. Best effort.
async function refreshPartFiles(project, it) {
  if (it.type !== "listing" && it.type !== "portfolio") return;
  try {
    const dir = await scopedDir(project, it.folder);
    await cs.writeContract(dir, await siteDir());
    // An untouched plain starter from the first version becomes the contract-ready one; anything edited is left alone.
    const idx = path.join(dir, "index.html");
    if ((await fs.readFile(idx, "utf8").catch(() => null)) === STUB(it.title)) await fs.writeFile(idx, it.type === "listing" ? LISTING_STUB(it.title) : PORTFOLIO_STUB(it.title));
    if (!it.cs) return;
    const list = it.cs.kind === "product" ? (await cs.crewRpc("crew_my_products")).products : (await cs.crewRpc("crew_my_projects")).projects;
    const row = (list || []).find((x) => x.id === it.cs.id);
    if (row) await fs.writeFile(path.join(dir, it.type === "listing" ? "LISTING.md" : "PORTFOLIO.md"), rowMd(it, row));
  } catch {}
}
async function createItem(project, body) {
  const dir = await projectDir(project);
  const it = await itemStore.add(project, { type: body.type, title: body.title, label: body.label, cs: body.cs });
  try {
    const target = path.resolve(dir, it.folder);
    if (!target.startsWith(dir + path.sep)) throw httpError(400, "Bad folder");
    await fs.mkdir(target, { recursive: true });
    const file = ["design", "app", "custom"].includes(it.type) ? "README.md" : "index.html";
    const content = file === "README.md" ? `# ${it.title}\n` : it.type === "listing" ? LISTING_STUB(it.title) : it.type === "portfolio" ? PORTFOLIO_STUB(it.title) : STUB(it.title);
    await fs.writeFile(path.join(target, file), content, { flag: "wx" }).catch((e) => { if (e.code !== "EEXIST") throw e; });
  } catch (e) { await itemStore.remove(project, it.id).catch(() => {}); throw e; }
  await refreshPartFiles(project, it);
  return it;
}
// Delete what a part owns on CreatorSphere. A row that is already gone counts as deleted.
async function removeRemote(it) {
  if (!it.cs) return;
  if (it.cs.kind === "demo") {
    if (((await cs.items()).demos || []).some((d) => d.id === it.cs.id)) await cs.demoAction("revoke", it.cs.id); // demos have no delete; revoking ends them
    return;
  }
  try { await cs.deleteItem(it.cs.kind, it.cs.id); } catch (e) { if (e.status !== 404) throw e; }
}
async function removeItem(project, id) {
  const it = (await itemStore.list(project)).find((x) => x.id === id);
  if (!it) throw httpError(404, "Part not found.");
  await removeRemote(it);
  await itemStore.remove(project, id);
}
// Every part of the project goes first; one failure stops the removal and names the parts.
async function removeAllItems(project) {
  const failed = [];
  for (const it of await itemStore.list(project)) {
    try { await removeRemote(it); await itemStore.remove(project, it.id); } catch (e) { failed.push(`${it.title} (${e.message})`); }
  }
  if (failed.length) throw httpError(502, "Couldn't remove: " + failed.join("; ") + ". The project stays listed.");
}
// Publish the part's index.html as the custom page of its linked product or portfolio entry, or go back to the default page.
async function itemPage(project, id, action, body = {}) {
  const it = (await itemStore.list(project)).find((x) => x.id === id);
  if (!it) throw httpError(404, "Part not found.");
  const readPage = async () => {
    const dir = await scopedDir(project, it.folder); // refuses a folder that leaves the project
    try { return await cs.inlineLocalAssets(await fs.readFile(path.join(dir, "index.html")), dir); } catch { throw httpError(400, `There is no ${it.folder}/index.html to publish yet.`); }
  };
  if (it.type === "demo") { // a demo part publishes its page as a client demo, standalone or tied to a portfolio entry
    if (action !== "publish") throw httpError(400, "Demos have no default page.");
    const link = "project_id" in body ? { project_id: body.project_id || null } : {};
    const r = await cs.publish(await readPage(), { kind: "demo", id: it.cs?.id, title: it.title, ...(it.cs ? {} : link) });
    if (!it.cs) await itemStore.update(project, id, { cs: { kind: "demo", id: r.id } });
    else if ("project_id" in link) await cs.demoAction("link", it.cs.id, link.project_id);
    return r;
  }
  if (!it.cs) throw httpError(400, "Link or create the CreatorSphere listing first.");
  if (action === "revert") return cs.clearPage(it.cs.kind, it.cs.id);
  return cs.publish(await readPage(), { kind: it.cs.kind, id: it.cs.id });
}
async function itemRoutes(req, res, m, project, id, action, url) {
  await projectDir(project);
  if (id && m === "POST" && (action === "publish" || action === "revert")) return json(res, 200, await itemPage(project, id, action, action === "publish" ? await readBody(req) : {}));
  if (!id && m === "GET") return json(res, 200, await itemStore.list(project));
  if (!id && m === "POST") return json(res, 201, await createItem(project, await readBody(req)));
  if (id && m === "PATCH") {
    const b = await readBody(req);
    const it = await itemStore.update(project, id, { ...("title" in b ? { title: b.title } : {}), ...("cs" in b ? { cs: b.cs } : {}) });
    await refreshPartFiles(project, it);
    return json(res, 200, it);
  }
  if (id && m === "DELETE") {
    if (url.searchParams.get("confirm") !== "1") throw httpError(400, "Confirm the removal first.");
    await removeItem(project, id);
    return json(res, 200, { ok: true });
  }
  throw httpError(404, "Unknown part action");
}
// The master chat of a project is a chat scoped to the whole project folder, under this pseudo part id.
const MASTER_APP = "@master";
// Resolve an app (relative folder) inside the project; never leaves the project folder.
async function scopedDir(project, app) {
  const root = await projectDir(project);
  if (!app || app === MASTER_APP) return root;
  if (typeof app !== "string" || app.includes("\0") || path.isAbsolute(app) || app.split(/[\\/]/).some((s) => !s || s === "." || s === ".." || s.startsWith("."))) throw httpError(400, "Bad app");
  const dir = path.resolve(root, app);
  if (!dir.startsWith(root + path.sep) || !exists(dir) || !statSync(dir).isDirectory()) throw httpError(404, "No such app");
  return dir;
}

// ---------- read-only code browser (confined to the app folder; no dotfiles or secret-looking files) ----------
const SECRET_RE = /secret|credential|password|\.(pem|key|p12|pfx|jks|keystore|tfvars)$|^id_(rsa|dsa|ecdsa|ed25519)|^google-services\.json$|^local\.properties$|^keystore\.properties$|^serviceAccount/i;
const hiddenName = (s) => s === "." || s === ".." || s.startsWith(".") || SKIP.has(s) || SECRET_RE.test(s) || s.includes("\0");
async function resolveInApp(project, app, rel) {
  const base = await scopedDir(project, app);
  const segs = String(rel || "").split(/[\\/]/).filter(Boolean);
  if (segs.some(hiddenName)) throw httpError(403, "Not available");
  const realBase = await fs.realpath(base);
  const real = await fs.realpath(path.resolve(base, ...segs));
  if (real !== realBase && !real.startsWith(realBase + path.sep)) throw httpError(403, "Outside the project");
  return { target: real, rel: segs.join("/") };
}
async function listFiles(project, app, rel) {
  const { target, rel: r } = await resolveInApp(project, app, rel);
  const es = (await fs.readdir(target, { withFileTypes: true })).filter((e) => !hiddenName(e.name) && (e.isDirectory() || e.isFile()));
  es.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
  return { path: r, entries: es.slice(0, 400).map((e) => ({ name: e.name, dir: e.isDirectory() })) };
}
async function readFileApi(project, app, rel) {
  const { target, rel: r } = await resolveInApp(project, app, rel);
  const st = await fs.stat(target);
  if (!st.isFile()) throw httpError(400, "Not a file");
  if (st.size > 400_000) return { path: r, size: st.size, tooLarge: true };
  const buf = await fs.readFile(target);
  if (buf.subarray(0, 8000).includes(0)) return { path: r, size: st.size, binary: true };
  return { path: r, size: st.size, content: buf.toString("utf8") };
}

// ---------- chat sessions (kept under ~/ClaudeWorkbench, never in the project) ----------
const CHATS = path.join(HOME, "chats.json");
const CHAT_DIR = path.join(HOME, "chats");
let chatLock = Promise.resolve();
function chatTx(fn) { // serialise read-modify-write of chats.json
  const next = chatLock.then(async () => {
    let all = {};
    try { all = JSON.parse(await fs.readFile(CHATS, "utf8")); } catch {}
    const r = await fn(all);
    await fs.mkdir(HOME, { recursive: true });
    await fs.writeFile(CHATS, JSON.stringify(all, null, 2));
    return r;
  });
  chatLock = next.catch(() => {});
  return next;
}
const chatId = (s) => typeof s === "string" && /^[a-f0-9]{12}$/.test(s);
const transcriptFile = (id) => path.join(CHAT_DIR, `${id}.json`);
async function readTranscript(id) { try { return JSON.parse(await fs.readFile(transcriptFile(id), "utf8")); } catch { return []; } }
async function appendTranscript(id, msgs) {
  if (!msgs.length) return;
  await fs.mkdir(CHAT_DIR, { recursive: true });
  const all = (await readTranscript(id)).concat(msgs).slice(-400);
  await fs.writeFile(transcriptFile(id), JSON.stringify(all));
}
const cleanTitle = (s) => oneLine(s).slice(0, 80);
async function chatsRoutes(req, res, m, project, id, url) {
  await projectDir(project);
  if (!id) {
    if (m === "GET") {
      const app = url.searchParams.get("app");
      const all = await chatTx(async (a) => Object.values(a));
      const list = all.filter((c) => c.project === project && (app === null || c.app === app)).sort((x, y) => y.updated - x.updated);
      return json(res, 200, list.map(({ sessionId, ...c }) => c));
    }
    if (m === "POST") {
      const body = await readBody(req);
      await scopedDir(project, body.app || "");
      const rec = { id: crypto.randomBytes(6).toString("hex"), project, app: body.app || "", title: cleanTitle(body.title) || "New chat", sessionId: "", created: Date.now(), updated: Date.now() };
      await chatTx(async (a) => { a[rec.id] = rec; });
      const { sessionId, ...pub } = rec;
      return json(res, 201, pub);
    }
  } else if (chatId(id)) {
    const rec = await chatTx(async (a) => a[id]);
    if (!rec || rec.project !== project) throw httpError(404, "No such chat");
    if (m === "GET") { const { sessionId, ...pub } = rec; return json(res, 200, { chat: pub, messages: await readTranscript(id) }); }
    if (m === "PUT") {
      const title = cleanTitle((await readBody(req)).title);
      if (!title) throw httpError(400, "Title is required");
      await chatTx(async (a) => { a[id].title = title; });
      return json(res, 200, { ok: true });
    }
    if (m === "DELETE") { await chatTx(async (a) => { delete a[id]; }); await fs.rm(transcriptFile(id), { force: true }); return json(res, 200, { ok: true }); }
  }
  return json(res, 404, { error: "Not found" });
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
    if (x === "U" || y === "U" || (x === "A" && y === "A") || (x === "D" && y === "D")) continue; // listed under conflicts instead
    if (x === "?" && y === "?") { unstaged.push({ file, code: "A", untracked: true }); continue; }
    if (x !== " " && x !== "?") staged.push({ file, code: x });
    if (y !== " ") unstaged.push({ file, code: y });
  }
  let ahead = +(head.match(/ahead (\d+)/)?.[1] || 0), behind = +(head.match(/behind (\d+)/)?.[1] || 0);
  const branch = head.replace(/^## /, "").split("...")[0].replace(/^No commits yet on /, "");
  const conflicts = (await git(dir, ["diff", "--name-only", "--diff-filter=U"])).out.split("\n").filter(Boolean);
  const rr = await git(dir, ["remote", "get-url", "origin"]);
  const remote = rr.code === 0 ? rr.out.trim() : "";
  if (remote && !head.includes("...") && !head.startsWith("## No commits")) ahead = +(await git(dir, ["rev-list", "--count", "HEAD", "--not", "--remotes"])).out.trim() || 1; // branch never pushed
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
    case "init":
      if (exists(path.join(dir, ".git"))) throw httpError(400, "Already a git repository");
      r = await git(dir, ["init", "-b", "main"]); break;
    case "stage": r = await git(dir, ["add", "--", ...cleanFiles(body.files)]); break;
    case "unstage": r = await git(dir, ["restore", "--staged", "--", ...cleanFiles(body.files)]); break;
    case "stage-all": r = await git(dir, ["add", "-A"]); break;
    case "commit":
      if (!oneLine(body.message)) throw httpError(400, "Write a commit message first");
      r = await git(dir, ["commit", "-m", String(body.message)]); break;
    case "fetch": r = await gitNet(dir, ["fetch", "--all", "--prune"]); break;
    case "pull": r = await gitNet(dir, ["pull", "--no-rebase", "--no-edit"]); break;
    case "push": r = await gitNet(dir, ["push", "-u", "origin", "HEAD"]); break;
    case "create-repo": {
      if ((await git(dir, ["remote", "get-url", "origin"])).code === 0) throw httpError(400, "This project already has a remote");
      if (!(await git(dir, ["rev-parse", "HEAD"])).out.trim() || (await git(dir, ["rev-parse", "HEAD"])).code !== 0) throw httpError(400, "Make a first commit before creating a repo");
      const repo = await integ.ghCreateRepo({ name: String(body.name || project).replace(/[^A-Za-z0-9._-]/g, "-"), description: String(body.description || ""), private: body.private === false ? false : true });
      const ad = await git(dir, ["remote", "add", "origin", repo.https]);
      if (ad.code !== 0) throw httpError(500, ad.out.trim());
      r = await gitNet(dir, ["push", "-u", "origin", "HEAD"]);
      return { ok: r.code === 0, output: r.code === 0 ? `Created ${repo.private ? "private" : "public"} repo ${repo.full} and pushed.` : r.out.trim(), repo: repo.full, url: repo.url };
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

// Files attached to a chat: any type, kept outside the project (and its git) under ~/ClaudeWorkbench/uploads/<project>/.
const MAX_UPLOAD = 100 * 1024 * 1024;
async function saveUpload(project, rawName, data) {
  await projectDir(project);
  if (!data.length) throw httpError(400, "That file is empty.");
  const name = String(rawName || "file").replace(/[\\/\u0000-\u001f]/g, "_").replace(/^\.+/, "").slice(-120) || "file";
  const dir = path.join(UPLOADS, project);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, crypto.randomBytes(4).toString("hex") + "-" + name);
  await fs.writeFile(file, data);
  return { path: file, name, size: data.length };
}
// ---------- chat: stream the claude CLI as server-sent events ----------
async function chat(req, res, { project, prompt, sessionId, agent, permissionMode, app, chatId: cid, model, job, effort, web, maxTurns }) {
  let rec = null;
  if (cid) {
    if (!chatId(cid)) throw httpError(400, "Bad chat id");
    rec = await chatTx(async (a) => a[cid]);
    if (!rec || rec.project !== project) throw httpError(404, "No such chat");
    sessionId = rec.sessionId; app = rec.app;
  }
  const cwd = await scopedDir(project, app || "");
  if (!prompt || typeof prompt !== "string") throw httpError(400, "Empty prompt");
  // bypassPermissions deliberately not offered. "default" is the old name for "manual".
  const modes = ["manual", "acceptEdits", "auto", "plan"];
  const mode = permissionMode === "default" ? "manual" : modes.includes(permissionMode) ? permissionMode : "acceptEdits";

  const args = ["-p", "--output-format", "stream-json", "--verbose", "--include-partial-messages", "--permission-mode", mode];
  // Only validated values reach the command line (claude is spawned with a shell on Windows).
  const jobClass = JOB_CLASSES.includes(job) ? job : mode === "plan" ? "plan" : "build";
  args.push("--model", resolveModel({ explicit: model, job: jobClass, cfg: await loadConfig() }));
  if (["low", "medium", "high", "xhigh", "max"].includes(effort)) args.push("--effort", effort);
  args.push("--allowedTools", "WebSearch,WebFetch,Artifact"); // web search, fetch and reading claude.ai artifacts are always allowed (a delete still asks, so it is refused here)
  if ((app || "") === MASTER_APP) args.push("--append-system-prompt", `You are the master chat of the project "${project}". You can see every part of it from this folder and can change any of them. Project digest (part folder=name):\n${await masterDigest(project)}\nAnswer across parts, compare them, and keep replies short. You can read claude.ai artifacts the user made with your Artifact tool when they give you a link.`);
  const upDir = path.join(UPLOADS, project);
  if (exists(upDir)) args.push("--add-dir", upDir); // lets Claude read what was attached to this project's chats
  if (Number.isInteger(maxTurns) && maxTurns >= 1 && maxTurns <= 200) args.push("--max-turns", String(maxTurns));
  if (sessionId && /^[0-9a-f-]{8,}$/i.test(sessionId)) args.push("--resume", sessionId);
  const finalPrompt = agent && safeName(agent) ? `Use the ${agent} subagent for this task:\n\n${prompt}` : prompt;

  const slimInput = (i) => { const o = {}; for (const [k, v] of Object.entries(i)) o[k] = typeof v === "string" ? v.slice(0, 3000) : Array.isArray(v) ? v.slice(0, 40).map((x) => (x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([a, b]) => [a, typeof b === "string" ? b.slice(0, 1500) : b])) : x)) : typeof v === "number" || typeof v === "boolean" ? v : undefined; return o; };
  const msgs = [];
  let newSession = "";
  if (rec) {
    await chatTx(async (a) => { const c = a[cid]; if (c) { c.updated = Date.now(); if (c.title === "New chat") c.title = cleanTitle(prompt) || "New chat"; } });
    await appendTranscript(cid, [{ r: "me", t: prompt.slice(0, 20000) }]);
  }
  const record = (ev) => {
    if (ev.session_id) newSession = ev.session_id;
    if (ev.type === "assistant") {
      for (const b of ev.message?.content || []) {
        if (b.type === "text" && b.text) { const l = msgs[msgs.length - 1]; if (l && l.r === "ai") l.t += "\n" + b.text; else msgs.push({ r: "ai", t: b.text }); }
        if (b.type === "tool_use") { const i = b.input || {}; msgs.push({ r: "tool", n: b.name, id: b.id, t: String(i.file_path || i.path || i.command || i.pattern || i.description || i.url || "").slice(0, 200), i: slimInput(i) }); }
      }
    } else if (ev.type === "user") {
      for (const b of Array.isArray(ev.message?.content) ? ev.message.content : []) {
        if (b.type !== "tool_result") continue;
        const m = msgs.find((x) => x.r === "tool" && x.id === b.tool_use_id);
        if (m) { m.o = (typeof b.content === "string" ? b.content : (Array.isArray(b.content) ? b.content.map((c) => c.text || "").join("\n") : "")).slice(0, 4000); if (b.is_error) m.e = 1; }
      }
    } else if (ev.type === "result") {
      msgs.push({ r: "foot", t: JSON.stringify({ ms: ev.duration_ms, cost: ev.total_cost_usd, tok: ev.usage ? (ev.usage.input_tokens || 0) + (ev.usage.cache_read_input_tokens || 0) + (ev.usage.cache_creation_input_tokens || 0) + (ev.usage.output_tokens || 0) : undefined }) });
    }
  };
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);

  // shell is needed on Windows because `claude` is a .cmd shim; the prompt goes via stdin, never the command line.
  const child = spawnClaude(CLAUDE_BIN, args, { cwd, shell: WIN, windowsHide: true });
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
      try { const ev = JSON.parse(line); record(ev); send(ev); } catch { send({ type: "raw", text: line }); }
    }
  });
  child.stderr.on("data", (d) => send({ type: "stderr", text: String(d) }));
  child.on("error", (e) => {
    send({ type: "fatal", text: `Could not start "${CLAUDE_BIN}": ${e.message}. Install Claude Code (npm i -g @anthropic-ai/claude-code) and run "claude" once to log in.` });
    res.end();
  });
  child.on("close", async (code) => {
    if (rec) {
      for (const x of msgs) x.t = String(x.t).slice(0, 20000);
      await appendTranscript(cid, msgs).catch(() => {});
      await chatTx(async (a) => { const c = a[cid]; if (c) { if (newSession) c.sessionId = newSession; c.updated = Date.now(); } }).catch(() => {});
    }
    send({ type: "done", code }); res.end();
  });
  res.on("close", () => { if (child.exitCode === null) child.kill(); });
}

// ---------- master chat: one per project; plans across its parts, runs through the parts' own chats ----------
const masters = new Map(); // project -> { store, run: { active, stop, res } }
const masterOf = (project) => {
  if (!masters.has(project)) masters.set(project, { store: createMasterStore(path.join(HOME, "master", project + ".json")), run: { active: false, stop: false, res: null } });
  return masters.get(project);
};
const agentNames = async (dir) => (await fs.readdir(path.join(dir, ".claude", "agents")).catch(() => [])).filter((f) => f.endsWith(".md")).map((f) => f.slice(0, -3));
// What the master knows: this project only, a few lines.
async function masterDigest(project) {
  const dir = await projectDir(project);
  const branch = exists(path.join(dir, ".git")) ? (await git(dir, ["rev-parse", "--abbrev-ref", "HEAD"])).out.trim() : "";
  const notes = await fs.readFile(path.join(dir, "CLAUDE.md"), "utf8").catch(() => "");
  const apps = await detectApps(project);
  return buildDigest(project, { stack: (await detectStack(dir)).primary, branch, notes, agents: await agentNames(dir),
    parts: apps.filter((a) => !a.master).map((a) => ({ folder: a.id, name: a.name, kind: a.kind, linked: !!a.item?.cs })) });
}
// Keep only tasks whose part folder and agent exist; every task belongs to this project.
async function checkTasks(project, tasks) {
  const dir = await projectDir(project), agents = await agentNames(dir), ok = [], dropped = [];
  for (const t of tasks) {
    try { await scopedDir(project, t.app); } catch { dropped.push(`${t.app}: no such part folder`); continue; }
    ok.push({ project, app: t.app, task: t.task, agent: t.agent && safeName(t.agent) && agents.includes(t.agent) ? t.agent : "" });
  }
  return { ok, dropped };
}
const masterView = async (project) => {
  const { store, run } = masterOf(project);
  const d = await store.get();
  if (d.plan?.state === "running" && !run.active) { // the server restarted mid-run
    await store.edit((x) => { x.plan.state = "stopped"; for (const t of x.plan.tasks) if (t.status === "queued" || t.status === "running") t.status = "stopped"; });
    return masterView(project);
  }
  return { messages: d.messages, plan: d.plan, running: run.active };
};
async function masterChat(req, res, project, { prompt, mode }) {
  if (!prompt || typeof prompt !== "string") throw httpError(400, "Empty prompt");
  if (!MODES.includes(mode)) throw httpError(400, "Pick plan, build or ask.");
  const { store } = masterOf(project);
  const cur = await store.get();
  if (cur.plan?.state === "running" && mode !== "ask") throw httpError(409, "Tasks are running. Stop them or wait before changing the plan.");
  const digest = await masterDigest(project), hash = digestHash(digest);
  const cwd = path.join(HOME, "master", "work-" + project);
  await fs.mkdir(cwd, { recursive: true });
  const cfg = await loadConfig();
  const args = ["-p", "--output-format", "stream-json", "--verbose", "--permission-mode", "plan", "--model", resolveModel({ job: mode === "plan" ? "plan" : "build", cfg }), "--allowedTools", "WebSearch,WebFetch"];
  if (cur.sessionId && /^[0-9a-f-]{8,}$/i.test(cur.sessionId)) args.push("--resume", cur.sessionId);
  const full = preface(mode, digest, hash !== cur.digestHash) + prompt;
  await store.edit((d) => { d.messages.push({ r: "me", t: prompt.slice(0, 20000), mode }); d.messages = d.messages.slice(-80); });
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  const child = spawnClaude(CLAUDE_BIN, args, { cwd, shell: WIN, windowsHide: true });
  child.stdin.on("error", () => {});
  child.stdin.end(full);
  let buf = "", text = "", session = "";
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const ev = JSON.parse(line);
        if (ev.session_id) session = ev.session_id;
        if (ev.type === "assistant") for (const b of ev.message?.content || []) if (b.type === "text" && b.text) text += (text ? "\n" : "") + b.text;
        send(ev);
      } catch { send({ type: "raw", text: line }); }
    }
  });
  child.stderr.on("data", (d) => send({ type: "stderr", text: String(d) }));
  child.on("error", (e) => { send({ type: "fatal", text: `Could not start "${CLAUDE_BIN}": ${e.message}` }); res.end(); });
  child.on("close", async (code) => {
    let plan = null, dropped = [];
    if (code === 0 && mode !== "ask") {
      const found = parseTasks(text);
      if (found) { const c = await checkTasks(project, found); dropped = c.dropped; if (c.ok.length) plan = store.newPlan(c.ok); }
    }
    await store.edit((d) => {
      if (text) d.messages.push({ r: "ai", t: text.slice(0, 20000), mode });
      if (dropped.length) d.messages.push({ r: "note", t: "Dropped tasks: " + dropped.join("; ") });
      if (session && code === 0) { d.sessionId = session; d.digestHash = hash; }
      if (plan) d.plan = plan;
    }).catch(() => {});
    send({ type: "done", code }); res.end();
  });
  res.on("close", () => { if (child.exitCode === null) child.kill(); });
}
function fakeRes() {
  const r = new EventEmitter();
  r.done = null; r.fatal = "";
  r.writeHead = () => {};
  r.write = (s) => { try { const ev = JSON.parse(String(s).replace(/^data: /, "")); if (ev.type === "done") r.done = ev.code; if (ev.type === "fatal") r.fatal = ev.text; } catch {} return true; };
  r.end = () => r.emit("finish");
  return r;
}
async function runOne(project, t) {
  const { store, run } = masterOf(project);
  const rec = { id: crypto.randomBytes(6).toString("hex"), project, app: t.app || "", title: cleanTitle("Master: " + t.task) || "Master task", sessionId: "", created: Date.now(), updated: Date.now() };
  await chatTx(async (a) => { a[rec.id] = rec; });
  await store.edit((d) => { d.plan.tasks.find((y) => y.id === t.id).chatId = rec.id; });
  const res = fakeRes();
  run.res = res;
  const finished = new Promise((r) => res.once("finish", r));
  await chat(null, res, { project, chatId: rec.id, prompt: t.task, agent: t.agent || undefined, permissionMode: "acceptEdits", job: "build" });
  await finished;
  run.res = null;
  if (run.stop) return "stopped";
  if (res.fatal) throw new Error(res.fatal);
  if (res.done !== 0) throw new Error("The task's chat ended with code " + res.done);
  return "done";
}
async function startRun(project, { planId, taskIds }) {
  const { store, run } = masterOf(project);
  const d = await store.get();
  if (!d.plan || d.plan.id !== planId) throw httpError(404, "That plan is gone. Make a new one.");
  if (d.plan.state === "running" || run.active) throw httpError(409, "Tasks are already running.");
  const want = new Set((Array.isArray(taskIds) ? taskIds : d.plan.tasks.map((t) => t.id)).map(String));
  if (!d.plan.tasks.some((t) => want.has(t.id))) throw httpError(400, "Pick at least one task.");
  await store.edit((x) => { x.plan.state = "running"; for (const t of x.plan.tasks) { t.error = ""; t.status = want.has(t.id) ? "queued" : "skipped"; } });
  run.active = true; run.stop = false;
  (async () => {
    try {
      for (const t of (await store.get()).plan.tasks) {
        if (t.status !== "queued") continue;
        if (run.stop) { await store.edit((x) => { x.plan.tasks.find((y) => y.id === t.id).status = "stopped"; }); continue; }
        await store.edit((x) => { x.plan.tasks.find((y) => y.id === t.id).status = "running"; });
        let status = "done", error = "";
        try { status = await runOne(project, t); } catch (e) { status = "failed"; error = String(e.message).slice(0, 300); }
        await store.edit((x) => { const y = x.plan.tasks.find((z) => z.id === t.id); y.status = status; y.error = error; });
      }
    } finally {
      await store.edit((x) => { x.plan.state = run.stop ? "stopped" : "done"; }).catch(() => {});
      run.active = false; run.res = null;
    }
  })();
  return masterView(project);
}
async function masterRoutes(req, res, m, project, sub) {
  await projectDir(project);
  const { store, run } = masterOf(project);
  if (!sub && m === "GET") return json(res, 200, await masterView(project));
  if (!sub && m === "DELETE") {
    if (run.active) throw httpError(409, "Stop the running tasks first.");
    await store.reset(); return json(res, 200, { ok: true });
  }
  if (sub === "chat" && m === "POST") return masterChat(req, res, project, await readBody(req));
  if (sub === "run" && m === "POST") return json(res, 200, await startRun(project, await readBody(req)));
  if (sub === "stop" && m === "POST") { run.stop = true; run.res?.emit("close"); return json(res, 200, { ok: true }); }
  throw httpError(404, "Unknown master action");
}

// ---------- preview: run the project's dev server and report its URL ----------
const previews = new Map(); // "project\0app" -> { child, url, log[], command }
const pkey = (project, app) => `${project}\0${app || ""}`;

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
const alive = (c) => !!c && c.exitCode == null && c.signalCode == null; // a killed process has exitCode null but signalCode set
function killTree(child) {
  if (!alive(child)) return;
  try {
    if (!child.pid) return; // placeholder entries (npm install in progress) have no process; pid 0 would signal our own group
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
async function previewStatus(project, app = "") {
  const dir = await scopedDir(project, app);
  const stack = await detectStack(dir);
  const plan = await previewPlan(dir, stack);
  const p = previews.get(pkey(project, app));
  const running = !!p && alive(p.child);
  let url = running ? p.url : null;
  if (plan.kind === "static") url = `/s/${encodeURIComponent(project)}/${app ? app.split("/").map(encodeURIComponent).join("/") + "/" : ""}`;
  const failed = !!p && !running && !!p.exitFailed && !p.url;
  const diag = failed ? diagnosePreview(p) : null;
  return { plan, running: running || plan.kind === "static", url, expo: p?.expo || null, log: p ? p.log.slice(-60) : [], error: diag?.error || null, fix: diag?.fix || null };
}
async function previewStart(project, app = "", { fix, mode } = {}) {
  const dir = await scopedDir(project, app);
  const key = pkey(project, app);
  const stack = await detectStack(dir);
  const plan = await previewPlan(dir, stack);
  if (mode === "devclient") { if (plan.kind !== "expo") throw httpError(400, "Not an Expo project."); plan.command = "npx expo start --dev-client --port 8081"; }
  if (plan.kind === "static") return previewStatus(project, app);
  if (!plan.command) throw httpError(400, plan.kind === "android" ? "Android projects run from the Emulator screen, not the web preview." : "Nothing to run for this project.");
  const old = previews.get(key);
  if (old && alive(old.child)) {
    if (old.command && old.command !== plan.command) { old.stopped = true; killTree(old.child); await new Promise((r) => setTimeout(r, 1500)); } // switch web -> dev-client Metro
    else return previewStatus(project, app);
  }
  if (fix) {
    const cmd = old && diagnosePreview(old).fix;
    if (!cmd) throw httpError(400, "No automatic fix available.");
    const entry = { child: { exitCode: null, pid: 0, kill() {} }, url: null, log: [`$ ${cmd}`] };
    previews.set(key, entry);
    const r = await run("npx", cmd.split(/\s+/).slice(1), dir, { shell: WIN });
    entry.log.push(...r.out.split("\n").slice(-15));
    if (r.code !== 0) { entry.child = { exitCode: 1 }; entry.exitFailed = true; entry.log.push("npm install failed"); return previewStatus(project, app); }
  }
  if (stack.hasPackage && !exists(path.join(dir, "node_modules"))) {
    const entry = { child: { exitCode: null, pid: 0, kill() {} }, url: null, log: ["Installing packages (npm install)..."] };
    previews.set(key, entry);
    const inst = await run("npm", ["install"], dir, { shell: WIN });
    entry.log.push(...inst.out.split("\n").slice(-15));
    if (inst.code !== 0) { entry.child = { exitCode: 1 }; entry.exitFailed = true; entry.log.push("npm install failed"); return previewStatus(project, app); }
  }
  const child = spawn(plan.command, { cwd: dir, shell: true, detached: !WIN, windowsHide: true, env: previewEnv() });
  const entry = { child, url: null, log: [`$ ${plan.command}`], command: plan.command };
  previews.set(key, entry);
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
  child.on("close", (c, sig) => { entry.exitFailed = !entry.stopped; entry.log.push(`(process ended, ${sig ? "signal " + sig : "code " + c})`); });
  return previewStatus(project, app);
}
// Load the running preview in headless Chrome and report console errors / a blank page.
// The URL always comes from our own dev-server entry, never from request input.
function findChrome() {
  const c = WIN
    ? [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA].filter(Boolean).flatMap((b) => [path.join(b, "Google/Chrome/Application/chrome.exe"), path.join(b, "Microsoft/Edge/Application/msedge.exe")])
    : process.platform === "darwin"
      ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Chromium.app/Contents/MacOS/Chromium"]
      : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  return c.find((p) => exists(p)) || null;
}
async function previewCheck(project, app = "") {
  const p = previews.get(pkey(project, app));
  if (!p || !alive(p.child) || !p.url) throw httpError(400, "Start the preview first.");
  const chrome = findChrome();
  if (!chrome) return { ok: null, message: "Install Google Chrome or Edge so Workbench can check the page for errors.", errors: [] };
  const r = await run(chrome, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${path.join(os.tmpdir(), "wb-chrome-check")}`, "--enable-logging=stderr", "--v=0", "--virtual-time-budget=20000", "--dump-dom", p.url]);
  const errors = [...new Set(r.out.split("\n").filter((l) => /CONSOLE/.test(l) && /Uncaught|Unhandled|TypeError|ReferenceError|SyntaxError|not supported|Failed to|Cannot|is not a function|Invariant/i.test(l))
    .map((l) => l.replace(/^.*CONSOLE:\d+\]\s*/, "").replace(/,\s*source:.*$/, "").replace(/^"|"$/g, "").slice(0, 300)))].slice(0, 6);
  const root = /<div id="root"[^>]*>\s*<\/div>/.test(r.out) || /<body[^>]*>\s*<\/body>/.test(r.out);
  return { ok: !root && !errors.length, blank: root, errors, native: errors.some((e) => /not supported on web|native/i.test(e)) };
}
function previewStop(project, app = "") {
  const p = previews.get(pkey(project, app));
  if (p) { p.stopped = true; killTree(p.child); }
  return { ok: true };
}
process.on("exit", () => { for (const p of previews.values()) killTree(p.child); });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(0));

// ---------- designs: self-contained HTML files Claude writes into <project>/design ----------
// Every design of the project, whatever part you are on: the design/ files plus each part's own page.
async function listDesigns(project) {
  const root = await projectDir(project), out = [];
  const dir = path.join(root, "design");
  if (exists(dir)) for (const f of (await fs.readdir(dir)).filter((x) => /\.html?$/i.test(x))) {
    out.push({ file: "design/" + f, label: f, from: "design", src: `/d/${encodeURIComponent(project)}/${encodeURIComponent(f)}`, modified: (await fs.stat(path.join(dir, f))).mtimeMs });
  }
  const seen = new Set();
  const add = async (rel, label, from) => {
    const file = path.join(root, rel, "index.html");
    if (seen.has(file) || !exists(file)) return;
    seen.add(file);
    out.push({ file: (rel ? rel + "/" : "") + "index.html", label, from, src: `/s/${encodeURIComponent(project)}/${(rel ? rel + "/" : "").split("/").filter(Boolean).map(encodeURIComponent).join("/")}${rel ? "/" : ""}index.html`, modified: (await fs.stat(file)).mtimeMs });
  };
  for (const it of await itemStore.list(project).catch(() => [])) if (["listing", "portfolio", "demo", "website", "design", "custom"].includes(it.type)) await add(it.folder, it.title, it.type === "custom" ? it.label : ITEM_LABEL[it.type]);
  await add("", project + " (site root)", "Site");
  return out.sort((x, y) => y.modified - x.modified);
}

// ---------- CreatorSphere: crew PIN in the keychain, login token in creatorsphere.mjs memory only ----------
const APP_DIR = path.dirname(fileURLToPath(import.meta.url));
const CS_PIN = "creatorsphere-pin";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const csCreds = async () => {
  const c = (await loadConfig()).creatorsphere;
  const pin = await getSecret(CS_PIN);
  return c?.crewId && pin ? { crewId: c.crewId, pin } : null;
};
// A refused PIN is remembered (non-secret flag) so neither a settings save nor a
// restart spends another try: 4 wrong PINs lock the crew account for 15 minutes.
const csConfigure = async () => cs.configure(csCreds, {
  rejected: !!(await loadConfig()).creatorsphere?.pinRejected,
  onReject: () => updateConfig((cfg) => { if (cfg.creatorsphere) cfg.creatorsphere.pinRejected = true; }),
});
await csConfigure();
{ // migrate a saved repo root (pre-monorepo) to its site folder, once, on load
  const cfg = await loadConfig();
  const saved = cfg.creatorsphere?.repo;
  if (saved && cs.resolveSite(saved, APP_DIR) !== saved) { cfg.creatorsphere.repo = cs.resolveSite(saved, APP_DIR); await saveConfig(cfg); }
}

async function csRoutes(req, res, m, sub, url) {
  const cfg = await loadConfig();
  const c = cfg.creatorsphere || {};
  if (m === "GET" && !sub) {
    const connected = !!(c.crewId && (await getSecret(CS_PIN)));
    return json(res, 200, { connected, pinRejected: cs.isBlocked(), crewId: c.crewId || null, crewName: c.crewName || null, repo: cs.resolveSite(c.repo, APP_DIR), site: c.site || "" });
  }
  if (m === "GET" && sub === "crew") return json(res, 200, await cs.listCrew());
  if (m === "GET" && sub === "items") return json(res, 200, await cs.items());
  if (m === "GET" && sub === "contract") return json(res, 200, { text: await cs.readContract(cs.resolveSite(c.repo, APP_DIR)) });
  if (m === "PUT" && !sub) {
    const body = await readBody(req);
    const crewId = String(body.crewId || "");
    const pin = String(body.pin || "");
    const repo = String(body.repo || "").trim();
    const site = String(body.site || "").trim();
    if (!UUID_RE.test(crewId)) throw httpError(400, "Pick your name from the crew list.");
    const keepPin = !pin && crewId === c.crewId && (await getSecret(CS_PIN));
    if (!keepPin && !/^\d{6}$/.test(pin)) throw httpError(400, "Your PIN must be exactly 6 digits.");
    if (site && !/^https?:\/\//i.test(site)) throw httpError(400, "The site address must start with http:// or https://.");
    if (!keepPin) {
      await cs.login(crewId, pin); // a wrong PIN surfaces the server's message
      await setSecret(CS_PIN, pin);
    }
    const crewName = (await cs.listCrew()).find((x) => x.id === crewId)?.name || "";
    const fresh = await loadConfig(); // re-read: login and listCrew took time, and onReject may have written
    const prev = fresh.creatorsphere || {};
    fresh.creatorsphere = { ...prev, crewId, crewName, repo: repo || prev.repo || "", site };
    if (!keepPin) delete fresh.creatorsphere.pinRejected;
    await saveConfig(fresh);
    if (!keepPin) await csConfigure(); // only a new crew or PIN may lift a block
    return json(res, 200, { ok: true, crewName });
  }
  if (m === "DELETE" && !sub) {
    await deleteSecret(CS_PIN);
    const { crewId, crewName, pinRejected, ...rest } = c;
    cfg.creatorsphere = rest;
    await saveConfig(cfg);
    await csConfigure();
    return json(res, 200, { ok: true });
  }
  if (m === "POST" && sub === "import") {
    const { project, url, board } = await readBody(req);
    const clean = cs.artifactUrl(url);
    const cwd = await projectDir(project);
    return json(res, 200, await cs.importArtifact({ bin: CLAUDE_BIN, shell: WIN, cwd, url: clean, board: board || undefined, repo: cs.resolveSite(c.repo, APP_DIR), model: modelFor("fetch", await loadConfig()), timeoutMs: importTimeout(await loadConfig()) }));
  }
  if (m === "POST" && sub === "publish") {
    const { project, app, file, target } = await readBody(req);
    const { target: f } = await resolveInApp(project, app || "", file);
    if (!/\.html?$/i.test(f)) throw httpError(400, "Pick an .html file.");
    const r = await cs.publish(await cs.inlineLocalAssets(await fs.readFile(f), path.dirname(f)), target);
    const site = c.site || "";
    return json(res, 200, { ...r, link: r.kind === "demo" ? (site ? new URL("client.html", site.replace(/\/?$/, "/")).href : "client.html") : null });
  }
  // Products and Demos views (Part 4c). Everything goes through the crew token's RPCs.
  const q = url.searchParams;
  if (m === "GET" && sub === "catalog") return json(res, 200, await cs.catalog());
  if (m === "POST" && sub === "save") {
    const { kind, id, data, publish } = await readBody(req);
    return json(res, 200, await cs.saveItem(kind, id || null, data || {}, typeof publish === "boolean" ? publish : undefined));
  }
  if (m === "DELETE" && sub === "item") return json(res, 200, await cs.deleteItem(q.get("kind"), q.get("id")));
  if (m === "POST" && sub === "page") {
    if (!["product", "project"].includes(q.get("kind"))) throw httpError(400, "Pick a listing or a portfolio entry.");
    return json(res, 200, await cs.publish(await readRaw(req, 134217728), { kind: q.get("kind"), id: q.get("id") }));
  }
  if (m === "DELETE" && sub === "page") return json(res, 200, await cs.clearPage(q.get("kind"), q.get("id")));
  if (m === "POST" && sub === "image") return json(res, 200, { url: await cs.uploadImage(q.get("kind"), await readRaw(req, 10485760)) });
  if (m === "POST" && sub === "demo") {
    const { action, id, arg } = await readBody(req);
    return json(res, 200, await cs.demoAction(action, id, arg));
  }
  if (m === "POST" && sub === "demo-upload") {
    const buf = await readRaw(req, 10485760);
    const pid = q.get("project_id");
    return json(res, 200, await cs.publish(buf, { kind: "demo", id: null, title: q.get("title") || "", emails: (q.get("emails") || "").split(","), ...(pid ? { project_id: pid } : {}) }));
  }
  return json(res, 404, { error: "Not found" });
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
async function diagramRoutes(req, res, m, project, type, app) {
  const dir = await scopedDir(project, app);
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
async function androidRoutes(req, res, m, project, action, app) {
  const dir = await scopedDir(project, app);
  const serial = new URL(req.url, "http://x").searchParams.get("serial") || "";
  if (m === "GET" && action === "status") return json(res, 200, await droid.status(dir, serial));
  if (m === "GET" && action === "buildjob") return json(res, 200, droid.jobState(dir));
  if (m === "GET" && action === "screenshot") { const png = await droid.screenshot(serial); res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" }); return res.end(png); }
  if (m === "GET" && action === "size") return json(res, 200, await droid.screenSize(serial) || {});
  if (m === "GET" && action === "logcat") return droid.logcat(res, serial);
  if (m === "POST" && action === "build") return droid.build(res, dir, serial);
  if (m === "POST") {
    const body = await readBody(req);
    if (action === "boot") return json(res, 200, await droid.bootEmulator(body.avd, { window: body.window !== false }));
    if (action === "reconnect") return json(res, 200, await droid.reconnect());
    if (action === "buildjob") { await droid.cleanOffline(); return json(res, 200, droid.buildJob(dir, body.serial)); }
    if (action === "cancelbuild") return json(res, 200, droid.cancelJob(dir));
    if (action === "opendev") return json(res, 200, await droid.openDevClient(body.serial, dir, body.port));
    if (action === "stop") return json(res, 200, { ok: await droid.stop(body.serial) });
    if (action === "input") { await droid.input(body.serial, body); return json(res, 200, { ok: true }); }
    if (action === "launch") { const r = await droid.launch(body.serial, dir); return json(res, 200, { ok: r.code === 0, output: r.out.trim() }); }
  }
  return json(res, 404, { error: "Not found" });
}

// ---------- routing ----------
// Read a file of a project for the shop preview, with the same limits as /s/.
async function readProjectFile(project, rel) {
  const base = await projectDir(String(project || ""));
  const file = path.resolve(base, String(rel || ""));
  if (!file.startsWith(base + path.sep) || path.relative(base, file).split(path.sep).some((x) => x.startsWith(".") || x === "node_modules") || SECRET_RE.test(path.basename(file))) throw httpError(403, "Forbidden");
  const rb = await fs.realpath(base), rt = await fs.realpath(file).catch(() => { throw httpError(404, "That page doesn't exist yet."); });
  if (!rt.startsWith(rb + path.sep)) throw httpError(403, "Forbidden");
  return fs.readFile(rt, "utf8");
}
// Runs before the shop's own scripts: answers the shop's request for this row's custom page with the local file,
// then opens that product or project once the shop has loaded its data.
function shopPreviewScript(html, kind, id) {
  const j = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  return `<script>(function(){var H=${j(html)},K=${j(kind)},ID=${j(id)},T=K==="product"?"products":"projects";
var f0=window.fetch;window.fetch=function(i,o){try{var u=typeof i==="string"?i:(i&&i.url)||String(i);
if(u.indexOf("/rest/v1/"+T+"?")>-1&&u.indexOf("select=custom_html")>-1&&u.indexOf("id=eq."+encodeURIComponent(ID))>-1){
var h=(o&&o.headers)||(i&&i.headers)||{},a=typeof h.get==="function"?h.get("accept"):(h.Accept||h.accept||"");var r={custom_html:H};
return Promise.resolve(new Response(JSON.stringify(/vnd\\.pgrst\\.object/.test(a||"")?r:[r]),{status:200,headers:{"content-type":"application/json"}}));}}catch(e){}
return f0.apply(this,arguments);};
function logic(){var els=document.querySelectorAll("body *");for(var n=0;n<els.length&&n<300;n++){var k=Object.keys(els[n]).find(function(x){return x.indexOf("__reactFiber$")===0});if(!k)continue;
for(var f=els[n][k];f;f=f.return){var L=f.stateNode&&f.stateNode.logic;if(L&&L.viewProduct)return L;}}return null;}
function lock(L){var ss=L.setState;L.setState=function(p,cb){var v=typeof p==="function"?p(L.state):p;
if(v&&typeof v==="object"){var c=L.state||{};if(("page" in v&&v.page!==c.page)||("productId" in v&&v.productId!==c.productId)||("projectId" in v&&v.projectId!==c.projectId))return;}
return ss.call(L,v,cb);};}
document.addEventListener("click",function(e){var a=e.target.closest&&e.target.closest("a[href]");if(a&&a.getAttribute("href").charAt(0)!=="#")e.preventDefault();},true);
var tries=0,t=setInterval(function(){tries++;var L=logic(),st=L&&L.state&&L.state.data;
if(st==="ok"){clearInterval(t);K==="product"?L.viewProduct(ID):L.viewProject(ID);lock(L);parent.postMessage({csPreview:"open"},"*");}
else if(st==="fail"||tries>100){clearInterval(t);parent.postMessage({csPreview:"fail"},"*");}},300);})();</script>`;
}
async function serveFile(res, base, rel, extraHeaders = {}) {
  const file = path.resolve(base, rel);
  if (file !== base && !file.startsWith(base + path.sep)) throw httpError(403, "Forbidden");
  if (base !== PUBLIC && path.relative(base, file).split(path.sep).some((s) => s.startsWith(".") || s === "node_modules")) throw httpError(403, "Forbidden");
  let target = file;
  if (exists(target) && statSync(target).isDirectory()) target = path.join(target, "index.html");
  if (base !== PUBLIC) { // symlinks must not lead out of the project, and secret-looking files are never served
    if (SECRET_RE.test(path.basename(target))) throw httpError(403, "Forbidden");
    const rb = await fs.realpath(base), rt = await fs.realpath(target);
    if (rt !== rb && !rt.startsWith(rb + path.sep)) throw httpError(403, "Forbidden");
  }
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
      const [, a, p, b, c, d] = parts;
      if (a === "models" && m === "GET") return json(res, 200, modelsView(await loadConfig()));
      if (a === "models" && m === "PUT") return json(res, 200, await setModel(await readBody(req)));
      if (m === "GET" && a === "system") return json(res, 200, await systemCheck());
      if (m === "GET" && a === "templates") return json(res, 200, Object.entries(templates).map(([id, t]) => ({ id, label: t.label, group: t.group, kind: t.kind })));
      if (a === "projects" && !p) {
        if (m === "GET") return json(res, 200, await listProjects());
        if (m === "POST") return json(res, 201, await createProject(await readBody(req)));
      }
      if (a === "projects" && p === "pick-folder" && m === "POST") return json(res, 200, { path: await pickFolder() });
      if (a === "projects" && p === "open" && m === "POST") return json(res, 201, await openProject(await readBody(req)));
      if (a === "projects" && p && !b) {
        if (m === "DELETE") { await removeProject(p); await itemStore.removeProject(p); return json(res, 200, { ok: true }); }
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
        const app = url.searchParams.get("app") || "";
        if (m === "GET") return json(res, 200, await previewStatus(p, app));
        if (m === "POST" && c === "start") return json(res, 200, await previewStart(p, app, await readBody(req)));
        if (m === "POST" && c === "check") { await scopedDir(p, app); return json(res, 200, await previewCheck(p, app)); }
        if (m === "POST" && c === "stop") { await scopedDir(p, app); return json(res, 200, previewStop(p, app)); }
      }
      if (a === "projects" && p && b === "uploads" && m === "POST") return json(res, 201, await saveUpload(p, url.searchParams.get("name"), await readRaw(req, MAX_UPLOAD)));
      if (a === "projects" && p && b === "master") return await masterRoutes(req, res, m, p, c);
      if (a === "projects" && p && b === "items") return await itemRoutes(req, res, m, p, c, d, url);
      if (a === "projects" && p && b === "apps" && m === "GET") return json(res, 200, await detectApps(p));
      if (a === "projects" && p && b === "chats") return await chatsRoutes(req, res, m, p, c, url);
      if (a === "projects" && p && b === "files" && m === "GET") return json(res, 200, c === "read" ? await readFileApi(p, url.searchParams.get("app") || "", url.searchParams.get("path")) : await listFiles(p, url.searchParams.get("app") || "", url.searchParams.get("path")));
      if (a === "design-system" && m === "GET") return json(res, 200, { text: await fs.readFile(path.join(DESIGN_KIT, "DESIGN.md"), "utf8") });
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
      if (a === "creatorsphere") return await csRoutes(req, res, m, p, url);
      if (a === "projects" && p && b === "github") {
        const dir = await projectDir(p), wb = await readWb(dir);
        const g = await gitStatus(p);
        const repo = wb.githubRepo || g.remote?.match(/github\.com[:/](.+?)(\.git)?$/)?.[1];
        if (m === "GET") return json(res, 200, await integ.ghInfo(repo, g.branch));
        if (m === "POST" && c === "pr") return json(res, 200, await integ.ghCreatePr(repo, await readBody(req)));
      }
      if (a === "projects" && p && b === "db") return await dbRoutes(req, res, m, p, c, url);
      if (a === "projects" && p && b === "diagrams") return await diagramRoutes(req, res, m, p, c, url.searchParams.get("app") || "");
      if (a === "projects" && p && b === "android") return await androidRoutes(req, res, m, p, c, url.searchParams.get("app") || "");
      if (a === "chat" && m === "POST") return await chat(req, res, await readBody(req));
      return json(res, 404, { error: "Not found" });
    }

    // Static preview of a project folder: /s/<project>/...
    if (parts[0] === "s" && parts[1]) {
      const dir = await projectDir(parts[1]);
      // Sandboxed (opaque origin) so a project's own page can never call the workbench API.
      return await serveFile(res, dir, parts.slice(2).join("/"), { "cache-control": "no-store", "access-control-allow-origin": "*", "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads" });
    }
    // The real shop around a page being designed: /cs/site/preview?p=&f=&kind=&id= is the site's own index.html with the
    // page swapped in; /cs/site/<file> is the site's static files. Sandboxed (opaque origin): the shop's scripts can't reach the workbench API.
    if (m === "GET" && parts[0] === "cs" && parts[1] === "site") {
      const dir = await siteDir();
      const sandbox = { "cache-control": "no-store", "access-control-allow-origin": "*", "content-security-policy": "sandbox allow-scripts allow-popups allow-forms" };
      const rel = parts.slice(2).join("/");
      if (rel === "preview") {
        const html = await readProjectFile(url.searchParams.get("p"), url.searchParams.get("f"));
        let page; try { page = await fs.readFile(path.join(dir, "index.html"), "utf8"); } catch { throw httpError(404, `Can't find index.html in ${dir}. Set the CreatorSphere site folder in Settings.`); }
        const kind = url.searchParams.get("kind") === "project" ? "project" : "product";
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", ...sandbox });
        return res.end(page.replace(/<head[^>]*>/i, (h) => h + '<base href="/cs/site/">' + shopPreviewScript(html, kind, url.searchParams.get("id") || "")));
      }
      if (!rel || /^(tests|docs|supabase)(\/|$)/.test(rel) || /\.dc\.html$/i.test(rel)) throw httpError(404, "Not found");
      return await serveFile(res, dir, rel, sandbox);
    }
    // The shop's own frame runtime, for the shop-frame preview (public/cs-frame.html).
    if (m === "GET" && parts[0] === "cs" && parts[1] === "demo-frame.js" && !parts[2]) {
      const dir = await siteDir();
      let js; try { js = await fs.readFile(path.join(dir, "demo-frame.js")); } catch { throw httpError(404, `Can't find demo-frame.js in ${dir}. Set the CreatorSphere site folder in Settings.`); }
      res.writeHead(200, { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" });
      return res.end(js);
    }
    // Designs Claude wrote: /d/<project>/<file>. Sandboxed so a design can never reach the workbench API.
    if (parts[0] === "d" && parts[1]) {
      const csp = "sandbox allow-scripts; default-src 'self' 'unsafe-inline' data: https:";
      if (parts[2] === "_kit" && parts.length === 4 && /^[\w.-]+\.css$/.test(parts[3])) { // the design kit, shared by every project's designs
        await projectDir(parts[1]);
        return await serveFile(res, DESIGN_KIT, parts[3], { "cache-control": "no-store", "access-control-allow-origin": "*", "content-security-policy": csp });
      }
      const dir = path.join(await projectDir(parts[1]), "design");
      return await serveFile(res, dir, parts.slice(2).join("/"), {
        "cache-control": "no-store", "access-control-allow-origin": "*",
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
