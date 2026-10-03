// Shared Supabase client for The Creator Sphere pages.
// Load after the supabase-js CDN script; exposes the client as `window.sb`.
// The publishable key is safe to ship in the browser — access is governed by
// Row Level Security policies on each table.
(function () {
  const SUPABASE_URL = 'https://emhtpgfgmtbmscwvpzqq.supabase.co';
  const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_jbkJ6iDiIE1ZjzOzbarwtg_83tHRXAs';

  if (!window.supabase || !window.supabase.createClient) {
    console.warn('[supabase-client] supabase-js not loaded; window.sb unavailable');
    return;
  }
  window.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
})();
