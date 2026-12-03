// Builds the sandboxed srcdoc for client demos and custom listing/project pages
// (page()). Exposes window.CSDemo.
// The demo runs in an opaque origin (no allow-same-origin), so it can't reach
// this page's storage or Supabase session. The bridge below swaps in an
// in-memory localStorage/sessionStorage, because the real ones throw there.
(function () {
  const SANDBOX = 'allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox';
  const CSP = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://cdn.tailwindcss.com https://code.jquery.com; style-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://fonts.googleapis.com; font-src https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net data:; img-src https: data: blob:; media-src https: data: blob:; connect-src https:; frame-src 'none'";

  const SHIM = '<script>(function(){function memStore(){var d={};return{getItem:function(k){k=String(k);return Object.prototype.hasOwnProperty.call(d,k)?d[k]:null},'
    + 'setItem:function(k,v){d[String(k)]=String(v)},removeItem:function(k){delete d[String(k)]},clear:function(){d={}},'
    + 'key:function(i){var k=Object.keys(d);return i<k.length?k[i]:null},get length(){return Object.keys(d).length}}}'
    + "['localStorage','sessionStorage'].forEach(function(n){try{window[n].length}catch(e){Object.defineProperty(window,n,{value:memStore(),configurable:true})}})})();</script>";

  // Custom pages are public: no network, no form posts, and images only from our own
  // media bucket, so a page can't beacon visitor data out. Scripts/styles/fonts as demos.
  const MEDIA = 'data: blob: https://emhtpgfgmtbmscwvpzqq.supabase.co';
  const PAGE_CSP = CSP.replace('connect-src https:', "connect-src 'none'; form-action 'none'")
    .replace('img-src https: data: blob:', 'img-src ' + MEDIA).replace('media-src https: data: blob:', 'media-src ' + MEDIA);
  // Custom pages get scripts only: no forms, popups or modals.
  const PAGE_SANDBOX = 'allow-scripts';

  // Runs inside the custom-page frame ahead of crew code. Serialized with toString,
  // so it must not use outer variables. The parent trusts nothing it sends but e.source.
  function bridge(ctx) {
    // P is captured before crew code runs (a page can reassign window.parent). Messages are object
    // literals, so no Object.prototype setter sees tok. tok only tells this document's messages from a
    // page the frame navigated to; it is not the security boundary: the parent gates add/open on real
    // user activation itself. tok lives in this closure and the script removes itself from the DOM.
    var fns = [], P = parent, tok = ctx.tok;
    try { document.currentScript.remove(); } catch (err) {}
    function send(m) { P.postMessage(m, '*'); }
    function qs(s) { return document.querySelector(s); }
    function deepFreeze(o) {
      if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.keys(o).forEach(function (k) { deepFreeze(o[k]); }); }
      return o;
    }
    // Harmless extra (a page can fake navigator); the parent's own activation check is what counts.
    function active() { return !navigator.userActivation || navigator.userActivation.isActive; }
    var api = {
      addToCart: function (qty) { if (active()) send({ cs: 1, type: 'add', qty: qty, tok: tok }); },
      openCart: function () { if (active()) send({ cs: 1, type: 'open', tok: tok }); },
      onCartChange: function (fn) { if (typeof fn === 'function') fns.push(fn); },
    };
    api[ctx.kind] = deepFreeze(ctx.data);
    window.CreatorSphere = Object.freeze(api);
    window.addEventListener('message', function (e) {
      if (e.source !== P || !e.data || e.data.cs !== 1 || e.data.type !== 'cart') return;
      fns.forEach(function (fn) { try { fn(e.data.cart); } catch (err) { console.error(err); } });
    });
    document.addEventListener('click', function (e) {
      var el = e.target && e.target.closest && e.target.closest('[data-cs="add-to-cart"]');
      if (!el) return;
      e.preventDefault();
      api.addToCart(Number(el.getAttribute('data-qty')) || 1);
    });
    function fill() {
      if (ctx.kind !== 'product') return;
      document.querySelectorAll('[data-cs="price"]').forEach(function (el) { el.textContent = ctx.data.price; });
    }
    function height() { send({ cs: 1, type: 'height', h: document.documentElement.scrollHeight, tok: tok }); }
    document.addEventListener('DOMContentLoaded', fill);
    window.addEventListener('load', function () {
      fill();
      setTimeout(function () {
        send({ cs: 1, type: 'ready', rev: ctx.rev, marks: { cart: !!qs('[data-cs="add-to-cart"]'), price: !!qs('[data-cs="price"]') }, tok: tok });
        height();
        if (window.ResizeObserver && document.body) new ResizeObserver(height).observe(document.body);
      }, 0);
    });
  }

  // JSON inside <script>: escaping "<" stops "</script>" in crew text from closing it.
  const safeJson = x => JSON.stringify(x).replace(/</g, '\\u003c');

  // First thing after the leading doctype and comments, never searched for: a "<head>"
  // in a comment or a script before <head> can't get ahead of it. The parser puts it in
  // the implicit head.
  function wrap(html, opts) {
    opts = opts || {};
    const inject = '<meta http-equiv="Content-Security-Policy" content="' + (opts.csp || CSP) + '">' + SHIM
      + (opts.script ? '<script>' + opts.script + '</script>' : '');
    const i = /^(?:\s*(?:<!doctype[^>]*>|<!--[\s\S]*?-->))*/i.exec(html)[0].length;
    return html.slice(0, i) + inject + html.slice(i);
  }

  // Runs inside a client demo frame. A demo built at a fixed size (a phone mock-up, a desktop-only
  // page) that is wider than the screen is scaled down, same ratio both ways, to sit whole and
  // centred on the screen with blank space round it. Responsive pages are left alone.
  // shortcut: a page more than 3 screens tall is scaled to fit its width only and scrolls
  // vertically, so a long desktop page stays readable; upgrade if a tall app needs whole-fit.
  function fit() {
    var de = document.documentElement, b, timer, saved = null; // body doesn't exist yet: this runs ahead of <head>
    var KEYS = ['position', 'left', 'top', 'margin', 'width', 'height', 'boxSizing', 'transformOrigin', 'transform'];
    function reset() {
      if (!saved) return;
      KEYS.forEach(function (k, i) { b.style[k] = saved.s[i]; });
      de.style.overflow = saved.o; saved = null;
    }
    function run() {
      b = document.body;
      if (!b) return;
      reset();
      var vw = window.innerWidth, vh = window.innerHeight;
      var w = Math.max(de.scrollWidth, b.scrollWidth);
      // documentElement.scrollHeight is never less than the screen, which would show as blank space inside the scaled demo.
      var h = de.scrollHeight > vh ? de.scrollHeight : Math.max(b.scrollHeight, b.offsetHeight);
      if (w <= vw * 1.03) return; // fits (or is within a few px): leave it
      var long = h > vh * 3, s = long ? vw / w : Math.min(vw / w, vh / h);
      saved = { s: KEYS.map(function (k) { return b.style[k]; }), o: de.style.overflow };
      var st = b.style;
      st.position = 'absolute'; st.left = '0'; st.top = '0'; st.margin = '0'; st.boxSizing = 'border-box';
      st.width = w + 'px'; st.height = h + 'px'; st.transformOrigin = '0 0';
      st.transform = 'translate(' + (long ? 0 : (vw - w * s) / 2) + 'px,' + (long ? 0 : (vh - h * s) / 2) + 'px) scale(' + s + ')';
      de.style.overflow = long ? 'hidden auto' : 'hidden';
    }
    function later() { clearTimeout(timer); timer = setTimeout(run, 100); }
    window.addEventListener('load', function () { run(); setTimeout(run, 500); });
    window.addEventListener('resize', later);
  }

  // A client demo: sandboxed like wrap(), plus scale-to-fit.
  function demo(html) { return wrap(html, { script: '(' + fit + ')()' }); }

  function page(html, ctx) {
    return wrap(html, { csp: PAGE_CSP, script: '(' + bridge + ')(' + safeJson(ctx) + ')' });
  }

  const frameHeight = h => Math.min(6000, Math.max(200, Math.round(Number(h)) || 200));
  // data-cs-gone marks a frame that navigated away from its srcdoc (see index.html onFrameLoad).
  const frameOf = win => [...document.querySelectorAll('iframe[data-cs-page]')].find(f => f.contentWindow === win && !f.dataset.csGone);

  window.CSDemo = { SANDBOX, PAGE_SANDBOX, CSP, PAGE_CSP, wrap, demo, page, frameHeight, frameOf };
})();
