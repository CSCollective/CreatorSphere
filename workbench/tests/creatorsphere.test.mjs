import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startFake, CREW_ID } from "./fake-supabase.mjs";

let fake, cs;
before(async () => {
  fake = await startFake();
  process.env.CREATORSPHERE_URL = fake.url;
  cs = await import("../creatorsphere.mjs");
});
after(() => fake.close());
beforeEach(() => {
  fake.calls.length = 0;
  cs.configure(async () => ({ crewId: "c1", pin: "123456" }));
});

const last = (c) => c.path.split("/").pop();

// ---------------------------------------------------------------- Task 1

test("listCrew sends the key as apikey and Bearer", async () => {
  assert.deepEqual(await cs.listCrew(), [{ id: CREW_ID, name: "Ana" }]);
  const h = fake.calls[0].headers;
  assert.equal(h.apikey, cs.KEY);
  assert.equal(h.authorization, "Bearer " + cs.KEY);
});

test("crewRpc logs in once and sends the token", async () => {
  await cs.crewRpc("crew_list_demos");
  await cs.crewRpc("crew_list_demos");
  assert.equal(fake.calls.filter((c) => c.path.endsWith("/crew_login")).length, 1);
  assert.match(fake.calls.at(-1).body.p_token, /^t\d+$/);
});

test("expired token triggers one re-login and a retry", async () => {
  await cs.crewRpc("crew_list_demos");
  fake.state.tokens.clear();
  fake.calls.length = 0;
  const r = await cs.crewRpc("crew_list_demos");
  assert.equal(r.ok, true);
  assert.deepEqual(fake.calls.map(last), ["crew_list_demos", "crew_login", "crew_list_demos"]);
});

test("a failed login is not retried until settings change", async () => {
  cs.configure(async () => ({ crewId: "c1", pin: "000000" }));
  await assert.rejects(cs.crewRpc("crew_list_demos"), /Wrong PIN\. 3 tries left\..*Update the PIN in Settings/);
  await assert.rejects(cs.crewRpc("crew_list_demos"), /login failed/);
  assert.equal(fake.calls.filter((c) => c.path.endsWith("/crew_login")).length, 1);
  cs.configure(async () => ({ crewId: "c1", pin: "123456" }));
  assert.equal((await cs.crewRpc("crew_list_demos")).ok, true);
});

test("concurrent calls share one login", async () => {
  await Promise.all([cs.crewRpc("crew_list_demos"), cs.crewRpc("crew_list_demos"), cs.crewRpc("crew_list_demos")]);
  assert.equal(fake.calls.filter((c) => c.path.endsWith("/crew_login")).length, 1);
});

test("no creds asks to connect", async () => {
  cs.configure(async () => null);
  await assert.rejects(cs.crewRpc("crew_list_demos"), (e) => e.status === 400 && e.message === "Connect CreatorSphere in Settings first.");
  assert.equal(fake.calls.length, 0);
});

test("forbidden maps to 403", async () => {
  fake.state.forced.crew_list_demos = { ok: false, error: "forbidden", message: "x" };
  try {
    await assert.rejects(cs.crewRpc("crew_list_demos"), (e) => e.status === 403 && e.message === "x");
  } finally {
    delete fake.state.forced.crew_list_demos;
  }
});

// ---------------------------------------------------------------- Task 2

const PATH = "demo/" + "a".repeat(24) + ".html";
const seqOf = () => fake.calls.map((c) => c.path.replace(/^\/(rest\/v1\/rpc|storage\/v1\/object)\//, "")).filter((s) => s !== "crew_login");

test("new demo: ticket, upload, save, then share", async () => {
  const r = await cs.publish(Buffer.from("<!doctype html><p>hi"), { kind: "demo", id: null, title: "Pitch", emails: [" a@x.com ", ""] });
  assert.deepEqual(seqOf(), ["crew_demo_upload_ticket", "demos/" + PATH, "crew_save_demo", "crew_share_demo"]);
  const up = fake.calls.find((c) => c.path.startsWith("/storage"));
  assert.equal(up.headers["content-type"], "text/html");
  assert.equal(up.headers["x-upsert"], "false");
  assert.equal(up.body.toString(), "<!doctype html><p>hi");
  assert.deepEqual(fake.calls.find((c) => c.path.endsWith("crew_save_demo")).body.p_data, { title: "Pitch", note: "", expires_at: null, path: PATH });
  assert.equal(fake.calls.find((c) => c.path.endsWith("crew_save_demo")).body.p_id, null);
  assert.equal(fake.calls.find((c) => c.path.endsWith("crew_share_demo")).body.p_email, "a@x.com");
  assert.equal(r.kind, "demo");
  assert.equal(r.title, "Pitch");
  assert.deepEqual(r.shares, ["a@x.com"]);
  assert.deepEqual(r.warnings, []);
});

test("existing demo keeps title, note and expiry", async () => {
  fake.state.demos = [{ id: "d1", title: "Old", note: "n", expires_at: "2027-01-01T00:00:00Z", revoked_at: null, has_file: true, shares: [] }];
  const r = await cs.publish(Buffer.from("<html>"), { kind: "demo", id: "d1" });
  const b = fake.calls.find((c) => c.path.endsWith("crew_save_demo")).body;
  assert.equal(b.p_id, "d1");
  assert.deepEqual(b.p_data, { title: "Old", note: "n", expires_at: "2027-01-01T00:00:00Z", path: PATH });
  assert.equal(r.id, "d1");
});

test("unknown demo id is refused before upload", async () => {
  fake.state.demos = [];
  await assert.rejects(cs.publish(Buffer.from("<html>"), { kind: "demo", id: "nope" }), (e) => e.status === 404 && e.message === "That demo is gone or isn't yours.");
  assert.ok(!fake.calls.some((c) => c.path.startsWith("/storage")));
});

test("upload failure saves nothing", async () => {
  fake.state.failUpload = true;
  try {
    await assert.rejects(cs.publish(Buffer.from("<html>"), { kind: "demo", id: null, title: "T" }), /Upload failed: mime type not supported/);
    assert.ok(!fake.calls.some((c) => c.path.endsWith("crew_save_demo")));
  } finally {
    fake.state.failUpload = false;
  }
});

test("demo over 10 MB is refused before any call", async () => {
  await assert.rejects(cs.publish(Buffer.alloc(10485761), { kind: "demo", id: null, title: "T" }), (e) => e.status === 400 && e.message === "Demos are 10 MB max.");
  assert.equal(fake.calls.length, 0);
});

test("bad share email reports that the demo was saved", async () => {
  await assert.rejects(
    cs.publish(Buffer.from("<html>"), { kind: "demo", id: null, title: "T", emails: ["ok@x.com", "bad"] }),
    (e) => e.status === 400 && e.message === "Saved the demo, but sharing with bad failed: That doesn't look like an email address.",
  );
  assert.ok(fake.calls.some((c) => c.path.endsWith("crew_save_demo")));
});

test("product page save resends the full row and keeps published", async () => {
  fake.state.products = [{ id: "p1", name: "Riser", cat: "print", price_amount: 24, price_from: false, digital: false, blurb: "b", description: "", specs: [], images: [], published: true, makers: ["c1"], custom_html: null }];
  const html = '<b data-cs="price"></b><button data-cs="add-to-cart">';
  const r = await cs.publish(Buffer.from(html), { kind: "product", id: "p1" });
  const b = fake.calls.find((c) => c.path.endsWith("crew_save_product")).body;
  assert.equal(b.p_id, "p1");
  assert.equal(b.p_publish, true);
  assert.deepEqual(b.p_data, { ...fake.state.products[0], custom_html: html });
  assert.deepEqual([r.kind, r.id, r.title, r.published], ["product", "p1", "Riser", true]);
});

test("project page save resends the full row and keeps published", async () => {
  fake.state.projects = [{ id: "j1", title: "Loop", client: "L", year: "2026", blurb: "b", image: null, published: false, services: [], crew: ["c1"], custom_html: "<p>old</p>" }];
  const r = await cs.publish(Buffer.from("<p>x</p>"), { kind: "project", id: "j1" });
  const b = fake.calls.find((c) => c.path.endsWith("crew_save_project")).body;
  assert.equal(b.p_id, "j1");
  assert.equal(b.p_publish, false);
  assert.deepEqual(b.p_data, { ...fake.state.projects[0], custom_html: "<p>x</p>" });
  assert.deepEqual([r.kind, r.title, r.published], ["project", "Loop", false]);
});

test("someone else's listing is refused", async () => {
  fake.state.products = [];
  await assert.rejects(cs.publish(Buffer.from("<p>"), { kind: "product", id: "zz" }), (e) => e.status === 404 && e.message === "That listing isn't yours to edit.");
  fake.state.projects = [];
  await assert.rejects(cs.publish(Buffer.from("<p>"), { kind: "project", id: "zz" }), (e) => e.status === 404 && e.message === "That project isn't yours to edit.");
});

test("items drops revoked demos", async () => {
  fake.state.demos = [{ id: "d1", title: "A" }, { id: "d2", title: "B", revoked_at: "2026-01-01T00:00:00Z" }];
  fake.state.products = [{ id: "p1", name: "Riser", published: true, cat: "print" }];
  fake.state.projects = [{ id: "j1", title: "Loop", published: false, client: "L" }];
  const it = await cs.items();
  assert.deepEqual(it.demos.map((d) => d.id), ["d1"]);
  assert.deepEqual(it.products, [{ id: "p1", name: "Riser", published: true }]);
  assert.deepEqual(it.projects, [{ id: "j1", title: "Loop", published: false }]);
});

test("items still lists pages when demos fail", async () => {
  fake.state.products = [{ id: "p1", name: "Riser", published: true }];
  fake.state.projects = [];
  fake.state.forced.crew_list_demos = { ok: false, error: "invalid", message: "no demos" };
  try {
    const it = await cs.items();
    assert.equal(it.demos, null);
    assert.deepEqual(it.products, [{ id: "p1", name: "Riser", published: true }]);
    assert.deepEqual(it.projects, []);
  } finally {
    delete fake.state.forced.crew_list_demos;
  }
});

test("a restored rejected PIN makes no login call", async () => {
  cs.configure(async () => ({ crewId: "c1", pin: "123456" }), { rejected: true });
  await assert.rejects(cs.crewRpc("crew_list_demos"), (e) => e.status === 401 && /Update the PIN in Settings/.test(e.message));
  assert.equal(fake.calls.length, 0);
});

test("a refused login calls onReject once", async () => {
  let n = 0;
  cs.configure(async () => ({ crewId: "c1", pin: "000000" }), { onReject: async () => { n++; } });
  await assert.rejects(cs.crewRpc("crew_list_demos"));
  await assert.rejects(cs.crewRpc("crew_list_demos"));
  assert.equal(n, 1);
});

test("warnings flag window.claude and claude.ai", () => {
  assert.equal(cs.warnings("<script>window.claude.complete()</script>").length, 1);
  assert.equal(cs.warnings("<a href=https://Claude.ai>x</a>").length, 1);
  assert.deepEqual(cs.warnings("<p>plain</p>"), []);
});

// ---------------------------------------------------------------- Task 6

test("readContract reads the repo copy and explains a missing one", async () => {
  const fs = await import("node:fs/promises");
  const os = await import("node:os");
  const path = await import("node:path");
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "cs-contract-"));
  await fs.mkdir(path.join(dir, "docs"));
  await fs.writeFile(path.join(dir, "docs", "custom-page-contract.md"), "X");
  assert.equal(await cs.readContract(dir), "X");
  const empty = await fs.mkdtemp(path.join(os.tmpdir(), "cs-empty-"));
  await assert.rejects(cs.readContract(empty), (e) => e.status === 404 && /Set the CreatorSphere folder in Settings/.test(e.message));
});

test("inlineLocalAssets folds local scripts and files into one page and stays inside the folder", async () => {
  const fsp = await import("node:fs/promises"), os = await import("node:os"), path = await import("node:path");
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "inl-"));
  await fsp.mkdir(path.join(dir, "assets"));
  await fsp.writeFile(path.join(dir, "assets", "a.js"), "window.x='</script>';window.y='<!--<script>';");
  await fsp.writeFile(path.join(dir, "assets", "p.png"), "PNG");
  await fsp.writeFile(path.join(dir, "secret.txt"), "nope");
  const html = '<script src="assets/a.js"></script><img src="assets/p.png"><img src="assets/../secret.txt"><script src="https://cdn.x/y.js"></script>';
  const out = (await cs.inlineLocalAssets(Buffer.from(html), dir)).toString();
  assert.match(out, /<script>window\.x='<\\\/script>';window\.y='<\\x21--<script>';<\/script>/);
  assert.ok(out.includes("data:image/png;base64," + Buffer.from("PNG").toString("base64")));
  assert.ok(out.includes('src="assets/../secret.txt"') || !out.includes(Buffer.from("nope").toString("base64")));
  assert.ok(out.includes('src="https://cdn.x/y.js"'));
});
