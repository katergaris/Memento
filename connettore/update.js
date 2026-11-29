'use strict';
// Aggiornamento del connettore: release "connettore-vX.Y.Z" di GitHub con
// l'installatore per Windows. Si scarica e si avvia in modo silenzioso:
// chiude il connettore, lo sostituisce e lo riapre.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const REPO = 'katergaris/Memento';
const newer = (a, b) => {
  const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
};

// La release piu' recente con un installatore .exe.
function pickRelease(releases, current) {
  let best = null;
  for (const r of releases || []) {
    const m = /^connettore-v(\d+\.\d+\.\d+)$/.exec(r.tag_name || '');
    if (!m || r.draft) continue;
    const asset = (r.assets || []).find((a) => /\.exe$/i.test(a.name));
    if (!asset) continue;
    if (!best || newer(m[1], best.version)) best = { version: m[1], url: asset.browser_download_url, size: asset.size, notes: r.body || '' };
  }
  return best && newer(best.version, current) ? best : null;
}

async function check(current) {
  const res = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'memento-connettore' } });
  if (!res.ok) throw new Error(`GitHub: ${res.status}`);
  return pickRelease(await res.json(), current);
}

async function install(rel) {
  if (process.platform !== 'win32') throw new Error('Aggiornamento automatico solo su Windows');
  if (!rel.url.startsWith(`https://github.com/${REPO}/releases/download/`)) throw new Error('indirizzo non valido');
  const res = await fetch(rel.url, { headers: { 'User-Agent': 'memento-connettore' } });
  if (!res.ok) throw new Error(`download: ${res.status}`);
  const file = path.join(os.tmpdir(), `memento-connettore-${rel.version}.exe`);
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  // L'installatore chiude questo processo (per nome dell'eseguibile) e
  // riapre il connettore alla fine.
  spawn(file, ['/SILENT', '/SUPPRESSMSGBOXES', '/NORESTART'], { detached: true, stdio: 'ignore' }).unref();
  return { file };
}

module.exports = { check, install, pickRelease, newer };
