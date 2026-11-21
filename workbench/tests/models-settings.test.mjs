import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MODEL_TABLE } from "../models.mjs";

const WB = fileURLToPath(new URL("../", import.meta.url));
const PORT = 4794, BASE = `http://localhost:${PORT}`;
let srv, home, cfgFile;
const api = async (method, body) => {
  const r = await fetch(BASE + "/api/models", { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const cls = (b, id) => b.classes.find((c) => c.id === id);
before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-set-"));
  cfgFile = path.join(home, "ClaudeWorkbench/config.json");
  await fs.mkdir(path.dirname(cfgFile), { recursive: true });
  await fs.writeFile(cfgFile, JSON.stringify({ projects: [{ name: "x", path: "/x" }], other: "kept", models: { build: 5 } }));
  srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PORT: String(PORT), HOME: home, WORKBENCH_SECRETS: "file" }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
});
after(async () => { srv.kill(); await fs.rm(home, { recursive: true, force: true }); });

test("GET lists the five classes, garbage override reads as none", async () => {
  const { body } = await api("GET");
  assert.equal(body.classes.length, 5);
  for (const c of body.classes) assert.equal(c.default, MODEL_TABLE[c.id]);
  assert.equal(cls(body, "build").override, "");
});
test("PUT sets and clears an override, keeps other config", async () => {
  let r = await api("PUT", { id: "fetch", model: "sonnet" });
  assert.equal(cls(r.body, "fetch").effective, "sonnet");
  const disk = JSON.parse(await fs.readFile(cfgFile, "utf8"));
  assert.equal(disk.models.fetch, "sonnet");
  assert.equal(disk.other, "kept");
  assert.equal(disk.projects.length, 1);
  r = await api("PUT", { id: "fetch", model: "" });
  assert.equal(cls(r.body, "fetch").effective, "haiku");
  assert.ok(!("fetch" in JSON.parse(await fs.readFile(cfgFile, "utf8")).models));
});
test("bad model or class is a 400 and leaves the file alone", async () => {
  const before = await fs.readFile(cfgFile, "utf8");
  assert.equal((await api("PUT", { id: "fetch", model: "x;y" })).status, 400);
  assert.equal((await api("PUT", { id: "nope", model: "sonnet" })).status, 400);
  assert.equal(await fs.readFile(cfgFile, "utf8"), before);
});

test("config of null or a string reads as defaults, PUT still works, .bak kept", async () => {
  for (const c of ["null", '"str"']) {
    await fs.writeFile(cfgFile, c);
    assert.equal((await api("GET")).status, 200);
    assert.equal((await api("PUT", { id: "plan", model: "sonnet" })).status, 200);
  }
  assert.equal(JSON.parse(await fs.readFile(cfgFile, "utf8")).models.plan, "sonnet");
  await fs.writeFile(cfgFile, "{torn");
  assert.equal(cls((await api("GET")).body, "plan").override, "sonnet"); // fell back to .bak
});
test("agent model is validated", async () => {
  const r = await fetch(BASE + "/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "ag", template: "static-site" }) });
  assert.equal(r.status, 201);
  const save = (model) => fetch(BASE + "/api/projects/ag/agents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "a1", description: "d", prompt: "p", model }) });
  assert.equal((await save("sonnet; rm")).status, 400);
  assert.equal((await save("haiku")).status, 201);
});
