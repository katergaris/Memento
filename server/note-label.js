// Nome da mostrare per una nota: il titolo o, se manca (il titolo e'
// facoltativo), l'inizio del testo o della prima voce della lista.
module.exports = function noteLabel(r) {
  const title = String(r.title || '').trim();
  if (title) return title;
  const body = String(r.body || '').trim().split('\n')[0];
  if (body) return body.length > 60 ? body.slice(0, 60) + '…' : body;
  try {
    const first = (JSON.parse(r.checklist || '[]')[0] || {}).text;
    if (first) return first;
  } catch (_) { /* lista non valida */ }
  return 'Nota';
};
