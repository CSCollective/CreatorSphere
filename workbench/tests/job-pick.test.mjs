// The drafted-job rule in public/app.js: applies only to the exact drafted text, project and app.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";

const src = await fs.readFile(new URL("../public/app.js", import.meta.url), "utf8");
const pickJob = new Function(src.match(/const pickJob = .*;/)[0] + "; return pickJob;")();
const p = { job: "mechanical", text: "Explain x", project: "a", app: "" };

test("job applies only to the exact drafted text", () => {
  assert.equal(pickJob(p, "Explain x ", "a", ""), "mechanical");
  assert.equal(pickJob(p, "something else", "a", ""), undefined);
  assert.equal(pickJob(p, "Explain x", "b", ""), undefined);
  assert.equal(pickJob(p, "Explain x", "a", "web"), undefined);
  assert.equal(pickJob(undefined, "x", "a", ""), undefined);
});
