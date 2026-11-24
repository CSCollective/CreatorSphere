// CreatorSphere (Supabase) client: crew login, demos and custom pages.
// The crew token lives only in this module's memory: never on disk, never
// logged, never sent to the browser. CREATORSPHERE_URL overrides the base URL
// (the tests use a local fake).

import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnClaude, validModel, modelFor } from "./models.mjs";

// The site folder: a saved site folder, a saved repo root (pre-monorepo setting), or ../site next to workbench.
export function resolveSite(saved, appDir) {
  if (saved && existsSync(path.join(saved, "support.js"))) return saved;
  if (saved && existsSync(path.join(saved, "site", "support.js"))) return path.join(saved, "site");
  const mono = path.resolve(appDir, "..", "site");
  if (existsSync(path.join(mono, "support.js"))) return mono;
  return saved || path.join(os.homedir(), "Documents", "GitHub", "CreatorSphere", "site");
}

export const BASE = process.env.CREATORSPHERE_URL || "https://emhtpgfgmtbmscwvpzqq.supabase.co";
export const KEY = "sb_publishable_jbkJ6iDiIE1ZjzOzbarwtg_83tHRXAs";
const err = (status, message, extra) => Object.assign(new Error(message), { status }, extra);

const DEMO_MAX = 10485760;

async function rest(method, p, body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  const h = { apikey: KEY, authorization: `Bearer ${KEY}`, accept: "application/json", ...headers };
  if (body !== undefined && !raw) h["content-type"] = "application/json";
  let res;
  try {
    res = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : raw ? body : JSON.stringify(body), signal: AbortSignal.timeout(25000) });
  } catch (e) {
    throw err(502, `Could not reach CreatorSphere: ${e.message}`);
  }
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const detail = data.message || data.error || res.statusText;
    throw err(502, `CreatorSphere: ${detail}`, { detail });
  }
  return data;
}

// ------------------------------------------------------------ login state
let creds = async () => null;
let token = null;
let loggingIn = null;
let blocked = null; // set after a failed login; cleared only by configure()
export const isBlocked = () => !!blocked;
let onReject = null;
let gen = 0;
const blockedErr = (why) => err(401, `CreatorSphere login failed: ${why} Update the PIN in Settings.`);

// Call again only when the crew or the PIN changes. `rejected` restores a block
// persisted from an earlier run; `onReject` is awaited after a refused login so
// the caller can persist that block (4 wrong PINs lock the account for 15 min).
export function configure(fn, { rejected = false, onReject: cb = null } = {}) {
  creds = fn;
  token = null;
  loggingIn = null;
  blocked = rejected ? blockedErr("the saved PIN was refused.") : null;
  onReject = cb;
  gen++;
}

export async function listCrew() {
  return rest("GET", "/rest/v1/crew?select=id,name&order=sort.asc,name.asc");
}

export async function login(crewId, pin) {
  const r = await rest("POST", "/rest/v1/rpc/crew_login", { p_crew: crewId, p_pin: pin });
  if (!r.ok) throw err(401, r.message || "Login failed.");
  return r.token;
}

// One login at a time; a wrong PIN blocks further tries (4 wrong = 15 min lockout).
function ensureLogin() {
  if (blocked) return Promise.reject(blocked);
  if (loggingIn) return loggingIn;
  const g = gen;
  loggingIn = (async () => {
    const c = await creds();
    if (!c) throw err(400, "Connect CreatorSphere in Settings first.");
    try {
      const t = await login(c.crewId, c.pin);
      if (g === gen) token = t;
      return t;
    } catch (e) {
      if (e.status !== 401) throw e;
      const b = blockedErr(e.message);
      if (g === gen) { blocked = b; await onReject?.(); }
      throw b;
    }
  })().finally(() => { if (g === gen) loggingIn = null; });
  return loggingIn;
}

export async function crewRpc(fn, args = {}) {
  if (blocked) throw blocked;
  let t = token || (await ensureLogin());
  let r = await rest("POST", "/rest/v1/rpc/" + fn, { ...args, p_token: t });
  if (r?.ok === false && r.error === "session") {
    if (token === t) token = null;
    t = token || (await ensureLogin());
    r = await rest("POST", "/rest/v1/rpc/" + fn, { ...args, p_token: t });
  }
  if (r?.ok) return r;
  throw err(r?.error === "forbidden" ? 403 : 400, r?.message || r?.error || "CreatorSphere refused the request.");
}

// ---------------------------------------------------------------- publish
// Each list loads on its own: a missing RPC (e.g. 0007 not applied) gives null, not an error.
export async function items() {
  const rs = await Promise.allSettled([crewRpc("crew_list_demos"), crewRpc("crew_my_products"), crewRpc("crew_my_projects")]);
  if (rs.every((r) => r.status === "rejected")) throw rs[0].reason;
  const [d, p, j] = rs.map((r) => (r.status === "fulfilled" ? r.value : null));
  return {
    demos: d && (d.demos || []).filter((x) => !x.revoked_at),
    products: p && (p.products || []).map(({ id, name, published }) => ({ id, name, published })),
    projects: j && (j.projects || []).map(({ id, title, published }) => ({ id, title, published })),
  };
}

// ---------------------------------------------------------------- catalog
// Everything the Products and Demos views show. Each part loads on its own, so a
// missing RPC or table (e.g. a migration not applied) gives null, not an error.
export async function catalog() {
  const rs = await Promise.allSettled([
    crewRpc("crew_my_products"), crewRpc("crew_my_projects"), crewRpc("crew_list_demos"),
    rest("GET", "/rest/v1/product_categories?select=id,label&order=sort.asc"), rest("GET", "/rest/v1/services?select=id,name&order=sort.asc"), listCrew(),
  ]);
  if (rs.slice(0, 3).every((r) => r.status === "rejected")) throw rs[0].reason;
  const [p, j, d, categories, services, crew] = rs.map((r) => (r.status === "fulfilled" ? r.value : null));
  const page = ({ custom_html, ...row }) => ({ ...row, has_page: !!custom_html });
  return {
    products: p && (p.products || []).map(page),
    projects: j && (j.projects || []).map(page),
    demos: d && (d.demos || []).filter((x) => !x.revoked_at),
    categories: categories || [], services: services || [], crew: crew || [],
  };
}

export const FIELDS = {
  product: ["name", "cat", "price_amount", "price_from", "digital", "blurb", "description", "specs", "images", "makers"],
  project: ["title", "client", "year", "blurb", "image", "services", "crew"],
};

async function ownRow(kind, id) {
  const k = Object.hasOwn(PAGE, kind) ? PAGE[kind] : null;
  if (!k) throw err(400, "Pick a listing or a portfolio entry.");
  const row = ((await crewRpc(k.list))[k.rows] || []).find((x) => x.id === id);
  if (!row) throw err(404, k.gone);
  return { k, row };
}

// The save replaces the whole row and p_publish:false unpublishes, so an edit resends
// the row merged with the picked fields, keeps `published`, and never sends custom_html.
export async function saveItem(kind, id, data, publish) {
  if (!FIELDS[kind]) throw err(400, "Pick a listing or a portfolio entry.");
  const picked = Object.fromEntries(FIELDS[kind].filter((f) => data && f in data).map((f) => [f, data[f]]));
  let body;
  if (id) {
    const { row } = await ownRow(kind, id);
    const { custom_html, ...keep } = row;
    body = { p_id: row.id, p_data: { ...keep, ...picked }, p_publish: publish ?? row.published };
  } else body = { p_id: null, p_data: picked, p_publish: !!publish };
  const k = PAGE[kind];
  let r;
  try { r = await crewRpc(k.save, body); } catch (e) {
    // Before 0008 the save only knows the old categories and refuses `service`.
    if (kind === "product" && picked.cat === "service" && /pick a category/i.test(e.message)) throw err(400, "Needs migration 0008 (services).");
    throw e;
  }
  const { custom_html, ...saved } = r[k.out] || {};
  return { ...saved, has_page: !!custom_html };
}

export async function clearPage(kind, id) {
  const { k, row } = await ownRow(kind, id);
  const saved = (await crewRpc(k.save, { p_id: row.id, p_data: { ...row, custom_html: "" }, p_publish: row.published }))[k.out] || {};
  if (!("custom_html" in saved)) throw err(502, "CreatorSphere hasn't been updated for custom pages yet (migration 0008).");
  return { ok: true };
}

export async function deleteItem(kind, id) {
  await ownRow(kind, id);
  await crewRpc(kind === "product" ? "crew_delete_product" : "crew_delete_project", { p_id: id });
  return { ok: true };
}

// shortcut: JPEG only, no crop (the portal crops); add other types if crew ask.
export async function uploadImage(kind, jpg) {
  if (kind !== "product" && kind !== "project") throw err(400, "Pick a listing or a portfolio entry.");
  if (!Buffer.isBuffer(jpg) || jpg.length < 3 || jpg[0] !== 0xff || jpg[1] !== 0xd8 || jpg[2] !== 0xff) throw err(400, "Use a JPEG photo.");
  if (jpg.length > 10485760) throw err(400, "Photos are 10 MB max.");
  const { path: p } = await crewRpc("crew_upload_ticket", { p_kind: kind, p_ext: "jpg" });
  try {
    await rest("POST", "/storage/v1/object/media/" + p, jpg, { "content-type": "image/jpeg", "x-upsert": "false" });
  } catch (e) {
    throw err(502, `Upload failed: ${e.detail || e.message}`);
  }
  return `${BASE}/storage/v1/object/public/media/${p}`;
}

export const NEED_0009 = "Linking needs migration 0009.";
const DEMO_ACTIONS = {
  share: (id, a) => ["crew_share_demo", { p_id: id, p_email: a }],
  unshare: (id, a) => ["crew_unshare_demo", { p_id: id, p_email: a }],
  revoke: (id) => ["crew_revoke_demo", { p_id: id }],
  link: (id, a) => ["crew_link_demo", { p_id: id, p_project_id: a || null }],
};
export async function demoAction(action, id, arg) {
  if (!Object.hasOwn(DEMO_ACTIONS, action)) throw err(400, "Unknown demo action.");
  const [fn, args] = DEMO_ACTIONS[action](String(id || ""), arg == null ? null : String(arg));
  try {
    return (await crewRpc(fn, args)).demo;
  } catch (e) {
    if (action === "link" && /could not find the function|schema cache|does not exist|project_id/i.test(e.message)) throw err(409, NEED_0009);
    throw e;
  }
}

export function warnings(html) {
  const w = [];
  if (/window\.claude\b/.test(html)) w.push("Uses window.claude, which CreatorSphere does not support.");
  if (/claude\.ai/i.test(html)) w.push("Mentions claude.ai. Clients should not see Claude branding.");
  return w;
}

const PAGE = {
  product: { list: "crew_my_products", rows: "products", save: "crew_save_product", out: "product", name: "name", gone: "That listing isn't yours to edit." },
  project: { list: "crew_my_projects", rows: "projects", save: "crew_save_project", out: "project", name: "title", gone: "That project isn't yours to edit." },
};

const MIME = { ".js": "text/javascript", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".otf": "font/otf", ".css": "text/css", ".json": "application/json" };
// A published page is ONE file, so the local files it points at (assets/…) would be missing on the site.
// Fold them in: local scripts become inline scripts (with "</script" and "<!--" escaped so the HTML parser cannot end or swallow the tag), everything else becomes a data: URI. Only files inside `dir` are read.
export async function inlineLocalAssets(buf, dir) {
  let html = buf.toString("utf8");
  const root = path.resolve(dir) + path.sep;
  const read = async (rel) => {
    const f = path.resolve(dir, rel.split("?")[0].split("#")[0]);
    if (!f.startsWith(root)) return null;
    return fs.readFile(f).catch(() => null);
  };
  const scripts = [...html.matchAll(/<script\b([^>]*?)\ssrc="(?!https?:|\/\/|data:)([^"]+)"([^>]*)><\/script>/gi)];
  for (const m of scripts) {
    const body = await read(m[2]);
    if (body) html = html.replace(m[0], () => `<script${m[1]}${m[3]}>${body.toString("utf8").replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\x21--")}</script>`);
  }
  const refs = new Set(html.match(/(?<![\w./:-])(?:\.\/)?assets\/[\w@%+.\/-]+/g) || []);
  for (const ref of refs) {
    const body = await read(ref);
    const type = MIME[path.extname(ref).toLowerCase()];
    if (body && type) html = html.split(ref).join(`data:${type};base64,${body.toString("base64")}`);
  }
  return Buffer.from(html, "utf8");
}

export async function publish(html, target) {
  const kind = target?.kind;
  if (kind === "demo") return publishDemo(html, target);
  const k = Object.hasOwn(PAGE, kind) ? PAGE[kind] : null;
  if (!k) throw err(400, "Pick where to publish.");
  const text = html.toString("utf8");
  if (!text.trim()) throw err(400, "That file is empty.");
  const row = ((await crewRpc(k.list))[k.rows] || []).find((x) => x.id === target.id);
  if (!row) throw err(404, k.gone);
  // The save replaces the whole row, and p_publish:false unpublishes: resend everything.
  const r = await crewRpc(k.save, { p_id: row.id, p_data: { ...row, custom_html: text }, p_publish: row.published });
  const saved = r[k.out] || {};
  // Before 0008 the save ignores custom_html and still answers ok. The server trims spaces (btrim).
  if (saved.custom_html !== text.replace(/^ +| +$/g, "")) throw err(502, "CreatorSphere hasn't been updated for custom pages yet (migration 0008).");
  return { kind, id: row.id, title: row[k.name], published: saved.published ?? row.published, warnings: warnings(text) };
}

async function publishDemo(html, target) {
  if (html.length > DEMO_MAX) throw err(400, "Demos are 10 MB max.");
  let base = { title: String(target.title || "").trim(), note: "", expires_at: null };
  if (!target.id && (!base.title || base.title.length > 80)) throw err(400, "Give the demo a title (80 characters max).");
  if (target.id) {
    const d = ((await crewRpc("crew_list_demos")).demos || []).find((x) => x.id === target.id && !x.revoked_at);
    if (!d) throw err(404, "That demo is gone or isn't yours.");
    // crew_save_demo replaces title, note and expiry: copy them over.
    base = { title: d.title, note: d.note ?? "", expires_at: d.expires_at ?? null };
  }
  const { path: p } = await crewRpc("crew_demo_upload_ticket");
  try {
    await rest("POST", "/storage/v1/object/demos/" + p, html, { "content-type": "text/html", "x-upsert": "false" });
  } catch (e) {
    throw err(502, `Upload failed: ${e.detail || e.message}`);
  }
  // Only a new demo takes a link; republishing an existing one keeps its link (absent key).
  const link = !target.id && "project_id" in target ? { project_id: target.project_id || null } : {};
  const demo = (await crewRpc("crew_save_demo", { p_id: target.id || null, p_data: { ...base, path: p, ...link } })).demo;
  let shares = demo.shares || [];
  for (const email of (target.emails || []).map((x) => String(x).trim()).filter(Boolean)) {
    try {
      shares = (await crewRpc("crew_share_demo", { p_id: demo.id, p_email: email })).demo?.shares || shares;
    } catch (e) {
      throw err(400, `Saved the demo, but sharing with ${email} failed: ${e.message}`);
    }
  }
  const w = warnings(html.toString("utf8"));
  // Before 0009 the save ignores project_id and the demo comes back without it.
  if (link.project_id && demo.project_id !== link.project_id) w.push(NEED_0009 + " The demo was saved unlinked.");
  return { kind: "demo", id: demo.id, title: demo.title, shares, warnings: w };
}

// ---------------------------------------------------------------- contract
// The contract is read from the CreatorSphere repo on disk, its single source.
export async function readContract(repo) {
  try {
    return await fs.readFile(path.join(repo, "docs", "custom-page-contract.md"), "utf8");
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") throw err(404, `Can't find docs/custom-page-contract.md in ${repo}. Set the CreatorSphere folder in Settings.`);
    throw e;
  }
}

// ---------------------------------------------------------- artifact import
// Spike verdict: WORKS against the owner's real Claude Design artifact, with
// Artifact "read" into an out_dir, one CLI run per pass, and the page built here.
// No bypass mode: only the Artifact tool is allowed, with acceptEdits.
// Hardening (checked with claude 2.1.329): --tools leaves Artifact as the only built-in tool,
// ArtifactComments/ArtifactData (still offered) are denied, no MCP servers load, and
// anything that would prompt is denied. "Artifact(read)" did NOT limit actions (a "list"
// call still ran), so the action is limited only by the prompt; delete is still denied
// because it always asks.
// shortcut: Artifact publish/update are not blocked by a rule, only by the prompt; use an action specifier once Claude Code supports one.
export const IMPORT_ARGS = [
  "--output-format", "json", "--max-turns", "30", "--permission-mode", "acceptEdits", "--permission-prompts", "none",
  "--strict-mcp-config", "--tools", "Artifact", "--allowedTools", "Artifact", "--disallowedTools", "ArtifactComments,ArtifactData",
];
const ARTIFACT_URL_RE = /^https:\/\/claude\.ai\/(code\/)?artifact\/[A-Za-z0-9_-]+$/;
// Returns the link without its #fragment, or throws 400. The URL goes into a prompt, so it must stay this strict.
export function artifactUrl(raw) {
  const u = String(raw || "").trim().replace(/#.*$/s, "");
  if (!ARTIFACT_URL_RE.test(u)) throw err(400, "Paste a claude.ai artifact link.");
  return u;
}
export const IMPORT_FALLBACK = "Couldn't import that artifact automatically. Download the HTML from claude.ai and drop it into design/, then pick it here.";
const BOARD_RE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,100}\.html$/;
const BLOB_MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml" };

export function importPrompt(url, outDir, { paths = [], ids = [] } = {}) {
  return [
    `Use your Artifact tool with action "read" on this artifact: ${url}`,
    `Pass out_dir set to exactly this absolute path: ${outDir}`,
    paths.length ? `Read these published files in one call with paths: ${JSON.stringify(paths)}` : "",
    ids.length ? `Read each of these asset ids with its own call, path set to the id: ${ids.join(", ")}` : "",
    "Only use action read. Never publish, delete, pin or update anything.",
    "Never read index.html, anything under artifact-type/, or SKILL.md. Do not write, edit, summarise or re-type any file yourself.",
    "When every read has succeeded, reply DONE. If any read fails, reply exactly IMPORT_FAILED: <reason>.",
  ].filter(Boolean).join("\n");
}

// Pick the interactive board, or the only board; otherwise list boards (in canvas order) for the user.
export function pickBoard(canvas) {
  const boards = canvas?.boards || {};
  const names = Object.keys(boards).filter((b) => BOARD_RE.test(b) && b !== "index.html");
  const order = [...(canvas?.order || []).filter((b) => names.includes(b)), ...names.filter((b) => !(canvas?.order || []).includes(b))];
  const live = order.filter((b) => boards[b].is_interactive);
  if (live.length === 1) return { board: live[0] };
  if (order.length === 1) return { board: order[0] };
  if (!order.length) throw new Error("the artifact has no boards");
  return { boards: order.map((file) => ({ file, title: boards[file].title || file })) };
}

export const blobIds = (html) => [...new Set([...html.matchAll(/\/_blob\/([0-9a-f]{32})|(['"])([0-9a-f]{32})\2/g)].map((m) => m[1] || m[3]))];

// Inline CreatorSphere's support.js runtime and every blob, so the page is one self-contained file.
export function buildBoard(html, blobs, supportJs) {
  const tag = /<script\s+src=["']\.\/support\.js["']\s*><\/script>/i;
  // __resources={} skips the runtime's fetch(location.href) self-reload, which fails in srcdoc/CSP.
  const rt = supportJs.replace(/<\/script/gi, "<\\/script");
  html = html.replace(tag, () => "<script>window.__resources={}</script><script>" + rt + "</script>");
  for (const [id, uri] of Object.entries(blobs)) {
    html = html.split("/_blob/" + id).join(uri);
    html = html.replace(new RegExp(`(['"])${id}\\1`, "g"), (_, q) => q + uri + q);
  }
  html = html.replace(/(['"])\/_blob\/\1/g, "$1$1"); // const IMG = '/_blob/' -> ''
  const left = html.match(/_blob\/[0-9a-zA-Z]*/);
  if (left) throw new Error(`unresolved asset ${left[0]}`);
  return html;
}

// The model comes from the caller (a job class in models.mjs), never from the arg lists.
export function claudePass({ bin, shell, cwd, timeoutMs, model, args = IMPORT_ARGS, label = "pass" }, prompt) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawnClaude(bin, ["-p", "--model", validModel(model) || modelFor("fetch"), ...args], { cwd, shell, windowsHide: true }); } catch (e) { return reject(new Error(e.message)); }
    let out = "", done = false;
    const finish = (e, v) => { if (done) return; done = true; clearTimeout(timer); e ? reject(e) : resolve(v); };
    const timer = setTimeout(() => { child.kill("SIGKILL"); finish(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)} s`)); }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", () => {});
    child.on("error", (e) => finish(new Error(e.message)));
    child.on("close", (code) => {
      let r; try { r = JSON.parse(out); } catch { r = null; }
      const text = String(r?.result || "");
      if (r?.permission_denials?.length) return finish(new Error(`${r.permission_denials[0].tool_name} was not allowed`));
      if (/IMPORT_FAILED/.test(text)) return finish(new Error(text.slice(text.indexOf("IMPORT_FAILED")).split("\n")[0]));
      if (code !== 0 || !r || r.is_error) return finish(new Error(`claude exited with code ${code}`));
      finish(null, r);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}

// One import step. Without `board` it reads canvas.json first and may return
// { boards } for the user to pick; then call again with that board.
// Success: { file: "design/<slug>.html" }. Any failure: 422 with IMPORT_FALLBACK.
export async function importArtifact({ bin, shell, cwd, url, board, repo, timeoutMs = 300000, model }) {
  url = artifactUrl(url);
  const tmp = path.join(cwd, ".workbench-import", crypto.randomBytes(8).toString("hex"));
  try {
    if (board != null && (!BOARD_RE.test(board) || board === "index.html")) throw new Error("bad board name");
    const support = await fs.readFile(path.join(repo, "support.js"), "utf8").catch(() => { throw new Error(`support.js not found in ${repo}`); });
    await fs.mkdir(tmp, { recursive: true });
    const run = async (want, label) => {
      await claudePass({ bin, shell, cwd, timeoutMs, model, label }, importPrompt(url, tmp, want));
    };
    if (board == null) {
      await run({ paths: ["project/canvas.json"] }, "reading canvas.json");
      const canvas = JSON.parse(await fs.readFile(path.join(tmp, "project", "canvas.json"), "utf8").catch(() => { throw new Error("canvas.json was not saved"); }));
      const pick = pickBoard(canvas);
      if (pick.boards) return { boards: pick.boards };
      board = pick.board;
    }
    await run({ paths: ["project/" + board] }, `reading ${board}`);
    const html = await fs.readFile(path.join(tmp, "project", board), "utf8").catch(() => { throw new Error(`${board} was not saved`); });
    const ids = blobIds(html);
    if (ids.length) await run({ ids }, "copying assets");
    const files = await fs.readdir(tmp);
    const blobs = {};
    for (const id of ids) {
      const f = files.find((x) => x === id || x.startsWith(id + "."));
      if (!f) throw new Error(`asset ${id} was not saved`);
      blobs[id] = `data:${BLOB_MIME[path.extname(f).toLowerCase()] || "application/octet-stream"};base64,` + (await fs.readFile(path.join(tmp, f))).toString("base64");
    }
    const page = buildBoard(html, blobs, support);
    if (Buffer.byteLength(page) > DEMO_MAX) throw err(400, "Demos are 10 MB max.");
    const slug = board.replace(/(\.dc)?\.html$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "artifact";
    await fs.mkdir(path.join(cwd, "design"), { recursive: true });
    for (let i = 1; ; i++) {
      const name = `${slug}${i > 1 ? "-" + i : ""}.html`;
      try { await fs.writeFile(path.join(cwd, "design", name), page, { flag: "wx" }); return { file: "design/" + name }; }
      catch (e) { if (e.code !== "EEXIST" || i > 99) throw e; }
    }
  } catch (e) {
    if (e.status) throw e; // our own clear message (e.g. the size cap)
    throw err(422, `${IMPORT_FALLBACK} (${String(e.message).split("\n")[0]})`);
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
    await fs.rmdir(path.join(cwd, ".workbench-import")).catch(() => {});
  }
}

const CONTRACT_HEADER = "<!-- Refreshed from site/docs/custom-page-contract.md on open. Don't edit; change the source or add notes in CLAUDE.md -->\n";

// Keep CONTRACT.md in a linked project the same as the site's contract. Never throws.
// Write CONTRACT.md into dir (never through a symlink or hard link). Returns "same", "created" or "updated".
export async function writeContract(dir, siteDir) {
  const text = CONTRACT_HEADER + await readContract(siteDir);
  const file = path.join(dir, "CONTRACT.md");
  // Never write through a symlink or a hard link (it would change a file outside the project): replace the name itself.
  const st = await fs.lstat(file).catch(() => null);
  if (st && (st.isSymbolicLink() || st.nlink > 1)) await fs.unlink(file);
  const cur = await fs.readFile(file, "utf8").catch(() => null);
  if (cur === text) return "same";
  await fs.writeFile(file, text);
  return cur === null ? "created" : "updated";
}
export async function syncContract(dir, siteDir) {
  try {
    const wb = JSON.parse(await fs.readFile(path.join(dir, ".workbench.json"), "utf8"));
    if (!wb?.creatorsphere) return "skipped";
    return await writeContract(dir, siteDir);
  } catch { return "skipped"; }
}
