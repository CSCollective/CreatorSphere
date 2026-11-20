// 4g: nothing but models.mjs may spawn claude, and no arg list may hard-code a model.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WB = fileURLToPath(new URL("../", import.meta.url));
const files = (await fs.readdir(WB)).filter((f) => f.endsWith(".mjs") && f !== "models.mjs");
const src = Object.fromEntries(await Promise.all(files.map(async (f) => [f, await fs.readFile(path.join(WB, f), "utf8")])));

test("no raw spawn of claude outside models.mjs", () => {
  for (const [f, s] of Object.entries(src)) assert.doesNotMatch(s, /\bspawn\(\s*(CLAUDE_BIN|bin|["'`]claude)/, f);
});
test("server and creatorsphere use spawnClaude", () => {
  assert.match(src["server.mjs"], /import \{[^}]*spawnClaude[^}]*\} from "\.\/models\.mjs"/);
  assert.match(src["creatorsphere.mjs"], /import \{[^}]*spawnClaude[^}]*\} from "\.\/models\.mjs"/);
});
test("no hard-coded --model in any source or *_ARGS", async () => {
  for (const [f, s] of Object.entries(src)) assert.doesNotMatch(s, /["']--model["']\s*,\s*["'](haiku|sonnet|opus)/, f);
  const cs = await import("../creatorsphere.mjs");
  for (const [k, v] of Object.entries(cs)) if (/_ARGS$/.test(k)) assert.ok(!v.includes("--model"), k);
});
