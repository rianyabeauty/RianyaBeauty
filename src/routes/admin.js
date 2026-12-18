'use strict';
const express = require('express');
const { db } = require('../db');
const S = require('../store');
const A = require('../auth');
const RP = require('../reports');
const WA = require('../whatsapp');

const r = express.Router();
const STATUSES = ['pending_payment', 'payment_failed', 'confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned', 'rto'];
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);

r.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  const u = A.login(email, password);
  if (!u) return res.status(401).json({ error: 'Wrong email or password.' });
  A.setSession(res, u.email, u.role, req.secure || req.headers['x-forwarded-proto'] === 'https');
  res.json({ ok: true, role: u.role });
});
r.post('/logout', (req, res) => { A.clearSession(res); res.json({ ok: true }); });

r.use(A.requireAdmin);

/* marketing role: can only see tracking + customer data for Meta; no finance/invoices/orders/products/etc. */
const MKT_OK = [
  ['GET', /^\/me$/], ['POST', /^\/password$/],
  ['GET', /^\/live$/],
  ['GET', /^\/abandoned$/], ['DELETE', /^\/abandoned\/[^/]+$/],
  ['GET', /^\/reports\/customers$/],
  ['GET', /^\/accounts$/],
  ['GET', /^\/meta$/], ['POST', /^\/meta\/test$/],
  ['GET', /^\/reviews$/], ['PATCH', /^\/reviews\/[^/]+$/], ['DELETE', /^\/reviews\/[^/]+$/]
];
r.use((req, res, next) => {
  if (req.admin.role === 'owner') return next();
  const p = req.url.split('?')[0];
  if (MKT_OK.some(([m, re]) => m === req.method && re.test(p))) return next();
  return res.status(403).json({ error: 'You don’t have access to this section.' });
});

r.get('/me', (req, res) => res.json({ email: req.admin.email, role: req.admin.role }));

/* ---------- team & access (owner only) ---------- */
r.get('/team', A.requireOwner, (req, res) => res.json(A.listStaff()));
r.post('/team', A.requireOwner, (req, res, next) => { try { res.json(A.addStaff((req.body || {}).email, (req.body || {}).name, (req.body || {}).password, (req.body || {}).role)); } catch (e) { next(e); } });
r.patch('/team/:id', A.requireOwner, (req, res, next) => { try { res.json(A.updateStaff(Number(req.params.id) || 0, req.body || {})); } catch (e) { next(e); } });
r.delete('/team/:id', A.requireOwner, (req, res, next) => { try { res.json(A.deleteStaff(Number(req.params.id) || 0)); } catch (e) { next(e); } });
r.post('/password', (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  if (!A.changePassword(oldPassword, newPassword)) return res.status(400).json({ error: 'Current password is wrong.' });
  res.json({ ok: true });
});

/* ---------- dashboard ---------- */
r.get('/summary', (req, res) => {
  const paid = "status NOT IN ('pending_payment','payment_failed','cancelled')";
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const today = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE ${paid} AND date(created_at,'+330 minutes')=date('now','+330 minutes')`);
  const d30 = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE ${paid} AND created_at >= datetime('now','-30 days')`);
  const all = one(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE ${paid}`);
  const toShip = one("SELECT COUNT(*) n FROM orders WHERE status IN ('confirmed','packed')").n;
  const daily = db.prepare(`SELECT date(created_at,'+330 minutes') d, COUNT(*) n, SUM(total) s FROM orders WHERE ${paid} AND created_at >= datetime('now','-30 days') GROUP BY d ORDER BY d`).all();
  const low = S.catalog().list.filter(p => p.kind === 'product' && p.stock <= p.reorder_level).map(p => ({ id: p.id, name: p.name, stock: p.stock, reorder: p.reorder_level }));
  const unread = one('SELECT COUNT(*) n FROM messages WHERE handled=0').n;
  res.json({ today, d30, all, toShip, daily, low, unread, reviewsPending: require('../reviews').pendingCount(), subscribers: one('SELECT COUNT(*) n FROM subscribers').n });
});

/* ---------- orders ---------- */
r.get('/orders', (req, res) => {
  const st = clean(req.query.status, 30), q = clean(req.query.q, 60), pay = clean(req.query.pay, 10);
  const VIEWS = { in_transit: ['shipped', 'out_for_delivery'], open: ['confirmed', 'packed', 'shipped', 'out_for_delivery'], problems: ['rto', 'returned', 'payment_failed'] };
  let sql = 'SELECT * FROM orders WHERE 1=1'; const a = [];
  if (VIEWS[st]) { sql += ` AND status IN (${VIEWS[st].map(() => '?').join(',')})`; a.push(...VIEWS[st]); }
  else if (st && st !== 'all') { sql += ' AND status=?'; a.push(st); }
  if (pay === 'cod') sql += " AND pay_method='cod'"; else if (pay === 'prepaid') sql += " AND pay_method<>'cod'";
  const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : null, to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : null;
  if (from && to) { sql += " AND date(created_at,'+330 minutes') BETWEEN ? AND ?"; a.push(from, to); }
  if (q) { sql += ' AND (id LIKE ? OR customer_name LIKE ? OR customer_phone LIKE ? OR city LIKE ? OR pincode LIKE ? OR awb LIKE ?)'; a.push(...Array(6).fill(`%${q}%`)); }
  sql += ' ORDER BY created_at DESC LIMIT 1000';
  res.json(db.prepare(sql).all(...a).map(o => ({ ...o, items: JSON.parse(o.items) })));
});
r.get('/orders-counts', (req, res) => {
  const rows = db.prepare('SELECT status, COUNT(*) n FROM orders GROUP BY status').all();
  res.json(Object.fromEntries(rows.map(x => [x.status, x.n])));
});
r.post('/orders/bulk', (req, res) => {
  const b = req.body || {};
  const ids = Array.isArray(b.ids) ? b.ids.map(x => clean(x, 20)).slice(0, 200) : [];
  if (!ids.length || !STATUSES.includes(b.status)) return res.status(400).json({ error: 'Choose orders and a status.' });
  let n = 0;
  db.transaction(() => ids.forEach(id => { if (setStatus(id, b.status, clean(b.note, 200))) n++; }))();
  res.json({ ok: true, updated: n });
});
function setStatus(id, status, note) {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if (!o || o.status === status) return false;
  db.prepare('UPDATE orders SET status=? WHERE id=?').run(status, o.id);
  S.addEvent(o.id, status, note || null);
  if (['cancelled', 'returned', 'rto'].includes(status)) S.restoreStock(o.id, ({ returned: 'Returned ', rto: 'RTO ', cancelled: 'Cancelled ' })[status] + o.id);
  if (o.pay_method === 'cod' && status === 'delivered') db.prepare("UPDATE orders SET payment_status='PAID' WHERE id=?").run(o.id);
  if (status === 'shipped') require('../mailer').queue(o.id, 'dispatch');
  return true;
}
r.get('/orders/:id', (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if (!o) return res.status(404).json({ error: 'Not found' });
  res.json({ ...o, items: JSON.parse(o.items), events: db.prepare('SELECT * FROM order_events WHERE order_id=? ORDER BY id').all(o.id), emails: require('../mailer').forOrder(o.id), emailReady: require('../mailer').configured(), tracking: require('../couriers').tracking(o), live: require('../delhivery').latest(o.id), liveReady: require('../delhivery').configured(), book: require('../dlvbook').preview(o), invoice: (() => { try { const I = require('../invoice'); return I.issued(o) ? I.numberFor(o) : null; } catch (e) { return null; } })() });
});
r.patch('/orders/:id', (req, res) => {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
  if (!o) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  const status = b.status && STATUSES.includes(b.status) ? b.status : o.status;
  const courier = b.courier !== undefined ? clean(b.courier, 40) : o.courier;
  const awb = b.awb !== undefined ? clean(b.awb, 40) : o.awb;
  const note = b.admin_note !== undefined ? clean(b.admin_note, 500) : o.admin_note;
  const turl = b.tracking_url !== undefined ? String(b.tracking_url || '').trim().slice(0, 400) : (o.tracking_url || '');
  if (turl && !require('../couriers').URL_RE.test(turl)) return res.status(400).json({ error: 'Tracking link must start with https://' });
  db.prepare('UPDATE orders SET courier=?, awb=?, admin_note=?, tracking_url=? WHERE id=?').run(courier || null, awb || null, note || null, turl || null, o.id);
  if (status !== o.status) setStatus(o.id, status, clean(b.event_note, 200));
  res.json({ ok: true });
});

/* ---------- products, prices & stock ---------- */
r.get('/products', (req, res) => res.json(S.catalog().list));
r.patch('/products/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM products WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Not found' });
  const b = req.body || {};
  const price = b.price !== undefined ? Math.round(Number(b.price)) : p.price;
  const mrp = b.mrp !== undefined ? Math.round(Number(b.mrp)) : p.mrp;
  const reorder = b.reorder_level !== undefined ? Math.round(Number(b.reorder_level)) : p.reorder_level;
  const active = b.active !== undefined ? (b.active ? 1 : 0) : p.active;
  const cost = b.cost !== undefined ? Math.max(0, Number(b.cost) || 0) : (p.cost || 0);
  if (!(price > 0 && price < 100000) || !(mrp >= 0 && mrp < 100000) || !(reorder >= 0)) return res.status(400).json({ error: 'Check the price / MRP / reorder values.' });
  if (!(cost < 100000)) return res.status(400).json({ error: 'Check the cost value.' });
  db.prepare("UPDATE products SET price=?, mrp=?, reorder_level=?, active=?, cost=?, updated_at=datetime('now') WHERE id=?").run(price, mrp, reorder, active, cost, p.id);
  res.json({ ok: true });
});
r.post('/products/new', (req, res, next) => { try { res.json(S.addProduct(req.body || {})); } catch (e) { next(e); } });
r.post('/products/:id/stock', (req, res) => {
  const p = db.prepare("SELECT * FROM products WHERE id=? AND kind='product'").get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Stock is kept on single products, not sets.' });
  const qty = Math.round(Number(req.body && req.body.qty));
  if (!Number.isInteger(qty) || qty === 0 || Math.abs(qty) > 100000) return res.status(400).json({ error: 'Enter a quantity like 50 or -3.' });
  const reason = clean(req.body.reason, 100) || (qty > 0 ? 'Stock received' : 'Adjustment');
  db.transaction(() => {
    db.prepare("UPDATE products SET stock=MAX(0, stock+?), updated_at=datetime('now') WHERE id=?").run(qty, p.id);
    db.prepare('INSERT INTO stock_moves (product_id,qty,reason) VALUES (?,?,?)').run(p.id, qty, reason);
  })();
  res.json({ ok: true, stock: db.prepare('SELECT stock FROM products WHERE id=?').get(p.id).stock });
});
r.get('/stock-moves', (req, res) => res.json(db.prepare('SELECT * FROM stock_moves ORDER BY id DESC LIMIT 200').all()));

/* ---------- coupons ---------- */
r.get('/coupons', (req, res) => res.json(db.prepare('SELECT * FROM coupons ORDER BY code').all()));
r.post('/coupons', (req, res) => {
  const b = req.body || {};
  const code = clean(b.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const pct = Number(b.percent);
  if (code.length < 3 || !(pct > 0 && pct <= 70)) return res.status(400).json({ error: 'Code (3+ letters/numbers) and a discount between 1 and 70%.' });
  db.prepare('INSERT INTO coupons (code,percent,active,expires_at,note) VALUES (?,?,?,?,?) ON CONFLICT(code) DO UPDATE SET percent=excluded.percent, active=excluded.active, expires_at=excluded.expires_at, note=excluded.note')
    .run(code, pct, b.active === false ? 0 : 1, b.expires_at ? clean(b.expires_at, 30) : null, clean(b.note, 60) || null);
  res.json({ ok: true });
});
r.delete('/coupons/:code', (req, res) => { db.prepare('DELETE FROM coupons WHERE code=?').run(req.params.code); res.json({ ok: true }); });

/* ---------- messages & subscribers ---------- */
r.get('/messages', (req, res) => res.json(db.prepare('SELECT * FROM messages ORDER BY id DESC LIMIT 500').all()));
r.patch('/messages/:id', (req, res) => { db.prepare('UPDATE messages SET handled=? WHERE id=?').run(req.body && req.body.handled ? 1 : 0, req.params.id); res.json({ ok: true }); });
r.get('/subscribers', (req, res) => res.json(db.prepare('SELECT * FROM subscribers ORDER BY at DESC').all()));

/* ---------- reports & analytics ---------- */
r.get('/reports/home', (req, res) => res.json({ ...RP.home(), reviewsPending: require('../reviews').pendingCount() }));
r.get('/reports/overview', (req, res) => res.json(RP.overview(req.query)));
r.get('/live', (req, res) => res.json(RP.live()));
r.get('/abandoned', (req, res) => res.json(RP.abandoned()));
r.delete('/abandoned/:id', (req, res) => res.json(RP.dismissDraft(Number(req.params.id) || 0)));
r.get('/reports/inventory', (req, res) => res.json(RP.inventory()));
r.get('/reports/customers', (req, res) => res.json(RP.customers()));
r.get('/reports/discounts', (req, res) => res.json(RP.discounts(req.query)));
r.get('/reports/delivery', (req, res) => res.json(RP.delivery(req.query)));
r.get('/reports/gst', (req, res) => res.json(RP.gst(req.query)));
r.get('/reports/profit', (req, res) => res.json(RP.profit(req.query)));
r.get('/reports/library', (req, res) => res.json(RP.LIB));
r.get('/reports/settings', (req, res) => res.json(RP.cfg()));
r.post('/reports/settings', (req, res) => res.json(RP.saveCfg(req.body || {})));
const csvCell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
r.get('/reports/run/:id.csv', (req, res) => {
  const t = RP.runReport(req.params.id, req.query);
  if (!t) return res.status(404).end();
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="rianya-${t.id}-${t.range.from}-to-${t.range.to}.csv"`);
  res.send('\ufeff' + [t.columns.map(c => csvCell(c.label)).join(','), ...t.rows.map(row => t.columns.map(c => csvCell(row[c.key])).join(','))].join('\n'));
});
r.get('/reports/run/:id', (req, res) => { const t = RP.runReport(req.params.id, req.query); if (!t) return res.status(404).json({ error: 'Report not found' }); res.json(t); });

/* ---------- expenses ---------- */
r.get('/expenses', (req, res) => { const R = RP.range(req.query); res.json({ range: R, categories: RP.EXP_CATS, list: RP.listExpenses(R.from, R.to), summary: RP.expenseSummary(R.from, R.to) }); });
r.post('/expenses', (req, res, next) => { try { res.json(RP.addExpense(req.body || {})); } catch (e) { next(e); } });
r.delete('/expenses/:id', (req, res) => { RP.delExpense(req.params.id); res.json({ ok: true }); });

/* ---------- daily report & WhatsApp ---------- */
r.get('/reports/daily', (req, res) => res.json(RP.daily(req.query.day)));
r.get('/whatsapp', (req, res) => res.json(WA.config()));
r.post('/whatsapp', (req, res, next) => { try { res.json(WA.save(req.body || {})); } catch (e) { next(e); } });
r.post('/whatsapp/send', async (req, res, next) => { try { res.json(await WA.sendReport(req.body && req.body.day)); } catch (e) { next(e); } });

/* ---------- CSV export ---------- */
r.get('/export/:what.csv', (req, res) => {
  const q = { orders: 'SELECT id,created_at,status,pay_method,payment_status,customer_name,customer_phone,customer_email,address,city,pincode,items,subtotal,discount,prepaid_discount,shipping,total,coupon,courier,awb FROM orders ORDER BY created_at DESC',
    subscribers: 'SELECT email,at,source FROM subscribers ORDER BY at DESC', messages: 'SELECT id,at,name,email,order_ref,message,handled FROM messages ORDER BY id DESC' }[req.params.what];
  if (!q) return res.status(404).end();
  const rows = db.prepare(q).all();
  const cols = rows.length ? Object.keys(rows[0]) : [];
  const cell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="rianya-${req.params.what}.csv"`);
  res.send('﻿' + [cols.join(','), ...rows.map(r => cols.map(c => cell(r[c])).join(','))].join('\n'));
});

/* ---------- website content (CMS) ---------- */
const CT = require('../content');
r.get('/content', (req, res) => res.json({ values: CT.overrides(), meta: CT.meta(), history: CT.history(), media: CT.mediaList() }));
r.put('/content', (req, res) => {
  const n = CT.save((req.body || {}).values, req.admin.email);
  res.json({ ok: true, changed: n, values: CT.overrides(), meta: CT.meta(), history: CT.history() });
});
r.post('/content/undo/:id', (req, res) => {
  CT.undo(Number(req.params.id) || 0, req.admin.email);
  res.json({ ok: true, values: CT.overrides(), meta: CT.meta(), history: CT.history() });
});
r.post('/content/upload', (req, res) => res.json({ src: CT.upload((req.body || {}).data), media: CT.mediaList() }));

/* ---------- Meta ads ---------- */
r.get('/meta', (req, res) => res.json(require('../meta').status()));
r.post('/meta/test', async (req, res, next) => { try { res.json(await require('../meta').test((req.body || {}).testCode)); } catch (e) { next(e); } });
/* ---------- GST invoice PDF ---------- */
r.get('/orders/:id/invoice', async (req, res, next) => {
  try {
    const INV = require('../invoice'); const o = require('../db').db.prepare('SELECT * FROM orders WHERE id=?').get(req.params.id);
    if (!o) return res.status(404).json({ error: 'Order not found.' });
    if (!INV.issued(o)) return res.status(400).json({ error: 'Invoice is made once the order is confirmed (COD) or paid (online).' });
    const buf = await INV.pdf(o);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${INV.fileName(INV.numberFor(o))}"`, 'Cache-Control': 'no-store' }).send(buf);
  } catch (e) { next(e); }
});
/* ---------- customer reviews ---------- */
const RVW = require('../reviews');
r.get('/reviews', (req, res) => res.json(RVW.adminList()));
r.patch('/reviews/:id', (req, res, next) => { try { res.json(RVW.adminUpdate(Number(req.params.id) || 0, req.body || {})); } catch (e) { next(e); } });
r.delete('/reviews/:id', (req, res) => { RVW.adminDelete(Number(req.params.id) || 0); res.json({ ok: true }); });
/* ---------- customer website accounts ---------- */
const ACCT = require('../accounts');
r.get('/accounts', (req, res) => res.json(ACCT.adminList()));
r.post('/accounts/:id/reset', (req, res) => res.json(ACCT.adminReset(Number(req.params.id) || 0)));
r.delete('/accounts/:id', (req, res) => { ACCT.adminDelete(Number(req.params.id) || 0); res.json({ ok: true }); });

/* ---------- customer emails & couriers ---------- */
const MAIL = require('../mailer');
r.get('/couriers', (req, res) => res.json(require('../couriers').LIST.map(c => c.id)));
r.get('/emails', (req, res) => res.json(MAIL.status()));
r.post('/emails/test', async (req, res, next) => { try { await MAIL.sendTest((req.body || {}).to); res.json({ ok: true, ...MAIL.status() }); } catch (e) { next(e); } });
r.post('/orders/:id/email', async (req, res) => {
  const kind = (req.body || {}).kind;
  const r2 = await MAIL.sendOrderEmail(req.params.id, kind === 'dispatch' ? 'dispatch' : 'confirmation', true);
  if (!r2.ok) return res.status(400).json({ error: r2.reason });
  res.json({ ok: true, emails: MAIL.forOrder(req.params.id) });
});

/* ---------- Delhivery live tracking ---------- */
const DLV = require('../delhivery');
r.get('/courier', (req, res) => res.json({ ...DLV.adminStatus(), book: require('../dlvbook').status() }));
const BK = require('../dlvbook');
const wrap = fn => async (req, res, next) => { try { res.json(await fn(req)); } catch (e) { next(e); } };
r.post('/courier/settings', wrap(req => ({ ok: true, cfg: BK.saveCfg(req.body || {}) })));
r.post('/courier/pickup', wrap(req => BK.pickup(req.body || {})));
r.get('/courier/pincode/:pin', wrap(req => BK.pincode(req.params.pin)));
r.post('/orders/:id/book', wrap(req => BK.book(req.params.id)));
r.post('/orders/:id/cancel-booking', wrap(req => BK.cancel(req.params.id)));
r.get('/orders/:id/label', wrap(req => BK.labelLink(req.params.id)));
r.post('/courier/test', async (req, res) => { const x = await DLV.test(); if (!x.ok) return res.status(400).json({ error: x.reason }); res.json({ ok: true }); });
r.post('/courier/sync', async (req, res, next) => { try { const x = await DLV.sync(); if (!x.ok) return res.status(400).json({ error: x.reason }); res.json({ ...x, ...DLV.adminStatus() }); } catch (e) { next(e); } });
r.post('/orders/:id/courier-sync', async (req, res, next) => { try { const x = await DLV.sync([req.params.id]); if (!x.ok) return res.status(400).json({ error: x.reason }); res.json({ ...x, track: DLV.latest(req.params.id) }); } catch (e) { next(e); } });

module.exports = r;
module.exports.setStatus = setStatus;
