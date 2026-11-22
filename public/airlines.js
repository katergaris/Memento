'use strict';
// Compagnie aeree e aeroporti per le carte d'imbarco.
// Compagnia dal codice IATA del volo (BCBP): nome e stile (colori del marchio).
// Il logo si scarica da pics.avs.io la prima volta (app.js) e resta in
// memoria sul dispositivo; senza rete si mostra il nome nei colori giusti.
// Aeroporto dal codice IATA: citta' e nome dell'aeroporto sotto il codice.
(function (root) {
  // Stile delle carte d'imbarco di ogni compagnia, ispirato ai suoi colori
  // (non copiato dalle sue app): si riconosce a colpo d'occhio.
  //   bg, bg2  fondo dell'intestazione (sfumato da bg a bg2)
  //   text     testo sull'intestazione
  //   accent   colore dei dati importanti (posto, prenotazione)
  //   stripe   fascia colorata sotto l'intestazione (facoltativa)
  const S = (bg, text, accent, bg2, stripe) => ({ bg, bg2: bg2 || bg, text, accent: accent || bg, stripe: stripe || null });
  const STYLES = {
    aeroitalia: S('#FFFFFF', '#14532D', '#1F7A35', '#F1F7F2', ['#1F7A35', '#FFFFFF', '#D52B1E']),
    ita: S('#0B2E6F', '#FFFFFF', '#2B8FD6', '#1A4C9C'),
    ryanair: S('#073590', '#FFFFFF', '#F1C933', '#0A2266'),
    easyjet: S('#FF6600', '#FFFFFF', '#FF6600', '#FF7A1F'),
    wizz: S('#C6007E', '#FFFFFF', '#C6007E', '#3B1F6E'),
    volotea: S('#2B1A4D', '#FFFFFF', '#E6007E', '#4A1E6B'),
    vueling: S('#FFCC00', '#2B2B2B', '#2B2B2B', '#FFD633'),
    lufthansa: S('#05164D', '#FFFFFF', '#FFAD00', '#0A2470'),
    swiss: S('#E2001A', '#FFFFFF', '#E2001A', '#B80015'),
    austrian: S('#E30613', '#FFFFFF', '#E30613', '#B5050F'),
    eurowings: S('#A6005C', '#FFFFFF', '#A6005C', '#6B003B'),
    airfrance: S('#002157', '#FFFFFF', '#002157', '#002157', ['#E4002B']),
    klm: S('#00A1DE', '#FFFFFF', '#0077C8', '#0077C8'),
    transavia: S('#00D66C', '#13294B', '#13294B', '#00B85C'),
    ba: S('#075AAA', '#FFFFFF', '#075AAA', '#01256B', ['#EB2226']),
    iberia: S('#D7192D', '#FFFFFF', '#D7192D', '#A50E1F', ['#FFCC00']),
    tap: S('#E31B23', '#FFFFFF', '#E31B23', '#B5151C', ['#00A651']),
    turkish: S('#C90813', '#FFFFFF', '#C90813', '#9B060F'),
    emirates: S('#D71920', '#FFFFFF', '#D71920', '#A3131A', ['#C8A45C']),
    qatar: S('#5C0D34', '#FFFFFF', '#5C0D34', '#3D0822'),
    norwegian: S('#D81939', '#FFFFFF', '#D81939', '#A9122B'),
    jet2: S('#E51E2B', '#FFFFFF', '#E51E2B', '#B5151F'),
    tui: S('#70CBF4', '#092A5E', '#092A5E', '#A6DEF8', ['#D40E14']),
    neos: S('#0D2E5C', '#FFFFFF', '#2B8FD6', '#1B4A8A'),
    dolomiti: S('#003C71', '#FFFFFF', '#003C71', '#00285A'),
    airbaltic: S('#C0D72F', '#1D1D1B', '#1D1D1B', '#D1E35A'),
    aerlingus: S('#3E8A3A', '#FFFFFF', '#3E8A3A', '#2C6A29'),
    pegasus: S('#F9B100', '#2B2B2B', '#2B2B2B', '#FFC533', ['#E4002B']),
  };
  // codice: [nome, stile (chiave di STYLES) oppure [colore di fondo, colore del testo]]
  const AIRLINES = {
    XZ: ['Aeroitalia', 'aeroitalia'],
    AZ: ['ITA Airways', 'ita'],
    FR: ['Ryanair', 'ryanair'],
    RK: ['Ryanair', 'ryanair'],
    AL: ['Malta Air', 'ryanair'],
    U2: ['easyJet', 'easyjet'],
    EC: ['easyJet', 'easyjet'],
    DS: ['easyJet', 'easyjet'],
    W6: ['Wizz Air', 'wizz'],
    W4: ['Wizz Air', 'wizz'],
    W9: ['Wizz Air', 'wizz'],
    '5W': ['Wizz Air', 'wizz'],
    V7: ['Volotea', 'volotea'],
    VY: ['Vueling', 'vueling'],
    EN: ['Air Dolomiti', 'dolomiti'],
    NO: ['Neos', 'neos'],
    LH: ['Lufthansa', 'lufthansa'],
    LX: ['Swiss', 'swiss'],
    OS: ['Austrian', 'austrian'],
    SN: ['Brussels Airlines', ['#00235F', '#FFFFFF']],
    EW: ['Eurowings', 'eurowings'],
    DE: ['Condor', ['#FFCC00', '#2B2B2B']],
    AF: ['Air France', 'airfrance'],
    KL: ['KLM', 'klm'],
    HV: ['Transavia', 'transavia'],
    TO: ['Transavia', 'transavia'],
    BA: ['British Airways', 'ba'],
    IB: ['Iberia', 'iberia'],
    I2: ['Iberia Express', 'iberia'],
    UX: ['Air Europa', ['#0A2A5C', '#FFFFFF']],
    TP: ['TAP Air Portugal', 'tap'],
    A3: ['Aegean', ['#003B7A', '#FFFFFF']],
    TK: ['Turkish Airlines', 'turkish'],
    PC: ['Pegasus', 'pegasus'],
    LS: ['Jet2', 'jet2'],
    BY: ['TUI', 'tui'],
    X3: ['TUIfly', 'tui'],
    DY: ['Norwegian', 'norwegian'],
    D8: ['Norwegian', 'norwegian'],
    SK: ['SAS', ['#000F6E', '#FFFFFF']],
    AY: ['Finnair', ['#0B1560', '#FFFFFF']],
    LO: ['LOT', ['#11397E', '#FFFFFF']],
    BT: ['airBaltic', 'airbaltic'],
    EI: ['Aer Lingus', 'aerlingus'],
    KM: ['KM Malta Airlines', ['#C8102E', '#FFFFFF']],
    OU: ['Croatia Airlines', ['#1C3F94', '#FFFFFF']],
    JU: ['Air Serbia', ['#1C3F94', '#FFFFFF']],
    RO: ['Tarom', ['#0A3A7A', '#FFFFFF']],
    AT: ['Royal Air Maroc', ['#C8102E', '#FFFFFF']],
    MS: ['EgyptAir', ['#1C2C5B', '#FFFFFF']],
    TU: ['Tunisair', ['#E30613', '#FFFFFF']],
    EK: ['Emirates', 'emirates'],
    QR: ['Qatar Airways', 'qatar'],
    EY: ['Etihad', ['#8C6A2F', '#FFFFFF']],
    DL: ['Delta', ['#003366', '#FFFFFF']],
    UA: ['United Airlines', ['#005DAA', '#FFFFFF']],
    AA: ['American Airlines', ['#0078D2', '#FFFFFF']],
    AC: ['Air Canada', ['#D22630', '#FFFFFF']],
    SQ: ['Singapore Airlines', ['#02296C', '#FFFFFF']],
    TG: ['Thai Airways', ['#4B1E78', '#FFFFFF']],
  };

  // Aeroporto dal codice IATA: [citta' (in italiano), nome dell'aeroporto].
  const AIRPORTS = {
    // Italia
    CTA: ['Catania', 'Fontanarossa'], PMO: ['Palermo', 'Falcone e Borsellino'], TPS: ['Trapani', 'Birgi'],
    CIY: ['Comiso', 'Pio La Torre'], REG: ['Reggio Calabria', 'Tito Minniti'], SUF: ['Lamezia Terme', 'Aeroporto internazionale'],
    CRV: ['Crotone', 'Sant\'Anna'], NAP: ['Napoli', 'Capodichino'], SAL: ['Salerno', 'Costa d\'Amalfi'],
    BRI: ['Bari', 'Karol Wojtyła'], BDS: ['Brindisi', 'Papola Casale'], FOG: ['Foggia', 'Gino Lisa'],
    PSR: ['Pescara', 'Abruzzo'], FCO: ['Roma', 'Fiumicino'], CIA: ['Roma', 'Ciampino'],
    FLR: ['Firenze', 'Peretola'], PSA: ['Pisa', 'Galileo Galilei'], BLQ: ['Bologna', 'Guglielmo Marconi'],
    FRL: ['Forlì', 'Luigi Ridolfi'], RMI: ['Rimini', 'Federico Fellini'], AOI: ['Ancona', 'Falconara'],
    PEG: ['Perugia', 'San Francesco d\'Assisi'], VCE: ['Venezia', 'Marco Polo'], TSF: ['Treviso', 'Antonio Canova'],
    VRN: ['Verona', 'Villafranca'], TRS: ['Trieste', 'Ronchi dei Legionari'], BZO: ['Bolzano', 'Aeroporto di Bolzano'],
    MXP: ['Milano', 'Malpensa'], LIN: ['Milano', 'Linate'], BGY: ['Bergamo', 'Orio al Serio'],
    TRN: ['Torino', 'Caselle'], CUF: ['Cuneo', 'Levaldigi'], GOA: ['Genova', 'Cristoforo Colombo'],
    PMF: ['Parma', 'Giuseppe Verdi'], CAG: ['Cagliari', 'Elmas'], OLB: ['Olbia', 'Costa Smeralda'],
    AHO: ['Alghero', 'Fertilia'], LMP: ['Lampedusa', 'Aeroporto di Lampedusa'], PNL: ['Pantelleria', 'Aeroporto di Pantelleria'],
    // Europa
    LHR: ['Londra', 'Heathrow'], LGW: ['Londra', 'Gatwick'], STN: ['Londra', 'Stansted'], LTN: ['Londra', 'Luton'],
    LCY: ['Londra', 'London City'], MAN: ['Manchester', 'Aeroporto di Manchester'], EDI: ['Edimburgo', 'Aeroporto di Edimburgo'],
    DUB: ['Dublino', 'Aeroporto di Dublino'], CDG: ['Parigi', 'Charles de Gaulle'], ORY: ['Parigi', 'Orly'],
    BVA: ['Parigi', 'Beauvais-Tillé'], NCE: ['Nizza', 'Costa Azzurra'], MRS: ['Marsiglia', 'Provenza'],
    LYS: ['Lione', 'Saint-Exupéry'], TLS: ['Tolosa', 'Blagnac'], BOD: ['Bordeaux', 'Mérignac'], NTE: ['Nantes', 'Atlantique'],
    AMS: ['Amsterdam', 'Schiphol'], EIN: ['Eindhoven', 'Aeroporto di Eindhoven'], BRU: ['Bruxelles', 'Zaventem'],
    CRL: ['Bruxelles', 'Charleroi'], LUX: ['Lussemburgo', 'Findel'], FRA: ['Francoforte', 'Aeroporto di Francoforte'],
    HHN: ['Francoforte', 'Hahn'], MUC: ['Monaco di Baviera', 'Franz Josef Strauss'], BER: ['Berlino', 'Willy Brandt'],
    HAM: ['Amburgo', 'Helmut Schmidt'], DUS: ['Düsseldorf', 'Aeroporto di Düsseldorf'], CGN: ['Colonia', 'Colonia-Bonn'],
    STR: ['Stoccarda', 'Aeroporto di Stoccarda'], NUE: ['Norimberga', 'Albrecht Dürer'], MMX: ['Malmö', 'Sturup'],
    ZRH: ['Zurigo', 'Kloten'], GVA: ['Ginevra', 'Cointrin'], BSL: ['Basilea', 'EuroAirport'],
    VIE: ['Vienna', 'Schwechat'], SZG: ['Salisburgo', 'W. A. Mozart'], PRG: ['Praga', 'Václav Havel'],
    BUD: ['Budapest', 'Ferenc Liszt'], WAW: ['Varsavia', 'Chopin'], WMI: ['Varsavia', 'Modlin'],
    KRK: ['Cracovia', 'Giovanni Paolo II'], GDN: ['Danzica', 'Lech Wałęsa'], OTP: ['Bucarest', 'Henri Coandă'],
    CLJ: ['Cluj-Napoca', 'Avram Iancu'], SOF: ['Sofia', 'Aeroporto di Sofia'], BEG: ['Belgrado', 'Nikola Tesla'],
    ZAG: ['Zagabria', 'Franjo Tuđman'], SPU: ['Spalato', 'Aeroporto di Spalato'], DBV: ['Dubrovnik', 'Čilipi'],
    LJU: ['Lubiana', 'Jože Pučnik'], TIA: ['Tirana', 'Madre Teresa'], SKP: ['Skopje', 'Aeroporto internazionale'],
    ATH: ['Atene', 'Eleftherios Venizelos'], SKG: ['Salonicco', 'Macedonia'], HER: ['Heraklion', 'Nikos Kazantzakis'],
    CFU: ['Corfù', 'Ioannis Kapodistrias'], RHO: ['Rodi', 'Diagoras'], JTR: ['Santorini', 'Thira'], JMK: ['Mykonos', 'Aeroporto di Mykonos'],
    MLA: ['Malta', 'Luqa'], LCA: ['Larnaca', 'Aeroporto internazionale'], PFO: ['Paphos', 'Aeroporto internazionale'],
    IST: ['Istanbul', 'Aeroporto di Istanbul'], SAW: ['Istanbul', 'Sabiha Gökçen'], AYT: ['Antalya', 'Aeroporto di Antalya'],
    MAD: ['Madrid', 'Barajas'], BCN: ['Barcellona', 'El Prat'], VLC: ['Valencia', 'Manises'],
    AGP: ['Malaga', 'Costa del Sol'], ALC: ['Alicante', 'Elche'], SVQ: ['Siviglia', 'San Pablo'],
    PMI: ['Palma di Maiorca', 'Son Sant Joan'], IBZ: ['Ibiza', 'Aeroporto di Ibiza'], MAH: ['Minorca', 'Mahón'],
    BIO: ['Bilbao', 'Loiu'], TFS: ['Tenerife', 'Tenerife Sud'], TFN: ['Tenerife', 'Tenerife Nord'],
    LPA: ['Gran Canaria', 'Gando'], ACE: ['Lanzarote', 'César Manrique'], FUE: ['Fuerteventura', 'Aeroporto di Fuerteventura'],
    LIS: ['Lisbona', 'Humberto Delgado'], OPO: ['Porto', 'Francisco Sá Carneiro'], FAO: ['Faro', 'Aeroporto di Faro'],
    CPH: ['Copenaghen', 'Kastrup'], ARN: ['Stoccolma', 'Arlanda'], OSL: ['Oslo', 'Gardermoen'], HEL: ['Helsinki', 'Vantaa'],
    RIX: ['Riga', 'Aeroporto internazionale'], VNO: ['Vilnius', 'Aeroporto internazionale'], TLL: ['Tallinn', 'Lennart Meri'],
    KEF: ['Reykjavík', 'Keflavík'],
    // Fuori Europa
    TUN: ['Tunisi', 'Cartagine'], CMN: ['Casablanca', 'Mohammed V'], RAK: ['Marrakech', 'Menara'], CAI: ['Il Cairo', 'Aeroporto internazionale'],
    SSH: ['Sharm el-Sheikh', 'Aeroporto internazionale'], HRG: ['Hurghada', 'Aeroporto internazionale'], TLV: ['Tel Aviv', 'Ben Gurion'],
    DXB: ['Dubai', 'Aeroporto internazionale'], AUH: ['Abu Dhabi', 'Zayed'], DOH: ['Doha', 'Hamad'],
    JFK: ['New York', 'John F. Kennedy'], EWR: ['New York', 'Newark Liberty'], BOS: ['Boston', 'Logan'], MIA: ['Miami', 'Aeroporto internazionale'],
    ORD: ['Chicago', 'O\'Hare'], LAX: ['Los Angeles', 'Aeroporto internazionale'], SFO: ['San Francisco', 'Aeroporto internazionale'],
    YYZ: ['Toronto', 'Pearson'], YUL: ['Montréal', 'Pierre Elliott Trudeau'], GRU: ['San Paolo', 'Guarulhos'], EZE: ['Buenos Aires', 'Ezeiza'],
    BKK: ['Bangkok', 'Suvarnabhumi'], SIN: ['Singapore', 'Changi'], HND: ['Tokyo', 'Haneda'], NRT: ['Tokyo', 'Narita'],
    PEK: ['Pechino', 'Capitale'], HKG: ['Hong Kong', 'Aeroporto internazionale'], DEL: ['Delhi', 'Indira Gandhi'],
    MLE: ['Malé', 'Velana'], ZNZ: ['Zanzibar', 'Abeid Amani Karume'],
  };

  function airline(code) {
    const c = String(code || '').trim().toUpperCase();
    const a = AIRLINES[c];
    if (!a) return null;
    const st = typeof a[1] === 'string' ? STYLES[a[1]] : S(a[1][0], a[1][1]);
    // color/text restano per le tessere dell'elenco
    return { code: c, name: a[0], color: st.bg, text: st.text, ...st };
  }
  const ap = (code) => AIRPORTS[String(code || '').trim().toUpperCase()] || null;
  const city = (code) => (ap(code) || [''])[0];
  // Nome dell'aeroporto; vuoto se e' solo "Aeroporto di <citta'>".
  const airportName = (code) => { const a = ap(code); return a && !/^Aeroporto di /.test(a[1]) ? a[1] : ''; };

  const api = { airline, city, airportName, AIRLINES, STYLES, AIRPORTS };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MementoAirlines = api;
})(typeof window !== 'undefined' ? window : globalThis);
