// Secret storage. Tokens never go in project files.
//   macOS:   Keychain (security CLI)
//   Windows: DPAPI-encrypted file (only your Windows user can decrypt it)
//   Linux:   libsecret (secret-tool) when present, otherwise a 0600 file
// WORKBENCH_SECRETS=file forces the plain 0600 file backend (used by tests).

import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";

const HOME = path.join(os.homedir(), "ClaudeWorkbench");
const DIR = path.join(HOME, "secrets");
const SERVICE = "ClaudeWorkbench";
const valid = (n) => /^[a-z][a-z0-9-]{0,40}$/.test(n);

function exec(cmd, args, input) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(cmd, args, { windowsHide: true }); } catch (e) { return resolve({ code: -1, out: "", err: e.message }); }
    let out = "", err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => resolve({ code: -1, out, err: e.message }));
    p.on("close", (code) => resolve({ code, out, err }));
    p.stdin.on("error", () => {});
    p.stdin.end(input);
  });
}

const forceFile = () => process.env.WORKBENCH_SECRETS === "file";
const fileFor = (n) => path.join(DIR, n + ".secret");

async function fileSet(n, v) {
  await fs.mkdir(DIR, { recursive: true, mode: 0o700 });
  await fs.writeFile(fileFor(n), Buffer.from(v).toString("base64"), { mode: 0o600 });
}
const fileGet = async (n) => (existsSync(fileFor(n)) ? Buffer.from(await fs.readFile(fileFor(n), "utf8"), "base64").toString() : null);
const fileDel = (n) => fs.rm(fileFor(n), { force: true });

let hasSecretTool;
async function secretTool() {
  if (hasSecretTool === undefined) hasSecretTool = (await exec("secret-tool", ["--version"])).code === 0 || (await exec("which", ["secret-tool"])).code === 0;
  return hasSecretTool;
}

const PS_ENC = "$s=[Console]::In.ReadToEnd(); ConvertTo-SecureString $s -AsPlainText -Force | ConvertFrom-SecureString";
const PS_DEC = (f) => `$b=Get-Content -Raw -LiteralPath '${f.replace(/'/g, "''")}' | ConvertTo-SecureString; [Runtime.InteropServices.Marshal]::PtrToStringBSTR([Runtime.InteropServices.Marshal]::SecureStringToBSTR($b))`;

export const backend = () => (forceFile() ? "file (0600)" : process.platform === "darwin" ? "macOS Keychain" : process.platform === "win32" ? "Windows DPAPI" : "libsecret or 0600 file");

export async function setSecret(name, value) {
  if (!valid(name)) throw new Error("bad secret name");
  if (forceFile()) return fileSet(name, value);
  if (process.platform === "darwin") {
    const r = await exec("security", ["add-generic-password", "-U", "-s", SERVICE, "-a", name, "-w", value]);
    if (r.code !== 0) throw new Error("Keychain write failed: " + r.err.trim());
  } else if (process.platform === "win32") {
    await fs.mkdir(DIR, { recursive: true });
    const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", PS_ENC], value);
    if (r.code !== 0 || !r.out.trim()) throw new Error("Windows secret storage failed: " + r.err.trim());
    await fs.writeFile(fileFor(name), r.out.trim());
  } else if (await secretTool()) {
    const r = await exec("secret-tool", ["store", "--label=" + SERVICE + " " + name, "service", SERVICE, "account", name], value);
    if (r.code !== 0) await fileSet(name, value);
  } else await fileSet(name, value);
}

export async function getSecret(name) {
  if (!valid(name)) return null;
  if (forceFile()) return fileGet(name);
  if (process.platform === "darwin") {
    const r = await exec("security", ["find-generic-password", "-s", SERVICE, "-a", name, "-w"]);
    return r.code === 0 ? r.out.replace(/\n$/, "") : null;
  }
  if (process.platform === "win32") {
    if (!existsSync(fileFor(name))) return null;
    const r = await exec("powershell", ["-NoProfile", "-NonInteractive", "-Command", PS_DEC(fileFor(name))]);
    return r.code === 0 ? r.out.replace(/\r?\n$/, "") : null;
  }
  if (await secretTool()) {
    const r = await exec("secret-tool", ["lookup", "service", SERVICE, "account", name]);
    if (r.code === 0 && r.out) return r.out;
  }
  return fileGet(name);
}

export async function deleteSecret(name) {
  if (!valid(name)) return;
  if (!forceFile()) {
    if (process.platform === "darwin") await exec("security", ["delete-generic-password", "-s", SERVICE, "-a", name]);
    else if (process.platform !== "win32" && (await secretTool())) await exec("secret-tool", ["clear", "service", SERVICE, "account", name]);
  }
  await fileDel(name);
}
