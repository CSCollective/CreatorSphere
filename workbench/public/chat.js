// Chat rendering: safe DOM-only markdown, Claude Code style tool blocks, streaming view controller.
// Nothing here uses innerHTML; every piece of model output goes in through textContent / text nodes.

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}

// ---------- markdown ----------
const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|\*\*([\s\S]+?)\*\*|(?<![\w])__([\s\S]+?)__(?![\w])|\*([^*\s][^*]*?)\*|(?<![\w])_([^_\s][^_]*?)_(?![\w])|~~([\s\S]+?)~~|\[([^\]\n]+)\]\(([^)\s]+)\)/;
const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.href : null; } catch { return null; } };

function inline(text, parent) {
  while (text) {
    const m = INLINE.exec(text);
    if (!m) { parent.append(text); return; }
    if (m.index) parent.append(text.slice(0, m.index));
    if (m[1] !== undefined) parent.append(h("code", { class: "ic" }, m[2].trim()));
    else if (m[3] !== undefined) { const e = h("strong"); inline(m[3], e); parent.append(e); }
    else if (m[4] !== undefined) { const e = h("strong"); inline(m[4], e); parent.append(e); }
    else if (m[5] !== undefined || m[6] !== undefined) { const e = h("em"); inline(m[5] ?? m[6], e); parent.append(e); }
    else if (m[7] !== undefined) { const e = h("del"); inline(m[7], e); parent.append(e); }
    else {
      const href = safeUrl(m[9]);
      if (href) { const a = h("a", { href, target: "_blank", rel: "noopener noreferrer" }); inline(m[8], a); parent.append(a); }
      else parent.append(m[0]);
    }
    text = text.slice(m.index + m[0].length);
  }
}

function copyText(s, btn) {
  const done = () => { const o = btn.textContent; btn.textContent = "Copied"; setTimeout(() => (btn.textContent = o), 1200); };
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(s).then(done, () => {});
}
function codeBox(code, lang) {
  const btn = h("button", { class: "cpy", type: "button" }, "Copy");
  btn.onclick = () => copyText(code, btn);
  return h("div", { class: "codebox" }, h("div", { class: "codehead" }, h("span", {}, lang || "text"), btn), h("pre", {}, h("code", {}, code)));
}

const LI = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const TSEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (l) => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());

function parseList(lines, i) {
  const first = LI.exec(lines[i]), base = first[1].length, ordered = /\d/.test(first[2][0]);
  const el = h(ordered ? "ol" : "ul");
  if (ordered && parseInt(first[2], 10) !== 1) el.setAttribute("start", String(parseInt(first[2], 10)));
  let li = null;
  while (i < lines.length) {
    const m = LI.exec(lines[i]);
    if (!m) {
      if (!lines[i].trim()) { const nx = lines.slice(i + 1).find((l) => l.trim()); if (nx && LI.test(nx) && LI.exec(nx)[1].length >= base) { i++; continue; } break; }
      if (li && /^\s+\S/.test(lines[i])) { li.append(" "); inline(lines[i].trim(), li); i++; continue; }
      break;
    }
    const ind = m[1].length;
    if (ind < base) break;
    if (ind > base && li) { const r = parseList(lines, i); li.append(r.el); i = r.i; continue; }
    li = h("li"); inline(m[3], li); el.append(li); i++;
  }
  return { el, i };
}

export function renderMd(text, into) {
  const out = document.createDocumentFragment();
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let i = 0, para = [];
  const flush = () => { if (para.length) { const p = h("p"); para.forEach((l, k) => { if (k) p.append(h("br")); inline(l.trim(), p); }); out.append(p); para = []; } };
  while (i < lines.length) {
    const l = lines[i];
    let m;
    if ((m = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/.exec(l))) {
      flush(); const fence = m[1], body = []; i++;
      while (i < lines.length && !new RegExp("^\\s*" + fence[0] + "{" + fence.length + ",}\\s*$").test(lines[i])) body.push(lines[i++]);
      i++; out.append(codeBox(body.join("\n"), m[2])); continue;
    }
    if (!l.trim()) { flush(); i++; continue; }
    if ((m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l))) { flush(); const e = h("h" + m[1].length); inline(m[2], e); out.append(e); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l) && !LI.test(l)) { flush(); out.append(h("hr")); i++; continue; }
    if (/^\s*>/.test(l)) {
      flush(); const q = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) q.push(lines[i++].replace(/^\s*> ?/, ""));
      const bq = h("blockquote"); renderMd(q.join("\n"), bq); out.append(bq); continue;
    }
    if (l.includes("|") && i + 1 < lines.length && TSEP.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      flush(); const head = cells(l); i += 2;
      const tb = h("tbody");
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) { const tr = h("tr"); const cs = cells(lines[i]); head.forEach((_, k) => { const td = h("td"); inline(cs[k] || "", td); tr.append(td); }); tb.append(tr); i++; }
      out.append(h("div", { class: "tblwrap" }, h("table", {}, h("thead", {}, h("tr", {}, head.map((c) => { const th = h("th"); inline(c, th); return th; }))), tb)));
      continue;
    }
    if (LI.test(l)) { flush(); const r = parseList(lines, i); out.append(r.el); i = r.i; continue; }
    para.push(l); i++;
  }
  flush();
  into.replaceChildren(out);
  return into;
}

// ---------- diff ----------
export function diffLines(a, b) {
  const A = a === "" ? [] : a.split("\n"), B = b === "" ? [] : b.split("\n");
  if (A.length * B.length > 250000) return [...A.map((t) => ["-", t]), ...B.map((t) => ["+", t])];
  const n = A.length, m = B.length, dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) dp[x][y] = A[x] === B[y] ? dp[x + 1][y + 1] + 1 : Math.max(dp[x + 1][y], dp[x][y + 1]);
  const r = []; let x = 0, y = 0;
  while (x < n && y < m) {
    if (A[x] === B[y]) { r.push([" ", A[x]]); x++; y++; }
    else if (dp[x + 1][y] >= dp[x][y + 1]) r.push(["-", A[x++]]); else r.push(["+", B[y++]]);
  }
  while (x < n) r.push(["-", A[x++]]);
  while (y < m) r.push(["+", B[y++]]);
  return r;
}
function diffEl(pairs, max = 60) {
  const keep = pairs.map(() => false);
  pairs.forEach((p, k) => { if (p[0] !== " ") for (let d = -2; d <= 2; d++) if (keep[k + d] === false) keep[k + d] = true; });
  const box = h("div", { class: "diff" }); let shown = 0, gap = false;
  pairs.forEach((p, k) => {
    if (!keep[k]) { gap = true; return; }
    if (shown >= max) return;
    if (gap && shown) box.append(h("div", { class: "dl gap" }, "⋯"));
    gap = false; shown++;
    box.append(h("div", { class: "dl " + (p[0] === "+" ? "add" : p[0] === "-" ? "del" : "ctx") }, h("span", { class: "dsg" }, p[0] === " " ? "" : p[0]), h("span", { class: "tx" }, p[1] || " ")));
  });
  if (pairs.filter((_, k) => keep[k]).length > max) box.append(h("div", { class: "dl gap" }, "… more changes not shown"));
  return box;
}

// ---------- tool blocks ----------
const firstLine = (s) => String(s || "").split("\n").find((x) => x.trim()) || "";
const trunc = (s, n) => (String(s).length > n ? String(s).slice(0, n) + "…" : String(s));
export function toolSummary(name, i = {}) {
  switch (name) {
    case "Bash": return i.description || firstLine(i.command);
    case "Edit": case "MultiEdit": case "Write": case "Read": case "NotebookEdit": return i.file_path || i.notebook_path || "";
    case "Glob": return i.pattern + (i.path ? "  in " + i.path : "");
    case "Grep": return i.pattern + (i.path ? "  in " + i.path : "");
    case "WebFetch": return i.url || "";
    case "WebSearch": return i.query || "";
    case "Task": case "Agent": return i.description || trunc(i.prompt || "", 80);
    case "TodoWrite": return Array.isArray(i.todos) ? `${i.todos.filter((t) => t.status === "completed").length}/${i.todos.length} done` : "";
    default: { const v = Object.values(i).find((x) => typeof x === "string"); return v ? firstLine(v) : (i.path || ""); }
  }
}
const lineCount = (s) => (s ? String(s).split("\n").filter((x) => x.trim()).length : 0);
function outputBox(text, err, max = 1800) {
  const t = String(text || "");
  return h("pre", { class: "tout" + (err ? " bad" : "") }, t.length > max ? t.slice(0, max) + `\n… ${t.length - max} more characters` : t || "(no output)");
}
export function todoList(todos) {
  return h("ul", { class: "todolist" }, (todos || []).map((t) => h("li", { class: "td " + (t.status || "pending") }, h("span", { class: "tbox" }, t.status === "completed" ? "✓" : t.status === "in_progress" ? "▸" : ""), h("span", {}, t.status === "in_progress" && t.activeForm ? t.activeForm : t.content))));
}

export function toolBlock(name, input, hooks = {}) {
  const T = { name, input: input || {}, result: null, err: false, done: false };
  const dot = h("span", { class: "sdot running" });
  const meta = h("span", { class: "tmeta" });
  const sum = h("span", { class: "tsum" }, toolSummary(name, T.input));
  const head = h("button", { class: "thead", type: "button" }, dot, h("span", { class: "tname" }, name), sum, meta);
  const body = h("div", { class: "tbody" }), sub = h("div", { class: "subtasks" });
  const el = h("div", { class: "tool2" + (name === "Task" || name === "Agent" ? " task" : "") }, head, body, sub);
  let open = false;
  const fill = () => {
    if (!open) return;
    const i = T.input, kids = [];
    const out = () => T.result != null && kids.push(outputBox(T.result, T.err));
    if (name === "Bash") { kids.push(h("pre", { class: "tcmd" }, "$ " + (i.command || ""))); out(); }
    else if (name === "Edit") kids.push(diffEl(diffLines(String(i.old_string ?? ""), String(i.new_string ?? ""))), ...(T.err ? [outputBox(T.result, true)] : []));
    else if (name === "MultiEdit") kids.push(...(i.edits || []).map((e) => diffEl(diffLines(String(e.old_string ?? ""), String(e.new_string ?? "")))), ...(T.err ? [outputBox(T.result, true)] : []));
    else if (name === "Write") kids.push(diffEl(diffLines("", String(i.content ?? "")), 40), ...(T.err ? [outputBox(T.result, true)] : []));
    else if (name === "TodoWrite") kids.push(todoList(i.todos));
    else if (name === "Read" || name === "Glob" || name === "Grep") {
      kids.push(h("div", { class: "tpath" }, i.file_path || (i.pattern + (i.path ? "  in " + i.path : ""))));
      if (T.result != null) kids.push(outputBox(String(T.result).split("\n").slice(0, 15).join("\n"), T.err, 1500));
    } else if (name === "Task" || name === "Agent") { if (i.prompt) kids.push(h("div", { class: "tpath" }, trunc(i.prompt, 400))); out(); }
    else { kids.push(h("pre", { class: "tcmd" }, trunc(JSON.stringify(i, null, 2), 800))); out(); }
    body.replaceChildren(...kids);
  };
  head.onclick = () => { open = !open; el.classList.toggle("open", open); fill(); };
  const status = () => { dot.className = "sdot " + (T.err ? "error" : T.done ? "done" : "running"); el.classList.toggle("failed", T.err); };
  T.el = el; T.sub = sub;
  T.setInput = (inp) => { T.input = inp || {}; sum.textContent = toolSummary(name, T.input); if (name === "TodoWrite") hooks.onTodos?.(T.input.todos || []); fill(); };
  T.setResult = (text, err) => {
    T.result = text; T.err = !!err; T.done = true; status();
    if (err) meta.textContent = "error";
    else if (name === "Glob") meta.textContent = `${lineCount(text)} files`;
    else if (name === "Grep") meta.textContent = `${lineCount(text)} lines`;
    else if (name === "Read") meta.textContent = `${lineCount(text)} lines`;
    if (err) { open = true; el.classList.add("open"); }
    fill();
  };
  T.finish = (stopped) => { if (!T.done) { T.done = true; status(); if (stopped) dot.className = "sdot stopped"; } };
  if (name === "TodoWrite") hooks.onTodos?.(T.input.todos || []);
  return T;
}

// ---------- view controller ----------
const fmtMs = (ms) => (ms >= 60000 ? `${Math.floor(ms / 60000)}m ${Math.round((ms % 60000) / 1000)}s` : `${(ms / 1000).toFixed(1)}s`);
const fmtTok = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n));

export function chatView(root, { onTodos } = {}) {
  const cv = { todos: [] };
  const pill = h("button", { class: "newpill", type: "button", style: "display:none" }, "↓ new messages");
  root.append(pill);
  let stick = true;
  const atBottom = () => root.scrollHeight - root.scrollTop - root.clientHeight < 48;
  root.addEventListener("scroll", () => { stick = atBottom(); if (stick) pill.style.display = "none"; });
  const toBottom = () => { root.scrollTop = root.scrollHeight; stick = true; pill.style.display = "none"; };
  pill.onclick = toBottom;
  const settle = () => { if (stick) root.scrollTop = root.scrollHeight; else pill.style.display = ""; };
  cv.scroll = settle; cv.toBottom = toBottom;
  const todoHook = (t) => { cv.todos = t; onTodos?.(t); };
  cv.setTodoHandler = (f) => { onTodos = f; };

  // "Claude is working" line, kept last while a turn runs: what it is doing and how long it has been going.
  const ind = h("div", { class: "working", role: "status" });
  let indTimer = 0, indSince = 0, indLabel = "Starting";
  const drawInd = () => { ind.textContent = `${indLabel}… ${Math.floor((Date.now() - indSince) / 1000)}s`; };
  const setLabel = (t) => { indLabel = t; if (indTimer) drawInd(); };
  const add = (el, parent) => { (parent || root).insertBefore(el, parent ? null : (ind.isConnected ? ind : pill)); settle(); return el; };
  let blocks = new Map(), tools = new Map(), streamed = new Set(), msgId = "", turnText = false, cur = null;
  const parentOf = (ev) => (ev.parent_tool_use_id && tools.get(ev.parent_tool_use_id)?.sub) || null;

  const textBlock = (parent, kind = "ai-msg") => {
    const b = { text: "", el: h("div", { class: kind + " md" }), raf: 0 };
    add(b.el, parent); return b;
  };
  const paint = (b) => { if (b.raf) return; b.raf = requestAnimationFrame(() => { b.raf = 0; renderMd(b.text, b.el); settle(); }); };
  const appendText = (b, s) => { b.text += s; paint(b); };
  const thinkBlock = (parent) => {
    const body = h("div", { class: "thinkbody" });
    const d = h("details", { class: "think" }, h("summary", {}, "Thinking"), body);
    add(d, parent); return { text: "", el: body, think: true, raf: 0 };
  };

  cv.user = (text) => { add(h("div", { class: "me" }, text)); toBottom(); };
  cv.begin = () => {
    blocks = new Map(); streamed = new Set(); turnText = false; cur = null;
    clearInterval(indTimer); indSince = Date.now(); indLabel = "Starting"; drawInd();
    root.insertBefore(ind, pill); indTimer = setInterval(drawInd, 1000); settle();
  };
  cv.note = (text, err) => add(h("div", { class: "note" + (err ? " bad" : "") }, text));
  cv.tool = (name, input, id, parent) => {
    const t = toolBlock(name, input, { onTodos: todoHook });
    if (id) tools.set(id, t);
    add(t.el, parent); return t;
  };

  cv.feed = (ev) => {
    const par = parentOf(ev);
    if (ev.type === "stream_event") {
      const e = ev.event || {};
      if (e.type === "message_start") { msgId = e.message?.id || ""; blocks = new Map(); }
      else if (e.type === "content_block_start") {
        const cb = e.content_block || {};
        if (cb.type === "text") { setLabel("Writing"); blocks.set(e.index, textBlock(par)); }
        else if (cb.type === "thinking") { setLabel("Thinking"); blocks.set(e.index, thinkBlock(par)); }
      } else if (e.type === "content_block_delta") {
        const b = blocks.get(e.index), d = e.delta || {};
        if (b && d.type === "text_delta") { turnText = true; streamed.add(msgId); appendText(b, d.text || ""); }
        else if (b && d.type === "thinking_delta") { streamed.add(msgId); b.text += d.thinking || ""; b.el.textContent = b.text; }
      }
      return;
    }
    if (ev.type === "assistant") {
      const mid = ev.message?.id;
      for (const b of ev.message?.content || []) {
        if (b.type === "text" && b.text && !streamed.has(mid)) { turnText = true; const tb = textBlock(par); tb.text = b.text; renderMd(b.text, tb.el); settle(); }
        else if (b.type === "thinking" && b.thinking && !streamed.has(mid)) { const t = thinkBlock(par); t.el.textContent = b.thinking; }
        else if (b.type === "tool_use") {
          const ex = tools.get(b.id);
          setLabel("Running " + b.name);
          if (ex) ex.setInput(b.input); else cv.tool(b.name, b.input, b.id, par);
        }
      }
    } else if (ev.type === "user") {
      for (const b of Array.isArray(ev.message?.content) ? ev.message.content : []) {
        if (b.type !== "tool_result") continue;
        const txt = typeof b.content === "string" ? b.content : Array.isArray(b.content) ? b.content.map((c) => c.text || "").join("\n") : "";
        tools.get(b.tool_use_id)?.setResult(txt, b.is_error);
      }
    } else if (ev.type === "result") {
      if (ev.is_error && !turnText) cv.note(String(ev.result || "Claude reported an error."), true);
      cv.footer({ ms: ev.duration_ms, cost: ev.total_cost_usd, usage: ev.usage, win: Object.values(ev.modelUsage || {})[0]?.contextWindow });
    } else if (ev.type === "fatal") cv.note(ev.text, true);
    else if (ev.type === "stderr" && /error|login|auth/i.test(ev.text)) cv.note(ev.text.trim(), true);
  };
  cv.footer = ({ ms, cost, usage, tok, win }) => {
    const parts = [];
    if (ms != null) parts.push(fmtMs(ms));
    if (cost != null) parts.push("$" + Number(cost).toFixed(3));
    const n = tok ?? (usage ? (usage.input_tokens || 0) + (usage.cache_read_input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.output_tokens || 0) : 0);
    if (n) parts.push(fmtTok(n) + " tokens" + (win ? ` · ${Math.round((n / win) * 100)}% of ${fmtTok(win)} context` : ""));
    if (parts.length) add(h("div", { class: "turnfoot" }, parts.join("  ·  ")));
  };
  cv.end = (stopped) => {
    clearInterval(indTimer); indTimer = 0; ind.remove();
    for (const t of tools.values()) t.finish(stopped);
    for (const b of blocks.values()) if (b.raf) { cancelAnimationFrame(b.raf); b.raf = 0; if (!b.think) renderMd(b.text, b.el); }
    if (stopped) cv.note("Stopped.");
    settle();
  };
  cv.restore = (msgs) => {
    cv.begin(); tools = new Map(); let lastTodos = null;
    for (const m of msgs) {
      if (m.r === "me") add(h("div", { class: "me" }, m.t));
      else if (m.r === "ai") { const b = textBlock(null); b.text = m.t; renderMd(m.t, b.el); }
      else if (m.r === "tool") {
        const inp = m.i || (m.n === "Bash" ? { command: m.t } : m.n === "Grep" || m.n === "Glob" ? { pattern: m.t } : { file_path: m.t });
        const t = toolBlock(m.n || "Tool", inp, { onTodos: (x) => (lastTodos = x) }); add(t.el);
        if (m.o != null || m.i) t.setResult(m.o ?? "", m.e); else t.finish();
        if (m.e) t.el.classList.remove("open");
      } else if (m.r === "foot") { try { cv.footer(JSON.parse(m.t)); } catch {} }
    }
    todoHook(lastTodos || []);
    root.scrollTop = root.scrollHeight;
  };
  return cv;
}

// ---------- canned stream for visual testing (open #/chat-demo) ----------
export function demoEvents() {
  const md = "## Plan\nI'll add a **dark mode** toggle and fix the `ThemeContext`. Here is the *summary*:\n\n1. Update the provider\n2. Wire the toggle\n   - persist in `localStorage`\n   - respect `prefers-color-scheme`\n3. Add tests\n\n| File | Change | Lines |\n|---|---|---|\n| `theme.ts` | new hook | +24 |\n| `App.tsx` | wrap provider | +3 |\n\n> Note: see [the docs](https://example.com/docs) for details. [bad](javascript:alert(1))\n\n```ts\nexport function useTheme() {\n  const [t, setT] = useState('dark');\n  return { t, setT };\n}\n```\n\n---\nDone with the plan.";
  const a = (content, extra = {}) => ({ type: "assistant", message: { id: "m" + Math.random(), content }, ...extra });
  return [
    { type: "assistant", message: { id: "t1", content: [{ type: "thinking", thinking: "The user wants dark mode. Check existing theme code first." }] } },
    a([{ type: "text", text: md }]),
    a([{ type: "tool_use", id: "b1", name: "Bash", input: { command: "npm test -- --watch=false", description: "Run the test suite" } }]),
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "b1", content: "PASS src/theme.test.ts\n  ✓ toggles (4 ms)\n\nTests: 1 passed, 1 total" }] } },
    a([{ type: "tool_use", id: "e1", name: "Edit", input: { file_path: "src/theme.ts", old_string: "const a = 1;\nconst mode = 'light';\nexport default mode;\nconst z = 3;", new_string: "const a = 1;\nconst mode = getMode();\nexport default mode;\nconst z = 3;\nexport const x = 9;" } }]),
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "e1", content: "ok" }] } },
    a([{ type: "tool_use", id: "g1", name: "Grep", input: { pattern: "useTheme", path: "src" } }]),
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "g1", content: "src/a.ts:3:useTheme\nsrc/b.ts:9:useTheme\nsrc/c.ts:1:useTheme" }] } },
    a([{ type: "tool_use", id: "k1", name: "Task", input: { description: "Explore the repo", prompt: "Find theme files" } }]),
    a([{ type: "tool_use", id: "r1", name: "Read", input: { file_path: "src/theme.ts" } }], { parent_tool_use_id: "k1" }),
    { type: "user", parent_tool_use_id: "k1", message: { content: [{ type: "tool_result", tool_use_id: "r1", content: "line1\nline2\nline3" }] } },
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "k1", content: "Found 3 files." }] } },
    a([{ type: "tool_use", id: "w1", name: "TodoWrite", input: { todos: [{ content: "Update provider", status: "completed", activeForm: "Updating provider" }, { content: "Wire toggle", status: "in_progress", activeForm: "Wiring toggle" }, { content: "Add tests", status: "pending", activeForm: "Adding tests" }] } }]),
    a([{ type: "tool_use", id: "x1", name: "Bash", input: { command: "rm -rf /nope" } }]),
    { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "x1", is_error: true, content: "Permission denied: blocked by the permission mode" }] } },
    a([{ type: "tool_use", id: "p1", name: "Bash", input: { command: "sleep 100" } }]),
    { type: "result", duration_ms: 12400, total_cost_usd: 0.0421, usage: { input_tokens: 3000, cache_read_input_tokens: 9000, output_tokens: 1200 }, modelUsage: { m: { contextWindow: 200000 } } },
  ];
}
