import { test } from "node:test";
import assert from "node:assert/strict";
import { JOB_CLASSES, MODEL_TABLE, MODEL_RE, modelFor, resolveModel, spawnClaude } from "../models.mjs";

test("table defaults", () => {
  assert.equal(modelFor("fetch", {}), "haiku");
  assert.equal(modelFor("build", {}), "sonnet");
  assert.equal(modelFor("plan"), "opus");
  assert.equal(modelFor("mechanical"), "haiku");
  assert.equal(modelFor("design"), "sonnet");
});
test("overrides win, full ids allowed", () => {
  assert.equal(modelFor("fetch", { models: { fetch: "sonnet" } }), "sonnet");
  assert.equal(modelFor("fetch", { models: { fetch: "claude-opus-5-5" } }), "claude-opus-5-5");
});
test("invalid overrides are ignored", () => {
  for (const bad of ["sonnet; rm -rf /", "$(x)", 42, {}, null, "", "Opus"]) assert.equal(modelFor("fetch", { models: { fetch: bad } }), "haiku", String(bad));
  assert.equal(modelFor("fetch", { models: "x" }), "haiku");
});
test("unknown class falls to build", () => {
  assert.equal(modelFor("nope", {}), "sonnet");
  assert.equal(modelFor(undefined), "sonnet");
  assert.equal(modelFor("__proto__"), "sonnet");
  assert.equal(modelFor("constructor", { models: {} }), "sonnet");
});
test("precedence", () => {
  const cfg = { models: { fetch: "sonnet" } };
  assert.equal(resolveModel({ explicit: "opus", job: "fetch", cfg }), "opus");
  assert.equal(resolveModel({ explicit: "", job: "fetch", cfg }), "sonnet");
  assert.equal(resolveModel({ explicit: "bad;", job: "fetch", cfg }), "sonnet");
  assert.equal(resolveModel({ explicit: "bad;", job: "fetch" }), "haiku");
});
test("spawnClaude refuses runs without a valid --model", () => {
  assert.throws(() => spawnClaude("claude", ["-p"], {}), /without --model/);
  assert.throws(() => spawnClaude("claude", ["-p", "--model"], {}), /without --model/);
  assert.throws(() => spawnClaude("claude", ["-p", "--model", "x y"], {}), /without --model/);
  const c = spawnClaude(process.execPath, ["--version"], { stdio: "ignore" });
  c.kill();
});
test("table is complete and valid", () => {
  assert.deepEqual(Object.keys(MODEL_TABLE), JOB_CLASSES);
  for (const v of Object.values(MODEL_TABLE)) assert.match(v, MODEL_RE);
});

test("guard rejects a repeated --model", () => {
  assert.throws(() => spawnClaude("claude", ["--model", "opus", "--model=x"], {}), /without --model/);
});
