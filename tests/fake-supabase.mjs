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

  const rpc = {
    crew_login: (a) => {
      if (a.p_pin !== state.pin) return fail("wrong_pin", "Wrong PIN. 3 tries left.");
      const t = "t" + ++n;
      state.tokens.add(t);
      return { ok: true, crew_id: a.p_crew, token: t };
    },
    crew_list_demos: () => ({ ok: true, demos: state.demos }),
    crew_demo_upload_ticket: () => ({ ok: true, path: "demo/" + "a".repeat(24) + ".html" }),
    crew_save_demo: (a) => {
      const id = a.p_id || "d" + ++n;
      const demo = { id, ...a.p_data, revoked_at: null, has_file: true, shares: [] };
      delete demo.path;
      return { ok: true, demo };
    },
    crew_share_demo: (a) =>
      String(a.p_email).includes("@") ? { ok: true, demo: { id: a.p_id, shares: [a.p_email] } } : fail("invalid", "That doesn't look like an email address."),
    crew_my_products: () => ({ ok: true, products: state.products }),
    crew_my_projects: () => ({ ok: true, projects: state.projects }),
    crew_save_product: (a) => ({ ok: true, product: { ...a.p_data, id: a.p_id, custom_html: a.p_data.custom_html || null, published: a.p_publish } }),
    crew_save_project: (a) => ({ ok: true, project: { ...a.p_data, id: a.p_id, custom_html: a.p_data.custom_html || null, published: a.p_publish } }),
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
      const m = path.match(/^\/rest\/v1\/rpc\/(\w+)$/);
      if (req.method === "POST" && m) {
        const fn = m[1];
        if (state.forced[fn]) return send(200, state.forced[fn]);
        if (fn !== "crew_login" && !state.tokens.has(body?.p_token)) return send(200, SESSION);
        if (!rpc[fn]) return send(404, { message: "Could not find the function public." + fn });
        return send(200, rpc[fn](body || {}));
      }
      const s = path.match(/^\/storage\/v1\/object\/demos\/(.+)$/);
      if (req.method === "POST" && s) {
        if (state.failUpload) return send(400, { statusCode: "400", error: "invalid_mime_type", message: "mime type not supported" });
        state.uploads.set(s[1], raw);
        return send(200, { Key: "demos/" + s[1] });
      }
      send(404, { message: "not found" });
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${server.address().port}`;
  return { url, calls, state, close: () => new Promise((r) => server.close(r)) };
}
