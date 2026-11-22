// Product listing part: publish its index.html as the custom page, or go back to the default page.
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFake, CREW_ID } from "./fake-supabase.mjs";

const WB = fileURLToPath(new URL("../", import.meta.url));
const PORT = 4823, BASE = `http://localhost:${PORT}`;
let fake, srv, home, site, proj;
const api = async (p, method = "GET", body) => {
  const r = await fetch(BASE + "/api" + p, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const riser = () => ({ id: "p1", name: "Choon Deck", cat: "print", price_amount: 24, price_from: false, digital: false, blurb: "b", description: "", specs: [], images: [], makers: [], published: true, custom_html: null });

before(async () => {
  fake = await startFake();
  home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-lf-"));
  site = await fs.mkdtemp(path.join(os.tmpdir(), "site-lf-"));
  await fs.mkdir(path.join(site, "docs")); await fs.writeFile(path.join(site, "support.js"), "/*shop*/"); await fs.writeFile(path.join(site, "index.html"), "<!doctype html><html><head><title>Shop</title></head><body>shop</body></html>"); await fs.mkdir(path.join(site, "tests")); await fs.writeFile(path.join(site, "tests/x.js"), "x"); await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "c\n");
  proj = await fs.mkdtemp(path.join(os.tmpdir(), "wb-lfp-"));
  await fs.writeFile(path.join(proj, "package.json"), "{}");
  srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PORT: String(PORT), HOME: home, CREATORSPHERE_URL: fake.url, WORKBENCH_SECRETS: "file" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  await api("/creatorsphere", "PUT", { crewId: CREW_ID, pin: "123456", repo: site });
  await api("/projects/open", "POST", { path: proj, name: "Music" });
});
after(async () => { srv.kill(); await fake.close?.(); await fs.rm(home, { recursive: true, force: true }); });
beforeEach(async () => {
  Object.assign(fake.state, { products: [riser()], projects: [], demos: [], forced: {} });
  fake.calls.length = 0;
  for (const it of (await api("/projects/Music/items")).body) await api(`/projects/Music/items/${it.id}?confirm=1`, "DELETE");
  fake.state.products = [riser()];
});
const listing = async (cs = { kind: "product", id: "p1" }) => (await api("/projects/Music/items", "POST", { type: "listing", title: "Choon Deck", cs })).body;
const page = (it, html) => fs.writeFile(path.join(proj, it.folder, "index.html"), html);
const saves = () => fake.calls.filter((c) => c.path.endsWith("/crew_save_product"));

test("publish saves the file as custom_html and keeps the row's other fields and published", async () => {
  const it = await listing(); await page(it, "<h1>Custom</h1>");
  const r = await api(`/projects/Music/items/${it.id}/publish`, "POST");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const b = saves().pop().body;
  assert.equal(b.p_data.custom_html, "<h1>Custom</h1>");
  assert.equal(b.p_data.name, "Choon Deck");
  assert.equal(b.p_publish, true);
});

test("publish without a link says to link first", async () => {
  const it = await listing(null);
  const r = await api(`/projects/Music/items/${it.id}/publish`, "POST");
  assert.equal(r.status, 400);
  assert.equal(r.body.error, "Link or create the CreatorSphere listing first.");
  assert.equal(saves().length, 0);
});

test("over 200 KB and empty pages are refused without a save", async () => {
  const it = await listing();
  await page(it, "x".repeat(204801));
  let r = await api(`/projects/Music/items/${it.id}/publish`, "POST");
  assert.equal(r.status, 400); assert.match(r.body.error, /too big/i);
  await page(it, "  ");
  r = await api(`/projects/Music/items/${it.id}/publish`, "POST");
  assert.equal(r.status, 400); assert.match(r.body.error, /empty/i);
  assert.equal(saves().length, 0);
});

test("publish after the row was deleted on CreatorSphere gives the row-gone message", async () => {
  const it = await listing(); await page(it, "<p>x</p>");
  fake.state.products = [];
  const r = await api(`/projects/Music/items/${it.id}/publish`, "POST");
  assert.equal(r.status, 404);
});

test("revert clears the custom page and keeps the link", async () => {
  const it = await listing(); await page(it, "<p>x</p>");
  await api(`/projects/Music/items/${it.id}/publish`, "POST");
  const r = await api(`/projects/Music/items/${it.id}/revert`, "POST");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(saves().pop().body.p_data.custom_html, "");
  assert.equal((await api("/projects/Music/items")).body[0].cs.id, "p1");
});

test("a folder that leaves the project is refused", async () => {
  const it = await listing();
  const f = path.join(home, "ClaudeWorkbench/items.json");
  const data = JSON.parse(await fs.readFile(f, "utf8"));
  data.Music[0].folder = "../outside";
  await fs.writeFile(f, JSON.stringify(data));
  const r = await api(`/projects/Music/items/${it.id}/publish`, "POST");
  assert.ok(r.status >= 400);
  assert.equal(saves().length, 0);
});

const demoPart = async () => (await api("/projects/Music/items", "POST", { type: "demo", title: "Wireframe" })).body;

test("a demo part publishes as a client demo, standalone, and links itself", async () => {
  const it = await demoPart(); await page(it, "<h1>wire</h1>");
  const r = await api(`/projects/Music/items/${it.id}/publish`, "POST", {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(fake.state.demos.length, 1);
  assert.equal(fake.state.demos[0].title, "Wireframe");
  assert.equal(fake.state.demos[0].project_id, null);
  assert.deepEqual((await api("/projects/Music/items")).body[0].cs, { kind: "demo", id: fake.state.demos[0].id });
});

test("a demo part can be tied to a portfolio entry, and republish keeps one demo", async () => {
  fake.state.projects = [{ id: "j1", title: "Case", published: true, services: [], crew: [CREW_ID] }];
  const it = await demoPart(); await page(it, "<h1>wire</h1>");
  await api(`/projects/Music/items/${it.id}/publish`, "POST", { project_id: "j1" });
  assert.equal(fake.state.demos[0].project_id, "j1");
  await api(`/projects/Music/items/${it.id}/publish`, "POST", { project_id: null });
  assert.equal(fake.state.demos.length, 1);
  assert.equal(fake.state.demos[0].project_id, null);
});

test("a demo has no default page to go back to", async () => {
  const it = await demoPart();
  assert.equal((await api(`/projects/Music/items/${it.id}/revert`, "POST")).status, 400);
});

const fresh = async (title, cs) => (await api("/projects/Music/items", "POST", { type: "listing", title, cs })).body;
test("a listing part starts contract-ready: markers in index.html, CONTRACT.md and LISTING.md beside it", async () => {
  const it = await fresh("Starter A", { kind: "product", id: "p1" });
  const dir = path.join(proj, it.folder);
  const html = await fs.readFile(path.join(dir, "index.html"), "utf8");
  assert.match(html, /data-cs="add-to-cart"/);
  assert.match(html, /data-cs="price"/);
  assert.match(await fs.readFile(path.join(dir, "CONTRACT.md"), "utf8"), /^<!-- Refreshed from/);
  assert.match(await fs.readFile(path.join(dir, "LISTING.md"), "utf8"), /# Choon Deck[\s\S]*CreatorSphere\.product\.images/);
});

test("linking later adds LISTING.md; an unlinked listing has CONTRACT.md only", async () => {
  const it = await fresh("Starter B", null);
  const dir = path.join(proj, it.folder);
  await fs.access(path.join(dir, "CONTRACT.md"));
  await assert.rejects(fs.access(path.join(dir, "LISTING.md")));
  await api(`/projects/Music/items/${it.id}`, "PATCH", { cs: { kind: "product", id: "p1" } });
  await fs.access(path.join(dir, "LISTING.md"));
});

test("a portfolio part gets a project starter, CONTRACT.md and PORTFOLIO.md", async () => {
  fake.state.projects = [{ id: "j1", title: "Case", client: "Acme", year: "2026", blurb: "b", image: null, published: true, services: [], crew: [CREW_ID] }];
  const it = (await api("/projects/Music/items", "POST", { type: "portfolio", title: "Case", cs: { kind: "project", id: "j1" } })).body;
  const dir = path.join(proj, it.folder);
  assert.match(await fs.readFile(path.join(dir, "index.html"), "utf8"), /CreatorSphere\.project\.title/);
  await fs.access(path.join(dir, "CONTRACT.md"));
  assert.match(await fs.readFile(path.join(dir, "PORTFOLIO.md"), "utf8"), /# Case[\s\S]*Acme/);
});

const get = (p) => fetch(BASE + p);
test("shop preview wraps the local page in the site's own index.html, sandboxed", async () => {
  const it = await listing(); await page(it, '<h1>Mine</h1><script>var x="</script>";</script>');
  const r = await get(`/cs/site/preview?p=Music&f=${encodeURIComponent(it.folder + "/index.html")}&kind=product&id=p1`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-security-policy"), /^sandbox allow-scripts/);
  assert.doesNotMatch(r.headers.get("content-security-policy"), /allow-same-origin/);
  const t = await r.text();
  assert.match(t, /<head><base href="\/cs\/site\/">/);
  assert.match(t, /u003ch1>Mine/);
  assert.match(t, /vnd\\\.pgrst\\\.object/, "regex dots stay escaped in the injected script");
  assert.doesNotMatch(t, /<\/script>";/, "page text cannot close the injected script");
  assert.match(t, /shop<\/body>/);
});

test("shop preview refuses paths outside the project and missing files", async () => {
  assert.equal((await get("/cs/site/preview?p=Music&f=..%2F..%2Fetc%2Fpasswd&kind=product&id=p1")).status, 403);
  assert.equal((await get("/cs/site/preview?p=Music&f=nope.html&kind=product&id=p1")).status, 404);
  assert.equal((await get("/cs/site/preview?p=Nope&f=index.html&kind=product&id=p1")).status, 404);
});

test("the shop's static files are served, but not its tests, docs or dotfiles", async () => {
  assert.equal(await (await get("/cs/site/support.js")).text(), "/*shop*/");
  assert.equal((await get("/cs/site/tests/x.js")).status, 404);
  assert.equal((await get("/cs/site/docs/custom-page-contract.md")).status, 404);
  assert.equal((await get("/cs/site/.env")).status, 403);
  assert.equal((await get("/cs/site/..%2Fsecret")).status >= 400, true);
});

test("design kit: guide text, shared stylesheet, nothing else leaks", async () => {
  const g = await (await get("/api/design-system")).json();
  assert.match(g.text, /_kit\/wireframe\.css/);
  const css = await get("/d/Music/_kit/wireframe.css");
  assert.equal(css.status, 200);
  assert.match(css.headers.get("content-type"), /css/);
  assert.match(await css.text(), /--accent/);
  assert.equal((await get("/d/Music/_kit/DESIGN.md")).status, 404);
  assert.equal((await get("/d/Music/_kit/..%2Fserver.mjs")).status >= 400, true);
  assert.equal((await get("/d/Nope/_kit/wireframe.css")).status, 404);
});

test("the Design tab lists the design folder and every part's page, from any part", async () => {
  await fs.mkdir(path.join(proj, "design"), { recursive: true });
  await fs.writeFile(path.join(proj, "design/wire-home.html"), "<p>wire</p>");
  const it = await fresh("Design List A", { kind: "product", id: "p1" });
  const list = await (await get("/api/projects/Music/designs")).json();
  const d = list.find((x) => x.file === "design/wire-home.html");
  assert.deepEqual([d.label, d.from, d.src], ["wire-home.html", "design", "/d/Music/wire-home.html"]);
  const part = list.find((x) => x.file === it.folder + "/index.html");
  assert.deepEqual([part.label, part.from], ["Design List A", "Product Listing"]);
  assert.equal(part.src, "/s/Music/" + it.folder + "/index.html");
  assert.equal((await get(part.src)).status, 200);
});
