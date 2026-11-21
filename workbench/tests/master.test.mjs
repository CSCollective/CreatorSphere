import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseTasks, buildDigest, digestHash, preface, createMasterStore } from "../master.mjs";

test("parseTasks reads the last tasks block and cleans fields", () => {
  const t = 'x\n```tasks\n[{"task":"old"}]\n```\nmore\n```tasks\n[{"app":"apps/web","agent":"x","task":" do it "},{"app":3,"task":"root task"},{"task":"  "},{"app":"a"}]\n```';
  assert.deepEqual(parseTasks(t), [{ app: "apps/web", agent: "x", task: "do it" }, { app: "", agent: "", task: "root task" }]);
});
test("parseTasks: none, bad JSON, not an array", () => {
  assert.equal(parseTasks("no block"), null);
  assert.equal(parseTasks("```tasks\n{oops\n```"), null);
  assert.equal(parseTasks('```tasks\n{"a":1}\n```'), null);
});
test("parseTasks caps count and task length", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ task: "t" + i }));
  assert.equal(parseTasks("```tasks\n" + JSON.stringify(many) + "\n```").length, 12);
  assert.equal(parseTasks("```tasks\n" + JSON.stringify([{ task: "x".repeat(9000) }]) + "\n```")[0].task.length, 4000);
});
test("digest covers one project, is short, stable and capped", () => {
  const p = { stack: "Expo", branch: "main", parts: [{ folder: "creatorsphere/choon", name: "Choon", kind: "Product Listing", linked: true }, { folder: "", name: "A", kind: "Expo" }], agents: ["rev"], notes: "n".repeat(900) };
  const d = buildDigest("A", p);
  assert.match(d, /^A \[Expo, main\]\nparts \(folder=name\): creatorsphere\/choon=Choon \[Product Listing\] \(linked\); \(root\)=A \[Expo\]\nagents: rev/);
  assert.ok(d.length < 900);
  assert.equal(digestHash(d), digestHash(buildDigest("A", p)));
  assert.ok(buildDigest("A", { ...p, notes: "", parts: Array.from({ length: 500 }, (_, i) => ({ folder: "f" + i, name: "n", kind: "k" })) }).length <= 6000);
});
test("preface sends the digest only when asked and ask mode cannot plan", () => {
  assert.match(preface("plan", "DIG", true), /DIG/);
  assert.doesNotMatch(preface("plan", "DIG", false), /DIG/);
  assert.match(preface("plan", "d", false), /```tasks/);
  assert.doesNotMatch(preface("ask", "d", true), /```tasks/);
});
test("store persists, resets, and numbers tasks", async () => {
  const f = path.join(await fs.mkdtemp(path.join(os.tmpdir(), "mst-")), "master.json");
  const s = createMasterStore(f);
  await s.edit((d) => { d.sessionId = "abc"; d.plan = s.newPlan([{ project: "A", app: "", agent: "", task: "t" }]); });
  const d = await s.get();
  assert.equal(d.sessionId, "abc");
  assert.deepEqual([d.plan.state, d.plan.tasks[0].id, d.plan.tasks[0].status], ["draft", "1", "pending"]);
  await s.reset();
  assert.deepEqual((await s.get()).plan, null);
});
