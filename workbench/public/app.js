// Claude Workbench UI. Plain JS, no build step. All text is inserted with textContent (never innerHTML).
import { chatView, renderMd, demoEvents, todoList } from "./chat.js";

const $ = (s, r = document) => r.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "style") el.style.cssText = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
}

const APP_SCOPED = /^\/projects\/[^/?]+\/(preview|diagrams|android)\b/;
async function api(path, opts = {}) {
  if (APP_SCOPED.test(path) && !/[?&]app=/.test(path)) path += (path.includes("?") ? "&" : "?") + "app=" + encodeURIComponent(ui.app || "");
  const res = await fetch("/api" + path, {
    method: opts.method || "GET",
    headers: opts.body ? { "content-type": "application/json" } : undefined,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
let toastTimer;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg; t.style.display = "block";
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.style.display = "none"), 5000);
}
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); } };

const state = { projects: [], templates: [], chats: new Map(), previewTimers: new Map() };
const store = {
  get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} },
};


// ---------- routing + shell ----------
const enc = encodeURIComponent;
const topbar = () => document.createDocumentFragment(); // old per-page top bars are gone; panels carry their own headers
const ui = { project: null, proj: null, app: "", apps: [], tab: "preview", drawer: null, chatId: null, gitTimer: null };
const TABS = [["master", "Master"], ["preview", "Preview"], ["code", "Code"], ["diagrams", "Architecture"], ["design", "Design"], ["db", "Database"], ["links", "Links"]];
const hueOf = (s) => { let x = 0; for (const c of s || "") x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
const dotEl = (name, cls = "") => h("span", { class: "dot " + cls, style: `background:hsl(${hueOf(name)} 55% 38%)` }, (name || "?")[0].toUpperCase());

const route = () => {
  const p = location.hash.replace(/^#\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  if (p[0] === "p" && p[1]) return { project: p[1], view: p[2] || "" };
  if (p[0] === "settings") return { project: null, view: "settings" };
  if (p[0] === "products" || p[0] === "demos") return { project: null, view: p[0] };
  return { project: null, view: "home" };
};
const go = (project, view) => { location.hash = project ? `#/p/${enc(project)}` : view === "settings" ? "#/settings" : "#/"; };

async function refreshProjects() { state.projects = await api("/projects"); }
const isAndroid = () => !!ui.proj && (ui.proj.tags.includes("Android/Gradle") || ui.apps.some((a) => a.kind === "Android/Gradle"));
// The Master tab (plan and run) belongs to the Master part only.
const visibleTabs = () => (ui.apps.find((a) => a.id === ui.app)?.master ? TABS : TABS.filter(([k]) => k !== "master"));

async function render() {
  if (location.hash.startsWith("#/chat-demo")) return chatDemo();
  const r = route();
  stopPolling(); clearInterval(ui.gitTimer);
  try { await refreshProjects(); } catch (e) { toast(e.message); }
  const proj = state.projects.find((p) => p.name === r.project);
  if (r.project && !proj) return go(null, "home");
  ui.project = proj ? proj.name : null; ui.proj = proj || null; ui.drawer = null;
  const main = $("#main");
  main.replaceChildren();
  if (!proj) {
    renderProjectRail(r, null); renderAppRail(null);
    const page = h("div", { class: "panel page" }); main.append(page);
    try { await ({ home: viewHome, settings: viewSettings, products: viewProducts, demos: viewDemos }[r.view] || viewHome)(page); } catch (e) { page.append(h("div", { class: "pad" }, h("p", { class: "err" }, e.message))); }
    return;
  }
  try { ui.apps = await api(`/projects/${enc(proj.name)}/apps`); } catch { ui.apps = []; }
  if (!ui.apps.length) ui.apps = [{ id: "", name: proj.name, kind: proj.stack, root: true }];
  const saved = store.get("app:" + proj.name, "");
  ui.app = ui.apps.some((a) => a.id === saved) ? saved : (ui.apps.find((a) => !a.master) || ui.apps[0]).id;
  const vt = visibleTabs().map(([k]) => k);
  const wanted = vt.includes(r.view) ? r.view : store.get("tab:" + proj.name, "preview");
  ui.tab = vt.includes(wanted) ? wanted : "preview";
  if (ui.tab === "master" && !ui.apps.find((a) => a.id === ui.app)?.master && !vt.includes(r.view)) ui.tab = "preview"; // the master tab belongs to the Master part
  renderProjectRail(r, proj); renderAppRail(proj);
  buildShell(main, proj);
}
window.addEventListener("hashchange", render);

function renderProjectRail(r, proj) {
  const s = $("#sidebar");
  s.classList.toggle("mini", store.get("railMini", "") === "1");
  s.replaceChildren(
    h("div", { class: "rhead" }, h("div", { class: "brand lab" }, "> workbench_"),
      h("button", { class: "iconbtn", title: "Collapse or expand this list", onclick: () => { const m = !s.classList.contains("mini"); s.classList.toggle("mini", m); store.set("railMini", m ? "1" : ""); } }, "☰")),
    h("a", { class: "nav" + (!proj && r.view === "home" ? " on" : ""), href: "#/", title: "All projects" }, h("span", { class: "dot all" }, "◎"), h("span", { class: "lab" }, "All projects")),
    h("button", { class: "nav", title: "New project or open a folder", onclick: guard(openNewOrOpen) }, h("span", { class: "dot plus" }, "+"), h("span", { class: "lab" }, "New / open folder")),
    h("div", { class: "lbl lab" }, "Projects"),
    ...state.projects.map((p) => h("a", { class: "nav proj" + (proj && p.name === proj.name ? " on" : ""), href: `#/p/${enc(p.name)}`, title: p.name + (p.branch ? " · " + p.branch : "") },
      dotEl(p.name), h("span", { class: "lab" }, h("span", { class: "pname" }, p.name), h("small", {}, p.stack)))),
    h("div", { style: "flex:1" }),
    h("a", { class: "nav" + (r.view === "settings" ? " on" : ""), href: "#/settings", title: "Settings" }, h("span", { class: "dot all" }, "⚙"), h("span", { class: "lab" }, "Settings")),
    h("div", { class: "foot lab" }, h("span", { class: "ok" }, "●"), " local · this computer only"));
}
async function openNewOrOpen() {
  if (!state.templates.length) state.templates = await api("/templates");
  const dlg = h("dialog", {}, h("h2", {}, "Add a project"),
    h("div", { class: "row", style: "margin:14px 0" }, h("button", { class: "go", onclick: () => { dlg.close(); openNewDialog(); } }, "+ new project from a template"), h("button", { onclick: () => { dlg.close(); openExistingDialog(); } }, "open a folder I already have")),
    h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { onclick: () => dlg.close() }, "Cancel")));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
function renderAppRail(proj) {
  const s = $("#apprail");
  s.style.display = proj ? "" : "none";
  if (!proj) return s.replaceChildren();
  s.replaceChildren(h("div", { class: "lbl", style: "margin:2px 0 6px;text-align:center" }, "Parts"),
    ...ui.apps.map((a) => h("button", { class: "appchip" + (a.id === ui.app ? " on" : ""), title: `${a.name} · ${a.kind}${a.id ? " · " + a.id : ""}`, onclick: () => selectApp(a.id) },
      h("span", { class: "dot", style: `background:hsl(${hueOf(a.name)} 55% 38%)` }, a.master ? "✦" : (a.name || "?")[0].toUpperCase()), h("small", {}, a.master ? "master" : a.root ? "root" : a.name))),
    h("button", { class: "appchip", title: "Add a part: listing, portfolio entry, demo, design, app, website or your own", onclick: guard(() => openAddPart(proj)) }, h("span", { class: "dot plus" }, "+"), h("small", {}, "add")),
    h("div", { style: "flex:1" }),
    h("button", { class: "appchip", title: "Remove this project and everything linked to it", onclick: guard(() => removeProjectFlow(proj)) }, h("span", { class: "dot", style: "color:var(--red,#e5484d)" }, "🗑"), h("small", {}, "remove")));
}

// ----- parts: add, remove -----
const PART_TYPES = [["listing", "Product Listing"], ["portfolio", "Portfolio Entry"], ["demo", "Demo"], ["design", "Design/Theming"], ["app", "App"], ["website", "Website"], ["custom", "Custom..."]];
const CS_OF = { listing: "product", portfolio: "project", demo: "demo" };
const CS_WORD = { product: "listing", project: "portfolio entry", demo: "demo" };
async function openAddPart(proj) {
  let type = "listing", row = "", cat = null, catErr = "";
  const err = h("p", { class: "err" });
  const title = h("input", { placeholder: "Title" });
  const label = h("input", { placeholder: "What kind of part? (for example Poster)" });
  const link = h("div");
  const draw = () => {
    label.style.display = type === "custom" ? "" : "none";
    const kind = CS_OF[type];
    if (!kind) return link.replaceChildren();
    if (catErr) return link.replaceChildren(h("p", { class: "hint" }, catErr));
    if (!cat) return link.replaceChildren(h("p", { class: "hint" }, "Loading CreatorSphere…"));
    const rows = (kind === "product" ? cat.products : kind === "project" ? cat.projects : cat.demos) || [];
    const taken = new Set(ui.apps.filter((a) => a.item?.cs).map((a) => a.item.cs.id));
    link.replaceChildren(h("label", {}, "CreatorSphere " + CS_WORD[kind],
      h("select", { onchange: (e) => { row = e.target.value; } }, h("option", { value: "" }, "none yet"),
        rows.filter((r) => !taken.has(r.id)).map((r) => h("option", { value: r.id }, r.name || r.title)))));
  };
  const dlg = h("dialog", {}, h("h2", {}, "Add a part"),
    h("label", {}, "Type", h("select", { onchange: (e) => { type = e.target.value; row = ""; draw(); } }, PART_TYPES.map(([k, t]) => h("option", { value: k }, t)))),
    title, label, link, err,
    h("div", { class: "row", style: "justify-content:flex-end;margin-top:14px" }, h("button", { onclick: () => dlg.close() }, "Cancel"),
      h("button", { class: "go", onclick: async () => {
        try {
          const kind = CS_OF[type];
          const body = { type, title: title.value, label: label.value, cs: kind && row ? { kind, id: row } : null };
          if (!body.title.trim() && body.cs) body.title = ((kind === "product" ? cat.products : kind === "project" ? cat.projects : cat.demos).find((r) => r.id === row) || {}).name || "";
          const it = await api(`/projects/${enc(proj.name)}/items`, { method: "POST", body });
          dlg.close(); store.set("app:" + proj.name, it.folder); await render();
        } catch (e) { err.textContent = e.message; }
      } }, "Add")));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); draw(); dlg.showModal();
  api("/creatorsphere").then((s) => (s.connected ? api("/creatorsphere/catalog") : Promise.reject(new Error("Connect CreatorSphere in Settings to link an existing row.")))).then((c) => { cat = c; draw(); }).catch((e) => { catErr = e.message; draw(); });
}
// A big warning, and the exact name has to be typed before the delete button works.
function confirmRemove({ heading, lines, name, button, run }) {
  const err = h("p", { class: "err" });
  const input = h("input", { placeholder: name, autocomplete: "off" });
  const go = h("button", { class: "danger", disabled: true, onclick: async () => {
    go.disabled = true;
    try { await run(); dlg.close(); } catch (e) { err.textContent = e.message; go.disabled = input.value !== name; }
  } }, button);
  input.addEventListener("input", () => { go.disabled = input.value !== name; });
  const dlg = h("dialog", { style: "border:2px solid var(--red,#e5484d);width:min(540px,94vw)" },
    h("h2", { style: "color:var(--red,#e5484d)" }, "⚠ " + heading),
    h("ul", {}, lines.map((l) => h("li", {}, l))),
    h("p", {}, h("b", {}, "This can't be undone."), " Type ", h("b", {}, name), " to confirm."),
    input, err, h("div", { class: "row", style: "justify-content:flex-end;margin-top:14px" }, h("button", { onclick: () => dlg.close() }, "Cancel"), go));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal(); input.focus();
}
const csLine = (it) => !it.cs ? null : it.cs.kind === "demo"
  ? `Ends the CreatorSphere demo "${it.title}": clients lose access.`
  : `Deletes the CreatorSphere ${CS_WORD[it.cs.kind]} "${it.title}" from your shop.`;
function removePart(proj, it) {
  confirmRemove({ heading: `Delete "${it.title}"?`, name: it.title, button: "Delete permanently",
    lines: [csLine(it), `Removes this part from ${proj.name}. The files in ${it.folder} stay on your computer.`].filter(Boolean),
    run: async () => { await api(`/projects/${enc(proj.name)}/items/${it.id}?confirm=1`, { method: "DELETE" }); store.set("app:" + proj.name, ""); await render(); } });
}
async function removeProjectFlow(proj) {
  const items = await api(`/projects/${enc(proj.name)}/items`);
  confirmRemove({ heading: `Delete project "${proj.name}" and everything linked to it?`, name: proj.name, button: "Delete project and its parts",
    lines: [...items.map(csLine).filter(Boolean), `Removes ${items.length} part${items.length === 1 ? "" : "s"} and the project from this list. The project folder stays on your computer.`],
    run: async () => { await api(`/projects/${enc(proj.name)}`, { method: "DELETE" }); go(null, "home"); } });
}
async function linkPart(it) {
  const kind = CS_OF[it.type];
  const s = await api("/creatorsphere").catch(() => ({ connected: false }));
  if (!s.connected) throw new Error("Connect CreatorSphere in Settings first.");
  const cat = await api("/creatorsphere/catalog");
  const taken = new Set(ui.apps.filter((a) => a.item?.cs).map((a) => a.item.cs.id));
  const rows = ((kind === "product" ? cat.products : cat.projects) || []).filter((r) => !taken.has(r.id));
  let pick = rows[0]?.id || "";
  const err = h("p", { class: "err" });
  const dlg = h("dialog", {}, h("h2", {}, `Link to a CreatorSphere ${CS_WORD[kind]}`),
    rows.length ? h("select", { onchange: (e) => { pick = e.target.value; } }, rows.map((r) => h("option", { value: r.id }, r.name || r.title)))
      : h("p", { class: "hint" }, "No unlinked rows. Create a new one below."), err,
    h("div", { class: "row", style: "justify-content:flex-end;margin-top:14px" }, h("button", { onclick: () => dlg.close() }, "Cancel"),
      h("button", { title: "Fill in the basic details; it is linked to this part when saved", onclick: () => { dlg.close(); openItemEditor(kind, null, cat, async (r) => { await api(`/projects/${enc(ui.proj.name)}/items/${it.id}`, { method: "PATCH", body: { cs: { kind, id: r.id } } }); }); } }, "create a new one…"),
      h("button", { class: "go", disabled: !rows.length, onclick: async () => {
        try { await api(`/projects/${enc(ui.proj.name)}/items/${it.id}`, { method: "PATCH", body: { cs: { kind, id: pick } } }); dlg.close(); await render(); } catch (e) { err.textContent = e.message; }
      } }, "Link")));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
function fillChat(text) {
  const box = $(".composer textarea") || $("textarea");
  if (!box) return toast("Open a chat first.");
  box.value = text; box.focus();
}
// Demo part: a wireframe made with Claude, published as a client demo, alone or tied to a portfolio entry.
function demoButtons(it) {
  const base = `/projects/${enc(ui.proj.name)}/items/${it.id}`;
  const entries = ui.apps.filter((a) => a.item?.type === "portfolio" && a.item.cs);
  let pick = it.cs ? "__keep" : "";
  const sel = h("select", { title: "Tie this demo to a portfolio entry, or leave it standalone", onchange: (e) => { pick = e.target.value; } },
    it.cs ? h("option", { value: "__keep" }, "keep its link") : null, h("option", { value: "" }, "standalone"),
    entries.map((a) => h("option", { value: a.item.cs.id }, a.item.title)));
  return [sel,
    h("button", { title: "Puts a short prompt in the chat box; you press send", onclick: () => fillChat(`Make a single-file wireframe mock-up for the demo "${it.title}" in ${it.folder}/index.html: HTML, CSS and JS inline, no external files, simple boxes and labels.`) }, "Design with Claude"),
    h("button", { class: "go", onclick: guard(async () => {
      const r = await api(base + "/publish", { method: "POST", body: pick === "__keep" ? {} : { project_id: pick || null } });
      toast("Demo published. Share it from CreatorSphere." + (r.warnings?.length ? " " + r.warnings.join(" ") : "")); await render();
    }) }, "Publish demo")];
}
function designButtons(it) {
  return [h("button", { title: "Puts a short prompt in the chat box; you press send", onclick: () => fillChat(`Create the design assets for "${it.title}" in ${it.folder}: images as SVG or HTML, plus a short note of the colours and fonts used.`) }, "Design with Claude"),
    h("button", { onclick: () => openTab("design") }, "Open Design tab")];
}
// Page actions for a listing or portfolio part. Nothing here starts Claude: the button only fills the chat box.
function pageButtons(it) {
  const base = `/projects/${enc(ui.proj.name)}/items/${it.id}`;
  const what = it.type === "listing" ? "product" : "portfolio";
  const draft = () => fillChat(`Design the custom ${what} page for "${it.title}" in ${it.folder}/index.html. Write the finished page to that file on disk (do not publish an artifact). Follow CONTRACT.md and use ${it.type === "listing" ? "LISTING.md" : "PORTFOLIO.md"} for the details; both are in this folder. The existing images come from CreatorSphere at runtime (see those files); do not download them. Use what the app in this project shows.`);
  const publish = guard(async () => {
    const r = await api(base + "/publish", { method: "POST" });
    toast("Published." + (r.warnings?.length ? " " + r.warnings.join(" ") : ""));
  });
  const revert = guard(async () => { if (confirm("Show the default page instead? Your index.html stays.")) { await api(base + "/revert", { method: "POST" }); toast("Back to the default page."); } });
  return [
    h("button", { title: "Puts a short prompt in the chat box; you press send", onclick: draft }, "Design with Claude"),
    it.cs ? h("button", { class: "go", onclick: publish }, "Publish custom page") : h("button", { class: "go", title: "Pick the CreatorSphere row this page will replace", onclick: guard(() => linkPart(it)) }, "Link to CreatorSphere"),
    it.cs && h("button", { onclick: revert }, "Default page"),
  ];
}
function itemBar() {
  const a = ui.apps.find((x) => x.id === ui.app), it = a?.item;
  if (!it) return null;
  return h("div", { class: "row itembar", style: "padding:8px 12px;border-bottom:1px solid var(--line);align-items:center" },
    h("b", {}, a.kind), h("span", { class: "hint" }, it.title + (it.cs ? ` · linked to the CreatorSphere ${CS_WORD[it.cs.kind]}` : CS_OF[it.type] ? " · not linked yet" : "")),
    h("span", { class: "grow" }),
    it.type === "listing" || it.type === "portfolio" ? pageButtons(it) : it.type === "demo" ? demoButtons(it) : it.type === "design" ? designButtons(it) : null,
    h("button", { class: "danger", onclick: () => removePart(ui.proj, it) }, "Remove…"));
}
function selectApp(id) {
  if (id === ui.app && $(".cols")) return;
  stopPolling(); clearInterval(ui.gitTimer);
  ui.app = id; ui.drawer = null; store.set("app:" + ui.project, id);
  if (ui.apps.find((a) => a.id === id)?.master) { ui.tab = "master"; store.set("tab:" + ui.project, "master"); } // the master chat comes with the plan and run view
  else if (ui.tab === "master") { ui.tab = "preview"; store.set("tab:" + ui.project, "preview"); }
  renderAppRail(ui.proj); buildShell($("#main"), ui.proj);
}

// Drag the bar between the chat and the workspace to change their widths (arrows work too; double-click resets).
function resizer(chat) {
  const set = (w) => {
    const max = (chat.parentElement?.clientWidth || 1400) - 360, v = Math.round(Math.max(280, Math.min(max, w)));
    chat.style.flex = `0 0 ${v}px`; chat.style.minWidth = "280px"; store.set("chatW", String(v)); return v;
  };
  const bar = h("div", { class: "gutter", role: "separator", "aria-orientation": "vertical", tabindex: "0", title: "Drag to resize · double-click to reset" });
  bar.addEventListener("pointerdown", (e) => {
    bar.setPointerCapture(e.pointerId); bar.classList.add("drag");
    const left = chat.getBoundingClientRect().left;
    const move = (ev) => set(ev.clientX - left);
    const up = () => { bar.classList.remove("drag"); bar.removeEventListener("pointermove", move); bar.removeEventListener("pointerup", up); };
    bar.addEventListener("pointermove", move); bar.addEventListener("pointerup", up);
  });
  bar.addEventListener("dblclick", () => { chat.style.flex = ""; chat.style.minWidth = ""; store.set("chatW", ""); });
  bar.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); set(chat.getBoundingClientRect().width + (e.key === "ArrowRight" ? 24 : -24)); } });
  return bar;
}
function buildShell(main, proj) {
  main.replaceChildren();
  const chatcol = h("section", { class: "panel chatcol" }), workcol = h("section", { class: "panel workcol" });
  ui.drawerEl = h("aside", { class: "panel drawer", hidden: true });
  const cols = h("div", { class: "cols" }, chatcol, resizer(chatcol), workcol, ui.drawerEl);
  main.append(cols);
  const w = Number(store.get("chatW", "")); if (w) chatcol.style.cssText += `flex:0 0 ${w}px;min-width:280px`;
  buildChatCol(chatcol, proj);
  buildWorkCol(workcol, proj);
}

// ----- drawer (git review / agents) -----
function openDrawer(kind) { ui.drawer = kind; renderDrawer(); }
function closeDrawer() { ui.drawer = null; renderDrawer(); gitBarRefresh(); }
async function renderDrawer() {
  const d = ui.drawerEl; if (!d) return;
  d.hidden = !ui.drawer;
  if (!ui.drawer) { d.replaceChildren(); return; }
  const kind = ui.drawer, proj = ui.proj;
  const body = h("div", { class: "dbody" });
  d.replaceChildren(h("div", { class: "dhead" }, h("b", {}, kind === "git" ? "Review & commit" : "Agents and skills"), h("button", { style: "margin-left:auto", onclick: closeDrawer }, "✕ close")), body);
  try { await (kind === "git" ? viewGit : viewAgents)(body, proj); } catch (e) { body.append(h("p", { class: "err pad" }, e.message)); }
}
// Called by the git and agents screens after they change something.
async function refreshPanels() { await Promise.all([renderDrawer(), gitBarRefresh(), loadAgents()]); }

// ----- right column: tabs -----
const tabLink = (label, tab, cls = "btn") => h("a", { class: cls, href: "#", onclick: (e) => { e.preventDefault(); openTab(tab); } }, label);
const TAB_VIEWS = { master: (b, p) => viewMaster(b, p), preview: (b, p) => b.append(previewSwitch(p)), code: (b, p) => viewCode(b, p), diagrams: (b, p) => viewDiagrams(b, p), design: (b, p) => viewDesign(b, p), db: (b, p) => viewDb(b, p), links: (b, p) => viewLinks(b, p) };
function buildWorkCol(col, proj) {
  ui.tabsEl = h("div", { class: "tabs wtabs" });
  ui.workBody = h("div", { class: "wbody" });
  col.append(...[itemBar(), ui.tabsEl, ui.workBody].filter(Boolean));
  drawTabs(); showTab();
}
const drawTabs = () => ui.tabsEl.replaceChildren(...visibleTabs().map(([k, t]) => h("button", { class: "tab" + (k === ui.tab ? " on" : ""), onclick: () => openTab(k) }, t)));
function openTab(t) { ui.tab = t; store.set("tab:" + ui.project, t); drawTabs(); return showTab(); }
async function showTab() {
  stopPolling();
  const body = ui.workBody, tab = ui.tab;
  body.replaceChildren();
  try { await TAB_VIEWS[tab](body, ui.proj); } catch (e) { body.append(h("div", { class: "pad" }, h("p", { class: "err" }, e.message))); }
}

// ----- middle column: git bar + chats -----
async function gitBarRefresh() {
  const bar = ui.gitBar; if (!bar || !ui.proj || !bar.isConnected) return;
  let st;
  try { st = await api(`/projects/${enc(ui.project)}/git/status`); } catch { return; }
  const base = `/projects/${enc(ui.project)}/git`;
  const act = (name, label) => async (e) => {
    const b = e.currentTarget; b.disabled = true; const old = b.textContent; b.textContent = label + "…";
    try { const r = await api(`${base}/${name}`, { method: "POST", body: {} }); toast((r.ok ? "" : "Problem: ") + (r.output || label + " done").slice(0, 600)); } catch (er) { toast(er.message); }
    await gitBarRefresh(); if (ui.drawer === "git") renderDrawer(); b.textContent = old;
  };
  if (!st.repo) { bar.replaceChildren(h("div", { class: "hint" }, "Not a git repository yet. Ask Claude: “git init and make a first commit”.")); return; }
  const files = new Set([...st.staged, ...st.unstaged].map((f) => f.file)), n = files.size;
  bar.replaceChildren(
    h("div", { class: "row gitrow" }, h("span", { class: "mono ok", title: "current branch" }, "⎇ " + st.branch),
      h("span", { class: "hint mono" }, st.remote ? `↑${st.ahead} ↓${st.behind}` : "no remote"),
      h("div", { class: "row", style: "margin-left:auto;gap:4px" },
        h("button", { class: "sm", title: "git fetch --all --prune", onclick: act("fetch", "Fetch") }, "Fetch"),
        h("button", { class: "sm" + (st.behind ? " go" : ""), onclick: act("pull", "Pull") }, st.behind ? `Pull ↓${st.behind}` : "Pull"),
        h("button", { class: "sm" + (st.ahead ? " go" : ""), disabled: !st.ahead && !!st.remote, title: st.remote ? "" : "No remote yet: open Review & commit to create a private GitHub repo", onclick: st.remote ? act("push", "Push") : () => openDrawer("git") }, st.remote ? (st.ahead ? `Push ↑${st.ahead}` : "Push") : "Set up remote"))),
    h("button", { class: "changes" + (n ? " has" : ""), onclick: () => openDrawer("git") },
      h("span", {}, n ? `● ${n} uncommitted change${n > 1 ? "s" : ""}` : "✓ nothing to commit"), h("span", { class: "hint" }, st.conflicts.length ? "merge conflict · resolve" : n ? `${st.staged.length} staged · review & commit →` : "open git"),
      ));
}

async function loadAgents() {
  const sel = ui.agentSel; if (!sel || !ui.proj) return;
  const list = await api(`/projects/${enc(ui.project)}/agents`).catch(() => []);
  const cur = sel.value;
  sel.replaceChildren(h("option", { value: "" }, "Claude (default)"), ...list.map((a) => h("option", { value: a.name }, a.name)));
  sel.value = list.some((a) => a.name === cur) ? cur : "";
}

function buildChatCol(col, proj) {
  const app = ui.apps.find((a) => a.id === ui.app);
  ui.gitBar = h("div", { class: "gitbar" }, h("div", { class: "hint" }, "Checking git…"));
  const ckey = `chat:${proj.name}:${ui.app}`;
  const cs = { id: store.get(ckey, "") || null, msgs: null, list: [] };
  ui.chatId = cs.id;
  const slot = h("div", { class: "msgslot" });
  const sel = h("select", { class: "chatsel", title: "Chats in this app" });
  const prompt = h("textarea", { rows: 2, placeholder: "Ask Claude to build, fix or explain…" });
  const pick = (key, def, title, opts) => { const el = h("select", { class: "opt", title }, opts.map(([v, t]) => h("option", { value: v }, t))); el.value = store.get(key, def); if (el.value !== store.get(key, def)) el.value = def; el.onchange = () => store.set(key, el.value); return el; };
  const mode = pick("mode", "acceptEdits", "Plan: changes nothing. Ask: edits are blocked. Build: auto-approves edits. Auto: Claude approves safe actions", [["plan", "Plan"], ["manual", "Ask (edits blocked)"], ["acceptEdits", "Build"], ["auto", "Auto"]]);
  const model = pick("model", "", "Which Claude model answers", [["", "Default"], ["claude-fable-5-1", "Fable 5.1"], ["claude-opus-5-5", "Opus 5.5"], ["claude-sonnet-5-5", "Sonnet 5.5"], ["claude-haiku-5-5", "Haiku 5.5 (fastest)"]]);
  const effort = pick("effort", "", "How hard Claude thinks. Higher is slower and uses more of your plan", [["", "Default effort"], ["low", "Low effort"], ["medium", "Medium effort"], ["high", "High effort"], ["xhigh", "Extra high effort"], ["max", "Max effort"]]);
  const turns = pick("maxTurns", "", "Stop after this many steps", [["", "No step limit"], ["10", "10 steps"], ["25", "25 steps"], ["50", "50 steps"]]);
  const agent = h("select", { style: "width:auto", title: "Subagent to use" }, h("option", { value: "" }, "Claude (default)"));
  ui.agentSel = agent;
  const send = h("button", { class: "go send", title: "Send (Enter)" }, "Send");
  const pop = h("div", { class: "pop", style: "display:none" });

  const todoCard = h("div", { class: "todocard", style: "display:none" });
  let todoCollapsed = false;
  const renderTodos = (items) => {
    if (!items || !items.length) { todoCard.style.display = "none"; return; }
    const done = items.filter((t) => t.status === "completed").length;
    const head = h("button", { class: "todohead", type: "button" }, h("b", {}, "Todos"), h("span", { class: "hint mono" }, `${done}/${items.length}`), h("span", { class: "hint", style: "margin-left:auto" }, todoCollapsed ? "show" : "hide"));
    head.onclick = () => { todoCollapsed = !todoCollapsed; renderTodos(items); };
    todoCard.replaceChildren(head, ...(todoCollapsed ? [] : [todoList(items)])); todoCard.style.display = "";
  };
  const viewOf = (el) => el._cv || (el._cv = chatView(el, { onTodos: (t) => { if (cs.msgs === el) renderTodos(t); } }));
  const emptyChat = () => { const el = h("div", { class: "msgs" }, overviewCard(proj, prompt)); viewOf(el); return el; };
  const show = (el) => { cs.msgs = el; slot.replaceChildren(el); renderTodos(viewOf(el).todos); el.scrollTop = el.scrollHeight; };
  const loadList = async () => {
    cs.list = await api(`/projects/${enc(proj.name)}/chats?app=${enc(ui.app)}`).catch(() => []);
    sel.replaceChildren(h("option", { value: "" }, "＋ new chat (not saved until you send)"), ...cs.list.map((c) => h("option", { value: c.id }, c.title)));
    sel.value = cs.list.some((c) => c.id === cs.id) ? cs.id : "";
  };
  const openChat = guard(async (id) => {
    cs.id = id || null; ui.chatId = cs.id; store.set(ckey, cs.id || "");
    if (!id) return show(emptyChat());
    let el = state.chats.get(id);
    if (!el) {
      const d = await api(`/projects/${enc(proj.name)}/chats/${id}`);
      el = h("div", { class: "msgs" });
      if (d.messages.length) viewOf(el).restore(d.messages); else el.prepend(h("div", { class: "hint" }, "No saved messages for this chat."));
      state.chats.set(id, el);
    }
    show(el);
  });
  sel.onchange = () => openChat(sel.value);

  // ----- stop, history recall, mode cycling -----
  let abort = null, lastPrompt = store.get("last:" + proj.name, "");
  const setRunning = (on) => { send.textContent = on ? "Stop" : "Send"; send.classList.toggle("stop", on); send.title = on ? "Stop (Esc)" : "Send (Enter)"; };
  const stop = () => abort?.abort();
  const markMode = () => { mode.dataset.m = mode.value; };
  mode.addEventListener("change", markMode); markMode();
  const setMode = (v, label) => { mode.value = v; mode.dispatchEvent(new Event("change")); toast("Mode: " + label); };
  const cycleMode = () => { const order = ["plan", "acceptEdits", "auto"], n = order[(order.indexOf(mode.value) + 1) % 3]; setMode(n, mode.selectedOptions[0] ? mode.options[[...mode.options].findIndex((o) => o.value === n)].text : n); };
  const pickOpt = (selEl, arg, label) => {
    const opts = [...selEl.options];
    if (!arg) return toast(`${label}: ${selEl.selectedOptions[0].text}. Options: ${opts.map((o) => o.text).join(", ")}`);
    const a = arg.toLowerCase(), o = opts.find((x) => x.value.toLowerCase() === a) || opts.find((x) => x.text.toLowerCase().includes(a) || x.value.toLowerCase().includes(a));
    if (!o) return toast(`No ${label.toLowerCase()} matching “${arg}”`);
    selEl.value = o.value; selEl.dispatchEvent(new Event("change")); toast(`${label}: ${o.text}`);
  };

  const submit = guard(async () => {
    let text = prompt.value.trim();
    if ((!text && !attach.length) || abort || !cs.msgs) return;
    if (attach.some((a) => !a.path)) return toast("Wait for the files to finish uploading.");
    if (text.startsWith("/") && !attach.length && runSlash(text)) { prompt.value = ""; prompt.style.height = "auto"; hidePop(); return; }
    abort = new AbortController(); setRunning(true); hidePop();
    try {
      if (!cs.id) {
        const c = await api(`/projects/${enc(proj.name)}/chats`, { method: "POST", body: { app: ui.app } });
        cs.id = c.id; ui.chatId = c.id; store.set(ckey, c.id); state.chats.set(c.id, cs.msgs);
      }
      prompt.value = ""; prompt.style.height = "auto"; lastPrompt = text; store.set("last:" + proj.name, text);
      const chat = cs.msgs, cv = viewOf(chat);
      chat.querySelector(".empty")?.remove();
      const files = attach.splice(0); drawAttach();
      const shown = files.length ? (text ? text + "\n" : "") + files.map((a) => "📎 " + a.name).join("\n") : text;
      const sent = files.length ? (text || "Please look at the attached files.") + "\n\nAttached files (read them with your Read tool; they are stored outside the project folder):\n" + files.map((a) => "- " + a.path).join("\n") : text;
      cv.user(shown); cv.begin();
      let stopped = false;
      try {
        await streamChat(proj.name, sent, {
          mode: mode.value, agent: agent.value, chatId: cs.id, model: model.value, job: takeJob(text, proj.name), effort: effort.value, maxTurns: turns.value ? Number(turns.value) : undefined, signal: abort.signal,
          onEvent: (ev) => {
            cv.feed(ev);
            const den = ev.type === "result" && ev.permission_denials || [];
            if (den.length) {
              const names = [...new Set(den.map((d) => d.tool_name))];
              cv.note(names.includes("Artifact") ? "Claude tried a claude.ai artifact action that needs your approval (such as deleting one), which this chat can't ask for."
                : `${names.join(", ")} needs approval, which this chat can't ask for. Build mode only auto-approves file edits; ${mode.value === "acceptEdits" ? "try Auto mode (Shift+Tab) or run that step yourself." : "switch to Build (Shift+Tab) for edits."}`);
            }
          },
        });
      } catch (e) { if (e.name === "AbortError") stopped = true; else { cv.end(false); throw e; } }
      cv.end(stopped);
    } finally { abort = null; setRunning(false); }
    loadList(); gitBarRefresh(); if (ui.drawer === "git") renderDrawer();
  });
  send.onclick = () => (abort ? stop() : submit());
  const onEsc = (e) => { if (!col.isConnected) return document.removeEventListener("keydown", onEsc); if (e.key === "Escape" && abort && !popItems.length) stop(); };
  document.addEventListener("keydown", onEsc);

  const rename = guard(async () => {
    const c = cs.list.find((x) => x.id === cs.id); if (!c) return toast("Send a message first, then you can rename it.");
    const t = window.prompt("Rename chat", c.title); if (!t || !t.trim()) return;
    await api(`/projects/${enc(proj.name)}/chats/${c.id}`, { method: "PUT", body: { title: t.trim() } }); await loadList();
  });
  const del = guard(async () => {
    const c = cs.list.find((x) => x.id === cs.id); if (!c) return;
    if (!confirm(`Delete chat “${c.title}”?`)) return;
    await api(`/projects/${enc(proj.name)}/chats/${c.id}`, { method: "DELETE" }); state.chats.delete(c.id);
    await openChat(null); await loadList();
  });
  const history = guard(async () => {
    const all = await api(`/projects/${enc(proj.name)}/chats`);
    const dlg = h("dialog", {}, h("h2", {}, "Chat history"), h("p", { class: "hint" }, "All chats for this project, newest first."),
      h("div", { class: "histlist" }, all.length ? all.map((c) => h("button", { class: "hist", onclick: () => {
        dlg.close(); store.set(`chat:${proj.name}:${c.app}`, c.id);
        if (c.app !== ui.app) selectApp(c.app); else { openChat(c.id); loadList(); }
      } }, h("b", {}, c.title), h("span", { class: "hint mono" }, new Date(c.updated).toLocaleString() + (c.app ? " · " + c.app : "")))) : h("p", { class: "hint" }, "No chats yet.")),
      h("div", { class: "row", style: "justify-content:flex-end;margin-top:10px" }, h("button", { onclick: () => dlg.close() }, "Close")));
    dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
  });

  const help = () => {
    const rows = [["Enter", "send"], ["Shift+Enter", "new line"], ["Esc", "stop a running reply"], ["Shift+Tab", "cycle Plan → Build → Auto"], ["Up (empty box)", "recall your last prompt"], ["/", "commands"], ["@", "mention a project file"], ...SLASH.map((c) => ["/" + c[0], c[1]])];
    const dlg = h("dialog", {}, h("h2", {}, "Chat shortcuts"), h("div", { class: "helplist" }, rows.map((r) => h("div", { class: "row" }, h("code", {}, r[0]), h("span", { class: "hint" }, r[1])))),
      h("div", { class: "row", style: "justify-content:flex-end;margin-top:10px" }, h("button", { onclick: () => dlg.close() }, "Close")));
    dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
  };
  const SLASH = [
    ["clear", "Start a new chat", () => { openChat(null); sel.value = ""; }],
    ["model", "Switch model, e.g. /model opus", (a) => pickOpt(model, a, "Model"), true],
    ["effort", "Set effort, e.g. /effort high", (a) => pickOpt(effort, a, "Effort"), true],
    ["plan", "Plan mode: Claude changes nothing", () => setMode("plan", "Plan")],
    ["build", "Build mode: auto-approve edits", () => setMode("acceptEdits", "Build")],
    ["auto", "Auto mode: Claude approves safe actions", () => setMode("auto", "Auto")],
    ["agents", "Open agents and skills", () => openDrawer("agents")],
    ["history", "Browse past chats", () => history()],
    ["rename", "Rename this chat", () => rename()],
    ["help", "Show shortcuts", help],
  ];
  function runSlash(text) {
    const m = /^\/(\w+)\s*(.*)$/.exec(text), c = m && SLASH.find((x) => x[0] === m[1]);
    if (!c) return false;
    c[2](m[2].trim()); return true;
  }
  // ----- popup for "/" commands and "@" files -----
  let popItems = [], popIdx = 0, popSeq = 0;
  const dirCache = new Map();
  const hidePop = () => { popItems = []; pop.style.display = "none"; };
  const drawPop = () => {
    if (!popItems.length) return hidePop();
    pop.replaceChildren(...popItems.map((it, k) => { const b = h("button", { type: "button", class: "popitem" + (k === popIdx ? " on" : "") }, h("span", { class: "pl mono" }, it.label), h("span", { class: "hint" }, it.hint || "")); b.onmousedown = (e) => { e.preventDefault(); popIdx = k; popPick(); }; return b; }));
    pop.style.display = ""; pop.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  };
  const setPrompt = (v, caret = v.length) => { prompt.value = v; prompt.setSelectionRange(caret, caret); prompt.dispatchEvent(new Event("input")); };
  const popPick = (viaTab) => {
    const it = popItems[popIdx]; if (!it) return;
    if (it.cmd) { const c = SLASH.find((x) => x[0] === it.cmd); if (viaTab || c[3]) setPrompt("/" + it.cmd + " "); else { setPrompt(""); hidePop(); c[2](""); } return; }
    const v = prompt.value, caret = prompt.selectionStart, start = caret - it.q.length - 1;
    const ins = "@" + it.path + (it.dir ? "/" : " ");
    setPrompt(v.slice(0, start) + ins + v.slice(caret), start + ins.length);
  };
  const updatePop = async () => {
    const v = prompt.value, caret = prompt.selectionStart ?? v.length, my = ++popSeq;
    let m = /^\/(\w*)$/.exec(v);
    if (m) { popItems = SLASH.filter((c) => c[0].startsWith(m[1].toLowerCase())).map((c) => ({ label: "/" + c[0], hint: c[1], cmd: c[0] })); popIdx = 0; return drawPop(); }
    m = /(^|\s)@([^\s@]*)$/.exec(v.slice(0, caret));
    if (!m) return hidePop();
    const q = m[2], cut = q.lastIndexOf("/"), dir = cut >= 0 ? q.slice(0, cut) : "", f = (cut >= 0 ? q.slice(cut + 1) : q).toLowerCase();
    let ent = dirCache.get(dir);
    if (!ent || Date.now() - ent.t > 15000) {
      try { const d = await api(`/projects/${enc(proj.name)}/files/list?app=${enc(ui.app)}&path=${enc(dir)}`); ent = { t: Date.now(), entries: d.entries }; dirCache.set(dir, ent); } catch { return hidePop(); }
    }
    if (my !== popSeq) return;
    const es = ent.entries.filter((e) => e.name.toLowerCase().startsWith(f)).concat(f ? ent.entries.filter((e) => !e.name.toLowerCase().startsWith(f) && e.name.toLowerCase().includes(f)) : []).slice(0, 8);
    popItems = es.map((e) => ({ label: (dir ? dir + "/" : "") + e.name + (e.dir ? "/" : ""), hint: e.dir ? "folder" : "", path: (dir ? dir + "/" : "") + e.name, dir: e.dir, q })); popIdx = 0; drawPop();
  };
  prompt.addEventListener("input", () => { prompt.style.height = "auto"; prompt.style.height = Math.min(prompt.scrollHeight, 180) + "px"; updatePop(); });
  prompt.addEventListener("blur", () => setTimeout(hidePop, 120));
  prompt.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (popItems.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); popIdx = (popIdx + (e.key === "ArrowDown" ? 1 : popItems.length - 1)) % popItems.length; return drawPop(); }
      if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) { e.preventDefault(); return popPick(e.key === "Tab"); }
      if (e.key === "Escape") { e.preventDefault(); return hidePop(); }
    }
    if (e.key === "Escape" && abort) { e.preventDefault(); return stop(); }
    if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); return cycleMode(); }
    if (e.key === "ArrowUp" && !prompt.value && lastPrompt) { e.preventDefault(); setPrompt(lastPrompt); return; }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); }
  });

  // Attachments: any file type, by button, paste or drop. Each is uploaded at once and its path goes into the prompt.
  const attach = [];
  const attachBar = h("div", { class: "row attach", style: "flex-wrap:wrap;gap:6px" });
  const drawAttach = () => attachBar.replaceChildren(...attach.map((a) => h("span", { class: "achip", title: a.path || "uploading…" },
    a.thumb ? h("img", { src: a.thumb, alt: "" }) : "📎", a.name, h("small", { class: "hint" }, a.path ? fmtBytes(a.size) : "uploading…"),
    h("button", { type: "button", class: "sm", title: "Remove", onclick: () => { attach.splice(attach.indexOf(a), 1); drawAttach(); } }, "×"))));
  const addFiles = (files) => {
    for (const f of files) {
      const name = /^image\.(png|jpe?g|gif|webp)$/i.test(f.name) ? `pasted-${Date.now()}.${f.name.split(".").pop()}` : f.name || "file";
      const a = { name, size: f.size, path: "", thumb: f.type.startsWith("image/") ? URL.createObjectURL(f) : "" };
      attach.push(a); drawAttach();
      fetch(`/api/projects/${enc(proj.name)}/uploads?name=${enc(name)}`, { method: "POST", body: f })
        .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || r.statusText); a.path = d.path; })
        .catch((e) => { attach.splice(attach.indexOf(a), 1); toast(`${name}: ${e.message}`); })
        .finally(drawAttach);
    }
  };
  const fileIn = h("input", { type: "file", multiple: true, style: "display:none", onchange: (e) => { addFiles([...e.target.files]); e.target.value = ""; } });
  prompt.addEventListener("paste", (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } });
  col.addEventListener("dragover", (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); });
  col.addEventListener("drop", (e) => { if (e.dataTransfer?.files?.length) { e.preventDefault(); addFiles([...e.dataTransfer.files]); } });
  col.append(
    h("div", { class: "chead" }, h("div", { class: "ctitle" }, h("b", {}, proj.name), app && !app.root && h("span", { class: "chip" }, app.name), h("span", { class: "hint mono", style: "margin-left:auto" }, proj.stack)), ui.gitBar),
    h("div", { class: "row chatbar" }, sel, h("button", { class: "sm icon", title: "Start a new chat", onclick: () => { openChat(null); sel.value = ""; } }, "+"),
      (() => { const m = h("details", { class: "menu" }, h("summary", { class: "sm", title: "Chat actions" }, "⋯"),
        h("div", { class: "menupop" }, h("button", { onclick: () => { m.removeAttribute("open"); history(); } }, "History"), h("button", { onclick: () => { m.removeAttribute("open"); rename(); } }, "Rename chat"), h("button", { class: "danger", onclick: () => { m.removeAttribute("open"); del(); } }, "Delete chat"))); return m; })()),
    slot, todoCard,
    h("div", { class: "composer" }, pop, attachBar, prompt, fileIn,
      h("div", { class: "row opts adv", id: "advopts" }, effort, turns, agent, h("button", { class: "sm", title: "Create an agent or skill for this project", onclick: () => openDrawer("agents") }, "+ agent")),
      h("div", { class: "row opts" }, mode, model,
        h("button", { class: "sm icon", title: "More options: effort, step limit, agents", onclick: () => $("#advopts")?.classList.toggle("on") }, "⚙"),
        h("button", { class: "sm icon", title: "Attach files or images (you can also paste or drop them here)", onclick: () => fileIn.click() }, "📎"), send)));

  // initial content
  (async () => {
    await loadList();
    if (cs.id && !cs.list.some((c) => c.id === cs.id)) { cs.id = null; ui.chatId = null; store.set(ckey, ""); }
    await openChat(cs.id);
    if (!col.isConnected) return; // the user already moved to another project or app
    loadAgents(); gitBarRefresh();
    clearInterval(ui.gitTimer); ui.gitTimer = setInterval(gitBarRefresh, 20000);
  })();
}

// Small project panel shown as the empty state of a new chat (replaces the old Overview page).
function overviewCard(proj, prompt) {
  const box = h("div", { class: "empty" });
  const out = h("div", { class: "ai-msg" }), status = h("div", { class: "hint mono" });
  const ask = guard(async (text, mode, label) => {
    status.textContent = label + "…"; out.textContent = "";
    await streamChat(proj.name, text, { mode, job: "build", session: false, onText: (t) => (out.textContent += t) });
    status.textContent = ""; if (mode !== "plan") fill();
  });
  const fill = async () => {
    let o;
    try { o = await api(`/projects/${enc(proj.name)}/overview`); } catch (e) { box.replaceChildren(h("p", { class: "err" }, e.message)); return; }
    const sg = ["Explain this project", "Fix the failing build", "Add a new screen", "Write tests"].map((t) => h("button", { class: "sg", onclick: () => { prompt.value = t; prompt.focus(); } }, t));
    box.replaceChildren(
      h("div", { class: "card", style: "display:flex;flex-direction:column;gap:8px" },
        h("div", { class: "row" }, h("b", {}, proj.name), (o.stack.tags.length ? o.stack.tags : ["Unknown stack"]).map((t) => h("span", { class: "chip" }, t))),
        h("div", { class: "hint mono" }, `${o.files}${o.files >= 5000 ? "+" : ""} files · ${o.branches} branches · last commit ${o.lastCommit || "n/a"} · agents ${o.agents} · skills ${o.skills}`),
        h("div", { class: "hint mono" }, `Preview: ${o.preview.kind === "android" ? "Android emulator" : o.preview.command || o.preview.kind}`),
        h("div", { class: "row" }, h("button", { class: "ai sm", onclick: () => ask("Read-only analysis. Summarise this project: what it does, the architecture, key modules, how to run and test it, and any risks or technical debt. Be concise and concrete. Do not modify anything.", "plan", "Analysing") }, "✦ analyse this project"),
          !o.claudeMd && h("button", { class: "go sm", onclick: () => ask("Analyse this project and create a concise CLAUDE.md at the project root containing: purpose, tech stack, folder structure, how to run/test/build, and coding conventions you can observe. Only create that one file.", "acceptEdits", "Creating CLAUDE.md") }, "create CLAUDE.md")),
        h("details", {}, h("summary", { class: "hint" }, "Structure"), h("div", { class: "tree" }, proj.name + "/\n" + treeText(o.tree)))),
      status, out, h("div", { class: "row" }, sg));
  };
  box.append(status, out);
  fill();
  return box;
}

// ---------- code browser (read-only) ----------
async function viewCode(main, proj) {
  const q = (p) => `app=${enc(ui.app)}&path=${enc(p)}`;
  const tree = h("div", { class: "card ctree" });
  const title = h("div", { class: "hint mono" }, "Select a file.");
  const viewer = h("pre", { class: "codeview" }, "");
  const askBtn = h("button", { class: "ai sm", style: "display:none" }, "✦ ask Claude about this file");
  const pubBtn = h("button", { class: "sm", style: "display:none" }, "publish to CreatorSphere");
  let current = "";
  pubBtn.onclick = () => openPublish(proj, ui.app, current);
  askBtn.onclick = () => draft(proj.name, `Explain what ${current} does and how it fits into the project. Do not modify files.`);
  const open = guard(async (rel) => {
    current = rel; title.textContent = rel; viewer.textContent = "Loading…"; askBtn.style.display = ""; pubBtn.style.display = /\.html?$/i.test(rel) ? "" : "none";
    const f = await api(`/projects/${enc(proj.name)}/files/read?${q(rel)}`);
    viewer.textContent = f.tooLarge ? `File is too large to show (${f.size} bytes).` : f.binary ? "Binary file (no preview)." : f.content;
  });
  const load = async (rel, host) => {
    const d = await api(`/projects/${enc(proj.name)}/files/list?${q(rel)}`);
    host.replaceChildren(...d.entries.map((e) => {
      const full = rel ? rel + "/" + e.name : e.name;
      if (!e.dir) return h("div", { class: "file", title: full, onclick: () => open(full) }, h("span", { class: "caret" }, " "), h("span", { class: "fname" }, e.name));
      const kids = h("div", { class: "kids", style: "display:none" });
      const caret = h("span", { class: "caret" }, "▸");
      let opened = false;
      return h("div", {}, h("div", { class: "file", onclick: guard(async () => {
        opened = !opened; caret.textContent = opened ? "▾" : "▸"; kids.style.display = opened ? "" : "none";
        if (opened && !kids.dataset.l) { kids.dataset.l = 1; await load(full, kids); }
      }) }, caret, h("span", { class: "fname" }, e.name + "/")), kids);
    }));
  };
  await load("", tree);
  main.append(h("div", { class: "pad codepad" }, h("div", { class: "hint" }, "Read-only. Hidden files, node_modules and anything that looks like a secret are never shown."),
    h("div", { class: "codewrap" }, tree, h("div", { class: "codemain" }, h("div", { class: "row" }, title, h("span", { style: "margin-left:auto" }), pubBtn, askBtn), viewer))));
}

// A drafted prompt may carry a job class. It applies only if the text sent is still the drafted text, in the same project and app.
const pickJob = (p, text, project, app) => (p && p.text === text.trim() && p.project === project && p.app === app ? p.job : undefined);
const takeJob = (text, project) => { const j = pickJob(ui.nextJob, text, project, ui.app); ui.nextJob = undefined; return j; };
const draft = (project, text, job) => {
  ui.nextJob = job ? { job, text: text.trim(), project, app: ui.app } : undefined;
  const ta = $(".composer textarea");
  if (ui.drawer) { ui.drawer = null; renderDrawer(); }
  if (ta) { ta.value = text; ta.focus(); } else store.set("draft:" + project, text);
};

// ---------- home ----------
async function viewHome(main) {
  if (!state.templates.length) state.templates = await api("/templates");
  main.append(topbar(null, "All projects"), h("div", { class: "pad" },
    h("div", { class: "row" }, h("div", { class: "grow" }, h("h1", {}, "Your projects"), h("p", { class: "hint" }, "Pick one to work on it. Everything you see after that belongs to that project only.")),
      h("button", { class: "go", onclick: openNewDialog }, "+ new project"),
      h("button", { onclick: openExistingDialog }, "open a folder you already have")),
    state.projects.length
      ? h("div", { class: "grid" }, state.projects.map((p) => h("button", { class: "proj-card", onclick: () => go(p.name, "overview") },
          h("b", {}, p.name), h("span", { class: "hint mono" }, p.tags.join(" · ") || p.stack), h("span", { class: "hint mono" }, p.branch ? "branch " + p.branch : "no git yet"))))
      : h("div", { class: "card" }, h("b", {}, "No projects yet"), h("p", { class: "hint" }, "Start from a template, or open a folder you already have and Claude will analyse it.")),
    h("div", { class: "card" }, h("div", { class: "lbl", style: "margin-top:0" }, "How it works"),
      h("ol", { class: "hint", style: "margin:0;padding-left:18px;line-height:1.8" },
        h("li", {}, "Pick or create a project."), h("li", {}, "Ask Claude in plain language what you want built."),
        h("li", {}, "Watch the live preview update."), h("li", {}, "Review the changes, commit and push.")))));
}

function openNewDialog() {
  let tpl = state.templates[0]?.id;
  const err = h("p", { class: "err" });
  const name = h("input", { placeholder: "my-app", pattern: "[a-zA-Z0-9][a-zA-Z0-9._-]*", required: true });
  const start = h("div", { class: "tpl" }), more = h("div", { class: "tpl" });
  const linkBox = h("div", {});
  const create = h("button", { class: "go", type: "button" }, "Create");
  let link = null; // { select } while a cs-* template is picked, null otherwise
  const cur = () => state.templates.find((t) => t.id === tpl);
  const btn = (t) => h("button", { type: "button", class: t.id === tpl ? "on" : "", onclick: () => { tpl = t.id; draw(); } }, t.label);
  async function drawLink() {
    const t = cur(); link = null; create.disabled = false;
    if (!t?.kind) return linkBox.replaceChildren();
    const mine = ++drawLink.n;
    linkBox.replaceChildren(h("p", { class: "hint" }, "Loading your CreatorSphere items…"));
    try {
      if (!(await api("/creatorsphere")).connected) throw new Error("not connected");
      const cat = await api("/creatorsphere/catalog");
      if (mine !== drawLink.n) return;
      const rows = (t.kind === "product" ? cat.products : cat.projects) || [];
      const select = h("select", {}, h("option", { value: "" }, t.kind === "product" ? "New draft listing" : "New draft portfolio entry"),
        rows.map((x) => h("option", { value: x.id }, x.name || x.title)));
      link = { select };
      linkBox.replaceChildren(h("label", {}, "LINK TO", select), h("p", { class: "hint" }, "Publishing from this project goes to the item you pick here."));
    } catch (e) {
      if (mine !== drawLink.n) return;
      create.disabled = true;
      linkBox.replaceChildren(h("p", { class: "hint" }, e.message === "not connected" ? "Connect CreatorSphere in Settings first." : e.message));
    }
  }
  drawLink.n = 0;
  const draw = () => {
    start.replaceChildren(...state.templates.filter((t) => t.group !== "more").map(btn));
    more.replaceChildren(...state.templates.filter((t) => t.group === "more").map(btn));
    drawLink();
  };
  draw();
  create.onclick = async () => {
    try {
      const t = cur(), body = { name: name.value.trim(), template: tpl };
      if (t?.kind) body.creatorsphere = link.select.value ? { kind: t.kind, id: link.select.value } : { kind: t.kind, draft: true };
      const p = await api("/projects", { method: "POST", body }); dlg.close(); go(p.name, "chat");
    } catch (e) { err.textContent = e.message; }
  };
  const dlg = h("dialog", {}, h("h2", {}, "New project"),
    h("form", { method: "dialog", style: "display:flex;flex-direction:column;gap:12px;margin-top:12px", onsubmit: (e) => e.preventDefault() },
      h("label", {}, "NAME", name), h("label", {}, "TEMPLATE", start), h("details", {}, h("summary", { class: "hint" }, "More templates"), more), linkBox, err,
      h("div", { class: "row", style: "justify-content:flex-end" },
        h("button", { type: "button", onclick: () => dlg.close() }, "Cancel"), create)));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal(); name.focus();
}
function openExistingDialog() {
  const err = h("p", { class: "err" });
  const pth = h("input", { placeholder: "/Users/you/code/my-app   or   C:\\Users\\you\\code\\my-app" });
  const dlg = h("dialog", {}, h("h2", {}, "Open an existing folder"),
    h("p", { class: "hint" }, "Nothing is changed. Claude reads the project and builds an overview."),
    h("div", { style: "display:flex;flex-direction:column;gap:12px;margin-top:12px" }, h("label", {}, "FOLDER PATH", h("div", { class: "row" }, pth, h("button", { onclick: async () => {
        try { const r = await api("/projects/pick-folder", { method: "POST" }); if (r.path) pth.value = r.path; }
        catch (e) { err.textContent = e.message; }
      } }, "Browse…"))), err,
      h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { onclick: () => dlg.close() }, "Cancel"),
        h("button", { class: "go", onclick: async () => {
          try { const p = await api("/projects/open", { method: "POST", body: { path: pth.value.trim() } }); dlg.close(); go(p.name, "overview"); }
          catch (e) { err.textContent = e.message; }
        } }, "Open"))));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal(); pth.focus();
  api("/projects/pick-folder", { method: "POST" }).then((r) => { if (r.path) pth.value = r.path; }).catch(() => {});
}

// ---------- overview ----------
function treeText(nodes, prefix = "") {
  return nodes.map((n, i) => {
    const last = i === nodes.length - 1;
    const line = prefix + (last ? "└─ " : "├─ ") + n.name + (n.dir ? "/" : "");
    return [line, ...(n.children?.length ? [treeText(n.children, prefix + (last ? "   " : "│  "))] : [])].join("\n");
  }).join("\n");
}
// ---------- chat core ----------
async function streamChat(project, prompt, { mode = "acceptEdits", agent = "", model = "", job = "", effort = "", web = false, maxTurns, onText, onTool, onDone, onEvent, signal, chatId = "", app } = {}) {
  const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" },
    signal, body: JSON.stringify({ project, prompt, agent, permissionMode: mode, model: model || undefined, job: job || undefined, effort: effort || undefined, web: web || undefined, maxTurns, chatId: chatId || undefined, app: app ?? ui.app }) });
  if (!res.ok) { toast((await res.json().catch(() => ({}))).error || "Chat failed"); return; }
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "", sawText = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
      if (!chunk.startsWith("data: ")) continue;
      let ev; try { ev = JSON.parse(chunk.slice(6)); } catch { continue; }
      onEvent?.(ev);
      if (onEvent) continue;
      if (ev.type === "assistant") {
        for (const b of ev.message?.content || []) {
          if (b.type === "text" && b.text) { sawText = true; onText?.(b.text + "\n"); }
          if (b.type === "tool_use") onTool?.(b);
        }
      } else if (ev.type === "result") {
        if (ev.is_error && !sawText) onText?.(String(ev.result || "Claude reported an error.") + "\n");
        onDone?.(ev);
      } else if (ev.type === "fatal") { onText?.(ev.text + "\n"); }
      else if (ev.type === "stderr" && /error|login|auth/i.test(ev.text)) { onText?.(ev.text); }
    }
  }
}
const toolLine = (b) => {
  const i = b.input || {};
  const target = i.file_path || i.path || i.command || i.pattern || i.description || i.url || "";
  return h("div", { class: "tool" }, h("b", { style: "color:" + (/Edit|Write/.test(b.name) ? "var(--blue)" : /Bash/.test(b.name) ? "#bc8cff" : "var(--amber)") }, b.name.toUpperCase()), h("span", {}, String(target).slice(0, 200)));
};

function previewPane(proj, toAndroid) {
  const frameWrap = h("div", { style: "display:flex;flex-direction:column;align-items:stretch" });
  const log = h("div", { class: "console" }, "Press “start preview” to run your project.");
  const urlLine = h("div", { class: "hint mono" });
  let device = store.get("device", "phone"), landscape = store.get("landscape", "") === "1", url = null, running = false;
  const startBtn = h("button", { class: "go" }, "start preview");
  const errBox = h("div", { class: "card", style: "display:none;border-color:var(--err,#f66)" });
  const openTab = h("a", { class: "btn", target: "_blank", rel: "noopener", style: "display:none" }, "open in tab");
  const stopBtn = h("button", {}, "stop");
  const reload = h("button", {}, "refresh");
  const checkBox = h("div", { class: "card", style: "display:none" });
  let checkedUrl = null;
  const runCheck = guard(async () => {
    checkBox.style.display = ""; checkBox.replaceChildren(h("span", { class: "hint" }, "Checking the page for errors…"));
    const r = await api(`/projects/${proj.name}/preview/check`, { method: "POST", body: {} });
    if (r.ok === null) return checkBox.replaceChildren(h("span", { class: "hint" }, r.message));
    if (r.ok) { checkBox.style.display = "none"; return; }
    if (r.native) store.set("pmode:" + proj.name, "android");
    checkBox.replaceChildren(h("b", {}, r.blank ? "The page loaded but drew nothing" : "The page reports errors"),
      h("p", { class: "hint" }, r.native ? "Your app uses native-only code that cannot run in a web browser, so the web preview stays blank. Run it as a development build on a phone or the Android emulator instead (Expo Go cannot load custom native modules)." : "This is a problem inside your app, not in Workbench. Ask Claude to fix it with the errors below."),
      ...r.errors.map((e) => h("pre", { class: "mono", style: "white-space:pre-wrap;margin:4px 0;font-size:11px" }, e)),
      r.native && toAndroid && h("button", { class: "go", onclick: () => toAndroid() }, "open in the Android emulator"),
      r.errors.length && h("button", { class: "ai sm", onclick: () => { draft(proj.name, "The web preview of this app is blank. Browser console errors:\n" + r.errors.join("\n") + "\nIf it can run on web, fix it; if it is native-only, tell me what to change or how to preview it instead."); toast("Added to the chat box."); } }, "✦ ask Claude to fix"));
  });
  const devs = h("div", { class: "tabs" });
  let csLink = null, shop = store.get("shop", "1") !== "0";
  // A listing or portfolio part previews its own page in its own row's frame; otherwise the project's link applies.
  const frameFor = () => { const it = ui.apps.find((a) => a.id === ui.app)?.item; return it?.cs && it.cs.kind !== "demo" ? { kind: it.cs.kind, id: it.cs.id, f: it.folder + "/index.html" } : csLink && { ...csLink, f: "index.html" }; };
  const shopUrl = () => { const l = frameFor(); return l && shop ? `cs-frame.html?p=${enc(proj.name)}&f=${l.f.split("/").map(enc).join("/")}&kind=${l.kind}&id=${enc(l.id)}` : null; };
  const drawDevs = () => devs.replaceChildren(frameFor() && h("button", { class: "tab" + (shop ? " on" : ""), title: "Show the page inside the real CreatorSphere shop frame", onclick: () => { shop = !shop; store.set("shop", shop ? "1" : "0"); drawDevs(); drawFrame(); } }, "shop frame"), ...["phone", "tablet", "desktop"].map((d) => h("button", { class: "tab" + (d === device ? " on" : ""), onclick: () => { device = d; store.set("device", d); drawDevs(); drawFrame(); } }, d)),
    device !== "desktop" && h("button", { class: "tab", title: "Rotate the device between portrait and landscape", onclick: () => { landscape = !landscape; store.set("landscape", landscape ? "1" : ""); drawFrame(); } }, "⟳ rotate"));
  let linksLoaded = false; // a linked project must not flash its raw page before the shop frame is known
  // "open in tab" opens what the frame shows: the shop around the page when there is one, else the dev server.
  const syncOpen = () => { const sh = shopUrl(), u = sh ? new URL(sh, location.href).href : url; openTab.style.display = u ? "" : "none"; if (u) openTab.href = u; };
  const drawFrame = () => {
    syncOpen();
    if (!linksLoaded) return;
    frameWrap.replaceChildren(url || shopUrl()
      ? h("iframe", { class: "frame " + device + (landscape && device !== "desktop" ? " land" : ""), src: shopUrl() || url, title: "Live preview" })
      : h("div", { class: "card hint", style: "text-align:center;padding:40px 16px" }, running ? "Starting… the first run can take a minute while the project builds." : "Preview is stopped. Press “start preview”."));
  };
  const apply = (s) => {
    running = s.running;
    const changed = s.url !== url;
    url = s.url;
    urlLine.textContent = (s.plan.command ? "$ " + s.plan.command : s.plan.kind === "static" ? "static site" : "") + (s.expo ? "   ·   Expo Go on your phone: " + s.expo : "");
    log.textContent = s.log.length ? s.log.join("\n") : (s.plan.kind === "none" ? "No dev command found. Set one in Project links." : log.textContent);
    log.scrollTop = log.scrollHeight;
    startBtn.disabled = s.running; stopBtn.disabled = !s.running;
    startBtn.textContent = s.error ? "retry" : "start preview";
    syncOpen();
    errBox.style.display = s.error ? "" : "none";
    errBox.replaceChildren();
    if (s.error) {
      errBox.append(h("b", {}, "Preview could not start"), h("p", { class: "err" }, s.error));
      if (s.fix) errBox.append(h("div", { class: "row" }, h("button", { class: "go", onclick: guard(async () => { apply(await api(`/projects/${proj.name}/preview/start`, { method: "POST", body: { fix: true } })); startPolling(poll); }) }, "install it for me"), h("span", { class: "hint mono" }, s.fix)));
    }
    if (changed || !frameWrap.firstChild) drawFrame();
    if (url && s.plan.kind !== "static" && url !== checkedUrl && s.running) { checkedUrl = url; setTimeout(runCheck, 6000); }
    if (!url) checkedUrl = null;
  };
  const poll = async () => { try { apply(await api(`/projects/${proj.name}/preview`)); } catch {} };
  startBtn.onclick = guard(async () => { apply(await api(`/projects/${proj.name}/preview/start`, { method: "POST", body: {} })); startPolling(poll); });
  stopBtn.onclick = guard(async () => { await api(`/projects/${proj.name}/preview/stop`, { method: "POST", body: {} }); url = null; await poll(); });
  reload.onclick = () => { const f = $("iframe.frame"); if (f) f.src = f.src; };
  api(`/projects/${enc(proj.name)}/links`).then((l) => { csLink = l.creatorsphere || null; }).catch(() => {}).finally(() => { linksLoaded = true; drawDevs(); drawFrame(); });
  drawDevs(); drawFrame(); poll().then(() => { if (running) startPolling(poll); });
  return h("section", { class: "prevcol" }, h("div", { class: "row" }, h("span", { class: "lbl", style: "margin:0" }, "Live preview"), h("div", { style: "margin-left:auto" }, devs)),
    h("div", { class: "row" }, startBtn, stopBtn, reload, openTab, h("button", { title: "Show the preview full screen (Esc to leave)", onclick: () => { const f = $("iframe.frame"); if (!f) return toast("Start the preview first."); f.requestFullscreen?.().catch(() => toast("Full screen isn't available here.")); } }, "⛶ full screen"), h("button", { title: "Open the page in a hidden browser and report errors", onclick: runCheck }, "check for errors")), errBox, checkBox, urlLine, frameWrap,
    h("div", { class: "row" }, h("span", { class: "lbl", style: "margin:0" }, "Console")), log);
}
// ---------- master chat: plan across projects, run through each project's own chats ----------
async function viewMaster(main, proj) {
  const base = `/projects/${enc(proj.name)}/master`;
  let mode = store.get("masterMode", "plan"), data = await api(base), busy = false, sel = null;
  const MODE_HELP = { plan: "Plan: describe what you want for this project. Claude (Opus) proposes tasks for its parts. Nothing runs.",
    build: "Build: review the plan, change it by typing, then approve to run each task in a new chat of its part.",
    ask: "Ask: questions about this project. Read-only, nothing changes." };
  const log = h("div", { class: "mlog", style: "max-height:46vh;overflow:auto" }), card = h("div"), tabs = h("div", { class: "tabs" });
  const box = h("textarea", { rows: 3, style: "width:100%" });
  const send = h("button", { class: "go" }, "send");
  const drawTabs = () => tabs.replaceChildren(...[["plan", "Plan"], ["build", "Build"], ["ask", "Ask"]].map(([k, t]) => h("button", { class: "tab" + (k === mode ? " on" : ""), onclick: () => { mode = k; store.set("masterMode", k); drawAll(); } }, t)));
  const drawLog = () => {
    log.replaceChildren(...data.messages.map((m) => m.r === "me" ? h("div", { class: "me", style: "margin:8px 0" }, h("small", { class: "hint" }, m.mode + " · "), m.t)
      : m.r === "note" ? h("p", { class: "hint" }, m.t) : (() => { const d = h("div", { class: "ai", style: "margin:8px 0" }); renderMd(m.t.replace(/```tasks[\s\S]*?```/g, "").trim(), d); return d; })()));
    log.scrollTop = log.scrollHeight;
  };
  const pick = () => { const p = data.plan; if (!sel || sel.plan !== p?.id) sel = { plan: p?.id, ids: new Set((p?.tasks || []).filter((t) => t.status !== "done").map((t) => t.id)) }; return sel; };
  const drawCard = () => {
    const p = data.plan;
    if (!p) return card.replaceChildren(h("p", { class: "hint" }, "No plan yet. Use Plan mode to make one."));
    const s = pick(), running = p.state === "running" || data.running;
    card.replaceChildren(h("div", { class: "card", style: "padding:12px;margin:10px 0" },
      h("div", { class: "row" }, h("b", { class: "grow" }, `Plan · ${p.state}`),
        running ? h("button", { class: "danger", onclick: guard(async () => { await api(base + "/stop", { method: "POST", body: {} }); await refresh(); }) }, "stop")
          : h("button", { class: "go", disabled: mode !== "build", title: mode === "build" ? "" : "Switch to Build mode to run", onclick: guard(async () => {
            if (!s.ids.size) return toast("Pick at least one task.");
            if (!confirm(`Run ${s.ids.size} task${s.ids.size === 1 ? "" : "s"}? Each runs in a new chat of its part and can edit files.`)) return;
            data = await api(base + "/run", { method: "POST", body: { planId: p.id, taskIds: [...s.ids] } }); drawAll(); startPolling(refresh);
          }) }, "approve & run")),
      p.tasks.map((t) => h("div", { class: "row", style: "align-items:flex-start;margin-top:8px" },
        h("input", { type: "checkbox", style: "width:18px;height:18px;min-height:0;flex:none;margin-top:3px", disabled: running, checked: s.ids.has(t.id), onchange: (e) => { e.target.checked ? s.ids.add(t.id) : s.ids.delete(t.id); } }),
        h("div", { class: "grow" }, h("div", {}, h("b", {}, t.app || "project root"), t.agent ? h("span", { class: "chip" }, "agent: " + t.agent) : null, " ", h("span", { class: "chip" }, t.status)),
          h("div", { class: "hint" }, t.task), t.error ? h("div", { class: "err" }, t.error) : null),
        t.chatId ? h("button", { onclick: () => { store.set("tab:" + proj.name, "preview"); selectApp(t.app); } }, "open part") : null))));
  };
  const refresh = async () => { data = await api(base); drawLog(); drawCard(); if (!data.running && data.plan?.state !== "running") stopPolling(); };
  const drawAll = () => { drawTabs(); box.placeholder = { plan: "What do you want done in this project?", build: "Tell the master what to change in the plan…", ask: "Ask about this project…" }[mode]; hint.textContent = MODE_HELP[mode]; drawLog(); drawCard(); };
  const hint = h("p", { class: "hint" });
  send.onclick = guard(async () => {
    const prompt = box.value.trim();
    if (!prompt || busy) return;
    busy = true; send.disabled = true; box.value = "";
    data.messages.push({ r: "me", t: prompt, mode }); drawLog();
    const live = h("div", { class: "ai", style: "margin:8px 0" }, h("span", { class: "hint" }, "thinking…")); log.append(live);
    try {
      const res = await fetch("/api" + base + "/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, mode }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
      const reader = res.body.getReader(), dec = new TextDecoder(); let buf = "", text = "";
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let i; while ((i = buf.indexOf("\n\n")) >= 0) {
          const line = buf.slice(0, i).replace(/^data: /, ""); buf = buf.slice(i + 2);
          try { const ev = JSON.parse(line);
            if (ev.type === "assistant") for (const b of ev.message?.content || []) if (b.type === "text" && b.text) { text += (text ? "\n" : "") + b.text; live.replaceChildren(); renderMd(text.replace(/```tasks[\s\S]*?```/g, "").trim(), live); }
            if (ev.type === "fatal") throw new Error(ev.text);
          } catch (e) { if (e.message && !(e instanceof SyntaxError)) throw e; }
        }
      }
    } finally { busy = false; send.disabled = false; await refresh().catch(() => {}); }
  });
  box.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send.click(); } });
  main.append(h("div", { class: "pad" }, h("div", { class: "row" }, h("h2", { class: "grow" }, "Master · " + proj.name),
    h("button", { onclick: guard(async () => { if (confirm("Clear this conversation and plan?")) { await api(base, { method: "DELETE" }); data = await api(base); sel = null; drawAll(); } }) }, "new conversation")),
    tabs, hint, log, card, box, h("div", { class: "row", style: "justify-content:flex-end;margin-top:8px" }, send)));
  drawAll();
  if (data.running || data.plan?.state === "running") startPolling(refresh);
}
let pollId = null;
const intervals = [];
function startPolling(fn) { if (pollId) clearInterval(pollId); pollId = setInterval(fn, 1500); }
function stopPolling() { if (pollId) clearInterval(pollId); pollId = null; while (intervals.length) clearInterval(intervals.pop()); abortStreams(); }

// ---------- design ----------
// ---------- publish to CreatorSphere (demo, listing page or project page) ----------
async function openPublish(proj, app, file) {
  const close = () => dlg.close();
  const dlg = h("dialog", { style: "min-width:min(520px,92vw)" }, h("h2", {}, "Publish to CreatorSphere"));
  dlg.addEventListener("close", () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
  const s = await api("/creatorsphere").catch(() => ({ connected: false }));
  if (!s.connected) {
    dlg.append(h("p", {}, "Connect CreatorSphere in Settings first. ", h("a", { href: "#/settings", onclick: close }, "Open Settings")),
      h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { type: "button", onclick: close }, "Close")));
    return;
  }
  const out = h("div", {});
  const body = h("div", { style: "display:flex;flex-direction:column;gap:12px;margin-top:12px" }, h("p", { class: "hint" }, "Loading…"));
  dlg.append(body, h("div", { class: "row", style: "justify-content:flex-end;margin-top:12px" }, h("button", { type: "button", onclick: close }, "Close")));
  let designs = [], items;
  try { [designs, items] = await Promise.all([api(`/projects/${enc(proj.name)}/designs`).catch(() => []), api("/creatorsphere/items")]); }
  catch (e) { body.replaceChildren(h("p", { class: "err" }, e.message)); return; }

  const sources = [{ app, file }];
  for (const d of designs) if (!(app === "" && file === "design/" + d.file)) sources.push({ app: "", file: "design/" + d.file });
  const srcOpt = (x, i) => h("option", { value: i }, (x.app ? x.app + "/" : "") + x.file);
  const artOpt = h("option", { value: "artifact" }, "Claude Design artifact URL");
  const src = h("select", {}, sources.map(srcOpt), artOpt);
  const importSlot = h("div", { style: "display:none;flex-direction:column;gap:8px" });
  {
    const url = h("input", { placeholder: "https://claude.ai/…" });
    const msg = h("div", {});
    const pickArea = h("div", {});
    const btn = h("button", { type: "button" }, "import");
    const run = async (board) => {
      btn.disabled = true; pickArea.replaceChildren(); msg.replaceChildren(h("p", { class: "hint" }, "Importing with Claude… this can take a minute."));
      try {
        const r = await api("/creatorsphere/import", { method: "POST", body: { project: proj.name, url: url.value.trim(), board } });
        if (r.boards) {
          const sel = h("select", {}, r.boards.map((b) => h("option", { value: b.file }, b.title)));
          msg.replaceChildren();
          pickArea.replaceChildren(h("label", {}, "Which board?", sel), h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { type: "button", onclick: () => run(sel.value) }, "import this board")));
          return;
        }
        sources.push({ app: "", file: r.file });
        artOpt.before(srcOpt(sources.at(-1), sources.length - 1));
        src.value = String(sources.length - 1); title.value = base(r.file); src.onchange();
        msg.replaceChildren(h("p", { class: "ok" }, `Imported to ${r.file}.`));
      } catch (e) { msg.replaceChildren(h("p", { class: "err" }, e.message)); }
      finally { btn.disabled = false; }
    };
    btn.onclick = () => run();
    importSlot.append(url, h("p", { class: "hint" }, "This uses about $0.25–0.50 of Claude usage."), h("div", { class: "row", style: "justify-content:flex-end" }, btn), pickArea, msg);
  }
  src.onchange = () => { importSlot.style.display = src.value === "artifact" ? "flex" : "none"; go.disabled = src.value === "artifact"; };

  const opt = (v, t) => h("option", { value: v }, t);
  const link = (await api(`/projects/${enc(proj.name)}/links`).catch(() => ({}))).creatorsphere;
  const linked = link && (link.kind === "product" ? items.products : items.projects)?.find((x) => x.id === link.id);
  // A linked project publishes to its own item only: no picker over other listings or entries.
  const target = linked ? h("select", {}, items.demos ? opt("new", "New demo") : null,
    items.demos?.length > 0 && h("optgroup", { label: "Demos" }, items.demos.map((d) => opt("demo:" + d.id, d.title))),
    opt(link.kind + ":" + link.id, link.kind === "product" ? "This listing page" : "This portfolio page"))
  : h("select", {}, items.demos ? opt("new", "New demo") : h("option", { value: "", disabled: true }, "Demos aren't available yet"),
    items.demos?.length > 0 && h("optgroup", { label: "Demos" }, items.demos.map((d) => opt("demo:" + d.id, d.title))),
    items.products?.length > 0 && h("optgroup", { label: "Listing pages" }, items.products.map((p) => opt("product:" + p.id, p.name))),
    items.projects?.length > 0 && h("optgroup", { label: "Project pages" }, items.projects.map((p) => opt("project:" + p.id, p.title))));
  const base = (f) => f.split("/").pop().replace(/\.html?$/i, "").replace(/[-_]+/g, " ");
  const title = h("input", { maxlength: 80, value: base(file) });
  const emails = h("textarea", { rows: 3, placeholder: "client@example.com" });
  const titleRow = h("label", {}, "Title", title);
  const emailRow = h("label", {}, "Share with (emails, one per line or comma-separated)", emails);
  const sync = () => { const v = target.value; titleRow.style.display = v === "new" ? "" : "none"; emailRow.style.display = v === "new" || v.startsWith("demo:") ? "" : "none"; };
  if (linked) target.value = link.kind + ":" + link.id;
  else if (!target.value) target.value = target.querySelector("option:not([disabled])")?.value || "";
  target.onchange = sync; sync();

  const go = h("button", { class: "go", type: "button" }, "publish");
  go.onclick = async () => {
    const x = sources[Number(src.value)];
    const [kind, id] = target.value === "new" ? ["demo", null] : target.value.split(/:(.*)/s);
    const t = { kind, id };
    if (kind === "demo") { t.emails = emails.value.split(/[\n,]/).map((e) => e.trim()).filter(Boolean); if (!id) { t.title = title.value.trim(); if (linked && link.kind === "project") t.project_id = link.id; } }
    go.disabled = true; out.replaceChildren(h("p", { class: "hint" }, "Publishing…"));
    try {
      const r = await api("/creatorsphere/publish", { method: "POST", body: { project: proj.name, app: x.app, file: x.file, target: t } });
      const warn = r.warnings.map((w) => h("p", { class: "warn" }, w));
      out.replaceChildren(...warn, r.kind === "demo"
        ? h("p", { class: "ok" }, "Published. Client link: ", /^http/.test(r.link) ? h("a", { href: r.link, target: "_blank", rel: "noopener" }, r.link) : r.link,
            r.shares?.length ? ". Shared with " + r.shares.join(", ") + "." : "")
        : h("p", { class: "ok" }, `Saved to ${r.title}. ` + (r.published ? "It's live." : "It's a draft.")));
    } catch (e) { out.replaceChildren(h("p", { class: "err" }, e.message)); }
    finally { go.disabled = false; }
  };
  body.replaceChildren(
    h("label", {}, "Source", src), importSlot,
    h("label", {}, "Target", target), titleRow, emailRow,
    h("p", { class: "hint" }, "Claude artifact features (window.claude) don't work on CreatorSphere."),
    h("div", { class: "row", style: "justify-content:flex-end" }, go), out);
}

async function viewDesign(main, proj) {
  let designs = await api(`/projects/${enc(proj.name)}/designs`);
  const brief = h("textarea", { rows: 3, placeholder: "A home screen with a search bar, three recent items and a bottom tab bar" });
  const status = h("div", { class: "hint mono" });
  const viewer = h("div", {});
  let cur = designs[0] || null;
  const show = (d) => { cur = d; viewer.replaceChildren(d
    ? h("div", { style: "display:flex;flex-direction:column;gap:6px" }, h("div", { class: "row" }, h("span", { class: "mono hint" }, d.file), h("span", { class: "chip" }, d.from), h("a", { class: "btn", style: "margin-left:auto", href: d.src, target: "_blank", rel: "noopener" }, "open in tab")),
        h("iframe", { src: d.src + "?t=" + Date.now(), sandbox: "allow-scripts", title: "Design preview", style: "width:100%;height:60vh;min-height:420px;border:1px solid var(--line);border-radius:8px;background:#fff" }))
    : h("div", { class: "card hint", style: "text-align:center;padding:40px" }, "No designs yet. Describe one above.")); };
  const list = h("div", { class: "row", style: "flex-wrap:wrap" });
  const drawList = () => list.replaceChildren(...designs.map((d) => h("button", { class: "tab" + (cur && d.file === cur.file ? " on" : ""), title: d.file, onclick: () => { show(d); drawList(); } }, `${d.label} · ${d.from}`)));
  // What to make: a quick wireframe by default (the workbench's own design kit), a mock-up, or a CreatorSphere page that must follow the contract.
  const kindSel = h("select", { onchange: () => store.set("dkind:" + proj.name, kindSel.value) },
    h("option", { value: "wireframe" }, "Wireframe"), h("option", { value: "mockup" }, "Mock-up"),
    h("option", { value: "product" }, "CreatorSphere listing page"), h("option", { value: "project" }, "CreatorSphere project page"));
  kindSel.value = store.get("dkind:" + proj.name, "wireframe");
  const deviceSel = h("select", { onchange: () => store.set("ddev:" + proj.name, deviceSel.value) },
    h("option", { value: "phone" }, "Phone"), h("option", { value: "desktop" }, "Desktop"), h("option", { value: "tablet" }, "Tablet"), h("option", { value: "phone and desktop" }, "Phone + desktop"));
  deviceSel.value = store.get("ddev:" + proj.name, "phone");
  const makeIt = guard(async () => {
    const text = brief.value.trim(); if (!text) return;
    const kind = kindSel.value;
    const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "design";
    // The other parts' pages are listed by path so Claude can open one that the new design has to match (a few lines, not their contents).
    const others = designs.slice(0, 8).map((d) => `- ${d.label} (${d.from}): ${d.file}`).join("\n");
    const known = others ? `\n\nExisting designs and pages in this project (read one with your Read tool if the new design must match it):\n${others}` : "";
    let prompt;
    if (kind === "product" || kind === "project") {
      const { text: contract } = await api("/creatorsphere/contract");
      prompt = `${contract}\n\n---\nDesign request: ${text}${known}\n\nWrite ONE self-contained HTML file at design/${slug}.html that follows the contract above for a CreatorSphere ${kind === "product" ? "listing" : "project"} page. Create only that file and change nothing else.`;
    } else {
      const { text: kit } = await api("/design-system");
      prompt = `${kit}\n\n---\nDesign request (${kind === "mockup" ? "Mock-up" : "Wireframe"}, ${deviceSel.value}): ${text}${known}\n\nWrite the file design/${slug}.html (create the design folder if needed). Create only that file and change nothing else.`;
    }
    status.textContent = "Claude is designing…";
    await streamChat(proj.name, prompt, { mode: "acceptEdits", job: "design", session: false, app: "", onText: (t) => (status.textContent = t.trim().slice(0, 160)) });
    designs = await api(`/projects/${enc(proj.name)}/designs`);
    const made = designs.find((d) => d.file === `design/${slug}.html` || d.file === `${slug}.html`) || designs[0];
    status.textContent = designs.length ? "Done." + (kind === "product" || kind === "project" ? ` Publish it to the ${kind} from "publish to CreatorSphere".` : "") : "Claude did not create a file. Try again.";
    if (designs.length) { show(made); drawList(); }
  });
  const embedIn = h("input", { placeholder: "paste a published design's embed link or <iframe> code" });
  const embedBox = h("div", {});
  const embedGo = () => {
    const m = embedIn.value.match(/src=["']([^"']+)["']/) || [null, embedIn.value.trim()];
    if (!/^https:\/\//.test(m[1] || "")) return toast("Paste an https:// link or iframe code.");
    embedBox.replaceChildren(h("iframe", { src: m[1], title: "Embedded published design", referrerpolicy: "no-referrer", style: "width:100%;height:520px;border:1px solid var(--line);border-radius:8px;background:#fff" }),
      h("p", { class: "hint" }, "Blank? The design's allowed domains probably don't include localhost:4777. Published designs are public."));
  };
  let tab = "mine";
  const body = h("div", { style: "display:flex;flex-direction:column;gap:12px" });
  const tabs = h("div", { class: "tabs" });
  const drawTabs = () => {
    tabs.replaceChildren(...[["mine", "all designs in this project"], ["embed", "paste an embed link"]].map(([k, t]) => h("button", { class: "tab" + (k === tab ? " on" : ""), onclick: () => { tab = k; drawTabs(); } }, t)));
    body.replaceChildren(tab === "mine" ? h("div", { style: "display:flex;flex-direction:column;gap:12px" }, h("p", { class: "hint" }, "Every design and page from every part of this project shows here, so you can see them from whichever part you are on."), list, viewer)
      : h("div", { style: "display:flex;flex-direction:column;gap:10px" }, h("div", { class: "row" }, h("div", { class: "grow" }, embedIn), h("button", { class: "go", onclick: embedGo }, "show")), embedBox));
  };
  show(cur); drawList(); drawTabs();
  main.append(topbar(proj, "Design"), h("div", { class: "pad" },
    h("div", { class: "card", style: "border-color:var(--green);display:flex;flex-direction:column;gap:10px" }, h("div", { class: "lbl", style: "margin-top:0" }, "Ask Claude to design it"), brief,
      h("div", { class: "row" }, h("span", { class: "hint grow" }, "Saved as an HTML file in the project's design folder. Wireframes use the workbench design kit."), kindSel, deviceSel, h("button", { class: "go", onclick: makeIt }, "✦ design it")), status),
    tabs, body,
    h("div", { class: "card" }, h("div", { class: "lbl", style: "margin-top:0" }, "Use a design in the app"),
      h("p", { class: "hint" }, "Happy with one? Ask Claude to turn it into a real screen."),
      h("div", { class: "row" },
        h("button", { class: "ai", onclick: () => { draft(proj.name, `Convert ${cur ? cur.file : "the latest design"} into a real screen in this project using its existing stack and conventions.`); } }, "✦ convert to a screen in chat"),
        h("button", { onclick: () => (cur ? openPublish(proj, "", cur.file) : toast("Make or pick a design first.")) }, "publish to CreatorSphere")))));
}

// ---------- git ----------
async function viewGit(main, proj) {
  const base = `/projects/${proj.name}/git`;
  const st = await api(base + "/status");
  if (!st.repo) {
    main.append(topbar(proj, "Git"), h("div", { class: "pad" }, h("div", { class: "card" }, h("b", {}, "This folder isn't a git repository yet."), h("p", { class: "hint" }, "Start tracking changes here. You can add a first commit and a private GitHub backup afterwards."), h("button", { class: "go", onclick: guard(async () => { await api(base + "/init", { method: "POST", body: {} }); refreshPanels(); }) }, "Start git here"))));
    return;
  }
  const [branches, log] = await Promise.all([api(base + "/branches"), api(base + "/log")]);
  const gh = st.remote || (await api(`/projects/${proj.name}/links`).catch(() => ({}))).githubRepo ? await api(`/projects/${proj.name}/github`).catch(() => null) : null;
  const draftPr = guard(async () => {
    const status = h("div", { class: "hint mono" }, "Claude is reading the branch…"); let out = "";
    const title = h("input"), bodyT = h("textarea", { rows: 8 });
    const dlg = h("dialog", {}, h("h2", {}, "Draft pull request"), h("div", { style: "display:flex;flex-direction:column;gap:10px;margin-top:10px" }, status, h("label", {}, "TITLE", title), h("label", {}, "DESCRIPTION", bodyT),
      h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { onclick: () => dlg.close() }, "Close"),
        h("button", { class: "go", onclick: guard(async () => { const r = await api(`/projects/${proj.name}/github/pr`, { method: "POST", body: { head: st.branch, base: branches.find((b) => b.name === "main") ? "main" : branches.find((b) => b.name === "master")?.name || "main", title: title.value, body: bodyT.value, draft: true } }); dlg.close(); toast("Draft PR #" + r.number + " created"); window.open(r.url, "_blank", "noopener"); }) }, "create draft on GitHub"))));
    dlg.addEventListener("close", () => dlg.remove()); document.body.append(dlg); dlg.showModal();
    await streamChat(proj.name, "Look at the commits and diff on this branch compared with main (git log main..HEAD, git diff main...HEAD). Reply with the first line as a short pull request title, then a blank line, then a markdown description with Summary, Test plan and Risks. No code fences. Do not modify files.", { mode: "plan", job: "build", session: false, app: "", onText: (t) => (out += t) });
    const [t1, ...rest] = out.trim().split("\n"); title.value = t1.replace(/^#+\s*/, ""); bodyT.value = rest.join("\n").trim(); status.textContent = "Review and edit, then create.";
  });
  const act = (name, body = {}) => guard(async () => { const r = await api(`${base}/${name}`, { method: "POST", body }); if (r.output) toast((r.ok ? "" : "Problem: ") + r.output.slice(0, 600)); await refreshPanels(); });
  const diffBox = h("div", { class: "diff" }, h("div", { class: "h" }, "Select a file to see what changed."));
  let sel = null;
  const showDiff = guard(async (f, staged) => {
    sel = f;
    const d = await api(`${base}/diff?file=${encodeURIComponent(f)}${staged ? "&staged=1" : ""}`);
    diffBox.replaceChildren(...(d.diff || "(no textual changes)").split("\n").map((l) => h("div", { class: l.startsWith("+") && !l.startsWith("+++") ? "a" : l.startsWith("-") && !l.startsWith("---") ? "d" : l.startsWith("@@") ? "h" : "" }, l || " ")));
  });
  const colour = { M: "var(--amber)", A: "var(--green)", D: "var(--red)", R: "var(--blue)", U: "var(--red)" };
  const BIN = /\.(m4a|wav|mp3|aac|flac|ogg|png|jpe?g|gif|webp|ico|pdf|zip|gz|jar|apk|aab|so|a|mp4|mov|ttf|otf|woff2?|bin|db|sqlite)$/i;
  const expanded = new Set(), shown = {};
  const fileRow = (f, staged) => { const bin = BIN.test(f.file), name = f.file.split("/").pop();
    return h("div", { class: "file", title: f.file, onclick: () => bin ? diffBox.replaceChildren(h("div", { class: "h" }, "Binary file: " + f.file + " (no text preview)")) : showDiff(f.file, staged) },
      h("b", { style: "color:" + (colour[f.untracked ? "A" : f.code] || "var(--mute)") }, f.untracked ? "+" : f.code),
      h("span", { style: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, name), bin && h("span", { class: "hint mono", style: "font-size:10px" }, "binary"),
      h("button", { style: "margin-left:auto;min-height:28px;padding:2px 8px", onclick: (e) => { e.stopPropagation(); act(staged ? "unstage" : "stage", { files: [f.file] })(); } }, staged ? "unstage" : "stage")); };
  const CAP = 200;
  const section = (key, title, list, staged, emptyText) => {
    const box = h("div", { class: "card", style: "padding:6px" });
    const draw = () => {
      if (!list.length) { box.replaceChildren(h("span", { class: "hint", style: "padding:6px" }, emptyText)); return; }
      const groups = new Map();
      for (const f of list) { const i = f.file.lastIndexOf("/"); const d = i < 0 ? "(project root)" : f.file.slice(0, i); if (!groups.has(d)) groups.set(d, []); groups.get(d).push(f); }
      const limit = shown[key] || CAP; let left = limit; const kids = [];
      const flat = list.length <= 8;
      for (const [d, fs] of groups) {
        if (left <= 0) break;
        const part = fs.slice(0, left); left -= part.length;
        if (flat) { kids.push(...part.map((f) => fileRow(f, staged))); continue; }
        const id = key + ":" + d, open = expanded.has(id) || groups.size === 1;
        const det = h("details", { open }, h("summary", { style: "cursor:pointer;display:flex;gap:8px;align-items:center;padding:4px 6px" },
          h("span", { class: "mono", style: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, d + "/"), h("span", { class: "hint mono" }, `${fs.length} file${fs.length > 1 ? "s" : ""}`),
          h("button", { style: "margin-left:auto;min-height:28px;padding:2px 8px", onclick: (e) => { e.preventDefault(); e.stopPropagation(); act(staged ? "unstage" : "stage", { files: fs.map((f) => f.file) })(); } }, staged ? "unstage folder" : "stage folder")));
        det.addEventListener("toggle", () => { det.open ? expanded.add(id) : expanded.delete(id); if (det.open && !det.dataset.f) { det.dataset.f = 1; det.append(...part.map((f) => fileRow(f, staged))); } });
        if (open) { det.dataset.f = 1; det.append(...part.map((f) => fileRow(f, staged))); }
        kids.push(det);
      }
      if (list.length > limit) kids.push(h("button", { style: "margin:6px", onclick: () => { shown[key] = limit + CAP; draw(); } }, `show more (${list.length - limit} hidden)`));
      box.replaceChildren(...kids);
    };
    draw();
    return [h("div", { class: "lbl", style: "margin:0" }, `${title} (${list.length})`), box];
  };
  const tracked = st.unstaged.filter((f) => !f.untracked), untracked = st.unstaged.filter((f) => f.untracked);
  const msg = h("textarea", { rows: 3, placeholder: "Describe this change in one line" });
  const msgStatus = h("span", { class: "hint mono" });
  const writeMsg = guard(async () => {
    msgStatus.textContent = "Claude is reading the staged changes…"; let out = "";
    await streamChat(proj.name, "Look at the STAGED git changes (git diff --cached) and reply with ONLY a single conventional-commit style message, no quotes, no explanation. Do not modify any files.", { mode: "plan", job: "mechanical", session: false, app: "", onText: (t) => (out += t) });
    msg.value = out.trim().replace(/^["'`]+|["'`]+$/g, ""); msgStatus.textContent = "";
  });
  const newBranch = h("input", { placeholder: "new-branch-name", style: "flex:1 1 140px" });
  const mergeSel = h("select", {}, branches.filter((b) => !b.current).map((b) => h("option", {}, b.name)));
  const step = (n, t, on) => h("div", { class: "row mono", style: "gap:8px;font-size:12px;color:" + (on ? "var(--text)" : "var(--mute)") }, h("span", { style: `width:22px;height:22px;border-radius:11px;border:1px solid var(--line);display:inline-flex;align-items:center;justify-content:center;${on ? "background:var(--go);border-color:var(--go);color:#fff" : ""}` }, n), t);

  const createRepo = guard(async () => {
    const name = prompt("Name for the new PRIVATE GitHub repo:", proj.name); if (!name) return;
    const r = await api(base + "/create-repo", { method: "POST", body: { name } });
    toast(r.output.slice(0, 300)); refreshPanels();
  });
  const nStaged = st.staged.length;
  const next = st.conflicts.length ? "conflict" : nStaged ? "commit" : st.unstaged.length ? "stage" : st.behind ? "pull" : st.ahead && st.remote ? "push" : !st.remote && log.length ? "remote" : "clean";
  const nextText = { conflict: "Step 1: fix the merge conflict below.", commit: `Step 2: ${nStaged} file${nStaged === 1 ? "" : "s"} staged. Write a message and commit.`, stage: `Step 1: ${st.unstaged.length} change${st.unstaged.length === 1 ? "" : "s"} not yet staged.`, pull: `${st.behind} new commit${st.behind === 1 ? "" : "s"} on the remote.`, push: `Step 3: ${st.ahead} commit${st.ahead === 1 ? "" : "s"} ready to send to the remote.`, remote: "Committed locally. Create a private GitHub repo to back it up.", clean: "All clean and up to date." }[next];
  const nextBtn = next === "stage" ? h("button", { class: "go", onclick: act("stage-all") }, `Stage all ${st.unstaged.length}`) : next === "commit" ? h("button", { class: "ai", onclick: writeMsg }, "✦ write message with Claude") : next === "pull" ? h("button", { class: "go", onclick: act("pull") }, "Pull") : next === "push" ? h("button", { class: "go", onclick: act("push") }, "Push") : next === "remote" ? h("button", { class: "go", onclick: createRepo }, "Create private GitHub repo and push") : null;
  main.append(topbar(proj, "Git", h("span", { class: "mono ok" }, st.branch)), h("div", { class: "pad" },
    h("div", { class: "row", style: "gap:10px" }, h("b", { class: "mono" }, st.branch),
      h("span", { class: "hint mono" }, st.remote ? (st.ahead || st.behind ? `${st.ahead} to push · ${st.behind} to pull` : "up to date with remote") : "no remote set up yet (push will need one)"),
      h("div", { class: "row", style: "margin-left:auto" }, h("button", { onclick: act("fetch") }, "check for updates"), st.behind ? h("button", { class: next === "pull" ? "go" : "", onclick: act("pull") }, "pull " + st.behind) : null)),
    h("div", { class: "card", style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" }, h("span", {}, nextText), nextBtn),
    st.conflicts.length ? h("div", { class: "card", style: "border-color:var(--amber)" }, h("b", { class: "warn" }, "MERGE CONFLICT"), h("p", { class: "hint" }, "These files need a decision: " + st.conflicts.join(", ")),
      h("div", { class: "row" }, h("button", { class: "ai", onclick: () => { draft(proj.name, `Resolve the merge conflicts in: ${st.conflicts.join(", ")}. Keep both sides' intent, explain your choice, and stage the files. Do not commit.`, "build"); } }, "✦ resolve with Claude"), h("button", { onclick: act("merge-abort") }, "abort merge"))) : null,
    h("div", { class: "split" },
      h("div", { style: "display:flex;flex-direction:column;gap:8px" },
        ...section("s", "Staged: ready to commit", st.staged, true, "Nothing staged yet"),
        ...section("u", "Changed, not staged", tracked, false, st.unstaged.length ? "No edits to existing files" : "Everything is committed"),
        ...(untracked.length ? section("n", "New files, not tracked", untracked, false, "") : []),
        h("div", { class: "lbl", style: "margin:6px 0 0" }, "Message"),
        h("div", { class: "card", style: "display:flex;flex-direction:column;gap:8px" }, msg, msgStatus,
          h("div", { class: "row" }, h("button", { class: "ai", onclick: writeMsg, disabled: !st.staged.length }, "✦ write with Claude"), h("button", { class: next === "commit" ? "go" : "", style: "margin-left:auto", disabled: !st.staged.length, onclick: () => act("commit", { message: msg.value })() }, "commit " + st.staged.length + " file" + (st.staged.length === 1 ? "" : "s"))))),
      h("div", { style: "display:flex;flex-direction:column;gap:8px" }, h("div", { class: "lbl", style: "margin:0" }, "What changed"), diffBox),
      h("div", { style: "display:flex;flex-direction:column;gap:8px" },
        h("div", { class: "lbl", style: "margin:0" }, "Branches"),
        h("div", { class: "card", style: "padding:6px" }, branches.map((b) => h("div", { class: "file", style: b.current ? "color:var(--green)" : "", onclick: () => !b.current && act("checkout", { branch: b.name })() }, h("b", {}, b.current ? "●" : ""), b.name, !b.current && h("span", { class: "hint", style: "margin-left:auto" }, "switch")))),
        h("div", { class: "row" }, newBranch, h("button", { class: "go", onclick: () => newBranch.value && act("checkout", { branch: newBranch.value.trim(), create: true })() }, "+ new")),
        branches.length > 1 && h("div", { class: "row" }, mergeSel, h("button", { onclick: () => confirm(`Merge ${mergeSel.value} into ${st.branch}?`) && act("merge", { branch: mergeSel.value })() }, "merge into this one")),
        gh && h("div", { class: "card", style: "display:flex;flex-direction:column;gap:4px" }, h("div", { class: "lbl", style: "margin:0" }, "GitHub"),
          gh.prs.length ? gh.prs.map((p) => h("a", { href: p.url, target: "_blank", rel: "noopener" }, `#${p.number} ${p.title}${p.draft ? " (draft)" : ""}`)) : h("span", { class: "hint" }, "No open PR for this branch."),
          gh.build && h("a", { class: gh.build.conclusion === "success" ? "ok" : gh.build.status !== "completed" ? "warn" : "bad", href: gh.build.url, target: "_blank", rel: "noopener" }, "latest build: " + (gh.build.conclusion || gh.build.status))),
        gh && !gh.prs.length && h("button", { class: "ai", style: "text-align:left", onclick: draftPr }, "✦ draft pull request"),
        h("div", { class: "lbl", style: "margin:6px 0 0" }, "History"),
        h("div", { class: "card", style: "padding:6px" }, log.map((c) => h("div", { style: "padding:6px 8px" }, h("div", {}, c.subject), h("div", { class: "hint mono", style: "font-size:11px" }, `${c.hash} · ${c.when}`))))))));
}

// ---------- project links ----------
async function viewLinks(main, proj) {
  const l = await api(`/projects/${proj.name}/links`);
  const acc = (await api("/accounts")).accounts;
  const safe = (p) => p.catch(() => null);
  const [repos, sbs, cfs] = await Promise.all([
    acc.github.connected ? safe(api("/accounts/github/repos")) : null,
    acc.supabase.connected ? safe(api("/accounts/supabase/projects")) : null,
    acc.cloudflare.connected ? safe(api("/accounts/cloudflare/projects")) : null,
  ]);
  const dl = (id, items) => h("datalist", { id }, (items || []).map((x) => h("option", { value: x.v }, x.t)));
  const input = (id, label, ph, v, listId, hint) => h("label", {}, label, h("input", { id, placeholder: ph, value: v || "", list: listId }), hint && h("span", { class: "hint" }, hint));
  const env = h("select", { id: "supabaseEnv" }, ["production", "staging"].map((e) => h("option", { value: e, selected: (l.supabaseEnv || "production") === e }, e)));
  const connectHint = (p, label) => (acc[p].connected ? null : h("span", { class: "hint" }, `${label} isn't connected. `, h("a", { href: "#/settings" }, "Connect it in Settings"), " to pick from a list."));
  const ids = ["githubRepo", "supabaseRef", "supabaseEnv", "cloudflareProject", "previewCommand"];
  const ghGuess = l.githubRepo || (l.remote.match(/github\.com[:/](.+?)(\.git)?$/)?.[1] || "");
  main.append(topbar(proj, "Project links"), h("div", { class: "pad", style: "max-width:760px" },
    h("div", {}, h("h1", {}, `Links for ${proj.name}`), h("p", { class: "hint" }, "Choose which GitHub repo, Supabase project and Cloudflare project belong to this project. Saved in .workbench.json. Tokens live in Settings and your system keychain, never in the project.")),
    h("div", { class: "card", style: "display:flex;flex-direction:column;gap:14px" },
      dl("dl-gh", (repos || []).map((r) => ({ v: r.full, t: r.private ? "private" : "public" }))), dl("dl-sb", (sbs || []).map((p) => ({ v: p.ref, t: p.name }))), dl("dl-cf", (cfs || []).map((p) => ({ v: p.name, t: p.kind }))),
      input("githubRepo", "GITHUB REPO", "owner/repo", ghGuess, "dl-gh", repos ? "Pick from your repos or type one." : null), connectHint("github", "GitHub"),
      input("supabaseRef", "SUPABASE PROJECT (ref)", "abcdefghijklmnop", l.supabaseRef, "dl-sb", sbs ? sbs.map((p) => `${p.name} = ${p.ref}`).join(" · ") : null), connectHint("supabase", "Supabase"),
      h("label", {}, "ENVIRONMENT", env, h("span", { class: "hint" }, "Tip: link staging for day-to-day work and switch to production only to look. Production is always view-only until you unlock it.")),
      input("cloudflareProject", "CLOUDFLARE WORKER OR PAGES SITE", "my-worker", l.cloudflareProject, "dl-cf"), connectHint("cloudflare", "Cloudflare"),
      input("previewCommand", "PREVIEW COMMAND (optional override)", "npm run dev", l.previewCommand),
      h("div", { class: "row" }, h("button", { class: "go", onclick: guard(async () => { const body = {}; for (const id of ids) body[id] = $("#" + id).value.trim(); await api(`/projects/${proj.name}/links`, { method: "PUT", body }); toast("Saved"); }) }, "save"),
        tabLink("open database", "db", "btn")))));
}

// ---------- agents and skills ----------
async function viewAgents(main, proj) {
  const [agents, skills] = await Promise.all([api(`/projects/${proj.name}/agents`), api(`/projects/${proj.name}/skills`)]);
  const presets = {
    agent: [["code-reviewer", "Reviews diffs for bugs and style. Use after code changes.", "Read, Grep, Glob, Bash", "You are a meticulous code reviewer. Read the diff first, then the surrounding code. Flag bugs, missing error handling and unclear naming. Be specific and cite file and line. Do not rewrite code unless asked."],
      ["test-writer", "Writes focused unit tests for changed modules. Use after adding features.", "", "You write small, readable tests that cover behaviour and edge cases. Follow the project's existing test framework and conventions."],
      ["debugger", "Finds root causes of errors and failing tests. Use when something breaks.", "Read, Grep, Glob, Bash", "You diagnose problems methodically: reproduce, form a hypothesis, verify, then fix the root cause with the smallest change."]],
    skill: [["commit-message", "Write conventional commit messages from staged changes.", "", "Look at the staged diff. Write a concise conventional-commit message: type(scope): summary, then a short body if needed."],
      ["pr-description", "Draft a pull request description with summary, test plan and risks.", "", "Summarise the change, list how it was tested, and call out risks and follow-ups."]],
  };
  const panel = (kind, items, apiName) => {
    const name = h("input", { placeholder: "name-with-dashes" }), desc = h("input", { placeholder: "When should Claude use it?" });
    const tools = h("input", { placeholder: "Read, Grep, Glob, Bash (optional)" });
    const model = h("select", {}, ["", "sonnet", "opus", "haiku"].map((m) => h("option", { value: m }, m || "same as chat (Settings default)")));
    const body = h("textarea", { rows: 7, placeholder: "Instructions…" });
    const fill = (p) => { name.value = p.name; desc.value = p.description; tools.value = p.tools || ""; model.value = p.model || ""; body.value = p.prompt; };
    return h("section", { style: "display:flex;flex-direction:column;gap:10px" }, h("h2", {}, `${kind === "agent" ? "Agents" : "Skills"} (${items.length})`),
      items.length ? items.map((a) => h("div", { class: "card", style: "cursor:pointer", onclick: () => fill(a) }, h("b", { class: "mono" }, a.name), h("div", { class: "hint" }, a.description),
        h("div", { class: "row" }, a.model && h("span", { class: "chip" }, a.model), a.tools && h("span", { class: "chip" }, a.tools),
          h("button", { class: "danger", style: "margin-left:auto;min-height:28px", onclick: (e) => { e.stopPropagation(); if (confirm(`Delete ${a.name}?`)) guard(async () => { await api(`/projects/${proj.name}/${apiName}/${a.name}`, { method: "DELETE" }); await refreshPanels(); })(); } }, "delete"))))
        : h("p", { class: "hint" }, "None yet."),
      h("div", { class: "lbl", style: "margin:0" }, "Quick add"), h("div", { class: "row" }, presets[kind].map((p) => h("button", { onclick: () => fill({ name: p[0], description: p[1], tools: p[2], prompt: p[3] }) }, "+ " + p[0]))),
      h("div", { class: "card", style: "display:flex;flex-direction:column;gap:10px" }, h("label", {}, "NAME", name), h("label", {}, "WHEN SHOULD CLAUDE USE IT?", desc),
        kind === "agent" && h("div", { class: "row" }, h("label", { class: "grow" }, "TOOLS", tools), h("label", { class: "grow" }, "MODEL", model)), h("label", {}, "INSTRUCTIONS", body),
        h("button", { class: "go", onclick: guard(async () => { await api(`/projects/${proj.name}/${apiName}`, { method: "POST", body: { name: name.value.trim(), description: desc.value, tools: tools.value, model: model.value, prompt: body.value } }); toast("Saved"); await refreshPanels(); }) }, "save")));
  };
  main.append(topbar(proj, "Agents and skills"), h("div", { class: "pad" },
    h("p", { class: "hint" }, "An agent is a helper with its own instructions. A skill is a how-to Claude follows when it fits. Both are saved in this project's .claude folder, so they also work in the Claude CLI and VS Code."),
    h("div", { class: "split" }, panel("agent", agents, "agents"), panel("skill", skills, "skills"))));
}

// ---------- helpers for the data screens ----------
async function sse(url, opts, onEvent, signal) {
  const res = await fetch(url, { ...opts, signal });
  if (!res.ok) { onEvent({ error: (await res.json().catch(() => ({}))).error || res.statusText }); return; }
  const reader = res.body.getReader(), dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i;
    while ((i = buf.indexOf("\n\n")) >= 0) {
      const c = buf.slice(0, i); buf = buf.slice(i + 2);
      if (c.startsWith("data: ")) { try { onEvent(JSON.parse(c.slice(6))); } catch {} }
    }
  }
}
const controllers = [];
function ownController() { const c = new AbortController(); controllers.push(c); return c; }
function abortStreams() { while (controllers.length) controllers.pop().abort(); }

function dataTable(rows) {
  if (!rows || !rows.length) return h("div", { class: "hint", style: "padding:12px" }, "No rows.");
  const cols = Object.keys(rows[0]);
  const cell = (v) => (v === null ? h("span", { class: "hint" }, "null") : typeof v === "object" ? JSON.stringify(v) : String(v));
  return h("div", { class: "card", style: "padding:0;overflow:auto;max-height:480px" }, h("table", { class: "tbl" },
    h("thead", {}, h("tr", {}, cols.map((c) => h("th", {}, c)))),
    h("tbody", {}, rows.map((r) => h("tr", {}, cols.map((c) => h("td", {}, cell(r[c]))))))));
}
const toCsv = (rows) => { if (!rows.length) return ""; const cols = Object.keys(rows[0]); const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`; return [cols.map(q).join(","), ...rows.map((r) => cols.map((c) => q(typeof r[c] === "object" && r[c] !== null ? JSON.stringify(r[c]) : r[c])).join(","))].join("\n"); };
const download = (name, text, type) => { const a = h("a", { href: URL.createObjectURL(new Blob([text], { type })), download: name }); document.body.append(a); a.click(); a.remove(); };

// ---------- database ----------
async function viewDb(main, proj) {
  const base = `/projects/${proj.name}/db`;
  let st;
  try { st = await api(base + "/status"); } catch (e) {
    const notLinked = /Link a Supabase project/.test(e.message);
    const card = h("div", { class: "card", style: "display:flex;flex-direction:column;gap:8px" }, h("b", {}, notLinked ? "No database linked" : "Could not open the database"), h("p", { class: notLinked ? "hint" : "err" }, notLinked ? "Pick the Supabase project this app uses. Only viewing is switched on; changes stay locked." : e.message));
    main.append(topbar(proj, "Database"), h("div", { class: "pad" }, card));
    if (notLinked) {
      const sel = h("select", {}, h("option", { value: "" }, "Loading your Supabase projects…"));
      const save = h("button", { class: "go", disabled: true }, "link this project");
      card.append(h("div", { class: "row" }, sel, save));
      try {
        const list = await api("/accounts/supabase/projects");
        sel.replaceChildren(h("option", { value: "" }, list.length ? "choose a project…" : "No projects found"), ...list.map((p) => h("option", { value: p.ref }, `${p.name} (${p.region || "?"})`)));
        sel.onchange = () => (save.disabled = !sel.value);
        save.onclick = guard(async () => {
          const cur = await api(`/projects/${proj.name}/links`);
          await api(`/projects/${proj.name}/links`, { method: "PUT", body: { ...cur, remote: undefined, supabaseRef: sel.value, supabaseEnv: cur.supabaseEnv || "production" } });
          toast("Linked as production (change in Project links)"); main.replaceChildren(); viewDb(main, proj);
        });
      } catch { sel.replaceChildren(h("option", { value: "" }, "Supabase is not connected")); card.append(h("p", { class: "hint" }, "Connect Supabase in Settings first, then come back."), tabLink("go to Project links", "links", "btn")); }
    } else card.append(tabLink("go to Project links", "links", "btn go"));
    return;
  }
  main.append(topbar(proj, "Database"), h("div", { class: "pad hint" }, "Loading tables…"));
  let tables;
  try { tables = await api(base + "/tables"); } catch (e) { main.replaceChildren(topbar(proj, "Database"), h("div", { class: "pad" }, h("div", { class: "card err" }, e.message))); return; }
  main.replaceChildren();
  let table = tables[0]?.name, tab = "rows", maskOn = true, page = 0, filter = "", sort = "", dir = "asc", lastRows = [];
  const body = h("div", { style: "display:flex;flex-direction:column;gap:12px;min-width:0" });
  const banner = h("div", { class: "card row" });
  const drawBanner = () => banner.replaceChildren(h("span", { class: "hint mono" }, "linked database"), h("b", {}, st.ref),
    st.prod ? h("span", { class: "mono", style: "background:var(--redbg);color:#fff;padding:3px 8px;border-radius:4px;font-size:11px;font-weight:700;letter-spacing:.08em" }, "PRODUCTION") : h("span", { class: "chip" }, "staging"),
    h("span", { class: "chip " + (st.unlocked ? "warn" : "ok") }, st.unlocked ? "changes unlocked" : "view only"),
    tabLink("change link", "links", "btn"));
  const list = h("div", { class: "card", style: "padding:6px;display:flex;flex-direction:column;gap:2px" });
  const drawList = () => list.replaceChildren(...tables.map((t) => h("div", { class: "file" + (t.name === table ? " sel" : ""), onclick: () => { table = t.name; page = 0; filter = ""; sort = ""; drawList(); drawBody(); } }, t.name, h("span", { class: "hint", style: "margin-left:auto" }, (t.rls ? "🔒 " : "") + (t.est > 0 ? "~" + t.est : "")))));
  const tabs = h("div", { class: "tabs" });
  const err = (e) => h("div", { class: "err" }, e.message);

  async function drawBody() {
    tabs.replaceChildren(...[["rows", "rows"], ["structure", "structure"], ["access", "access rules"], ["migrations", "migrations"], ["sql", "sql"]].map(([k, t]) => h("button", { class: "tab" + (k === tab ? " on" : ""), onclick: () => { tab = k; drawBody(); } }, t)));
    body.replaceChildren(h("div", { class: "hint" }, "Loading…"));
    try {
      if (tab === "rows") {
        if (!table) return body.replaceChildren(h("div", { class: "hint" }, "No tables in this schema."));
        const q = `table=${encodeURIComponent(table)}&limit=50&offset=${page * 50}&filter=${encodeURIComponent(filter)}&sort=${encodeURIComponent(sort)}&dir=${dir}&mask=${maskOn ? 1 : 0}`;
        lastRows = await api(`${base}/rows?${q}`);
        const f = h("input", { class: "grow", placeholder: "filter, e.g. plan = 'pro'", value: filter, onkeydown: (e) => { if (e.key === "Enter") { filter = e.target.value; page = 0; drawBody(); } } });
        const cols = lastRows[0] ? Object.keys(lastRows[0]) : [];
        const so = h("select", { style: "width:auto", onchange: (e) => { sort = e.target.value; drawBody(); } }, h("option", { value: "" }, "sort by…"), cols.map((c) => h("option", { value: c, selected: c === sort }, c)));
        body.replaceChildren(h("div", { class: "row" }, f, so, h("button", { onclick: () => { dir = dir === "asc" ? "desc" : "asc"; drawBody(); } }, dir === "asc" ? "↑ asc" : "↓ desc"),
          h("label", { style: "flex-direction:row;align-items:center;gap:6px" }, h("input", { type: "checkbox", style: "width:auto;min-height:0", checked: maskOn, onchange: (e) => { maskOn = e.target.checked; drawBody(); } }), "hide sensitive"),
          h("button", { onclick: () => download(table + ".csv", toCsv(lastRows), "text/csv") }, "export csv")),
          dataTable(lastRows),
          h("div", { class: "row" }, h("button", { disabled: page === 0, onclick: () => { page--; drawBody(); } }, "← prev"), h("span", { class: "hint mono" }, `rows ${page * 50 + 1}–${page * 50 + lastRows.length} · max 50 per page`), h("button", { disabled: lastRows.length < 50, onclick: () => { page++; drawBody(); } }, "next →")));
      } else if (tab === "structure") {
        const s = await api(`${base}/structure?table=${encodeURIComponent(table)}`);
        body.replaceChildren(dataTable(s.cols), h("div", { class: "lbl" }, "Constraints"), dataTable(s.cons), h("div", { class: "lbl" }, "Indexes"), dataTable(s.idx));
      } else if (tab === "access") {
        const p = await api(`${base}/policies?table=${encodeURIComponent(table)}`);
        body.replaceChildren(h("div", { class: "card " + (p.enabled ? "ok" : "bad") }, p.enabled ? "Row level security is ON for this table." : "Row level security is OFF. Anyone with the public key can read this table."),
          p.policies.length ? dataTable(p.policies) : h("div", { class: "hint" }, "No policies."),
          h("button", { class: "ai", style: "align-self:flex-start", onclick: () => draft(proj.name, `Review the row level security setup for the "${table}" table in Supabase (look in supabase/migrations and the app code). Current policies: ${JSON.stringify(p.policies)}. RLS enabled: ${p.enabled}. Point out gaps and propose a migration file, but do not apply anything.`) }, "✦ review these rules with Claude"));
      } else if (tab === "migrations") {
        const mg = await api(base + "/migrations");
        body.replaceChildren(mg.length ? dataTable(mg) : h("div", { class: "card hint" }, "No migration history found on this database."));
      } else sqlTab();
    } catch (e) { body.replaceChildren(err(e)); }
  }

  function sqlTab() {
    const sql = h("textarea", { rows: 5, class: "mono", style: "font-family:ui-monospace,monospace", placeholder: "select * from public.profiles limit 10" });
    const ask = h("input", { placeholder: "or describe it: count pro signups per day for the last 14 days", class: "grow" });
    const status = h("div", { class: "hint mono" }), out = h("div", {});
    const run = (prefix = "") => guard(async () => { out.replaceChildren(); status.textContent = "Running…"; const r = await api(base + "/query", { method: "POST", body: { sql: prefix + sql.value, mask: maskOn } }); status.textContent = `${r.length} row${r.length === 1 ? "" : "s"}`; out.replaceChildren(dataTable(r)); });
    const wr = h("div", { style: "display:flex;flex-direction:column;gap:8px" });
    const drawWrite = () => {
      wr.replaceChildren();
      if (!st.unlocked) {
        const typed = h("input", { placeholder: st.prod ? "type the Supabase project name" : "type the Supabase project name", class: "grow" });
        wr.append(h("div", { class: "card", style: "border-color:var(--redbg);display:flex;flex-direction:column;gap:8px" }, h("b", { class: "bad mono", style: "font-size:12px" }, "CHANGES ARE LOCKED"),
          h("p", { class: "hint" }, "To change data, type the project name. Then every change is previewed first. Deleting tables, or updating/deleting without a filter, is always blocked."),
          h("div", { class: "row" }, typed, h("button", { onclick: guard(async () => { await api(base + "/unlock", { method: "POST", body: { typed: typed.value } }); st.unlocked = true; drawBanner(); drawWrite(); toast("Unlocked for 15 minutes"); }) }, "unlock"))));
      } else {
        const plan = h("pre", { class: "console" });
        const go2 = h("button", { class: "go", disabled: true }, "run this change");
        wr.append(h("div", { class: "card", style: "border-color:var(--amber);display:flex;flex-direction:column;gap:8px" }, h("b", { class: "warn mono", style: "font-size:12px" }, "CHANGES UNLOCKED · 15 minutes"),
          h("div", { class: "row" }, h("button", { onclick: guard(async () => { const r = await api(base + "/preview", { method: "POST", body: { sql: sql.value } }); plan.textContent = "Plan (nothing has run):\n" + r.plan.join("\n"); go2.disabled = false; }) }, "preview change"), go2,
            h("button", { onclick: guard(async () => { await api(base + "/lock", { method: "POST", body: {} }); st.unlocked = false; drawBanner(); drawWrite(); }) }, "lock again")), plan));
        go2.onclick = guard(async () => { if (!confirm("Run this change on " + st.ref + "?")) return; const r = await api(base + "/write", { method: "POST", body: { sql: sql.value, confirm: true } }); toast("Done. " + r.rows.length + " rows returned."); go2.disabled = true; });
        sql.addEventListener("input", () => (go2.disabled = true));
      }
    };
    drawWrite();
    const makeSql = guard(async () => {
      if (!ask.value.trim()) return;
      status.textContent = "Claude is writing the query…"; let o = "";
      await streamChat(proj.name, `Write ONE PostgreSQL SELECT query for: ${ask.value}\nTables in the public schema: ${tables.map((t) => t.name).join(", ")}. Check supabase/migrations or the code for exact column names. Reply with ONLY the SQL, no explanation, no code fences. Do not run it and do not modify files.`, { mode: "plan", job: "build", session: false, app: "", onText: (t) => (o += t) });
      sql.value = o.trim().replace(/^```\w*\n?|```$/g, "").trim(); status.textContent = "Check the query, then press run.";
    });
    body.replaceChildren(h("div", { class: "row" }, ask, h("button", { class: "ai", onclick: makeSql }, "✦ write the SQL")), sql,
      h("div", { class: "row" }, h("button", { class: "go", onclick: run() }, "run (view only)"), h("button", { onclick: run("explain ") }, "explain"), status), out, wr);
  }
  main.append(topbar(proj, "Database"), h("div", { class: "pad" }, banner, h("div", { class: "split", style: "align-items:flex-start" },
    h("div", { style: "flex:0 1 230px;display:flex;flex-direction:column;gap:6px" }, h("div", { class: "lbl", style: "margin:0" }, `Tables (${tables.length})`), list),
    h("div", { style: "flex:4 1 480px;display:flex;flex-direction:column;gap:12px;min-width:0" }, tabs, body))));
  drawBanner(); drawList(); drawBody();
}

// ---------- diagrams ----------
const DIAGRAMS = [["arch", "architecture"], ["tree", "folder tree"], ["imports", "import graph"], ["routes", "expo route map"], ["android", "android modules"], ["erd", "database erd"], ["deploy", "deployment map"]];
// Vertical layout: one band per dependency layer, wrapped to a fixed width so there is never horizontal scrolling.
// Edges are merged per pair (one line, arrowheads show one-way or two-way) and only drawn bright for the picked node.
function layoutGraph(d) {
  const COLS = 4, W = 168, H = 38, GX = 22, GY = 14, BAND = 34, PAD = 16;
  const ids = d.nodes.map((n) => n.id), out = new Map(ids.map((i) => [i, []])), indeg = new Map(ids.map((i) => [i, 0]));
  for (const e of d.edges) if (out.has(e.from) && out.has(e.to) && e.from !== e.to) { out.get(e.from).push(e.to); indeg.set(e.to, indeg.get(e.to) + 1); }
  const depth = new Map();
  const roots = ids.filter((i) => indeg.get(i) === 0);
  const queue = (roots.length ? roots : ids.slice(0, 1)).map((i) => (depth.set(i, 0), i));
  while (queue.length) { const n = queue.shift(); for (const t of out.get(n)) if (!depth.has(t)) { depth.set(t, depth.get(n) + 1); queue.push(t); } }
  for (const i of ids) if (!depth.has(i)) depth.set(i, 0);
  const layers = new Map();
  for (const i of ids) (layers.get(depth.get(i)) || layers.set(depth.get(i), []).get(depth.get(i))).push(i);
  const fo = new Map(d.nodes.map((n) => [n.id, n.folder || ""]));
  const pos = new Map(); let y = PAD;
  const width = PAD * 2 + COLS * W + (COLS - 1) * GX;
  for (const k of [...layers.keys()].sort((a, b) => a - b)) {
    const list = layers.get(k).sort((a, b) => fo.get(a).localeCompare(fo.get(b)));
    list.forEach((id, i) => pos.set(id, { x: PAD + (i % COLS) * (W + GX), y: y + Math.floor(i / COLS) * (H + GY) }));
    y += Math.ceil(list.length / COLS) * (H + GY) + BAND;
  }
  return { pos, W, H, width, height: y };
}
function svgOf(d) {
  const NS = "http://www.w3.org/2000/svg", L = layoutGraph(d);
  const el = (t, a = {}, ...k) => { const e = document.createElementNS(NS, t); for (const [x, v] of Object.entries(a)) { if (typeof v === "function") e.addEventListener(x.slice(2), v); else if (v != null) e.setAttribute(x, v); } k.forEach((c) => e.append(c)); return e; };
  const svg = el("svg", { xmlns: NS, viewBox: `0 0 ${L.width} ${Math.max(L.height, 80)}`, style: "background:#0d1117;font-family:ui-monospace,Menlo,Consolas,monospace" });
  const mk = (id, orient) => el("marker", { id, markerWidth: 7, markerHeight: 7, refX: 6, refY: 3.5, orient }, el("path", { d: "M0 0 L7 3.5 L0 7 Z", fill: "#58a6ff" }));
  svg.append(el("defs", {}, mk("ar", "auto"), mk("as", "auto-start-reverse")));
  // merge a->b and b->a into one two-way edge
  const pairs = new Map();
  for (const e of d.edges) {
    if (e.from === e.to || !L.pos.has(e.from) || !L.pos.has(e.to)) continue;
    const [a, b] = e.from < e.to ? [e.from, e.to] : [e.to, e.from], k = a + "\u0000" + b, p = pairs.get(k) || { a, b, ab: false, ba: false };
    if (e.from === a) p.ab = true; else p.ba = true;
    pairs.set(k, p);
  }
  const paths = [];
  for (const p of pairs.values()) {
    const A = L.pos.get(p.a), B = L.pos.get(p.b), down = B.y >= A.y, [top, bot] = down ? [A, B] : [B, A];
    const x1 = top.x + L.W / 2, y1 = top.y + L.H, x2 = bot.x + L.W / 2, y2 = bot.y, dy = Math.max(30, Math.abs(y2 - y1) / 2);
    const same = Math.abs(A.y - B.y) < 1;
    const dd = same ? `M${A.x + L.W / 2} ${A.y} C${A.x + L.W / 2} ${A.y - 24} ${B.x + L.W / 2} ${B.y - 24} ${B.x + L.W / 2} ${B.y}` : `M${x1} ${y1} C${x1} ${y1 + dy} ${x2} ${y2 - dy} ${x2} ${y2}`;
    const twoWay = p.ab && p.ba;
    // arrow at the end of the path points to the lower/later node; flip if the import goes the other way
    const importsDown = down ? p.ab : p.ba, importsUp = down ? p.ba : p.ab;
    const path = el("path", { d: dd, fill: "none", stroke: "#58a6ff", "stroke-width": twoWay ? 1.6 : 1.1, "stroke-dasharray": twoWay ? "5 3" : null, opacity: 0.14,
      "marker-end": importsDown || same ? "url(#ar)" : null, "marker-start": importsUp ? "url(#as)" : null });
    path.dataset.a = p.a; path.dataset.b = p.b;
    paths.push(path); svg.append(path);
  }
  let picked = null;
  const light = (id) => { picked = picked === id ? null : id; paths.forEach((p) => { const on = picked && (p.dataset.a === picked || p.dataset.b === picked); p.setAttribute("opacity", on ? 0.95 : picked ? 0.04 : 0.14); p.setAttribute("stroke-width", on ? 2 : 1.1); }); };
  const colour = { dir: "#3fb950", dynamic: "#d29922", file: "#30363d", entry: "#d29922" };
  const hue = (s) => { let x = 0; for (const c of s || "") x = (x * 31 + c.charCodeAt(0)) % 360; return x; };
  for (const n of d.nodes) {
    const p = L.pos.get(n.id); if (!p) continue;
    const label = n.label.length > 24 ? "…" + n.label.slice(-23) : n.label;
    const g = el("g", { style: "cursor:pointer", onclick: () => { light(n.id); d.onPick && n.desc && d.onPick(n); } });
    g.append(el("rect", { x: p.x, y: p.y, width: L.W, height: L.H, rx: 8, fill: "#161b22", stroke: n.folder ? `hsl(${hue(n.folder)} 55% 50%)` : colour[n.group] || "#30363d", "stroke-width": n.group === "entry" ? 3 : 1.5 }),
      (() => { const t = el("text", { x: p.x + L.W / 2, y: p.y + L.H / 2 + 4, "text-anchor": "middle", fill: "#e6edf3", "font-size": 12 }); t.textContent = label; t.style.pointerEvents = "none"; const ti = el("title"); ti.textContent = n.label + (n.desc ? " — " + n.desc : ""); t.append(ti); return t; })());
    svg.append(g);
  }
  return svg;
}
async function viewDiagrams(main, proj) {
  let type = store.get("diagram:" + proj.name, /Android/.test(proj.tags.join()) ? "android" : "arch"), data = null;
  const canvas = h("div", { class: "card diagram-canvas", style: "padding:10px;min-height:200px" });
  const notes = h("div", { style: "display:flex;flex-direction:column;gap:6px" });
  const info = h("div", { class: "card hint" });
  const list = h("div", { style: "display:flex;flex-direction:column;gap:4px" });
  const title = h("div", { class: "lbl", style: "margin:0" });
  const drawList = () => list.replaceChildren(...DIAGRAMS.map(([k, t]) => h("button", { class: "tab" + (k === type ? " on" : ""), style: "justify-content:flex-start", onclick: () => { type = k; store.set("diagram:" + proj.name, k); drawList(); load(); } }, t)));
  const load = async () => {
    canvas.replaceChildren(h("div", { class: "hint" }, "Reading your code…")); notes.replaceChildren();
    try {
      data = await api(`/projects/${proj.name}/diagrams/${type}`);
      title.textContent = data.title; info.textContent = data.nodes.some((n) => n.desc) ? "Click a box to see what it does." : "";
      data.onPick = (n) => { info.textContent = n.id + " — " + n.desc; };
      canvas.replaceChildren(data.nodes.length ? svgOf(data) : h("div", { class: "hint" }, "Nothing to draw for this project."));
      notes.replaceChildren(...(data.notes || []).map((n) => h("div", { class: "card " + (/Circular/.test(n) ? "warn" : "hint") }, n)));
    } catch (e) { data = null; canvas.replaceChildren(h("div", { class: "err" }, e.message)); }
  };
  const svgText = () => { const s = canvas.querySelector("svg").cloneNode(true), [, , w, hh] = s.getAttribute("viewBox").split(" "); s.setAttribute("width", w); s.setAttribute("height", hh); return new XMLSerializer().serializeToString(s); };
  const toPng = () => { const s = canvas.querySelector("svg"); if (!s) return; const img = new Image(); img.onload = () => { const c = h("canvas", { width: s.viewBox.baseVal.width, height: s.viewBox.baseVal.height }); c.getContext("2d").drawImage(img, 0, 0); c.toBlob((b) => { const a = h("a", { href: URL.createObjectURL(b), download: type + ".png" }); document.body.append(a); a.click(); a.remove(); }); }; img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgText()); };
  main.append(topbar(proj, "Diagrams"), h("div", { class: "pad" }, h("div", { class: "split", style: "align-items:flex-start" },
    h("div", { style: "flex:0 1 190px;display:flex;flex-direction:column;gap:6px" }, h("div", { class: "lbl", style: "margin:0" }, "Diagram type"), list),
    h("div", { style: "flex:4 1 480px;display:flex;flex-direction:column;gap:10px;min-width:0" }, h("div", { class: "row" }, title, h("div", { class: "row", style: "margin-left:auto" },
      h("button", { class: "go", onclick: load }, "regenerate"), h("button", { onclick: () => data && download(type + ".svg", svgText(), "image/svg+xml") }, "export svg"), h("button", { onclick: toPng }, "export png"),
      h("button", { onclick: guard(async () => { const r = await api(`/projects/${proj.name}/diagrams/save`, { method: "POST", body: { type } }); toast("Saved to " + r.saved + " (commit it to keep it in git)"); }) }, "save to docs/"))),
      canvas, info, notes,
      h("div", { class: "row" }, h("button", { class: "ai", onclick: () => data && draft(proj.name, `Explain this ${type} diagram of the project in plain language: what the main parts are, how they connect, and anything surprising. Do not modify files.\n\n${JSON.stringify({ nodes: data.nodes.map((n) => n.label), edges: data.edges.map((e) => `${e.from} -> ${e.to}`), notes: data.notes })}`, "mechanical") }, "✦ explain this diagram"),
        h("button", { class: "ai", onclick: () => data && draft(proj.name, `Using this diagram data, find circular dependencies or tangled areas and suggest the smallest refactors to fix them. Do not modify files yet.\n\n${JSON.stringify({ edges: data.edges.map((e) => `${e.from} -> ${e.to}`), notes: data.notes })}`) }, "✦ find tangles and suggest fixes"))))));
  drawList(); load();
}

// ---------- Preview: Web | Android switch ----------
function previewSwitch(proj) {
  const gradleOnly = isAndroid() && !proj.tags.includes("Expo");
  const key = "pmode:" + proj.name;
  let mode = store.get(key, gradleOnly ? "android" : "web");
  const holder = h("div", { style: "display:flex;flex-direction:column;min-height:0" });
  const seg = h("div", { class: "tabs", style: "padding:10px 14px 0" });
  const set = (m) => { mode = m; store.set(key, m); stopPolling(); draw(); };
  const draw = () => {
    seg.replaceChildren(...[["web", "Web"], ["android", "Android"]].map(([k, t]) => h("button", { class: "tab" + (k === mode ? " on" : ""), onclick: () => set(k) }, t)));
    holder.replaceChildren(h("div", { class: "hint", style: "padding:20px" }, "Loading…"));
    if (mode === "web") { holder.replaceChildren(previewPane(proj, () => set("android"))); return; }
    androidPane(proj).then((el) => holder.replaceChildren(el)).catch((e) => holder.replaceChildren(h("p", { class: "err pad" }, e.message)));
  };
  draw();
  return h("div", {}, seg, holder);
}

// ---------- Preview > Android: emulator, build, dev client, live mirror ----------
async function androidPane(proj) {
  const base = `/projects/${proj.name}/android`;
  let info = await api(base + "/status");
  if (!info.sdk || !info.adb || !info.emulator) {
    return h("div", { class: "pad" }, h("div", { class: "card", style: "display:flex;flex-direction:column;gap:8px" }, h("b", {}, "Android SDK not found"),
      h("p", { class: "hint" }, "Install Android Studio, open the SDK Manager and install “Android SDK Platform-Tools” and “Android Emulator”, then create a virtual device in Device Manager. Reload this page afterwards. You can also set ANDROID_HOME before starting the workbench.")));
  }
  const expo = info.kind === "expo";
  let serial = store.get("serial:" + proj.name, "");
  let size = null, busy = false;
  const root = h("section", { class: "prevcol" });
  const q = (path) => `/api${base}/${path}${path.includes("?") ? "&" : "?"}app=${enc(ui.app)}`;
  const steps = { boot: ["Emulator booted", "idle", ""], install: ["App installed", "idle", ""], dev: ["Dev server running", "idle", ""], open: ["App open", "idle", ""] };
  if (!expo) { delete steps.dev; steps.open[0] = "App launched"; }
  const checklist = h("div", { class: "row", style: "flex-wrap:wrap;gap:6px" });
  const drawSteps = () => checklist.replaceChildren(...Object.values(steps).map(([t, s, m]) => h("span", { class: "mono", title: m, style: `font-size:11px;padding:3px 8px;border:1px solid var(--line);border-radius:12px;color:${s === "ok" ? "var(--green,#4c4)" : s === "err" ? "var(--red)" : s === "busy" ? "var(--amber)" : "var(--mute)"}` }, (s === "ok" ? "✓ " : s === "err" ? "✗ " : s === "busy" ? "… " : "○ ") + t + (m && s !== "ok" ? " · " + m : ""))));
  const setStep = (k, s, m = "") => { if (steps[k]) { steps[k][1] = s; steps[k][2] = m; drawSteps(); } };
  const errBox = h("div", { class: "card", style: "display:none;border-color:var(--red)" });
  const showErr = (msg, claude, extra = []) => { errBox.style.display = ""; errBox.replaceChildren(h("p", { class: "err" }, msg), h("div", { class: "row" }, claude && h("button", { class: "go", onclick: () => { draft(proj.name, claude); toast("Added to the chat box."); } }, "✦ fix with Claude"), ...extra)); };
  const clearErr = () => { errBox.style.display = "none"; errBox.replaceChildren(); };

  // device controls
  const avdSel = h("select", {}, info.avds.length ? info.avds.map((a) => h("option", {}, a)) : h("option", { value: "" }, "no virtual devices"));
  const savedAvd = store.get("avd:" + proj.name, ""); if (info.avds.includes(savedAvd)) avdSel.value = savedAvd;
  avdSel.onchange = () => store.set("avd:" + proj.name, avdSel.value);
  const winSel = h("select", { title: "Show the real emulator window as well, or run it only inside Workbench" }, h("option", { value: "window" }, "show emulator window"), h("option", { value: "inside" }, "inside Workbench only"));
  winSel.value = store.get("emuwin", "window"); winSel.onchange = () => store.set("emuwin", winSel.value);
  const devLine = h("span", { class: "hint mono" });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const alive = () => root.isConnected;
  const refresh = async () => { info = await api(base + "/status?serial=" + encodeURIComponent(serial)); };
  const pickDevice = () => {
    const ok = info.devices.filter((d) => d.state === "device");
    if (!ok.some((d) => d.serial === serial)) serial = (ok.find((d) => d.booted) || ok[0])?.serial || "";
    store.set("serial:" + proj.name, serial);
    const off = info.devices.filter((d) => d.state !== "device");
    devLine.textContent = serial ? `device ${serial}${ok.find((d) => d.serial === serial)?.avd ? " (" + ok.find((d) => d.serial === serial).avd + ")" : ""}` : "no device running";
    if (off.length && !serial) devLine.textContent += ` · ${off.map((d) => d.serial + " " + d.state).join(", ")} ignored`;
  };
  const bootDevice = async () => {
    await refresh(); pickDevice();
    if (serial && info.devices.find((d) => d.serial === serial)?.booted) { setStep("boot", "ok"); return true; }
    if (!serial) {
      if (!avdSel.value) { setStep("boot", "err", "no virtual device"); showErr("No Android virtual device exists yet. In Android Studio open Device Manager > Create Device, pick a phone and a system image, then reload this page.", null, [h("a", { class: "btn", target: "_blank", rel: "noopener", href: "https://developer.android.com/studio/run/managing-avds" }, "how to create one")]); return false; }
      setStep("boot", "busy", "starting " + avdSel.value);
      await api(base + "/boot", { method: "POST", body: { avd: avdSel.value, window: winSel.value === "window" } });
    }
    setStep("boot", "busy", "waiting for Android to finish starting");
    for (let i = 0; i < 90 && alive(); i++) {
      await sleep(2000); await refresh(); pickDevice();
      if (serial && info.devices.find((d) => d.serial === serial)?.booted) { setStep("boot", "ok"); startMirror(); return true; }
    }
    setStep("boot", "err", "timed out");
    showErr("The emulator did not finish starting in 3 minutes. It may be stuck or offline.", null, [h("button", { onclick: guard(reconnect) }, "reset adb connection")]);
    return false;
  };
  const reconnect = async () => { await api(base + "/reconnect", { method: "POST", body: {} }); toast("adb restarted"); await refresh(); pickDevice(); clearErr(); };

  // build log
  const bar = h("progress", { max: 100, value: 0, style: "width:100%;display:none" });
  const buildLog = h("div", { class: "console", style: "display:none;max-height:180px" });
  const buildHead = h("div", { class: "hint mono" });
  const cancelBtn = h("button", { class: "danger", style: "display:none", onclick: guard(async () => { await api(base + "/cancelbuild", { method: "POST", body: {} }); }) }, "cancel build");
  const runExpoBuild = async () => {
    setStep("install", "busy", "building (this can take 10-30 minutes the first time)");
    buildLog.style.display = ""; bar.style.display = ""; cancelBtn.style.display = "";
    await api(base + "/buildjob", { method: "POST", body: { serial } });
    let st;
    for (let i = 0; i < 900 && alive(); i++) { // up to ~30 minutes
      await sleep(2000);
      st = await api(base + "/buildjob");
      buildLog.textContent = st.log.join("\n"); buildLog.scrollTop = buildLog.scrollHeight;
      if (st.progress != null) bar.value = st.progress; else bar.removeAttribute("value");
      buildHead.textContent = `${Math.floor(st.seconds / 60)}m ${st.seconds % 60}s${st.progress != null ? " · " + st.progress + "%" : ""} · ${st.status}`;
      if (st.status !== "running") break;
    }
    cancelBtn.style.display = "none"; bar.style.display = "none";
    if (!st || st.status === "running") return false;
    if (st.status === "cancelled") { setStep("install", "err", "cancelled"); return false; }
    if (st.status !== "done") {
      setStep("install", "err", "Gradle build failed");
      const tail = st.log.slice(-40).join("\n");
      showErr("The native Android build failed. Last lines: " + (st.errors.slice(-3).join(" | ").slice(0, 400) || st.log.slice(-3).join(" | ")), `The Android build (npx expo run:android) failed. Find the cause and fix it (explain first).\n\n${tail}`);
      return false;
    }
    return true;
  };
  const runGradleBuild = async () => {
    setStep("install", "busy", "Gradle build"); buildLog.style.display = ""; buildLog.textContent = "";
    await sse(q("build"), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }, (e) => { if (e.error) buildLog.textContent += e.error + "\n"; if (e.line != null) { buildLog.textContent += e.line + "\n"; buildLog.scrollTop = buildLog.scrollHeight; } if (e.done) buildLog.textContent += e.code === 0 ? "\n✓ build and install finished\n" : `\n✗ build failed (exit ${e.code})\n`; });
    if (buildLog.textContent.includes("✓")) return true;
    setStep("install", "err", "Gradle build failed");
    showErr("The Gradle build failed. See the log above.", `The Gradle build failed. Fix the cause.\n\n${buildLog.textContent.split("\n").slice(-40).join("\n")}`);
    return false;
  };
  const metro = async () => {
    setStep("dev", "busy", "starting Metro");
    let s = await api(`/projects/${proj.name}/preview/start`, { method: "POST", body: { mode: "devclient" } });
    for (let i = 0; i < 60 && alive() && !(s.running && s.url) && !s.error; i++) { await sleep(1500); s = await api(`/projects/${proj.name}/preview`); }
    if (s.error || !s.running) { setStep("dev", "err", "Metro stopped"); showErr(s.error || "Metro did not start.", `Metro (npx expo start --dev-client) did not start. Fix it.\n\n${s.log.slice(-25).join("\n")}`); return null; }
    setStep("dev", "ok", s.url);
    return Number(new URL(s.url).port) || 8081;
  };
  const openApp = async (port) => {
    setStep("open", "busy");
    const r = await api(base + "/opendev", { method: "POST", body: { serial, port } });
    if (!r.ok) { setStep("open", "err", "could not open"); showErr("Could not open the app on the device: " + r.output, null); return false; }
    setStep("open", "ok"); return true;
  };
  const run = async (forceBuild) => {
    if (busy) return; busy = true; runBtn.disabled = true; clearErr();
    try {
      if (!(await bootDevice())) return;
      await refresh();
      if (expo) {
        if (!info.appId) { setStep("install", "err", "no package"); showErr("Could not find the Android package name. Add expo.android.package to app.json, or run the native build once."); return; }
        const installed = !forceBuild && info.installed;
        if (installed) setStep("install", "ok", "already installed");
        else {
          if (!info.expo.hasAndroidDir && !info.expo.package) { setStep("install", "err", "no android package"); showErr("app.json needs expo.android.package before the native app can be built."); return; }
          if (!(await runExpoBuild())) return;
          setStep("install", "ok");
        }
        const port = await metro(); if (!port) return;
        await openApp(port);
      } else {
        if (!info.gradle) { setStep("install", "err", "no gradlew"); showErr("No gradlew yet. Ask Claude in chat to scaffold the Android project first."); return; }
        if (!(await runGradleBuild())) return;
        setStep("install", "ok"); setStep("open", "busy");
        await api(base + "/input", { method: "POST", body: { serial, action: "home" } }).catch(() => {});
        const r = await api(base + "/launch", { method: "POST", body: { serial } });
        setStep("open", r.ok ? "ok" : "err", r.ok ? "" : "launch failed");
      }
    } catch (e) {
      const m = e.message || String(e);
      setStep("boot", steps.boot[1] === "ok" ? "ok" : "err", /offline|no devices|device not found|closed/i.test(m) ? "device offline" : "");
      showErr(/offline|no devices|not found/i.test(m) ? "The device went offline. Restarting the adb connection usually fixes it." : m, null, [h("button", { onclick: guard(reconnect) }, "reset adb connection")]);
    } finally { busy = false; runBtn.disabled = false; setTimeout(shot, 800); }
  };
  const runBtn = h("button", { class: "go", onclick: () => run(false) }, expo ? "▶ run on emulator" : "▶ build, install and run");
  const rebuildBtn = expo ? h("button", { title: "Run the native Gradle build again", onclick: () => run(true) }, "rebuild") : null;

  // screen mirror
  const screen = h("img", { alt: "Device screen", draggable: false, style: "max-width:300px;width:100%;outline:8px solid var(--line);border-radius:26px;background:#000;cursor:crosshair;display:none;user-select:none" });
  const empty = h("div", { class: "card hint", style: "width:280px;height:420px;display:flex;align-items:center;justify-content:center;text-align:center;padding:16px" }, "No device running. Press “run on emulator” or Boot.");
  let shotBusy = false, mirrorOn = false;
  const shot = () => new Promise((resolve) => {
    if (!serial || shotBusy || !alive()) return resolve();
    shotBusy = true;
    screen.onload = () => { shotBusy = false; screen.style.display = "block"; empty.style.display = "none"; resolve(); };
    screen.onerror = () => { shotBusy = false; screen.style.display = "none"; empty.style.display = ""; resolve(); };
    screen.src = `/api${base}/screenshot?serial=${encodeURIComponent(serial)}&app=${enc(ui.app)}&t=${Date.now()}`;
  });
  const startMirror = () => {
    if (mirrorOn) return; mirrorOn = true;
    (async () => { while (alive()) { if (!document.hidden && serial) await shot(); await sleep(document.hidden ? 1000 : 350); } })();
  };
  const call = (body) => api(`${base}/input`, { method: "POST", body: { serial, ...body } });
  const pt = (ev) => { const r = screen.getBoundingClientRect(); return [((ev.clientX - r.left) / r.width) * size.w, ((ev.clientY - r.top) / r.height) * size.h]; };
  let down = null;
  screen.addEventListener("mousedown", guard(async (ev) => { ev.preventDefault(); if (!size) size = await api(`${base}/size?serial=${encodeURIComponent(serial)}`); if (!size?.w) return; down = { p: pt(ev), t: Date.now(), cx: ev.clientX, cy: ev.clientY }; }));
  screen.addEventListener("mouseup", guard(async (ev) => {
    if (!down || !size?.w) return; const d = down; down = null;
    const moved = Math.hypot(ev.clientX - d.cx, ev.clientY - d.cy) > 8, [x, y] = pt(ev);
    await call(moved ? { action: "swipe", x: d.p[0], y: d.p[1], x2: x, y2: y, ms: Math.min(800, Date.now() - d.t) } : { action: "tap", x: d.p[0], y: d.p[1] });
    setTimeout(shot, 250);
  }));
  const press = (action) => guard(async () => { await call({ action }); if (action === "rotate") size = null; setTimeout(shot, 400); });
  const txt = h("input", { placeholder: "type text into the focused field", class: "grow", onkeydown: (e) => { if (e.key === "Enter") sendTxt(); } });
  const sendTxt = guard(async () => { if (!txt.value) return; await call({ action: "text", text: txt.value }); txt.value = ""; setTimeout(shot, 300); });

  // logcat
  const logLines = [], logBox = h("div", { class: "console", style: "max-height:260px" }), crash = h("div", {});
  let appOnly = true, logCtl = null;
  const isErr = (l) => /\sE[\/ ]|FATAL|Exception/.test(l);
  const mine = (l) => !appOnly || /ReactNative|AndroidRuntime|FATAL|DEBUG|libc|ExpoModules/.test(l) || (info.appId && l.includes(info.appId));
  const drawLog = () => {
    if (!alive()) return;
    const ls = logLines.filter(mine).slice(-250);
    logBox.replaceChildren(...ls.map((l) => h("div", { style: "color:" + (isErr(l) ? "var(--red)" : "var(--mute)") }, l)));
    logBox.scrollTop = logBox.scrollHeight;
    const errs = ls.filter(isErr);
    crash.replaceChildren(...(errs.length ? [h("div", { class: "card row", style: "border-color:var(--blue)" }, h("div", { class: "grow" }, `${errs.length} error line${errs.length > 1 ? "s" : ""} in the log.`),
      h("button", { class: "go", onclick: () => draft(proj.name, `My Android app crashed or logged errors. Find the cause in the code and propose a fix (explain first).\n\nLogcat errors:\n${errs.slice(-25).join("\n")}`) }, "✦ fix with Claude"))] : []));
  };
  const logs = h("details", {}, h("summary", { class: "lbl", style: "cursor:pointer" }, "Logcat (app only)"),
    h("label", { class: "hint row" }, h("input", { type: "checkbox", checked: true, onchange: (e) => { appOnly = e.target.checked; drawLog(); } }), "only lines about this app, React Native and crashes"), logBox, crash);
  const startLog = () => {
    if (logCtl || !serial) return;
    logCtl = ownController();
    sse(`/api${base}/logcat?serial=${encodeURIComponent(serial)}&app=${enc(ui.app)}`, {}, (e) => { if (e.line != null) { logLines.push(e.line); if (logLines.length > 2000) logLines.shift(); } }, logCtl.signal).catch(() => {}).finally(() => { logCtl = null; });
  };
  const t = setInterval(() => { if (!alive()) return clearInterval(t); if (logs.open && !document.hidden) { startLog(); drawLog(); } }, 1500); intervals.push(t);

  root.append(
    h("div", { class: "row" }, h("span", { class: "lbl", style: "margin:0" }, expo ? "Android emulator · Expo dev client" : "Android emulator"), h("span", { style: "margin-left:auto" }, devLine)),
    checklist,
    h("div", { class: "row" }, avdSel, winSel),
    h("div", { class: "row" }, runBtn, rebuildBtn,
      h("button", { onclick: guard(async () => { if (!avdSel.value) return toast("Create a virtual device in Android Studio first."); await bootDevice(); }) }, "boot"),
      h("button", { onclick: guard(async () => { await api(base + "/stop", { method: "POST", body: { serial } }); setStep("boot", "idle"); toast("Stopping"); }) }, "stop"),
      expo && h("button", { onclick: guard(async () => { await api(`/projects/${proj.name}/preview/stop`, { method: "POST", body: {} }); setStep("dev", "idle"); }) }, "stop Metro"),
      h("button", { onclick: guard(reconnect), title: "adb kill-server, then start it again" }, "reconnect")),
    errBox, h("div", { class: "row" }, buildHead, cancelBtn), bar, buildLog,
    h("div", { style: "display:flex;flex-direction:column;align-items:center;gap:8px" },
      h("div", { class: "row", style: "justify-content:center" }, [["back", "back"], ["home", "home"], ["recents", "recents"], ["rotate", "rotate"]].map(([a, tx]) => h("button", { onclick: press(a) }, tx))),
      empty, screen, h("div", { class: "hint mono" }, "click to tap · drag to swipe")),
    h("div", { class: "row" }, txt, h("button", { onclick: sendTxt }, "type"), h("button", { onclick: press("enter") }, "enter")),
    logs, h("div", { class: "hint mono" }, "SDK " + info.sdk + (info.appId ? " · " + info.appId : "")));
  drawSteps(); pickDevice();
  const cur = info.devices.find((d) => d.serial === serial);
  setTimeout(() => { if (cur?.booted) { setStep("boot", "ok"); if (info.installed != null) setStep("install", info.installed ? "ok" : "idle", info.installed ? "" : "not installed yet"); startMirror(); }
    else if (info.managedAvd) bootDevice().catch(() => {}); }, 50);
  return root;
}

// ---------- settings ----------
async function viewSettings(main) {
  const [sys, accs] = await Promise.all([api("/system"), api("/accounts")]);
  const info = {
    github: ["GitHub", "https://github.com/settings/personal-access-tokens/new", "A fine-grained token with Pull requests: read/write, Contents: read, Actions: read on the repos you use."],
    supabase: ["Supabase", "https://supabase.com/dashboard/account/tokens", "A personal access token. The workbench reads through Supabase's read-only endpoint and only writes after you unlock changes."],
    cloudflare: ["Cloudflare", "https://dash.cloudflare.com/profile/api-tokens", "An API token with Account Settings: Read, Workers Scripts: Read and Cloudflare Pages: Read."],
  };
  const cards = Object.entries(info).map(([p, [name, link, help]]) => {
    const a = accs.accounts[p];
    const tok = h("input", { type: "password", placeholder: "paste token", autocomplete: "off", class: "grow" });
    return h("div", { class: "card", style: "display:flex;flex-direction:column;gap:8px" },
      h("div", { class: "row" }, h("b", {}, name), h("span", { class: "mono " + (a.connected ? "ok" : "hint"), style: "margin-left:auto" }, a.connected ? "● " + a.label : "○ not connected")),
      a.connected ? h("div", { class: "row" }, h("button", { class: "danger", onclick: guard(async () => { if (confirm(`Disconnect ${name}?`)) { await api("/accounts/" + p, { method: "DELETE" }); await render(); } }) }, "disconnect"))
        : [h("p", { class: "hint" }, help), h("div", { class: "row" }, tok, h("button", { class: "go", onclick: guard(async () => { await api("/accounts/" + p, { method: "PUT", body: { token: tok.value } }); toast(name + " connected"); await render(); }) }, "connect")),
          h("a", { href: link, target: "_blank", rel: "noopener", class: "hint" }, "create a token →")]);
  });
  main.append(topbar(null, "Settings"), h("div", { class: "pad", style: "max-width:760px" },
    h("div", {}, h("div", { class: "lbl", style: "margin:0" }, "Accounts · one each, shared by all projects"), h("p", { class: "hint" }, `Tokens are stored in: ${accs.storage}. They are never written to project files or sent anywhere except the service they belong to.`)),
    ...cards,
    await csSettingsCard(accs.storage),
    await modelsCard(),
    h("div", { class: "card" }, h("div", { class: "lbl", style: "margin-top:0" }, "System check"),
      sys.map((s) => h("div", { class: "row mono", style: "padding:4px 0" }, h("span", { class: s.ok ? "ok" : "warn" }, s.ok ? "✓" : "!"), s.name, h("span", { class: "hint", style: "margin-left:auto" }, s.detail))),
      h("p", { class: "hint" }, "The Claude CLI must be installed and logged in with your subscription (run “claude” once in a terminal).")),
    h("div", { class: "card" }, h("div", { class: "lbl", style: "margin-top:0" }, "Where things live"),
      h("p", { class: "hint mono" }, "Projects, config and the database audit log: ~/ClaudeWorkbench"))));
}


// CreatorSphere: crew picker + PIN. The PIN goes to the keychain; the login token stays in server memory.
async function modelsCard() {
  const data = await api("/models");
  const opts = ["sonnet", "haiku", "opus", "claude-fable-5-1", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"];
  const row = (c) => {
    const sel = h("select", { onchange: guard(async () => { await api("/models", { method: "PUT", body: { id: c.id, model: sel.value } }); toast("Saved"); }) },
      h("option", { value: "" }, `Default (${c.default})`), opts.map((m) => h("option", { value: m, selected: m === c.override }, m)));
    return h("div", { class: "row", style: "padding:4px 0" }, h("b", { style: "min-width:92px" }, c.label), h("span", { class: "hint grow" }, c.jobs), sel);
  };
  return h("div", { class: "card", style: "display:flex;flex-direction:column;gap:4px" },
    h("div", { class: "lbl", style: "margin-top:0" }, "Models"), data.classes.map(row),
    h("p", { class: "hint" }, "A model you pick in a chat or an agent beats these."));
}

async function csSettingsCard(storage) {
  const s = await api("/creatorsphere");
  const err = h("p", { class: "err" });
  const crew = h("select", { class: "grow" }, h("option", { value: "" }, "Loading crew…"));
  const crewHint = h("span", { class: "hint" });
  const pin = h("input", { type: "password", inputmode: "numeric", maxlength: 6, autocomplete: "off", placeholder: "6-digit PIN" });
  const repo = h("input", { class: "grow", value: s.repo });
  const site = h("input", { class: "grow", value: s.site, placeholder: "https://your-site.example" });
  if (!s.connected) api("/creatorsphere/crew").then((list) => {
    crew.replaceChildren(h("option", { value: "" }, "Pick your name"), ...list.map((c) => h("option", { value: c.id }, c.name)));
    if (s.crewId) crew.value = s.crewId;
  }).catch(() => { crew.replaceChildren(h("option", { value: "" }, "—")); crewHint.textContent = "Couldn't load the crew list."; });
  const save = async () => {
    err.textContent = "";
    try {
      const r = await api("/creatorsphere", { method: "PUT", body: { crewId: s.connected ? s.crewId : crew.value, pin: pin.value, repo: repo.value.trim(), site: site.value.trim() } });
      toast(s.connected ? "Saved" : "Connected as " + r.crewName); await render();
    } catch (e) { err.textContent = e.message; }
  };
  return h("div", { class: "card", style: "display:flex;flex-direction:column;gap:8px" },
    h("div", { class: "row" }, h("b", {}, "CreatorSphere"), h("span", { class: "mono " + (s.connected ? "ok" : "hint"), style: "margin-left:auto" }, s.connected ? "● " + s.crewName : "○ not connected")),
    s.connected
      ? [s.pinRejected && h("p", { class: "err" }, "CreatorSphere refused the saved PIN. Enter the new PIN below to try again."),
          h("label", {}, "New PIN (leave blank to keep)", pin),
          h("div", { class: "row" }, h("button", { class: "danger", onclick: guard(async () => { if (confirm("Disconnect CreatorSphere?")) { await api("/creatorsphere", { method: "DELETE" }); await render(); } }) }, "disconnect"))]
      : [h("label", {}, "CREW", h("div", { class: "row" }, crew, crewHint)), h("label", {}, "PIN", pin)],
    h("label", {}, "CreatorSphere site folder", repo, h("span", { class: "hint" }, "Using: " + s.repo)),
    h("label", {}, "Site address (optional)", site),
    err,
    h("div", { class: "row" }, h("span", { class: "hint grow" }, `Your PIN is kept in ${storage}. The login token stays in memory only.`), h("button", { class: "go", onclick: save }, s.connected ? "save" : "connect")));
}


// ---------- CreatorSphere Products and Demos (scoped to the connected crew member) ----------
// Raw upload (file body) to a CreatorSphere route; same error shape as api().
const fmtBytes = (n) => (n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB");
async function csUpload(path, file) {
  const res = await fetch("/api/creatorsphere/" + path, { method: "POST", body: file });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}
const pickFile = (accept) => new Promise((resolve) => {
  const f = h("input", { type: "file", accept, style: "display:none" });
  f.onchange = () => { resolve(f.files[0] || null); f.remove(); };
  document.body.append(f); f.click();
});
async function csCatalog(main, title, hint) {
  main.append(h("div", { class: "pad" }, h("h1", {}, title), h("p", { class: "hint" }, hint)));
  const s = await api("/creatorsphere").catch(() => ({ connected: false }));
  if (!s.connected) { main.firstChild.append(h("p", {}, "Connect CreatorSphere in Settings first. ", h("a", { href: "#/settings" }, "Open Settings"))); return null; }
  return { ...(await api("/creatorsphere/catalog")), crewId: s.crewId };
}
const linkedDemos = (cat, id) => (cat.demos || []).filter((d) => d.project_id === id);

async function viewProducts(main) {
  const cat = await csCatalog(main, "Products", "Your CreatorSphere listings and portfolio entries, in the default format. Only items you're on show here.");
  if (!cat) return;
  const section = (kind, label, rows) => h("div", { style: "margin-top:18px" },
    h("div", { class: "row" }, h("h2", { class: "grow" }, label), h("button", { class: "go", onclick: () => openItemEditor(kind, null, cat) }, "+ new")),
    rows == null ? h("p", { class: "err" }, "Couldn't load these from CreatorSphere.")
      : rows.length ? h("div", { class: "grid", style: "margin-top:10px" }, rows.map((r) => h("button", { class: "proj-card", onclick: () => openItemEditor(kind, r, cat) },
          h("b", {}, kind === "product" ? r.name : r.title),
          h("span", { class: "hint mono" }, [r.published ? "live" : "draft", r.has_page ? "custom page" : "default page",
            kind === "project" ? `${linkedDemos(cat, r.id).length} demos` : null].filter(Boolean).join(" · ")))))
      : h("p", { class: "hint" }, "None yet."));
  main.firstChild.append(section("product", "Listings", cat.products), section("project", "Portfolio", cat.projects));
}

function openItemEditor(kind, row, cat, onSaved) {
  const isP = kind === "product";
  const d = row ? structuredClone(row) : isP ? { name: "", cat: "", price_amount: "", price_from: false, digital: false, blurb: "", description: "", specs: [], images: [], makers: [] } : { title: "", client: "", year: "", blurb: "", image: null, services: [], crew: [] };
  let changed = false;
  const dlg = h("dialog", { style: "width:min(680px,94vw);max-height:90vh;overflow:auto" });
  const err = h("p", { class: "err" });
  const fail = (e) => { err.textContent = e.message; };
  const text = (key, label, props = {}) => h("label", {}, label, h(props.rows ? "textarea" : "input", { ...props, value: d[key] ?? "", oninput: (e) => { d[key] = e.target.value; } }));
  const check = (key, label) => h("label", { class: "check" }, h("input", { type: "checkbox", checked: !!d[key], onchange: (e) => { d[key] = e.target.checked; } }), label);
  const multi = (key, label, opts) => h("div", {}, h("div", { class: "lbl" }, label), h("div", { class: "checks" }, opts.map(([id, name]) => {
    const self = (key === "makers" || key === "crew") && id === cat.crewId;
    return h("label", { class: "check" }, h("input", { type: "checkbox", checked: self || (d[key] || []).includes(id), disabled: self,
      onchange: (e) => { d[key] = e.target.checked ? [...(d[key] || []), id] : (d[key] || []).filter((x) => x !== id); } }), name);
  })));
  const addPhoto = async (set) => {
    const f = await pickFile(".jpg,.jpeg,image/jpeg"); if (!f) return;
    err.textContent = "Uploading…";
    try { set((await csUpload("image?kind=" + kind, f)).url); err.textContent = ""; draw(); } catch (e) { fail(e); }
  };
  const thumb = (url, onRemove) => h("span", { class: "thumb" }, h("img", { src: url, alt: "" }), h("button", { type: "button", class: "sm", title: "Remove photo", onclick: onRemove }, "×"));
  const specsBox = () => h("div", {}, h("div", { class: "lbl" }, "Specs"),
    ...d.specs.map((sp, i) => h("div", { class: "row", style: "flex-wrap:nowrap;margin-bottom:6px" },
      h("input", { placeholder: "label", value: sp.k, maxlength: 30, oninput: (e) => { sp.k = e.target.value; } }),
      h("input", { placeholder: "value", value: sp.v, maxlength: 140, oninput: (e) => { sp.v = e.target.value; } }),
      h("button", { type: "button", class: "sm", title: "Remove row", onclick: () => { d.specs.splice(i, 1); draw(); } }, "×"))),
    d.specs.length < 8 && h("button", { type: "button", class: "sm", onclick: () => { d.specs.push({ k: "", v: "" }); draw(); } }, "+ row"));
  const fields = () => isP ? [
    text("name", "Name", { maxlength: 60 }),
    h("div", { class: "row", style: "align-items:flex-end" }, h("div", { class: "grow" }, text("price_amount", "Price (£)", { inputmode: "decimal", placeholder: "24 or 4.99" })), check("price_from", "from"), check("digital", "digital")),
    h("label", {}, "Category", h("select", { onchange: (e) => { d.cat = e.target.value; } }, h("option", { value: "" }, "Pick a category"),
      cat.categories.map((c) => h("option", { value: c.id, selected: c.id === d.cat }, c.label)))),
    text("blurb", "Blurb (short description)", { maxlength: 200 }),
    text("description", "Full description", { rows: 4, maxlength: 1500 }),
    specsBox(),
    h("div", {}, h("div", { class: "lbl" }, "Photos"), h("div", { class: "thumbs" }, d.images.map((u, i) => thumb(u, () => { d.images.splice(i, 1); draw(); })),
      d.images.length < 12 && h("button", { type: "button", class: "sm", onclick: () => addPhoto((u) => d.images.push(u)) }, "+ photo"))),
    multi("makers", "Makers", cat.crew.map((c) => [c.id, c.name])),
  ] : [
    text("title", "Title", { maxlength: 60 }),
    h("div", { class: "row" }, h("div", { class: "grow" }, text("client", "Client", { maxlength: 60 })), h("div", { style: "width:110px" }, text("year", "Year", { placeholder: "2026", maxlength: 4 }))),
    text("blurb", "Blurb", { rows: 3, maxlength: 240 }),
    h("div", {}, h("div", { class: "lbl" }, "Photo"), h("div", { class: "thumbs" }, d.image ? thumb(d.image, () => { d.image = null; draw(); }) : null,
      h("button", { type: "button", class: "sm", onclick: () => addPhoto((u) => { d.image = u; }) }, d.image ? "replace photo" : "+ photo"))),
    multi("services", "Services", cat.services.map((s) => [s.id, s.name])),
    multi("crew", "Crew", cat.crew.map((c) => [c.id, c.name])),
  ];
  const run = async (fn) => { err.textContent = ""; try { await fn(); changed = true; draw(); } catch (e) { fail(e); } };
  const save = (publish) => run(async () => {
    const r = await api("/creatorsphere/save", { method: "POST", body: { kind, id: row?.id || null, data: d, publish } });
    const fresh = !row?.id;
    row = r; Object.assign(d, r);
    if (fresh && onSaved) { const f = onSaved; onSaved = null; await f(r); }
    toast(publish === true ? "Published" : publish === false ? "Unpublished" : "Saved");
  });
  const q = () => `kind=${kind}&id=${enc(row.id)}`;
  const pageRow = () => row && h("div", { class: "card", style: "display:flex;flex-direction:column;gap:6px" },
    h("div", { class: "row" }, h("b", { class: "grow" }, "Custom page"), h("span", { class: "mono hint" }, row.has_page ? "custom page" : "default page")),
    h("div", { class: "row" },
      h("button", { type: "button", onclick: () => run(async () => { const f = await pickFile(".html,.htm,text/html"); if (!f) return; const r = await csUpload("page?" + q(), f); row.has_page = true; for (const w of r.warnings || []) toast(w); }) }, "set from file…"),
      row.has_page && h("button", { type: "button", class: "danger", onclick: () => confirm("Clear the custom page? The default page shows instead.") && run(async () => { await api("/creatorsphere/page?" + q(), { method: "DELETE" }); row.has_page = false; }) }, "clear")),
    h("p", { class: "hint", style: "margin:0" }, "Designing a custom page? Start a project from the Product listing or Portfolio template."));
  const demosRow = () => !isP && row && h("div", {}, h("div", { class: "lbl" }, "Demos for this entry (workbench only)"),
    linkedDemos(cat, row.id).length ? h("div", { class: "row" }, linkedDemos(cat, row.id).map((x) => h("a", { class: "chip", href: "#/demos", onclick: () => dlg.close() }, x.title)))
      : h("p", { class: "hint", style: "margin:0" }, "None linked. Link one in Demos."));
  const draw = () => dlg.replaceChildren(
    h("h2", {}, row ? (isP ? "Edit listing" : "Edit portfolio entry") : (isP ? "New listing" : "New portfolio entry")),
    row && h("p", { class: "hint mono" }, row.published ? "● live" : "○ draft"),
    h("form", { style: "display:flex;flex-direction:column;gap:12px;margin-top:12px", onsubmit: (e) => e.preventDefault() }, ...fields(), pageRow(), demosRow(), err,
      h("div", { class: "row" },
        row && h("button", { type: "button", class: "danger", onclick: () => confirm(`Delete "${row.name || row.title}"? This can't be undone.`) && run(async () => { await api(`/creatorsphere/item?${q()}`, { method: "DELETE" }); dlg.close(); }) }, "delete"),
        h("span", { class: "grow" }),
        h("button", { type: "button", onclick: () => dlg.close() }, "close"),
        row?.published ? h("button", { type: "button", onclick: () => save(false) }, "unpublish") : h("button", { type: "button", onclick: () => save(true) }, "publish"),
        h("button", { type: "button", class: "go", onclick: () => save() }, "save"))));
  draw();
  dlg.addEventListener("close", () => { dlg.remove(); if (changed) render(); });
  document.body.append(dlg); dlg.showModal();
}

async function viewDemos(main) {
  const cat = await csCatalog(main, "Demos", "Client demos on CreatorSphere. Link one to a portfolio entry, or leave it standalone; links show here in Workbench.");
  if (!cat) return;
  const box = main.firstChild;
  if (!cat.demos) { box.append(h("p", { class: "err" }, "Demos aren't available on CreatorSphere yet.")); return; }
  const projects = cat.projects || [];
  // Before 0009 the demo rows have no project_id key at all.
  if (cat.demos.some((x) => "project_id" in x)) delete sessionStorage.noLink0009; // migration 0009 is in
  const noLink = (cat.demos.length > 0 && cat.demos.every((x) => !("project_id" in x))) || sessionStorage.noLink0009 === "1";
  const act = (action, id, arg) => guard(async () => { await api("/creatorsphere/demo", { method: "POST", body: { action, id, arg } }); await render(); });
  const linkAct = (id, sel, old) => async () => {
    try { await api("/creatorsphere/demo", { method: "POST", body: { action: "link", id, arg: sel.value || null } }); await render(); }
    catch (e) { sel.value = old; toast(e.message); if (/migration 0009/.test(e.message)) { sessionStorage.noLink0009 = "1"; await render(); } }
  };
  const entrySelect = (value, onchange) => h("select", { onchange }, h("option", { value: "" }, "standalone"),
    projects.map((p) => h("option", { value: p.id, selected: p.id === value }, p.title)));
  // New demo
  const title = h("input", { maxlength: 80, placeholder: "Pitch for Acme" });
  const emails = h("input", { placeholder: "client@example.com, other@example.com" });
  const entry = entrySelect("", null);
  const msg = h("p", { class: "err" });
  const create = async () => {
    msg.textContent = "";
    const f = await pickFile(".html,.htm,text/html"); if (!f) return;
    try {
      const r = await csUpload(`demo-upload?title=${enc(title.value.trim())}&emails=${enc(emails.value)}&project_id=${enc(entry.value)}`, f);
      toast("Demo published"); for (const w of r?.warnings || []) toast(w);
      await render();
    } catch (e) { msg.textContent = e.message; }
  };
  box.append(h("div", { class: "card", style: "display:flex;flex-direction:column;gap:8px;margin-top:14px" }, h("div", { class: "lbl", style: "margin:0" }, "+ new demo"),
    h("div", { class: "row" }, h("label", { class: "grow" }, "Title", title), noLink ? h("span", { class: "hint grow" }, "Linking needs migration 0009.") : h("label", { class: "grow" }, "For", entry)),
    h("label", {}, "Share with (optional)", emails), msg,
    h("div", { class: "row", style: "justify-content:flex-end" }, h("button", { class: "go", onclick: create }, "pick .html and publish"))));
  const when = (t) => (t ? new Date(t).toLocaleString() : "");
  const card = (dm) => {
    const email = h("input", { placeholder: "client@example.com", class: "grow" });
    const linked = projects.find((p) => p.id === dm.project_id);
    return h("div", { class: "card", style: "display:flex;flex-direction:column;gap:8px" },
      h("div", { class: "row" }, h("b", { class: "grow" }, dm.title), h("span", { class: "mono hint" }, linked ? "for " + linked.title : "standalone")),
      h("div", { class: "hint mono" }, `updated ${when(dm.updated_at)} · ${dm.expires_at ? "expires " + when(dm.expires_at) : "no expiry"}`),
      h("div", { class: "row" }, (dm.shares || []).length ? dm.shares.map((e) => h("span", { class: "chip" }, e, " ", h("button", { class: "sm", title: "Unshare " + e, onclick: act("unshare", dm.id, e) }, "×")))
        : h("span", { class: "hint" }, "Not shared yet.")),
      h("div", { class: "row", style: "flex-wrap:nowrap" }, email, h("button", { onclick: () => act("share", dm.id, email.value.trim())() }, "share")),
      h("div", {}, h("div", { class: "lbl" }, "Views"), (dm.views || []).length
        ? h("div", { class: "hint mono" }, dm.views.slice(0, 5).map((v) => h("div", {}, `${v.email} · ${when(v.at)}`)))
        : h("span", { class: "hint" }, "No views yet.")),
      h("div", { class: "row" }, noLink ? h("span", { class: "hint grow" }, "Linking needs migration 0009.") : h("label", { class: "grow" }, "Link to", entrySelect(dm.project_id || "", (e) => linkAct(dm.id, e.target, dm.project_id || "")())),
        h("button", { class: "danger", style: "align-self:flex-end", onclick: () => confirm(`Revoke "${dm.title}"? Clients lose access and this can't be undone.`) && act("revoke", dm.id)() }, "revoke")));
  };
  box.append(cat.demos.length ? h("div", { class: "grid", style: "margin-top:14px;grid-template-columns:repeat(auto-fill,minmax(320px,1fr))" }, cat.demos.map(card))
    : h("p", { class: "hint", style: "margin-top:14px" }, "No demos yet."));
}


render();

// Dev hook: #/chat-demo feeds canned stream-json events through the real chat renderer (no tokens spent).
async function chatDemo() {
  const main = $("#main"), msgs = h("div", { class: "msgs" });
  main.replaceChildren(h("div", { class: "chatcol", style: "max-width:560px;height:100vh;display:flex;flex-direction:column;margin:0 auto" }, h("div", { class: "msgslot" }, msgs)));
  const cv = chatView(msgs, { onTodos: () => {} });
  cv.user("Add a dark mode toggle"); cv.begin();
  const evs = demoEvents();
  for (const ev of evs) cv.feed(ev);
  cv.end(true);
  setTimeout(() => { for (const b of msgs.querySelectorAll(".tool2:not(.task) .thead")) b.click(); }, 50);
}
