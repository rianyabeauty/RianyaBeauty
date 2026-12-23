'use strict';
const crypto = require('crypto');
const { sql } = require('./db');

const SITE = () => String(process.env.FRONTEND_URL || 'https://rianya.in').replace(/\/$/, '');
const API_V = 'v26.0';

async function ct(k) {
  try { const C = require('./content'); const o = await C.overrides(); return o[k] != null && o[k] !== '' ? o[k] : (C.SCHEMA.fields[k] || {}).d; } catch (e) { return ''; }
}
const pixelId = async () => { const v = String(await ct('meta.pixel') || '').replace(/\D/g, ''); return /^\d{10,20}$/.test(v) ? v : ''; };
const token = () => String(process.env.META_CAPI_TOKEN || '').trim();
const ready = async () => !!(await pixelId() && token());
const h = v => { v = String(v == null ? '' : v).trim().toLowerCase(); return v ? crypto.createHash('sha256').update(v).digest('hex') : undefined; };
const log = async (order, event, ok, info) => {
  try { await sql`INSERT INTO meta_events (order_id,event,ok,info) VALUES (${order || null},${event},${ok ? 1 : 0},${String(info || '').slice(0, 400)})`; } catch (e) { }
};

function cookie(req, name) { const m = String(req.headers.cookie || '').match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)')); return m ? decodeURIComponent(m[1]) : ''; }
async function saveContext(orderId, req) {
  try {
    const ctx = { ip: String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim(), ua: String(req.headers['user-agent'] || '').slice(0, 400), fbp: cookie(req, '_fbp'), fbc: cookie(req, '_fbc'), url: String(req.headers.referer || '').slice(0, 300) };
    await sql`UPDATE orders SET meta_ctx=${JSON.stringify(ctx)} WHERE id=${orderId}`;
  } catch (e) { }
}

async function send(events, testCode) {
  const pid = await pixelId();
  const body = { data: events, access_token: token() };
  if (testCode || process.env.META_TEST_CODE) body.test_event_code = testCode || process.env.META_TEST_CODE;
  const r = await fetch(`${(process.env.META_GRAPH_BASE || 'https://graph.facebook.com').replace(/\/$/, '')}/${API_V}/${pid}/events`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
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

async function purchase(orderId) {
  try {
    if (!await ready()) return;
    const existing = await sql`SELECT 1 FROM meta_events WHERE order_id=${orderId} AND event='Purchase' AND ok=1`;
    if (existing.length) return;
    const rows = await sql`SELECT * FROM orders WHERE id=${orderId}`;
    const o = rows[0]; if (!o) return;
    const d = await send([purchaseEvent(o)]);
    await log(o.id, 'Purchase', true, 'Received by Meta' + (d.events_received ? ` (${d.events_received})` : ''));
  } catch (e) { await log(orderId, 'Purchase', false, e.message); }
}
const queuePurchase = id => require('./background').later(() => purchase(id), 'Meta purchase event');

async function test(testCode) {
  const pid = await pixelId();
  if (!pid) throw Object.assign(new Error('Add your Meta Pixel ID first (Website content → Meta ads).'), { status: 400 });
  if (!token()) throw Object.assign(new Error('Add META_CAPI_TOKEN in environment variables first.'), { status: 400 });
  const ev = { event_name: 'PageView', event_time: Math.floor(Date.now() / 1000), event_id: 'test_' + Date.now(), action_source: 'website', event_source_url: SITE() + '/', user_data: { em: [h('servertest@rianya.in')], country: [h('in')], client_user_agent: 'RIANYA server test' } };
  try { const d = await send([ev], String(testCode || '').trim() || undefined); await log(null, 'Test', true, 'Received by Meta' + (d.events_received ? ` (${d.events_received})` : '')); return { ok: true }; }
  catch (e) { await log(null, 'Test', false, e.message); throw Object.assign(new Error('Meta: ' + e.message), { status: 400 }); }
}

async function status() {
  const pid = await pixelId();
  const rows = await sql`SELECT * FROM meta_events ORDER BY id DESC LIMIT 20`;
  const cnt = await sql`SELECT COUNT(*) n FROM meta_events WHERE ok=1 AND event='Purchase' AND at >= (NOW() - INTERVAL '30 days')::TEXT`;
  return { pixel: pid, token: !!token(), testMode: !!process.env.META_TEST_CODE, feed: SITE() + '/meta-catalog.csv', log: rows, sent30: parseInt(cnt[0].n) };
}

async function catalogCSV() {
  const S = require('./store'), SEO = require('./seo');
  await SEO.refresh();
  const routes = SEO.routeMap();
  const { list } = await S.catalog();
  const active = list.filter(p => p.active !== false);
  const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""').replace(/\s+/g, ' ').trim() + '"';
  const rows = [['id', 'title', 'description', 'availability', 'condition', 'price', 'sale_price', 'link', 'image_link', 'brand', 'google_product_category', 'item_group_id'].join(',')];
  for (const p of active) {
    const r = routes.find(x => x.product === p.id || x.set === p.id); if (!r) continue;
    const m = await SEO.meta(r);
    const mrp = Number(p.mrp) > Number(p.price) ? Number(p.mrp) : Number(p.price);
    const nm = /^rianya\b/i.test(p.name) ? p.name : 'RIANYA ' + p.name;
    rows.push([q(p.id), q(nm + (p.size ? ' ' + p.size : '')), q(m.desc || p.name), q(p.available > 0 ? 'in stock' : 'out of stock'), q('new'),
      q(mrp.toFixed(2) + ' INR'), q(mrp > Number(p.price) ? Number(p.price).toFixed(2) + ' INR' : ''), q(SITE() + r.p), q(m.image), q('RIANYA'), q('Health & Beauty > Personal Care > Cosmetics > Skin Care'), q(p.kind === 'set' ? 'sets' : 'essentials')].join(','));
  }
  return rows.join('\n') + '\n';
}

module.exports = { pixelId, ready, saveContext, queuePurchase, purchase, test, status, catalogCSV };
