// Builds the sandboxed srcdoc for client demos. Exposes window.CSDemo.
// The demo runs in an opaque origin (no allow-same-origin), so it can't reach
// this page's storage or Supabase session. The bridge below swaps in an
// in-memory localStorage/sessionStorage, because the real ones throw there.
(function () {
  const SANDBOX = 'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox';
  const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://cdn.tailwindcss.com https://code.jquery.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net data:; img-src https: data: blob:; media-src https: data: blob:; connect-src https:; frame-src 'none'";

  const BRIDGE = '<script>(function(){function memStore(){var d={};return{getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},'
    + 'setItem:function(k,v){d[String(k)]=String(v)},removeItem:function(k){delete d[String(k)]},clear:function(){d={}},'
    + 'key:function(i){var k=Object.keys(d);return i<k.length?k[i]:null},get length(){return Object.keys(d).length}}}'
    + "['localStorage','sessionStorage'].forEach(function(n){try{window[n].length}catch(e){Object.defineProperty(window,n,{value:memStore(),configurable:true})}})})();</script>";

  const INJECT = '<meta http-equiv="Content-Security-Policy" content="' + CSP + '">' + BRIDGE;

  // First thing after the leading doctype and comments, never searched for: a "<head>"
  // in a comment or a script before <head> can't get ahead of it. The parser puts it in
  // the implicit head.
  function wrap(html) {
    const i = /^(?:\s*(?:<!doctype[^>]*>|<!--[\s\S]*?-->))*/i.exec(html)[0].length;
    return html.slice(0, i) + INJECT + html.slice(i);
  }

  window.CSDemo = { SANDBOX, CSP, wrap };
})();
