const test = require('node:test');
const assert = require('node:assert');
const { url, parse, delayMinutes } = require('../public/flightview');

// Testo come lo mostra la pagina (document.body.innerText), accorciato.
const PAGE = `My Trips
Ryanair (FR) 2261

FLIGHT STATUS

Delayed

Note: a map will be available after the aircraft is in the air.

Departure

Airport\tFrankfurt Main (FRA)
Scheduled Time:\t23:50, Dec 07
Estimated Time:\t00:20, Dec 08
Terminal:\t1
Gate:\tZ52
Duration:\t8 hr 35 min
More airport info:\t
Departures

Arrival

Airport\tFiumicino (FCO)
Scheduled Time:\t17:55, Dec 07
Estimated Time:\t17:55, Dec 07
Terminal:\t1
Baggage:\t28
More airport info:\t
Arrivals

Flight Details

Aircraft\tAirbus A220-300
`;

test('indirizzo della pagina del volo', () => {
  assert.equal(url('FR', '2261', '2026-12-07', 'BGY'), 'https://www.flightview.com/flight-tracker/FR/2261?date=20261207&depapt=BGY');
  assert.equal(url('AZ', '0608', '2026-12-08'), 'https://www.flightview.com/flight-tracker/AZ/608?date=20261208');
});

test('stato, orari, terminal e gate', () => {
  const p = parse(PAGE);
  assert.equal(p.status, 'delayed');
  assert.deepEqual(p.dep, { airport: 'FRA', scheduled: '23:50', estimated: '00:20', actual: '', terminal: '1', gate: 'Z52', baggage: '' });
  assert.equal(p.arr.airport, 'FCO');
  assert.equal(p.arr.baggage, '28');
  assert.equal(delayMinutes(p), 30); // a cavallo della mezzanotte
});

test('volo non trovato o pagina cambiata', () => {
  assert.deepEqual(parse('Something went wrong...\nWe are unable to find any flights you requested.'), { notFound: true });
  assert.equal(parse('pagina nuova senza i soliti titoli'), null);
  assert.equal(parse(''), null);
});
