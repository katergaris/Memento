'use strict';
// Connettore raggiungibile da fuori casa senza configurare niente: si
// registra sul server pubblico PeerJS con un indirizzo suo e accetta
// collegamenti WebRTC dai telefoni (stesso protocollo della libreria PeerJS
// 1.5 usata nell'app, canale "json"). Il server PeerJS presenta solo le due
// parti; i dati passano direttamente o, se le reti non lo permettono, dai
// server TURN pubblici di PeerJS. In ogni caso restano cifrati dai telefoni.
//
// Sul canale viaggiano richieste e risposte come quelle HTTP, a pezzi:
//   {t:'req', id, i, n, s}  ->  JSON {method, path, auth, body}
//   {t:'res', id, i, n, s}  <-  JSON {status, body}
const crypto = require('crypto');

const ICE = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
];
const PART = 5000; // caratteri: il canale json di PeerJS rifiuta messaggi oltre ~16 KB

function loadWebRTC() {
  try { return require('node-datachannel/polyfill'); } catch (_) { return null; }
}

// server: "0.peerjs.com" oppure "host:porta/percorso" (come memento-peer-server nell'app)
function parseServer(text) {
  const m = String(text || '0.peerjs.com').match(/^(?:(wss?|https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/);
  const secure = !(m && (m[1] === 'http' || m[1] === 'ws'));
  return { host: m ? m[2] : '0.peerjs.com', port: Number(m && m[3]) || (secure ? 443 : 80), path: (m && m[4]) || '/', secure };
}

// Ricompone le richieste a pezzi, le passa al connettore e rimanda la
// risposta a pezzi (separato dal canale per poterlo provare nei test).
function channelHandler(dispatch, out, ip) {
  const parts = new Map();
  return (msg) => {
    if (!msg || msg.t !== 'req' || typeof msg.id !== 'string' || !(msg.n > 0 && msg.n <= 2000) || !(msg.i >= 0 && msg.i < msg.n)) return;
    const list = parts.get(msg.id) || new Array(msg.n);
    list[msg.i] = String(msg.s || '');
    parts.set(msg.id, list);
    if (parts.size > 50) parts.delete(parts.keys().next().value);
    if (list.filter((x) => x !== undefined).length < msg.n) return;
    parts.delete(msg.id);
    let req;
    try { req = JSON.parse(list.join('')); } catch (_) { return; }
    const res = dispatch(String(req.method || 'GET').toUpperCase(), String(req.path || '/'), req.auth || '', typeof req.body === 'string' ? req.body : '', ip);
    const text = JSON.stringify(res);
    const n = Math.max(1, Math.ceil(text.length / PART));
    for (let i = 0; i < n; i++) out({ t: 'res', id: msg.id, i, n, s: text.slice(i * PART, (i + 1) * PART) });
  };
}

function startPeer({ id, dispatch, server, log = () => {} }) {
  const rtc = loadWebRTC();
  const status = { state: rtc ? 'starting' : 'unavailable', id, error: rtc ? '' : 'WebRTC non disponibile (node-datachannel mancante)' };
  if (!rtc) return { status, stop() {} };
  const srv = parseServer(server);
  const conns = new Map();
  let ws = null;
  let heartbeat = null;
  let retry = null;
  let delay = 2000;
  let stopped = false;

  const sendWs = (msg) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); };

  function connect() {
    if (stopped) return;
    const url = `${srv.secure ? 'wss' : 'ws'}://${srv.host}:${srv.port}${srv.path.replace(/\/?$/, '/')}peerjs?key=peerjs&id=${encodeURIComponent(id)}&token=${crypto.randomBytes(8).toString('hex')}&version=1.5.5`;
    try { ws = new WebSocket(url); } catch (e) { status.state = 'offline'; status.error = e.message; schedule(); return; }
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch (_) { return; }
      onSignal(msg);
    };
    ws.onclose = () => {
      clearInterval(heartbeat);
      if (status.state === 'online') log('PeerJS: collegamento perso, riprovo');
      if (status.state !== 'taken') status.state = 'offline';
      schedule();
    };
    ws.onerror = () => { status.error = 'server PeerJS non raggiungibile'; };
  }
  function schedule() {
    if (stopped) return;
    clearTimeout(retry);
    retry = setTimeout(connect, delay);
    delay = Math.min(delay * 2, 60000);
  }

  function onSignal(msg) {
    const p = msg.payload || {};
    switch (msg.type) {
      case 'OPEN':
        status.state = 'online'; status.error = ''; delay = 2000;
        log(`PeerJS: raggiungibile da fuori casa (${id})`);
        clearInterval(heartbeat);
        heartbeat = setInterval(() => sendWs({ type: 'HEARTBEAT' }), 5000);
        break;
      case 'ID-TAKEN':
        // la sessione precedente non e' ancora scaduta sul server
        status.state = 'taken'; status.error = 'indirizzo occupato, riprovo';
        try { ws.close(); } catch (_) { /* gia' chiuso */ }
        break;
      case 'ERROR': case 'INVALID-KEY':
        status.error = (p && p.msg) || msg.type;
        break;
      case 'OFFER':
        if (p.type === 'data' && p.connectionId) answer(msg.src, p).catch((e) => log(`PeerJS: offerta non riuscita: ${e.message}`));
        break;
      case 'CANDIDATE': {
        const c = conns.get(p.connectionId);
        if (!c || !p.candidate) break;
        if (c.ready) c.pc.addIceCandidate(p.candidate).catch(() => {});
        else c.pending.push(p.candidate);
        break;
      }
      case 'LEAVE': case 'EXPIRE': {
        for (const [cid, c] of conns) if (c.peer === msg.src) close(cid);
        break;
      }
      default: break;
    }
  }

  function close(cid) {
    const c = conns.get(cid);
    if (!c) return;
    conns.delete(cid);
    clearTimeout(c.idle);
    try { c.pc.close(); } catch (_) { /* gia' chiusa */ }
  }

  async function answer(src, p) {
    if (conns.size > 20) close(conns.keys().next().value);
    const pc = new rtc.RTCPeerConnection({ iceServers: ICE });
    const c = { pc, peer: src, ready: false, pending: [], idle: null };
    conns.set(p.connectionId, c);
    const bump = () => { clearTimeout(c.idle); c.idle = setTimeout(() => close(p.connectionId), 120000); };
    bump();
    pc.onicecandidate = (ev) => {
      if (!ev.candidate) return;
      sendWs({ type: 'CANDIDATE', dst: src, payload: { candidate: { candidate: ev.candidate.candidate, sdpMid: ev.candidate.sdpMid, sdpMLineIndex: ev.candidate.sdpMLineIndex }, type: 'data', connectionId: p.connectionId } });
    };
    pc.onconnectionstatechange = () => { if (['failed', 'closed'].includes(pc.connectionState)) close(p.connectionId); };
    pc.ondatachannel = (ev) => wire(ev.channel, src, bump);
    await pc.setRemoteDescription(p.sdp);
    c.ready = true;
    for (const cand of c.pending.splice(0)) pc.addIceCandidate(cand).catch(() => {});
    const ans = await pc.createAnswer();
    await pc.setLocalDescription(ans);
    sendWs({ type: 'ANSWER', dst: src, payload: { sdp: { type: 'answer', sdp: pc.localDescription.sdp }, type: 'data', connectionId: p.connectionId, browser: 'memento-connettore' } });
  }

  // Canale "json" di PeerJS: testo JSON codificato in UTF-8, in binario.
  function wire(dc, src, bump) {
    dc.binaryType = 'arraybuffer';
    const out = (obj) => { try { dc.send(Buffer.from(JSON.stringify(obj), 'utf8')); } catch (_) { /* chiuso */ } };
    const onMsg = channelHandler(dispatch, out, `peer:${src}`);
    dc.onmessage = (ev) => {
      bump();
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch (_) { return; }
      onMsg(msg);
    };
  }

  connect();
  return {
    status,
    stop() {
      stopped = true;
      clearTimeout(retry); clearInterval(heartbeat);
      for (const cid of [...conns.keys()]) close(cid);
      try { if (ws) ws.close(); } catch (_) { /* gia' chiuso */ }
    },
  };
}

module.exports = { startPeer, parseServer, channelHandler, ICE };
