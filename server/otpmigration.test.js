'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parse, isMigration, base32 } = require('../public/otpmigration');

// Costruisce un'esportazione come quella di Google Authenticator.
function varint(n) {
  const out = [];
  while (n > 127) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  out.push(n);
  return out;
}
const bytesField = (f, b) => [...varint(f * 8 + 2), ...varint(b.length), ...b];
const intField = (f, v) => [...varint(f * 8), ...varint(v)];
const str = (s) => [...Buffer.from(s, 'utf8')];

function otp({ secret, name, issuer = '', algorithm = 1, digits = 1, type = 2 }) {
  return [
    ...bytesField(1, [...Buffer.from(secret)]),
    ...bytesField(2, str(name)),
    ...(issuer ? bytesField(3, str(issuer)) : []),
    ...intField(4, algorithm), ...intField(5, digits), ...intField(6, type),
  ];
}
function exportUrl(otps, { batchSize = 1, batchIndex = 0 } = {}) {
  const payload = [...otps.flatMap((o) => bytesField(1, otp(o))), ...intField(2, 1), ...intField(3, batchSize), ...intField(4, batchIndex), ...intField(5, 12345)];
  return 'otpauth-migration://offline?data=' + encodeURIComponent(Buffer.from(payload).toString('base64'));
}

test('base32 come RFC 4648', () => {
  assert.strictEqual(base32(Buffer.from('foobar')), 'MZXW6YTBOI');
  assert.strictEqual(base32(Buffer.from('Hello!')), 'JBSWY3DPEE');
});

test('riconosce il link di esportazione', () => {
  assert.ok(isMigration('otpauth-migration://offline?data=abc'));
  assert.ok(!isMigration('otpauth://totp/A?secret=ABC'));
  assert.strictEqual(parse('otpauth://totp/A?secret=ABC'), null);
  assert.strictEqual(parse('otpauth-migration://offline'), null);
});

test('legge piu account, emittente e nome', () => {
  const r = parse(exportUrl([
    { secret: 'Hello!', name: 'Utente A', issuer: 'Servizio A' },
    { secret: 'foobar', name: 'Servizio B:b@example.com' },
  ]));
  assert.strictEqual(r.accounts.length, 2);
  assert.deepStrictEqual(
    r.accounts.map(({ secret, issuer, account, supported }) => ({ secret, issuer, account, supported })),
    [
      { secret: 'JBSWY3DPEE', issuer: 'Servizio A', account: 'Utente A', supported: true },
      { secret: 'MZXW6YTBOI', issuer: 'Servizio B', account: 'b@example.com', supported: true },
    ],
  );
  assert.strictEqual(r.batchSize, 1);
  assert.strictEqual(r.batchIndex, 0);
  assert.strictEqual(r.batchId, 12345);
});

test('segna come non supportati HOTP, SHA256 e 8 cifre', () => {
  const r = parse(exportUrl([
    { secret: 'aaaaaa', name: 'H', type: 1 },
    { secret: 'bbbbbb', name: 'S', algorithm: 2 },
    { secret: 'cccccc', name: 'D', digits: 2 },
  ]));
  assert.deepStrictEqual(r.accounts.map((a) => a.supported), [false, false, false]);
  assert.strictEqual(r.accounts[0].type, 'hotp');
  assert.strictEqual(r.accounts[1].algorithm, 'SHA256');
  assert.strictEqual(r.accounts[2].digits, 8);
});

test('esportazione su piu QR e "+" diventato spazio', () => {
  const url = exportUrl([{ secret: '\xfb\xff\xfe', name: 'X' }], { batchSize: 3, batchIndex: 1 });
  const r = parse(decodeURIComponent(url).replace(/\+/g, ' '));
  assert.strictEqual(r.accounts.length, 1);
  assert.strictEqual(r.batchSize, 3);
  assert.strictEqual(r.batchIndex, 1);
});

test('dati rovinati: nessun errore, null', () => {
  assert.strictEqual(parse('otpauth-migration://offline?data=////'), null);
});
