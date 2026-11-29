'use strict';
// Connettore tra i telefoni Memento: una casella che conserva i file delle
// voci condivise (gia' cifrati sul telefono) e le chiavi pubbliche dei
// telefoni collegati. Non legge niente: senza le chiavi dei telefoni i file
// sono illeggibili anche per chi ha il computer.
//
// Stesso codice nel server Docker (server/routes/relay.js) e nel servizio
// per Windows (connettore/service.js): solo moduli di Node, niente
// dipendenze, cosi' il servizio resta un unico file.
//
// Rotte dei telefoni (sotto /api/relay):
//   GET  /info               chi sono (anche per la ricerca sul Wi-Fi)
//   POST /pair {name}        chiede di collegarsi: torna {request, code}
//   GET  /pair/:request      attesa della conferma sul computer
//   GET  /files?since=N      elenco dei file cambiati dopo N    (chiave)
//   GET|PUT|DELETE /files/:name                                 (chiave)
// La conferma, i telefoni collegati e lo scollegamento passano dalle
// funzioni di amministrazione (pagina del computer o Impostazioni del server).
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const NAME_RE = /^[A-Za-z0-9._-]{1,200}$/;
const MAX_FILE = 2 * 1024 * 1024;
const REQUEST_TTL = 10 * 60 * 1000;
const MAX_PENDING = 10;
const hash = (token) => crypto.createHash('sha256').update(token).digest('hex');
const now = () => new Date().toISOString();
const rid = (n) => crypto.randomBytes(n).toString('hex');

// Archivio su file: stato in state.json, contenuti in files/. Scritture
// atomiche (file temporaneo + rinomina).
function fileStore(dir) {
  const filesDir = path.join(dir, 'files');
  fs.mkdirSync(filesDir, { recursive: true });
  const statePath = path.join(dir, 'state.json');
  const writeAtomic = (p, data) => {
    const tmp = `${p}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, p);
  };
  return {
    load() {
      try { return JSON.parse(fs.readFileSync(statePath, 'utf8')); } catch (_) { return null; }
    },
    save(state) { writeAtomic(statePath, JSON.stringify(state)); },
    read(name) {
      try { return fs.readFileSync(path.join(filesDir, `${name}.json`), 'utf8'); } catch (_) { return null; }
    },
    write(name, content) { writeAtomic(path.join(filesDir, `${name}.json`), content); },
    remove(name) { try { fs.unlinkSync(path.join(filesDir, `${name}.json`)); } catch (_) { /* gia' tolto */ } },
  };
}

// Freno ai tentativi: per indirizzo, finestra mobile.
function limiter(max, windowMs) {
  const hits = new Map();
  return (key) => {
    const t = Date.now();
    const list = (hits.get(key) || []).filter((x) => t - x < windowMs);
    if (list.length >= max) { hits.set(key, list); return false; }
    list.push(t);
    hits.set(key, list);
    if (hits.size > 5000) hits.clear();
    return true;
  };
}

// extra(): dati del connettore che vedono solo i telefoni collegati (es. il
// suo indirizzo PeerJS per raggiungerlo da fuori casa).
function createRelay({ store, name = 'Memento', version = '1', onRequest = null, extra = null } = {}) {
  let state = store.load() || {};
  state = {
    hubId: state.hubId || rid(8),
    name: state.name || name,
    seq: state.seq || 0,
    devices: state.devices || [],
    requests: (state.requests || []).filter((r) => Date.now() - Date.parse(r.created) < REQUEST_TTL),
    files: state.files || {},
    invites: (state.invites || []).filter((i) => Date.parse(i.expires) > Date.now()),
  };
  const save = () => store.save(state);
  save();
  const pairLimit = limiter(10, 10 * 60 * 1000);
  const badKeyLimit = limiter(30, 15 * 60 * 1000);

  const err = (status, message) => Object.assign(new Error(message), { status });
  const prune = () => {
    const before = state.requests.length;
    state.requests = state.requests.filter((r) => Date.now() - Date.parse(r.created) < REQUEST_TTL && !(r.status !== 'waiting' && r.delivered));
    if (state.requests.length !== before) save();
  };
  function approveRequest(req, guestOf) {
    const token = crypto.randomBytes(24).toString('base64url');
    const dev = { id: rid(8), name: req.name, tokenHash: hash(token), created_at: now(), last_seen: null, guest: guestOf !== undefined ? (guestOf || true) : undefined };
    state.devices.push(dev);
    Object.assign(req, { status: 'approved', token, deviceId: dev.id });
    return dev;
  }
  const deviceFor = (token) => {
    if (!token) return null;
    const h = hash(token);
    return state.devices.find((d) => d.tokenHash === h) || null;
  };

  // ---------------- Telefoni ----------------
  function info() { return { kind: 'memento-relay', v: 1, name: state.name, hubId: state.hubId, version }; }
  function privateInfo() { return { ...info(), ...(extra ? extra() : {}) }; }

  function pair(body, ip) {
    if (!pairLimit(ip || '?')) throw err(429, 'Troppe richieste, riprova tra qualche minuto');
    prune();
    if (state.requests.filter((r) => r.status === 'waiting').length >= MAX_PENDING) throw err(429, 'Troppe richieste in attesa');
    const devName = String((body && body.name) || '').trim().slice(0, 60) || 'Telefono';
    const req = { id: rid(16), name: devName, code: String(crypto.randomInt(0, 10000)).padStart(4, '0'), created: now(), status: 'waiting' };
    // Invito (persona di un'altra casa): vale una volta, niente conferma.
    const inviteHash = body && body.invite ? hash(String(body.invite)) : null;
    const inv = inviteHash && state.invites.find((i) => i.hash === inviteHash && Date.parse(i.expires) > Date.now());
    if (body && body.invite && !inv) throw err(403, 'Invito non valido o scaduto');
    state.requests.push(req);
    if (inv) {
      state.invites = state.invites.filter((i) => i !== inv);
      approveRequest(req, inv.label);
      save();
      return { request: req.id, code: req.code, invited: true };
    }
    save();
    if (onRequest) { try { onRequest(req); } catch (_) { /* solo un avviso */ } }
    return { request: req.id, code: req.code };
  }

  function pairStatus(id) {
    prune();
    const req = state.requests.find((r) => r.id === id);
    if (!req) return { status: 'expired' };
    if (req.status !== 'approved') return { status: req.status };
    if (req.delivered) return { status: 'expired' };
    // La chiave si consegna una volta sola, poi resta solo la sua impronta.
    const token = req.token;
    req.delivered = true;
    delete req.token;
    save();
    return { status: 'approved', token, deviceId: req.deviceId, hub: privateInfo() };
  }

  // Due modi: "Bearer <chiave>" oppure, senza mandare la chiave (indirizzi
  // pubblici senza HTTPS), "MementoSig dev=..,ts=..,sig=.." con
  // sig = HMAC-SHA256(sha256(chiave), metodo\npercorso\nts\nsha256(corpo)).
  const seenSigs = new Map();
  function verifySig(header, method, sub, bodyText) {
    const f = {};
    header.replace(/^MementoSig\s+/i, '').split(',').forEach((kv) => { const [k, v] = kv.trim().split('='); f[k] = v; });
    const dev = state.devices.find((d) => d.id === f.dev);
    const ts = Number(f.ts);
    if (!dev || !ts || Math.abs(Date.now() - ts) > 5 * 60 * 1000 || !/^[0-9a-f]{64}$/.test(f.sig || '')) return null;
    const bodyHash = crypto.createHash('sha256').update(bodyText || '').digest('hex');
    const want = crypto.createHmac('sha256', dev.tokenHash).update(`${method}\n${sub}\n${ts}\n${bodyHash}`).digest();
    if (!crypto.timingSafeEqual(want, Buffer.from(f.sig, 'hex'))) return null;
    // la stessa firma non vale due volte
    const t = Date.now();
    for (const [k, exp] of seenSigs) if (exp < t) seenSigs.delete(k);
    if (seenSigs.has(f.sig)) return null;
    seenSigs.set(f.sig, t + 10 * 60 * 1000);
    return dev;
  }
  function authenticate(token, ip, sig) {
    const dev = sig ? verifySig(sig.header, sig.method, sig.sub, sig.body) : deviceFor(token);
    if (!dev) {
      if (!badKeyLimit(ip || '?')) throw err(429, 'Troppi tentativi');
      throw err(401, 'Telefono non collegato');
    }
    const t = now();
    if (!dev.last_seen || Date.parse(t) - Date.parse(dev.last_seen) > 60000) { dev.last_seen = t; save(); }
    return dev;
  }

  function list(since) {
    const n = Number(since) || 0;
    return {
      seq: state.seq,
      files: Object.entries(state.files).filter(([, m]) => m.seq > n).map(([fname, m]) => ({ name: fname, size: m.size, seq: m.seq, updated_at: m.updated_at, deleted: !!m.deleted })).sort((a, b) => a.seq - b.seq),
    };
  }
  function getFile(fname) {
    if (!NAME_RE.test(fname)) throw err(400, 'Nome non valido');
    const m = state.files[fname];
    const content = m && !m.deleted ? store.read(fname) : null;
    if (content === null) throw err(404, 'File non trovato');
    return content;
  }
  function putFile(fname, content, dev) {
    if (!NAME_RE.test(fname)) throw err(400, 'Nome non valido');
    if (typeof content !== 'string') content = JSON.stringify(content);
    if (content.length > MAX_FILE) throw err(413, 'File troppo grande');
    try { if (typeof JSON.parse(content) !== 'object') throw new Error(); } catch (_) { throw err(400, 'Contenuto non valido'); }
    store.write(fname, content);
    state.seq += 1;
    state.files[fname] = { size: content.length, seq: state.seq, updated_at: now(), by: dev ? dev.id : null };
    save();
    return { seq: state.seq };
  }
  // Lapide: chi sincronizza dopo sa che il file non c'e' piu'.
  function deleteFile(fname) {
    if (!NAME_RE.test(fname)) throw err(400, 'Nome non valido');
    if (!state.files[fname]) return { seq: state.seq };
    store.remove(fname);
    state.seq += 1;
    state.files[fname] = { size: 0, seq: state.seq, updated_at: now(), deleted: true };
    save();
    return { seq: state.seq };
  }

  // ---------------- Amministrazione ----------------
  const admin = {
    status() {
      prune();
      const live = Object.values(state.files).filter((m) => !m.deleted);
      return { ...info(), devices: state.devices.length, files: live.length, size: live.reduce((s, m) => s + m.size, 0), pending: state.requests.filter((r) => r.status === 'waiting').length };
    },
    requests() {
      prune();
      return state.requests.filter((r) => r.status === 'waiting').map(({ id, name: n, code, created }) => ({ id, name: n, code, created }));
    },
    approve(id) {
      const req = state.requests.find((r) => r.id === id && r.status === 'waiting');
      if (!req) throw err(404, 'Richiesta scaduta');
      const dev = approveRequest(req);
      save();
      return { id: dev.id, name: dev.name };
    },
    // Invito per una persona di un'altra casa: codice da mandarle (vale una
    // volta, 7 giorni). Ne resta solo l'impronta.
    invite(label) {
      const secret = crypto.randomBytes(12).toString('base64url');
      const inv = { hash: hash(secret), label: String(label || '').trim().slice(0, 60), created: now(), expires: new Date(Date.now() + 7 * 86400000).toISOString() };
      state.invites.push(inv);
      save();
      return { secret, expires: inv.expires };
    },
    invites() { return state.invites.filter((i) => Date.parse(i.expires) > Date.now()).map(({ label, created, expires, hash: h }) => ({ id: h.slice(0, 12), label, created, expires })); },
    cancelInvite(id) { state.invites = state.invites.filter((i) => i.hash.slice(0, 12) !== id); save(); },
    refuse(id) {
      const req = state.requests.find((r) => r.id === id && r.status === 'waiting');
      if (!req) throw err(404, 'Richiesta scaduta');
      req.status = 'refused';
      save();
    },
    devices() { return state.devices.map(({ id, name: n, created_at, last_seen, guest }) => ({ id, name: n, created_at, last_seen, guest: !!guest })); },
    removeDevice(id) {
      const before = state.devices.length;
      state.devices = state.devices.filter((d) => d.id !== id);
      if (state.devices.length === before) throw err(404, 'Telefono non trovato');
      save();
    },
    rename(n) {
      const clean = String(n || '').trim().slice(0, 60);
      if (!clean) throw err(400, 'Nome vuoto');
      state.name = clean;
      save();
      return info();
    },
  };

  // ---------------- HTTP (node:http o Express) ----------------
  // sub = percorso dopo /api/relay. Il corpo si legge qui: nel server Docker
  // queste rotte stanno prima di express.json.
  function readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > MAX_FILE + 1024) { reject(err(413, 'File troppo grande')); req.destroy(); return; }
        chunks.push(c);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }
  const send = (res, status, data) => {
    const body = data === undefined ? '' : (typeof data === 'string' ? data : JSON.stringify(data));
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    });
    res.end(body);
  };
  // Richiesta gia' letta (anche dal canale WebRTC): torna {status, body}.
  function dispatch(method, sub, authorization, bodyText, ip) {
    const ok = (status, data) => ({ status, body: data === undefined ? '' : (typeof data === 'string' ? data : JSON.stringify(data)) });
    try {
      const url = new URL(sub || '/', 'http://x');
      const parts = url.pathname.split('/').filter(Boolean);
      const m = method;
      if (m === 'OPTIONS') return ok(204);
      if (m === 'GET' && parts[0] === 'info' && parts.length === 1) return ok(200, info());
      if (parts[0] === 'pair') {
        if (m === 'POST' && parts.length === 1) {
          let body = {};
          try { body = JSON.parse(bodyText || '{}'); } catch (_) { body = {}; }
          return ok(201, pair(body, ip));
        }
        if (m === 'GET' && parts.length === 2) return ok(200, pairStatus(parts[1]));
      }
      if (parts[0] === 'files' || parts[0] === 'me') {
        const auth = /^Bearer\s+(\S+)$/i.exec(authorization || '');
        const sig = /^MementoSig\s/i.test(authorization || '') ? { header: authorization, method: m, sub: sub || '/', body: bodyText } : null;
        const dev = authenticate(auth && auth[1], ip, sig);
        if (parts[0] === 'me') return ok(200, { deviceId: dev.id, name: dev.name, hub: privateInfo() });
        if (parts.length === 1 && m === 'GET') return ok(200, list(url.searchParams.get('since')));
        if (parts.length === 2) {
          const fname = decodeURIComponent(parts[1]);
          if (m === 'GET') return ok(200, getFile(fname));
          if (m === 'PUT') return ok(200, putFile(fname, bodyText, dev));
          if (m === 'DELETE') return ok(200, deleteFile(fname));
        }
      }
      return ok(404, { error: 'Endpoint non trovato' });
    } catch (e) {
      return ok(e.status || 500, { error: e.status ? e.message : 'Errore interno' });
    }
  }
  async function handle(req, res, sub, ip) {
    let bodyText = '';
    if (req.method === 'POST' || req.method === 'PUT') {
      try { bodyText = await readBody(req); } catch (e) { return send(res, e.status || 400, { error: e.message }); }
    }
    const out = dispatch(req.method, sub, req.headers.authorization, bodyText, ip);
    return send(res, out.status, out.body);
  }

  return { info, privateInfo, pair, pairStatus, authenticate, list, getFile, putFile, deleteFile, admin, handle, dispatch };
}

module.exports = { createRelay, fileStore, NAME_RE };
