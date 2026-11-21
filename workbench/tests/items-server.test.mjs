// Parts: item routes, the merged /apps list, and removal that reaches CreatorSphere.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFake, CREW_ID } from "./fake-supabase.mjs";

const WB = fileURLToPath(new URL("../", import.meta.url));
const PORT = 4793, BASE = `http://localhost:${PORT}`;
let fake, srv, home, site, proj;
const api = async (p, method = "GET", body) => {
  const r = await fetch(BASE + "/api" + p, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const row = (id, name) => ({ id, name, title: name, cat: "print", price_amount: 5, published: true, makers: [], custom_html: null });

before(async () => {
  fake = await startFake();
  home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-items-"));
  site = await fs.mkdtemp(path.join(os.tmpdir(), "site-items-"));
  await fs.mkdir(path.join(site, "docs"));
  await fs.writeFile(path.join(site, "support.js"), "");
  await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "c\n");
  proj = await fs.mkdtemp(path.join(os.tmpdir(), "wb-proj-"));
  await fs.writeFile(path.join(proj, "package.json"), "{}");
  srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PORT: String(PORT), HOME: home, CREATORSPHERE_URL: fake.url, WORKBENCH_SECRETS: "file" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await api("/creatorsphere", "PUT", { crewId: CREW_ID, pin: "123456", repo: site })).status, 200);
  assert.equal((await api("/projects/open", "POST", { path: proj, name: "Music" })).status, 201);
});
after(async () => { srv.kill(); await fake.close?.(); await fs.rm(home, { recursive: true, force: true }); });
beforeEach(async () => {
  Object.assign(fake.state, { products: [row("p1", "Choon Deck")], projects: [], demos: [], forced: {} });
  for (const it of (await api("/projects/Music/items")).body) await api(`/projects/Music/items/${it.id}?confirm=1`, "DELETE");
});

const add = (b) => api("/projects/Music/items", "POST", b);

test("creating a listing makes its folder and shows in /apps", async () => {
  const r = await add({ type: "listing", title: "Choon Deck" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.match(await fs.readFile(path.join(proj, "creatorsphere/choon-deck/index.html"), "utf8"), /Choon Deck/);
  const apps = (await api("/projects/Music/apps")).body;
  const hit = apps.filter((a) => a.id === "creatorsphere/choon-deck");
  assert.equal(hit.length, 1);
  assert.equal(hit[0].item.type, "listing");
  assert.equal(hit[0].kind, "Product Listing");
});

test("custom part needs a name and keeps it as its kind", async () => {
  assert.equal((await add({ type: "custom", title: "Poster" })).status, 400);
  assert.equal((await add({ type: "custom", title: "Poster", label: "Print" })).status, 201);
  const a = (await api("/projects/Music/apps")).body.find((x) => x.id === "parts/poster");
  assert.equal(a.kind, "Print");
});

test("bad type is refused; a project with no parts lists as before", async () => {
  assert.equal((await add({ type: "bogus", title: "x" })).status, 400);
  const apps = (await api("/projects/Music/apps")).body;
  assert.ok(apps.length >= 1 && apps.every((a) => !a.item));
});

test("removal needs confirm=1", async () => {
  const it = (await add({ type: "listing", title: "A", cs: { kind: "product", id: "p1" } })).body;
  assert.equal((await api(`/projects/Music/items/${it.id}`, "DELETE")).status, 400);
  assert.equal(fake.state.products.length, 1);
});

test("removing a listing deletes only that product on CreatorSphere; the folder stays", async () => {
  fake.state.products.push(row("p2", "Other"));
  const it = (await add({ type: "listing", title: "Choon Deck", cs: { kind: "product", id: "p1" } })).body;
  assert.equal((await api(`/projects/Music/items/${it.id}?confirm=1`, "DELETE")).status, 200);
  assert.deepEqual(fake.state.products.map((x) => x.id), ["p2"]);
  assert.deepEqual((await api("/projects/Music/items")).body, []);
  await fs.access(path.join(proj, "creatorsphere/choon-deck"));
});

test("a row already gone on CreatorSphere still removes the part", async () => {
  fake.state.products = [];
  const it = (await add({ type: "listing", title: "Gone", cs: { kind: "product", id: "p1" } })).body;
  assert.equal((await api(`/projects/Music/items/${it.id}?confirm=1`, "DELETE")).status, 200);
});

test("removing a demo part revokes the demo", async () => {
  fake.state.demos = [{ id: "d1", title: "D", shares: [], views: [], revoked_at: null }];
  const it = (await add({ type: "demo", title: "D", cs: { kind: "demo", id: "d1" } })).body;
  assert.equal((await api(`/projects/Music/items/${it.id}?confirm=1`, "DELETE")).status, 200);
  assert.ok(fake.state.demos[0].revoked_at);
});

test("CreatorSphere failure keeps the part", async () => {
  const it = (await add({ type: "listing", title: "Keep", cs: { kind: "product", id: "p1" } })).body;
  fake.state.forced.crew_delete_product = { ok: false, code: "boom", message: "boom" };
  assert.ok((await api(`/projects/Music/items/${it.id}?confirm=1`, "DELETE")).status >= 400);
  assert.equal((await api("/projects/Music/items")).body.length, 1);
  assert.equal(fake.state.products.length, 1);
});

test("removing the project removes every part and its CreatorSphere rows, then unlists it", async () => {
  fake.state.projects = [{ id: "j1", title: "Case", published: true, services: [], crew: [CREW_ID] }];
  await add({ type: "listing", title: "Choon Deck", cs: { kind: "product", id: "p1" } });
  await add({ type: "portfolio", title: "Case", cs: { kind: "project", id: "j1" } });
  await add({ type: "app", title: "Mobile" });
  assert.equal((await api("/projects/Music", "DELETE")).status, 200);
  assert.deepEqual([fake.state.products.length, fake.state.projects.length], [0, 0]);
  assert.equal((await api("/projects")).body.some((p) => p.name === "Music"), false);
  await fs.access(proj); // the folder is never touched
  assert.equal((await api("/projects/open", "POST", { path: proj, name: "Music" })).status, 201);
  assert.deepEqual((await api("/projects/Music/items")).body, []);
});

test("a failing part stops the project removal and keeps the project listed", async () => {
  await add({ type: "listing", title: "Choon Deck", cs: { kind: "product", id: "p1" } });
  fake.state.forced.crew_delete_product = { ok: false, code: "boom", message: "boom" };
  const r = await api("/projects/Music", "DELETE");
  assert.equal(r.status, 502);
  assert.match(r.body.error || r.body.message || JSON.stringify(r.body), /Choon Deck/);
  assert.equal((await api("/projects")).body.some((p) => p.name === "Music"), true);
});
