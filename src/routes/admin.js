'use strict';
const express = require('express');
const { sql } = require('../db');
const S = require('../store');
const A = require('../auth');
const RP = require('../reports');
const WA = require('../whatsapp');

const r = express.Router();
const STATUSES = ['pending_payment', 'payment_failed', 'confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned', 'rto'];
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);

r.post('/login', async (req, res) => {
  const { email, password } = req.body || {};
  const u = await A.login(email, password);
  if (!u) return res.status(401).json({ error: 'Wrong email or password.' });
  A.setSession(res, u.email, u.role, req.secure || req.headers['x-forwarded-proto'] === 'https');
  res.json({ ok: true, role: u.role });
});
r.post('/logout', (req, res) => { A.clearSession(res); res.json({ ok: true }); });

r.use(A.requireAdmin);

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
  return res.status(403).json({ error: 'You don\'t have access to this section.' });
});

r.get('/me', (req, res) => res.json({ email: req.admin.email, role: req.admin.role }));

r.get('/team', A.requireOwner, async (req, res, next) => { try { res.json(await A.listStaff()); } catch (e) { next(e); } });
r.post('/team', A.requireOwner, async (req, res, next) => { try { res.json(await A.addStaff((req.body || {}).email, (req.body || {}).name, (req.body || {}).password, (req.body || {}).role)); } catch (e) { next(e); } });
r.patch('/team/:id', A.requireOwner, async (req, res, next) => { try { res.json(await A.updateStaff(Number(req.params.id) || 0, req.body || {})); } catch (e) { next(e); } });
r.delete('/team/:id', A.requireOwner, async (req, res, next) => { try { res.json(await A.deleteStaff(Number(req.params.id) || 0)); } catch (e) { next(e); } });
r.post('/password', async (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters.' });
  if (!await A.changePassword(oldPassword, newPassword)) return res.status(400).json({ error: 'Current password is wrong.' });
  res.json({ ok: true });
});

r.get('/summary', async (req, res, next) => {
  try {
    const paid = "status NOT IN ('pending_payment','payment_failed','cancelled')";
    const today = (await sql.query(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE ${paid} AND (created_at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date = (NOW() AT TIME ZONE 'Asia/Kolkata')::date`))[0];
    const d30 = (await sql.query(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE ${paid} AND created_at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '30 days')::TEXT`))[0];
    const all = (await sql.query(`SELECT COUNT(*) n, COALESCE(SUM(total),0) s FROM orders WHERE ${paid}`))[0];
    const toShip = parseInt((await sql`SELECT COUNT(*) n FROM orders WHERE status IN ('confirmed','packed')`)[0].n);
    const daily = await sql.query(`SELECT (created_at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date::TEXT d, COUNT(*) n, SUM(total) s FROM orders WHERE ${paid} AND created_at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '30 days')::TEXT GROUP BY d ORDER BY d`);
    const { list } = await S.catalog();
    const low = list.filter(p => p.kind === 'product' && p.stock <= p.reorder_level).map(p => ({ id: p.id, name: p.name, stock: p.stock, reorder: p.reorder_level }));
    const unread = parseInt((await sql`SELECT COUNT(*) n FROM messages WHERE handled=0`)[0].n);
    res.json({ today, d30, all, toShip, daily, low, unread, reviewsPending: await require('../reviews').pendingCount(), subscribers: parseInt((await sql`SELECT COUNT(*) n FROM subscribers`)[0].n) });
  } catch (e) { next(e); }
});

r.get('/orders', async (req, res, next) => {
  try {
    const st = clean(req.query.status, 30), q = clean(req.query.q, 60), pay = clean(req.query.pay, 10);
    const VIEWS = { in_transit: ['shipped', 'out_for_delivery'], open: ['confirmed', 'packed', 'shipped', 'out_for_delivery'], problems: ['rto', 'returned', 'payment_failed'] };
    let rows;
    if (q) {
      rows = await sql`SELECT * FROM orders WHERE (id ILIKE ${'%' + q + '%'} OR customer_name ILIKE ${'%' + q + '%'} OR customer_phone ILIKE ${'%' + q + '%'} OR city ILIKE ${'%' + q + '%'} OR pincode ILIKE ${'%' + q + '%'} OR awb ILIKE ${'%' + q + '%'}) ORDER BY created_at DESC LIMIT 1000`;
    } else if (VIEWS[st]) {
      rows = await sql`SELECT * FROM orders WHERE status = ANY(${VIEWS[st]}) ORDER BY created_at DESC LIMIT 1000`;
    } else if (st && st !== 'all') {
      rows = await sql`SELECT * FROM orders WHERE status=${st} ORDER BY created_at DESC LIMIT 1000`;
    } else {
      rows = await sql`SELECT * FROM orders ORDER BY created_at DESC LIMIT 1000`;
    }
    if (pay === 'cod') rows = rows.filter(o => o.pay_method === 'cod');
    else if (pay === 'prepaid') rows = rows.filter(o => o.pay_method !== 'cod');
    res.json(rows.map(o => ({ ...o, items: JSON.parse(o.items) })));
  } catch (e) { next(e); }
});

r.get('/orders-counts', async (req, res, next) => {
  try {
    const rows = await sql`SELECT status, COUNT(*) n FROM orders GROUP BY status`;
    res.json(Object.fromEntries(rows.map(x => [x.status, parseInt(x.n)])));
  } catch (e) { next(e); }
});

r.post('/orders/bulk', async (req, res, next) => {
  try {
    const b = req.body || {};
    const ids = Array.isArray(b.ids) ? b.ids.map(x => clean(x, 20)).slice(0, 200) : [];
    if (!ids.length || !STATUSES.includes(b.status)) return res.status(400).json({ error: 'Choose orders and a status.' });
    let n = 0;
    for (const id of ids) { if (await setStatus(id, b.status, clean(b.note, 200))) n++; }
    res.json({ ok: true, updated: n });
  } catch (e) { next(e); }
});

async function setStatus(id, status, note) {
  const rows = await sql`SELECT * FROM orders WHERE id=${id}`;
  const o = rows[0];
  if (!o || o.status === status) return false;
  await sql`UPDATE orders SET status=${status} WHERE id=${id}`;
  await S.addEvent(o.id, status, note || null);
  if (['cancelled', 'returned', 'rto'].includes(status)) await S.restoreStock(o.id, ({ returned: 'Returned ', rto: 'RTO ', cancelled: 'Cancelled ' })[status] + o.id);
  if (o.pay_method === 'cod' && status === 'delivered') await sql`UPDATE orders SET payment_status='PAID' WHERE id=${id}`;
  if (status === 'shipped') require('../mailer').queue(o.id, 'dispatch');
  return true;
}

r.get('/orders/:id', async (req, res, next) => {
  try {
    const rows = await sql`SELECT * FROM orders WHERE id=${req.params.id}`;
    const o = rows[0]; if (!o) return res.status(404).json({ error: 'Not found' });
    const events = await sql`SELECT * FROM order_events WHERE order_id=${o.id} ORDER BY id`;
    res.json({ ...o, items: JSON.parse(o.items), events, emails: await require('../mailer').forOrder(o.id), emailReady: require('../mailer').configured(), tracking: require('../couriers').tracking(o), live: await require('../delhivery').latest(o.id), liveReady: require('../delhivery').configured(), book: await require('../dlvbook').preview(o), invoice: await (async () => { try { const I = require('../invoice'); return I.issued(o) ? await I.numberFor(o) : null; } catch (e) { return null; } })() });
  } catch (e) { next(e); }
});

r.patch('/orders/:id', async (req, res, next) => {
  try {
    const rows = await sql`SELECT * FROM orders WHERE id=${req.params.id}`;
    const o = rows[0]; if (!o) return res.status(404).json({ error: 'Not found' });
    const b = req.body || {};
    const status = b.status && STATUSES.includes(b.status) ? b.status : o.status;
    const courier = b.courier !== undefined ? clean(b.courier, 40) : o.courier;
    const awb = b.awb !== undefined ? clean(b.awb, 40) : o.awb;
    const note = b.admin_note !== undefined ? clean(b.admin_note, 500) : o.admin_note;
    const turl = b.tracking_url !== undefined ? String(b.tracking_url || '').trim().slice(0, 400) : (o.tracking_url || '');
    if (turl && !require('../couriers').URL_RE.test(turl)) return res.status(400).json({ error: 'Tracking link must start with https://' });
    await sql`UPDATE orders SET courier=${courier || null}, awb=${awb || null}, admin_note=${note || null}, tracking_url=${turl || null} WHERE id=${o.id}`;
    if (status !== o.status) await setStatus(o.id, status, clean(b.event_note, 200));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.get('/products', async (req, res, next) => { try { res.json((await S.catalog()).list); } catch (e) { next(e); } });
r.patch('/products/:id', async (req, res, next) => {
  try {
    const rows = await sql`SELECT * FROM products WHERE id=${req.params.id}`;
    const p = rows[0]; if (!p) return res.status(404).json({ error: 'Not found' });
    const b = req.body || {};
    const price = b.price !== undefined ? Math.round(Number(b.price)) : p.price;
    const mrp = b.mrp !== undefined ? Math.round(Number(b.mrp)) : p.mrp;
    const reorder = b.reorder_level !== undefined ? Math.round(Number(b.reorder_level)) : p.reorder_level;
    const active = b.active !== undefined ? (b.active ? 1 : 0) : p.active;
    const cost = b.cost !== undefined ? Math.max(0, Number(b.cost) || 0) : (p.cost || 0);
    if (!(price > 0 && price < 100000) || !(mrp >= 0 && mrp < 100000) || !(reorder >= 0)) return res.status(400).json({ error: 'Check the price / MRP / reorder values.' });
    await sql`UPDATE products SET price=${price}, mrp=${mrp}, reorder_level=${reorder}, active=${active}, cost=${cost}, updated_at=(NOW() AT TIME ZONE 'UTC')::TEXT WHERE id=${p.id}`;
    res.json({ ok: true });
  } catch (e) { next(e); }
});
r.post('/products/new', async (req, res, next) => { try { res.json(await S.addProduct(req.body || {})); } catch (e) { next(e); } });
r.post('/products/:id/stock', async (req, res, next) => {
  try {
    const rows = await sql`SELECT * FROM products WHERE id=${req.params.id} AND kind='product'`;
    const p = rows[0]; if (!p) return res.status(404).json({ error: 'Stock is kept on single products, not sets.' });
    const qty = Math.round(Number(req.body && req.body.qty));
    if (!Number.isInteger(qty) || qty === 0 || Math.abs(qty) > 100000) return res.status(400).json({ error: 'Enter a quantity like 50 or -3.' });
    const reason = clean(req.body.reason, 100) || (qty > 0 ? 'Stock received' : 'Adjustment');
    await sql`UPDATE products SET stock=GREATEST(0, stock+${qty}), updated_at=(NOW() AT TIME ZONE 'UTC')::TEXT WHERE id=${p.id}`;
    await sql`INSERT INTO stock_moves (product_id,qty,reason) VALUES (${p.id},${qty},${reason})`;
    const updated = (await sql`SELECT stock FROM products WHERE id=${p.id}`)[0];
    res.json({ ok: true, stock: updated.stock });
  } catch (e) { next(e); }
});
r.get('/stock-moves', async (req, res, next) => { try { res.json(await sql`SELECT * FROM stock_moves ORDER BY id DESC LIMIT 200`); } catch (e) { next(e); } });

r.get('/coupons', async (req, res, next) => { try { res.json(await sql`SELECT * FROM coupons ORDER BY code`); } catch (e) { next(e); } });
r.post('/coupons', async (req, res, next) => {
  try {
    const b = req.body || {};
    const code = clean(b.code, 20).toUpperCase().replace(/[^A-Z0-9]/g, '');
    const pct = Number(b.percent);
    if (code.length < 3 || !(pct > 0 && pct <= 70)) return res.status(400).json({ error: 'Code (3+ letters/numbers) and a discount between 1 and 70%.' });
    await sql`INSERT INTO coupons (code,percent,active,expires_at,note) VALUES (${code},${pct},${b.active === false ? 0 : 1},${b.expires_at ? clean(b.expires_at, 30) : null},${clean(b.note, 60) || null})
      ON CONFLICT (code) DO UPDATE SET percent=EXCLUDED.percent, active=EXCLUDED.active, expires_at=EXCLUDED.expires_at, note=EXCLUDED.note`;
    res.json({ ok: true });
  } catch (e) { next(e); }
});
r.delete('/coupons/:code', async (req, res, next) => { try { await sql`DELETE FROM coupons WHERE code=${req.params.code}`; res.json({ ok: true }); } catch (e) { next(e); } });

r.get('/messages', async (req, res, next) => { try { res.json(await sql`SELECT * FROM messages ORDER BY id DESC LIMIT 500`); } catch (e) { next(e); } });
r.patch('/messages/:id', async (req, res, next) => { try { await sql`UPDATE messages SET handled=${req.body && req.body.handled ? 1 : 0} WHERE id=${req.params.id}`; res.json({ ok: true }); } catch (e) { next(e); } });
r.get('/subscribers', async (req, res, next) => { try { res.json(await sql`SELECT * FROM subscribers ORDER BY at DESC`); } catch (e) { next(e); } });

r.get('/reports/home', async (req, res, next) => { try { res.json({ ...await RP.home(), reviewsPending: await require('../reviews').pendingCount() }); } catch (e) { next(e); } });
r.get('/reports/overview', async (req, res, next) => { try { res.json(await RP.overview(req.query)); } catch (e) { next(e); } });
r.get('/live', async (req, res, next) => { try { res.json(await RP.live()); } catch (e) { next(e); } });
r.get('/abandoned', async (req, res, next) => { try { res.json(await RP.abandoned()); } catch (e) { next(e); } });
r.delete('/abandoned/:id', async (req, res, next) => { try { res.json(await RP.dismissDraft(Number(req.params.id) || 0)); } catch (e) { next(e); } });
r.get('/reports/inventory', async (req, res, next) => { try { res.json(await RP.inventory()); } catch (e) { next(e); } });
r.get('/reports/customers', async (req, res, next) => { try { res.json(await RP.customers()); } catch (e) { next(e); } });
r.get('/reports/discounts', async (req, res, next) => { try { res.json(await RP.discounts(req.query)); } catch (e) { next(e); } });
r.get('/reports/delivery', async (req, res, next) => { try { res.json(await RP.delivery(req.query)); } catch (e) { next(e); } });
r.get('/reports/gst', async (req, res, next) => { try { res.json(await RP.gst(req.query)); } catch (e) { next(e); } });
r.get('/reports/profit', async (req, res, next) => { try { res.json(await RP.profit(req.query)); } catch (e) { next(e); } });
r.get('/reports/library', (req, res) => res.json(RP.LIB));
r.get('/reports/settings', async (req, res, next) => { try { res.json(await RP.cfg()); } catch (e) { next(e); } });
r.post('/reports/settings', async (req, res, next) => { try { res.json(await RP.saveCfg(req.body || {})); } catch (e) { next(e); } });
r.get('/reports/run/:id', async (req, res, next) => { if (/\.csv$/.test(req.params.id)) return next(); try { const t = await RP.runReport(req.params.id, req.query); if (!t) return res.status(404).json({ error: 'Report not found' }); res.json(t); } catch (e) { next(e); } });
r.get('/reports/run/:id.csv', async (req, res, next) => {
  try {
    const t = await RP.runReport(req.params.id, req.query); if (!t) return res.status(404).end();
    const cell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rianya-${t.id}-${t.range.from}-to-${t.range.to}.csv"`);
    res.send('\ufeff' + [t.columns.map(c => cell(c.label)).join(','), ...t.rows.map(row => t.columns.map(c => cell(row[c.key])).join(','))].join('\n'));
  } catch (e) { next(e); }
});

r.get('/expenses', async (req, res, next) => { try { const R = RP.range(req.query); res.json({ range: R, categories: RP.EXP_CATS, list: await RP.listExpenses(R.from, R.to), summary: await RP.expenseSummary(R.from, R.to) }); } catch (e) { next(e); } });
r.post('/expenses', async (req, res, next) => { try { res.json(await RP.addExpense(req.body || {})); } catch (e) { next(e); } });
r.delete('/expenses/:id', async (req, res, next) => { try { await RP.delExpense(req.params.id); res.json({ ok: true }); } catch (e) { next(e); } });

r.get('/reports/daily', async (req, res, next) => { try { res.json(await RP.daily(req.query.day)); } catch (e) { next(e); } });
r.get('/whatsapp', async (req, res, next) => { try { res.json(await WA.config()); } catch (e) { next(e); } });
r.post('/whatsapp', async (req, res, next) => { try { res.json(await WA.save(req.body || {})); } catch (e) { next(e); } });
r.post('/whatsapp/send', async (req, res, next) => { try { res.json(await WA.sendReport(req.body && req.body.day)); } catch (e) { next(e); } });

r.get('/export/:what.csv', async (req, res, next) => {
  try {
    let rows;
    if (req.params.what === 'orders') rows = await sql`SELECT id,created_at,status,pay_method,payment_status,customer_name,customer_phone,customer_email,address,city,pincode,items,subtotal,discount,prepaid_discount,shipping,total,coupon,courier,awb FROM orders ORDER BY created_at DESC`;
    else if (req.params.what === 'subscribers') rows = await sql`SELECT email,at,source FROM subscribers ORDER BY at DESC`;
    else if (req.params.what === 'messages') rows = await sql`SELECT id,at,name,email,order_ref,message,handled FROM messages ORDER BY id DESC`;
    else return res.status(404).end();
    const cols = rows.length ? Object.keys(rows[0]) : [];
    const cell = v => { let s = v == null ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="rianya-${req.params.what}.csv"`);
    res.send('\ufeff' + [cols.join(','), ...rows.map(row => cols.map(c => cell(row[c])).join(','))].join('\n'));
  } catch (e) { next(e); }
});

const CT = require('../content');
r.get('/content', async (req, res, next) => { try { res.json({ values: await CT.overrides(), meta: await CT.meta(), history: await CT.history(), media: CT.mediaList() }); } catch (e) { next(e); } });
r.put('/content', async (req, res, next) => { try { const n = await CT.save((req.body || {}).values, req.admin.email); res.json({ ok: true, changed: n, values: await CT.overrides(), meta: await CT.meta(), history: await CT.history() }); } catch (e) { next(e); } });
r.post('/content/undo/:id', async (req, res, next) => { try { await CT.undo(Number(req.params.id) || 0, req.admin.email); res.json({ ok: true, values: await CT.overrides(), meta: await CT.meta(), history: await CT.history() }); } catch (e) { next(e); } });
r.post('/content/upload', (req, res) => res.json({ src: CT.upload((req.body || {}).data), media: CT.mediaList() }));

r.get('/meta', async (req, res, next) => { try { res.json(await require('../meta').status()); } catch (e) { next(e); } });
r.post('/meta/test', async (req, res, next) => { try { res.json(await require('../meta').test((req.body || {}).testCode)); } catch (e) { next(e); } });

r.get('/orders/:id/invoice', async (req, res, next) => {
  try {
    const INV = require('../invoice');
    const rows = await sql`SELECT * FROM orders WHERE id=${req.params.id}`;
    const o = rows[0]; if (!o) return res.status(404).json({ error: 'Order not found.' });
    if (!INV.issued(o)) return res.status(400).json({ error: 'Invoice not ready yet.' });
    const buf = await INV.pdf(o);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${INV.fileName(await INV.numberFor(o))}"`, 'Cache-Control': 'no-store' }).send(buf);
  } catch (e) { next(e); }
});

const RVW = require('../reviews');
r.get('/reviews', async (req, res, next) => { try { res.json(await RVW.adminList()); } catch (e) { next(e); } });
r.patch('/reviews/:id', async (req, res, next) => { try { res.json(await RVW.adminUpdate(Number(req.params.id) || 0, req.body || {})); } catch (e) { next(e); } });
r.delete('/reviews/:id', async (req, res, next) => { try { await RVW.adminDelete(Number(req.params.id) || 0); res.json({ ok: true }); } catch (e) { next(e); } });

const ACCT = require('../accounts');
r.get('/accounts', async (req, res, next) => { try { res.json(await ACCT.adminList()); } catch (e) { next(e); } });
r.post('/accounts/:id/reset', async (req, res, next) => { try { res.json(await ACCT.adminReset(Number(req.params.id) || 0)); } catch (e) { next(e); } });
r.delete('/accounts/:id', async (req, res, next) => { try { await ACCT.adminDelete(Number(req.params.id) || 0); res.json({ ok: true }); } catch (e) { next(e); } });

const MAIL = require('../mailer');
r.get('/couriers', (req, res) => res.json(require('../couriers').LIST.map(c => c.id)));
r.get('/emails', async (req, res, next) => { try { res.json(await MAIL.status()); } catch (e) { next(e); } });
r.post('/emails/test', async (req, res, next) => { try { await MAIL.sendTest((req.body || {}).to); res.json({ ok: true, ...await MAIL.status() }); } catch (e) { next(e); } });
r.post('/orders/:id/email', async (req, res, next) => {
  try {
    const kind = (req.body || {}).kind;
    const r2 = await MAIL.sendOrderEmail(req.params.id, kind === 'dispatch' ? 'dispatch' : 'confirmation', true);
    if (!r2.ok) return res.status(400).json({ error: r2.reason });
    res.json({ ok: true, emails: await MAIL.forOrder(req.params.id) });
  } catch (e) { next(e); }
});

const DLV = require('../delhivery');
r.get('/courier', async (req, res, next) => { try { res.json({ ...await DLV.adminStatus(), book: await require('../dlvbook').status() }); } catch (e) { next(e); } });
const BK = require('../dlvbook');
const wrap = fn => async (req, res, next) => { try { res.json(await fn(req)); } catch (e) { next(e); } };
r.post('/courier/settings', wrap(async req => ({ ok: true, cfg: await BK.saveCfg(req.body || {}) })));
r.post('/courier/pickup', wrap(req => BK.pickup(req.body || {})));
r.get('/courier/pincode/:pin', wrap(req => BK.pincode(req.params.pin)));
r.post('/orders/:id/book', wrap(req => BK.book(req.params.id, false, req.body)));
r.post('/orders/:id/box', wrap(req => BK.updateBox(req.params.id, req.body)));
r.post('/orders/:id/cancel-booking', wrap(req => BK.cancel(req.params.id)));
r.get('/orders/:id/label', wrap(req => BK.labelLink(req.params.id)));
r.post('/courier/test', async (req, res) => { const x = await DLV.test(); if (!x.ok) return res.status(400).json({ error: x.reason }); res.json({ ok: true }); });
r.post('/courier/sync', async (req, res, next) => { try { const x = await DLV.sync(); if (!x.ok) return res.status(400).json({ error: x.reason }); res.json({ ...x, ...await DLV.adminStatus() }); } catch (e) { next(e); } });
r.post('/orders/:id/courier-sync', async (req, res, next) => { try { const x = await DLV.sync([req.params.id]); if (!x.ok) return res.status(400).json({ error: x.reason }); res.json({ ...x, track: await DLV.latest(req.params.id) }); } catch (e) { next(e); } });

module.exports = r;
module.exports.setStatus = setStatus;
