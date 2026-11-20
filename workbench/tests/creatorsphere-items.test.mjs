// Part 4c: Products and Demos views (catalog, item saves, photos, demo actions).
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
  Object.assign(fake.state, { demos: [], products: [], projects: [], forced: {} });
  cs.configure(async () => ({ crewId: CREW_ID, pin: "123456" }));
});

const call = (fn) => fake.calls.filter((c) => c.path.endsWith("/" + fn));
const riser = () => ({ id: "p1", name: "Riser", cat: "print", price_amount: 24, price_from: false, digital: false, blurb: "b", description: "", specs: [], images: [], published: true, makers: [CREW_ID], custom_html: '<b data-cs="price">' });
const loop = () => ({ id: "j1", title: "Loop", client: "L", year: "2026", blurb: "b", image: null, published: true, services: ["web"], crew: [CREW_ID], custom_html: "<p>page</p>" });
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);

test("saveItem keeps custom page and published", async () => {
  fake.state.products = [riser()];
  await cs.saveItem("product", "p1", { name: "Riser 2", custom_html: "x", published: false });
  const b = call("crew_save_product")[0].body;
  assert.equal(b.p_publish, true);
  assert.equal("custom_html" in b.p_data, false);
  assert.equal(b.p_data.name, "Riser 2");
  assert.equal(b.p_data.cat, "print");
});

test("saveItem with publish:false unpublishes", async () => {
  fake.state.products = [riser()];
  await cs.saveItem("product", "p1", {}, false);
  assert.equal(call("crew_save_product")[0].body.p_publish, false);
});

test("new project saves as a draft by default", async () => {
  await cs.saveItem("project", null, { title: "New", client: "C", bogus: 1, custom_html: "<p>" });
  const b = call("crew_save_project")[0].body;
  assert.equal(b.p_id, null);
  assert.equal(b.p_publish, false);
  assert.deepEqual(Object.keys(b.p_data).sort(), ["client", "title"]);
});

test("unknown id is refused before saving", async () => {
  await assert.rejects(cs.saveItem("product", "nope", { name: "x" }), (e) => e.status === 404 && e.message === "That listing isn't yours to edit.");
  assert.equal(call("crew_save_product").length, 0);
  await assert.rejects(cs.saveItem("thing", null, {}), (e) => e.status === 400);
});

test("clearPage sends empty custom_html and keeps published", async () => {
  fake.state.projects = [loop()];
  await cs.clearPage("project", "j1");
  const b = call("crew_save_project")[0].body;
  assert.equal(b.p_data.custom_html, "");
  assert.equal(b.p_publish, true);
  assert.equal(b.p_data.title, "Loop");
});

test("clearPage reports a database without custom pages (0008)", async () => {
  fake.state.projects = [loop()];
  fake.state.forced.crew_save_project = { ok: true, project: { id: "j1", title: "Loop", published: true } };
  await assert.rejects(cs.clearPage("project", "j1"), /0008/);
});

test("deleteItem calls the delete RPC for own items only", async () => {
  fake.state.products = [riser()];
  await cs.deleteItem("product", "p1");
  assert.equal(call("crew_delete_product")[0].body.p_id, "p1");
  await assert.rejects(cs.deleteItem("project", "nope"), (e) => e.status === 404);
  assert.equal(call("crew_delete_project").length, 0);
});

test("catalog hides custom_html and revoked demos", async () => {
  fake.state.products = [riser()];
  fake.state.projects = [{ ...loop(), custom_html: null }];
  fake.state.demos = [{ id: "d1", title: "A", project_id: "j1" }, { id: "d2", title: "B", revoked_at: "2026-01-01T00:00:00Z" }];
  const c = await cs.catalog();
  assert.equal(c.products[0].has_page, true);
  assert.equal("custom_html" in c.products[0], false);
  assert.equal(c.projects[0].has_page, false);
  assert.deepEqual(c.demos.map((d) => d.id), ["d1"]);
  assert.equal(c.demos[0].project_id, "j1");
  assert.deepEqual(c.categories.map((x) => x.id), ["print", "digital"]);
  assert.deepEqual(c.services.map((x) => x.id), ["web", "app"]);
  assert.equal(c.crew[0].id, CREW_ID);
});

test("catalog still loads when an RPC is missing", async () => {
  fake.state.forced.crew_list_demos = { ok: false, error: "x", message: "Could not find the function" };
  fake.state.products = [riser()];
  const c = await cs.catalog();
  assert.equal(c.demos, null);
  assert.equal(c.products.length, 1);
});

test("uploadImage refuses non-JPEG before any call", async () => {
  await assert.rejects(cs.uploadImage("product", Buffer.from("GIF89a")), (e) => e.status === 400 && e.message === "Use a JPEG photo.");
  await assert.rejects(cs.uploadImage("product", Buffer.concat([JPG, Buffer.alloc(10485760)])), (e) => e.status === 400 && e.message === "Photos are 10 MB max.");
  await assert.rejects(cs.uploadImage("demo", JPG), (e) => e.status === 400);
  assert.equal(fake.calls.length, 0);
});

test("uploadImage returns the public media URL", async () => {
  const url = await cs.uploadImage("product", JPG);
  assert.equal(url, fake.url + "/storage/v1/object/public/media/product/" + "b".repeat(24) + ".jpg");
  assert.deepEqual(call("crew_upload_ticket")[0].body, { p_kind: "product", p_ext: "jpg", p_token: call("crew_upload_ticket")[0].body.p_token });
  const up = fake.calls.find((c) => c.path.startsWith("/storage/v1/object/media/"));
  assert.equal(up.headers["content-type"], "image/jpeg");
  assert.equal(up.headers["x-upsert"], "false");
});

test("new demo can be published linked to a project", async () => {
  await cs.publish(Buffer.from("<p>x"), { kind: "demo", id: null, title: "T", project_id: "pr1" });
  assert.equal(call("crew_save_demo")[0].body.p_data.project_id, "pr1");
});

test("republishing an existing demo keeps its link", async () => {
  fake.state.demos = [{ id: "d1", title: "Old", note: "", expires_at: null, revoked_at: null, project_id: "pr1" }];
  await cs.publish(Buffer.from("<p>x"), { kind: "demo", id: "d1", project_id: "other" });
  assert.equal("project_id" in call("crew_save_demo")[0].body.p_data, false);
});

test("demoAction link and unlink", async () => {
  fake.state.projects = [{ id: "pr1", title: "P" }];
  fake.state.demos = [{ id: "d1", title: "A", project_id: null, shares: [] }];
  assert.equal((await cs.demoAction("link", "d1", "pr1")).project_id, "pr1");
  assert.equal((await cs.demoAction("link", "d1", null)).project_id, null);
  assert.deepEqual(call("crew_link_demo").map((c) => c.body.p_project_id), ["pr1", null]);
  await cs.demoAction("share", "d1", "a@x.com");
  assert.deepEqual((await cs.demoAction("unshare", "d1", "a@x.com")).shares, []);
  assert.ok((await cs.demoAction("revoke", "d1")).revoked_at);
});

test("demoAction rejects unknown actions", async () => {
  await assert.rejects(cs.demoAction("delete", "d1"), (e) => e.status === 400 && e.message === "Unknown demo action.");
  assert.equal(fake.calls.length, 0);
});

test("link without 0009 says so", async () => {
  fake.state.forced.crew_link_demo = { ok: false, error: "x", message: "Could not find the function public.crew_link_demo(p_id, p_project_id, p_token) in the schema cache" };
  await assert.rejects(cs.demoAction("link", "d1", "j1"), (e) => e.status === 409 && e.message === "Linking needs migration 0009.");
});

test("new linked demo warns when live ignores project_id (no 0009)", async () => {
  fake.state.projects = [loop()];
  fake.state.forced.crew_save_demo = { ok: true, demo: { id: "d9", title: "T", shares: [] } };
  const r = await cs.publish(Buffer.from("<p>x</p>"), { kind: "demo", id: null, title: "T", project_id: "j1" });
  assert.ok(r.warnings.some((w) => /migration 0009/.test(w)));
});

test("service category refusal maps to migration 0008", async () => {
  fake.state.forced.crew_save_product = { ok: false, error: "invalid", message: "Pick a category." };
  await assert.rejects(cs.saveItem("product", null, { name: "x", cat: "service" }), (e) => e.message === "Needs migration 0008 (services).");
  await assert.rejects(cs.saveItem("product", null, { name: "x", cat: "print" }), (e) => e.message === "Pick a category.");
});
