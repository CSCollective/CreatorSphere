// resolveSite: where the CreatorSphere site folder is, after the monorepo move.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as cs from "../creatorsphere.mjs";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cs-site-"));
const touch = (...p) => { fs.mkdirSync(path.join(...p.slice(0, -1)), { recursive: true }); fs.writeFileSync(path.join(...p), ""); };

test("saved repo root migrates to site", () => {
  const root = tmp();
  touch(root, "site", "support.js");
  assert.equal(cs.resolveSite(root, path.join(tmp(), "workbench")), path.join(root, "site"));
});

test("saved site folder is kept", () => {
  const x = tmp();
  touch(x, "support.js");
  assert.equal(cs.resolveSite(x, path.join(tmp(), "workbench")), x);
});

test("monorepo default when nothing is saved", () => {
  const mono = tmp();
  touch(mono, "site", "support.js");
  assert.equal(cs.resolveSite(undefined, path.join(mono, "workbench")), path.join(mono, "site"));
});

test("missing everything falls back to the saved value", () => {
  assert.equal(cs.resolveSite("/nope", "/nope2"), "/nope");
});
