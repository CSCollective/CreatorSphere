// Typed parts of a workbench project, optionally linked to one CreatorSphere row.
// Stored outside the project repo, in one JSON file: { "<project>": [Item] }.
import fs from "node:fs/promises";
import crypto from "node:crypto";

export const ITEM_TYPES = ["listing", "portfolio", "demo", "design", "app", "website", "custom"];
export const CS_KIND = { listing: "product", portfolio: "project", demo: "demo" };
const ROOT = { listing: "creatorsphere", portfolio: "creatorsphere", demo: "creatorsphere", design: "creatorsphere", app: "apps", website: "apps", custom: "parts" };

export const slug = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40).replace(/-+$/, "") || "item";
const bad = (m) => Object.assign(new Error(m), { status: 400 });

function checkCs(type, cs) {
  if (cs == null) return null;
  if (CS_KIND[type] !== cs?.kind || typeof cs.id !== "string" || !cs.id) throw bad("That part type can't link to this CreatorSphere row.");
  return { kind: cs.kind, id: cs.id };
}
const checkTitle = (t) => {
  const v = String(t ?? "").trim();
  if (v.length < 1 || v.length > 80) throw bad("Give the part a title (80 characters max).");
  return v;
};

export function createItemStore(file) {
  let queue = Promise.resolve();
  const lock = (fn) => { const r = queue.then(fn); queue = r.catch(() => {}); return r; };

  async function read() {
    let text;
    try { text = await fs.readFile(file, "utf8"); } catch { return { data: {}, torn: false }; }
    try {
      const v = JSON.parse(text);
      if (v && typeof v === "object" && !Array.isArray(v)) return { data: v, torn: false };
    } catch {}
    return { data: {}, torn: true };
  }
  async function write(data, torn) {
    await fs.mkdir(file.replace(/[\\/][^\\/]*$/, ""), { recursive: true });
    if (torn) await fs.copyFile(file, file + ".bak").catch(() => {}); // keep what we could not read
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(data, null, 2));
    await fs.rename(tmp, file);
  }
  // Read-modify-write inside the queue.
  const edit = (fn) => lock(async () => { const { data, torn } = await read(); const r = await fn(data); await write(data, torn); return r; });

  const find = (data, project, id) => {
    const it = (data[project] || []).find((x) => x.id === id);
    if (!it) throw Object.assign(new Error("Part not found."), { status: 404 });
    return it;
  };
  const linkedElsewhere = (data, cs, exceptId) => Object.values(data).flat().some((x) => x.cs && x.cs.kind === cs.kind && x.cs.id === cs.id && x.id !== exceptId);

  return {
    list: (project) => lock(async () => (await read()).data[project] || []),
    add: (project, { type, title, label, cs }) => edit((data) => {
      if (!ITEM_TYPES.includes(type)) throw bad("Unknown part type.");
      const t = checkTitle(title);
      const link = checkCs(type, cs);
      if (link && linkedElsewhere(data, link)) throw bad("That CreatorSphere row is already linked to a part.");
      let lab;
      if (type === "custom") {
        lab = String(label ?? "").trim();
        if (lab.length < 1 || lab.length > 40) throw bad("Give the custom part a name (40 characters max).");
      }
      const list = data[project] || (data[project] = []);
      const taken = new Set(list.map((x) => x.folder));
      const base = `${ROOT[type]}/${slug(t)}`;
      let folder = base;
      for (let n = 2; taken.has(folder); n++) folder = `${base}-${n}`;
      const item = { id: crypto.randomBytes(4).toString("hex"), type, title: t, ...(lab ? { label: lab } : {}), folder, cs: link, createdAt: new Date().toISOString() };
      list.push(item);
      return item;
    }),
    update: (project, id, patch) => edit((data) => {
      const it = find(data, project, id);
      if ("title" in patch) it.title = checkTitle(patch.title);
      if ("cs" in patch) {
        const link = checkCs(it.type, patch.cs);
        if (link && linkedElsewhere(data, link, it.id)) throw bad("That CreatorSphere row is already linked to a part.");
        it.cs = link;
      }
      return it;
    }),
    remove: (project, id) => edit((data) => {
      find(data, project, id);
      data[project] = data[project].filter((x) => x.id !== id);
    }),
    removeProject: (project) => edit((data) => { delete data[project]; }),
  };
}
