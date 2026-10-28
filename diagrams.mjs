// Structure diagrams generated from the code itself. Each returns { title, nodes, edges, notes }.
// nodes: { id, label, group? }  edges: { from, to }

import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

const SKIP = new Set(["node_modules", ".git", "dist", "build", ".gradle", ".expo", ".next", ".idea", "Pods", "coverage", ".claude", "docs"]);
const CODE = /\.(m?[jt]sx?|cjs)$/;

async function walk(dir, rel = "", out = [], cap = 800) {
  if (out.length >= cap) return out;
  let es = [];
  try { es = await fs.readdir(path.join(dir, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of es) {
    if (SKIP.has(e.name) || e.name.startsWith(".")) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await walk(dir, r, out, cap); else out.push(r);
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

function resolveImport(files, fromFile, spec) {
  if (!spec.startsWith(".")) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  const cands = [base, ...["ts", "tsx", "js", "jsx", "mjs"].map((e) => `${base}.${e}`), ...["ts", "tsx", "js", "jsx"].map((e) => `${base}/index.${e}`)];
  return cands.find((c) => files.has(c)) || null;
}

export async function importGraph(dir, name) {
  const all = (await walk(dir)).filter((f) => CODE.test(f) && !/\.(test|spec)\./.test(f));
  const files = new Set(all);
  const edges = [];
  for (const f of all.slice(0, 500)) {
    let src = ""; try { src = await fs.readFile(path.join(dir, f), "utf8"); } catch { continue; }
    const re = /(?:import\s[^'"]*?from\s*|import\s*\(\s*|require\(\s*|import\s+)['"]([^'"]+)['"]/g;
    let m;
    while ((m = re.exec(src))) { const t = resolveImport(files, f, m[1]); if (t && t !== f) edges.push({ from: f, to: t }); }
  }
  const deg = new Map();
  for (const e of edges) { deg.set(e.from, (deg.get(e.from) || 0) + 1); deg.set(e.to, (deg.get(e.to) || 0) + 1); }
  const keep = new Set([...deg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 45).map((x) => x[0]));
  const nodes = [...keep].map((id) => ({ id, label: id.split("/").slice(-2).join("/"), group: "file" }));
  const kept = edges.filter((e) => keep.has(e.from) && keep.has(e.to));
  // circular imports (DFS over all edges)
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
  return { title: `Import graph · ${name} · ${all.length} source files`, nodes, edges: kept, notes: cycles.map((c) => "Circular import: " + c.join(" → ")), meta: { files: all.length, shown: nodes.length } };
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
