const test = require('node:test');
const assert = require('node:assert');
const { airline, city, AIRLINES } = require('../public/airlines');

test('compagnia dal codice del volo', () => {
  assert.equal(airline('XZ').name, 'Aeroitalia');
  assert.equal(airline(' fr ').name, 'Ryanair');
  assert.equal(airline('QQ'), null);
  assert.equal(airline(''), null);
});

test('colori validi per tutte le compagnie', () => {
  const hex = /^#[0-9A-F]{6}$/i;
  for (const code of Object.keys(AIRLINES)) {
    assert.match(code, /^[A-Z0-9]{2}$/, code);
    const a = airline(code);
    assert.ok(a && a.name, code);
    for (const k of ['bg', 'bg2', 'text', 'accent']) assert.match(a[k], hex, `${code} ${k}`);
    (a.stripe || []).forEach((c) => assert.match(c, hex, code));
  }
});

test('citta dal codice dell aeroporto', () => {
  assert.equal(city('CTA'), 'Catania');
  assert.equal(city('bgy'), 'Bergamo');
  assert.equal(city('ZZZ'), '');
});

test('nome dell aeroporto', () => {
  const { airportName } = require('../public/airlines');
  assert.equal(airportName('CTA'), 'Fontanarossa');
  assert.equal(airportName('MAN'), '');
  assert.equal(airportName('ZZZ'), '');
});

test('sfumatura calcolata per le compagnie senza stile dedicato', () => {
  const et = airline('ET');
  assert.equal(et.name, 'Ethiopian Airlines');
  assert.notEqual(et.bg2, et.bg);
  assert.deepEqual(et.stripe, ['#078930', '#FCDD09', '#DA121A']);
  assert.equal(airline('JL').bg2, '#F2F2F2'); // bianco: appena piu' scuro, non grigio
});

test('nomi generici degli aeroporti non si mostrano', () => {
  const { airportName } = require('../public/airlines');
  assert.equal(airportName('DXB'), '');
  assert.equal(airportName('LAS'), 'Harry Reid');
});
