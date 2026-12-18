'use strict';
const crypto = require('crypto');
const { getSetting, setSetting } = require('./db');

const SECRET = () => process.env.SESSION_SECRET || 'dev-secret-change-me';
const COOKIE = 'rianya_admin';
const TTL_MS = 12 * 60 * 60 * 1000; // 12 hours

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

/* Admin credentials: taken from .env on first start, then stored hashed in the database */
function ensureAdmin() {
  if (!getSetting('admin_email')) {
    setSetting('admin_email', (process.env.ADMIN_EMAIL || 'admin@rianya.in').toLowerCase());
    setSetting('admin_hash', hash(process.env.ADMIN_PASSWORD || 'ChangeThisPassword@123'));
  }
}
/* returns { email, role } on success, or null */
function login(email, pw) {
  const e = String(email || '').toLowerCase().trim();
  if (e === getSetting('admin_email') && check(pw, getSetting('admin_hash'))) return { email: e, role: 'owner' };
  const { db } = require('./db');
  const row = db.prepare('SELECT * FROM staff WHERE email=? AND active=1').get(e);
  if (row && check(pw, row.pass_hash)) return { email: e, role: row.role || 'marketing' };
  return null;
}

/* ---- staff management (owner only) ---- */
const ROLES = ['owner', 'marketing'];
function listStaff() {
  const { db } = require('./db');
  return db.prepare('SELECT id, email, name, role, active, created_at FROM staff ORDER BY id').all();
}
function addStaff(email, name, pw, role) {
  const { db } = require('./db');
  email = String(email || '').toLowerCase().trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { const e = new Error('Enter a valid email.'); e.status = 400; throw e; }
  if (email === getSetting('admin_email')) { const e = new Error('That email is the owner account.'); e.status = 400; throw e; }
  if (db.prepare('SELECT 1 FROM staff WHERE email=?').get(email)) { const e = new Error('A user with that email already exists.'); e.status = 400; throw e; }
  if (!pw || String(pw).length < 8) { const e = new Error('Password must be at least 8 characters.'); e.status = 400; throw e; }
  const r = role === 'owner' ? 'owner' : 'marketing';
  db.prepare('INSERT INTO staff (email,name,pass_hash,role,active) VALUES (?,?,?,?,1)').run(email, String(name || '').trim().slice(0, 60), hash(pw), r);
  return { ok: true };
}
function updateStaff(id, patch) {
  const { db } = require('./db');
  const row = db.prepare('SELECT * FROM staff WHERE id=?').get(id);
  if (!row) { const e = new Error('User not found.'); e.status = 404; throw e; }
  if (patch.role && ROLES.includes(patch.role)) db.prepare('UPDATE staff SET role=? WHERE id=?').run(patch.role, id);
  if (patch.active != null) db.prepare('UPDATE staff SET active=? WHERE id=?').run(patch.active ? 1 : 0, id);
  if (patch.name != null) db.prepare('UPDATE staff SET name=? WHERE id=?').run(String(patch.name).trim().slice(0, 60), id);
  if (patch.password) { if (String(patch.password).length < 8) { const e = new Error('Password must be at least 8 characters.'); e.status = 400; throw e; } db.prepare('UPDATE staff SET pass_hash=? WHERE id=?').run(hash(patch.password), id); }
  return { ok: true };
}
function deleteStaff(id) {
  const { db } = require('./db');
  db.prepare('DELETE FROM staff WHERE id=?').run(id);
  return { ok: true };
}
function changePassword(oldPw, newPw) {
  if (!check(oldPw, getSetting('admin_hash'))) return false;
  setSetting('admin_hash', hash(newPw));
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
