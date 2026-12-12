'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');

let server;
let base;

test.before(async () => {
  const app = createApp(openDb(':memory:'));
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}/api`;
});
test.after(() => server.close());

async function api(method, path, body) {
  const res = await fetch(base + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

async function makeClient(extra = {}) {
  return (await api('POST', '/clients', { first_name: 'Ada', last_name: 'Lovelace', email: 'Ada@Example.com', ...extra })).body;
}
async function makeTrip(clientId, extra = {}) {
  return (await api('POST', '/trips', {
    client_id: clientId, title: 'Lisbon city break', destination: 'Lisbon', start_date: '2027-03-01', end_date: '2027-03-05', ...extra,
  })).body;
}

test('creates and searches clients, normalising email', async () => {
  const c = await makeClient();
  assert.equal(c.email, 'ada@example.com');
  const list = await api('GET', '/clients?q=lovel');
  assert.ok(list.body.some((x) => x.id === c.id));
});

test('rejects invalid client input with field details', async () => {
  const r = await api('POST', '/clients', { first_name: '', last_name: 'X', email: 'nope' });
  assert.equal(r.status, 400);
  assert.equal(r.body.details.first_name, 'is required');
  assert.match(r.body.details.email, /valid email/);
});

test('trip validation: dates, status and parent client', async () => {
  const c = await makeClient();
  let r = await api('POST', '/trips', { client_id: c.id, title: 'T', destination: 'D', start_date: '2027-05-10', end_date: '2027-05-01' });
  assert.equal(r.status, 400);
  assert.ok(r.body.details.end_date);

  r = await api('POST', '/trips', { client_id: c.id, title: 'T', destination: 'D', start_date: '2027-02-30', end_date: '2027-03-01' });
  assert.equal(r.status, 400);
  assert.ok(r.body.details.start_date);

  r = await api('POST', '/trips', { client_id: 99999, title: 'T', destination: 'D', start_date: '2027-05-01', end_date: '2027-05-02' });
  assert.equal(r.status, 400);
  assert.ok(r.body.details.client_id);

  const t = await makeTrip(c.id);
  r = await api('PATCH', `/trips/${t.id}`, { status: 'teleported' });
  assert.equal(r.status, 400);
  r = await api('PATCH', `/trips/${t.id}`, { end_date: '2027-02-01' }); // before existing start_date
  assert.equal(r.status, 400);
});

test('trip totals: price, cost, margin, paid, balance (cancelled bookings excluded)', async () => {
  const c = await makeClient();
  const t = await makeTrip(c.id);
  await api('POST', `/trips/${t.id}/bookings`, { type: 'flight', supplier: 'TAP', cost: 500, price: 600 });
  await api('POST', `/trips/${t.id}/bookings`, { type: 'hotel', supplier: 'Bairro Alto', cost: 800, price: 1000.555 });
  const cancelled = (await api('POST', `/trips/${t.id}/bookings`, { type: 'tour', supplier: 'X', cost: 50, price: 70 })).body;
  await api('PATCH', `/bookings/${cancelled.id}`, { status: 'cancelled' });
  await api('POST', `/trips/${t.id}/payments`, { label: 'Deposit', amount: 400, due_date: '2027-01-01', paid_date: '2026-12-01' });
  await api('POST', `/trips/${t.id}/payments`, { label: 'Balance', amount: 1200.56, due_date: '2027-02-01' });

  const r = await api('GET', `/trips/${t.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.total_price, 1600.56);
  assert.equal(r.body.total_cost, 1300);
  assert.equal(r.body.margin, 300.56);
  assert.equal(r.body.paid, 400);
  assert.equal(r.body.balance, 1200.56);
  assert.equal(r.body.bookings.length, 3);
  assert.equal(r.body.payments.length, 2);
  assert.equal(r.body.client.id, c.id);
});

test('child records cannot be moved between trips; 404s for missing records', async () => {
  const c = await makeClient();
  const t1 = await makeTrip(c.id);
  const t2 = await makeTrip(c.id);
  const b = (await api('POST', `/trips/${t1.id}/bookings`, { type: 'car', supplier: 'Hertz' })).body;
  const r = await api('PATCH', `/bookings/${b.id}`, { trip_id: t2.id, supplier: 'Avis' });
  assert.equal(r.body.trip_id, t1.id);
  assert.equal(r.body.supplier, 'Avis');

  assert.equal((await api('GET', '/trips/424242')).status, 404);
  assert.equal((await api('POST', '/trips/424242/payments', { label: 'x', amount: 1, due_date: '2027-01-01' })).status, 404);
  assert.equal((await api('DELETE', '/bookings/424242')).status, 404);
  assert.equal((await api('GET', '/nonsense')).status, 404);
});

test('deleting a client cascades to trips, bookings and payments', async () => {
  const c = await makeClient();
  const t = await makeTrip(c.id);
  const b = (await api('POST', `/trips/${t.id}/bookings`, { type: 'hotel', supplier: 'H' })).body;
  assert.equal((await api('DELETE', `/clients/${c.id}`)).status, 204);
  assert.equal((await api('GET', `/trips/${t.id}`)).status, 404);
  assert.equal((await api('PATCH', `/bookings/${b.id}`, { supplier: 'Z' })).status, 404);
});

test('dashboard: upcoming, traveling, overdue, due soon, pipeline and yearly figures', async () => {
  const c = await makeClient({ last_name: 'Dashboard' });
  const today = '2030-06-15';
  const upcoming = await makeTrip(c.id, { title: 'Upcoming', start_date: '2030-06-25', end_date: '2030-06-30', status: 'booked' });
  const away = await makeTrip(c.id, { title: 'Away now', start_date: '2030-06-10', end_date: '2030-06-20', status: 'booked' });
  const far = await makeTrip(c.id, { title: 'Far off', start_date: '2030-09-01', end_date: '2030-09-05', status: 'booked' });
  const gone = await makeTrip(c.id, { title: 'Cancelled', start_date: '2030-06-20', end_date: '2030-06-22', status: 'cancelled' });

  await api('POST', `/trips/${upcoming.id}/bookings`, { type: 'hotel', supplier: 'H', cost: 100, price: 150, status: 'confirmed' });
  await api('POST', `/trips/${far.id}/bookings`, { type: 'flight', supplier: 'F', cost: 200, price: 260 });
  await api('POST', `/trips/${upcoming.id}/payments`, { label: 'Overdue', amount: 50, due_date: '2030-06-01' });
  await api('POST', `/trips/${upcoming.id}/payments`, { label: 'Soon', amount: 100, due_date: '2030-06-20' });
  await api('POST', `/trips/${far.id}/payments`, { label: 'Paid', amount: 75, due_date: '2030-05-01', paid_date: '2030-05-01' });
  await api('POST', `/trips/${gone.id}/payments`, { label: 'Ignored', amount: 999, due_date: '2030-06-01' });

  const d = (await api('GET', `/dashboard?today=${today}`)).body;
  assert.equal(d.today, today);
  const titles = (list) => list.map((x) => x.title || x.label);
  assert.deepEqual(titles(d.upcoming), ['Upcoming']);
  assert.ok(titles(d.traveling).includes('Away now'));
  assert.ok(titles(d.overdue_payments).includes('Overdue'));
  assert.ok(!titles(d.overdue_payments).includes('Ignored'));
  assert.ok(titles(d.due_soon_payments).includes('Soon'));
  assert.ok(d.unconfirmed_bookings.some((b) => b.trip_id === far.id));
  assert.ok(d.pipeline.booked >= 3 && d.pipeline.cancelled >= 1);
  assert.equal(d.year.year, 2030);
  assert.equal(d.year.revenue, 410);
  assert.equal(d.year.margin, 110);
  assert.equal(d.year.received, 75);
  assert.equal(away.status, 'booked');
});

test('malformed JSON returns 400', async () => {
  const res = await fetch(`${base}/clients`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{bad' });
  assert.equal(res.status, 400);
});

test('trips store an optional origin and count their flight bookings', async () => {
  const c = await makeClient();
  const t = await makeTrip(c.id, { origin: 'Boston (BOS)' });
  assert.equal(t.origin, 'Boston (BOS)');
  assert.equal(t.flight_count, 0);
  await api('POST', `/trips/${t.id}/bookings`, { type: 'hotel', supplier: 'H' });
  const f = (await api('POST', `/trips/${t.id}/bookings`, { type: 'flight', supplier: 'Delta' })).body;
  assert.equal((await api('GET', `/trips/${t.id}`)).body.flight_count, 1);
  await api('PATCH', `/bookings/${f.id}`, { status: 'cancelled' });
  assert.equal((await api('GET', `/trips/${t.id}`)).body.flight_count, 0);
});

test('opening a database made before trips had an origin adds the column', () => {
  const { DatabaseSync } = require('node:sqlite');
  const os = require('node:os');
  const path = require('node:path');
  const fs = require('node:fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agency-'));
  const file = path.join(dir, 'old.db');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE clients (id INTEGER PRIMARY KEY, first_name TEXT, last_name TEXT, email TEXT, phone TEXT, notes TEXT, created_at TEXT);
            CREATE TABLE trips (id INTEGER PRIMARY KEY, client_id INTEGER, title TEXT, destination TEXT, start_date TEXT, end_date TEXT,
                                travelers INTEGER, status TEXT, notes TEXT, created_at TEXT);
            INSERT INTO trips (id, title, destination) VALUES (1, 'Old trip', 'Rome');`);
  old.close();
  const db = openDb(file);
  assert.ok(db.prepare('PRAGMA table_info(trips)').all().some((c) => c.name === 'origin'));
  assert.equal(db.prepare('SELECT title FROM trips WHERE id = 1').get().title, 'Old trip');
  db.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
