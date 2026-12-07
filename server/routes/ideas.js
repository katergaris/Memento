const express = require('express');
const db = require('../db');
const router = express.Router();

// Tinte ammesse per le note (stessi nomi delle classi .nk-c-* del frontend).
const COLORS = new Set(['', 'coral', 'orange', 'yellow', 'green', 'sky', 'blue', 'purple', 'pink', 'sand', 'grey']);
const cleanColor = (c) => (COLORS.has(String(c ?? '')) ? String(c ?? '') : '');

function serialize(row) {
  return {
    ...row,
    tags: JSON.parse(row.tags || '[]'),
    checklist: JSON.parse(row.checklist || '[]'),
    color: row.color || '',
    pinned: !!row.pinned,
    archived: !!row.archived,
  };
}

// Il titolo non e' piu' obbligatorio (come in Keep): basta che la nota
// contenga qualcosa.
const isEmpty = (title, body, checklist) => !String(title || '').trim() && !String(body || '').trim() && !(checklist || []).length;

router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM ideas WHERE deleted_at IS NULL ORDER BY updated_at DESC').all();
  res.json(rows.map(serialize));
});

router.post('/', (req, res) => {
  const { title = '', body = '', tags = [], checklist = [], color = '', pinned = false, archived = false } = req.body;
  if (isEmpty(title, body, checklist)) return res.status(400).json({ error: 'La nota e\' vuota' });
  const info = db
    .prepare('INSERT INTO ideas (title, body, tags, checklist, color, pinned, archived) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(String(title), body, JSON.stringify(tags), JSON.stringify(checklist), cleanColor(color), pinned ? 1 : 0, archived ? 1 : 0);
  res.status(201).json(serialize(db.prepare('SELECT * FROM ideas WHERE id = ?').get(info.lastInsertRowid)));
});

router.put('/:id', (req, res) => {
  const { title, body, tags, checklist, color, pinned, archived } = req.body;
  const existing = db.prepare('SELECT * FROM ideas WHERE id = ? AND deleted_at IS NULL').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Idea non trovata' });
  db.prepare(
    "UPDATE ideas SET title = ?, body = ?, tags = ?, checklist = ?, color = ?, pinned = ?, archived = ?, updated_at = datetime('now') WHERE id = ?"
  ).run(
    title ?? existing.title,
    body ?? existing.body,
    JSON.stringify(tags ?? JSON.parse(existing.tags || '[]')),
    JSON.stringify(checklist ?? JSON.parse(existing.checklist || '[]')),
    color == null ? (existing.color || '') : cleanColor(color),
    pinned == null ? (existing.pinned ? 1 : 0) : (pinned ? 1 : 0),
    archived == null ? (existing.archived ? 1 : 0) : (archived ? 1 : 0),
    req.params.id
  );
  res.json(serialize(db.prepare('SELECT * FROM ideas WHERE id = ?').get(req.params.id)));
});

router.delete('/:id', (req, res) => {
  db.prepare("UPDATE ideas SET deleted_at = datetime('now') WHERE id = ?").run(req.params.id);
  res.status(204).end();
});

router.post('/:id/restore', (req, res) => {
  db.prepare('UPDATE ideas SET deleted_at = NULL WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

module.exports = router;
