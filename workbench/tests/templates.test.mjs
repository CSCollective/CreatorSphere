// Part 4d: CreatorSphere templates and the CONTRACT.md copy.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { templates, renderTemplate } from "../templates.mjs";
import { syncContract } from "../creatorsphere.mjs";

test("start row is listing, portfolio, website, RN app", () => {
  const start = Object.entries(templates).filter(([, t]) => t.group === "start").map(([id]) => id);
  assert.deepEqual(start, ["cs-listing", "cs-portfolio", "static-site", "expo-app"]);
  assert.ok(Object.values(templates).every((t) => t.group === "start" || t.group === "more"));
});

test("listing starter meets the contract markers", () => {
  const f = renderTemplate("cs-listing", { name: "x", csId: "p1" });
  assert.match(f["index.html"], /data-cs="price"/);
  assert.match(f["index.html"], /data-cs="add-to-cart"/);
  assert.match(f["index.html"], /CreatorSphere\.product\.name/);
  assert.ok(Buffer.byteLength(f["index.html"]) < 4096);
  assert.doesNotMatch(f["index.html"], /fetch\(|<script[^>]+src=|https?:\/\//);
  assert.match(f["CLAUDE.md"], /CONTRACT\.md/);
  assert.match(f["CLAUDE.md"], /p1/);
});

test("listing link is stored in .workbench.json", () => {
  assert.deepEqual(JSON.parse(renderTemplate("cs-listing", { name: "x", csId: "p1" })[".workbench.json"]).creatorsphere, { kind: "product", id: "p1" });
  assert.deepEqual(JSON.parse(renderTemplate("cs-portfolio", { name: "x", csId: "j1" })[".workbench.json"]).creatorsphere, { kind: "project", id: "j1" });
});

test("cs template needs an item; unknown id is 400", () => {
  assert.throws(() => renderTemplate("cs-portfolio", { name: "x" }), (e) => e.status === 400 && /Pick the CreatorSphere item/.test(e.message));
  assert.throws(() => renderTemplate("nope", { name: "x" }), (e) => e.status === 400 && /Unknown template/.test(e.message));
});

test("plain templates render the name", () => {
  assert.match(renderTemplate("static-site", { name: "hello" })["index.html"], /<title>hello<\/title>/);
});

test("syncContract creates, keeps and refreshes CONTRACT.md", async () => {
  const site = await fs.mkdtemp(path.join(os.tmpdir(), "site-"));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "proj-"));
  await fs.mkdir(path.join(site, "docs"));
  await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "v1");
  await fs.writeFile(path.join(dir, ".workbench.json"), JSON.stringify({ creatorsphere: { kind: "product", id: "p1" } }));
  assert.equal(await syncContract(dir, site), "created");
  assert.equal(await syncContract(dir, site), "same");
  await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "v2");
  assert.equal(await syncContract(dir, site), "updated");
  assert.equal(await fs.readFile(path.join(dir, "CONTRACT.md"), "utf8"), "v2");
});

test("syncContract skips unlinked projects and missing sites", async () => {
  const site = await fs.mkdtemp(path.join(os.tmpdir(), "site-"));
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "proj-"));
  await fs.mkdir(path.join(site, "docs"));
  await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "v1");
  assert.equal(await syncContract(dir, site), "skipped");
  await fs.writeFile(path.join(dir, ".workbench.json"), JSON.stringify({ creatorsphere: { kind: "product", id: "p1" } }));
  assert.equal(await syncContract(dir, "/nope"), "skipped");
});
