const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRelay, fileStore } = require('../relay/core');

// Connettore dei telefoni nel server di casa: stesso codice del servizio per
// Windows. I file stanno in data/relay (RELAY_DIR per cambiarlo); con il
// database in memoria dei test, in una cartella temporanea.
function relayDir() {
  if (process.env.RELAY_DIR) return process.env.RELAY_DIR;
  if (process.env.DB_PATH === ':memory:') return fs.mkdtempSync(path.join(os.tmpdir(), 'memento-relay-'));
  return path.join(__dirname, '..', '..', 'data', 'relay');
}

const relay = createRelay({ store: fileStore(relayDir()), name: 'Memento', version: require('../../package.json').version });

// Rotte dei telefoni: prima del parser JSON generale e della sessione.
function phone(req, res) {
  relay.handle(req, res, req.url, req.ip);
}

// Rotte delle Impostazioni (sessione normale).
const settings = express.Router();
const wrap = (fn) => (req, res) => {
  try { const out = fn(req); res.json(out === undefined ? { ok: true } : out); } catch (e) {
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Errore interno' });
  }
};
settings.get('/status', wrap(() => ({ ...relay.admin.status(), requests: relay.admin.requests(), list: relay.admin.devices() })));
settings.post('/requests/:id/approve', wrap((req) => relay.admin.approve(req.params.id)));
settings.post('/requests/:id/refuse', wrap((req) => relay.admin.refuse(req.params.id)));
settings.delete('/devices/:id', wrap((req) => relay.admin.removeDevice(req.params.id)));
settings.put('/name', wrap((req) => relay.admin.rename(req.body && req.body.name)));

module.exports = { phone, settings, relay };
