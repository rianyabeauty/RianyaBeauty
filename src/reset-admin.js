'use strict';
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { ensureReady, getSetting, setSetting } = require('./db');
const { hash } = require('./auth');

async function run() {
  await ensureReady();
  const email = (process.env.ADMIN_EMAIL || 'admin@rianya.in').toLowerCase();
  const password = process.env.ADMIN_PASSWORD || 'ChangeThisPassword@123';
  await setSetting('admin_email', email);
  await setSetting('admin_hash', hash(password));
  console.log('Admin credentials reset:', email);
  process.exit(0);
}
run().catch(e => { console.error(e); process.exit(1); });
