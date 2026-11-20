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
