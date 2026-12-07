'use strict';
// Funzioni del telefono per l'app Android: notifiche delle scadenze,
// impronta (sblocco e conferma del vault), sincronizzazione con Google
// Drive. Ognuna degrada senza errori se il plugin non c'e' (browser, test).
(function () {
  const Cap = window.Capacitor;
  const plugin = (name) => (Cap && Cap.Plugins && Cap.Plugins[name]) || null;
  const tr = (k, p) => window.MementoI18n.t(k, p);
  const pref = (key, def) => { try { return { ...def, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch (_) { return { ...def }; } };
  const setPref = (key, value) => localStorage.setItem(key, JSON.stringify(value));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const json = async (be, path) => { const r = await be.request(path, {}); if (!r.ok) throw new Error('richiesta non riuscita'); return r.json(); };

  // ==================================================================
  // NOTIFICHE DELLE SCADENZE (notifiche locali, funzionano senza rete)
  // ==================================================================
  const NOTIFY_KEY = 'memento-notify';
  const notifyId = (key) => { let h = 0; for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) | 0; return Math.abs(h) % 2147483000 + 1; };
  const at = (date, time) => new Date(`${String(date).slice(0, 10)}T${time}:00`);
  const Notify = {
    available: () => !!plugin('LocalNotifications'),
    // on = scadenze (da accendere), flights = voli (accesi finche' non si spengono)
    settings: () => pref(NOTIFY_KEY, { on: false, hour: 9, flights: true, live: true }),
    async enable(on) {
      const LN = plugin('LocalNotifications');
      if (on && LN) {
        const perm = await LN.requestPermissions();
        if (perm.display !== 'granted') throw new Error(tr('notify_denied'));
      }
      setPref(NOTIFY_KEY, { ...Notify.settings(), on });
      if (!on && LN) await Notify.clear();
    },
    async enableFlights(on) {
      const LN = plugin('LocalNotifications');
      if (on && LN) {
        const perm = await LN.requestPermissions();
        if (perm.display !== 'granted') throw new Error(tr('notify_denied'));
      }
      setPref(NOTIFY_KEY, { ...Notify.settings(), flights: on, flightsAsked: true });
    },
    // Prima carta d'imbarco salvata: si chiede il permesso una volta sola.
    async askFlights() {
      const LN = plugin('LocalNotifications');
      const s = Notify.settings();
      if (!LN || !s.flights || s.flightsAsked) return;
      setPref(NOTIFY_KEY, { ...s, flightsAsked: true });
      try { await LN.requestPermissions(); } catch (_) { /* rifiutato */ }
    },
    setHour(hour) { setPref(NOTIFY_KEY, { ...Notify.settings(), hour }); },
    async clear() {
      const LN = plugin('LocalNotifications');
      if (!LN) return;
      const pending = await LN.getPending();
      if (pending.notifications.length) await LN.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    },
    // Notifiche di una carta d'imbarco: il giorno prima e tre ore prima della
    // partenza; senza orario, la mattina del volo e la sera prima.
    flightNotifications(card, now = Date.now(), shownIds = new Set()) {
      const A = window.MementoAirlines;
      const bp = window.MementoBCBP && window.MementoBCBP.parse(card.number);
      const leg = bp && bp.legs[0];
      const date = (leg && leg.date) || (card.expiry_date && card.expiry_date.slice(0, 10));
      if (!date) return [];
      const from = leg ? leg.from : '';
      const to = bp ? bp.legs[bp.legs.length - 1].to : '';
      const city = (c) => (A && A.city(c)) || c;
      const route = from && to ? `${city(from)} → ${city(to)}` : card.name;
      const flight = leg ? `${leg.carrier} ${leg.flight}` : card.name;
      const time = card.flight_time || '';
      const seat = leg && leg.seat ? `${tr('card_flight_seat')} ${leg.seat}` : '';
      const extra = { type: 'card', id: card.id };
      const list = [];
      // Fine del giorno del volo: dopo, la notifica fissa si toglie.
      const [yy, mm, dd] = date.split('-').map(Number);
      const until = new Date(yy, mm - 1, dd + 1).getTime();
      const add = (when, title, body, tag, fixed = false, end = until) => {
        const id = notifyId(`volo:${card.id}:${tag}:${date}:${time}`);
        if (isNaN(when)) return;
        // La notifica fissa, se il suo momento e' passato ma il volo no (carta
        // salvata all'ultimo), compare subito; se e' gia' sullo schermo resta.
        if (when.getTime() <= now) {
          if (!fixed || now >= end || shownIds.has(id)) return;
          when = new Date(now + 3000);
        }
        const n = { id, title, body, schedule: { at: when, allowWhileIdle: true }, extra: { ...extra, until } };
        // Notifica fissa: resta in cima finche' il volo non e' passato e
        // ogni tocco riapre la carta d'imbarco con il codice.
        if (fixed) Object.assign(n, { ongoing: true, autoCancel: false });
        list.push(n);
      };
      if (time) {
        // Ritardo letto da FlightView (se c'e'): le notifiche si spostano.
        const live = FlightLive.cached(card.id);
        const late = live && window.MementoFlightView ? window.MementoFlightView.delayMinutes(live.info) : 0;
        const dep = new Date(at(date, time).getTime() + (late > 0 && late < 720 ? late : 0) * 60000);
        add(new Date(dep.getTime() - 24 * 3600 * 1000), tr('card_flight_notify_tomorrow', { route }), [flight, time].join(' · '), 'giorno');
        add(new Date(dep.getTime() - 3 * 3600 * 1000), tr('card_flight_notify_soon', { flight, time }), [route, seat].filter(Boolean).join(' · '), 'ore', true, dep.getTime());
      } else {
        const eve = at(date, '19:00'); eve.setDate(eve.getDate() - 1);
        add(eve, tr('card_flight_notify_tomorrow', { route }), flight, 'giorno');
        add(at(date, '07:00'), tr('card_flight_notify_today', { route }), [flight, seat].filter(Boolean).join(' · '), 'ore', true);
      }
      return list;
    },
    // Riprogramma tutto: le scadenze dei prossimi 60 giorni (promemoria con
    // la loro ora, il resto all'ora scelta) e i voli. Aggiorna anche il widget.
    async reschedule(be) {
      const LN = plugin('LocalNotifications');
      const s = Notify.settings();
      let cards = [];
      try { cards = (await json(be, '/cards')).filter((c) => c.kind === 'volo'); } catch (_) { cards = null; }
      if (cards) Device.updateWidget(cards);
      if (!LN) return;
      // Notifiche fisse di voli gia' passati (o di carte cancellate): via.
      const shownIds = new Set();
      try {
        const live = new Set((cards || []).map((c) => String(c.id)));
        const { notifications: shown } = await LN.getDeliveredNotifications();
        (shown || []).forEach((n) => shownIds.add(n.id));
        const stale = (shown || []).filter((n) => n.extra && n.extra.type === 'card' && (Number(n.extra.until) < Date.now() || (cards && !live.has(String(n.extra.id)))));
        if (stale.length) await LN.removeDeliveredNotifications({ notifications: stale });
      } catch (_) { /* elenco non disponibile */ }
      let flightsOk = false;
      if (s.flights && cards) { try { flightsOk = (await LN.checkPermissions()).display === 'granted'; } catch (_) { flightsOk = false; } }
      if (!s.on && !flightsOk) return;
      const notifications = [];
      if (s.on) {
        let upcoming, reminders;
        try {
          [upcoming, reminders] = await Promise.all([json(be, '/search/reminders/upcoming?days=60'), json(be, '/reminders')]);
        } catch (_) { return; } // bloccata o senza rete: si riprova alla prossima modifica
        const times = new Map(reminders.map((r) => [String(r.id), r.time]));
        const typeLabel = { reminder: tr('type_reminder'), account: tr('type_account'), document: tr('type_document'), project: tr('type_project') };
        const now = Date.now();
        let hidden = [];
        try { hidden = JSON.parse(localStorage.getItem('memento-hidden-sections') || '[]'); } catch (_) { hidden = []; }
        const viewOf = { project: 'projects', account: 'accounts', document: 'drive' };
        upcoming.filter((x) => !hidden.includes(viewOf[x.type])).forEach((x) => {
          const time = x.type === 'reminder' && times.get(String(x.id)) ? times.get(String(x.id)).slice(0, 5) : `${String(s.hour).padStart(2, '0')}:00`;
          const when = at(x.date, time);
          if (isNaN(when) || when.getTime() <= now) return;
          const title = x.type === 'account' ? tr('today_renewal_of', { name: x.label }) : x.label;
          notifications.push({ id: notifyId(`${x.type}:${x.id}:${x.date}`), title, body: typeLabel[x.type] || '', schedule: { at: when, allowWhileIdle: true }, extra: { type: x.type, id: x.id } });
        });
      }
      if (flightsOk) cards.forEach((c) => notifications.push(...Notify.flightNotifications(c, Date.now(), shownIds)));
      notifications.sort((a, b) => a.schedule.at - b.schedule.at);
      await Notify.clear();
      if (notifications.length) await LN.schedule({ notifications: notifications.slice(0, 60) });
    },
    // Tocco su una notifica: apre la carta d'imbarco.
    wireTaps() {
      const LN = plugin('LocalNotifications');
      if (!LN || Notify.wired) return;
      Notify.wired = true;
      LN.addListener('localNotificationActionPerformed', (e) => {
        const x = e && e.notification && e.notification.extra;
        if (x && x.type === 'card' && x.id) window.MementoShell.openLink(`memento://carta/${x.id}`);
      });
    },
  };

  // ==================================================================
  // STATO DEL VOLO DA FLIGHTVIEW: la pagina pubblica del volo si apre in
  // una finestra invisibile sul telefono (plugin MementoDevice) e se ne legge
  // il testo con flightview.js. Solo su richiesta: quando si aggiunge la
  // carta e con il tasto "Aggiorna". Ultimo risultato salvato sul telefono.
  // ==================================================================
  const LIVE_KEY = 'memento-flight-live:';
  const FlightLive = {
    available: () => !!plugin('MementoDevice') && !!window.MementoFlightView && Notify.settings().live !== false,
    // Primo volo della carta: dal codice del biglietto o dal nome.
    target(card) {
      const bp = window.MementoBCBP && window.MementoBCBP.parse(card.number);
      const leg = bp && bp.legs[0];
      if (leg && leg.date) return { carrier: leg.carrier, flight: leg.flight, date: leg.date, from: leg.from };
      const f = String(card.name || '').match(/\b([A-Z0-9]{2})\s?(\d{1,4})\b/);
      const r = String(card.name || '').match(/\b([A-Z]{3})\s*(?:→|->|-)/);
      const date = card.expiry_date && card.expiry_date.slice(0, 10);
      return f && date ? { carrier: f[1], flight: f[2], date, from: r ? r[1] : '' } : null;
    },
    async lookup(t) {
      const D = plugin('MementoDevice');
      if (!D || !t || !window.MementoFlightView) return null;
      const r = await D.readPage({ url: window.MementoFlightView.url(t.carrier, t.flight, t.date, t.from), timeout: 20000 });
      return window.MementoFlightView.parse(r && r.text);
    },
    cached(id) { try { return JSON.parse(localStorage.getItem(LIVE_KEY + id) || 'null'); } catch (_) { return null; } },
    async refresh(card) {
      const info = await FlightLive.lookup(FlightLive.target(card));
      if (info && !info.notFound) localStorage.setItem(LIVE_KEY + card.id, JSON.stringify({ info, at: Date.now() }));
      return info;
    },
    forget(id) { localStorage.removeItem(LIVE_KEY + id); },
  };

  // ==================================================================
  // ROTAZIONE E WIDGET (plugin MementoDevice dell'app)
  // ==================================================================
  const Device = {
    // Carta d'imbarco aperta: lo schermo resta in verticale.
    lockPortrait() {
      const D = plugin('MementoDevice');
      if (D) return D.lockPortrait().catch(() => {});
      try { return screen.orientation.lock('portrait').catch(() => {}); } catch (_) { return Promise.resolve(); }
    },
    unlock() {
      const D = plugin('MementoDevice');
      if (D) return D.unlockOrientation().catch(() => {});
      try { screen.orientation.unlock(); } catch (_) { /* niente */ }
      return Promise.resolve();
    },
    // Prossimo volo sul widget: si manda appena c'e' (anche settimane prima)
    // con l'intervallo in cui mostrarlo, dalla mezzanotte del giorno prima
    // alla fine del giorno del volo; il widget si ridisegna da solo ogni mezz'ora,
    // quindi compare anche se l'app non si apre. Testo con la data, non
    // "domani": resterebbe vecchio.
    nextFlight(cards, now = new Date()) {
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const lang = (window.MementoI18n && window.MementoI18n.getLang && window.MementoI18n.getLang()) === 'en' ? 'en-GB' : 'it-IT';
      let best = null;
      cards.forEach((c) => {
        const bp = window.MementoBCBP && window.MementoBCBP.parse(c.number);
        const leg = bp && bp.legs[0];
        const date = (leg && leg.date) || (c.expiry_date && c.expiry_date.slice(0, 10));
        if (!date) return;
        const [y, m, d] = date.split('-').map(Number);
        const day = new Date(y, m - 1, d);
        if (day < today) return;
        const sortKey = `${date} ${c.flight_time || '99:99'}`;
        if (best && best.sortKey <= sortKey) return;
        const route = leg ? `${leg.from} → ${bp.legs[bp.legs.length - 1].to}` : c.name;
        const label = day.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', '');
        best = { sortKey, id: String(c.id), title: `✈ ${route}`, sub: [label, c.flight_time, leg ? `${leg.carrier} ${leg.flight}` : ''].filter(Boolean).join(' · '),
          from: new Date(y, m - 1, d - 1).getTime(), until: new Date(y, m - 1, d + 1).getTime() };
      });
      return best;
    },
    updateWidget(cards) {
      const D = plugin('MementoDevice');
      if (!D) return;
      const f = Device.nextFlight(cards);
      (f ? D.setWidgetFlight({ id: f.id, title: f.title, sub: f.sub, from: f.from, until: f.until }) : D.clearWidgetFlight()).catch(() => {});
    },
  };

  // ==================================================================
  // IMPRONTA
  // ==================================================================
  const BIO_KEY = 'memento-bio';
  const BIO_SERVER = 'io.github.katergaris.memento';
  const Bio = {
    settings: () => pref(BIO_KEY, { unlock: false, vault: false }),
    async available() {
      const NB = plugin('NativeBiometric');
      if (!NB) return false;
      try { return !!(await NB.isAvailable()).isAvailable; } catch (_) { return false; }
    },
    async verify(reason) {
      const NB = plugin('NativeBiometric');
      if (!NB) return true;
      try {
        await NB.verifyIdentity({ title: 'Memento', reason, subtitle: reason, negativeButtonText: tr('btn_cancel') });
        return true;
      } catch (_) { return false; }
    },
    // Sblocco: la chiave dell'archivio sta nel portachiavi di Android.
    async enableUnlock(engine) {
      if (!(await Bio.verify(tr('bio_enable_reason')))) throw new Error(tr('bio_failed'));
      await plugin('NativeBiometric').setCredentials({ username: 'memento', password: await engine.exportRawKey(), server: BIO_SERVER });
      setPref(BIO_KEY, { ...Bio.settings(), unlock: true });
    },
    async disableUnlock() {
      try { await plugin('NativeBiometric').deleteCredentials({ server: BIO_SERVER }); } catch (_) { /* gia' assente */ }
      setPref(BIO_KEY, { ...Bio.settings(), unlock: false });
    },
    async refreshKey(engine) {
      if (!Bio.settings().unlock || !plugin('NativeBiometric')) return;
      await plugin('NativeBiometric').setCredentials({ username: 'memento', password: await engine.exportRawKey(), server: BIO_SERVER });
    },
    async unlock(engine) {
      if (!(await Bio.verify(tr('bio_unlock_reason')))) return false;
      const cred = await plugin('NativeBiometric').getCredentials({ server: BIO_SERVER });
      await engine.unlockWithKey(cred.password);
      return true;
    },
    setVault(on) { setPref(BIO_KEY, { ...Bio.settings(), vault: on }); },
    async confirmVault() { return !Bio.settings().vault || Bio.verify(tr('bio_vault_reason')); },
  };

  // ==================================================================
  // SINCRONIZZAZIONE CON GOOGLE DRIVE (cartella privata dell'app)
  // ==================================================================
  const SYNC_KEY = 'memento-sync';
  const DRIVE = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
  const MAIN_FILE = 'memento-cloud.json';
  let token = null, tokenUntil = 0, initialized = false, running = null;

  const Sync = {
    clientId: () => (window.MEMENTO_CONFIG && window.MEMENTO_CONFIG.googleWebClientId) || '',
    configured: () => !!(Sync.clientId() && plugin('SocialLogin')),
    settings: () => pref(SYNC_KEY, { on: false, last: null, error: '' }),
    async token(interactive = true) {
      if (token && Date.now() < tokenUntil) return token;
      if (!interactive) return null;
      const SL = plugin('SocialLogin');
      if (!initialized) { await SL.initialize({ google: { webClientId: Sync.clientId() } }); initialized = true; }
      // drive.appdata: copia privata; drive: voci condivise con altre persone.
      const res = await SL.login({ provider: 'google', options: { scopes: ['https://www.googleapis.com/auth/drive.appdata', 'https://www.googleapis.com/auth/drive'] } });
      const t = res && res.result && res.result.accessToken && res.result.accessToken.token;
      if (!t) throw new Error(tr('sync_no_token'));
      const email = res.result.profile && res.result.profile.email;
      if (email) setPref(SYNC_KEY, { ...Sync.settings(), email: email.toLowerCase() });
      token = t; tokenUntil = Date.now() + 50 * 60 * 1000;
      return token;
    },
    async api(method, url, { body, type } = {}) {
      const t = await Sync.token();
      const res = await fetch(url, { method, headers: { Authorization: `Bearer ${t}`, ...(type ? { 'Content-Type': type } : {}) }, body });
      if (res.status === 401) { token = null; throw new Error(tr('sync_auth_expired')); }
      if (!res.ok) throw new Error(`Google Drive: ${res.status}`);
      return res;
    },
    async find(name) {
      const q = encodeURIComponent(`name = '${name}'`);
      const res = await Sync.api('GET', `${DRIVE}/files?spaces=appDataFolder&q=${q}&fields=files(id,name)`);
      const files = (await res.json()).files || [];
      return files[0] || null;
    },
    async listFiles() {
      const out = new Map();
      let page = '';
      do {
        const res = await Sync.api('GET', `${DRIVE}/files?spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name)${page ? `&pageToken=${page}` : ''}`);
        const data = await res.json();
        (data.files || []).forEach((f) => out.set(f.name, f.id));
        page = data.nextPageToken || '';
      } while (page);
      return out;
    },
    async download(id) { return (await Sync.api('GET', `${DRIVE}/files/${id}?alt=media`)).json(); },
    async query(q, fields = 'files(id,name)') {
      const out = [];
      let page = '';
      do {
        const res = await Sync.api('GET', `${DRIVE}/files?q=${encodeURIComponent(q)}&pageSize=1000&fields=nextPageToken,${encodeURIComponent(fields)}${page ? `&pageToken=${page}` : ''}`);
        const data = await res.json();
        out.push(...(data.files || []));
        page = data.nextPageToken || '';
      } while (page);
      return out;
    },
    // inAppData=false: file nel Drive normale (servono per condividere).
    async upload(name, value, id, inAppData = true) {
      const content = JSON.stringify(value);
      if (id) { await Sync.api('PATCH', `${UPLOAD}/files/${id}?uploadType=media`, { body: content, type: 'application/json' }); return id; }
      const boundary = 'memento' + Math.random().toString(36).slice(2);
      const meta = inAppData ? { name, parents: ['appDataFolder'] } : { name, mimeType: 'application/json' };
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
      const res = await Sync.api('POST', `${UPLOAD}/files?uploadType=multipart&fields=id`, { body, type: `multipart/related; boundary=${boundary}` });
      return (await res.json()).id;
    },
    // Scarica la copia, la unisce voce per voce, ricarica la versione unita.
    // password serve solo la prima volta su un telefono (o dopo un cambio).
    async run(engine, password) {
      if (running) return running;
      running = (async () => {
        const files = await Sync.listFiles();
        const mainId = files.get(MAIN_FILE) || null;
        let remoteFiles = [];
        if (mainId) {
          const payload = await engine.openCloudEnvelope(await Sync.download(mainId), password);
          await engine.mergeRemote(payload.state);
          remoteFiles = payload.files || [];
          for (const name of remoteFiles) {
            if (await engine.hasFile(name)) continue;
            const fid = files.get(`file-${name}.json`);
            if (fid) await engine.importCloudFile(name, await Sync.download(fid));
          }
        } else if (!engine.cloudReady) {
          if (!password) { const e = new Error(tr('sync_need_password')); e.passwordRequired = true; throw e; }
          await engine.setupCloudKey(password);
        }
        const envelope = await engine.cloudEnvelope();
        for (const d of engine.rows('documents')) {
          if (d.deleted_at || !d.stored_name || files.has(`file-${d.stored_name}.json`)) continue;
          const enc = await engine.cloudFile(d.stored_name);
          if (enc) await Sync.upload(`file-${d.stored_name}.json`, enc);
        }
        await Sync.upload(MAIN_FILE, envelope, mainId);
        await Sync.runShares(engine);
        setPref(SYNC_KEY, { ...Sync.settings(), on: true, last: new Date().toISOString(), error: '' });
      })();
      try { return await running; } catch (e) {
        if (!e.passwordRequired && !(e.data && e.data.passwordRequired)) setPref(SYNC_KEY, { ...Sync.settings(), error: e.message });
        throw e;
      } finally { running = null; }
    },
    // Voci del vault condivise: chiave pubblica di ciascuno in un file
    // memento-identity.json, ogni voce in un file memento-share-<id>.json
    // condiviso su Drive con le persone (lettura o modifica).
    async grant(fileId, email, role, notify) {
      const perms = (await (await Sync.api('GET', `${DRIVE}/files/${fileId}/permissions?fields=permissions(id,emailAddress,role)`)).json()).permissions || [];
      const has = perms.find((p) => (p.emailAddress || '').toLowerCase() === email);
      if (has) {
        if (has.role !== role && has.role !== 'owner') await Sync.api('PATCH', `${DRIVE}/files/${fileId}/permissions/${has.id}`, { body: JSON.stringify({ role }), type: 'application/json' });
        return;
      }
      const qs = notify ? `sendNotificationEmail=true&emailMessage=${encodeURIComponent(tr('share_email_message'))}` : 'sendNotificationEmail=false';
      await Sync.api('POST', `${DRIVE}/files/${fileId}/permissions?${qs}`, { body: JSON.stringify({ type: 'user', role, emailAddress: email }), type: 'application/json' });
    },
    async revoke(fileId, email) {
      const perms = (await (await Sync.api('GET', `${DRIVE}/files/${fileId}/permissions?fields=permissions(id,emailAddress,role)`)).json()).permissions || [];
      const has = perms.find((p) => (p.emailAddress || '').toLowerCase() === email && p.role !== 'owner');
      if (has) await Sync.api('DELETE', `${DRIVE}/files/${fileId}/permissions/${has.id}`);
    },
    async runShares(engine) {
      const email = Sync.settings().email;
      if (!email) return;
      const ident = await engine.ensureIdentity(email);
      const mine = await Sync.query("name = 'memento-identity.json' and 'me' in owners and trashed = false");
      const identityId = await Sync.upload('memento-identity.json', { email, publicJwk: ident.publicJwk }, mine[0] && mine[0].id, false);
      for (const f of await Sync.query("name = 'memento-identity.json' and not 'me' in owners and trashed = false", 'files(id,owners(emailAddress))')) {
        const owner = ((f.owners || [])[0] || {}).emailAddress;
        const c = await Sync.download(f.id);
        if (owner && c && String(c.email).toLowerCase() === owner.toLowerCase()) await engine.learnContact(owner, c.publicJwk);
      }
      const ids = [];
      for (const f of await Sync.query("name contains 'memento-share-' and trashed = false")) {
        const c = await Sync.download(f.id);
        if (!c || !c.id) continue;
        ids.push(c.id);
        const res = await engine.applyShareFile(c, f.id);
        // In attesa della nostra chiave: la si rende leggibile a chi condivide.
        if (res.status === 'pending' && res.owner) await Sync.grant(identityId, res.owner.toLowerCase(), 'reader', false);
      }
      await engine.dropMissingShares(ids);
      for (const o of await engine.shareOutbox()) {
        const fileId = await Sync.upload(`memento-share-${o.file.id}.json`, o.file, o.fileId, false);
        if (o.isOwner) {
          for (const m of o.members) await Sync.grant(fileId, m.email, m.role === 'writer' ? 'writer' : 'reader', true);
          for (const gone of o.removed) await Sync.revoke(fileId, gone);
        }
        await engine.markShared(o.entryId, fileId, o.pending);
      }
    },

    // Sincronizzazione automatica: solo se gia' collegata e con un accesso
    // Google ancora valido (niente finestre inattese mentre si lavora).
    async auto(engine) {
      if (!Sync.settings().on || !engine.cloudReady || !(await Sync.token(false))) return;
      try { await Sync.run(engine); } catch (_) { /* resta l'errore nello stato */ }
    },
    disconnect() {
      token = null; tokenUntil = 0;
      setPref(SYNC_KEY, { on: false, last: null, error: '' });
      try { plugin('SocialLogin').logout({ provider: 'google' }); } catch (_) { /* gia' scollegato */ }
    },
    renderPanel(block, ui, engine) {
      const state = block.querySelector('[data-sync-state]');
      const actions = block.querySelector('[data-sync-actions]');
      const paint = () => {
        const s = Sync.settings();
        actions.innerHTML = '';
        if (!Sync.configured()) { state.textContent = tr('sync_not_configured'); return; }
        if (!s.on) {
          state.textContent = tr('sync_off');
          const b = ui.el(`<button type="button" class="btn btn-primary">${esc(tr('sync_connect'))}</button>`);
          b.addEventListener('click', () => go());
          actions.appendChild(b);
          return;
        }
        state.textContent = s.error ? tr('sync_error', { msg: s.error }) : (s.last ? tr('sync_last', { when: new Date(s.last).toLocaleString() }) : tr('sync_on'));
        const now = ui.el(`<button type="button" class="btn btn-primary">${esc(tr('sync_now'))}</button>`);
        const off = ui.el(`<button type="button" class="btn btn-ghost">${esc(tr('sync_disconnect'))}</button>`);
        now.addEventListener('click', () => go());
        off.addEventListener('click', () => { Sync.disconnect(); paint(); });
        actions.append(now, off);
      };
      const askPassword = () => new Promise((resolve) => {
        const form = ui.el(`<form class="modal-body" style="padding:0"><p class="card-sub">${esc(tr('sync_password_why'))}</p>
          <div class="form-row"><label>${esc(tr('local_password_current'))}</label><input type="password" name="p" required autocomplete="current-password" /></div>
          <div class="form-actions"><button type="button" class="btn btn-ghost" data-cancel>${esc(tr('btn_cancel'))}</button><button type="submit" class="btn btn-primary">${esc(tr('btn_confirm'))}</button></div></form>`);
        form.addEventListener('submit', (e) => { e.preventDefault(); ui.closeModal(); resolve(form.p.value); });
        form.querySelector('[data-cancel]').addEventListener('click', () => { ui.closeModal(); resolve(null); });
        ui.openModal(tr('sync_title_password'), form);
      });
      const go = async (password) => {
        state.textContent = tr('sync_running');
        try {
          await Sync.run(engine, password);
          ui.toast(tr('sync_done'));
        } catch (e) {
          if (e.passwordRequired || (e.data && e.data.passwordRequired)) {
            const p = await askPassword();
            if (p) return go(p);
          } else ui.toast(e.message);
        }
        paint();
      };
      paint();
    },
  };

  // ==================================================================
  // AGGIORNAMENTI: all'apertura confronta la versione installata con le
  // release "app-v*" di GitHub; se c'e' di meglio propone di installarla.
  // ==================================================================
  const UPDATE_KEY = 'memento-update';
  const RELEASES = 'https://api.github.com/repos/katergaris/Memento/releases?per_page=20';
  const cmpVer = (a, b) => {
    const pa = String(a).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
    const pb = String(b).split(/[.-]/).map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
    }
    return 0;
  };
  const Update = {
    available: () => !!plugin('ApkUpdater'),
    async current() {
      const App = plugin('App');
      try { return (await App.getInfo()).version; } catch (_) { return null; }
    },
    // Ultima release con un APK allegato: { version, url, notes }.
    async latest() {
      const r = await fetch(RELEASES, { headers: { Accept: 'application/vnd.github+json' } });
      if (!r.ok) throw new Error(tr('update_check_failed'));
      const list = await r.json();
      let best = null;
      for (const rel of list) {
        const m = /^app-v(\d+\.\d+\.\d+)$/.exec(rel.tag_name || '');
        const apk = (rel.assets || []).find((a) => /\.apk$/i.test(a.name));
        if (!m || rel.draft || !apk) continue;
        if (!best || cmpVer(m[1], best.version) > 0) best = { version: m[1], url: apk.browser_download_url, size: apk.size };
      }
      return best;
    },
    // Nuova versione rispetto a quella installata, oppure null.
    async check() {
      const [cur, last] = await Promise.all([Update.current(), Update.latest()]);
      return cur && last && cmpVer(last.version, cur) > 0 ? last : null;
    },
    async install(rel, onProgress) {
      const U = plugin('ApkUpdater');
      if (!(await U.canInstall()).value) {
        await U.openInstallSettings();
        throw Object.assign(new Error(tr('update_allow_install')), { needPermission: true });
      }
      const h = await U.addListener('progress', (e) => onProgress && onProgress(e.percent));
      try { await U.downloadAndInstall({ url: rel.url }); } finally { h.remove(); }
    },
    // Riquadro con versione, avanzamento e tasti.
    offer(ui, rel) {
      const mb = rel.size ? ` · ${(rel.size / 1048576).toFixed(1)} MB` : '';
      const body = ui.el(`<div class="modal-body" style="padding:0">
        <p class="update-version">${esc(tr('update_version', { v: rel.version }))}${esc(mb)}</p>
        <div class="update-bar hidden"><span></span></div>
        <div class="form-actions"><button type="button" class="btn btn-ghost" data-later>${esc(tr('update_later'))}</button>
        <button type="button" class="btn btn-primary" data-go>${esc(tr('update_install'))}</button></div></div>`);
      const bar = body.querySelector('.update-bar');
      const go = body.querySelector('[data-go]');
      body.querySelector('[data-later]').addEventListener('click', () => {
        setPref(UPDATE_KEY, { later: rel.version, at: Date.now() });
        ui.closeModal();
      });
      go.addEventListener('click', async () => {
        go.disabled = true;
        bar.classList.remove('hidden');
        try {
          await Update.install(rel, (p) => { bar.firstElementChild.style.width = `${p}%`; go.textContent = `${p}%`; });
          ui.closeModal();
        } catch (e) {
          ui.toast(e.message);
          go.disabled = false;
          go.textContent = e.needPermission ? tr('update_retry') : tr('update_install');
          bar.classList.add('hidden');
        }
      });
      ui.openModal(tr('update_title'), body);
    },
    // All'apertura: una volta, dopo lo sblocco. "Piu' tardi" vale un giorno.
    async onStart() {
      if (!Update.available()) return;
      let rel;
      try { rel = await Update.check(); } catch (_) { return; }
      if (!rel) return;
      const p = pref(UPDATE_KEY, {});
      if (p.later === rel.version && Date.now() - (p.at || 0) < 24 * 3600 * 1000) return;
      const show = () => {
        const ui = window.MementoUI;
        if (!ui || !ui.isReady() || document.querySelector('.modal-backdrop')) { setTimeout(show, 800); return; }
        Update.offer(ui, rel);
      };
      show();
    },
    // Blocco nelle Impostazioni: versione installata e controllo a mano.
    block(ui) {
      const b = ui.el(`<div class="section-block"><h3>${esc(tr('update_section'))}</h3><p class="card-sub" data-ver></p>
        <div class="card-actions" style="padding-top:10px"><button type="button" class="btn" data-check>${esc(tr('update_check'))}</button></div></div>`);
      Update.current().then((v) => { b.querySelector('[data-ver]').textContent = tr('update_installed', { v: v || '?' }); });
      const btn = b.querySelector('[data-check]');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          const rel = await Update.check();
          if (rel) Update.offer(ui, rel); else ui.toast(tr('update_none'));
        } catch (e) { ui.toast(e.message); }
        btn.disabled = false;
      });
      return b;
    },
  };

  // ==================================================================
  // COPIA SUL SERVER DI CASA: stessa copia cifrata di Google Drive (file
  // principale + un file per documento), salvata sul server Memento con la
  // chiave creata nelle sue Impostazioni. Il server non la puo' leggere.
  // ==================================================================
  const SERVER_KEY = 'memento-server-backup';
  const SERVER_MAIN = 'memento-cloud.json';
  let serverRunning = null;
  const ServerSync = {
    settings: () => pref(SERVER_KEY, { url: '', token: '', last: null, error: '' }),
    connected: () => { const s = ServerSync.settings(); return !!(s.url && s.token); },
    // Codice mostrato dal server: "MEMENTO-BK1 <indirizzo> <chiave>".
    parseCode(text) {
      const m = /^MEMENTO-BK1\s+(https?:\/\/\S+)\s+([A-Za-z0-9_-]{16,})$/.exec(String(text || '').trim());
      if (!m) throw new Error(tr('srvbk_code_invalid'));
      return { url: m[1].replace(/\/+$/, ''), token: m[2] };
    },
    async api(method, name, body) {
      const s = ServerSync.settings();
      const res = await fetch(`${s.url}/api/app-store/phone/files${name ? `/${encodeURIComponent(name)}` : ''}`, {
        method, headers: { Authorization: `Bearer ${s.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401) throw new Error(tr('srvbk_key_invalid'));
      if (!res.ok) throw new Error(tr('srvbk_http', { status: res.status }));
      return res;
    },
    // Unisce la copia del server con il telefono e carica la versione unita.
    // password serve solo la prima volta (o se la copia ha un'altra password).
    async run(engine, password) {
      if (serverRunning) return serverRunning;
      serverRunning = (async () => {
        const names = new Set((await (await ServerSync.api('GET')).json()).map((f) => f.name));
        if (names.has(SERVER_MAIN)) {
          const payload = await engine.openCloudEnvelope(await (await ServerSync.api('GET', SERVER_MAIN)).json(), password);
          await engine.mergeRemote(payload.state);
          for (const name of payload.files || []) {
            if (await engine.hasFile(name) || !names.has(`file-${name}.json`)) continue;
            await engine.importCloudFile(name, await (await ServerSync.api('GET', `file-${name}.json`)).json());
          }
        } else if (!engine.cloudReady) {
          if (!password) { const e = new Error(tr('sync_need_password')); e.passwordRequired = true; throw e; }
          await engine.setupCloudKey(password);
        }
        const envelope = await engine.cloudEnvelope();
        for (const d of engine.rows('documents')) {
          if (d.deleted_at || !d.stored_name || names.has(`file-${d.stored_name}.json`)) continue;
          const enc = await engine.cloudFile(d.stored_name);
          if (enc) await ServerSync.api('PUT', `file-${d.stored_name}.json`, enc);
        }
        await ServerSync.api('PUT', SERVER_MAIN, envelope);
        setPref(SERVER_KEY, { ...ServerSync.settings(), last: new Date().toISOString(), error: '' });
      })();
      try { return await serverRunning; } catch (e) {
        if (!e.passwordRequired && !(e.data && e.data.passwordRequired)) setPref(SERVER_KEY, { ...ServerSync.settings(), error: e.message });
        throw e;
      } finally { serverRunning = null; }
    },
    async auto(engine) {
      if (!ServerSync.connected() || !engine.cloudReady) return;
      try { await ServerSync.run(engine); } catch (_) { /* resta l'errore nello stato */ }
    },
    disconnect() { setPref(SERVER_KEY, { url: '', token: '', last: null, error: '' }); },
    block(ui, engine) {
      const b = ui.el(`<div class="section-block"><h3>${esc(tr('srvbk_title'))}</h3><p class="card-sub" data-state></p>
        <div class="card-actions" style="padding-top:10px" data-actions></div></div>`);
      const state = b.querySelector('[data-state]');
      const actions = b.querySelector('[data-actions]');
      const btn = (label, primary, fn) => { const x = ui.el(`<button type="button" class="btn${primary ? ' btn-primary' : ''}"></button>`); x.textContent = label; x.addEventListener('click', fn); actions.appendChild(x); return x; };
      const askPassword = () => new Promise((resolve) => {
        const form = ui.el(`<form class="modal-body" style="padding:0">
          <div class="form-row"><label>${esc(tr('local_password_current'))}</label><input type="password" name="p" required autocomplete="current-password" /></div>
          <div class="form-actions"><button type="button" class="btn btn-ghost" data-cancel>${esc(tr('btn_cancel'))}</button><button type="submit" class="btn btn-primary">${esc(tr('btn_confirm'))}</button></div></form>`);
        form.addEventListener('submit', (e) => { e.preventDefault(); ui.closeModal(); resolve(form.p.value); });
        form.querySelector('[data-cancel]').addEventListener('click', () => { ui.closeModal(); resolve(null); });
        ui.openModal(tr('sync_title_password'), form);
      });
      const go = async (password) => {
        state.textContent = tr('sync_running');
        try { await ServerSync.run(engine, password); ui.toast(tr('srvbk_done')); } catch (e) {
          if (e.passwordRequired || (e.data && e.data.passwordRequired)) { const p = await askPassword(); if (p) return go(p); } else ui.toast(e.message);
        }
        paint();
      };
      const connect = async (text) => {
        try { const c = ServerSync.parseCode(text); setPref(SERVER_KEY, { ...ServerSync.settings(), ...c, error: '' }); } catch (e) { ui.toast(e.message); return; }
        await go();
      };
      const paint = () => {
        const s = ServerSync.settings();
        actions.innerHTML = '';
        if (!ServerSync.connected()) {
          state.textContent = '';
          btn(tr('srvbk_scan'), true, async () => { const r = await ui.scanCode(); if (r) connect(r.text); });
          btn(tr('srvbk_paste'), false, async () => { const v = await ui.askValue(tr('srvbk_paste'), { label: tr('srvbk_code_label') }); if (v) connect(v); });
          return;
        }
        let host = s.url; try { host = new URL(s.url).host; } catch (_) { /* resta l'indirizzo */ }
        state.textContent = s.error ? tr('sync_error', { msg: s.error }) : s.last ? tr('srvbk_last', { host, when: new Date(s.last).toLocaleString(window.MementoI18n.getLang() === 'en' ? 'en-GB' : 'it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : host;
        btn(tr('srvbk_now'), true, () => go());
        btn(tr('sync_disconnect'), false, () => { ServerSync.disconnect(); paint(); });
      };
      paint();
      return b;
    },
  };

  // ==================================================================
  // CONNETTORE: servizio sul computer (o server di casa) che passa le voci
  // del vault condivise tra i telefoni. Collegamento una volta sola con il
  // codice confermato sul computer, poi sincronizzazione automatica.
  // ==================================================================
  const RELAY_KEY = 'memento-relay';
  const RS = () => window.MementoRelaySync;
  let relayRunning = null;
  const Relay = {
    settings: () => pref(RELAY_KEY, { urls: [], token: '', hubId: '', hubName: '', peerId: '', peerServer: '', deviceId: '', userUrls: [], via: '', seen: {}, access: {}, idSent: '', last: null, error: '' }),
    connected: () => !!Relay.settings().token,
    save(patch) { setPref(RELAY_KEY, { ...Relay.settings(), ...patch }); },
    // Computer con il connettore sullo stesso Wi-Fi (richiesta UDP nativa).
    async discover() {
      const P = plugin('RelayDiscovery');
      if (!P) return [];
      try {
        const { found } = await P.find({ timeout: 2500, port: RS().PORT + 1 });
        const seen = new Set();
        return (found || []).filter((f) => f.hubId && !seen.has(f.hubId) && seen.add(f.hubId))
          .map((f) => ({ url: `http://${f.address}:${f.port}`, name: f.name, hubId: f.hubId }));
      } catch (_) { return []; }
    },
    // Fuori casa: canale WebRTC verso il connettore tramite PeerJS (stesso
    // server dell'app, o quello indicato dal connettore).
    async openPeer(peerId, peerServer) {
      await window.MementoUI.loadScript('/vendor/peerjs.min.js');
      const custom = (peerServer || localStorage.getItem('memento-peer-server') || '').trim();
      const m = custom && custom.match(/^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/);
      const opts = m ? { host: m[2], port: Number(m[3]) || (m[1] === 'http' ? 80 : 443), path: m[4] || '/', secure: m[1] !== 'http', debug: 0 } : { debug: 0 };
      const peer = new window.Peer(opts);
      const close = () => { try { peer.destroy(); } catch (_) { /* gia' chiuso */ } };
      try {
        const conn = await new Promise((resolve, reject) => {
          const t = setTimeout(() => reject(new Error('timeout')), 20000);
          peer.on('error', (e) => { clearTimeout(t); reject(e); });
          peer.on('open', () => {
            const c = peer.connect(peerId, { reliable: true, serialization: 'json' });
            c.on('open', () => { clearTimeout(t); resolve(c); });
            c.on('error', (e) => { clearTimeout(t); reject(e); });
          });
        });
        const tun = RS().tunnel((msg) => conn.send(msg));
        conn.on('data', (msg) => tun.receive(msg));
        conn.on('close', () => tun.fail(new Error('canale chiuso')));
        return { fetch: tun.fetch, close };
      } catch (e) { close(); throw e; }
    },
    async run(engine) {
      if (relayRunning) return relayRunning;
      relayRunning = (async () => {
        const s = Relay.settings();
        const hit = await RS().reach(s.urls, s.hubId);
        let conn;
        let link = null;
        // la chiave non viaggia: le richieste sono firmate (dopo il primo giro)
        const base = { token: s.token, deviceId: s.deviceId, seen: s.seen, access: s.access, idSent: s.idSent };
        if (hit) conn = { url: hit.base, ...base };
        else if (s.peerId) {
          try { link = await Relay.openPeer(s.peerId, s.peerServer); } catch (_) { throw new Error(tr('relay_unreachable', { name: s.hubName || 'PC' })); }
          conn = { url: 'http://connettore', ...base };
        } else throw new Error(tr('relay_unreachable', { name: s.hubName || 'PC' }));
        let res;
        let me = null;
        try {
          res = await RS().run(engine, conn, link ? link.fetch : undefined);
          // indirizzi aggiornati del connettore (Wi-Fi, Tailscale, pubblico, PeerJS)
          me = await RS().client(conn.url, s.token, link ? link.fetch : undefined, s.deviceId || undefined)('GET', '/me');
        } catch (e) {
          if (e.status === 401) { Relay.save({ token: '', error: tr('relay_unlinked') }); throw new Error(tr('relay_unlinked')); }
          throw e;
        } finally { if (link) link.close(); }
        const hub = (me && me.hub) || {};
        // ordine: quello che ha risposto, quelli aggiunti a mano, quelli del connettore
        const learned = [...(hub.addresses || []).map((a) => RS().normalizeUrl(a)), hub.publicUrl ? RS().normalizeUrl(hub.publicUrl) : ''].filter(Boolean);
        const urls = [...new Set([...(hit ? [hit.base] : []), ...(s.userUrls || []), ...s.urls, ...learned])].slice(0, 12);
        Relay.save({ urls, hubName: hub.name || (hit && hit.info.name) || s.hubName, peerId: me ? (hub.peerId || '') : s.peerId, peerServer: me ? (hub.peerServer || '') : s.peerServer,
          deviceId: (me && me.deviceId) || s.deviceId, via: hit ? 'wifi' : 'internet', seen: conn.seen, access: conn.access, idSent: conn.idSent, last: new Date().toISOString(), error: '' });
        return res;
      })();
      try { return await relayRunning; } catch (e) {
        if (Relay.connected()) Relay.save({ error: e.message });
        throw e;
      } finally { relayRunning = null; }
    },
    async auto(engine) {
      if (!Relay.connected() || !engine.unlocked) return;
      try {
        const r = await Relay.run(engine);
        // voci arrivate mentre si guarda il vault: si ridisegna
        if (r && r.applied && window.MementoUI && /^#\/?vault/.test(location.hash)) window.MementoUI.render('vault', { fromHash: true });
      } catch (_) { /* resta l'errore nello stato */ }
    },
    disconnect() { localStorage.removeItem(RELAY_KEY); },

    // Ricerca, codice, attesa della conferma sul computer.
    async connectFlow(ui, engine, onDone) {
      const body = ui.el(`<div class="modal-body relay-connect" style="padding:0">
        <div data-found class="relay-found"></div>
        <form class="share-add" data-manual><input name="addr" required placeholder="${esc(tr('relay_address_ph'))}" autocomplete="off" inputmode="url" /><button type="submit" class="btn">${esc(tr('relay_connect_btn'))}</button></form>
        <div class="form-actions"><button type="button" class="btn btn-ghost" data-cancel>${esc(tr('btn_cancel'))}</button><button type="button" class="btn" data-search>${esc(tr('relay_search_again'))}</button></div></div>`);
      const found = body.querySelector('[data-found]');
      let cancelled = false;
      body.querySelector('[data-cancel]').addEventListener('click', () => { cancelled = true; ui.closeModal(); });
      const search = async () => {
        found.innerHTML = `<p class="card-sub">${esc(tr('relay_searching'))}</p>`;
        const list = await Relay.discover();
        if (cancelled) return;
        found.innerHTML = list.length ? '' : `<p class="card-sub">${esc(tr('relay_none_found'))}</p>`;
        list.forEach((pc) => {
          const b = ui.el('<button type="button" class="btn btn-primary btn-block relay-pc"></button>');
          b.textContent = pc.name;
          b.addEventListener('click', () => pair(pc.url));
          found.appendChild(b);
        });
      };
      body.querySelector('[data-search]').addEventListener('click', search);
      body.querySelector('[data-manual]').addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = e.target.addr.value;
        const inv = RS().parseInvite(text);
        if (inv) { pairInvite(inv); return; }
        const url = RS().normalizeUrl(text);
        if (!url) { ui.toast(tr('relay_address_invalid')); return; }
        pair(url);
      });
      const askName = async () => {
        const name = engine.identityName() || (await ui.askValue(tr('relay_phone_name'), { label: tr('relay_phone_name'), value: tr('relay_phone_default') }));
        if (name && !engine.identityName()) await engine.setIdentityName(name);
        return name;
      };
      const linked = async (url, r) => {
        setPref(RELAY_KEY, { ...Relay.settings(), urls: url ? [url] : [], userUrls: url ? [url] : [], token: r.token, deviceId: r.deviceId || '', hubId: r.hub.hubId, hubName: r.hub.name, peerId: r.hub.peerId || '', peerServer: r.hub.peerServer || '', seen: {}, access: {}, idSent: '', error: '' });
        ui.toast(tr('relay_linked', { name: r.hub.name }));
        try { await Relay.run(engine); } catch (e) { ui.toast(e.message); }
        if (onDone) onDone();
      };
      // Invito di un'altra casa: subito collegato, dal suo indirizzo o da PeerJS.
      const pairInvite = async (inv) => {
        const name = await askName();
        if (!name) return;
        ui.closeModal();
        ui.toast(tr('relay_connecting'));
        let link = null;
        try {
          let base = inv.url && (await RS().reach([inv.url])) ? inv.url : '';
          if (!base) { link = await Relay.openPeer(inv.peerId); base = 'http://connettore'; }
          const f = link ? link.fetch : undefined;
          const start = await RS().pairStart(base, name, f, inv.secret);
          const r = await RS().pairWait(base, start.request, { fetchFn: f, intervalMs: 500, timeoutMs: 15000 });
          if (link) { link.close(); link = null; }
          if (r.status !== 'approved') { ui.toast(tr('relay_expired')); return; }
          await linked(inv.url && base === inv.url ? inv.url : '', r);
        } catch (e) {
          ui.toast(e.status === 403 ? tr('relay_invite_invalid') : tr('relay_unreachable', { name: 'PC' }));
        } finally { if (link) link.close(); }
      };
      const pair = async (url) => {
        let start;
        const name = await askName();
        if (!name) return;
        try { start = await RS().pairStart(url, name); } catch (e) { ui.toast(e.status ? e.message : tr('relay_unreachable', { name: url })); return; }
        const wait = ui.el(`<div class="modal-body" style="padding:0;text-align:center">
          <p class="card-sub">${esc(tr('relay_confirm_on_pc'))}</p><div class="relay-code"></div>
          <div class="form-actions"><button type="button" class="btn btn-ghost" data-cancel>${esc(tr('btn_cancel'))}</button></div></div>`);
        wait.querySelector('.relay-code').textContent = start.code;
        wait.querySelector('[data-cancel]').addEventListener('click', () => { cancelled = true; ui.closeModal(); });
        ui.closeModal();
        ui.openModal(tr('relay_title'), wait);
        let r;
        try { r = await RS().pairWait(url, start.request, { cancelled: () => cancelled }); } catch (e) { ui.closeModal(); ui.toast(e.message); return; }
        if (r.status === 'cancelled') return;
        ui.closeModal();
        if (r.status !== 'approved') { ui.toast(tr(r.status === 'refused' ? 'relay_refused' : 'relay_expired')); return; }
        await linked(url, r);
      };
      ui.openModal(tr('relay_title'), body);
      search();
    },

    // Blocco nelle Impostazioni.
    block(ui, engine) {
      const b = ui.el(`<div class="section-block"><h3>${esc(tr('relay_title'))}</h3><p class="card-sub" data-state></p>
        <div class="card-actions" style="padding-top:10px" data-actions></div></div>`);
      const state = b.querySelector('[data-state]');
      const actions = b.querySelector('[data-actions]');
      const btn = (label, primary, fn) => { const x = ui.el(`<button type="button" class="btn${primary ? ' btn-primary' : ''}"></button>`); x.textContent = label; x.addEventListener('click', fn); actions.appendChild(x); return x; };
      const paint = () => {
        const s = Relay.settings();
        actions.innerHTML = '';
        if (!Relay.connected()) {
          state.textContent = s.error || '';
          btn(tr('relay_connect'), true, () => Relay.connectFlow(ui, engine, paint));
          return;
        }
        const whenTxt = s.last ? new Date(s.last).toLocaleString(window.MementoI18n.getLang() === 'en' ? 'en-GB' : 'it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
        state.textContent = s.error ? tr('sync_error', { msg: s.error }) : tr(s.via === 'internet' ? 'relay_state_internet' : 'relay_state', { name: s.hubName, when: whenTxt });
        btn(tr('relay_sync_now'), true, async () => {
          state.textContent = tr('sync_running');
          try { const r = await Relay.run(engine); ui.toast(r.applied || r.sent ? tr('relay_synced_n', { n: r.applied + r.sent }) : tr('relay_synced')); } catch (e) { ui.toast(e.message); }
          paint();
        });
        btn(tr('relay_address_add'), false, async () => {
          const v = await ui.askValue(tr('relay_address_add'), { label: tr('relay_address_label') });
          const url = RS().normalizeUrl(v);
          if (!url) return;
          const cur = Relay.settings();
          Relay.save({ urls: [...new Set([...cur.urls, url])], userUrls: [...new Set([...(cur.userUrls || []), url])] });
          ui.toast(tr('relay_address_saved'));
        });
        btn(tr('sync_disconnect'), false, () => { Relay.disconnect(); paint(); });
      };
      paint();
      return b;
    },
  };

  window.MementoNative = { Notify, Device, FlightLive, Bio, Sync, Update, ServerSync, Relay };
})();
