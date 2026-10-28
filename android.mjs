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

export async function appId(dir) {
  for (const f of ["app/build.gradle.kts", "app/build.gradle"]) {
    const p = path.join(dir, f);
    if (existsSync(p)) {
      const m = (await fs.readFile(p, "utf8")).match(/applicationId\s*=?\s*["']([\w.]+)["']/);
      if (m) return m[1];
    }
  }
  return null;
}

export async function status(dir) {
  const adb = adbPath(), emu = emulatorPath();
  const gradle = existsSync(path.join(dir, WIN ? "gradlew.bat" : "gradlew"));
  let avds = [], devices = [];
  if (emu) avds = (await exec(emu, ["-list-avds"])).out.split(/\r?\n/).map((s) => s.trim()).filter((s) => /^[\w.-]+$/.test(s));
  if (adb) devices = (await exec(adb, ["devices"])).out.split(/\r?\n/).slice(1).map((l) => l.trim().split(/\s+/)).filter((x) => x[0] && x[1]).map(([serial, state]) => ({ serial, state }));
  return { sdk: sdkRoot(), adb: !!adb, emulator: !!emu, gradle, avds, devices, appId: await appId(dir) };
}

export function boot(avd) {
  const emu = emulatorPath();
  if (!emu) throw err(400, "Android emulator not found. Install it in Android Studio (SDK Manager).");
  if (!/^[\w.-]+$/.test(avd || "")) throw err(400, "Bad device name");
  const p = spawn(emu, ["-avd", avd, "-no-snapshot-save"], { detached: true, stdio: "ignore", windowsHide: true });
  p.on("error", () => {}); p.unref();
  return { ok: true };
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
