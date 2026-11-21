// Master chat: a short digest of every project (so Claude never reads them whole), the task list
// Claude proposes, and the saved plan. Running the tasks is done by the server through the project chats.
import fs from "node:fs/promises";
import crypto from "node:crypto";

export const MODES = ["plan", "ask", "build"];
const MAX_TASKS = 12, MAX_TASK = 4000, DIGEST_MAX = 6000;

// Last ```tasks fenced block of a reply, as [{project, app?, agent?, task}], or null when there is none.
export function parseTasks(text) {
  const blocks = [...String(text).matchAll(/```tasks\s*\n([\s\S]*?)```/g)];
  if (!blocks.length) return null;
  let arr;
  try { arr = JSON.parse(blocks[blocks.length - 1][1]); } catch { return null; }
  if (!Array.isArray(arr)) return null;
  return arr.slice(0, MAX_TASKS).filter((t) => t && typeof t.project === "string" && typeof t.task === "string" && t.task.trim())
    .map((t) => ({ project: t.project, app: typeof t.app === "string" ? t.app : "", agent: typeof t.agent === "string" ? t.agent : "", task: t.task.trim().slice(0, MAX_TASK) }));
}

// projects: [{ name, stack, branch, parts: [{type, title, linked}], agents: [], notes }]
export function buildDigest(projects) {
  const lines = projects.map((p) => {
    const parts = p.parts.length ? p.parts.map((x) => `${x.type}:${x.title}${x.linked ? "(linked)" : ""}`).join(", ") : "none";
    return `- ${p.name} [${p.stack || "?"}${p.branch ? ", " + p.branch : ""}] parts: ${parts}${p.agents.length ? " | agents: " + p.agents.join(", ") : ""}${p.notes ? "\n  notes: " + p.notes.replace(/\s+/g, " ").slice(0, 300) : ""}`;
  });
  return lines.join("\n").slice(0, DIGEST_MAX);
}
export const digestHash = (d) => crypto.createHash("sha1").update(d).digest("hex").slice(0, 12);

export function preface(mode, digest, withDigest) {
  const common = withDigest ? `Projects (digest, do not ask for more detail unless needed):\n${digest}\n\n` : "";
  if (mode === "ask") return common + "Answer the question from the digest and the conversation. You cannot change anything. Be brief.\n\n";
  return common + 'You plan work across the projects above. Another assistant will do each task inside its project, so write each task so it stands alone. End your reply with ONE fenced block:\n```tasks\n[{"project":"<exact name>","app":"<optional part folder>","agent":"<optional agent name>","task":"<what to do>"}]\n```\nOnly list tasks that are needed. Nothing runs until the user approves.\n\n';
}

export function createMasterStore(file) {
  let queue = Promise.resolve();
  const lock = (fn) => { const r = queue.then(fn); queue = r.catch(() => {}); return r; };
  const empty = () => ({ sessionId: "", digestHash: "", messages: [], plan: null });
  async function read() {
    try { const v = JSON.parse(await fs.readFile(file, "utf8")); if (v && typeof v === "object") return { ...empty(), ...v }; } catch {}
    return empty();
  }
  const edit = (fn) => lock(async () => {
    const d = await read(); const r = await fn(d);
    await fs.mkdir(file.replace(/[\\/][^\\/]*$/, ""), { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(d, null, 2));
    await fs.rename(tmp, file);
    return r;
  });
  return {
    get: () => lock(read),
    edit,
    reset: () => edit((d) => { Object.assign(d, empty()); }),
    newPlan: (tasks) => ({ id: crypto.randomBytes(4).toString("hex"), state: "draft", tasks: tasks.map((t, i) => ({ id: String(i + 1), ...t, status: "pending", chatId: "", error: "" })) }),
  };
}
