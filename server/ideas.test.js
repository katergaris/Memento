const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

process.env.DB_PATH = ':memory:';
const ideasRouter = require('./routes/ideas');
const noteLabel = require('./note-label');

async function withServer(fn) {
  const app = express();
  app.use(express.json());
  app.use('/ideas', ideasRouter);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/ideas`;
  try {
    await fn(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}
const send = (url, method, body) => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('nota senza titolo: basta il testo o la lista, una nota vuota e\' rifiutata', async () => {
  await withServer(async (base) => {
    assert.equal((await send(base, 'POST', { title: '  ', body: '' })).status, 400);
    const onlyBody = await send(base, 'POST', { body: 'Comprare il pane' });
    assert.equal(onlyBody.status, 201);
    assert.equal((await onlyBody.json()).title, '');
    const onlyList = await send(base, 'POST', { checklist: [{ text: 'latte', done: false }] });
    assert.equal(onlyList.status, 201);
  });
});

test('colore, nota fissata e archivio si salvano e un PUT parziale non li cambia', async () => {
  await withServer(async (base) => {
    const created = await (await send(base, 'POST', { title: 'Spesa', color: 'yellow', pinned: true })).json();
    assert.equal(created.color, 'yellow');
    assert.equal(created.pinned, true);
    assert.equal(created.archived, false);

    const partial = await (await send(`${base}/${created.id}`, 'PUT', { body: 'pane' })).json();
    assert.equal(partial.color, 'yellow');
    assert.equal(partial.pinned, true);

    const archived = await (await send(`${base}/${created.id}`, 'PUT', { archived: true, pinned: false })).json();
    assert.equal(archived.archived, true);
    assert.equal(archived.pinned, false);
    assert.equal(archived.body, 'pane');

    // Un colore sconosciuto torna al colore di fondo.
    const odd = await (await send(`${base}/${created.id}`, 'PUT', { color: 'url(javascript:1)' })).json();
    assert.equal(odd.color, '');
  });
});

test('nome della nota senza titolo: prima riga del testo o prima voce della lista', () => {
  assert.equal(noteLabel({ title: 'Titolo', body: 'x' }), 'Titolo');
  assert.equal(noteLabel({ title: '', body: 'Prima riga\nseconda' }), 'Prima riga');
  assert.equal(noteLabel({ title: '', body: '', checklist: '[{"text":"latte","done":false}]' }), 'latte');
});
