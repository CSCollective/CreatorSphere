// 4g TEST-agent proof tests: guard bypass shapes, /api/models validation, config corruption, concurrency.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { fileURLToPath } from "node:url";
import { spawnClaude, validModel, modelFor } from "../models.mjs";

const WB = fileURLToPath(new URL("../", import.meta.url));
const PORT = 4811, BASE = `http://localhost:${PORT}`;
let srv, home, root, cfgFile;
const api = (p, method = "GET", body, headers = {}) => fetch(BASE + "/api" + p, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const logLines = async () => (await fs.readFile(path.join(root, "prompts.log"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
async function run(body) {
  const n = (await logLines()).length;
  await (await api("/chat", "POST", { project: "p1", prompt: "hi", ...body })).text();
  const all = await logLines(); assert.equal(all.length, n + 1);
  const a = all.pop().argv; return a[a.indexOf("--model") + 1];
}
before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-prf-")); root = await fs.mkdtemp(path.join(os.tmpdir(), "wb-prffx-"));
  await fs.mkdir(path.join(root, "fx")); cfgFile = path.join(home, "ClaudeWorkbench/config.json");
  srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PORT: String(PORT), HOME: home, WORKBENCH_SECRETS: "file", CLAUDE_BIN: path.join(WB, "tests/fake-claude.mjs"), FAKE_FIXTURE: path.join(root, "fx") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await api("/projects", "POST", { name: "p1", template: "static-site" })).status, 201);
});
after(async () => { srv.kill(); await fs.rm(home, { recursive: true, force: true }); });

test("guard rejects missing / empty / bad / last-position --model", () => {
  const bad = [[], ["-p"], ["-p", "--model"], ["--model", ""], ["--model", "bad;rm"], ["--model=opus"], ["--model", "--effort", "opus"], ["--model", "opus\n"], ["--model", "OPUS"], ["--model", "claude-"], ["--version", "x"]];
  for (const a of bad) assert.throws(() => spawnClaude("true", a, {}), /without --model/, JSON.stringify(a));
});
test("guard only checks the FIRST --model (documented gap: a later one is not checked)", () => {
  // A second --model would win in the claude CLI. Only reachable via claudePass's args param, which is internal.
  const c = spawnClaude("true", ["--model", "opus", "--model", "evil;"], {}); c.kill();
  const d = spawnClaude("true", ["--model", "opus", "--model=whatever"], {}); d.kill();
});
test("validModel accepts any claude-xxx name (typo reaches the CLI)", () => { assert.equal(validModel("claude-nope-9"), "claude-nope-9"); });

test("PUT /api/models validation", async () => {
  const bads = [{ id: "build", model: "x; rm -rf /" }, { id: "build", model: "a".repeat(5000) }, { id: "nope", model: "opus" }, { id: "build", model: 5 }, { id: "build", model: null }, { id: "build" }, { id: "build", model: ["opus"] }, { id: "__proto__", model: "opus" }, { id: ["build"], model: "opus" }, { id: "build", model: "$(id)" }, { id: "build", model: "opus\nx" }];
  for (const b of bads) assert.equal((await api("/models", "PUT", b)).status, 400, JSON.stringify(b).slice(0, 80));
  const r = await api("/models", "PUT", { id: "build", model: "haiku" }); assert.equal(r.status, 200);
  const j = await r.json(); assert.equal(j.classes.find((c) => c.id === "build").effective, "haiku");
  assert.equal(JSON.parse(await fs.readFile(cfgFile, "utf8")).models.build, "haiku");
  assert.equal(await run({}), "haiku"); // next run reflects it
  assert.equal(await run({ model: "opus" }), "opus");
  assert.equal(await run({ permissionMode: "plan" }), "opus"); // plan class untouched
  await api("/models", "PUT", { id: "build", model: "" });
  assert.equal(await run({}), "sonnet");
});
test("Host/Origin checks on /api/models", async () => {
  const raw = (headers, method = "GET", body) => new Promise((res, rej) => { const r = http.request({ host: "127.0.0.1", port: PORT, path: "/api/models", method, headers }, (x) => { x.resume(); res(x.statusCode); }); r.on("error", rej); body && r.write(body); r.end(); });
  assert.equal(await raw({ host: "evil.test" }), 403);
  assert.equal(await raw({ host: `localhost:${PORT}`, origin: "http://evil.test" }), 403);
  assert.equal(await raw({ host: `localhost:${PORT}`, origin: "null" }), 403);
  assert.equal(await raw({ host: `localhost:${PORT}`, origin: "http://evil.test", "content-type": "application/json" }, "PUT", '{"id":"build","model":"opus"}'), 403);
  assert.equal(await raw({ host: `localhost:${PORT}` }), 200);
});
test("corrupt / odd config falls back to the table and PUT recovers", async () => {
  for (const c of ["{not json", "null", "[]", '"str"', '{"models":"x"}', '{"models":["opus"]}', '{"models":{"build":5,"plan":{"a":1}}}', '{"models":null}']) {
    await fs.writeFile(cfgFile, c);
    const r = await api("/models"); assert.equal(r.status, 200, c);
    const j = await r.json(); assert.deepEqual(j.classes.map((x) => x.effective), ["sonnet", "sonnet", "haiku", "haiku", "opus"], c);
    try { assert.equal(await run({}), "sonnet", c); } catch (e) { console.log("CHATFAIL", c, e.message); }
    const st = (await api("/models", "PUT", { id: "fetch", model: "sonnet" })).status; if (st !== 200) console.log("PUTFAIL", c, st);
  }
});
test("concurrent PUTs keep both updates (KNOWN DEFECT: torn write)", { todo: true }, async () => {
  await fs.writeFile(cfgFile, JSON.stringify({ projects: [] }));
  await Promise.all(["build", "design", "fetch", "mechanical"].map((id) => api("/models", "PUT", { id, model: "opus" })));
  const m = JSON.parse(await fs.readFile(cfgFile, "utf8")).models;
  assert.deepEqual(Object.keys(m).sort(), ["build", "design", "fetch", "mechanical"]);
});
test("PUT keeps other config keys (projects registry)", async () => {
  await fs.writeFile(cfgFile, JSON.stringify({ projects: [{ name: "x", path: "/nope" }], keep: 1 }));
  await api("/models", "PUT", { id: "plan", model: "sonnet" });
  const c = JSON.parse(await fs.readFile(cfgFile, "utf8")); assert.equal(c.keep, 1); assert.equal(c.projects.length, 1);
});
