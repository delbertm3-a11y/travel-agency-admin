'use strict';
const express = require('express');
const path = require('node:path');
const { validate, isValidDate } = require('./validate');

const TRIP_STATUSES = ['inquiry', 'quoted', 'booked', 'completed', 'cancelled'];
const BOOKING_TYPES = ['flight', 'hotel', 'cruise', 'tour', 'car', 'transfer', 'insurance', 'other'];
const BOOKING_STATUSES = ['pending', 'confirmed', 'cancelled'];

const SPECS = {
  clients: {
    first_name: { type: 'string', required: true },
    last_name: { type: 'string', required: true },
    email: { type: 'email' },
    phone: { type: 'string' },
    notes: { type: 'text' },
  },
  trips: {
    client_id: { type: 'int', required: true, min: 1 },
    title: { type: 'string', required: true },
    origin: { type: 'string' },
    destination: { type: 'string', required: true },
    start_date: { type: 'date', required: true },
    end_date: { type: 'date', required: true },
    travelers: { type: 'int', min: 1, default: 1 },
    status: { type: 'enum', values: TRIP_STATUSES, default: 'inquiry' },
    notes: { type: 'text' },
  },
  bookings: {
    trip_id: { type: 'int', required: true, min: 1 },
    type: { type: 'enum', values: BOOKING_TYPES, required: true },
    supplier: { type: 'string', required: true },
    description: { type: 'string' },
    confirmation_no: { type: 'string' },
    start_date: { type: 'date' },
    end_date: { type: 'date' },
    cost: { type: 'number', min: 0, default: 0 },
    price: { type: 'number', min: 0, default: 0 },
    status: { type: 'enum', values: BOOKING_STATUSES, default: 'pending' },
  },
  payments: {
    trip_id: { type: 'int', required: true, min: 1 },
    label: { type: 'string', required: true },
    amount: { type: 'number', required: true, min: 0.01 },
    due_date: { type: 'date', required: true },
    paid_date: { type: 'date' },
    method: { type: 'string' },
  },
};

// Cross-field rules that a per-field spec can't express.
function extraChecks(table, v, errors) {
  if ((table === 'trips' || table === 'bookings') && v.start_date && v.end_date && v.end_date < v.start_date) {
    errors.end_date = 'must be on or after the start date';
  }
}

class HttpError extends Error {
  constructor(status, message, details) { super(message); this.status = status; this.details = details; }
}

const TRIP_SUMMARY_SQL = `
  SELECT t.*,
         c.first_name || ' ' || c.last_name AS client_name,
         COALESCE((SELECT SUM(price) FROM bookings b WHERE b.trip_id = t.id AND b.status != 'cancelled'), 0) AS total_price,
         COALESCE((SELECT SUM(cost)  FROM bookings b WHERE b.trip_id = t.id AND b.status != 'cancelled'), 0) AS total_cost,
         COALESCE((SELECT SUM(amount) FROM payments p WHERE p.trip_id = t.id AND p.paid_date IS NOT NULL), 0) AS paid,
         (SELECT COUNT(*) FROM bookings b WHERE b.trip_id = t.id AND b.type = 'flight' AND b.status != 'cancelled') AS flight_count
    FROM trips t JOIN clients c ON c.id = t.client_id`;

function withTotals(t) {
  if (!t) return t;
  const r = (n) => Math.round(n * 100) / 100;
  return { ...t, total_price: r(t.total_price), total_cost: r(t.total_cost), paid: r(t.paid),
    margin: r(t.total_price - t.total_cost), balance: r(t.total_price - t.paid) };
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function createApp(db) {
  const app = express();
  app.use(express.json({ limit: '100kb' }));

  const nul = (v) => (v === undefined ? null : v);

  function getRow(table, id) {
    return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  }

  function mustExist(table, id) {
    const row = getRow(table, id);
    if (!row) throw new HttpError(404, `${table.slice(0, -1)} ${id} not found`);
    return row;
  }

  function checkParent(table, v) {
    if (table === 'trips' && !getRow('clients', v.client_id)) throw new HttpError(400, 'Validation failed', { client_id: 'client does not exist' });
    if ((table === 'bookings' || table === 'payments') && !getRow('trips', v.trip_id)) throw new HttpError(400, 'Validation failed', { trip_id: 'trip does not exist' });
  }

  function insert(table, input) {
    const { value, errors } = validate(SPECS[table], input);
    extraChecks(table, value, errors);
    if (Object.keys(errors).length) throw new HttpError(400, 'Validation failed', errors);
    checkParent(table, value);
    const cols = Object.keys(value);
    const res = db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
      .run(...cols.map((c) => nul(value[c])));
    return Number(res.lastInsertRowid);
  }

  function update(table, id, patch) {
    const existing = mustExist(table, id);
    // Merge so partial updates are validated as a whole record (e.g. end_date vs. start_date).
    const merged = { ...existing };
    for (const k of Object.keys(SPECS[table])) if (k in patch) merged[k] = patch[k];
    const { value, errors } = validate(SPECS[table], merged);
    extraChecks(table, value, errors);
    if (Object.keys(errors).length) throw new HttpError(400, 'Validation failed', errors);
    checkParent(table, value);
    const cols = Object.keys(value);
    db.prepare(`UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
      .run(...cols.map((c) => nul(value[c])), id);
  }

  function remove(table, id) {
    mustExist(table, id);
    db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id);
  }

  const id = (req) => {
    const n = Number(req.params.id);
    if (!Number.isInteger(n) || n < 1) throw new HttpError(404, 'Not found');
    return n;
  };

  // Wrap handlers so thrown errors reach the error middleware.
  const h = (fn) => (req, res, next) => { try { fn(req, res, next); } catch (e) { next(e); } };

  const tripSummary = (tripId) => withTotals(db.prepare(`${TRIP_SUMMARY_SQL} WHERE t.id = ?`).get(tripId));

  // ---------- Meta ----------
  app.get('/api/meta', (req, res) => res.json({ trip_statuses: TRIP_STATUSES, booking_types: BOOKING_TYPES, booking_statuses: BOOKING_STATUSES }));

  // ---------- Clients ----------
  app.get('/api/clients', h((req, res) => {
    const q = `%${(req.query.q || '').trim()}%`;
    res.json(db.prepare(`
      SELECT c.*,
             (SELECT COUNT(*) FROM trips t WHERE t.client_id = c.id) AS trip_count,
             (SELECT MAX(start_date) FROM trips t WHERE t.client_id = c.id) AS last_trip
        FROM clients c
       WHERE c.first_name || ' ' || c.last_name LIKE ? OR COALESCE(c.email, '') LIKE ? OR COALESCE(c.phone, '') LIKE ?
       ORDER BY c.last_name, c.first_name`).all(q, q, q));
  }));

  app.get('/api/clients/:id', h((req, res) => {
    const client = mustExist('clients', id(req));
    const trips = db.prepare(`${TRIP_SUMMARY_SQL} WHERE t.client_id = ? ORDER BY t.start_date DESC`).all(client.id).map(withTotals);
    res.json({ ...client, trips });
  }));

  app.post('/api/clients', h((req, res) => res.status(201).json(getRow('clients', insert('clients', req.body || {})))));
  app.patch('/api/clients/:id', h((req, res) => { update('clients', id(req), req.body || {}); res.json(getRow('clients', id(req))); }));
  app.delete('/api/clients/:id', h((req, res) => { remove('clients', id(req)); res.status(204).end(); }));

  // ---------- Trips ----------
  app.get('/api/trips', h((req, res) => {
    const where = [];
    const params = [];
    if (req.query.status) {
      const statuses = String(req.query.status).split(',').filter((s) => TRIP_STATUSES.includes(s));
      if (statuses.length) { where.push(`t.status IN (${statuses.map(() => '?').join(',')})`); params.push(...statuses); }
    }
    if (req.query.client_id) { where.push('t.client_id = ?'); params.push(Number(req.query.client_id)); }
    if (req.query.q) {
      const q = `%${String(req.query.q).trim()}%`;
      where.push(`(t.title LIKE ? OR t.destination LIKE ? OR c.first_name || ' ' || c.last_name LIKE ?)`);
      params.push(q, q, q);
    }
    const sql = `${TRIP_SUMMARY_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY t.start_date ASC`;
    res.json(db.prepare(sql).all(...params).map(withTotals));
  }));

  app.get('/api/trips/:id', h((req, res) => {
    const tripId = id(req);
    mustExist('trips', tripId);
    const trip = tripSummary(tripId);
    trip.client = getRow('clients', trip.client_id);
    trip.bookings = db.prepare(`SELECT * FROM bookings WHERE trip_id = ? ORDER BY COALESCE(start_date, '9999'), id`).all(tripId);
    trip.payments = db.prepare(`SELECT * FROM payments WHERE trip_id = ? ORDER BY due_date, id`).all(tripId);
    res.json(trip);
  }));

  app.post('/api/trips', h((req, res) => res.status(201).json(tripSummary(insert('trips', req.body || {})))));
  app.patch('/api/trips/:id', h((req, res) => { update('trips', id(req), req.body || {}); res.json(tripSummary(id(req))); }));
  app.delete('/api/trips/:id', h((req, res) => { remove('trips', id(req)); res.status(204).end(); }));

  // ---------- Bookings & payments (children of a trip) ----------
  for (const table of ['bookings', 'payments']) {
    app.post(`/api/trips/:id/${table}`, h((req, res) => {
      const tripId = id(req);
      mustExist('trips', tripId);
      res.status(201).json(getRow(table, insert(table, { ...(req.body || {}), trip_id: tripId })));
    }));
    app.patch(`/api/${table}/:id`, h((req, res) => {
      const { trip_id, ...patch } = req.body || {}; // a child can't be moved to another trip
      update(table, id(req), patch);
      res.json(getRow(table, id(req)));
    }));
    app.delete(`/api/${table}/:id`, h((req, res) => { remove(table, id(req)); res.status(204).end(); }));
  }

  // ---------- Dashboard ----------
  app.get('/api/dashboard', h((req, res) => {
    const today = isValidDate(req.query.today) ? req.query.today : todayISO();
    const year = today.slice(0, 4);

    const pipeline = Object.fromEntries(TRIP_STATUSES.map((s) => [s, 0]));
    for (const r of db.prepare('SELECT status, COUNT(*) AS n FROM trips GROUP BY status').all()) pipeline[r.status] = r.n;

    const upcoming = db.prepare(`${TRIP_SUMMARY_SQL}
        WHERE t.status IN ('booked','quoted') AND t.start_date >= ? AND t.start_date <= date(?, '+30 days')
        ORDER BY t.start_date`).all(today, today).map(withTotals);

    const traveling = db.prepare(`${TRIP_SUMMARY_SQL}
        WHERE t.status = 'booked' AND t.start_date <= ? AND t.end_date >= ?
        ORDER BY t.end_date`).all(today, today).map(withTotals);

    const paymentSql = (cond) => `
      SELECT p.*, t.title AS trip_title, c.first_name || ' ' || c.last_name AS client_name
        FROM payments p JOIN trips t ON t.id = p.trip_id JOIN clients c ON c.id = t.client_id
       WHERE p.paid_date IS NULL AND t.status != 'cancelled' AND ${cond}
       ORDER BY p.due_date`;
    const overdue = db.prepare(paymentSql('p.due_date < ?')).all(today);
    const dueSoon = db.prepare(paymentSql(`p.due_date >= ? AND p.due_date <= date(?, '+14 days')`)).all(today, today);

    const unconfirmed = db.prepare(`
      SELECT b.*, t.title AS trip_title, t.start_date AS trip_start
        FROM bookings b JOIN trips t ON t.id = b.trip_id
       WHERE b.status = 'pending' AND t.status = 'booked' AND t.end_date >= ?
       ORDER BY t.start_date`).all(today);

    const yearRow = db.prepare(`
      SELECT COALESCE(SUM(CASE WHEN b.status != 'cancelled' THEN b.price END), 0) AS revenue,
             COALESCE(SUM(CASE WHEN b.status != 'cancelled' THEN b.cost  END), 0) AS cost
        FROM bookings b JOIN trips t ON t.id = b.trip_id
       WHERE t.status IN ('booked','completed') AND substr(t.start_date, 1, 4) = ?`).get(year);
    const received = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS n FROM payments WHERE substr(paid_date, 1, 4) = ?`).get(year).n;
    const r = (n) => Math.round(n * 100) / 100;

    res.json({
      today,
      pipeline,
      upcoming,
      traveling,
      overdue_payments: overdue,
      due_soon_payments: dueSoon,
      unconfirmed_bookings: unconfirmed,
      year: { year: Number(year), revenue: r(yearRow.revenue), cost: r(yearRow.cost), margin: r(yearRow.revenue - yearRow.cost), received: r(received) },
    });
  }));

  // ---------- Static frontend ----------
  app.use(express.static(path.join(__dirname, '..', 'public')));
  app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

  // ---------- Errors ----------
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, details: err.details });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON body' });
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}

module.exports = { createApp };
