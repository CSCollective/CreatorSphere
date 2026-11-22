// Master chat through the real server and the fake claude: plan, approve, run through project chats, stop.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WB = fileURLToPath(new URL("../", import.meta.url));
const PORT = 4824, BASE = `http://localhost:${PORT}`;
let srv, home, root, env;
const api = async (p, method = "GET", body) => {
  const r = await fetch(BASE + "/api" + p, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const sse = async (p, body) => { const r = await fetch(BASE + "/api" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };
const log = async () => (await fs.readFile(path.join(root, "prompts.log"), "utf8").catch(() => "")).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const until = async (fn) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 100)); } throw new Error("timeout"); };

before(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-ms-"));
  root = await fs.mkdtemp(path.join(os.tmpdir(), "wb-msfx-"));
  await fs.mkdir(path.join(root, "fx"));
  env = { ...process.env, PORT: String(PORT), HOME: home, WORKBENCH_SECRETS: "file", CLAUDE_BIN: path.join(WB, "tests/fake-claude.mjs"), FAKE_FIXTURE: path.join(root, "fx") };
  srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env, stdio: "ignore" });
  for (let i = 0; i < 100; i++) { try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 100)); }
  assert.equal((await api("/projects", "POST", { name: "p1", template: "static-site" })).status, 201);
});
after(async () => { srv.kill(); await fs.rm(home, { recursive: true, force: true }); });

test("plan mode uses opus, sends the digest once, and keeps only tasks with a real part folder", async () => {
  const r = await sse("/projects/p1/master/chat", { prompt: "FAKEPLAN please", mode: "plan" });
  assert.equal(r.status, 200);
  let l = await log(); let a = l.at(-1);
  assert.equal(a.argv[a.argv.indexOf("--model") + 1], "opus");
  assert.equal(a.argv[a.argv.indexOf("--permission-mode") + 1], "plan");
  assert.match(a.prompt, /^The project \(digest[\s\S]*p1 \[/);
  assert.doesNotMatch(a.prompt, /^[\s\S]*Projects \(digest/);
  const v = (await api("/projects/p1/master")).body;
  assert.deepEqual(v.plan.tasks.map((t) => [t.project, t.task, t.status]), [["p1", "add a readme", "pending"]]);
  assert.ok(v.messages.some((m) => m.r === "note" && /nope\/folder/.test(m.t)));
  await sse("/projects/p1/master/chat", { prompt: "and more", mode: "ask" });
  l = await log(); a = l.at(-1);
  assert.equal(a.argv[a.argv.indexOf("--model") + 1], "sonnet");
  assert.ok(a.argv.includes("--resume"));
  assert.doesNotMatch(a.prompt, /parts \(folder=name\)/, "digest is not resent when unchanged");
  assert.equal((await api("/projects/p1/master")).body.plan.tasks.length, 1, "ask never replaces the plan");
});

test("run needs a real plan id and a picked task", async () => {
  assert.equal((await api("/projects/p1/master/run", "POST", { planId: "zzz" })).status, 404);
  const plan = (await api("/projects/p1/master")).body.plan;
  assert.equal((await api("/projects/p1/master/run", "POST", { planId: plan.id, taskIds: ["99"] })).status, 400);
});

test("approved task runs in a chat of its own project on sonnet in acceptEdits", async () => {
  const plan = (await api("/projects/p1/master")).body.plan;
  const before = (await log()).length;
  assert.equal((await api("/projects/p1/master/run", "POST", { planId: plan.id, taskIds: ["1"] })).status, 200);
  const v = await until(async () => { const x = (await api("/projects/p1/master")).body; return x.plan.state === "done" && x; });
  assert.deepEqual(v.plan.tasks.map((t) => t.status), ["done"]);
  const a = (await log()).at(-1);
  assert.equal((await log()).length, before + 1);
  assert.equal(a.argv[a.argv.indexOf("--model") + 1], "sonnet");
  assert.equal(a.argv[a.argv.indexOf("--permission-mode") + 1], "acceptEdits");
  assert.match(a.argv[a.argv.indexOf("--allowedTools") + 1], /(^|,)Artifact(,|$)/, "chats can read claude.ai artifacts");
  assert.ok(!a.argv.includes("--disallowedTools"));
  const chats = (await api("/projects/p1/chats")).body;
  assert.ok(chats.some((c) => c.id === v.plan.tasks[0].chatId && /^Master:/.test(c.title)));
});

test("a failing task is marked failed with a reason; unpicked tasks are skipped", async () => {
  await fs.writeFile(path.join(home, "ClaudeWorkbench/master/p1.json"), JSON.stringify({ sessionId: "", digestHash: "", messages: [], plan: { id: "pf", state: "draft", tasks: [
    { id: "1", project: "p1", app: "", agent: "", task: "FAILME", status: "pending", chatId: "", error: "" },
    { id: "2", project: "p1", app: "", agent: "", task: "later", status: "pending", chatId: "", error: "" }] } }));
  await api("/projects/p1/master/run", "POST", { planId: "pf", taskIds: ["1"] });
  const v = await until(async () => { const x = (await api("/projects/p1/master")).body; return x.plan.state === "done" && x; });
  assert.deepEqual(v.plan.tasks.map((t) => t.status), ["failed", "skipped"]);
  assert.match(v.plan.tasks[0].error, /code/);
});

test("stop ends the running task and marks the rest stopped", async () => {
  await fs.writeFile(path.join(home, "ClaudeWorkbench/master/p1.json"), JSON.stringify({ sessionId: "", digestHash: "", messages: [], plan: { id: "ps", state: "draft", tasks: [
    { id: "1", project: "p1", app: "", agent: "", task: "HANGME", status: "pending", chatId: "", error: "" },
    { id: "2", project: "p1", app: "", agent: "", task: "after", status: "pending", chatId: "", error: "" }] } }));
  await api("/projects/p1/master/run", "POST", { planId: "ps" });
  await until(async () => (await api("/projects/p1/master")).body.plan.tasks[0].status === "running");
  assert.equal((await api("/projects/p1/master/run", "POST", { planId: "ps" })).status, 409);
  assert.equal((await sse("/projects/p1/master/chat", { prompt: "FAKEPLAN", mode: "plan" })).status, 409);
  await api("/projects/p1/master/stop", "POST");
  const v = await until(async () => { const x = (await api("/projects/p1/master")).body; return x.plan.state === "stopped" && x; });
  assert.deepEqual(v.plan.tasks.map((t) => t.status), ["stopped", "stopped"]);
});

test("another project's master is separate", async () => {
  assert.equal((await api("/projects", "POST", { name: "p2", template: "static-site" })).status, 201);
  const v = (await api("/projects/p2/master")).body;
  assert.deepEqual([v.messages.length, v.plan], [0, null]);
  assert.equal((await api("/projects/nope/master")).status, 404);
});

test("reset clears the conversation; bad mode and empty prompt are refused", async () => {
  assert.equal((await sse("/projects/p1/master/chat", { prompt: "x", mode: "bogus" })).status, 400);
  assert.equal((await sse("/projects/p1/master/chat", { prompt: "", mode: "ask" })).status, 400);
  assert.equal((await api("/projects/p1/master", "DELETE")).status, 200);
  const v = (await api("/projects/p1/master")).body;
  assert.deepEqual([v.messages.length, v.plan], [0, null]);
});

const up = (name, body) => fetch(BASE + "/api/projects/p1/uploads?name=" + encodeURIComponent(name), { method: "POST", body });

test("chat attachments: any type is stored outside the project, names are made safe, Claude is given the folder", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const r = await up("../../shot.png", png);
  assert.equal(r.status, 201);
  const f = await r.json();
  assert.equal(f.name, ".._.._shot.png".replace(/^\.+/, ""));
  assert.ok(f.path.startsWith(path.join(home, "ClaudeWorkbench/uploads/p1") + path.sep), f.path);
  assert.deepEqual(await fs.readFile(f.path), png);
  for (const n of ["notes.pdf", "song.wav", "archive.zip", "weird.xyz", "no-extension"]) assert.equal((await up(n, Buffer.from("x"))).status, 201, n + " is accepted");
  assert.equal((await up("empty.txt", Buffer.alloc(0))).status, 400);
  assert.equal((await fetch(BASE + "/api/projects/nope/uploads?name=a", { method: "POST", body: "x" })).status, 404);
  const before = (await log()).length;
  await sse("/chat", { project: "p1", prompt: "look at " + f.path });
  const a = (await log()).at(-1);
  assert.equal((await log()).length, before + 1);
  assert.equal(a.argv[a.argv.indexOf("--add-dir") + 1], path.join(home, "ClaudeWorkbench/uploads/p1"));
  assert.ok(a.prompt.includes(f.path));
});

test("projects without attachments get no --add-dir", async () => {
  assert.equal((await api("/projects", "POST", { name: "p3", template: "static-site" })).status, 201);
  await sse("/chat", { project: "p3", prompt: "hi" });
  assert.ok(!(await log()).at(-1).argv.includes("--add-dir"));
});

test("every project lists a Master part first; its chat covers the whole project and knows all parts", async () => {
  const apps = (await api("/projects/p1/apps")).body;
  assert.deepEqual([apps[0].id, apps[0].master], ["@master", true]);
  assert.ok(apps.slice(1).every((a) => !a.master));
  const c = (await api("/projects/p1/chats", "POST", { app: "@master" })).body;
  assert.equal(c.app, "@master");
  await sse("/chat", { project: "p1", chatId: c.id, prompt: "what parts are here?" });
  const a = (await log()).at(-1);
  const sp = a.argv[a.argv.indexOf("--append-system-prompt") + 1];
  assert.match(sp, /master chat of the project "p1"/);
  assert.match(sp, /parts \(folder=name\)/);
  assert.match(sp, /Artifact tool/);
  // an ordinary part's chat is not given the project digest
  const d = (await api("/projects/p1/chats", "POST", { app: "" })).body;
  await sse("/chat", { project: "p1", chatId: d.id, prompt: "hi" });
  assert.ok(!(await log()).at(-1).argv.includes("--append-system-prompt"));
});
