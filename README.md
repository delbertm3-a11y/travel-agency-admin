# Travel agency admin

An internal booking and admin tool for a leisure travel agency: clients, trips, the bookings that make up each trip, client payment schedules, and a dashboard of what needs attention.

## Run it

Needs Node.js 22.13 or later. It uses Node's built-in SQLite, so there is nothing native to compile.

```bash
npm install
```

```bash
npm run seed
```

```bash
npm start
```

Then open http://localhost:3000. `npm run seed` loads demo data with dates relative to today; `npm run seed -- --reset` wipes and reloads it. Data lives in `data/agency.db`. Set `PORT` or `DB_FILE` to change either.

```bash
npm test
```

## What it does

- **Dashboard**: open inquiries, quotes out and booked trips; sales and gross margin for the year; departures in the next 30 days; clients traveling now; overdue payments and payments due in the next 14 days; bookings still waiting on supplier confirmation.
- **Trips** move through `inquiry → quoted → booked → completed` (or `cancelled`). Filter by status and search by trip, destination or client.
- **Bookings** are the parts of a trip: flight, hotel, cruise, tour, car, transfer, insurance or other. Each has a supplier, a confirmation number, dates, a **net cost** (what the agency pays the supplier) and a **client price**. The trip's price, cost and margin are totals of its bookings, leaving out cancelled ones.
- **Payments** are the client's schedule (deposit, final balance, and so on). Mark one paid and the balance due updates. The trip page warns when the scheduled payments don't add up to the trip price.
- **Clients** hold contact details, notes on preferences, and their trip history with lifetime spend.

## Layout

| Path | Contents |
| --- | --- |
| `src/db.js` | SQLite schema |
| `src/validate.js` | Input validation |
| `src/app.js` | Express REST API and dashboard queries |
| `src/server.js` | Entry point |
| `public/` | Single-page frontend (plain JavaScript, no build step) |
| `scripts/seed.js` | Demo data |
| `test/api.test.js` | API tests (`node:test`) |

## API

| Method and path | Purpose |
| --- | --- |
| `GET /api/dashboard?today=YYYY-MM-DD` | Dashboard data (`today` is optional) |
| `GET/POST /api/clients`, `GET/PATCH/DELETE /api/clients/:id` | Clients (`?q=` searches) |
| `GET/POST /api/trips`, `GET/PATCH/DELETE /api/trips/:id` | Trips (`?status=a,b&q=&client_id=`) |
| `POST /api/trips/:id/bookings`, `PATCH/DELETE /api/bookings/:id` | Bookings |
| `POST /api/trips/:id/payments`, `PATCH/DELETE /api/payments/:id` | Payments |
| `GET /api/meta` | Allowed statuses and booking types |

Validation errors return `400` with a `details` object keyed by field. Deleting a client deletes their trips, bookings and payments.

## Not built yet

- **Logins.** There is no authentication, so run it only on a trusted network until you add some.
- **Supplier commission tracking.** Many agencies are paid a commission by the supplier instead of marking up a price. Right now that has to be entered as cost and price.
- **Documents.** No client-facing itinerary or invoice PDF, and no email reminders for payments that are due.
