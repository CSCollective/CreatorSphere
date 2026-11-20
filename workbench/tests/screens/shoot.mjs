// Screenshot every workbench panel: node tests/screens/shoot.mjs <label> [--only a,b] [--theme name] [--assert]
// Writes tests/screens/out/<label>/<panel>.png at 1280x800. Runs its own server on a scratch HOME and the fake Supabase.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startFake, CREW_ID } from "../fake-supabase.mjs";

const { chromium } = createRequire(new URL("../../../site/tests/package.json", import.meta.url))("playwright");
const WB = fileURLToPath(new URL("../../", import.meta.url));
const args = process.argv.slice(2);
const flag = (n) => { const i = args.indexOf(n); return i < 0 ? null : args[i + 1]; };
const label = args[0];
if (!label || label.startsWith("--")) { console.error("usage: shoot.mjs <label> [--only a,b] [--theme name] [--assert]"); process.exit(2); }
const only = flag("--only")?.split(",");
const theme = flag("--theme");
const PORT = Number(process.env.SHOOT_PORT || 4795);
const BASE = `http://localhost:${PORT}`;
const OUT = path.join(WB, "tests/screens/out", label);

const fake = await startFake();
const home = await fs.mkdtemp(path.join(os.tmpdir(), "wb-shots-"));
const srv = spawn(process.execPath, ["server.mjs"], { cwd: WB, env: { ...process.env, PORT: String(PORT), HOME: home, CREATORSPHERE_URL: fake.url, WORKBENCH_SECRETS: "file" }, stdio: ["ignore", "pipe", "inherit"] });
const cleanup = async () => { srv.kill(); await fake.close?.(); await fs.rm(home, { recursive: true, force: true }); };

try {
  for (let i = 0; ; i++) {
    try { if ((await fetch(BASE + "/api/projects")).ok) break; } catch {}
    if (i > 100) throw new Error("server did not start");
    await new Promise((r) => setTimeout(r, 100));
  }
  const post = (p, body, method = "POST") => fetch(BASE + "/api" + p, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  await post("/projects", { name: "shots", template: "static-site" });
  const proj = path.join(home, "ClaudeWorkbench/projects/shots");
  await fs.mkdir(path.join(proj, "design"), { recursive: true });
  await fs.writeFile(path.join(proj, "design/sample.html"), "<!doctype html><title>Sample</title><h1>Sample design</h1>");
  await fs.writeFile(path.join(proj, "notes.txt"), "uncommitted change\n"); // so the git bar shows changes
  await post("/creatorsphere", { crewId: CREW_ID, pin: "123456" }, "PUT");

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  if (theme) await ctx.addInitScript((t) => { localStorage.setItem("theme", t); localStorage.setItem("lookV", "cs1"); }, theme);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const settle = async () => { await page.waitForLoadState("networkidle"); await page.waitForTimeout(300); };
  let nav = 0; // a new query string forces a full load, so dialogs and drawers from the last panel are gone
  const open = async (hash) => { await page.goto(`${BASE}/?n=${++nav}${hash}`); await settle(); };
  const press = (loc) => loc.evaluate((b) => b.click()); // rails collapse and frames overlap, so click in the page, not by pointer
  const tab = (name) => async () => { await open("#/p/shots"); await page.getByRole("button", { name, exact: true }).click(); await settle(); };

  const panels = {
    home: () => open("#/"),
    settings: () => open("#/settings"),
    "new-project": async () => { await open("#/"); await press(page.locator('button[title="New project or open a folder"]')); await press(page.getByRole("button", { name: /new project from a template/ })); await settle(); },
    "p-preview": tab("Preview"),
    "p-code": async () => { await tab("Code")(); await page.locator(".ctree .file", { hasText: "index.html" }).first().click(); await settle(); },
    "p-diagrams": tab("Architecture"),
    "p-design": tab("Design"),
    "p-db": tab("Database"),
    "p-links": tab("Links"),
    chat: () => open("#/chat-demo"),
    "git-drawer": async () => { await open("#/p/shots"); await page.locator("button.changes").click(); await settle(); },
    "publish-dialog": async () => { await tab("Design")(); await press(page.getByRole("button", { name: "publish to CreatorSphere" })); await settle(); },
    "focus-ring": async () => { await open("#/"); for (let i = 0; i < 4; i++) await page.keyboard.press("Tab"); await page.waitForTimeout(300); },
    "look-menu": async () => { await open("#/"); await page.locator("#sidebar select").focus(); await settle(); },
  };

  await fs.mkdir(OUT, { recursive: true });
  for (const [name, run] of Object.entries(panels)) {
    if (only && !only.includes(name)) continue;
    try { await run(); await page.screenshot({ path: path.join(OUT, name + ".png") }); console.log("ok  ", name); }
    catch (e) { console.log("FAIL", name, e.message.split("\n")[0]); process.exitCode = 1; }
  }
  if (args.includes("--assert") && errors.length) throw new Error("page errors: " + errors.join("; "));
  await browser.close();
} finally {
  await cleanup();
}
