module.exports = function up(db) {
  // Note in stile Keep: colore scelto dall'utente (nome della tinta, '' =
  // colore di fondo), nota fissata in alto e archivio (fuori dall'elenco
  // principale ma non nel cestino).
  db.exec(`ALTER TABLE ideas ADD COLUMN color TEXT DEFAULT ''`);
  db.exec(`ALTER TABLE ideas ADD COLUMN pinned INTEGER DEFAULT 0`);
  db.exec(`ALTER TABLE ideas ADD COLUMN archived INTEGER DEFAULT 0`);
};
