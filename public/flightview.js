'use strict';
// Stato dei voli dalla pagina pubblica di FlightView (OAG): l'app Android
// la apre in una finestra invisibile sul telefono di chi usa Memento, ne
// prende il testo e qui lo si legge. Nessuna chiave, nessun server di
// Memento in mezzo. Se la pagina cambia, parse() restituisce null e restano
// l'ora scritta a mano e il tasto che apre il sito.
// Usato da app.js e native.js (window.MementoFlightView) e dai test.
(function (root) {
  const STATUS = {
    scheduled: 'scheduled', 'on time': 'scheduled', delayed: 'delayed', departed: 'departed', 'in air': 'departed', 'en route': 'departed',
    landed: 'landed', arrived: 'landed', cancelled: 'cancelled', canceled: 'cancelled', diverted: 'diverted',
  };

  // Indirizzo della pagina del volo: compagnia, numero, giorno (AAAA-MM-GG)
  // e, se c'e', aeroporto di partenza.
  function url(carrier, flight, date, from) {
    const d = String(date || '').slice(0, 10).replace(/-/g, '');
    const q = [`date=${d}`, from ? `depapt=${encodeURIComponent(from)}` : ''].filter(Boolean).join('&');
    return `https://www.flightview.com/flight-tracker/${encodeURIComponent(carrier)}/${encodeURIComponent(String(flight).replace(/^0+(?=\d)/, ''))}?${q}`;
  }

  // Una delle due parti (partenza o arrivo) del testo della pagina.
  function side(block) {
    const val = (label) => {
      const m = block.match(new RegExp(`${label}:?[ \\t]*([^\\n]*)`, 'i'));
      return m ? m[1].trim() : '';
    };
    const time = (label) => { const m = val(`${label} Time`).match(/^(\d{1,2}):(\d{2})/); return m ? `${m[1].padStart(2, '0')}:${m[2]}` : ''; };
    const ap = val('Airport');
    const code = (ap.match(/\(([A-Z]{3})\)\s*$/) || [])[1] || '';
    return {
      airport: code, scheduled: time('Scheduled'), estimated: time('Estimated'), actual: time('Actual'),
      terminal: val('Terminal'), gate: val('Gate'), baggage: val('Baggage'),
    };
  }

  // Testo della pagina -> { status, dep, arr } oppure { notFound: true } o null.
  function parse(text) {
    const t = String(text || '').replace(/\r/g, '');
    if (/unable to find any flights/i.test(t)) return { notFound: true };
    const s = t.indexOf('FLIGHT STATUS');
    const d = t.indexOf('\nDeparture\n', s);
    const a = t.indexOf('\nArrival\n', d);
    if (s < 0 || d < 0 || a < 0) return null;
    const raw = (t.slice(s + 13, d).split('\n').map((x) => x.trim()).find(Boolean) || '').toLowerCase();
    const end = t.indexOf('Flight Details', a);
    const dep = side(t.slice(d, a));
    const arr = side(t.slice(a, end < 0 ? undefined : end));
    if (!dep.scheduled && !dep.estimated && !dep.actual) return null;
    return { status: STATUS[raw] || 'other', statusText: raw, dep, arr };
  }

  // Minuti di ritardo della partenza (stimata o effettiva meno prevista).
  function delayMinutes(info) {
    if (!info || !info.dep) return 0;
    const now = info.dep.actual || info.dep.estimated;
    if (!now || !info.dep.scheduled) return 0;
    const m = (x) => { const [h, mi] = x.split(':').map(Number); return h * 60 + mi; };
    let diff = m(now) - m(info.dep.scheduled);
    if (diff < -720) diff += 1440; // dopo mezzanotte
    if (diff > 720) diff -= 1440;
    return diff;
  }

  const api = { url, parse, delayMinutes };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MementoFlightView = api;
})(typeof window !== 'undefined' ? window : globalThis);
