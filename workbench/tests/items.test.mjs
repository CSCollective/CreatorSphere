// Project items: typed parts of a workbench project, optionally linked to a CreatorSphere row.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createItemStore, slug, ITEM_TYPES } from "../items.mjs";

const tmp = async () => path.join(await fs.mkdtemp(path.join(os.tmpdir(), "items-")), "items.json");

test("slug is safe and never empty", () => {
  assert.equal(slug("Choon Deck"), "choon-deck");
  assert.equal(slug("../x/ "), "x");
  assert.equal(slug("!!!"), "item");
});

test("add picks a folder per type and avoids collisions", async () => {
  const s = createItemStore(await tmp());
  const a = await s.add("P", { type: "listing", title: "Choon Deck" });
  const b = await s.add("P", { type: "listing", title: "Choon Deck" });
  const w = await s.add("P", { type: "website", title: "Site" });
  const c = await s.add("P", { type: "custom", title: "Poster", label: "Print" });
  assert.equal(a.folder, "creatorsphere/choon-deck");
  assert.equal(b.folder, "creatorsphere/choon-deck-2");
  assert.equal(w.folder, "apps/site");
  assert.equal(c.folder, "parts/poster");
  assert.match(a.id, /^[0-9a-f]{8}$/);
  assert.ok(ITEM_TYPES.includes("custom"));
});

test("validation", async () => {
  const s = createItemStore(await tmp());
  await assert.rejects(s.add("P", { type: "bogus", title: "x" }), /type/i);
  await assert.rejects(s.add("P", { type: "app", title: "" }), /title/i);
  await assert.rejects(s.add("P", { type: "app", title: "x".repeat(81) }), /title/i);
  await assert.rejects(s.add("P", { type: "custom", title: "x" }), /name/i); // custom needs a label
  await assert.rejects(s.add("P", { type: "demo", title: "d", cs: { kind: "product", id: "1" } }), /link/i);
  await assert.rejects(s.add("P", { type: "app", title: "a", cs: { kind: "product", id: "1" } }), /link/i);
});

test("a CreatorSphere row links once, across projects", async () => {
  const s = createItemStore(await tmp());
  await s.add("P", { type: "listing", title: "A", cs: { kind: "product", id: "p1" } });
  await assert.rejects(s.add("Q", { type: "listing", title: "B", cs: { kind: "product", id: "p1" } }), /already linked/i);
});

test("update sets and clears the link; remove", async () => {
  const s = createItemStore(await tmp());
  const it = await s.add("P", { type: "listing", title: "A" });
  assert.deepEqual((await s.update("P", it.id, { cs: { kind: "product", id: "p9" } })).cs, { kind: "product", id: "p9" });
  assert.equal((await s.update("P", it.id, { cs: null })).cs, null);
  assert.equal((await s.update("P", it.id, { title: "B" })).title, "B");
  await s.remove("P", it.id);
  assert.deepEqual(await s.list("P"), []);
  await assert.rejects(s.remove("P", it.id), /not found/i);
});

test("items are per project; removeProject drops them", async () => {
  const s = createItemStore(await tmp());
  await s.add("P", { type: "app", title: "A" });
  await s.add("Q", { type: "app", title: "A" });
  assert.equal((await s.list("P")).length, 1);
  await s.removeProject("P");
  assert.equal((await s.list("P")).length, 0);
  assert.equal((await s.list("Q")).length, 1);
});

test("corrupt file reads as empty and is kept as .bak on the next write", async () => {
  const f = await tmp();
  await fs.writeFile(f, "{not json");
  const s = createItemStore(f);
  assert.deepEqual(await s.list("P"), []);
  await s.add("P", { type: "app", title: "A" });
  assert.equal(await fs.readFile(f + ".bak", "utf8"), "{not json");
});

test("concurrent adds both persist", async () => {
  const s = createItemStore(await tmp());
  await Promise.all([s.add("P", { type: "app", title: "A" }), s.add("P", { type: "app", title: "B" })]);
  assert.equal((await s.list("P")).length, 2);
});
