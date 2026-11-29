const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { createRelay, fileStore } = require('./relay/core');

function setup(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-test-'));
  const relay = createRelay({ store: fileStore(dir), name: 'PC di prova', ...opts });
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith('/api/relay')) { res.writeHead(404); res.end(); return; }
    relay.handle(req, res, req.url.slice('/api/relay'.length), req.socket.remoteAddress);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const base = `http://127.0.0.1:${server.address().port}/api/relay`;
    const call = async (method, p, { token, body } = {}) => {
      const res = await fetch(base + p, {
        method,
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      return { status: res.status, data: text ? JSON.parse(text) : null };
    };
    resolve({ dir, relay, server, call, close: () => new Promise((r) => server.close(r)) });
  }));
}

async function link(t, name) {
  const { data: req } = await t.call('POST', '/pair', { body: { name } });
  t.relay.admin.approve(req.request);
  const { data } = await t.call('GET', `/pair/${req.request}`);
  return data.token;
}

test('collegamento: codice, conferma sul computer, chiave consegnata una volta', async () => {
  const seen = [];
  const t = await setup({ onRequest: (r) => seen.push(r.code) });
  try {
    const info = await t.call('GET', '/info');
    assert.strictEqual(info.data.kind, 'memento-relay');
    assert.strictEqual(info.data.name, 'PC di prova');

    const p = await t.call('POST', '/pair', { body: { name: 'Telefono di A' } });
    assert.strictEqual(p.status, 201);
    assert.match(p.data.code, /^\d{4}$/);
    assert.deepStrictEqual(seen, [p.data.code]);
    assert.strictEqual((await t.call('GET', `/pair/${p.data.request}`)).data.status, 'waiting');

    const reqs = t.relay.admin.requests();
    assert.strictEqual(reqs.length, 1);
    assert.strictEqual(reqs[0].code, p.data.code);
    assert.strictEqual(reqs[0].name, 'Telefono di A');
    t.relay.admin.approve(reqs[0].id);

    const ok = await t.call('GET', `/pair/${p.data.request}`);
    assert.strictEqual(ok.data.status, 'approved');
    assert.ok(ok.data.token.length > 20);
    assert.strictEqual(ok.data.hub.name, 'PC di prova');
    // seconda lettura: la chiave non si ripete
    assert.strictEqual((await t.call('GET', `/pair/${p.data.request}`)).data.status, 'expired');

    const me = await t.call('GET', '/me', { token: ok.data.token });
    assert.strictEqual(me.data.name, 'Telefono di A');
    assert.strictEqual(t.relay.admin.devices().length, 1);
    // la chiave non resta salvata in chiaro
    assert.ok(!fs.readFileSync(path.join(t.dir, 'state.json'), 'utf8').includes(ok.data.token));
  } finally { await t.close(); }
});

test('collegamento rifiutato e richieste senza chiave', async () => {
  const t = await setup();
  try {
    const p = await t.call('POST', '/pair', { body: { name: 'Sconosciuto' } });
    t.relay.admin.refuse(t.relay.admin.requests()[0].id);
    assert.strictEqual((await t.call('GET', `/pair/${p.data.request}`)).data.status, 'refused');
    assert.strictEqual((await t.call('GET', '/files')).status, 401);
    assert.strictEqual((await t.call('GET', '/files', { token: 'inventata' })).status, 401);
    assert.strictEqual(t.relay.admin.devices().length, 0);
  } finally { await t.close(); }
});

test('file: scrittura, elenco dei cambiati, lapidi, nomi non validi', async () => {
  const t = await setup();
  try {
    const a = await link(t, 'A');
    const b = await link(t, 'B');
    const w = await t.call('PUT', '/files/share-abc.json', { token: a, body: { format: 'memento-share', rev: 1 } });
    assert.strictEqual(w.status, 200);
    const all = await t.call('GET', '/files?since=0', { token: b });
    assert.deepStrictEqual(all.data.files.map((f) => f.name), ['share-abc.json']);
    const seq = all.data.seq;
    assert.deepStrictEqual((await t.call('GET', '/files/share-abc.json', { token: b })).data, { format: 'memento-share', rev: 1 });
    assert.strictEqual((await t.call('GET', `/files?since=${seq}`, { token: b })).data.files.length, 0);

    await t.call('PUT', '/files/id-1.json', { token: b, body: { id: 'k:1' } });
    await t.call('DELETE', '/files/share-abc.json', { token: a });
    const changed = (await t.call('GET', `/files?since=${seq}`, { token: a })).data.files;
    assert.deepStrictEqual(changed.map((f) => [f.name, f.deleted]), [['id-1.json', false], ['share-abc.json', true]]);
    assert.strictEqual((await t.call('GET', '/files/share-abc.json', { token: a })).status, 404);

    assert.strictEqual((await t.call('PUT', '/files/..%2Fstate', { token: a, body: { x: 1 } })).status, 400);
  } finally { await t.close(); }
});

test('telefono scollegato: la sua chiave non vale piu\'', async () => {
  const t = await setup();
  try {
    const a = await link(t, 'A');
    assert.strictEqual((await t.call('GET', '/files', { token: a })).status, 200);
    t.relay.admin.removeDevice(t.relay.admin.devices()[0].id);
    assert.strictEqual((await t.call('GET', '/files', { token: a })).status, 401);
  } finally { await t.close(); }
});

test('lo stato sopravvive al riavvio', async () => {
  const t = await setup();
  try {
    const a = await link(t, 'A');
    await t.call('PUT', '/files/share-x.json', { token: a, body: { v: 1 } });
    const again = createRelay({ store: fileStore(t.dir) });
    assert.strictEqual(again.info().hubId, t.relay.info().hubId);
    assert.strictEqual(again.getFile('share-x.json'), '{"v":1}');
    assert.ok(again.authenticate(a));
  } finally { await t.close(); }
});

test('freno alle richieste di collegamento', async () => {
  const t = await setup();
  try {
    let last;
    for (let i = 0; i < 11; i++) last = await t.call('POST', '/pair', { body: { name: `T${i}` } });
    assert.strictEqual(last.status, 429);
  } finally { await t.close(); }
});

test('firma delle richieste: la chiave non viaggia, la firma non si riusa', async () => {
  const crypto = require('crypto');
  const t = await setup();
  try {
    const p = (await t.call('POST', '/pair', { body: { name: 'A' } })).data;
    t.relay.admin.approve(t.relay.admin.requests()[0].id);
    const ok = (await t.call('GET', `/pair/${p.request}`)).data;
    const sign = (method, sub, body = '', ts = Date.now(), token = ok.token) => {
      const key = crypto.createHash('sha256').update(token).digest('hex');
      const bh = crypto.createHash('sha256').update(body).digest('hex');
      return `MementoSig dev=${ok.deviceId},ts=${ts},sig=${crypto.createHmac('sha256', key).update(`${method}\n${sub}\n${ts}\n${bh}`).digest('hex')}`;
    };
    const base = `http://127.0.0.1:${t.server.address().port}/api/relay`;
    const get = (auth, sub = '/files?since=0') => fetch(base + sub, { headers: { Authorization: auth } }).then((r) => r.status);
    const h = sign('GET', '/files?since=0');
    assert.strictEqual(await get(h), 200);
    assert.strictEqual(await get(h), 401); // stessa firma due volte
    assert.strictEqual(await get(sign('GET', '/files?since=0', '', Date.now() - 10 * 60 * 1000)), 401); // vecchia
    assert.strictEqual(await get(sign('GET', '/files?since=0', '', Date.now(), 'altra-chiave')), 401);
    assert.strictEqual(await get(sign('GET', '/files?since=1')), 401); // percorso diverso da quello firmato
    const body = JSON.stringify({ v: 1 });
    const put = await fetch(`${base}/files/share-ab.json`, { method: 'PUT', body, headers: { Authorization: sign('PUT', '/files/share-ab.json', body), 'Content-Type': 'application/json' } });
    assert.strictEqual(put.status, 200);
    const tampered = await fetch(`${base}/files/share-ab.json`, { method: 'PUT', body: '{"v":2}', headers: { Authorization: sign('PUT', '/files/share-ab.json', body) } });
    assert.strictEqual(tampered.status, 401);
  } finally { await t.close(); }
});

test('invito per una persona di un\'altra casa: una volta sola, senza conferma', async () => {
  const t = await setup();
  try {
    const inv = t.relay.admin.invite('Utente B');
    assert.strictEqual(t.relay.admin.invites().length, 1);
    assert.strictEqual((await t.call('POST', '/pair', { body: { name: 'Telefono di B', invite: 'sbagliato' } })).status, 403);
    const p = await t.call('POST', '/pair', { body: { name: 'Telefono di B', invite: inv.secret } });
    assert.strictEqual(p.data.invited, true);
    const st = (await t.call('GET', `/pair/${p.data.request}`)).data;
    assert.strictEqual(st.status, 'approved');
    assert.deepStrictEqual(t.relay.admin.devices().map((d) => [d.name, d.guest]), [['Telefono di B', true]]);
    assert.strictEqual(t.relay.admin.invites().length, 0);
    assert.strictEqual((await t.call('POST', '/pair', { body: { name: 'Altro', invite: inv.secret } })).status, 403);
    assert.ok(!fs.readFileSync(path.join(t.dir, 'state.json'), 'utf8').includes(inv.secret));
  } finally { await t.close(); }
});
