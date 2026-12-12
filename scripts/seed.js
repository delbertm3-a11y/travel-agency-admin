'use strict';
// Fills the database with demo clients, trips, bookings and payments.
// Dates are relative to today so the dashboard always has something to show.
// Usage: npm run seed            (refuses if data exists)
//        npm run seed -- --reset (wipes existing data first)
const path = require('node:path');
const { openDb } = require('../src/db');

const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'agency.db');
const db = openDb(DB_FILE);

const existing = db.prepare('SELECT COUNT(*) AS n FROM clients').get().n;
if (existing && !process.argv.includes('--reset')) {
  console.error(`Database already has ${existing} clients. Run with --reset to wipe and reseed.`);
  process.exit(1);
}
db.exec('DELETE FROM payments; DELETE FROM bookings; DELETE FROM trips; DELETE FROM clients;');

const day = (offset) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

const clients = [
  ['Maria', 'Gonzalez', 'maria.gonzalez@example.com', '555-0101', 'Prefers aisle seats. Vegetarian.'],
  ['James', 'Okafor', 'james.okafor@example.com', '555-0102', 'Anniversary in June.'],
  ['Priya', 'Shah', 'priya.shah@example.com', '555-0103', 'Family of four, kids 8 and 11.'],
  ['Tom', 'Becker', 'tom.becker@example.com', '555-0104', null],
  ['Aiko', 'Tanaka', 'aiko.tanaka@example.com', '555-0105', 'Loyalty member with Delta.'],
  ['Robert', 'Lindqvist', 'r.lindqvist@example.com', '555-0106', 'Repeat cruise client.'],
];
const insClient = db.prepare('INSERT INTO clients (first_name, last_name, email, phone, notes) VALUES (?, ?, ?, ?, ?)');
const cid = clients.map((c) => Number(insClient.run(...c).lastInsertRowid));

const insTrip = db.prepare('INSERT INTO trips (client_id, title, origin, destination, start_date, end_date, travelers, status, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
const insBooking = db.prepare('INSERT INTO bookings (trip_id, type, supplier, description, confirmation_no, start_date, end_date, cost, price, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const insPayment = db.prepare('INSERT INTO payments (trip_id, label, amount, due_date, paid_date, method) VALUES (?, ?, ?, ?, ?, ?)');

function trip(t, bookings = [], payments = []) {
  const id = Number(insTrip.run(t.client, t.title, t.from || 'New York', t.dest, day(t.start), day(t.end), t.pax, t.status, t.notes || null).lastInsertRowid);
  for (const b of bookings) insBooking.run(id, b[0], b[1], b[2], b[3], b[4] == null ? null : day(b[4]), b[5] == null ? null : day(b[5]), b[6], b[7], b[8]);
  for (const p of payments) insPayment.run(id, p[0], p[1], day(p[2]), p[3] == null ? null : day(p[3]), p[4]);
}

trip({ client: cid[0], title: 'Cancun beach week', dest: 'Cancun, Mexico', start: 9, end: 16, pax: 2, status: 'booked' },
  [['flight', 'Aeromexico', 'Round trip, economy', 'AMX4821', 9, 16, 980, 1080, 'confirmed'],
   ['hotel', 'Hyatt Ziva Cancun', 'All-inclusive, ocean view, 7 nights', 'HZ-99812', 9, 16, 3150, 3600, 'confirmed'],
   ['transfer', 'Cancun Shuttle Co.', 'Airport round trip', null, 9, 16, 60, 90, 'pending']],
  [['Deposit', 950, -40, -41, 'Credit card'], ['Final balance', 3820, 2, null, null]]);

trip({ client: cid[1], title: 'Italy anniversary', dest: 'Rome & Amalfi Coast, Italy', start: 24, end: 36, pax: 2, status: 'booked', notes: 'Surprise dinner in Positano on day 9.' },
  [['flight', 'ITA Airways', 'JFK–FCO round trip, premium economy', 'ITA7Q2LM', 24, 36, 2600, 2900, 'confirmed'],
   ['hotel', 'Hotel Artemide', 'Rome, 4 nights', 'ART-5521', 24, 28, 1400, 1640, 'confirmed'],
   ['hotel', 'Hotel Marincanto', 'Positano, 8 nights', null, 28, 36, 3900, 4400, 'pending'],
   ['tour', 'Walks of Italy', 'Vatican early entry', 'WOI-7781', 25, 25, 180, 230, 'confirmed']],
  [['Deposit', 2000, -60, -58, 'Bank transfer'], ['Final balance', 7170, -3, null, null]]);

trip({ client: cid[2], title: 'Orlando theme parks', from: 'Chicago', dest: 'Orlando, FL', start: -2, end: 5, pax: 4, status: 'booked' },
  [['flight', 'Southwest', '4 passengers, round trip', 'SW8KJ2', -2, 5, 1320, 1400, 'confirmed'],
   ['hotel', 'Disney Yacht Club', '7 nights, standard view', 'DIS-34001', -2, 5, 3500, 3850, 'confirmed'],
   ['tour', 'Universal Orlando', '3-day park-to-park passes', 'UO-2219', null, null, 1250, 1380, 'confirmed']],
  [['Deposit', 1500, -90, -90, 'Credit card'], ['Final balance', 5130, -30, -31, 'Credit card']]);

trip({ client: cid[3], title: 'Iceland ring road', dest: 'Iceland', start: 75, end: 85, pax: 2, status: 'quoted', notes: 'Quote sent; follow up next week.' },
  [['flight', 'Icelandair', 'BOS–KEF round trip', null, 75, 85, 1100, 1200, 'pending'],
   ['car', 'Blue Car Rental', '4x4, 10 days', null, 75, 85, 900, 1050, 'pending'],
   ['hotel', 'Various guesthouses', '10 nights along the ring road', null, 75, 85, 2200, 2600, 'pending']]);

trip({ client: cid[4], title: 'Kyoto in spring', from: 'San Francisco', dest: 'Kyoto, Japan', start: 110, end: 120, pax: 1, status: 'inquiry', notes: 'Wants cherry blossom timing; budget ~$6k.' });

trip({ client: cid[5], title: 'Alaska cruise', dest: 'Inside Passage, Alaska', start: 160, end: 167, pax: 2, status: 'booked' },
  [['cruise', 'Holland America', 'Balcony stateroom, 7 nights', 'HAL-552190', 160, 167, 4200, 4800, 'confirmed'],
   ['insurance', 'Allianz Travel', 'Comprehensive plan', 'ALZ-11823', null, null, 280, 330, 'confirmed']],
  [['Deposit', 1000, -10, -9, 'Credit card'], ['Final balance', 4130, 70, null, null]]);

trip({ client: cid[5], title: 'Caribbean cruise', dest: 'Eastern Caribbean', start: -120, end: -113, pax: 2, status: 'completed' },
  [['cruise', 'Royal Caribbean', 'Oceanview, 7 nights', 'RCL-77120', -120, -113, 3100, 3550, 'confirmed']],
  [['Deposit', 800, -200, -199, 'Credit card'], ['Final balance', 2750, -150, -151, 'Credit card']]);

trip({ client: cid[0], title: 'Paris long weekend', dest: 'Paris, France', start: 45, end: 49, pax: 2, status: 'cancelled', notes: 'Client cancelled — work conflict.' });

console.log(`Seeded ${cid.length} clients and 8 trips into ${DB_FILE}`);
