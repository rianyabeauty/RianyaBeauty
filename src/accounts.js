'use strict';
/* Customer website accounts: mobile number + password.
   Orders are linked to an account when placed while logged in, or claimed later
   with the order number (the order's mobile number must match the account). */
const crypto = require('crypto');
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  email TEXT,
  pass_hash TEXT NOT NULL,
  sess_v INTEGER NOT NULL DEFAULT 1,
  address TEXT, city TEXT, pincode TEXT,
  fail_count INTEGER NOT NULL DEFAULT 0,
  lock_until INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  last_login TEXT
);`);
if (!db.prepare('PRAGMA table_info(orders)').all().some(c => c.name === 'account_id')) db.exec('ALTER TABLE orders ADD COLUMN account_id INTEGER');

const SECRET = () => (process.env.SESSION_SECRET || 'dev-secret-change-me') + ':customer';
const COOKIE = 'rianya_cust';
const TTL = 90 * 24 * 3600 * 1000;
const PHONE = /^[6-9]\d{9}$/, EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const normPhone = p => String(p || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
const err = (s, m) => { const e = new Error(m); e.status = s; return e; };

function hash(pw, salt) { salt = salt || crypto.randomBytes(16).toString('hex'); return salt + ':' + crypto.scryptSync(String(pw), salt, 64).toString('hex'); }
function check(pw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, h] = stored.split(':'); const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(String(pw), salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const DUMMY = hash('not-a-real-password');
function goodPassword(pw) {
  pw = String(pw || '');
  if (pw.length < 8) throw err(400, 'Password must be at least 8 characters.');
  if (pw.length > 100) throw err(400, 'Password is too long.');
  return pw;
}

function sign(p) { const body = Buffer.from(JSON.stringify(p)).toString('base64url'); return body + '.' + crypto.createHmac('sha256', SECRET()).update(body).digest('base64url'); }
function verify(t) {
  if (!t || !t.includes('.')) return null;
  const [body, sig] = t.split('.'); const exp = crypto.createHmac('sha256', SECRET()).update(body).digest('base64url');
  if (exp.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(sig))) return null;
  try { const p = JSON.parse(Buffer.from(body, 'base64url').toString()); return p.exp > Date.now() ? p : null; } catch (e) { return null; }
}
function readCookie(req) {
  const m = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='));
  return m ? decodeURIComponent(m.slice(COOKIE.length + 1)) : null;
}
const secureReq = req => req.secure || req.headers['x-forwarded-proto'] === 'https';
function setCookie(req, res, acc) {
  const t = sign({ a: acc.id, v: acc.sess_v, exp: Date.now() + TTL });
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(t)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${TTL / 1000}${secureReq(req) ? '; Secure' : ''}`);
}
function clearCookie(res) { res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`); }

/* the logged-in account for this request, or null */
function current(req) {
  const p = verify(readCookie(req)); if (!p) return null;
  const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(p.a);
  return a && a.sess_v === p.v ? a : null;
}
const pub = a => ({ name: a.name, phone: a.phone, email: a.email || '', address: a.address || '', city: a.city || '', pincode: a.pincode || '', since: a.created_at });

function register(b) {
  const name = clean(b.name, 60), phone = normPhone(b.phone), email = clean(b.email, 120).toLowerCase();
  if (name.length < 2) throw err(400, 'Enter your full name.');
  if (!PHONE.test(phone)) throw err(400, 'Enter a valid 10-digit Indian mobile number.');
  if (email && !EMAIL.test(email)) throw err(400, 'Enter a valid email address, or leave it empty.');
  const pw = goodPassword(b.password);
  if (db.prepare('SELECT 1 FROM accounts WHERE phone=?').get(phone)) throw err(409, 'An account with this mobile number already exists. Please log in.');
  const r = db.prepare("INSERT INTO accounts (phone,name,email,pass_hash,last_login) VALUES (?,?,?,?,datetime('now'))").run(phone, name, email || null, hash(pw));
  return db.prepare('SELECT * FROM accounts WHERE id=?').get(r.lastInsertRowid);
}
function login(b) {
  const phone = normPhone(b.phone), pw = String(b.password || '');
  const a = PHONE.test(phone) ? db.prepare('SELECT * FROM accounts WHERE phone=?').get(phone) : null;
  if (a && a.lock_until > Date.now()) throw err(429, 'Too many wrong attempts. Please try again in 15 minutes, or contact us to reset your password.');
  const ok = check(pw, a ? a.pass_hash : DUMMY) && !!a;
  if (!ok) {
    if (a) { const n = a.fail_count + 1; db.prepare('UPDATE accounts SET fail_count=?, lock_until=? WHERE id=?').run(n >= 8 ? 0 : n, n >= 8 ? Date.now() + 15 * 60000 : 0, a.id); }
    throw err(401, 'Wrong mobile number or password.');
  }
  db.prepare("UPDATE accounts SET fail_count=0, lock_until=0, last_login=datetime('now') WHERE id=?").run(a.id);
  return a;
}
function orders(a) {
  return db.prepare("SELECT id, created_at, status, payment_status, pay_method, total, items, awb, courier, tracking_url FROM orders WHERE account_id=? AND status NOT IN ('pending_payment') ORDER BY created_at DESC LIMIT 100").all(a.id)
    .map(o => ({ id: o.id, created_at: o.created_at, status: o.status, payment_status: o.payment_status, pay_method: o.pay_method, total: o.total, items: JSON.parse(o.items).map(i => ({ name: i.name, q: i.q })), invoice: ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'in_transit'].includes(o.status) && (o.pay_method === 'cod' || o.payment_status === 'PAID'), tracking: require('./couriers').tracking(o) }));
}
function update(a, b) {
  const name = b.name !== undefined ? clean(b.name, 60) : a.name, email = b.email !== undefined ? clean(b.email, 120).toLowerCase() : (a.email || '');
  if (name.length < 2) throw err(400, 'Enter your full name.');
  if (email && !EMAIL.test(email)) throw err(400, 'Enter a valid email address, or leave it empty.');
  db.prepare('UPDATE accounts SET name=?, email=? WHERE id=?').run(name, email || null, a.id);
}
function changePassword(a, b) {
  if (!check(b.oldPassword, a.pass_hash)) throw err(400, 'Your current password is wrong.');
  const pw = goodPassword(b.newPassword);
  db.prepare('UPDATE accounts SET pass_hash=?, sess_v=sess_v+1 WHERE id=?').run(hash(pw), a.id);
  return db.prepare('SELECT * FROM accounts WHERE id=?').get(a.id);
}
function claim(a, orderId) {
  const id = clean(orderId, 20).toUpperCase().replace(/^#/, '');
  const o = db.prepare('SELECT id, customer_phone, account_id FROM orders WHERE id=?').get(id);
  if (!o || o.customer_phone !== a.phone) throw err(404, 'We couldn’t find that order for your mobile number.');
  if (o.account_id && o.account_id !== a.id) throw err(409, 'This order is already linked to another account.');
  db.prepare('UPDATE orders SET account_id=? WHERE id=?').run(a.id, o.id);
}
/* called after an order is placed */
function linkOrder(req, orderId, cust) {
  const a = current(req); if (!a) return;
  db.prepare('UPDATE orders SET account_id=? WHERE id=?').run(a.id, orderId);
  db.prepare('UPDATE accounts SET address=?, city=?, pincode=? WHERE id=?').run(cust.address, cust.city, cust.pincode, a.id);
}

/* admin */
function adminList() {
  return db.prepare(`SELECT a.id, a.name, a.phone, a.email, a.created_at, a.last_login, a.lock_until,
      (SELECT COUNT(*) FROM orders o WHERE o.account_id=a.id AND o.status NOT IN ('pending_payment','payment_failed')) AS orders
    FROM accounts a ORDER BY a.id DESC LIMIT 2000`).all().map(r => ({ ...r, locked: r.lock_until > Date.now() }));
}
function adminReset(id) {
  const a = db.prepare('SELECT * FROM accounts WHERE id=?').get(id); if (!a) throw err(404, 'Account not found.');
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const temp = Array.from(crypto.randomBytes(10), x => abc[x % abc.length]).join('');
  db.prepare('UPDATE accounts SET pass_hash=?, sess_v=sess_v+1, fail_count=0, lock_until=0 WHERE id=?').run(hash(temp), id);
  return { temp, name: a.name, phone: a.phone };
}
function adminDelete(id) {
  db.prepare('UPDATE orders SET account_id=NULL WHERE account_id=?').run(id);
  db.prepare('DELETE FROM accounts WHERE id=?').run(id);
}

module.exports = { current, pub, register, login, orders, update, changePassword, claim, linkOrder, setCookie, clearCookie, adminList, adminReset, adminDelete };
