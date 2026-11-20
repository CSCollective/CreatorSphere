// Proof test (test agent): a blocked auto-login must stay blocked until the PIN
// changes. Saving Settings with no new PIN (e.g. only the site address) or a
// server restart must not spend another wrong-PIN try (4 wrong = 15 min lockout).
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { startFake } from "./fake-supabase.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const CREW = "11111111-2222-4333-8444-555555555555";
let fake, home, srv, port;

async function startServer() {
  port = 4900 + Math.floor(Math.random() * 500);
  srv = spawn(process.execPath, ["server.mjs"], { cwd: ROOT, env: { ...process.env, HOME: home, WORKBENCH_SECRETS: "file", PORT: String(port), CREATORSPHERE_URL: fake.url }, stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((r) => srv.stdout.on("data", (d) => /running/.test(d) && r()));
}
const stopServer = () => new Promise((r) => { srv.once("exit", r); srv.kill(); });
const api = async (method, p, body) => {
  const r = await fetch(`http://localhost:${port}/api${p}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const logins = () => fake.calls.filter((c) => c.path.endsWith("/crew_login")).length;

before(async () => {
  fake = await startFake();
  home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-cs-"));
  await startServer();
});
after(async () => { await stopServer(); await fake.close(); await fs.rm(home, { recursive: true, force: true }); });

test("a blocked login is not re-armed by a settings save without a new PIN", async () => {
  assert.equal((await api("PUT", "/creatorsphere", { crewId: CREW, pin: "123456" })).status, 200);
  fake.state.pin = "999999"; // PIN changed on the site
  fake.state.tokens.clear(); // token expired
  fake.calls.length = 0;
  assert.equal((await api("GET", "/creatorsphere/items")).status, 401);
  assert.equal((await api("GET", "/creatorsphere/items")).status, 401);
  assert.equal(logins(), 1, "blocked after one wrong try");
  // User only edits the site address; the stored (wrong) PIN is unchanged.
  assert.equal((await api("PUT", "/creatorsphere", { crewId: CREW, pin: "", site: "https://example.com" })).status, 200);
  await api("GET", "/creatorsphere/items");
  assert.equal(logins(), 1, "saving settings without a new PIN spent another wrong-PIN try");
});

test("a blocked login is not re-armed by a server restart", async () => {
  fake.calls.length = 0;
  await stopServer(); await startServer();
  await api("GET", "/creatorsphere/items");
  assert.equal(logins(), 0, "restart spent another wrong-PIN try with the known-bad PIN");
});
