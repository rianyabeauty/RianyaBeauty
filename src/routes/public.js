'use strict';
const express = require('express');
const crypto = require('crypto');
const { db } = require('../db');
const S = require('../store');
const CF = require('../cashfree');

const r = express.Router();
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
const PHONE = /^[6-9]\d{9}$/, PIN = /^[1-9]\d{5}$/, EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const normPhone = p => String(p || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');

/* ---------- anonymous storefront events (funnel & traffic) ---------- */
r.post('/t', (req, res) => {
  try {
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
    const hc = req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || req.headers['x-country-code'] || '';
    require('../reports').logEvent(Object.assign({}, req.body, { ip, hc: String(hc).toUpperCase().slice(0, 2) }));
  } catch (e) { }
  res.status(204).end();
});

/* ---------- catalogue ---------- */
r.get('/config', (req, res) => {
  const c = S.CFG();
  res.json({ cashfreeMode: CF.mode(), paymentMock: CF.isMock(), paymentReady: CF.configured(), codEnabled: c.codEnabled, freeShippingAbove: c.freeAbove, prepaidShipping: c.prepaidShip, codFee: c.codFee, prepaidDiscountPercent: c.prepaidPct });
});
r.get('/products', (req, res) => {
  const { list } = S.catalog();
  res.json(list.map(p => ({ id: p.id, kind: p.kind, name: p.name, price: p.price, mrp: p.mrp, size: p.size, items: p.items, available: p.active ? p.available : 0, active: p.active })));
});
r.get('/coupons/:code', (req, res) => {
  const c = S.coupon(req.params.code);
  if (!c) return res.status(404).json({ error: 'That code isn’t valid.' });
  res.json({ code: c.code, percent: c.percent });
});
r.post('/quote', (req, res, next) => {
  try { const q = S.quote(req.body.items, req.body.coupon, req.body.pay); res.json({ ...q, units: undefined }); } catch (e) { next(e); }
});

/* ---------- place order ---------- */
r.post('/orders', async (req, res, next) => {
  try {
    const b = req.body || {};
    const pay = ['upi', 'card', 'nb', 'cod'].includes(b.pay) ? b.pay : 'upi';
    const cust = {
      name: clean(b.customer && b.customer.name, 60),
      phone: normPhone(b.customer && b.customer.phone),
      email: clean(b.customer && b.customer.email, 120),
      address: clean(b.customer && b.customer.address, 200),
      city: clean(b.customer && b.customer.city, 50),
      pincode: clean(b.customer && b.customer.pincode, 6)
    };
    if (cust.name.length < 2) throw S.httpErr(400, 'Enter your full name.');
    if (!PHONE.test(cust.phone)) throw S.httpErr(400, 'Enter a valid 10-digit Indian mobile number.');
    if (cust.email && !EMAIL.test(cust.email)) throw S.httpErr(400, 'Enter a valid email address.');
    if (cust.address.length < 5) throw S.httpErr(400, 'Enter your full delivery address.');
    if (cust.city.length < 2) throw S.httpErr(400, 'Enter your city.');
    if (!PIN.test(cust.pincode)) throw S.httpErr(400, 'Enter a valid 6-digit pincode.');
    if (pay === 'cod' && !S.CFG().codEnabled) throw S.httpErr(400, 'Cash on Delivery is not available right now.');
    if (pay !== 'cod' && !CF.configured()) throw S.httpErr(503, 'Online payment is not set up yet. Please choose Cash on Delivery or try again later.');

    const q = S.quote(b.items, b.coupon, pay);
    const id = S.nextOrderId();
    const cfOrderId = pay === 'cod' ? null : `${id}_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
    db.prepare(`INSERT INTO orders (id,status,pay_method,payment_status,customer_name,customer_phone,customer_email,address,city,pincode,items,subtotal,discount,prepaid_discount,shipping,total,coupon,cf_order_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, pay === 'cod' ? 'confirmed' : 'pending_payment', pay, pay === 'cod' ? 'COD' : 'PENDING',
      cust.name, cust.phone, cust.email || null, cust.address, cust.city, cust.pincode, JSON.stringify(q.lines.map(l => ({ id: l.id, name: l.name, q: l.q, price: l.price }))),
      q.subtotal, q.discount, q.prepaid_discount, q.shipping, q.total, q.coupon, cfOrderId);
    S.addEvent(id, pay === 'cod' ? 'confirmed' : 'pending_payment', pay === 'cod' ? 'Cash on Delivery order placed' : 'Waiting for online payment');
    db.prepare('UPDATE orders SET state=? WHERE id=?').run(require('../reports').stateOf(cust.pincode), id);
    try { require('../accounts').linkOrder(req, id, cust); } catch (e) { console.error('account link', e.message); }
    require('../meta').saveContext(id, req);
    try { db.prepare("UPDATE draft_checkouts SET status='converted' WHERE phone=? AND status='open'").run(cust.phone); } catch (e) { }
    if (pay === 'cod') { require('../mailer').queue(id, 'confirmation'); require('../mailer').queueAdminAlert(id); require('../meta').queuePurchase(id); }

    if (pay === 'cod') {
      S.deductStock(id);
      return res.json({ orderId: id, total: q.total, status: 'confirmed', pay: 'cod' });
    }
    try {
      const cf = await CF.createOrder({ cfOrderId, amount: q.total, customer: cust, orderRef: id });
      res.json({ orderId: id, total: q.total, status: 'pending_payment', pay, paymentSessionId: cf.payment_session_id, cashfreeMode: CF.mode(), mock: !!cf.mock });
    } catch (e) {
      db.prepare("UPDATE orders SET status='payment_failed', payment_status='ERROR' WHERE id=?").run(id);
      S.addEvent(id, 'payment_failed', 'Could not start Cashfree payment');
      console.error('[cashfree]', e.message, e.cf || '');
      throw S.httpErr(502, 'Could not start the payment. Please try again in a moment.');
    }
  } catch (e) { next(e); }
});

/* Mark paid (shared by verify + webhook) */
function markPaid(o, paymentId, note) {
  if (o.payment_status === 'PAID') return;
  db.prepare("UPDATE orders SET status='confirmed', payment_status='PAID', cf_payment_id=COALESCE(?,cf_payment_id) WHERE id=?").run(paymentId || null, o.id);
  S.addEvent(o.id, 'confirmed', note || 'Payment received');
  S.deductStock(o.id);
  require('../mailer').queue(o.id, 'confirmation');
  require('../mailer').queueAdminAlert(o.id);
  require('../meta').queuePurchase(o.id);
}
function markFailed(o, status, note) {
  if (o.payment_status === 'PAID') return;
  db.prepare("UPDATE orders SET status='payment_failed', payment_status=? WHERE id=?").run(status, o.id);
  S.addEvent(o.id, 'payment_failed', note || 'Payment not completed');
}

/* ---------- after Cashfree redirects back: check payment ---------- */
r.get('/orders/:id/status', async (req, res, next) => {
  try {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(clean(req.params.id, 20).toUpperCase());
    if (!o) throw S.httpErr(404, 'Order not found.');
    if (o.pay_method !== 'cod' && o.payment_status !== 'PAID' && o.cf_order_id) {
      const cf = await CF.getOrder(o.cf_order_id);
      if (cf.order_status === 'PAID') markPaid(o, null, 'Payment verified');
      else if (['EXPIRED', 'TERMINATED'].includes(cf.order_status)) markFailed(o, cf.order_status);
    }
    const f = db.prepare('SELECT * FROM orders WHERE id=?').get(o.id);
    res.json(publicOrder(f));
  } catch (e) { next(e); }
});

/* Retry payment for an unpaid order */
r.post('/orders/:id/retry', async (req, res, next) => {
  try {
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(clean(req.params.id, 20).toUpperCase());
    if (!o || o.pay_method === 'cod' || o.payment_status === 'PAID') throw S.httpErr(400, 'This order cannot be paid again.');
    if (normPhone(req.body && req.body.phone) !== o.customer_phone) throw S.httpErr(403, 'Mobile number does not match this order.');
    const cfOrderId = `${o.id}_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
    const cf = await CF.createOrder({ cfOrderId, amount: o.total, customer: { name: o.customer_name, phone: o.customer_phone, email: o.customer_email }, orderRef: o.id });
    db.prepare("UPDATE orders SET cf_order_id=?, status='pending_payment', payment_status='PENDING' WHERE id=?").run(cfOrderId, o.id);
    res.json({ orderId: o.id, paymentSessionId: cf.payment_session_id, cashfreeMode: CF.mode(), mock: !!cf.mock });
  } catch (e) { next(e); }
});

/* ---------- Cashfree webhook (raw body needed for signature) ---------- */
r.post('/payments/webhook', express.raw({ type: '*/*', limit: '1mb' }), (req, res) => {
  const raw = req.body instanceof Buffer ? req.body.toString('utf8') : '';
  if (!CF.verifyWebhook(raw, req.headers['x-webhook-timestamp'], req.headers['x-webhook-signature'])) {
    console.warn('[webhook] bad signature');
    return res.status(401).send('bad signature');
  }
  let body; try { body = JSON.parse(raw); } catch { return res.status(400).send('bad json'); }
  const idem = req.headers['x-idempotency-key'] || crypto.createHash('sha256').update(raw).digest('hex');
  try { db.prepare('INSERT INTO webhook_log (idempotency_key,type,body) VALUES (?,?,?)').run(String(idem), body.type || '', raw.slice(0, 20000)); }
  catch { return res.status(200).send('duplicate'); }
  const cfOrderId = body.data && body.data.order && body.data.order.order_id;
  const pmt = (body.data && body.data.payment) || {};
  const o = cfOrderId && db.prepare('SELECT * FROM orders WHERE cf_order_id=?').get(cfOrderId);
  if (o) {
    if (pmt.payment_status === 'SUCCESS' && Math.abs(Number(body.data.order.order_amount) - o.total) < 1) markPaid(o, String(pmt.cf_payment_id || ''), 'Payment received (Cashfree ' + (pmt.payment_group || 'online') + ')');
    else if (['FAILED', 'USER_DROPPED', 'CANCELLED'].includes(pmt.payment_status)) markFailed(o, pmt.payment_status, 'Payment ' + pmt.payment_status.toLowerCase().replace('_', ' '));
  }
  res.status(200).send('ok');
});

/* ---------- tracking (needs order no. + mobile, so strangers cannot look up orders) ---------- */
/* abandoned checkout: save contact details as the customer fills the checkout form */
r.post('/checkout-draft', (req, res) => {
  try {
    const b = req.body || {};
    const sid = clean(b.sid, 40);
    const phone = normPhone(b.phone);
    const email = clean(b.email, 80);
    if (!sid || (!/^\d{10}$/.test(phone) && !email)) return res.status(204).end();
    const items = JSON.stringify(Array.isArray(b.items) ? b.items.slice(0, 20).map(i => ({ id: clean(i.id, 40), q: Math.max(1, Math.min(99, parseInt(i.q) || 1)) })) : []);
    db.prepare(`INSERT INTO draft_checkouts (sid,name,phone,email,address,city,pincode,items,total,status,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?, 'open', CURRENT_TIMESTAMP)
      ON CONFLICT(sid) DO UPDATE SET name=excluded.name, phone=excluded.phone, email=excluded.email, address=excluded.address, city=excluded.city, pincode=excluded.pincode, items=excluded.items, total=excluded.total,
        status=CASE WHEN draft_checkouts.status='converted' THEN 'converted' ELSE 'open' END, updated_at=CURRENT_TIMESTAMP`)
      .run(sid, clean(b.name, 60), phone, email, clean(b.address, 160), clean(b.city, 60), clean(b.pincode, 10), items, Math.round(Number(b.total) || 0));
  } catch (e) { }
  res.status(204).end();
});

r.post('/track', async (req, res, next) => {
  try {
    const id = clean(req.body.orderId, 20).toUpperCase().replace(/^#/, '');
    let o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
    if (!o || normPhone(req.body.phone).slice(-4) !== o.customer_phone.slice(-4)) throw S.httpErr(404, 'We couldn’t find that order. Check the order number and mobile number.');
    const DLV = require('../delhivery');
    await DLV.fresh(o);
    o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
    res.json({ ...publicOrder(o), live: DLV.latest(o.id) });
  } catch (e) { next(e); }
});

function publicOrder(o) {
  const ev = db.prepare('SELECT at,status,note FROM order_events WHERE order_id=? ORDER BY id').all(o.id);
  return { id: o.id, createdAt: o.created_at, status: o.status, paymentStatus: o.payment_status, pay: o.pay_method, items: JSON.parse(o.items), subtotal: o.subtotal, discount: o.discount, prepaidDiscount: o.prepaid_discount, shipping: o.shipping, total: o.total, courier: o.courier, awb: o.awb, tracking: require('../couriers').tracking(o), city: o.city, name: o.customer_name.split(' ')[0], events: ev };
}

/* ---------- contact + newsletter ---------- */
r.post('/contact', (req, res, next) => {
  try {
    const b = req.body || {};
    const m = { name: clean(b.name, 60), email: clean(b.email, 120), order: clean(b.order, 20), message: clean(b.message, 2000) };
    if (m.name.length < 2 || !EMAIL.test(m.email) || m.message.length < 5) throw S.httpErr(400, 'Please fill your name, a valid email and a message.');
    db.prepare('INSERT INTO messages (name,email,order_ref,message) VALUES (?,?,?,?)').run(m.name, m.email, m.order || null, m.message);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
r.post('/subscribe', (req, res, next) => {
  try {
    const email = clean(req.body && req.body.email, 120).toLowerCase();
    if (!EMAIL.test(email)) throw S.httpErr(400, 'Enter a valid email address.');
    db.prepare('INSERT OR IGNORE INTO subscribers (email,source) VALUES (?,?)').run(email, clean(req.body.source, 30) || 'website');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* website content saved from the admin */
/* ---------- customer accounts (mobile + password) ---------- */
const ACC = require('../accounts');
const needAcc = (req, res) => { const a = ACC.current(req); if (!a) { res.status(401).json({ error: 'Please log in.' }); return null; } return a; };
r.post('/account/register', (req, res, next) => { try { const a = ACC.register(req.body || {}); ACC.setCookie(req, res, a); res.json({ account: ACC.pub(a), orders: [] }); } catch (e) { next(e); } });
r.post('/account/login', (req, res, next) => { try { const a = ACC.login(req.body || {}); ACC.setCookie(req, res, a); res.json({ account: ACC.pub(a), orders: ACC.orders(a) }); } catch (e) { next(e); } });
r.post('/account/logout', (req, res) => { ACC.clearCookie(res); res.json({ ok: true }); });
/* customer downloads the GST invoice for one of their own orders */
r.get('/account/invoice/:id', async (req, res, next) => {
  try {
    const a = needAcc(req, res); if (!a) return;
    const { db } = require('../db'), INV = require('../invoice');
    const o = db.prepare('SELECT * FROM orders WHERE id=? AND account_id=?').get(String(req.params.id), a.id);
    if (!o || !INV.issued(o)) return res.status(404).json({ error: 'Invoice not available for this order.' });
    const buf = await INV.pdf(o);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${INV.fileName(INV.numberFor(o))}"`, 'Cache-Control': 'no-store' }).send(buf);
  } catch (e) { next(e); }
});
r.get('/account/me', (req, res) => { res.set('Cache-Control', 'no-store'); const a = needAcc(req, res); if (a) res.json({ account: ACC.pub(a), orders: ACC.orders(a) }); });
r.post('/account/profile', (req, res, next) => { try { const a = needAcc(req, res); if (!a) return; ACC.update(a, req.body || {}); const b = ACC.current(req); res.json({ account: ACC.pub(b), orders: ACC.orders(b) }); } catch (e) { next(e); } });
r.post('/account/password', (req, res, next) => { try { const a = needAcc(req, res); if (!a) return; const b = ACC.changePassword(a, req.body || {}); ACC.setCookie(req, res, b); res.json({ ok: true }); } catch (e) { next(e); } });
r.post('/account/claim', (req, res, next) => { try { const a = needAcc(req, res); if (!a) return; ACC.claim(a, (req.body || {}).orderId); res.json({ account: ACC.pub(a), orders: ACC.orders(a) }); } catch (e) { next(e); } });

/* ---------- customer reviews ---------- */
const RV = require('../reviews');
r.get('/reviews', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(RV.approved()); });
r.post('/reviews/lookup', (req, res, next) => { try { res.json(RV.lookup(req.body.orderId, req.body.phone)); } catch (e) { next(e); } });
r.post('/reviews', (req, res, next) => { try { res.json(RV.submit(req.body || {})); } catch (e) { next(e); } });
r.get('/content', (req, res) => { res.set('Cache-Control', 'no-store'); res.json(require('../content').overrides()); });

module.exports = r;
