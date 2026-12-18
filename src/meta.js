'use strict';
/* Meta (Facebook & Instagram) ads:
   - Conversions API: the server tells Meta about every confirmed order ("Purchase"), with the same
     event ID the browser pixel uses, so Meta counts each sale once even when the pixel is blocked.
   - Product catalog feed for Meta Commerce Manager (catalog / Advantage+ ads).
   Pixel ID is set in admin (Website content); the Conversions API token only in Hostinger (META_CAPI_TOKEN). */
const crypto = require('crypto');
const { db } = require('./db');

db.exec(`CREATE TABLE IF NOT EXISTS meta_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  order_id TEXT, event TEXT NOT NULL, ok INTEGER NOT NULL, info TEXT
)`);
try { db.exec('ALTER TABLE orders ADD COLUMN meta_ctx TEXT'); } catch (e) { }

const SITE = () => String(process.env.FRONTEND_URL || 'https://rianya.in').replace(/\/$/, '');
const API_V = 'v21.0';
function ct(k) { try { const C = require('./content'), o = C.overrides(); return o[k] != null && o[k] !== '' ? o[k] : (C.SCHEMA.fields[k] || {}).d; } catch (e) { return ''; } }
const pixelId = () => { const v = String(ct('meta.pixel') || '').replace(/\D/g, ''); return /^\d{10,20}$/.test(v) ? v : ''; };
const token = () => String(process.env.META_CAPI_TOKEN || '').trim();
const ready = () => !!(pixelId() && token());
const h = v => { v = String(v == null ? '' : v).trim().toLowerCase(); return v ? crypto.createHash('sha256').update(v).digest('hex') : undefined; };
const log = (order, event, ok, info) => { try { db.prepare('INSERT INTO meta_events (order_id,event,ok,info) VALUES (?,?,?,?)').run(order || null, event, ok ? 1 : 0, String(info || '').slice(0, 400)); } catch (e) { } };

/* remember the browser details Meta uses for matching (taken when the order is placed) */
function cookie(req, name) { const m = String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)')); return m ? decodeURIComponent(m[1]) : ''; }
function saveContext(orderId, req) {
  try {
    const ctx = { ip: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim(), ua: String(req.headers['user-agent'] || '').slice(0, 400), fbp: cookie(req, '_fbp'), fbc: cookie(req, '_fbc'), url: String(req.headers.referer || '').slice(0, 300) };
    db.prepare('UPDATE orders SET meta_ctx=? WHERE id=?').run(JSON.stringify(ctx), orderId);
  } catch (e) { }
}

async function send(events, testCode) {
  const body = { data: events, access_token: token() };
  if (testCode || process.env.META_TEST_CODE) body.test_event_code = testCode || process.env.META_TEST_CODE;
  const r = await fetch(`${(process.env.META_GRAPH_BASE || 'https://graph.facebook.com').replace(/\/$/, '')}/${API_V}/${pixelId()}/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d.error && (d.error.error_user_msg || d.error.message)) || 'Meta replied ' + r.status);
  return d;
}

function purchaseEvent(o) {
  let ctx = {}; try { ctx = JSON.parse(o.meta_ctx || '{}'); } catch (e) { }
  const items = JSON.parse(o.items || '[]');
  const [fn, ...rest] = String(o.customer_name || '').trim().split(/\s+/);
  const phone = String(o.customer_phone || '').replace(/\D/g, '').slice(-10);
  return {
    event_name: 'Purchase', event_time: Math.floor(Date.now() / 1000), event_id: 'purchase_' + o.id, action_source: 'website',
    event_source_url: ctx.url || SITE() + '/',
    user_data: {
      em: o.customer_email ? [h(o.customer_email)] : undefined, ph: phone ? [h('91' + phone)] : undefined,
      fn: fn ? [h(fn)] : undefined, ln: rest.length ? [h(rest.join(' '))] : undefined,
      ct: o.city ? [h(String(o.city).replace(/[^a-z]/gi, ''))] : undefined, zp: o.pincode ? [h(o.pincode)] : undefined, country: [h('in')],
      external_id: phone ? [h(phone)] : undefined,
      client_ip_address: ctx.ip || undefined, client_user_agent: ctx.ua || undefined, fbp: ctx.fbp || undefined, fbc: ctx.fbc || undefined
    },
    custom_data: { currency: 'INR', value: Math.round(Number(o.total) * 100) / 100, order_id: o.id, content_type: 'product', content_ids: items.map(i => i.id), contents: items.map(i => ({ id: i.id, quantity: Number(i.q) || 1, item_price: Number(i.price) || 0 })), num_items: items.reduce((t, i) => t + (Number(i.q) || 1), 0) }
  };
}

/* called when an order is confirmed (COD placed, or online payment received); never throws */
async function purchase(orderId) {
  try {
    if (!ready()) return;
    if (db.prepare("SELECT 1 FROM meta_events WHERE order_id=? AND event='Purchase' AND ok=1").get(orderId)) return;
    const o = db.prepare('SELECT * FROM orders WHERE id=?').get(orderId); if (!o) return;
    const d = await send([purchaseEvent(o)]);
    log(o.id, 'Purchase', true, 'Received by Meta' + (d.events_received ? ` (${d.events_received})` : ''));
  } catch (e) { log(orderId, 'Purchase', false, e.message); }
}
const queuePurchase = id => setImmediate(() => { purchase(id).catch(() => { }); });

/* admin: send one test event that shows in Events Manager → Test events */
async function test(testCode) {
  if (!pixelId()) throw Object.assign(new Error('Add your Meta Pixel ID first (Website content → Meta ads).'), { status: 400 });
  if (!token()) throw Object.assign(new Error('Add META_CAPI_TOKEN in Hostinger → Environment variables first.'), { status: 400 });
  const ev = { event_name: 'PageView', event_time: Math.floor(Date.now() / 1000), event_id: 'test_' + Date.now(), action_source: 'website', event_source_url: SITE() + '/', user_data: { country: [h('in')], client_user_agent: 'RIANYA server test' } };
  try { const d = await send([ev], String(testCode || '').trim() || undefined); log(null, 'Test', true, 'Received by Meta' + (d.events_received ? ` (${d.events_received})` : '')); return { ok: true }; }
  catch (e) { log(null, 'Test', false, e.message); throw Object.assign(new Error('Meta: ' + e.message), { status: 400 }); }
}

function status() {
  return { pixel: pixelId(), token: !!token(), testMode: !!process.env.META_TEST_CODE, dv: !!String(ct('meta.dv') || '').trim(), feed: SITE() + '/meta-catalog.csv',
    log: db.prepare('SELECT * FROM meta_events ORDER BY id DESC LIMIT 20').all(),
    sent30: db.prepare("SELECT COUNT(*) n FROM meta_events WHERE ok=1 AND event='Purchase' AND at >= datetime('now','-30 days')").get().n };
}

/* product catalog feed (CSV) for Meta Commerce Manager */
function catalogCSV() {
  const S = require('./store'), SEO = require('./seo');
  const routes = SEO.routeMap(), list = S.catalog().list.filter(p => p.active !== false);
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""').replace(/\s+/g, ' ').trim() + '"';
  const rows = [['id', 'title', 'description', 'availability', 'condition', 'price', 'sale_price', 'link', 'image_link', 'brand', 'google_product_category', 'item_group_id'].join(',')];
  list.forEach(p => {
    const r = routes.find(x => x.product === p.id || x.set === p.id); if (!r) return;
    const m = SEO.meta(r);
    const mrp = Number(p.mrp) > Number(p.price) ? Number(p.mrp) : Number(p.price);
    const nm = /^rianya\b/i.test(p.name) ? p.name : 'RIANYA ' + p.name;
    rows.push([q(p.id), q(nm + (p.size ? ' ' + p.size : '')), q(m.desc || p.name), q(p.available > 0 ? 'in stock' : 'out of stock'), q('new'),
      q(mrp.toFixed(2) + ' INR'), q(mrp > Number(p.price) ? Number(p.price).toFixed(2) + ' INR' : ''), q(SITE() + r.p), q(m.image), q('RIANYA'), q('Health & Beauty > Personal Care > Cosmetics > Skin Care'), q(p.kind === 'set' ? 'sets' : 'essentials')].join(','));
  });
  return rows.join('\n') + '\n';
}

module.exports = { pixelId, ready, saveContext, queuePurchase, purchase, test, status, catalogCSV };
