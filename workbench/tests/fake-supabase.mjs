// A tiny stand-in for the CreatorSphere Supabase project (PostgREST RPCs and
// Storage uploads), so the tests never touch the live database.
// Usage: const f = await startFake(); process.env.CREATORSPHERE_URL = f.url;

import http from "node:http";

const fail = (error, message) => ({ ok: false, error, message });
const SESSION = fail("session", "Your session has ended. Log in again.");
export const CREW_ID = "11111111-2222-4333-8444-555555555555"; // a UUID, so the Settings connect flow works against the fake

export async function startFake() {
  const calls = [];
  const state = { pin: "123456", tokens: new Set(), demos: [], products: [], projects: [], uploads: new Map(), failUpload: false, forced: {} };
  let n = 0;
  const upsert = (list, row) => { const i = list.findIndex((x) => x.id === row.id); if (i < 0) list.push(row); else list[i] = row; };
  const demoOp = (a, fn) => {
    const d = state.demos.find((x) => x.id === a.p_id);
    if (!d) return fail("forbidden", "That demo isn't yours.");
    return fn(d) || { ok: true, demo: d };
  };
  // Like 0008: a save without the custom_html key keeps the page; '' or null clears it.
  const saveRow = (list, a, name) => {
    const prev = list.find((x) => x.id === a.p_id) || {};
    const row = { ...a.p_data, id: a.p_id || String(a.p_data[name] || "item").toLowerCase().replace(/[^a-z0-9]+/g, "-") + "-" + ++n, published: a.p_publish,
      custom_html: "custom_html" in a.p_data ? a.p_data.custom_html || null : prev.custom_html ?? null };
    upsert(list, row);
    return row;
  };

  const rpc = {
    crew_login: (a) => {
      if (a.p_pin !== state.pin) return fail("wrong_pin", "Wrong PIN. 3 tries left.");
      const t = "t" + ++n;
      state.tokens.add(t);
      return { ok: true, crew_id: a.p_crew, token: t };
    },
    crew_list_demos: () => ({ ok: true, demos: state.demos }),
    crew_demo_upload_ticket: () => ({ ok: true, path: "demo/" + "a".repeat(24) + ".html" }),
    // Stateful like 0007 + 0009: an absent project_id key keeps the link.
    crew_save_demo: (a) => {
      const prev = state.demos.find((d) => d.id === a.p_id) || { project_id: null, shares: [], views: [] };
      const demo = { ...prev, ...a.p_data, id: a.p_id || "d" + ++n, revoked_at: null, has_file: true };
      if (!("project_id" in a.p_data)) demo.project_id = prev.project_id;
      delete demo.path;
      upsert(state.demos, demo);
      return { ok: true, demo };
    },
    crew_share_demo: (a) => {
      if (!String(a.p_email).includes("@")) return fail("invalid", "That doesn't look like an email address.");
      const d = state.demos.find((x) => x.id === a.p_id);
      if (!d) return { ok: true, demo: { id: a.p_id, shares: [a.p_email] } };
      d.shares = [...new Set([...(d.shares || []), a.p_email])];
      return { ok: true, demo: d };
    },
    crew_unshare_demo: (a) => demoOp(a, (d) => { d.shares = (d.shares || []).filter((e) => e !== a.p_email); }),
    crew_revoke_demo: (a) => demoOp(a, (d) => { d.revoked_at = d.revoked_at || new Date().toISOString(); d.has_file = false; }),
    crew_link_demo: (a) => {
      if (a.p_project_id && !state.projects.some((p) => p.id === a.p_project_id)) return fail("forbidden", "That portfolio entry isn't yours.");
      return demoOp(a, (d) => { if (d.revoked_at) return fail("invalid", "This demo was revoked. Make a new one."); d.project_id = a.p_project_id || null; });
    },
    crew_my_products: () => ({ ok: true, products: state.products }),
    crew_my_projects: () => ({ ok: true, projects: state.projects }),
    crew_save_product: (a) => ({ ok: true, product: saveRow(state.products, a, "name") }),
    crew_save_project: (a) => ({ ok: true, project: saveRow(state.projects, a, "title") }),
    crew_delete_product: (a) => { state.products = state.products.filter((x) => x.id !== a.p_id); return { ok: true }; },
    crew_delete_project: (a) => {
      state.projects = state.projects.filter((x) => x.id !== a.p_id);
      for (const d of state.demos) if (d.project_id === a.p_id) d.project_id = null;
      return { ok: true };
    },
    crew_upload_ticket: (a) => ({ ok: true, path: a.p_kind + "/" + "b".repeat(24) + "." + (a.p_ext || "jpg") }),
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks);
      const path = req.url.split("?")[0];
      const isRest = path.startsWith("/rest/");
      let body = raw;
      if (isRest) { try { body = raw.length ? JSON.parse(raw) : null; } catch { body = null; } }
      calls.push({ method: req.method, path, headers: req.headers, body });
      const send = (status, obj) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(obj)); };

      if (req.method === "GET" && path === "/rest/v1/crew") return send(200, [{ id: CREW_ID, name: "Ana" }]);
      if (req.method === "GET" && path === "/rest/v1/product_categories") return send(200, [{ id: "print", label: "3D printed" }, { id: "digital", label: "Digital" }]);
      if (req.method === "GET" && path === "/rest/v1/services") return send(200, [{ id: "web", name: "Websites" }, { id: "app", name: "Apps" }]);
      const m = path.match(/^\/rest\/v1\/rpc\/(\w+)$/);
      if (req.method === "POST" && m) {
        const fn = m[1];
        if (state.forced[fn]) return send(200, state.forced[fn]);
        if (fn !== "crew_login" && !state.tokens.has(body?.p_token)) return send(200, SESSION);
        if (!rpc[fn]) return send(404, { message: "Could not find the function public." + fn });
        return send(200, rpc[fn](body || {}));
      }
      const s = path.match(/^\/storage\/v1\/object\/(?:demos|media)\/(.+)$/);
      if (req.method === "POST" && s) {
        if (state.failUpload) return send(400, { statusCode: "400", error: "invalid_mime_type", message: "mime type not supported" });
        state.uploads.set(s[1], raw);
        return send(200, { Key: "demos/" + s[1] });
      }
      const pub = path.match(/^\/storage\/v1\/object\/public\/media\/(.+)$/);
      if (req.method === "GET" && pub && state.uploads.has(pub[1])) { res.writeHead(200, { "content-type": "image/jpeg" }); return res.end(state.uploads.get(pub[1])); }
      send(404, { message: "not found" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, calls, state, close: () => new Promise((r) => server.close(r)) };
}
