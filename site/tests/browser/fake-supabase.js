// Stand-in for supabase-js in browser tests. Reads window.__fake and logs
// every call to window.__calls as [method, ...args].
(function () {
  const F = () => window.__fake;
  const log = (...c) => { window.__calls.push(c); };

  function query(t) {
    const filters = [];
    let single = false, cols = '';
    const q = {
      select(c) { cols = c || ''; return q; },
      order() { return q; },
      eq(col, val) { filters.push([col, val]); return q; },
      maybeSingle() { single = true; return q; },
      then(ok, bad) {
        // __fake.missingColumn mimics a column that isn't deployed yet: any select naming it errors.
        if (F().missingColumn && cols.split(',').includes(F().missingColumn)) return Promise.resolve({ data: null, error: { message: `column ${t}.${F().missingColumn} does not exist` } }).then(ok, bad);
        let rows = ((F().tables || {})[t] || []).filter(r => filters.every(([c, v]) => r[c] === v));
        const data = single ? (rows[0] || null) : rows;
        // __fake.singleDelay holds back single-row reads (custom pages) to expose anything shown while they load.
        const res = { data, error: null }, ms = single ? F().singleDelay || 0 : 0;
        return (ms ? new Promise(r => setTimeout(() => r(res), ms)) : Promise.resolve(res)).then(ok, bad);
      },
    };
    log('from', t);
    return q;
  }

  const sb = {
    auth: {
      async getSession() { log('getSession'); return { data: { session: F().session || null }, error: null }; },
      async signInWithOtp(a) { log('signInWithOtp', a); return { data: {}, error: F().otpError ? { message: F().otpError } : null }; },
      async verifyOtp(a) {
        log('verifyOtp', a);
        const session = { user: { email: a.email } };
        F().session = session;
        return { data: { session }, error: null };
      },
      async signOut() { log('signOut'); F().session = null; return { error: null }; },
    },
    from: query,
    async rpc(fn, args) {
      log('rpc', fn, args);
      const v = (F().rpc || {})[fn];
      if (v === undefined) return { data: null, error: { message: 'nope' } };
      return { data: typeof v === 'function' ? v(args) : v, error: null };
    },
    storage: {
      from(b) {
        return {
          async download(p) {
            log('download', b, p);
            const f = (F().files || {})[p];
            return f == null ? { data: null, error: { message: 'Object not found' } } : { data: new Blob([f], { type: 'text/html' }), error: null };
          },
          async upload(p, f, o) {
            log('upload', p, f && f.name, o);
            return { data: { path: p }, error: null };
          },
        };
      },
    },
  };

  window.supabase = { createClient: () => sb };
})();
