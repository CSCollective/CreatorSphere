#!/usr/bin/env node
// Stand-in for `claude -p` in the artifact import tests. It reads the prompt on
// stdin and copies the files it asks for from $FAKE_FIXTURE into the out_dir,
// the way the real Artifact "read" saves them. $FAKE_CLAUDE picks the behaviour:
// ok (default), deny, fail, hang.
import fs from "node:fs";
import path from "node:path";

let prompt = "";
process.stdin.on("data", (d) => (prompt += d));
process.stdin.on("end", () => {
  const mode = process.env.FAKE_CLAUDE || "ok";
  fs.appendFileSync(path.join(process.env.FAKE_FIXTURE, "..", "prompts.log"), JSON.stringify({ argv: process.argv.slice(2), prompt }) + "\n");
  if (/HANGME/.test(prompt)) return setTimeout(() => {}, 20000);
  if (/FAILME/.test(prompt)) process.exit(1);
  if (/FAKEPLAN/.test(prompt)) { // master chat: reply with a plan, one good task and one for a project that doesn't exist
    const tasks = JSON.parse(process.env.FAKE_TASKS || '[{"project":"p1","task":"add a readme"},{"project":"nope","task":"x"}]');
    console.log(JSON.stringify({ type: "assistant", session_id: "aaaaaaaa-1111-2222", message: { content: [{ type: "text", text: "Plan:\n```tasks\n" + JSON.stringify(tasks) + "\n```" }] } }));
    console.log(JSON.stringify({ type: "result", result: "ok", total_cost_usd: 0 }));
    return;
  }
  if (mode === "hang") return setTimeout(() => {}, 10000);
  if (mode === "fail") process.exit(1);
  if (mode === "deny") {
    console.log(JSON.stringify({ type: "result", result: "IMPORT_FAILED: Claude couldn't check who made this artifact.", permission_denials: [{ tool_name: "Artifact" }] }));
    return;
  }
  if (!/absolute path: /.test(prompt)) { // chat run: argv is logged, one result line comes back
    console.log(JSON.stringify({ type: "result", result: "ok", total_cost_usd: 0 }));
    return;
  }
  const out = prompt.match(/absolute path: (.+)$/m)[1].trim();
  const paths = JSON.parse(prompt.match(/with paths: (\[.*\])$/m)?.[1] || "[]");
  const ids = (prompt.match(/path set to the id: (.+)$/m)?.[1] || "").split(",").map((s) => s.trim()).filter(Boolean);
  const fx = process.env.FAKE_FIXTURE;
  for (const p of paths) {
    if (!fs.existsSync(path.join(fx, p))) continue;
    fs.mkdirSync(path.dirname(path.join(out, p)), { recursive: true });
    fs.copyFileSync(path.join(fx, p), path.join(out, p));
  }
  for (const id of ids) for (const f of fs.readdirSync(fx)) if (f.startsWith(id + ".")) fs.copyFileSync(path.join(fx, f), path.join(out, f));
  console.log(JSON.stringify({ type: "result", result: "DONE", is_error: false, permission_denials: [] }));
});
