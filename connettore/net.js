'use strict';
// Indirizzo pubblico facoltativo del connettore (per chi lo vuole, oltre a
// PeerJS): DuckDNS per il nome, UPnP per aprire la porta sul router, e un
// controllo per capire se la linea e' dietro CGNAT (li' non puo' funzionare).
// Le richieste dei telefoni su questo indirizzo sono firmate: la chiave non
// viaggia, anche senza HTTPS (vedi verifySig in server/relay/core.js).
const dgram = require('dgram');
const os = require('os');

const fetchText = async (url, opts = {}, ms = 6000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    return { ok: res.ok, status: res.status, text: await res.text() };
  } finally { clearTimeout(t); }
};

// 10/8, 172.16/12, 192.168/16, 100.64/10 (CGNAT), 169.254/16
function isPrivateIp(ip) {
  const p = String(ip || '').split('.').map(Number);
  if (p.length !== 4 || p.some((n) => !(n >= 0 && n <= 255))) return true;
  return p[0] === 10 || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168)
    || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || (p[0] === 169 && p[1] === 254) || p[0] === 127;
}

async function publicIp() {
  for (const url of ['https://api.ipify.org', 'https://ifconfig.me/ip', 'https://icanhazip.com']) {
    try { const r = await fetchText(url); const ip = r.text.trim(); if (r.ok && /^\d+\.\d+\.\d+\.\d+$/.test(ip)) return ip; } catch (_) { /* prossimo */ }
  }
  return null;
}

// ---------------- DuckDNS ----------------
const cleanDomain = (d) => String(d || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\.duckdns\.org.*$/, '').replace(/[^a-z0-9-]/g, '');
async function duckdnsUpdate(domain, token) {
  const sub = cleanDomain(domain);
  if (!sub || !token) return { ok: false, error: 'dominio o token mancante' };
  try {
    const r = await fetchText(`https://www.duckdns.org/update?domains=${encodeURIComponent(sub)}&token=${encodeURIComponent(token)}&ip=`);
    return r.text.trim().startsWith('OK') ? { ok: true } : { ok: false, error: 'DuckDNS ha rifiutato dominio o token' };
  } catch (e) { return { ok: false, error: 'DuckDNS non raggiungibile' }; }
}

// ---------------- UPnP (Internet Gateway Device) ----------------
const ST = ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:device:InternetGatewayDevice:2', 'urn:schemas-upnp-org:service:WANIPConnection:1'];
function ssdpSearch(ms = 3000) {
  return new Promise((resolve) => {
    const sock = dgram.createSocket('udp4');
    const found = new Set();
    sock.on('message', (msg) => {
      const m = /^location:\s*(\S+)/im.exec(msg.toString());
      if (m) found.add(m[1]);
    });
    sock.on('error', () => { try { sock.close(); } catch (_) { /* chiuso */ } resolve([]); });
    sock.bind(() => {
      for (const st of ST) {
        const q = Buffer.from(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`);
        sock.send(q, 1900, '239.255.255.250');
      }
    });
    setTimeout(() => { try { sock.close(); } catch (_) { /* chiuso */ } resolve([...found]); }, ms);
  });
}
// Dalla descrizione del router: il servizio WANIPConnection/WANPPPConnection.
function parseDescription(xml, location) {
  const services = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)].map((m) => m[1]);
  for (const sv of services) {
    const type = (/<serviceType>\s*([^<]+?)\s*<\/serviceType>/i.exec(sv) || [])[1] || '';
    if (!/WAN(IP|PPP)Connection/.test(type)) continue;
    const ctrl = (/<controlURL>\s*([^<]+?)\s*<\/controlURL>/i.exec(sv) || [])[1];
    if (!ctrl) continue;
    const baseTag = (/<URLBase>\s*([^<]+?)\s*<\/URLBase>/i.exec(xml) || [])[1];
    return { type, url: new URL(ctrl, baseTag || location).toString() };
  }
  return null;
}
async function soap(svc, action, args) {
  const body = `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${svc.type}">${Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
  return fetchText(svc.url, { method: 'POST', body, headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"${svc.type}#${action}"` } });
}
// IP del computer sulla stessa rete del router.
function localIpFor(routerUrl) {
  const host = new URL(routerUrl).hostname.split('.').slice(0, 3).join('.');
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal && a.address.startsWith(`${host}.`)) return a.address;
  }
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) return a.address;
  return null;
}
async function findGateway() {
  for (const loc of await ssdpSearch()) {
    try {
      const r = await fetchText(loc);
      const svc = r.ok && parseDescription(r.text, loc);
      if (svc) return svc;
    } catch (_) { /* prossimo */ }
  }
  return null;
}
async function upnpMap(externalPort, internalPort) {
  const svc = await findGateway();
  if (!svc) return { ok: false, error: 'router senza UPnP (o UPnP spento)' };
  const client = localIpFor(svc.url);
  const r = await soap(svc, 'AddPortMapping', {
    NewRemoteHost: '', NewExternalPort: externalPort, NewProtocol: 'TCP', NewInternalPort: internalPort,
    NewInternalClient: client, NewEnabled: 1, NewPortMappingDescription: 'Memento Connettore', NewLeaseDuration: 7200,
  }).catch((e) => ({ ok: false, text: e.message }));
  let externalIp = null;
  try { externalIp = (/<NewExternalIPAddress>\s*([^<]*)</i.exec((await soap(svc, 'GetExternalIPAddress', {})).text) || [])[1] || null; } catch (_) { /* facoltativo */ }
  return r.ok ? { ok: true, externalIp } : { ok: false, externalIp, error: 'il router ha rifiutato l\'apertura della porta' };
}

// CGNAT: il router ha un indirizzo "esterno" privato, o diverso da quello
// che vede Internet.
function cgnatVerdict(routerIp, internetIp) {
  if (!routerIp || !internetIp) return null;
  return isPrivateIp(routerIp) || routerIp !== internetIp;
}

module.exports = { isPrivateIp, publicIp, duckdnsUpdate, cleanDomain, ssdpSearch, parseDescription, upnpMap, cgnatVerdict };
