'use strict';
// Memento Connettore: il servizio da tenere acceso su un computer di casa
// (Windows, ma gira ovunque ci sia Node) per sincronizzare le voci del vault
// condivise tra i telefoni. Fa solo da casella: riceve e consegna file gia'
// cifrati sui telefoni, non puo' leggerli.
//
//   porta 47600 TCP  rotte dei telefoni (/api/relay/...) e, solo da questo
//                    computer, la pagina con i telefoni collegati
//   porta 47601 UDP  risposta alla ricerca dei telefoni sul Wi-Fi
//
// Da fuori casa i telefoni lo raggiungono con WebRTC tramite il server
// pubblico PeerJS (connettore/peer.js), senza aprire porte sul router.
//
// Opzioni: --port N, --data <cartella>, --no-browser, --no-internet,
// --peer-server host:porta/percorso (altro server PeerJS).
const http = require('http');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const crypto = require('crypto');
const { createRelay, fileStore } = require('../server/relay/core');
const { startPeer } = require('./peer');

const VERSION = '0.1.0';
const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };
const PORT = Number(opt('port', process.env.MEMENTO_RELAY_PORT || 47600));
const DISCOVERY_PORT = PORT + 1;
const OPEN_BROWSER = !args.includes('--no-browser');
const DATA_DIR = opt('data', process.env.MEMENTO_RELAY_DIR || (process.platform === 'win32'
  ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'Memento Connettore')
  : path.join(os.homedir(), '.memento-connettore')));
const ADMIN_URL = `http://127.0.0.1:${PORT}/`;
const INTERNET = !args.includes('--no-internet');
const PEER_SERVER = opt('peer-server', process.env.MEMENTO_PEER_SERVER || '0.peerjs.com');

fs.mkdirSync(DATA_DIR, { recursive: true });
// Indirizzo PeerJS fisso e difficile da indovinare: lo ricevono solo i
// telefoni collegati.
const peerFile = path.join(DATA_DIR, 'peer.json');
let peerId;
try { peerId = JSON.parse(fs.readFileSync(peerFile, 'utf8')).id; } catch (_) { /* primo avvio */ }
if (!/^memento-[0-9a-f]{32}$/.test(peerId || '')) {
  peerId = `memento-${crypto.randomBytes(16).toString('hex')}`;
  fs.writeFileSync(peerFile, JSON.stringify({ id: peerId }));
}
let lastAdminPoll = 0;
const relay = createRelay({
  store: fileStore(DATA_DIR),
  name: os.hostname(),
  version: VERSION,
  extra: () => (INTERNET ? { peerId, peerServer: PEER_SERVER === '0.peerjs.com' ? '' : PEER_SERVER } : {}),
  // Un telefono chiede di collegarsi: se la pagina non e' aperta, la si apre.
  onRequest: () => { if (OPEN_BROWSER && Date.now() - lastAdminPoll > 8000) openBrowser(ADMIN_URL); },
});

function openBrowser(url) {
  if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url], { windowsHide: true }, () => {});
  else if (process.platform === 'darwin') execFile('open', [url], () => {});
  else execFile('xdg-open', [url], () => {});
}

// Indirizzi di questo computer sulla rete di casa (da scrivere sul telefono
// se la ricerca automatica non lo trova).
function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`${a.address}:${PORT}`);
  }
  return out;
}

// ---------------- Pagina del computer ----------------
const isLocal = (req) => {
  const ip = req.socket.remoteAddress || '';
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
};
// Contro le pagine web che provano a comandare il connettore dal browser:
// nome host locale e intestazione propria (che il browser non manda da un
// altro sito senza permesso).
const adminAllowed = (req) => isLocal(req) && /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')
  && (req.method === 'GET' || req.headers['x-memento-admin'] === '1');

function readJson(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => { data += c; if (data.length > 10000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(data || '{}')); } catch (_) { resolve({}); } });
  });
}
function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data === undefined ? { ok: true } : data));
}

async function handleAdmin(req, res, pathname) {
  if (!adminAllowed(req)) return json(res, 403, { error: 'Solo da questo computer' });
  const parts = pathname.split('/').filter(Boolean); // ['admin', ...]
  try {
    if (req.method === 'GET' && parts[1] === 'status') {
      lastAdminPoll = Date.now();
      return json(res, 200, { ...relay.admin.status(), requests: relay.admin.requests(), list: relay.admin.devices(), addresses: lanAddresses(), internet: peer.status.state, internetError: peer.status.error });
    }
    if (req.method === 'POST' && parts[1] === 'requests' && parts[3] === 'approve') return json(res, 200, relay.admin.approve(parts[2]));
    if (req.method === 'POST' && parts[1] === 'requests' && parts[3] === 'refuse') return json(res, 200, relay.admin.refuse(parts[2]));
    if (req.method === 'DELETE' && parts[1] === 'devices') return json(res, 200, relay.admin.removeDevice(parts[2]));
    if (req.method === 'PUT' && parts[1] === 'name') return json(res, 200, relay.admin.rename((await readJson(req)).name));
  } catch (e) {
    return json(res, e.status || 500, { error: e.status ? e.message : 'Errore interno' });
  }
  return json(res, 404, { error: 'Non trovato' });
}

const PAGE = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
const ICON = fs.readFileSync(path.join(__dirname, 'icon.svg'));

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  if (pathname.startsWith('/api/relay')) return relay.handle(req, res, req.url.slice('/api/relay'.length), req.socket.remoteAddress);
  if (pathname.startsWith('/admin/')) return handleAdmin(req, res, pathname);
  if ((pathname === '/' || pathname === '/icon.svg') && isLocal(req)) {
    const svg = pathname === '/icon.svg';
    res.writeHead(200, { 'Content-Type': svg ? 'image/svg+xml' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' });
    return res.end(svg ? ICON : PAGE);
  }
  res.writeHead(404); res.end();
});

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    // Gia' acceso: si apre solo la pagina.
    console.log(`Connettore gia' acceso sulla porta ${PORT}`);
    if (OPEN_BROWSER) openBrowser(ADMIN_URL);
    setTimeout(() => process.exit(0), 500);
    return;
  }
  throw e;
});
server.listen(PORT, '0.0.0.0', () => {
  console.log(`Memento Connettore ${VERSION} · ${ADMIN_URL} · dati in ${DATA_DIR}`);
  console.log(`Indirizzi: ${lanAddresses().join(', ') || '-'}`);
});

// ---------------- Fuori casa (WebRTC) ----------------
const peer = INTERNET
  ? startPeer({ id: peerId, server: PEER_SERVER, dispatch: relay.dispatch, log: (m) => console.log(m) })
  : { status: { state: 'off', error: '' }, stop() {} };

// ---------------- Ricerca sul Wi-Fi ----------------
const udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
udp.on('message', (msg, rinfo) => {
  if (msg.toString('utf8').trim() !== 'MEMENTO-RELAY?') return;
  const info = relay.info();
  const reply = Buffer.from(JSON.stringify({ kind: info.kind, name: info.name, hubId: info.hubId, port: PORT }));
  udp.send(reply, rinfo.port, rinfo.address);
});
udp.on('error', (e) => console.log(`Ricerca sul Wi-Fi non disponibile: ${e.message}`));
udp.bind(DISCOVERY_PORT);

module.exports = { server, udp, relay, peer };
