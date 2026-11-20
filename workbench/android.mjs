// Android emulator support: finds the SDK, lists/boots emulators, builds and installs via Gradle,
// mirrors the screen with adb screencap, and streams logcat. iOS is out of scope.

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const WIN = process.platform === "win32";
const err = (status, message) => Object.assign(new Error(message), { status });

export function sdkRoot() {
  const c = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
    path.join(os.homedir(), WIN ? "AppData/Local/Android/Sdk" : process.platform === "darwin" ? "Library/Android/sdk" : "Android/Sdk")];
  return c.find((p) => p && existsSync(p)) || null;
}
const tool = (sub, name) => { const r = sdkRoot(); if (!r) return null; const f = path.join(r, sub, name + (WIN ? ".exe" : "")); return existsSync(f) ? f : null; };
export const adbPath = () => process.env.ADB_BIN || tool("platform-tools", "adb");
export const emulatorPath = () => process.env.EMULATOR_BIN || tool("emulator", "emulator");

function exec(cmd, args, { cwd, timeout = 20000, binary = false } = {}) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(cmd, args, { cwd, windowsHide: true }); } catch (e) { return resolve({ code: -1, out: "", err: e.message }); }
    const chunks = [], errs = [];
    const t = setTimeout(() => p.kill(), timeout);
    p.stdout.on("data", (d) => chunks.push(d));
    p.stderr.on("data", (d) => errs.push(d));
    p.on("error", (e) => { clearTimeout(t); resolve({ code: -1, out: "", err: e.message }); });
    p.on("close", (code) => { clearTimeout(t); const buf = Buffer.concat(chunks); resolve({ code, out: binary ? buf : buf.toString(), err: Buffer.concat(errs).toString() }); });
    p.stdin.end();
  });
}

async function readJson(f) { try { return JSON.parse(await fs.readFile(f, "utf8")); } catch { return null; } }
export async function expoInfo(dir) {
  const pkg = await readJson(path.join(dir, "package.json"));
  if (!pkg || !(pkg.dependencies?.expo || pkg.devDependencies?.expo)) return null;
  const cfg = (await readJson(path.join(dir, "app.json")))?.expo || {};
  const slug = /^[\w-]+$/.test(cfg.slug || "") ? cfg.slug : null;
  return { slug, package: /^[\w.]+$/.test(cfg.android?.package || "") ? cfg.android.package : null, devClient: !!(pkg.dependencies?.["expo-dev-client"] || pkg.devDependencies?.["expo-dev-client"]), hasAndroidDir: existsSync(path.join(dir, "android")) };
}
export async function appId(dir) {
  for (const f of ["app/build.gradle.kts", "app/build.gradle", "android/app/build.gradle", "android/app/build.gradle.kts"]) {
    const p = path.join(dir, f);
    if (existsSync(p)) {
      const m = (await fs.readFile(p, "utf8")).match(/applicationId\s*=?\s*["']([\w.]+)["']/);
      if (m) return m[1];
    }
  }
  return (await expoInfo(dir))?.package || null;
}

export async function listDevices() {
  const adb = adbPath();
  if (!adb) return [];
  const devs = (await exec(adb, ["devices"])).out.split(/\r?\n/).slice(1).map((l) => l.trim().split(/\s+/)).filter((x) => x[0] && x[1]).map(([serial, state]) => ({ serial, state }));
  for (const d of devs) {
    if (d.state !== "device" || !/^emulator-\d+$/.test(d.serial)) continue;
    d.avd = (await exec(adb, ["-s", d.serial, "emu", "avd", "name"], { timeout: 4000 })).out.split(/\r?\n/)[0].trim() || null;
    d.booted = (await exec(adb, ["-s", d.serial, "shell", "getprop", "sys.boot_completed"], { timeout: 4000 })).out.trim() === "1";
    d.managed = !!managed && alive(managed.child) && managed.avd === d.avd;
  }
  return devs;
}
export async function status(dir, serial) {
  const emu = emulatorPath();
  const gradle = existsSync(path.join(dir, WIN ? "gradlew.bat" : "gradlew"));
  let avds = [];
  if (emu) avds = (await exec(emu, ["-list-avds"])).out.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^[\w.-]+$/.test(s));
  const devices = await listDevices();
  const expo = await expoInfo(dir), id = await appId(dir);
  let installed = null;
  if (id && serialOk(serial) && devices.some((d) => d.serial === serial && d.state === "device" && d.booted !== false)) installed = await isInstalled(serial, id);
  return { sdk: sdkRoot(), adb: !!adbPath(), emulator: !!emu, gradle, avds, devices, appId: id, expo, kind: expo ? "expo" : gradle ? "gradle" : "none", installed, managedAvd: managed && alive(managed.child) ? managed.avd : null, java: !!process.env.JAVA_HOME || undefined };
}
const alive = (c) => !!c && c.exitCode == null && c.signalCode == null;
export async function isInstalled(serial, id) {
  const r = await adbRun(serial, ["shell", "pm", "list", "packages", id], { timeout: 8000 });
  return r.out.split(/\r?\n/).some((l) => l.trim() === "package:" + id);
}

// One emulator process managed by the server. Emulators the user started themselves are never touched on exit.
let managed = null;
export async function bootEmulator(avd, { window = true } = {}) {
  const emu = emulatorPath();
  if (!emu) throw err(400, "Android emulator not found. Install it in Android Studio (SDK Manager > SDK Tools > Android Emulator).");
  if (!/^[\w.-]+$/.test(avd || "")) throw err(400, "Bad device name");
  if (alive(managed?.child)) return { ok: true, already: true, avd: managed.avd };
  if ((await listDevices()).some((d) => d.avd === avd)) return { ok: true, already: true, avd }; // the user's own emulator is already running
  const args = ["-avd", avd, "-no-snapshot-save", "-no-audio", "-no-boot-anim", ...(window ? [] : ["-no-window"])];
  const child = spawn(emu, args, { stdio: "ignore", windowsHide: true });
  child.on("error", () => {});
  managed = { child, avd };
  return { ok: true, avd };
}
export function killManaged() { if (alive(managed?.child)) try { managed.child.kill(); } catch {} }
process.on("exit", killManaged);
export async function reconnect() {
  const adb = adbPath();
  if (!adb) throw err(400, "adb not found");
  await exec(adb, ["kill-server"]); await exec(adb, ["start-server"], { timeout: 15000 });
  await cleanOffline();
  return { ok: true };
}

// Expo / React Native: a native build (Gradle) run as a background job so it survives leaving the tab.
const jobs = new Map(); // dir -> { child, log[], status: running|done|failed|cancelled }
// Stale "offline" emulator entries (a dead emulator whose port is still claimed) make Expo's device lookup throw; disconnect them first.
export async function cleanOffline() {
  const adb = adbPath();
  if (!adb) return;
  for (const d of await listDevices()) if (d.state === "offline" && /^emulator-\d+$/.test(d.serial)) await exec(adb, ["disconnect", d.serial], { timeout: 5000 });
}
export function buildJob(dir, serial) {
  if (!existsSync(path.join(dir, "package.json"))) throw err(400, "No package.json here.");
  const old = jobs.get(dir);
  if (old && old.status === "running") return jobState(dir);
  const args = ["expo", "run:android", "--no-bundler"];
  if (/^emulator-\d+$/.test(serial || "")) args.push("--device", serial);
  const child = spawn(WIN ? "npx.cmd" : "npx", args, { cwd: dir, shell: WIN, windowsHide: true, env: { ...process.env, CI: "1", BROWSER: "none" } });
  const job = { child, log: ["$ npx " + args.join(" ")], status: "running", started: Date.now() };
  jobs.set(dir, job);
  const feed = (d) => { for (const l of String(d).replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").split(/\r?\n|\r/)) if (l.trim()) { job.log.push(l); if (job.log.length > 600) job.log.shift(); } };
  child.stdout.on("data", feed); child.stderr.on("data", feed);
  child.on("error", (e) => { job.log.push("Could not start: " + e.message); job.status = "failed"; });
  child.on("close", (code) => { if (job.status === "running") job.status = code === 0 ? "done" : "failed"; job.code = code; });
  return jobState(dir);
}
export function jobState(dir) {
  const j = jobs.get(dir);
  if (!j) return { status: "idle", log: [] };
  const text = j.log.join("\n"), pct = [...text.matchAll(/(\d{1,3})%/g)].pop()?.[1];
  const errors = j.log.filter((l) => /error|FAILED|What went wrong|Could not|not found/i.test(l)).slice(-8);
  return { status: j.status, log: j.log.slice(-120), progress: pct ? Number(pct) : null, seconds: Math.round((Date.now() - j.started) / 1000), errors };
}
export function cancelJob(dir) {
  const j = jobs.get(dir);
  if (j && j.status === "running") {
    j.status = "cancelled";
    try { if (WIN) spawn("taskkill", ["/pid", String(j.child.pid), "/T", "/F"], { windowsHide: true }); else j.child.kill("SIGTERM"); } catch {}
  }
  return jobState(dir);
}
process.on("exit", () => { for (const j of jobs.values()) try { if (j.status === "running") j.child.kill(); } catch {} });

// Open the Expo dev client on the device: reverse the Metro port and launch via its deep link.
export async function openDevClient(serial, dir, port) {
  const info = await expoInfo(dir), id = await appId(dir);
  if (!info?.slug) throw err(400, "app.json has no expo.slug, so the dev client link cannot be built.");
  const pt = Math.max(1024, Math.min(65535, Math.round(Number(port) || 8081)));
  await adbRun(serial, ["reverse", `tcp:${pt}`, `tcp:${pt}`]);
  const url = encodeURIComponent(`http://localhost:${pt}`);
  const r = await adbRun(serial, ["shell", "am", "start", "-a", "android.intent.action.VIEW", "-d", `'exp+${info.slug}://expo-development-client/?url=${url}'`, ...(id ? [id] : [])]);
  return { ok: r.code === 0 && !/Error/.test(r.out), output: (r.out + r.err).trim().slice(-300) };
}

const serialOk = (s) => /^[\w.:-]+$/.test(s || "");
async function adbRun(serial, args, opts) {
  const adb = adbPath();
  if (!adb) throw err(400, "adb not found. Install Android platform-tools in Android Studio.");
  if (!serialOk(serial)) throw err(400, "Pick a running device first");
  return exec(adb, ["-s", serial, ...args], opts);
}
export async function stop(serial) { return (await adbRun(serial, ["emu", "kill"])).code === 0; }
export async function screenshot(serial) {
  const r = await adbRun(serial, ["exec-out", "screencap", "-p"], { binary: true, timeout: 8000 });
  if (r.code !== 0 || !r.out.length) throw err(502, "Could not read the screen");
  return r.out;
}
export async function input(serial, body) {
  const num = (n) => Math.max(0, Math.min(10000, Math.round(Number(n) || 0)));
  switch (body.action) {
    case "back": return adbRun(serial, ["shell", "input", "keyevent", "4"]);
    case "home": return adbRun(serial, ["shell", "input", "keyevent", "3"]);
    case "recents": return adbRun(serial, ["shell", "input", "keyevent", "187"]);
    case "tap": return adbRun(serial, ["shell", "input", "tap", String(num(body.x)), String(num(body.y))]);
    case "swipe": return adbRun(serial, ["shell", "input", "swipe", String(num(body.x)), String(num(body.y)), String(num(body.x2)), String(num(body.y2)), String(Math.max(50, Math.min(2000, Math.round(Number(body.ms) || 300))))]);
    case "text": {
      const t = String(body.text || "").slice(0, 200).replace(/[^A-Za-z0-9 .,_@:/+=-]/g, "").replace(/ /g, "%s"); // whitelist: the device shell must never see user punctuation
      if (!t) throw err(400, "Only letters, digits and . , _ @ : / + = - can be typed");
      return adbRun(serial, ["shell", "input", "text", t]);
    }
    case "enter": return adbRun(serial, ["shell", "input", "keyevent", "66"]);
    case "rotate": {
      const cur = (await adbRun(serial, ["shell", "settings", "get", "system", "user_rotation"])).out.trim();
      await adbRun(serial, ["shell", "settings", "put", "system", "accelerometer_rotation", "0"]);
      return adbRun(serial, ["shell", "settings", "put", "system", "user_rotation", cur === "1" ? "0" : "1"]);
    }
    default: throw err(400, "Unknown action");
  }
}
export async function launch(serial, dir) {
  const id = await appId(dir);
  if (!id) throw err(400, "Could not find applicationId in app/build.gradle(.kts)");
  return adbRun(serial, ["shell", "monkey", "-p", id, "-c", "android.intent.category.LAUNCHER", "1"]);
}
export async function screenSize(serial) {
  const m = (await adbRun(serial, ["shell", "wm", "size"])).out.match(/(\d+)x(\d+)/);
  return m ? { w: +m[1], h: +m[2] } : null;
}

// Stream a long-running command as server-sent events. Used for Gradle builds and logcat.
export function streamCommand(res, cmd, args, cwd, { shell = false } = {}) {
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  const child = spawn(cmd, args, { cwd, shell, windowsHide: true });
  let buf = "";
  const feed = (d) => { buf += d; let i; while ((i = buf.indexOf("\n")) >= 0) { send({ line: buf.slice(0, i).replace(/\r$/, "") }); buf = buf.slice(i + 1); } };
  child.stdout.on("data", feed); child.stderr.on("data", feed);
  child.on("error", (e) => { send({ line: "Could not start: " + e.message }); send({ done: true, code: -1 }); res.end(); });
  child.on("close", (code) => { if (buf) send({ line: buf }); send({ done: true, code }); res.end(); });
  res.on("close", () => { if (child.exitCode === null) child.kill(); });
}
export function build(res, dir, serial) {
  const g = WIN ? "gradlew.bat" : "./gradlew";
  if (!existsSync(path.join(dir, WIN ? "gradlew.bat" : "gradlew"))) throw err(400, "No gradlew found. Ask Claude to scaffold the Android project first.");
  streamCommand(res, g, ["installDebug"], dir, { shell: WIN }); // Gradle installs onto whichever device is online
  void serial;
}
export function logcat(res, serial) {
  const adb = adbPath();
  if (!adb) throw err(400, "adb not found");
  if (!serialOk(serial)) throw err(400, "Pick a running device first");
  streamCommand(res, adb, ["-s", serial, "logcat", "-v", "time", "-T", "200"], undefined);
}
