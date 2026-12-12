'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clients (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  first_name  TEXT NOT NULL,
  last_name   TEXT NOT NULL,
  email       TEXT,
  phone       TEXT,
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS trips (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id   INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  origin      TEXT,
  destination TEXT NOT NULL,
  start_date  TEXT NOT NULL,
  end_date    TEXT NOT NULL,
  travelers   INTEGER NOT NULL DEFAULT 1,
  status      TEXT NOT NULL DEFAULT 'inquiry'
              CHECK (status IN ('inquiry','quoted','booked','completed','cancelled')),
  notes       TEXT,
  created_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- A booking is one component of a trip: a flight, hotel stay, cruise, tour...
-- cost = what the agency pays the supplier; price = what the client is charged.
CREATE TABLE IF NOT EXISTS bookings (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id         INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  type            TEXT NOT NULL
                  CHECK (type IN ('flight','hotel','cruise','tour','car','transfer','insurance','other')),
  supplier        TEXT NOT NULL,
  description     TEXT,
  confirmation_no TEXT,
  start_date      TEXT,
  end_date        TEXT,
  cost            REAL NOT NULL DEFAULT 0,
  price           REAL NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','confirmed','cancelled'))
);

-- Client payments: scheduled instalments (deposit, final balance) and their receipt.
CREATE TABLE IF NOT EXISTS payments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id    INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  label      TEXT NOT NULL,
  amount     REAL NOT NULL,
  due_date   TEXT NOT NULL,
  paid_date  TEXT,
  method     TEXT
);

CREATE INDEX IF NOT EXISTS idx_trips_client   ON trips(client_id);
CREATE INDEX IF NOT EXISTS idx_trips_start    ON trips(start_date);
CREATE INDEX IF NOT EXISTS idx_bookings_trip  ON bookings(trip_id);
CREATE INDEX IF NOT EXISTS idx_payments_trip  ON payments(trip_id);
CREATE INDEX IF NOT EXISTS idx_payments_due   ON payments(due_date);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  // Upgrade databases created before trips had an origin.
  const tripCols = db.prepare('PRAGMA table_info(trips)').all().map((c) => c.name);
  if (!tripCols.includes('origin')) db.exec('ALTER TABLE trips ADD COLUMN origin TEXT');
  return db;
}

module.exports = { openDb };
