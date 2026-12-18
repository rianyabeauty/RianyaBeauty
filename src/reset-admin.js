'use strict';
/* Admin password bhool gaye? .env mein ADMIN_EMAIL / ADMIN_PASSWORD set karke chalao:  npm run reset-admin */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const { setSetting } = require('./db');
const { hash } = require('./auth');
const email = (process.env.ADMIN_EMAIL || '').toLowerCase();
const pw = process.env.ADMIN_PASSWORD || '';
if (!email || pw.length < 8) { console.log('ADMIN_EMAIL aur ADMIN_PASSWORD (kam se kam 8 characters) .env mein likho.'); process.exit(1); }
setSetting('admin_email', email);
setSetting('admin_hash', hash(pw));
console.log('Admin login reset ho gaya: ' + email);
