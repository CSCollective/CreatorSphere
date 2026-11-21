// TEST-agent proofs for the 4d syncContract fixes.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { syncContract } from "../creatorsphere.mjs";

const mk = async () => {
  const site = await fs.mkdtemp(path.join(os.tmpdir(), "s-")), dir = await fs.mkdtemp(path.join(os.tmpdir(), "d-")), out = await fs.mkdtemp(path.join(os.tmpdir(), "o-"));
  await fs.mkdir(path.join(site, "docs")); await fs.writeFile(path.join(site, "docs/custom-page-contract.md"), "v1");
  await fs.writeFile(path.join(dir, ".workbench.json"), JSON.stringify({ creatorsphere: { kind: "product", id: "p1" } }));
  return { site, dir, out };
};
test("CONTRACT.md symlinked to an outside DIRECTORY: target untouched, link replaced", async () => {
  const { site, dir, out } = await mk(); await fs.writeFile(path.join(out, "keep.txt"), "k");
  await fs.symlink(out, path.join(dir, "CONTRACT.md"));
  await syncContract(dir, site);
  assert.deepEqual(await fs.readdir(out), ["keep.txt"]);
  assert.ok((await fs.lstat(path.join(dir, "CONTRACT.md"))).isFile());
});
test("dangling symlink replaced, nothing created outside", async () => {
  const { site, dir, out } = await mk(); const t = path.join(out, "new.txt");
  await fs.symlink(t, path.join(dir, "CONTRACT.md"));
  await syncContract(dir, site);
  await assert.rejects(fs.stat(t));
  assert.ok((await fs.lstat(path.join(dir, "CONTRACT.md"))).isFile());
});
test("old header-less CONTRACT.md is rewritten once, then 'same' (no loop)", async () => {
  const { site, dir } = await mk(); await fs.writeFile(path.join(dir, "CONTRACT.md"), "v1");
  assert.equal(await syncContract(dir, site), "updated");
  assert.equal(await syncContract(dir, site), "same"); assert.equal(await syncContract(dir, site), "same");
});
test("HARDLINK to outside file is overwritten in place (known gap, not reachable via git)", { todo: true }, async () => {
  const { site, dir, out } = await mk(); const o = path.join(out, "x.txt"); await fs.writeFile(o, "mine");
  await fs.link(o, path.join(dir, "CONTRACT.md"));
  await syncContract(dir, site);
  assert.equal(await fs.readFile(o, "utf8"), "mine");
});
test("symlinked project dir itself: writes land in the real project (expected)", async () => {
  const { site, dir, out } = await mk(); const l = path.join(out, "link"); await fs.symlink(dir, l);
  assert.equal(await syncContract(l, site), "created");
});
