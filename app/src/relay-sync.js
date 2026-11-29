'use strict';
// Sincronizzazione delle voci condivise tramite il connettore (servizio sul
// computer o server di casa, vedi server/relay/core.js). Stessi file della
// condivisione via Google Drive, ma la casella e' un computer dell'utente:
//   id-<impronta>.json     nome e chiave pubblica di ogni telefono
//   share-<id>.json        voce condivisa, cifrata per i suoi membri
// Il connettore vede solo dati cifrati. Funziona nel telefono e in Node (test).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./crypto.js'));
  else root.MementoRelaySync = factory(root.MementoCrypto);
})(typeof self !== 'undefined' ? self : this, function (MC) {
  const PORT = 47600;

  // "192.168.1.20", "pc.local:47600", "https://casa.duckdns.org" -> base.
  function normalizeUrl(text) {
    let t = String(text || '').trim().replace(/\/+$/, '');
    if (!t) return '';
    if (!/^https?:\/\//i.test(t)) t = `http://${t}`;
    let u;
    try { u = new URL(t); } catch (_) { return ''; }
    if (!u.port && u.protocol === 'http:' && (u.pathname === '/' || !u.pathname)) u.port = String(PORT);
    return u.toString().replace(/\/+$/, '').replace(/\/api\/relay$/, '');
  }

  function client(base, token, fetchFn) {
    const f = fetchFn || fetch;
    return async (method, path, body) => {
      const res = await f(`${base}/api/relay${path}`, {
        method,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
      if (!res.ok) {
        const e = new Error((data && data.error) || `HTTP ${res.status}`);
        e.status = res.status;
        throw e;
      }
      return data;
    };
  }

  // Il primo indirizzo che risponde come connettore (stesso hubId se noto).
  async function reach(urls, hubId, fetchFn, timeoutMs = 4000) {
    for (const base of urls) {
      try {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
        const res = await (fetchFn || fetch)(`${base}/api/relay/info`, ctrl ? { signal: ctrl.signal } : {});
        if (timer) clearTimeout(timer);
        if (!res.ok) continue;
        const info = await res.json();
        if (info && info.kind === 'memento-relay' && (!hubId || info.hubId === hubId)) return { base, info };
      } catch (_) { /* prossimo indirizzo */ }
    }
    return null;
  }

  // Collegamento: il computer mostra lo stesso codice e chiede conferma.
  async function pairStart(base, name, fetchFn) {
    return client(base, null, fetchFn)('POST', '/pair', { name });
  }
  async function pairWait(base, request, { fetchFn, intervalMs = 2000, timeoutMs = 10 * 60 * 1000, cancelled = () => false } = {}) {
    const api = client(base, null, fetchFn);
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      if (cancelled()) return { status: 'cancelled' };
      const r = await api('GET', `/pair/${request}`);
      if (r.status !== 'waiting') return r;
      await new Promise((ok) => setTimeout(ok, intervalMs));
    }
    return { status: 'expired' };
  }

  // Richieste del connettore attraverso un canale WebRTC (PeerJS, "json"):
  // stesse rotte e risposte di HTTP, a pezzi da 5000 caratteri.
  function tunnel(send, { timeoutMs = 20000 } = {}) {
    let seq = 0;
    const waiting = new Map();
    const PART = 5000;
    return {
      receive(msg) {
        if (!msg || msg.t !== 'res' || !waiting.has(msg.id)) return;
        const w = waiting.get(msg.id);
        w.parts = w.parts || new Array(Math.min(Number(msg.n) || 1, 2000));
        w.parts[msg.i] = String(msg.s || '');
        if (w.parts.filter((x) => x !== undefined).length < w.parts.length) return;
        waiting.delete(msg.id);
        clearTimeout(w.timer);
        try { w.resolve(JSON.parse(w.parts.join(''))); } catch (e) { w.reject(e); }
      },
      fetch(url, opts = {}) {
        const u = new URL(url);
        const headers = opts.headers || {};
        const req = { method: opts.method || 'GET', path: u.pathname.replace(/^\/api\/relay/, '') + u.search, auth: headers.Authorization || headers.authorization || '', body: opts.body || '' };
        const id = `r${++seq}`;
        const text = JSON.stringify(req);
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => { waiting.delete(id); reject(new Error('timeout')); }, timeoutMs);
          waiting.set(id, { resolve, reject, timer, parts: null });
          const n = Math.max(1, Math.ceil(text.length / PART));
          try { for (let i = 0; i < n; i++) send({ t: 'req', id, i, n, s: text.slice(i * PART, (i + 1) * PART) }); } catch (e) { clearTimeout(timer); waiting.delete(id); reject(e); }
        }).then((r) => ({ ok: r.status >= 200 && r.status < 400, status: r.status, text: async () => r.body || '', json: async () => JSON.parse(r.body || 'null') }));
      },
      fail(err) { for (const [id, w] of waiting) { clearTimeout(w.timer); w.reject(err); waiting.delete(id); } },
    };
  }

  const idFileName = async (id) => `id-${(await MC.sha256Hex(id)).slice(0, 32)}.json`;
  const shareName = (id) => `share-${id}.json`;

  // Una sincronizzazione completa. conn = { url, token, seen, access, idSent }
  // (lo stato si aggiorna sul posto e va salvato da chi chiama).
  async function run(engine, conn, fetchFn) {
    const api = client(conn.url, conn.token, fetchFn);
    conn.seen = conn.seen || {};
    conn.access = conn.access || {};
    const ident = await engine.ensureIdentity('');
    const me = engine.myEmail();

    // 1. il mio nome e la mia chiave pubblica
    const myFile = await idFileName(me);
    const card = { format: 'memento-identity', v: 1, id: me, name: engine.identityLabel(), publicJwk: ident.publicJwk };
    const cardSig = JSON.stringify(card);
    if (conn.idSent !== cardSig) {
      const r = await api('PUT', `/files/${myFile}`, card);
      conn.seen[myFile] = r.seq;
      conn.idSent = cardSig;
    }

    const { files } = await api('GET', '/files?since=0');
    const changed = (f) => conn.seen[f.name] !== f.seq;

    // 2. gli altri telefoni
    for (const f of files) {
      if (!/^id-[0-9a-f]+\.json$/.test(f.name) || f.name === myFile || f.deleted || !changed(f)) continue;
      try {
        const c = await api('GET', `/files/${f.name}`);
        if (c && c.id && c.publicJwk && (await idFileName(String(c.id).toLowerCase())) === f.name) await engine.learnContact(c.id, c.publicJwk, c.name);
      } catch (_) { /* file illeggibile: si riprova al prossimo giro */ continue; }
      conn.seen[f.name] = f.seq;
    }

    // 3. le voci condivise
    let applied = 0;
    for (const f of files) {
      const m = /^share-([0-9a-f]{8,64})\.json$/.exec(f.name);
      if (!m) continue;
      if (f.deleted) { conn.access[m[1]] = false; conn.seen[f.name] = f.seq; continue; }
      if (!changed(f)) continue;
      try {
        const c = await api('GET', `/files/${f.name}`);
        const res = await engine.applyShareFile(c, f.name);
        conn.access[m[1]] = res.status !== 'not-member' && res.status !== 'invalid' && res.status !== 'left';
        if (res.status === 'ok') applied += 1;
      } catch (_) { continue; }
      conn.seen[f.name] = f.seq;
    }
    await engine.dropMissingShares(Object.keys(conn.access).filter((id) => conn.access[id]));

    // 4. le mie modifiche
    let sent = 0;
    for (const o of await engine.shareOutbox()) {
      const name = shareName(o.file.id);
      const r = await api('PUT', `/files/${name}`, o.file);
      conn.seen[name] = r.seq;
      conn.access[o.file.id] = true;
      await engine.markShared(o.entryId, name, o.pending);
      sent += 1;
    }
    return { applied, sent };
  }

  return { PORT, normalizeUrl, client, reach, pairStart, pairWait, run, idFileName, tunnel };
});
