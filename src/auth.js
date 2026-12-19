'use strict';
const crypto = require('crypto');
const { sql, getSetting, setSetting } = require('./db');

const SECRET = () => process.env.SESSION_SECRET || 'dev-secret-change-me';
const COOKIE = 'rianya_admin';
const TTL_MS = 12 * 60 * 60 * 1000;

function hash(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pw), salt, 64).toString('hex');
}
function check(pw, stored) {
  if (!stored) return false;
  const [salt, h] = stored.split(':');
  const a = Buffer.from(h, 'hex'), b = crypto.scryptSync(String(pw), salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function ensureAdmin() {
  const existing = await getSetting('admin_email');
  if (!existing) {
    await setSetting('admin_email', (process.env.ADMIN_EMAIL || 'admin@rianya.in').toLowerCase());
    await setSetting('admin_hash', hash(process.env.ADMIN_PASSWORD || 'ChangeThisPassword@123'));
  }
}

async function login(email, pw) {
  const e = String(email || '').toLowerCase().trim();
  const adminEmail = await getSetting('admin_email');
  const adminHash = await getSetting('admin_hash');
  if (e === adminEmail && check(pw, adminHash)) return { email: e, role: 'owner' };
  const rows = await sql`SELECT * FROM staff WHERE email=${e} AND active=1`;
  const row = rows[0];
  if (row && check(pw, row.pass_hash)) return { email: e, role: row.role || 'marketing' };
  return null;
}

const ROLES = ['owner', 'marketing'];
async function listStaff() {
  return await sql`SELECT id, email, name, role, active, created_at FROM staff ORDER BY id`;
}
async function addStaff(email, name, pw, role) {
  email = String(email || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { const e = new Error('Enter a valid email.'); e.status = 400; throw e; }
  const adminEmail = await getSetting('admin_email');
  if (email === adminEmail) { const e = new Error('That email is the owner account.'); e.status = 400; throw e; }
  const existing = await sql`SELECT 1 FROM staff WHERE email=${email}`;
  if (existing.length) { const e = new Error('A user with that email already exists.'); e.status = 400; throw e; }
  if (!pw || String(pw).length < 8) { const e = new Error('Password must be at least 8 characters.'); e.status = 400; throw e; }
  const r = role === 'owner' ? 'owner' : 'marketing';
  await sql`INSERT INTO staff (email,name,pass_hash,role,active) VALUES (${email},${String(name || '').trim().slice(0, 60)},${hash(pw)},${r},1)`;
  return { ok: true };
}
async function updateStaff(id, patch) {
  const rows = await sql`SELECT * FROM staff WHERE id=${id}`;
  if (!rows.length) { const e = new Error('User not found.'); e.status = 404; throw e; }
  if (patch.role && ROLES.includes(patch.role)) await sql`UPDATE staff SET role=${patch.role} WHERE id=${id}`;
  if (patch.active != null) await sql`UPDATE staff SET active=${patch.active ? 1 : 0} WHERE id=${id}`;
  if (patch.name != null) await sql`UPDATE staff SET name=${String(patch.name).trim().slice(0, 60)} WHERE id=${id}`;
  if (patch.password) {
    if (String(patch.password).length < 8) { const e = new Error('Password must be at least 8 characters.'); e.status = 400; throw e; }
    await sql`UPDATE staff SET pass_hash=${hash(patch.password)} WHERE id=${id}`;
  }
  return { ok: true };
}
async function deleteStaff(id) {
  await sql`DELETE FROM staff WHERE id=${id}`;
  return { ok: true };
}
async function changePassword(oldPw, newPw) {
  const adminHash = await getSetting('admin_hash');
  if (!check(oldPw, adminHash)) return false;
  await setSetting('admin_hash', hash(newPw));
  return true;
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET()).update(body).digest('base64url');
  return body + '.' + sig;
}
function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, sig] = token.split('.');
  const exp = crypto.createHmac('sha256', SECRET()).update(body).digest('base64url');
  if (exp.length !== sig.length || !crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(sig))) return null;
  const p = JSON.parse(Buffer.from(body, 'base64url').toString());
  return p.exp > Date.now() ? p : null;
}
function readCookie(req, name) {
  const c = req.headers.cookie || '';
  const m = c.split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
function setSession(res, email, role, secure) {
  const t = sign({ email, role: role || 'owner', exp: Date.now() + TTL_MS });
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(t)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${TTL_MS / 1000}${secure ? '; Secure' : ''}`);
}
function clearSession(res) { res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0`); }
function requireAdmin(req, res, next) {
  const s = verify(readCookie(req, COOKIE));
  if (!s) return res.status(401).json({ error: 'Please log in again.' });
  req.admin = { email: s.email, role: s.role || 'owner' }; next();
}
function requireOwner(req, res, next) {
  if (!req.admin || req.admin.role !== 'owner') return res.status(403).json({ error: 'Owner access only.' });
  next();
}

module.exports = { ensureAdmin, login, changePassword, setSession, clearSession, requireAdmin, requireOwner, hash, ROLES, listStaff, addStaff, updateStaff, deleteStaff };
