'use strict';
const path = require('node:path');
const { openDb } = require('./db');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const DB_FILE = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'agency.db');

const db = openDb(DB_FILE);
createApp(db).listen(PORT, () => {
  console.log(`Travel agency admin running at http://localhost:${PORT} (database: ${DB_FILE})`);
});
