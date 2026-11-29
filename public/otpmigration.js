'use strict';
// Esportazione di Google Authenticator ("Trasferisci account"):
// otpauth-migration://offline?data=<base64 di un messaggio protobuf>
//   MigrationPayload { 1: OtpParameters (ripetuto), 2: versione,
//                      3: numero di QR, 4: indice del QR, 5: id del lotto }
//   OtpParameters    { 1: segreto (byte), 2: nome, 3: emittente,
//                      4: algoritmo (1 SHA1, 2 SHA256, 3 SHA512, 4 MD5),
//                      5: cifre (1 = 6, 2 = 8), 6: tipo (1 HOTP, 2 TOTP), 7: contatore }
// Memento genera solo codici TOTP SHA1 a 6 cifre (30 s): gli altri vengono
// riportati con supported = false.
// Usato da app.js (window.MementoOtpMigration) e dai test (require).
(function (root) {
  const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

  function base32(bytes) {
    let bits = 0, value = 0, out = '';
    for (const b of bytes) {
      value = (value << 8) | b;
      bits += 8;
      while (bits >= 5) {
        out += B32[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) out += B32[(value << (5 - bits)) & 31];
    return out;
  }

  function base64ToBytes(s) {
    // Nei link il "+" diventa spesso uno spazio; accetta anche base64url.
    let clean = s.replace(/ /g, '+').replace(/-/g, '+').replace(/_/g, '/').replace(/[^A-Za-z0-9+/]/g, '');
    while (clean.length % 4) clean += '=';
    if (typeof atob === 'function') return Uint8Array.from(atob(clean), (c) => c.charCodeAt(0));
    return new Uint8Array(Buffer.from(clean, 'base64'));
  }

  // Lettore protobuf minimo: varint (tipo 0) e lunghezza+dati (tipo 2).
  function readMessage(bytes) {
    const fields = [];
    let i = 0;
    const varint = () => {
      let result = 0, shift = 0, b;
      do {
        if (i >= bytes.length) throw new Error('troncato');
        b = bytes[i++];
        result += (b & 0x7f) * 2 ** shift;
        shift += 7;
      } while (b & 0x80);
      return result;
    };
    while (i < bytes.length) {
      const key = varint();
      const field = Math.floor(key / 8), wire = key % 8;
      if (wire === 0) fields.push({ field, value: varint() });
      else if (wire === 2) {
        const len = varint();
        if (i + len > bytes.length) throw new Error('troncato');
        fields.push({ field, bytes: bytes.subarray(i, i + len) });
        i += len;
      } else if (wire === 1) i += 8;
      else if (wire === 5) i += 4;
      else throw new Error('formato sconosciuto');
    }
    return fields;
  }

  const utf8 = (b) => new TextDecoder().decode(b);
  const ALGO = { 0: 'SHA1', 1: 'SHA1', 2: 'SHA256', 3: 'SHA512', 4: 'MD5' };

  function isMigration(text) {
    return /^otpauth-migration:\/\//i.test(String(text || '').trim());
  }

  function parse(text) {
    const s = String(text || '').trim();
    if (!isMigration(s)) return null;
    const q = s.indexOf('?');
    const params = new URLSearchParams(q >= 0 ? s.slice(q + 1).replace(/\+/g, '%2B') : '');
    const data = params.get('data');
    if (!data) return null;
    let fields;
    try { fields = readMessage(base64ToBytes(data)); } catch (_) { return null; }
    const accounts = [];
    let batchSize = 1, batchIndex = 0, batchId = null;
    for (const f of fields) {
      if (f.field === 1 && f.bytes) {
        const o = { secret: '', account: '', issuer: '', algorithm: 'SHA1', digits: 6, type: 'totp' };
        let counter = 0;
        try {
          for (const p of readMessage(f.bytes)) {
            if (p.field === 1 && p.bytes) o.secret = base32(p.bytes);
            else if (p.field === 2 && p.bytes) o.account = utf8(p.bytes);
            else if (p.field === 3 && p.bytes) o.issuer = utf8(p.bytes);
            else if (p.field === 4) o.algorithm = ALGO[p.value] || 'SHA1';
            else if (p.field === 5) o.digits = p.value === 2 ? 8 : 6;
            else if (p.field === 6) o.type = p.value === 1 ? 'hotp' : 'totp';
            else if (p.field === 7) counter = p.value;
          }
        } catch (_) { continue; }
        if (!o.secret) continue;
        // Il nome spesso e' "Emittente:account": si tiene solo l'account.
        if (o.account.includes(':')) {
          const [pre, rest] = o.account.split(/:(.*)/s);
          if (!o.issuer) o.issuer = pre.trim();
          if (pre.trim() === o.issuer) o.account = rest.trim();
        }
        o.supported = o.type === 'totp' && o.algorithm === 'SHA1' && o.digits === 6;
        if (o.type === 'hotp') o.counter = counter;
        accounts.push(o);
      } else if (f.field === 3) batchSize = f.value || 1;
      else if (f.field === 4) batchIndex = f.value || 0;
      else if (f.field === 5) batchId = f.value;
    }
    return { accounts, batchSize, batchIndex, batchId };
  }

  const api = { parse, isMigration, base32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.MementoOtpMigration = api;
})(typeof window !== 'undefined' ? window : this);
