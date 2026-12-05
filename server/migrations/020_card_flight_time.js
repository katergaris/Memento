module.exports = function up(db) {
  // Carte d'imbarco: ora di partenza del primo volo ("HH:MM", ora locale
  // dell'aeroporto). Il codice del biglietto non la contiene: si scrive a
  // mano o arriva dal servizio degli orari. Serve alle notifiche del volo.
  db.exec(`ALTER TABLE cards ADD COLUMN flight_time TEXT DEFAULT ''`);
};
