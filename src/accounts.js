'use strict';
const crypto = require('crypto');
const { sql } = require('./db');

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

async function current(req) {
  const p = verify(readCookie(req)); if (!p) return null;
  const rows = await sql`SELECT * FROM accounts WHERE id=${p.a}`;
  const a = rows[0];
  return a && a.sess_v === p.v ? a : null;
}
const pub = a => ({ name: a.name, phone: a.phone, email: a.email || '', address: a.address || '', city: a.city || '', pincode: a.pincode || '', since: a.created_at });

async function register(b) {
  const name = clean(b.name, 60), phone = normPhone(b.phone), email = clean(b.email, 120).toLowerCase();
  if (name.length < 2) throw err(400, 'Enter your full name.');
  if (!PHONE.test(phone)) throw err(400, 'Enter a valid 10-digit Indian mobile number.');
  if (email && !EMAIL.test(email)) throw err(400, 'Enter a valid email address, or leave it empty.');
  const pw = goodPassword(b.password);
  const existing = await sql`SELECT 1 FROM accounts WHERE phone=${phone}`;
  if (existing.length) throw err(409, 'An account with this mobile number already exists. Please log in.');
  const rows = await sql`INSERT INTO accounts (phone,name,email,pass_hash,last_login) VALUES (${phone},${name},${email || null},${hash(pw)},(NOW() AT TIME ZONE 'UTC')::TEXT) RETURNING *`;
  return rows[0];
}

async function login(b) {
  const phone = normPhone(b.phone), pw = String(b.password || '');
  const rows = PHONE.test(phone) ? await sql`SELECT * FROM accounts WHERE phone=${phone}` : [];
  const a = rows[0];
  if (a && a.lock_until > Date.now()) throw err(429, 'Too many wrong attempts. Please try again in 15 minutes.');
  const ok = check(pw, a ? a.pass_hash : DUMMY) && !!a;
  if (!ok) {
    if (a) {
      const n = a.fail_count + 1;
      await sql`UPDATE accounts SET fail_count=${n >= 8 ? 0 : n}, lock_until=${n >= 8 ? Date.now() + 15 * 60000 : 0} WHERE id=${a.id}`;
    }
    throw err(401, 'Wrong mobile number or password.');
  }
  await sql`UPDATE accounts SET fail_count=0, lock_until=0, last_login=(NOW() AT TIME ZONE 'UTC')::TEXT WHERE id=${a.id}`;
  return a;
}

async function orders(a) {
  const rows = await sql`SELECT id, created_at, status, payment_status, pay_method, total, items, awb, courier, tracking_url FROM orders WHERE account_id=${a.id} AND status NOT IN ('pending_payment') ORDER BY created_at DESC LIMIT 100`;
  return rows.map(o => ({ id: o.id, created_at: o.created_at, status: o.status, payment_status: o.payment_status, pay_method: o.pay_method, total: o.total, items: JSON.parse(o.items).map(i => ({ name: i.name, q: i.q })), invoice: ['confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'in_transit'].includes(o.status) && (o.pay_method === 'cod' || o.payment_status === 'PAID'), tracking: require('./couriers').tracking(o) }));
}

async function update(a, b) {
  const name = b.name !== undefined ? clean(b.name, 60) : a.name, email = b.email !== undefined ? clean(b.email, 120).toLowerCase() : (a.email || '');
  if (name.length < 2) throw err(400, 'Enter your full name.');
  if (email && !EMAIL.test(email)) throw err(400, 'Enter a valid email address, or leave it empty.');
  await sql`UPDATE accounts SET name=${name}, email=${email || null} WHERE id=${a.id}`;
}

async function changePassword(a, b) {
  if (!check(b.oldPassword, a.pass_hash)) throw err(400, 'Your current password is wrong.');
  const pw = goodPassword(b.newPassword);
  await sql`UPDATE accounts SET pass_hash=${hash(pw)}, sess_v=sess_v+1 WHERE id=${a.id}`;
  const rows = await sql`SELECT * FROM accounts WHERE id=${a.id}`;
  return rows[0];
}

async function claim(a, orderId) {
  const id = clean(orderId, 20).toUpperCase().replace(/^#/, '');
  const rows = await sql`SELECT id, customer_phone, account_id FROM orders WHERE id=${id}`;
  const o = rows[0];
  if (!o || o.customer_phone !== a.phone) throw err(404, 'We couldn\'t find that order for your mobile number.');
  if (o.account_id && o.account_id !== a.id) throw err(409, 'This order is already linked to another account.');
  await sql`UPDATE orders SET account_id=${a.id} WHERE id=${id}`;
}

async function linkOrder(req, orderId, cust) {
  const a = await current(req); if (!a) return;
  await sql`UPDATE orders SET account_id=${a.id} WHERE id=${orderId}`;
  await sql`UPDATE accounts SET address=${cust.address}, city=${cust.city}, pincode=${cust.pincode} WHERE id=${a.id}`;
}

async function adminList() {
  return await sql`SELECT a.id, a.name, a.phone, a.email, a.created_at, a.last_login, a.lock_until,
    (SELECT COUNT(*) FROM orders o WHERE o.account_id=a.id AND o.status NOT IN ('pending_payment','payment_failed')) AS orders
    FROM accounts a ORDER BY a.id DESC LIMIT 2000`;
}

async function adminReset(id) {
  const rows = await sql`SELECT * FROM accounts WHERE id=${id}`;
  if (!rows.length) throw err(404, 'Account not found.');
  const a = rows[0];
  const abc = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const temp = Array.from(crypto.randomBytes(10), x => abc[x % abc.length]).join('');
  await sql`UPDATE accounts SET pass_hash=${hash(temp)}, sess_v=sess_v+1, fail_count=0, lock_until=0 WHERE id=${id}`;
  return { temp, name: a.name, phone: a.phone };
}

async function adminDelete(id) {
  await sql`UPDATE orders SET account_id=NULL WHERE account_id=${id}`;
  await sql`DELETE FROM accounts WHERE id=${id}`;
}

module.exports = { current, pub, register, login, orders, update, changePassword, claim, linkOrder, setCookie, clearCookie, adminList, adminReset, adminDelete };
