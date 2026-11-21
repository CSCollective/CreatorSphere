// Job classes -> model. The only place that may spawn `claude`, and it refuses a run with no --model.
import { spawn } from "node:child_process";

export const JOB_CLASSES = ["build", "design", "fetch", "mechanical", "plan"];
export const MODEL_TABLE = { build: "sonnet", design: "sonnet", fetch: "haiku", mechanical: "haiku", plan: "opus" };
// Only validated values reach the command line (claude is spawned with a shell on Windows).
export const MODEL_RE = /^(opus|sonnet|haiku|fable|claude-[a-z0-9.-]{3,40})$/;

// shortcut: any claude-xxx name passes (a typo reaches the CLI), tighten if typos bite.
export const validModel = (m) => (typeof m === "string" && MODEL_RE.test(m) ? m : "");

export function modelFor(jobClass, cfg) {
  const own = Object.hasOwn(MODEL_TABLE, jobClass) ? jobClass : "build";
  const o = cfg?.models && typeof cfg.models === "object" ? cfg.models : null;
  return (o && Object.hasOwn(o, own) && validModel(o[own])) || MODEL_TABLE[own];
}

// Per-chat/per-agent choice, then Settings, then the built-in table.
export const resolveModel = ({ explicit, job, cfg } = {}) => validModel(explicit) || modelFor(job, cfg);

export function spawnClaude(bin, args, opts) {
  const i = args.indexOf("--model");
  // Exactly one --model (no repeat, no --model=), with a valid value.
  const extra = args.some((a, j) => j !== i && (a === "--model" || String(a).startsWith("--model=")));
  const ok = (args.length === 1 && args[0] === "--version") || (i >= 0 && !extra && validModel(args[i + 1]));
  if (!ok) throw new Error("claude run without --model");
  return spawn(bin, args, opts);
}
