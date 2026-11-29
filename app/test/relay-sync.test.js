'use strict';
// Voci condivise tramite il connettore: due telefoni, un connettore vero
// (server/relay/core.js) su una porta locale, collegamento con il codice.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { LocalBackend, memoryStorage } = require('../src/local-backend');
const RS = require('../src/relay-sync');
const { createRelay, fileStore } = require('../../server/relay/core');

async function call(be, p, method = 'GET', body) {
  const res = await be.request(p, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
async function phone(name) {
  const be = new LocalBackend(memoryStorage());
  await call(be, '/auth/setup', 'POST', { username: 'io', password: 'password-lunga' });
  await be.setIdentityName(name);
  return be;
}
async function hub() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-sync-'));
  const relay = createRelay({ store: fileStore(dir), name: 'PC' });
  const server = http.createServer((req, res) => relay.handle(req, res, req.url.replace(/^\/api\/relay/, ''), '127.0.0.1'));
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  return { dir, relay, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((ok) => server.close(ok)) };
}
async function link(h, name) {
  const { request, code } = await RS.pairStart(h.url, name);
  const req = h.relay.admin.requests().find((r) => r.code === code);
  h.relay.admin.approve(req.id);
  const r = await RS.pairWait(h.url, request, { intervalMs: 10 });
  assert.equal(r.status, 'approved');
  return { url: h.url, token: r.token, hubId: r.hub.hubId, deviceId: r.deviceId };
}

test('codice d\'invito', () => {
  const inv = RS.parseInvite('MEMENTO-INV1 abcdefghijklmnop memento-0123456789abcdef0123456789abcdef casa.duckdns.org:47600');
  assert.deepEqual(inv, { secret: 'abcdefghijklmnop', peerId: 'memento-0123456789abcdef0123456789abcdef', url: 'http://casa.duckdns.org:47600' });
  assert.equal(RS.parseInvite('ciao'), null);
});

test('ricerca degli indirizzi: tutti insieme, vince il primo dell\'elenco che risponde', async () => {
  const h = await hub();
  try {
    const t0 = Date.now();
    const r = await RS.reach(['http://10.255.255.1:47600', 'http://127.0.0.1:1', h.url], null, undefined, 1500);
    assert.equal(r.base, h.url);
    assert.ok(Date.now() - t0 < 2500);
    assert.equal(await RS.reach(['http://127.0.0.1:1'], null), null);
  } finally { await h.close(); }
});

test('indirizzi scritti a mano', () => {
  assert.equal(RS.normalizeUrl('192.168.1.20'), 'http://192.168.1.20:47600');
  assert.equal(RS.normalizeUrl('pc.local:5000/'), 'http://pc.local:5000');
  assert.equal(RS.normalizeUrl('https://casa.duckdns.org'), 'https://casa.duckdns.org');
  assert.equal(RS.normalizeUrl('http://casa:3012/api/relay'), 'http://casa:3012');
  assert.equal(RS.normalizeUrl(''), '');
});

test('due telefoni: condivisione, modifica, revoca tramite il connettore', async () => {
  const h = await hub();
  try {
    const a = await phone('Telefono di A');
    const b = await phone('Telefono di B');
    const ca = await link(h, 'Telefono di A');
    const cb = await link(h, 'Telefono di B');
    assert.ok(await RS.reach(['http://127.0.0.1:1', h.url], ca.hubId));

    // primo giro: ognuno pubblica la sua chiave e impara quella dell'altro
    await RS.run(a, ca);
    await RS.run(b, cb);
    await RS.run(a, ca);
    const contacts = (await call(a, '/vault/share-contacts')).data;
    assert.deepEqual(contacts.map((c) => c.name), ['Telefono di B']);

    const v = (await call(a, '/vault', 'POST', { site: 'Netflix', username: 'famiglia', password: 'segreta-1' })).data;
    const shared = (await call(a, `/vault/${v.id}/share`, 'POST', { email: contacts[0].id, role: 'writer' })).data;
    assert.equal(shared.share.members[0].name, 'Telefono di B');
    assert.equal((await call(a, `/vault/${v.id}/share`, 'POST', { email: 'k:sconosciuto' })).status, 400);

    assert.equal((await RS.run(a, ca)).sent, 1);
    // il connettore conserva solo dati cifrati
    const onDisk = fs.readdirSync(path.join(h.dir, 'files')).map((f) => fs.readFileSync(path.join(h.dir, 'files', f), 'utf8')).join('');
    assert.ok(!onDisk.includes('segreta-1') && !onDisk.includes('Netflix'));

    assert.equal((await RS.run(b, cb)).applied, 1);
    const [got] = (await call(b, '/vault')).data;
    assert.equal(got.site, 'Netflix');
    assert.equal(got.share.ownerName, 'Telefono di A');
    assert.equal((await call(b, `/vault/${got.id}/reveal`)).data.password, 'segreta-1');

    // B modifica, A riceve
    await new Promise((r) => setTimeout(r, 5));
    assert.equal((await call(b, `/vault/${got.id}`, 'PUT', { password: 'cambiata-da-B' })).status, 200);
    await RS.run(b, cb);
    await RS.run(a, ca);
    assert.equal((await call(a, `/vault/${v.id}/reveal`)).data.password, 'cambiata-da-B');

    // un giro senza novita' non scarica ne' manda niente
    assert.deepEqual(await RS.run(a, ca), { applied: 0, sent: 0 });

    // revoca: la voce sparisce dal telefono di B
    await call(a, `/vault/${v.id}/share/${encodeURIComponent(contacts[0].id)}`, 'DELETE');
    await RS.run(a, ca);
    await RS.run(b, cb);
    assert.equal((await call(b, '/vault')).data.length, 0);
    assert.equal((await call(a, '/vault')).data.length, 1);
  } finally { await h.close(); }
});

test('telefono scollegato dal computer: errore 401 chiaro', async () => {
  const h = await hub();
  try {
    const a = await phone('A');
    const ca = await link(h, 'A');
    await RS.run(a, ca);
    h.relay.admin.removeDevice(h.relay.admin.devices()[0].id);
    await assert.rejects(RS.run(a, ca), (e) => e.status === 401);
  } finally { await h.close(); }
});

test('fuori casa: stesse rotte attraverso il canale WebRTC, a pezzi', async () => {
  const { channelHandler } = require('../../connettore/peer');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-peer-'));
  const relay = createRelay({ store: fileStore(dir), name: 'PC', extra: () => ({ peerId: 'memento-prova' }) });
  // canale simulato: i messaggi passano come JSON (come il canale "json" di PeerJS)
  const channel = () => {
    let tun;
    const server = channelHandler(relay.dispatch, (m) => setImmediate(() => tun.receive(JSON.parse(JSON.stringify(m)))), 'peer:x');
    tun = RS.tunnel((m) => { const copy = JSON.parse(JSON.stringify(m)); setImmediate(() => server(copy)); });
    return tun.fetch;
  };
  const viaPeer = async (name) => {
    const f = channel();
    const { request, code } = await RS.pairStart('http://connettore', name, f);
    relay.admin.approve(relay.admin.requests().find((r) => r.code === code).id);
    const r = await RS.pairWait('http://connettore', request, { fetchFn: f, intervalMs: 5 });
    assert.equal(r.hub.peerId, 'memento-prova');
    return { conn: { url: 'http://connettore', token: r.token }, f };
  };
  const a = await phone('A');
  const b = await phone('B');
  const pa = await viaPeer('A');
  const pb = await viaPeer('B');
  await RS.run(a, pa.conn, pa.f);
  await RS.run(b, pb.conn, pb.f);
  await RS.run(a, pa.conn, pa.f);
  const [contact] = (await call(a, '/vault/share-contacts')).data;
  // note lunghe: il file condiviso supera i 5000 caratteri di un pezzo
  const v = (await call(a, '/vault', 'POST', { site: 'Banca', password: 'p-1', notes: 'x'.repeat(30000) })).data;
  await call(a, `/vault/${v.id}/share`, 'POST', { email: contact.id });
  assert.equal((await RS.run(a, pa.conn, pa.f)).sent, 1);
  assert.equal((await RS.run(b, pb.conn, pb.f)).applied, 1);
  const [got] = (await call(b, '/vault')).data;
  assert.equal(got.notes.length, 30000);
  assert.equal((await call(b, `/vault/${got.id}/reveal`)).data.password, 'p-1');
  // senza chiave il canale risponde come HTTP
  await assert.rejects(RS.client('http://connettore', 'sbagliata', channel())('GET', '/files'), (e) => e.status === 401);
  // /info pubblico non mostra l'indirizzo per fuori casa
  assert.equal(relay.info().peerId, undefined);
});
