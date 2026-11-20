// 4g: /api/chat resolves --model by job class, through the real server and a fake claude.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WB = fileURLToPath(new URL("../", import.meta.url));
const PORT = 4793, BASE = `http://localhost:${PORT}`;
let srv, home, root;
const post = (p, body, method = "POST") => fetch(BASE + "/api" + p, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const logLines = async () => (await fs.readFile(path.join(root, "prompts.log"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
// Runs one chat and returns the --model it logged.
async function run(body) {
  const before = (await logLines()).length;
  const r = await post("/chat", { project: "p1", prompt: "hi", ...body });
  await r.text();
  const all = await logLines();
  assert.equal(all.length, before + 1);
  const a = all.pop().argv;
  return a[a.indexOf("--model") + 1];
}

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-mod-"));
  root = await fs.mkdtemp(path.join(os.tmpdir(), "wb-modfx-"));
  await fs.mkdir(path.join(root, "fx"));
  srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PORT: String(PORT), HOME: home, WORKBENCH_SECRETS: "file", CLAUDE_BIN: path.join(WB, "tests/fake-claude.mjs"), FAKE_FIXTURE: path.join(root, "fx") }, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await post("/projects", { name: "p1", template: "static-site" })).status, 201);
});
after(async () => { srv.kill(); await fs.rm(home, { recursive: true, force: true }); });

test("model by job class", async () => {
  assert.equal(await run({ permissionMode: "acceptEdits" }), "sonnet");
  assert.equal(await run({ permissionMode: "plan" }), "opus");
  assert.equal(await run({ permissionMode: "plan", job: "mechanical" }), "haiku");
  assert.equal(await run({ job: "design" }), "sonnet");
  assert.equal(await run({ job: "nonsense" }), "sonnet");
  assert.equal(await run({ job: "fetch" }), "haiku");
});
test("explicit model beats the table; bad model falls to the Settings default", async () => {
  assert.equal(await run({ model: "claude-haiku-5-5", job: "design" }), "claude-haiku-5-5");
  assert.equal(await run({ model: "bad;" }), "sonnet");
});
test("Settings override applies per request, explicit still wins", async () => {
  const cfgFile = path.join(home, "ClaudeWorkbench/config.json");
  await fs.writeFile(cfgFile, JSON.stringify({ projects: [], models: { mechanical: "sonnet", build: "evil; rm" } }));
  assert.equal(await run({ job: "mechanical" }), "sonnet");
  assert.equal(await run({ job: "mechanical", model: "opus" }), "opus");
  assert.equal(await run({}), "sonnet"); // garbage override ignored
});
