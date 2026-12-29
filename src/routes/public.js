'use strict';
const express = require('express');
const crypto = require('crypto');
const { sql } = require('../db');
const S = require('../store');
const CF = require('../cashfree');

const r = express.Router();
const clean = (v, max) => String(v == null ? '' : v).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, max);
const PHONE = /^[6-9]\d{9}$/, PIN = /^[1-9]\d{5}$/, EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const normPhone = p => String(p || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');

/* Not a shopper: Vercel opens every new version on its own *.vercel.app address to take a screenshot,
   and crawlers or testing tools name themselves in the user agent. (CUBOT is a phone brand, not a bot.) */
const BOT_UA = /(?<!cu)bot|crawl|spider|slurp|headless|screenshot|lighthouse|pagespeed|pingdom|uptime|puppeteer|playwright|selenium|phantomjs|facebookexternalhit|python|curl|wget|axios|node-fetch|okhttp/i;
const notShopper = req => { const ua = String(req.headers['user-agent'] || ''); return !ua || BOT_UA.test(ua) || /\.vercel\.app(:\d+)?$/i.test(String(req.headers.host || '')); };

/* anonymous storefront events */
r.post('/t', async (req, res) => {
  try {
    if (notShopper(req)) return res.status(204).end();
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '';
    const hc = req.headers['cf-ipcountry'] || req.headers['x-vercel-ip-country'] || req.headers['x-country-code'] || '';
    /* Vercel adds the visitor's approximate city to every request (URL-encoded, e.g. New%20Delhi) */
    let city = ''; try { city = decodeURIComponent(req.headers['x-vercel-ip-city'] || ''); } catch (e) { }
    const ev = Object.assign({}, req.body, { ip, hc: String(hc).toUpperCase().slice(0, 2), city: clean(city, 60) });
    require('../background').later(() => require('../reports').logEvent(ev), 'Visitor event');
  } catch (e) { }
  res.status(204).end();
});

/* catalogue */
r.get('/config', (req, res) => {
  const c = S.CFG();
  res.json({ cashfreeMode: CF.mode(), paymentMock: CF.isMock(), paymentReady: CF.configured(), codEnabled: c.codEnabled, freeShippingAbove: c.freeAbove, prepaidShipping: c.prepaidShip, codFee: c.codFee, prepaidDiscountPercent: c.prepaidPct });
});
r.get('/products', async (req, res, next) => {
  try {
    const { list } = await S.catalog();
    res.json(list.map(p => ({ id: p.id, kind: p.kind, name: p.name, price: p.price, mrp: p.mrp, size: p.size, items: p.items, available: p.active ? p.available : 0, active: p.active })));
  } catch (e) { next(e); }
});
r.get('/coupons/:code', async (req, res, next) => {
  try {
    const c = await S.coupon(req.params.code);
    if (!c) return res.status(404).json({ error: 'That code isn\'t valid.' });
    res.json({ code: c.code, percent: c.percent });
  } catch (e) { next(e); }
});
r.post('/quote', async (req, res, next) => {
  try { const q = await S.quote(req.body.items, req.body.coupon, req.body.pay); res.json({ ...q, units: undefined }); } catch (e) { next(e); }
});

/* place order */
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
    if (pay !== 'cod' && !CF.configured()) throw S.httpErr(503, 'Online payment is not set up yet. Please choose Cash on Delivery.');

    const q = await S.quote(b.items, b.coupon, pay);
    const id = await S.nextOrderId();
    const cfOrderId = pay === 'cod' ? null : `${id}_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
    await sql`INSERT INTO orders (id,status,pay_method,payment_status,customer_name,customer_phone,customer_email,address,city,pincode,items,subtotal,discount,prepaid_discount,shipping,total,coupon,cf_order_id)
      VALUES (${id},${pay === 'cod' ? 'confirmed' : 'pending_payment'},${pay},${pay === 'cod' ? 'COD' : 'PENDING'},
      ${cust.name},${cust.phone},${cust.email || null},${cust.address},${cust.city},${cust.pincode},
      ${JSON.stringify(q.lines.map(l => ({ id: l.id, name: l.name, q: l.q, price: l.price })))},
      ${q.subtotal},${q.discount},${q.prepaid_discount},${q.shipping},${q.total},${q.coupon},${cfOrderId})`;
    await S.addEvent(id, pay === 'cod' ? 'confirmed' : 'pending_payment', pay === 'cod' ? 'Cash on Delivery order placed' : 'Waiting for online payment');
    await sql`UPDATE orders SET state=${require('../reports').stateOf(cust.pincode)} WHERE id=${id}`;
    try { await require('../accounts').linkOrder(req, id, cust); } catch (e) { }
    await require('../meta').saveContext(id, req);
    try { await sql`UPDATE draft_checkouts SET status='converted' WHERE phone=${cust.phone} AND status='open'`; } catch (e) { }
    if (pay === 'cod') {
      require('../mailer').queue(id, 'confirmation');
      require('../mailer').queueAdminAlert(id);
      require('../meta').queuePurchase(id);
      await S.deductStock(id);
      require('../background').later(() => require('../dlvbook').autoBook(id), 'Delhivery auto booking');
      return res.json({ orderId: id, total: q.total, status: 'confirmed', pay: 'cod' });
    }
    try {
      const cf = await CF.createOrder({ cfOrderId, amount: q.total, customer: cust, orderRef: id });
      res.json({ orderId: id, total: q.total, status: 'pending_payment', pay, paymentSessionId: cf.payment_session_id, cashfreeMode: CF.mode(), mock: !!cf.mock });
    } catch (e) {
      await sql`UPDATE orders SET status='payment_failed', payment_status='ERROR' WHERE id=${id}`;
      await S.addEvent(id, 'payment_failed', 'Could not start Cashfree payment');
      throw S.httpErr(502, 'Could not start the payment. Please try again in a moment.');
    }
  } catch (e) { next(e); }
});

async function markPaid(o, paymentId, note) {
  if (o.payment_status === 'PAID') return;
  /* The Cashfree webhook and the thank-you page can both arrive at the same moment: only the first one continues */
  const won = await sql`UPDATE orders SET status='confirmed', payment_status='PAID', cf_payment_id=COALESCE(${paymentId || null},cf_payment_id) WHERE id=${o.id} AND payment_status<>'PAID' RETURNING id`;
  if (!won.length) return;
  await S.addEvent(o.id, 'confirmed', note || 'Payment received');
  await S.deductStock(o.id);
  require('../mailer').queue(o.id, 'confirmation');
  require('../mailer').queueAdminAlert(o.id);
  require('../meta').queuePurchase(o.id);
  require('../background').later(() => require('../dlvbook').autoBook(o.id), 'Delhivery auto booking');
}
async function markFailed(o, status, note) {
  if (o.payment_status === 'PAID') return;
  await sql`UPDATE orders SET status='payment_failed', payment_status=${status} WHERE id=${o.id}`;
  await S.addEvent(o.id, 'payment_failed', note || 'Payment not completed');
}

r.get('/orders/:id/status', async (req, res, next) => {
  try {
    const rows = await sql`SELECT * FROM orders WHERE id=${clean(req.params.id, 20).toUpperCase()}`;
    const o = rows[0]; if (!o) throw S.httpErr(404, 'Order not found.');
    if (o.pay_method !== 'cod' && o.payment_status !== 'PAID' && o.cf_order_id) {
      const cf = await CF.getOrder(o.cf_order_id);
      if (cf.order_status === 'PAID') await markPaid(o, null, 'Payment verified');
      else if (['EXPIRED', 'TERMINATED'].includes(cf.order_status)) await markFailed(o, cf.order_status);
    }
    const fresh = (await sql`SELECT * FROM orders WHERE id=${o.id}`)[0];
    res.json(await publicOrder(fresh));
  } catch (e) { next(e); }
});

r.post('/orders/:id/retry', async (req, res, next) => {
  try {
    const rows = await sql`SELECT * FROM orders WHERE id=${clean(req.params.id, 20).toUpperCase()}`;
    const o = rows[0];
    if (!o || o.pay_method === 'cod' || o.payment_status === 'PAID') throw S.httpErr(400, 'This order cannot be paid again.');
    if (normPhone(req.body && req.body.phone) !== o.customer_phone) throw S.httpErr(403, 'Mobile number does not match this order.');
    const cfOrderId = `${o.id}_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
    const cf = await CF.createOrder({ cfOrderId, amount: o.total, customer: { name: o.customer_name, phone: o.customer_phone, email: o.customer_email }, orderRef: o.id });
    await sql`UPDATE orders SET cf_order_id=${cfOrderId}, status='pending_payment', payment_status='PENDING' WHERE id=${o.id}`;
    res.json({ orderId: o.id, paymentSessionId: cf.payment_session_id, cashfreeMode: CF.mode(), mock: !!cf.mock });
  } catch (e) { next(e); }
});

r.post('/payments/webhook', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  const raw = req.body instanceof Buffer ? req.body.toString('utf8') : '';
  if (!CF.verifyWebhook(raw, req.headers['x-webhook-timestamp'], req.headers['x-webhook-signature'])) return res.status(401).send('bad signature');
  let body; try { body = JSON.parse(raw); } catch { return res.status(400).send('bad json'); }
  const idem = req.headers['x-idempotency-key'] || crypto.createHash('sha256').update(raw).digest('hex');
  try { await sql`INSERT INTO webhook_log (idempotency_key,type,body) VALUES (${String(idem)},${body.type || ''},${raw.slice(0, 20000)})`; }
  catch { return res.status(200).send('duplicate'); }
  const cfOrderId = body.data && body.data.order && body.data.order.order_id;
  const pmt = (body.data && body.data.payment) || {};
  if (cfOrderId) {
    const rows = await sql`SELECT * FROM orders WHERE cf_order_id=${cfOrderId}`;
    const o = rows[0];
    if (o) {
      if (pmt.payment_status === 'SUCCESS' && Math.abs(Number(body.data.order.order_amount) - o.total) < 1) await markPaid(o, String(pmt.cf_payment_id || ''), 'Payment received (Cashfree ' + (pmt.payment_group || 'online') + ')');
      else if (['FAILED', 'USER_DROPPED', 'CANCELLED'].includes(pmt.payment_status)) await markFailed(o, pmt.payment_status, 'Payment ' + pmt.payment_status.toLowerCase().replace('_', ' '));
    }
  }
  res.status(200).send('ok');
});

r.post('/checkout-draft', async (req, res) => {
  try {
    const b = req.body || {};
    const sid = clean(b.sid, 40), phone = normPhone(b.phone), email = clean(b.email, 80);
    if (!sid || (!/^\d{10}$/.test(phone) && !email)) return res.status(204).end();
    const items = JSON.stringify(Array.isArray(b.items) ? b.items.slice(0, 20).map(i => ({ id: clean(i.id, 40), q: Math.max(1, Math.min(99, parseInt(i.q) || 1)) })) : []);
    await sql`INSERT INTO draft_checkouts (sid,name,phone,email,address,city,pincode,items,total,status,updated_at)
      VALUES (${sid},${clean(b.name, 60)},${phone},${email},${clean(b.address, 160)},${clean(b.city, 60)},${clean(b.pincode, 10)},${items},${Math.round(Number(b.total) || 0)},'open',(NOW() AT TIME ZONE 'UTC')::TEXT)
      ON CONFLICT (sid) DO UPDATE SET name=EXCLUDED.name, phone=EXCLUDED.phone, email=EXCLUDED.email, address=EXCLUDED.address, city=EXCLUDED.city, pincode=EXCLUDED.pincode, items=EXCLUDED.items, total=EXCLUDED.total,
        status=CASE WHEN draft_checkouts.status='converted' THEN 'converted' ELSE 'open' END, updated_at=EXCLUDED.updated_at`;
  } catch (e) { }
  res.status(204).end();
});

r.post('/track', async (req, res, next) => {
  try {
    const id = clean(req.body.orderId, 20).toUpperCase().replace(/^#/, '');
    const rows = await sql`SELECT * FROM orders WHERE id=${id}`;
    let o = rows[0];
    if (!o || normPhone(req.body.phone).slice(-4) !== o.customer_phone.slice(-4)) throw S.httpErr(404, 'We couldn\'t find that order.');
    const DLV = require('../delhivery');
    await DLV.fresh(o);
    const fresh = (await sql`SELECT * FROM orders WHERE id=${id}`)[0];
    res.json({ ...await publicOrder(fresh), live: await DLV.latest(fresh.id) });
  } catch (e) { next(e); }
});

async function publicOrder(o) {
  const ev = await sql`SELECT at,status,note FROM order_events WHERE order_id=${o.id} ORDER BY id`;
  return { id: o.id, createdAt: o.created_at, status: o.status, paymentStatus: o.payment_status, pay: o.pay_method, items: JSON.parse(o.items), subtotal: o.subtotal, discount: o.discount, prepaidDiscount: o.prepaid_discount, shipping: o.shipping, total: o.total, courier: o.courier, awb: o.awb, tracking: require('../couriers').tracking(o), city: o.city, name: o.customer_name.split(' ')[0], events: ev };
}

r.post('/contact', async (req, res, next) => {
  try {
    const b = req.body || {};
    const m = { name: clean(b.name, 60), email: clean(b.email, 120), order: clean(b.order, 20), message: clean(b.message, 2000) };
    if (m.name.length < 2 || !EMAIL.test(m.email) || m.message.length < 5) throw S.httpErr(400, 'Please fill your name, a valid email and a message.');
    await sql`INSERT INTO messages (name,email,order_ref,message) VALUES (${m.name},${m.email},${m.order || null},${m.message})`;
    res.json({ ok: true });
  } catch (e) { next(e); }
});

r.post('/subscribe', async (req, res, next) => {
  try {
    const email = clean(req.body && req.body.email, 120).toLowerCase();
    if (!EMAIL.test(email)) throw S.httpErr(400, 'Enter a valid email address.');
    await sql`INSERT INTO subscribers (email,source) VALUES (${email},${clean(req.body.source, 30) || 'website'}) ON CONFLICT (email) DO NOTHING`;
    res.json({ ok: true });
  } catch (e) { next(e); }
});

const ACC = require('../accounts');
const needAcc = async (req, res) => { const a = await ACC.current(req); if (!a) { res.status(401).json({ error: 'Please log in.' }); return null; } return a; };
r.post('/account/register', async (req, res, next) => { try { const a = await ACC.register(req.body || {}); ACC.setCookie(req, res, a); res.json({ account: ACC.pub(a), orders: [] }); } catch (e) { next(e); } });
r.post('/account/login', async (req, res, next) => { try { const a = await ACC.login(req.body || {}); ACC.setCookie(req, res, a); res.json({ account: ACC.pub(a), orders: await ACC.orders(a) }); } catch (e) { next(e); } });
r.post('/account/logout', (req, res) => { ACC.clearCookie(res); res.json({ ok: true }); });
r.get('/account/invoice/:id', async (req, res, next) => {
  try {
    const a = await needAcc(req, res); if (!a) return;
    const INV = require('../invoice');
    const rows = await sql`SELECT * FROM orders WHERE id=${String(req.params.id)} AND account_id=${a.id}`;
    const o = rows[0];
    if (!o || !INV.issued(o)) return res.status(404).json({ error: 'Invoice not available.' });
    const buf = await INV.pdf(o);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${INV.fileName(await INV.numberFor(o))}"`, 'Cache-Control': 'no-store' }).send(buf);
  } catch (e) { next(e); }
});
r.get('/account/me', async (req, res) => { res.set('Cache-Control', 'no-store'); const a = await needAcc(req, res); if (a) res.json({ account: ACC.pub(a), orders: await ACC.orders(a) }); });
r.post('/account/profile', async (req, res, next) => { try { const a = await needAcc(req, res); if (!a) return; await ACC.update(a, req.body || {}); const b = await ACC.current(req); res.json({ account: ACC.pub(b), orders: await ACC.orders(b) }); } catch (e) { next(e); } });
r.post('/account/password', async (req, res, next) => { try { const a = await needAcc(req, res); if (!a) return; const b = await ACC.changePassword(a, req.body || {}); ACC.setCookie(req, res, b); res.json({ ok: true }); } catch (e) { next(e); } });
r.post('/account/claim', async (req, res, next) => { try { const a = await needAcc(req, res); if (!a) return; await ACC.claim(a, (req.body || {}).orderId); res.json({ account: ACC.pub(a), orders: await ACC.orders(a) }); } catch (e) { next(e); } });

const RV = require('../reviews');
r.get('/reviews', async (req, res, next) => { try { res.set('Cache-Control', 'no-store'); res.json(await RV.approved()); } catch (e) { next(e); } });
r.post('/reviews/lookup', async (req, res, next) => { try { res.json(await RV.lookup(req.body.orderId, req.body.phone)); } catch (e) { next(e); } });
r.post('/reviews', async (req, res, next) => { try { res.json(await RV.submit(req.body || {})); } catch (e) { next(e); } });
r.get('/content', async (req, res, next) => { try { res.set('Cache-Control', 'no-store'); res.json(await require('../content').overrides()); } catch (e) { next(e); } });

module.exports = r;
