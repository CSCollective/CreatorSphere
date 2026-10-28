// Structure diagrams generated from the code itself. Each returns { title, nodes, edges, notes }.
// nodes: { id, label, group? }  edges: { from, to }

import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const SKIP = new Set(["node_modules", ".git", "dist", "build", ".gradle", ".expo", ".next", ".idea", "Pods", "coverage", ".claude", "docs", "android", "ios", "assets", "vendor", "__pycache__", ".venv", "venv", "target"]);
const CODE = /\.(m?[jt]sx?|cjs)$/;

async function walk(dir, rel = "", out = [], cap = 800) {
  if (out.length >= cap) return out;
  let es = [];
  try { es = await fs.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of es) {
    if (SKIP.has(e.name) || e.name.startsWith(".")) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await walk(dir, r, out, cap); else if (CODE.test(e.name)) out.push(r);
  }
  return out;
}

export async function folderTree(dir, name) {
  const nodes = [{ id: ".", label: name + "/", group: "dir" }], edges = [];
  async function rec(rel, depth) {
    if (depth > 3 || nodes.length > 70) return;
    let es = [];
    try { es = await fs.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return; }
    es.sort((a, b) => (b.isDirectory() - a.isDirectory()) || a.name.localeCompare(b.name));
    for (const e of es.slice(0, 14)) {
      if (SKIP.has(e.name) || e.name.startsWith(".")) continue;
      if (!e.isDirectory() && depth >= 2) continue;
      const id = rel === "." ? e.name : `${rel}/${e.name}`;
      nodes.push({ id, label: e.name + (e.isDirectory() ? "/" : ""), group: e.isDirectory() ? "dir" : "file" });
      edges.push({ from: rel, to: id });
      if (e.isDirectory()) await rec(id, depth + 1);
    }
  }
  await rec(".", 1);
  return { title: `Folder tree · ${name}`, nodes, edges, notes: [] };
}

async function readJson(p) { try { return JSON.parse((await fs.readFile(p, "utf8")).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "")); } catch { return null; } }

// alias rules from tsconfig/jsconfig "paths" (best effort), plus common "@/" and "~/" -> src/
async function aliasRules(dir) {
  const rules = [];
  for (const f of ["tsconfig.json", "jsconfig.json"]) {
    const c = await readJson(path.join(dir, f)); const o = c?.compilerOptions; if (!o?.paths) continue;
    const baseUrl = (o.baseUrl || ".").replace(/^\.\//, "").replace(/^\.$/, "");
    for (const [k, v] of Object.entries(o.paths)) if (v[0]) rules.push({ pre: k.replace(/\*$/, ""), to: path.posix.join(baseUrl, v[0].replace(/\*$/, "")) });
  }
  if (!rules.length) rules.push({ pre: "@/", to: "src/" }, { pre: "~/", to: "src/" });
  return rules;
}

function resolveImport(files, fromFile, spec, rules = []) {
  let base;
  if (spec.startsWith(".")) base = path.posix.join(path.posix.dirname(fromFile), spec);
  else { const r = rules.find((x) => x.pre && spec.startsWith(x.pre)); if (!r) return null; base = path.posix.join(r.to, spec.slice(r.pre.length)); }
  base = path.posix.normalize(base).replace(/\/$/, "");
  const exts = ["ts", "tsx", "js", "jsx", "mjs", "cjs"];
  const stripped = base.replace(/\.(m?[jt]sx?|cjs)$/, "");
  const cands = [base, ...exts.map((e) => `${base}.${e}`), ...exts.map((e) => `${base}/index.${e}`), ...(stripped !== base ? exts.map((e) => `${stripped}.${e}`) : [])];
  return cands.find((c) => files.has(c)) || null;
}

const humanize = (s) => s.replace(/\.[a-z]+$/i, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").toLowerCase();
// Cheap plain-English description from leading comment, exports and names. No model calls.
function describeFile(f, src) {
  const base = path.posix.basename(f), kind = /\.tsx$|\.jsx$/.test(base) ? "component" : "module";
  let lead = "";
  const m = src.match(/^\s*(?:\/\*\*?([\s\S]*?)\*\/|((?:\/\/[^\n]*\n?)+))/);
  if (m) lead = (m[1] || m[2] || "").split("\n").map((l) => l.replace(/^\s*(\*|\/\/+)\s?/, "").trim()).filter((l) => l && !/^(eslint|@ts-|prettier|istanbul|copyright|licen)/i.test(l)).join(" ").replace(/\s+/g, " ").trim();
  if (lead.length > 160) lead = lead.slice(0, 157).replace(/\s\S*$/, "") + "...";
  const names = [];
  const re = /export\s+(?:default\s+)?(?:async\s+)?(?:function\*?|class|const|let|var|type|interface|enum)\s+([A-Za-z_$][\w$]*)/g;
  let x; while ((x = re.exec(src)) && names.length < 6) if (!names.includes(x[1])) names.push(x[1]);
  const defName = (src.match(/export\s+default\s+(?:async\s+)?(?:function\s+|class\s+)?([A-Za-z_$][\w$]*)/) || [])[1];
  if (defName && !["function", "class", "async"].includes(defName) && !names.includes(defName)) names.unshift(defName);
  const lines = src.split("\n").length;
  const parts = [];
  if (lead) parts.push(lead);
  else if (/^(index|App)\.[jt]sx?$/.test(base) && !names.length) parts.push("Entry or barrel file");
  else parts.push(`${kind[0].toUpperCase() + kind.slice(1)} for ${humanize(base === "index.ts" || base === "index.tsx" ? path.posix.basename(path.posix.dirname(f)) : base)}`);
  if (names.length) parts.push((/\.tsx$|\.jsx$/.test(base) ? "Defines " : "Exports ") + names.join(", ") + ".");
  parts.push(`${lines} lines.`);
  return parts.join(" ");
}

const ENTRY = /^(index|App|main|server|cli)\.[mc]?[jt]sx?$|^(app|pages)\/.*\.[jt]sx?$|^src\/(index|main|App)\.[jt]sx?$/;

async function scanProject(dir) {
  const all = (await walk(dir, "", [], 3000)).filter((f) => CODE.test(f) && !/\.(test|spec)\.|\.d\.ts$|\.config\.[mc]?js$/.test(f));
  const files = new Set(all), rules = await aliasRules(dir), edges = [], desc = new Map(), seen = new Set();
  for (const f of all.slice(0, 1500)) {
    let src = ""; try { src = await fs.readFile(path.join(dir, f), "utf8"); } catch { continue; }
    desc.set(f, describeFile(f, src));
    const re = /(?:import\s[^'"]*?from\s*|export\s[^'"]*?from\s*|import\s*\(\s*|require\(\s*|import\s+)['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(src))) { const t = resolveImport(files, f, m[1], rules); const k = f + ">" + t; if (t && t !== f && !seen.has(k)) { seen.add(k); edges.push({ from: f, to: t }); } }
  }
  return { all, edges, desc };
}

function findCycles(edges) {
  const adj = new Map();
  for (const e of edges) (adj.get(e.from) || adj.set(e.from, []).get(e.from)).push(e.to);
  const cycles = [], state = new Map(), stack = [];
  const dfs = (n) => {
    state.set(n, 1); stack.push(n);
    for (const t of adj.get(n) || []) {
      if (state.get(t) === 1) { if (cycles.length < 10) cycles.push([...stack.slice(stack.indexOf(t)), t]); }
      else if (!state.get(t)) dfs(t);
    }
    stack.pop(); state.set(n, 2);
  };
  for (const n of adj.keys()) if (!state.get(n)) dfs(n);
  return cycles;
}

export async function importGraph(dir, name) {
  const { all, edges, desc } = await scanProject(dir);
  const deg = new Map(), indeg = new Map();
  for (const e of edges) { deg.set(e.from, (deg.get(e.from) || 0) + 1); deg.set(e.to, (deg.get(e.to) || 0) + 1); indeg.set(e.to, (indeg.get(e.to) || 0) + 1); }
  const entries = new Set(all.filter((f) => ENTRY.test(f) || (deg.has(f) && !indeg.has(f) && /^(src\/)?[^/]+\.[jt]sx?$/.test(f))));
  // keep entry points, then most-connected files, capped for readability
  const keep = new Set([...entries].filter((f) => deg.has(f)));
  for (const [id] of [...deg.entries()].sort((a, b) => b[1] - a[1])) { if (keep.size >= 40) break; keep.add(id); }
  const nodes = [...keep].map((id) => ({ id, label: id.split("/").slice(-2).join("/"), group: entries.has(id) ? "entry" : "file", folder: path.posix.dirname(id), desc: desc.get(id) || "", entry: entries.has(id) }));
  const kept = edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  const notes = [`Showing the ${nodes.length} most connected of ${all.length} source files (plus entry points, in amber). Arrows point from the importing file to the file it uses. Click a box to read what the file does. See the "architecture" diagram for the folder-level picture.`, ...findCycles(edges).map((c) => "Circular import: " + c.join(" → "))];
  return { title: `Import graph · ${name} · ${all.length} source files`, nodes, edges: kept, notes, meta: { files: all.length, shown: nodes.length } };
}

const FOLDER_HINT = [[/screens?|pages?|views?|routes?/i, "Full-page screens the user navigates between"], [/components?|ui/i, "Reusable interface pieces shared across screens"], [/state|store|context|redux|hooks?/i, "Shared app state and hooks"], [/audio|sound|sounds|synth|dsp/i, "Sound and audio processing"], [/cloud|api|services?|net|supabase/i, "Talks to servers and online services"], [/model|models|types|schema/i, "Data shapes and core domain logic"], [/theme|styles?|icons?|assets?/i, "Look and feel: colours, icons, styling"], [/utils?|lib|helpers?|haptics/i, "Small helpers used in many places"], [/legal/i, "Legal text and policies"]];

// Folder-level architecture: one box per folder with a summary, arrows weighted by import count.
export async function architecture(dir, name) {
  const { all, edges, desc } = await scanProject(dir);
  const depthOf = (f) => { const p = path.posix.dirname(f).split("/"); if (p[0] === ".") return "(root)"; return p[0] === "src" || p[0] === "app" ? p.slice(0, 2).join("/") : p[0]; };
  const folders = new Map();
  for (const f of all) { const k = depthOf(f); (folders.get(k) || folders.set(k, []).get(k)).push(f); }
  const agg = new Map();
  for (const e of edges) { const a = depthOf(e.from), b = depthOf(e.to); if (a === b) continue; agg.set(a + "\0" + b, (agg.get(a + "\0" + b) || 0) + 1); }
  const connected = new Set([...agg.keys()].flatMap((k) => k.split("\0")));
  const nodes = [...folders.entries()].filter(([k, fs_]) => connected.has(k) || fs_.length > 1).map(([k, fs_]) => {
    const hint = FOLDER_HINT.find(([r]) => r.test(k.split("/").pop()))?.[1];
    const entry = fs_.filter((f) => ENTRY.test(f));
    const top = fs_.slice(0, 5).map((f) => path.posix.basename(f)).join(", ");
    return { id: k, label: `${k}/ (${fs_.length})`, group: entry.length ? "entry" : "dir", desc: `${hint || "Group of related files"}. ${fs_.length} file${fs_.length === 1 ? "" : "s"}${entry.length ? ", includes entry point " + entry.map((f) => path.posix.basename(f)).join(", ") : ""}. e.g. ${top}${fs_.length > 5 ? ", ..." : ""}.` };
  });
  const ids = new Set(nodes.map((n) => n.id));
  const out = [...agg.entries()].map(([k, c]) => { const [from, to] = k.split("\0"); return { from, to, count: c }; }).filter((e) => ids.has(e.from) && ids.has(e.to));
  const notes = ["Each box is a folder (file count in brackets); an arrow means files in the first folder import files from the second. Click a box for a summary.", ...findCycles(edges).slice(0, 3).map((c) => "Circular import: " + c.join(" → "))];
  return { title: `Architecture · ${name}`, nodes, edges: out, notes };
}

export async function routeMap(dir, name) {
  const root = ["app", "src/app"].find((r) => existsSync(path.join(dir, r)));
  if (!root) return { title: "Route map", nodes: [], edges: [], notes: ["No app/ folder found. This diagram is for Expo Router projects."] };
  const files = (await walk(path.join(dir, root))).filter((f) => CODE.test(f));
  const nodes = [{ id: "/", label: "/ (root layout)", group: "dir" }], edges = [], seen = new Set(["/"]);
  const routeOf = (f) => {
    let p = "/" + f.replace(CODE, "").replace(/\/index$/, "").replace(/^index$/, "");
    p = p.replace(/\/\([^)]+\)/g, "");
    return p === "" ? "/" : p;
  };
  for (const f of files.sort()) {
    if (/_layout$/.test(f.replace(CODE, ""))) continue;
    const r = routeOf(f);
    if (seen.has(r)) continue;
    seen.add(r);
    const parent = r.includes("/") && r.lastIndexOf("/") > 0 ? r.slice(0, r.lastIndexOf("/")) : "/";
    nodes.push({ id: r, label: r, group: /\[/.test(r) ? "dynamic" : "file" });
    edges.push({ from: seen.has(parent) ? parent : "/", to: r });
  }
  return { title: `Route map · ${name}`, nodes, edges, notes: [] };
}

export async function androidModules(dir, name) {
  const settingsF = ["settings.gradle.kts", "settings.gradle"].map((f) => path.join(dir, f)).find(existsSync);
  if (!settingsF) return { title: "Android modules", nodes: [], edges: [], notes: ["No settings.gradle(.kts) found."] };
  const settings = await fs.readFile(settingsF, "utf8");
  const mods = [...settings.matchAll(/["']:([\w:.-]+)["']/g)].map((m) => m[1]);
  const nodes = [{ id: "root", label: name, group: "dir" }], edges = [];
  for (const m of [...new Set(mods)]) {
    nodes.push({ id: m, label: ":" + m, group: "file" });
    edges.push({ from: "root", to: m });
    const bf = ["build.gradle.kts", "build.gradle"].map((f) => path.join(dir, ...m.split(":"), f)).find(existsSync);
    if (bf) for (const d of (await fs.readFile(bf, "utf8")).matchAll(/project\(\s*["']:([\w:.-]+)["']\s*\)/g)) edges.push({ from: m, to: d[1] });
  }
  // top-level packages of the app module (ui / data / ble ...)
  const javaRoot = path.join(dir, "app", "src", "main", "java");
  const kotlinRoot = path.join(dir, "app", "src", "main", "kotlin");
  for (const jr of [javaRoot, kotlinRoot]) {
    if (!existsSync(jr)) continue;
    let p = jr;
    for (let i = 0; i < 5; i++) { // descend single-child package chain (com/example/app)
      const es = (await fs.readdir(p, { withFileTypes: true })).filter((e) => e.isDirectory());
      if (es.length === 1) p = path.join(p, es[0].name); else break;
    }
    for (const e of (await fs.readdir(p, { withFileTypes: true })).filter((x) => x.isDirectory()).slice(0, 12)) {
      nodes.push({ id: "pkg:" + e.name, label: e.name + "/", group: "dynamic" });
      edges.push({ from: "app", to: "pkg:" + e.name });
    }
  }
  return { title: `Android modules · ${name}`, nodes, edges: edges.filter((e) => nodes.some((n) => n.id === e.from) && nodes.some((n) => n.id === e.to)), notes: [] };
}

export function deploymentMap(name, links, remote) {
  const nodes = [{ id: "p", label: name, group: "dir" }], edges = [];
  const add = (id, label, from = "p") => { nodes.push({ id, label, group: "file" }); edges.push({ from, to: id }); };
  const gh = links.githubRepo || remote;
  if (gh) add("gh", "GitHub · " + gh);
  if (links.cloudflareProject) add("cf", "Cloudflare · " + links.cloudflareProject, gh ? "gh" : "p");
  if (links.supabaseRef) add("sb", `Supabase · ${links.supabaseRef} (${links.supabaseEnv || "production"})`, links.cloudflareProject ? "cf" : "p");
  return { title: `Deployment map · ${name}`, nodes, edges, notes: nodes.length === 1 ? ["Nothing linked yet. Add links on the Project links screen."] : [] };
}

export function erd(tables, fks) {
  const nodes = tables.map((t) => ({ id: t.name, label: t.name, group: "file" }));
  const ids = new Set(nodes.map((n) => n.id));
  const clean = (s) => String(s).replace(/^public\./, "").replace(/"/g, "");
  const edges = fks.map((f) => ({ from: clean(f.src), to: clean(f.dst) })).filter((e) => ids.has(e.from) && ids.has(e.to));
  return { title: "Database ERD · public schema", nodes, edges, notes: ["Arrows point from the table holding the foreign key to the table it references."] };
}

export function toMermaid(d) {
  const id = (s) => "n" + [...String(s)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return "```mermaid\ngraph LR\n" + d.nodes.map((n) => `  ${id(n.id)}["${n.label.replace(/"/g, "'")}"]`).join("\n") + "\n" + d.edges.map((e) => `  ${id(e.from)} --> ${id(e.to)}`).join("\n") + "\n```\n";
}
