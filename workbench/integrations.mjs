// GitHub, Supabase and Cloudflare: one account each, many projects.
// Base URLs can be overridden with env vars (the tests use a local mock).

import { getSecret, setSecret, deleteSecret } from "./secrets.mjs";

const API = {
  github: process.env.GITHUB_API || "https://api.github.com",
  supabase: process.env.SUPABASE_API || "https://api.supabase.com",
  cloudflare: process.env.CLOUDFLARE_API || "https://api.cloudflare.com/client/v4",
};
export const PROVIDERS = ["github", "supabase", "cloudflare"];
const err = (status, message) => Object.assign(new Error(message), { status });

async function call(provider, path, { method = "GET", body, token } = {}) {
  token = token ?? (await getSecret(provider));
  if (!token) throw err(400, `${provider} is not connected. Add a token in Settings.`);
  const headers = { authorization: `Bearer ${token}`, accept: "application/json" };
  if (provider === "github") { headers["x-github-api-version"] = "2022-11-28"; headers["user-agent"] = "claude-workbench"; }
  if (body) headers["content-type"] = "application/json";
  let res;
  try { res = await fetch(API[provider] + path, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(25000) }); }
  catch (e) { throw err(502, e?.name === "TimeoutError" ? `${provider} took too long to answer. Try again, or narrow the query.` : `Could not reach ${provider}: ${e.message}`); }
  const text = await res.text();
  let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) {
    const msg = data.message || data.errors?.[0]?.message || data.error || res.statusText;
    if (provider === "supabase") {
      if (res.status === 429) throw err(429, "Supabase is rate limiting requests. Wait a few seconds and try again.");
      if (/Failed to run sql query/i.test(String(msg))) {
        const lines = String(msg).replace(/^Failed to run sql query:\s*/i, "").split("\n").map((l) => l.trim()).filter(Boolean);
        const main = (lines[0] || "").replace(/^ERROR:\s*(\w+:\s*)?/, "");
        const hint = lines.find((l) => /^HINT:/i.test(l));
        throw err(400, `Query problem: ${main}${hint ? ". " + hint.replace(/^HINT:\s*/i, "") : ""}`);
      }
      if (res.status === 401 || res.status === 403) throw err(401, "Supabase did not accept the saved token. Reconnect Supabase in Settings.");
      if (res.status === 404) throw err(404, "Supabase could not find that project. Check the link in Project links.");
      if (res.status >= 500) throw err(502, "Supabase had a problem on its side. Try again in a moment.");
    }
    throw err(res.status === 401 || res.status === 403 ? 401 : 502, `${provider}: ${msg}`);
  }
  return data;
}

// Check a token before storing it; returns a short label to show in the UI.
async function verify(provider, token) {
  if (provider === "github") { const u = await call("github", "/user", { token }); return { label: u.login }; }
  if (provider === "supabase") { const p = await call("supabase", "/v1/projects", { token }); return { label: `${p.length} project${p.length === 1 ? "" : "s"}` }; }
  const v = await call("cloudflare", "/user/tokens/verify", { token });
  if (v.result?.status !== "active") throw err(401, "cloudflare: token is not active");
  const a = await call("cloudflare", "/accounts", { token });
  const acct = a.result?.[0];
  if (!acct) throw err(400, "cloudflare: token cannot see any account. Give it Account Settings: Read.");
  return { label: acct.name, accountId: acct.id };
}

export async function connect(provider, token, cfg) {
  if (!PROVIDERS.includes(provider)) throw err(404, "Unknown provider");
  token = String(token || "").trim();
  if (token.length < 8 || /\s/.test(token)) throw err(400, "That doesn't look like a token");
  const meta = await verify(provider, token);
  await setSecret(provider, token);
  cfg.accounts = { ...(cfg.accounts || {}), [provider]: meta };
  return meta;
}
export async function disconnect(provider, cfg) {
  if (!PROVIDERS.includes(provider)) throw err(404, "Unknown provider");
  await deleteSecret(provider);
  const a = { ...(cfg.accounts || {}) }; delete a[provider]; cfg.accounts = a;
}
export async function status(cfg) {
  const out = {};
  for (const p of PROVIDERS) out[p] = { connected: !!(cfg.accounts?.[p] && (await getSecret(p))), ...(cfg.accounts?.[p] || {}) };
  return out;
}

// ---- GitHub ----
export const ghRepos = async () => (await call("github", "/user/repos?per_page=100&sort=updated")).map((r) => ({ full: r.full_name, private: r.private, url: r.html_url }));
const repoOk = (r) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r || "");
export async function ghInfo(repo, branch) {
  if (!repoOk(repo)) throw err(400, "Link a GitHub repo first (owner/name)");
  const owner = repo.split("/")[0];
  const q = encodeURIComponent(branch || "");
  const [prs, runs] = await Promise.all([
    call("github", `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(owner + ":" + (branch || ""))}`).catch(() => []),
    call("github", `/repos/${repo}/actions/runs?branch=${q}&per_page=1`).catch(() => ({ workflow_runs: [] })),
  ]);
  const run = runs.workflow_runs?.[0];
  return { prs: prs.map((p) => ({ number: p.number, title: p.title, url: p.html_url, draft: p.draft })), build: run ? { status: run.status, conclusion: run.conclusion, url: run.html_url } : null };
}
// Create a repo on the connected account. Always private unless the caller passes private:false explicitly.
export async function ghCreateRepo({ name, description, private: priv }) {
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(name || "")) throw err(400, "Repo name can use letters, numbers, dots, dashes and underscores");
  const r = await call("github", "/user/repos", { method: "POST", body: { name, description: description || "", private: priv !== false, auto_init: false } });
  return { full: r.full_name, url: r.html_url, ssh: r.ssh_url, https: r.clone_url, private: r.private };
}

export async function ghCreatePr(repo, { head, base, title, body, draft }) {
  if (!repoOk(repo)) throw err(400, "Link a GitHub repo first");
  if (!head || !title) throw err(400, "Branch and title are required");
  const r = await call("github", `/repos/${repo}/pulls`, { method: "POST", body: { head, base: base || "main", title, body: body || "", draft: draft !== false } });
  return { number: r.number, url: r.html_url };
}

// ---- Supabase ----
export const sbProjects = async () => (await call("supabase", "/v1/projects")).map((p) => ({ ref: p.id || p.ref, name: p.name, region: p.region, status: p.status }));
const refOk = (r) => /^[a-z0-9]{10,30}$/.test(r || "");
export async function sbQuery(ref, sql, { write = false } = {}) {
  if (!refOk(ref)) throw err(400, "Link a Supabase project first");
  const r = await call("supabase", `/v1/projects/${ref}/database/query${write ? "" : "/read-only"}`, { method: "POST", body: { query: sql } });
  return Array.isArray(r) ? r : [];
}

// ---- Cloudflare ----
export async function cfProjects(cfg) {
  const id = cfg.accounts?.cloudflare?.accountId;
  if (!id) throw err(400, "Cloudflare is not connected");
  const [w, p] = await Promise.all([
    call("cloudflare", `/accounts/${id}/workers/scripts`).catch(() => ({ result: [] })),
    call("cloudflare", `/accounts/${id}/pages/projects`).catch(() => ({ result: [] })),
  ]);
  return [...(w.result || []).map((x) => ({ name: x.id, kind: "worker" })), ...(p.result || []).map((x) => ({ name: x.name, kind: "pages" }))];
}
