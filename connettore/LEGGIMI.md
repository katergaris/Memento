# Memento Connettore

Servizio da tenere acceso su un computer di casa: passa tra i telefoni le voci
del Vault condivise (app Android, modalità "Sul telefono"). Riceve e consegna
solo file già cifrati sui telefoni: non può leggerli.

## Avvio (prova)

```bash
cd connettore && npm install          # node-datachannel, per WebRTC
node connettore/service.js            # porta 47600, dati nella cartella dell'utente
node connettore/service.js --port 47700 --data ./prova --no-browser
```

- Pagina con i telefoni collegati: `http://127.0.0.1:47600/` (solo da questo computer).
- Porte: 47600 TCP (telefoni) e 47601 UDP (ricerca sul Wi-Fi). Su Windows il
  firewall le deve consentire sulla rete privata.
- Fuori casa: il connettore si registra sul server pubblico PeerJS
  (`0.peerjs.com`) con un indirizzo che ricevono solo i telefoni collegati; i
  telefoni lo raggiungono con WebRTC, senza aprire porte sul router. Se le due
  reti non permettono il collegamento diretto, i dati passano dai server TURN
  pubblici di PeerJS, sempre cifrati. `--no-internet` lo spegne,
  `--peer-server host:porta/percorso` usa un altro server PeerJS.
- Dati: `%LOCALAPPDATA%\Memento Connettore` su Windows, `~/.memento-connettore` altrove.

## Collegare un telefono

App → Impostazioni → Connettore → Collega. Il telefono cerca il computer sul
Wi-Fi (o si scrive l'indirizzo mostrato nella pagina), poi sul computer si
accetta lo stesso codice di 4 cifre. Da lì la sincronizzazione è automatica:
all'apertura dell'app, dopo le modifiche e ogni 5 minuti con l'app aperta.
Il telefono prova prima gli indirizzi sul Wi-Fi, poi WebRTC.

Lo stesso connettore c'è anche nel server Docker di Memento (Impostazioni →
Connettore dei telefoni): i telefoni usano l'indirizzo del server.
