// Part 4d: linked project creation and contract refresh, through the real server on a scratch HOME.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFake, CREW_ID } from "./fake-supabase.mjs";

const WB = fileURLToPath(new URL("../", import.meta.url));
const PORT = 4792, BASE = `http://localhost:${PORT}`;
let fake, srv, home, site;
const api = async (p, method = "GET", body) => {
  const r = await fetch(BASE + "/api" + p, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

before(async () => {
  fake = await startFake();
  home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-tpl-"));
  site = await fs.mkdtemp(path.join(os.tmpdir(), "site-tpl-"));
  await fs.mkdir(path.join(site, "docs"));
  await fs.writeFile(path.join(site, "support.js"), "");
  await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "contract v1\n");
  srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PORT: String(PORT), HOME: home, CREATORSPHERE_URL: fake.url, WORKBENCH_SECRETS: "file" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await api("/creatorsphere", "PUT", { crewId: CREW_ID, pin: "123456", repo: site })).status, 200);
  fake.state.products = [{ id: "p1", name: "Riser", cat: "print", price_amount: 24, published: true, makers: [], custom_html: null }];
});
after(async () => { srv.kill(); await fake.close?.(); await fs.rm(home, { recursive: true, force: true }); });

const projDir = (n) => path.join(home, "ClaudeWorkbench/projects", n);

test("templates list carries group and kind", async () => {
  const { body } = await api("/templates");
  assert.deepEqual(body.filter((t) => t.group === "start").map((t) => t.id), ["cs-listing", "cs-portfolio", "static-site", "expo-app"]);
  assert.equal(body.find((t) => t.id === "cs-listing").kind, "product");
});

test("draft listing is created unpublished and linked", async () => {
  const r = await api("/projects", "POST", { name: "draft1", template: "cs-listing", creatorsphere: { kind: "product", draft: true } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const c = fake.calls.filter((x) => x.path.endsWith("/crew_save_product")).pop();
  assert.equal(c.body.p_publish, false);
  assert.equal(c.body.p_data.name, "draft1");
  const wb = JSON.parse(await fs.readFile(path.join(projDir("draft1"), ".workbench.json"), "utf8"));
  assert.equal(wb.creatorsphere.kind, "product");
  assert.ok(wb.creatorsphere.id);
  assert.equal((await fs.readFile(path.join(projDir("draft1"), "CONTRACT.md"), "utf8")).replace(/^<!--.*-->\n/, ""), "contract v1\n");
  assert.match(await fs.readFile(path.join(projDir("draft1"), "CONTRACT.md"), "utf8"), /^<!-- Refreshed from site\/docs\/custom-page-contract.md on open\. Don't edit/);
});

test("failed file write removes the draft item", async () => {
  const root = path.join(home, "ClaudeWorkbench/projects");
  const before = fake.state.products.length;
  await fs.chmod(root, 0o500);
  try {
    const r = await api("/projects", "POST", { name: "orphan1", template: "cs-listing", creatorsphere: { kind: "product", draft: true } });
    assert.ok(r.status >= 400, JSON.stringify(r));
  } finally { await fs.chmod(root, 0o700); }
  assert.equal(fake.state.products.length, before);
});

test("failed git init removes the half-made directory and the draft", async () => {
  const shim = await fs.mkdtemp(path.join(os.tmpdir(), "gitshim-"));
  await fs.writeFile(path.join(shim, "git"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const s2 = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PATH: shim + path.delimiter + process.env.PATH, PORT: "4797", HOME: home, CREATORSPHERE_URL: fake.url, WORKBENCH_SECRETS: "file" }, stdio: "ignore" });
  try {
    for (let i = 0; i < 100; i++) { try { if ((await fetch("http://localhost:4797/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
    const n = fake.state.products.length;
    const r = await fetch("http://localhost:4797/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "gitfail", template: "cs-listing", creatorsphere: { kind: "product", draft: true } }) });
    assert.ok(r.status >= 400);
    assert.equal(fake.state.products.length, n);
    await assert.rejects(fs.stat(projDir("gitfail")));
  } finally { s2.kill(); }
});

test("a .workbench.json containing null does not break overview", async () => {
  assert.equal((await api("/projects", "POST", { name: "nullwb", template: "static-site" })).status, 201);
  await fs.writeFile(path.join(projDir("nullwb"), ".workbench.json"), "null");
  assert.equal((await api("/projects/nullwb/overview")).status, 200);
});

test("existing item links; foreign or wrong-kind refused", async () => {
  assert.equal((await api("/projects", "POST", { name: "ex1", template: "cs-listing", creatorsphere: { kind: "product", id: "p1" } })).status, 201);
  assert.equal(JSON.parse(await fs.readFile(path.join(projDir("ex1"), ".workbench.json"), "utf8")).creatorsphere.id, "p1");
  const gone = await api("/projects", "POST", { name: "ex2", template: "cs-listing", creatorsphere: { kind: "product", id: "zzz" } });
  assert.equal(gone.status, 404);
  assert.equal(gone.body.error, "That item isn't yours.");
  const bad = await api("/projects", "POST", { name: "ex3", template: "cs-portfolio", creatorsphere: { kind: "product", id: "p1" } });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /That template links a portfolio entry/);
  assert.equal((await api("/projects", "POST", { name: "ex4", template: "cs-listing" })).status, 400);
});

test("opening a project refreshes CONTRACT.md", async () => {
  await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "contract v2\n");
  const r = await api("/projects/ex1/overview");
  assert.equal(r.body.contract, "updated");
  assert.equal((await fs.readFile(path.join(projDir("ex1"), "CONTRACT.md"), "utf8")).replace(/^<!--.*-->\n/, ""), "contract v2\n");
  assert.equal((await api("/projects/ex1/overview")).body.contract, "same"); // header does not loop
});

test("link cannot be changed through PUT links", async () => {
  await api("/projects/ex1/links", "PUT", { creatorsphere: { kind: "product", id: "evil" }, githubRepo: "a/b" });
  const l = await api("/projects/ex1/links");
  assert.equal(l.body.creatorsphere.id, "p1");
  assert.equal(l.body.githubRepo, "a/b");
});

test("/cs/demo-frame.js serves the site's file, or says where it looked", async () => {
  const miss = await fetch(BASE + "/cs/demo-frame.js");
  assert.equal(miss.status, 404);
  assert.match((await miss.json()).error, /Can't find demo-frame\.js in /);
  await fs.writeFile(path.join(site, "demo-frame.js"), "window.CSDemo={};");
  const ok = await fetch(BASE + "/cs/demo-frame.js");
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("content-type"), /text\/javascript/);
  assert.equal(ok.headers.get("cache-control"), "no-store");
  assert.equal(await ok.text(), "window.CSDemo={};");
});
