'use strict';
/* =====================================================================
   RIANYA reporting engine
   All money values are in INR. Prices on the store are GST-inclusive.
   Dates from the admin are IST calendar dates (YYYY-MM-DD).
   ===================================================================== */
const { sql, getSetting, setSetting } = require('./db');
const S = require('./store');

/* ---------- schema additions (safe to run on every start) ---------- */
// PRAGMA table_info not needed for Postgres – migrations handled externally
(async () => {
  try {
    await sql`CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  at TEXT NOT NULL DEFAULT ((NOW() AT TIME ZONE 'UTC')::TEXT),
  sid TEXT NOT NULL,
  type TEXT NOT NULL,
  product TEXT,
  path TEXT,
  ref TEXT,
  utm_source TEXT, utm_medium TEXT, utm_campaign TEXT,
  device TEXT,
  ip TEXT,
  country TEXT,
  city TEXT
)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_events_at ON events(at)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_events_sid ON events(sid)`;
    await sql`CREATE TABLE IF NOT EXISTS expenses (
  id SERIAL PRIMARY KEY,
  day TEXT NOT NULL,
  category TEXT NOT NULL,
  amount REAL NOT NULL,
  note TEXT,
  paid_via TEXT,
  created_at TEXT NOT NULL DEFAULT ((NOW() AT TIME ZONE 'UTC')::TEXT)
)`;
    await sql`CREATE INDEX IF NOT EXISTS idx_expenses_day ON expenses(day)`;
    await sql`CREATE TABLE IF NOT EXISTS wa_log (
  id SERIAL PRIMARY KEY,
  at TEXT NOT NULL DEFAULT ((NOW() AT TIME ZONE 'UTC')::TEXT),
  day TEXT, recipient TEXT, ok INTEGER, info TEXT
)`;
    await sql`CREATE TABLE IF NOT EXISTS geo (
  ip TEXT PRIMARY KEY,
  country TEXT,
  region TEXT,
  city TEXT
)`;
    await sql`ALTER TABLE products ADD COLUMN IF NOT EXISTS cost REAL DEFAULT 0`;
    await sql`ALTER TABLE orders ADD COLUMN IF NOT EXISTS state TEXT`;
  } catch (e) { /* ignore */ }
})();

/* ---------- business settings used by reports ---------- */
const DEF = {
  gst_rate: '18', hsn: '3304', home_state: 'Gujarat', gstin: '24ABOFR7535E1ZZ',
  ship_cost: '60', gateway_pct: '2', cod_cost: '35', rto_cost: '90'
};
const cfg = async () => {
  const o = {};
  for (const k of Object.keys(DEF)) { const v = await getSetting('r_' + k); o[k] = v == null ? DEF[k] : v; }
  ['gst_rate', 'ship_cost', 'gateway_pct', 'cod_cost', 'rto_cost'].forEach(k => { o[k] = Number(o[k]) || 0; });
  return o;
};
const saveCfg = async b => {
  for (const k of Object.keys(DEF)) if (b[k] !== undefined) await setSetting('r_' + k, String(b[k]).slice(0, 60));
  return cfg();
};

/* ---------- PIN code → state (India Post circles, first 2–3 digits) ---------- */
const PIN3 = { '744': 'Andaman & Nicobar', '682': 'Kerala', '403': 'Goa', '605': 'Puducherry', '160': 'Chandigarh', '396': 'Gujarat', '737': 'Sikkim',
  '790': 'Arunachal Pradesh', '791': 'Arunachal Pradesh', '792': 'Arunachal Pradesh', '793': 'Meghalaya', '794': 'Meghalaya', '795': 'Manipur', '796': 'Mizoram', '797': 'Nagaland', '798': 'Nagaland', '799': 'Tripura' };
const PIN2 = { 11: 'Delhi', 12: 'Haryana', 13: 'Haryana', 14: 'Punjab', 15: 'Punjab', 16: 'Punjab', 17: 'Himachal Pradesh', 18: 'Jammu & Kashmir', 19: 'Jammu & Kashmir',
  20: 'Uttar Pradesh', 21: 'Uttar Pradesh', 22: 'Uttar Pradesh', 23: 'Uttar Pradesh', 24: 'Uttarakhand', 25: 'Uttar Pradesh', 26: 'Uttarakhand', 27: 'Uttar Pradesh', 28: 'Uttar Pradesh',
  30: 'Rajasthan', 31: 'Rajasthan', 32: 'Rajasthan', 33: 'Rajasthan', 34: 'Rajasthan', 36: 'Gujarat', 37: 'Gujarat', 38: 'Gujarat', 39: 'Gujarat',
  40: 'Maharashtra', 41: 'Maharashtra', 42: 'Maharashtra', 43: 'Maharashtra', 44: 'Maharashtra', 45: 'Madhya Pradesh', 46: 'Madhya Pradesh', 47: 'Madhya Pradesh', 48: 'Madhya Pradesh', 49: 'Chhattisgarh',
  50: 'Telangana', 51: 'Andhra Pradesh', 52: 'Andhra Pradesh', 53: 'Andhra Pradesh', 56: 'Karnataka', 57: 'Karnataka', 58: 'Karnataka', 59: 'Karnataka',
  60: 'Tamil Nadu', 61: 'Tamil Nadu', 62: 'Tamil Nadu', 63: 'Tamil Nadu', 64: 'Tamil Nadu', 67: 'Kerala', 68: 'Kerala', 69: 'Kerala',
  70: 'West Bengal', 71: 'West Bengal', 72: 'West Bengal', 73: 'West Bengal', 74: 'West Bengal', 75: 'Odisha', 76: 'Odisha', 77: 'Odisha', 78: 'Assam', 79: 'North East',
  80: 'Bihar', 81: 'Bihar', 82: 'Jharkhand', 83: 'Jharkhand', 84: 'Bihar', 85: 'Bihar' };
const stateOf = pin => { const p = String(pin || ''); return PIN3[p.slice(0, 3)] || PIN2[+p.slice(0, 2)] || 'Other'; };

/* ---------- date helpers (IST) ---------- */
const DAY = 86400000;
const ymd = d => new Date(d.getTime() + 330 * 60000).toISOString().slice(0, 10);
const parseDay = s => { const m = /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')); return m ? s : null; };
const addDays = (s, n) => new Date(Date.parse(s + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / DAY) + 1;
function range(q) {
  const today = ymd(new Date());
  let to = parseDay(q.to) || today, from = parseDay(q.from) || addDays(to, -29);
  if (from > to) [from, to] = [to, from];
  const n = daysBetween(from, to);
  let cmp = null;
  if (q.cmp === 'year') cmp = { from: addDays(from, -365), to: addDays(to, -365) };
  else if (q.cmp !== 'none') cmp = { from: addDays(from, -n), to: addDays(from, -1) };
  return { from, to, n, cmp };
}
/* stored created_at is UTC "YYYY-MM-DD HH:MM:SS"; IST day = +5:30 */
const istDay = "(created_at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date";
const inRange = `${istDay} BETWEEN $1 AND $2`;

/* ---------- order classification ---------- */
const VALID = "status NOT IN ('pending_payment','payment_failed')";
const REVERSED = ['cancelled', 'returned', 'rto'];
const round = n => Math.round(n * 100) / 100;

async function ordersIn(from, to) {
  const rows = await sql.query(`SELECT * FROM orders WHERE ${VALID} AND ${istDay} BETWEEN $1 AND $2 ORDER BY created_at`, [from, to]);
  return rows.map(o => ({ ...o, items: JSON.parse(o.items), state: o.state || stateOf(o.pincode), day: ymd(new Date(o.created_at.replace(' ', 'T') + 'Z')) }));
}
const allValidOrders = async () => await sql.query(`SELECT id, created_at, customer_phone, customer_name, total, status, pay_method, city, pincode FROM orders WHERE ${VALID} ORDER BY created_at`, []);

/* Shopify-style sales breakdown, adapted for India (GST-inclusive prices, COD fee) */
async function breakdown(list) {
  const c = await cfg();
  let gross = 0, coupon = 0, prepaid = 0, reversals = 0, shipping = 0, codFees = 0, units = 0, orders = 0, revOrders = 0, total = 0;
  for (const o of list) {
    orders++;
    gross += o.subtotal; coupon += o.discount; prepaid += o.prepaid_discount;
    const rev = REVERSED.includes(o.status);
    if (rev) { reversals += o.subtotal - o.discount - o.prepaid_discount; revOrders++; }
    else { total += o.total; if (o.pay_method === 'cod') codFees += o.shipping; else shipping += o.shipping; }
    o.items.forEach(i => { units += i.q; });
  }
  /* order totals are rounded to the rupee; keep the waterfall exact by putting the rounding into discounts */
  const net = total - shipping - codFees;
  const discounts = gross - reversals - net;
  prepaid = discounts - coupon;
  const gst = total * c.gst_rate / (100 + c.gst_rate);
  return { gross: round(gross), coupon: round(coupon), prepaid: round(prepaid), discounts: round(discounts), reversals: round(reversals), net: round(net),
    shipping: round(shipping), codFees: round(codFees), total: round(total), gst: round(gst), exGst: round(total - gst), orders, units, revOrders };
}

async function kpis(list, allOrders, to) {
  const b = await breakdown(list);
  const kept = list.filter(o => !REVERSED.includes(o.status));
  const cod = list.filter(o => o.pay_method === 'cod');
  const shipped = list.filter(o => ['shipped', 'out_for_delivery', 'delivered', 'returned', 'rto'].includes(o.status));
  const rto = list.filter(o => o.status === 'rto');
  // returning customer rate: customers in period who had ordered before or more than once
  const firstOrder = {};
  allOrders.forEach(o => { if (!firstOrder[o.customer_phone]) firstOrder[o.customer_phone] = o.created_at; });
  const custs = {}; list.forEach(o => { custs[o.customer_phone] = (custs[o.customer_phone] || 0) + 1; });
  const phones = Object.keys(custs);
  const returning = phones.filter(p => custs[p] > 1 || (firstOrder[p] && firstOrder[p] < list.find(o => o.customer_phone === p).created_at)).length;
  return {
    total: b.total, net: b.net, gross: b.gross, orders: b.orders, units: b.units,
    aov: b.orders ? round((b.gross - b.discounts) / b.orders) : 0,
    customers: phones.length, newCustomers: phones.length - returning,
    returningRate: phones.length ? round(returning / phones.length * 100) : 0,
    codShare: b.orders ? round(cod.length / b.orders * 100) : 0,
    rtoRate: shipped.length ? round(rto.length / shipped.length * 100) : 0,
    cancelRate: b.orders ? round(list.filter(o => o.status === 'cancelled').length / b.orders * 100) : 0,
    kept: kept.length
  };
}

function bucketOf(n) { return n <= 62 ? 'day' : n <= 210 ? 'week' : 'month'; }
function bucketKey(day, bucket, from) {
  if (bucket === 'day') return day;
  if (bucket === 'month') return day.slice(0, 7);
  const i = Math.floor((Date.parse(day + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / (7 * DAY));
  return addDays(from, i * 7);
}
function series(list, from, to, bucket) {
  const keys = [];
  for (let d = from; d <= to; d = addDays(d, 1)) { const k = bucketKey(d, bucket, from); if (keys[keys.length - 1] !== k) keys.push(k); }
  const m = Object.fromEntries(keys.map(k => [k, { k, total: 0, orders: 0, net: 0 }]));
  list.forEach(o => {
    const x = m[bucketKey(o.day, bucket, from)]; if (!x) return;
    x.orders++;
    if (!REVERSED.includes(o.status)) { x.total += o.total; x.net += o.subtotal - o.discount - o.prepaid_discount; }
  });
  return keys.map(k => ({ k, total: round(m[k].total), orders: m[k].orders, net: round(m[k].net) }));
}

async function byProduct(list) {
  const { byId } = await S.catalog();
  const m = {};
  list.forEach(o => {
    const shareBase = o.subtotal || 1;
    o.items.forEach(i => {
      const x = m[i.id] || (m[i.id] = { id: i.id, name: (byId[i.id] && byId[i.id].name) || i.name, kind: byId[i.id] ? byId[i.id].kind : 'product', units: 0, gross: 0, discounts: 0, reversals: 0, net: 0, orders: 0 });
      const line = i.price * i.q, disc = (o.discount + o.prepaid_discount) * line / shareBase;
      x.units += i.q; x.gross += line; x.discounts += disc; x.orders++;
      if (REVERSED.includes(o.status)) x.reversals += line - disc;
    });
  });
  return Object.values(m).map(x => ({ ...x, gross: round(x.gross), discounts: round(x.discounts), reversals: round(x.reversals), net: round(x.gross - x.discounts - x.reversals) }))
    .sort((a, b) => b.net - a.net);
}
function byPayment(list) {
  const L = { cod: 'Cash on Delivery', upi: 'UPI', card: 'Card', nb: 'Net banking' };
  const m = {};
  list.forEach(o => {
    const x = m[o.pay_method] || (m[o.pay_method] = { key: o.pay_method, name: L[o.pay_method] || o.pay_method, orders: 0, total: 0, delivered: 0, rto: 0, cancelled: 0 });
    x.orders++; if (!REVERSED.includes(o.status)) x.total += o.total;
    if (o.status === 'delivered') x.delivered++; if (o.status === 'rto') x.rto++; if (o.status === 'cancelled') x.cancelled++;
  });
  return Object.values(m).map(x => ({ ...x, total: round(x.total) })).sort((a, b) => b.orders - a.orders);
}
function byState(list) {
  const m = {};
  list.forEach(o => {
    const x = m[o.state] || (m[o.state] = { state: o.state, orders: 0, total: 0, shipped: 0, rto: 0, cod: 0 });
    x.orders++; if (!REVERSED.includes(o.status)) x.total += o.total;
    if (['shipped', 'out_for_delivery', 'delivered', 'returned', 'rto'].includes(o.status)) x.shipped++;
    if (o.status === 'rto') x.rto++; if (o.pay_method === 'cod') x.cod++;
  });
  return Object.values(m).map(x => ({ ...x, total: round(x.total), rtoRate: x.shipped ? round(x.rto / x.shipped * 100) : 0 })).sort((a, b) => b.total - a.total);
}

/* ---------- traffic & funnel from storefront events ---------- */
async function funnel(from, to) {
  const sessRow = await sql.query(`SELECT COUNT(DISTINCT sid) n FROM events WHERE (at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2`, [from, to]);
  const sessions = sessRow[0].n;
  const step = async t => {
    const r = await sql.query(`SELECT COUNT(DISTINCT sid) n FROM events WHERE type=$1 AND (at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $2 AND $3`, [t, from, to]);
    return r[0].n;
  };
  const cart = await step('add_to_cart'), checkout = await step('begin_checkout'), purchased = await step('purchase');
  return { sessions, cart, checkout, purchased };
}
async function traffic(from, to) {
  const rows = await sql.query(`SELECT sid, MIN(at) first, ref, utm_source, utm_medium, device, MAX(CASE WHEN type='purchase' THEN 1 ELSE 0 END) bought FROM events WHERE (at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 GROUP BY sid, ref, utm_source, utm_medium, device`, [from, to]);
  const m = {}, dev = {};
  rows.forEach(r => { const k = srcOf(r); const x = m[k] || (m[k] = { source: k, sessions: 0, orders: 0 }); x.sessions++; if (r.bought) x.orders++; const d = r.device || 'unknown'; dev[d] = (dev[d] || 0) + 1; });
  return { sources: Object.values(m).sort((a, b) => b.sessions - a.sessions), devices: Object.entries(dev).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n) };
}

/* shared source classifier (utm_source / referrer -> channel) */
function srcOf(r) {
  const u = (r.utm_source || '').toLowerCase(), f = (r.ref || '').toLowerCase();
  if (u === 'ig' || /insta/.test(u + f)) return 'Instagram';
  if (/facebook|fb|meta/.test(u + f)) return 'Facebook';
  if (/whatsapp|wa\./.test(u + f)) return 'WhatsApp';
  if (/google/.test(u + f)) return (r.utm_medium || '').match(/cpc|paid|ads/) ? 'Google Ads' : 'Google search';
  if (/youtube/.test(u + f)) return 'YouTube';
  if (u) return u.slice(0, 30);
  if (f) return f.replace(/^www\./, '').slice(0, 30);
  return 'Direct';
}

/* ---------- UTM campaigns: visits, carts and orders for each tagged link ---------- */
async function campaigns(from, to) {
  const day = "(at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2";
  const visits = await sql.query(`SELECT sid, MAX(COALESCE(utm_source,'')) us, MAX(COALESCE(utm_medium,'')) um, MAX(COALESCE(utm_campaign,'')) uc, MAX(COALESCE(utm_content,'')) ux, MAX(COALESCE(utm_term,'')) ut,
      MAX(CASE WHEN type='add_to_cart' THEN 1 ELSE 0 END) cart, MAX(CASE WHEN type='begin_checkout' THEN 1 ELSE 0 END) checkout
      FROM events WHERE ${day} AND (COALESCE(utm_source,'')<>'' OR COALESCE(utm_campaign,'')<>'') GROUP BY sid`, [from, to]);
  /* the purchase event carries the order number, so the amount comes from the order itself */
  const buys = await sql.query(`SELECT e.sid, o.id, o.total FROM events e JOIN orders o ON o.id=e.product
      WHERE e.type='purchase' AND ${day.replace('at::', 'e.at::')} AND o.status NOT IN ('pending_payment','payment_failed','cancelled','rto','returned') ORDER BY e.id`, [from, to]);
  const seen = new Set(), bySid = {};
  buys.forEach(b => { if (seen.has(b.id)) return; seen.add(b.id); const x = bySid[b.sid] || (bySid[b.sid] = { n: 0, sales: 0 }); x.n++; x.sales += Number(b.total) || 0; });
  const m = {};
  visits.forEach(v => {
    const r = { source: v.us.toLowerCase() || '—', medium: v.um.toLowerCase() || '—', campaign: v.uc || '—', content: v.ux || '—', term: v.ut || '—' };
    const k = JSON.stringify(r), x = m[k] || (m[k] = { ...r, visits: 0, carts: 0, checkouts: 0, orders: 0, sales: 0 }), b = bySid[v.sid];
    x.visits++; x.carts += v.cart; x.checkouts += v.checkout; if (b) { x.orders += b.n; x.sales += b.sales; }
  });
  return Object.values(m).sort((a, b) => b.sales - a.sales || b.visits - a.visits);
}

/* ---------- live tracking (for admin, refreshes every few seconds) ---------- */
async function live() {
  const g = async (q, ...a) => {
    const r = await sql.query(q, a);
    return Number(r[0].n);
  };
  const td = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10); // today in IST
  const W = "(at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date=$1";
  const online = await g("SELECT COUNT(DISTINCT sid) n FROM events WHERE at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '5 minutes')::TEXT");
  const online15 = await g("SELECT COUNT(DISTINCT sid) n FROM events WHERE at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '15 minutes')::TEXT");
  const today = {
    visits: await g(`SELECT COUNT(DISTINCT sid) n FROM events WHERE ${W}`, td),
    views: await g(`SELECT COUNT(*) n FROM events WHERE type='page_view' AND ${W}`, td),
    products: await g(`SELECT COUNT(*) n FROM events WHERE type='product_view' AND ${W}`, td),
    carts: await g(`SELECT COUNT(*) n FROM events WHERE type='add_to_cart' AND ${W}`, td),
    cartSessions: await g(`SELECT COUNT(DISTINCT sid) n FROM events WHERE type='add_to_cart' AND ${W}`, td),
    removed: await g(`SELECT COUNT(*) n FROM events WHERE type='remove_from_cart' AND ${W}`, td),
    checkouts: await g(`SELECT COUNT(DISTINCT sid) n FROM events WHERE type='begin_checkout' AND ${W}`, td),
    purchases: await g(`SELECT COUNT(DISTINCT sid) n FROM events WHERE type='purchase' AND ${W}`, td)
  };
  const rows = await sql.query(`SELECT sid, ref, utm_source us, utm_medium um,
      MAX(CASE WHEN type='add_to_cart' THEN 1 ELSE 0 END) cart,
      MAX(CASE WHEN type='remove_from_cart' THEN 1 ELSE 0 END) rm,
      MAX(CASE WHEN type='purchase' THEN 1 ELSE 0 END) bought
      FROM events WHERE (at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date=$1 GROUP BY sid, ref, utm_source, utm_medium`, [td]);
  const m = {};
  rows.forEach(r => { const k = srcOf({ utm_source: r.us, utm_medium: r.um, ref: r.ref }); const x = m[k] || (m[k] = { source: k, visits: 0, carts: 0, removed: 0, orders: 0 }); x.visits++; if (r.cart) x.carts++; if (r.rm) x.removed++; if (r.bought) x.orders++; });
  const sources = Object.values(m).sort((a, b) => b.visits - a.visits);
  const locations = await sql.query(`SELECT COALESCE(NULLIF(country,''),'Unknown') country, COUNT(DISTINCT sid) visits,
      SUM(CASE WHEN type='add_to_cart' THEN 1 ELSE 0 END) carts,
      SUM(CASE WHEN type='purchase' THEN 1 ELSE 0 END) orders
      FROM events WHERE (at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date=$1 GROUP BY country ORDER BY visits DESC LIMIT 10`, [td]);
  const cities = await sql.query(`SELECT NULLIF(city,'') city, COALESCE(NULLIF(country,''),'Unknown') country, COUNT(DISTINCT sid) visits
      FROM events WHERE (at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date=$1 AND city IS NOT NULL AND city!='' GROUP BY city, country ORDER BY visits DESC LIMIT 10`, [td]);
  const pnRows = await sql.query('SELECT id, name FROM products', []);
  const PN = Object.fromEntries(pnRows.map(p => [p.id, p.name]));
  const feedRows = await sql.query(`SELECT type, product, path, ref, utm_source us, utm_medium um, utm_campaign uc, device, at, country, city, substr(sid,1,4) sid
      FROM events ORDER BY id DESC LIMIT 40`, []);
  const feed = feedRows.map(e => ({
    type: e.type, product: e.product, pname: e.product ? (PN[e.product] || e.product) : '', path: e.path, device: e.device, at: e.at, sid: e.sid,
    place: [e.city, e.country].filter(Boolean).join(', '),
    source: srcOf({ utm_source: e.us, utm_medium: e.um, ref: e.ref }), campaign: e.uc || ''
  }));
  return { online, online15, today, sources, campaigns: (await campaigns(td, td)).slice(0, 15), locations, cities, feed, at: new Date().toISOString() };
}

/* ---------- abandoned checkouts (contact captured, order not placed) ---------- */
async function abandoned() {
  const pnRows = await sql.query('SELECT id, name FROM products', []);
  const PN = Object.fromEntries(pnRows.map(p => [p.id, p.name]));
  const rows = await sql.query("SELECT id, sid, name, phone, email, address, city, pincode, items, total, created_at, updated_at FROM draft_checkouts WHERE status='open' AND (phone IS NOT NULL AND phone!='' OR email IS NOT NULL AND email!='') ORDER BY updated_at DESC LIMIT 200", []);
  return rows.map(r => { let items = []; try { items = JSON.parse(r.items || '[]'); } catch (e) { } return Object.assign({}, r, { items: items.map(i => ({ id: i.id, q: i.q, name: PN[i.id] || i.id })) }); });
}
async function dismissDraft(id) { try { await sql.query('DELETE FROM draft_checkouts WHERE id=$1', [id]); } catch (e) { } return { ok: true }; }

/* ---------- overview (dashboard) ---------- */
async function overview(q) {
  const R = range(q), bucket = bucketOf(R.n);
  const all = await allValidOrders();
  const cur = await ordersIn(R.from, R.to);
  const out = { range: R, bucket, kpi: await kpis(cur, all, R.to), breakdown: await breakdown(cur), series: series(cur, R.from, R.to, bucket),
    products: await byProduct(cur), payments: byPayment(cur), states: byState(cur).slice(0, 10), funnel: await funnel(R.from, R.to), traffic: await traffic(R.from, R.to),
    visitorLocations: await sql.query(`SELECT COALESCE(NULLIF(country,''),'Unknown') country, COUNT(DISTINCT sid) visits, SUM(CASE WHEN type='add_to_cart' THEN 1 ELSE 0 END) carts, SUM(CASE WHEN type='purchase' THEN 1 ELSE 0 END) orders FROM events WHERE (at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 GROUP BY country ORDER BY visits DESC LIMIT 10`, [R.from, R.to]),
    visitorCities: await sql.query(`SELECT NULLIF(city,'') city, COALESCE(NULLIF(country,''),'Unknown') country, COUNT(DISTINCT sid) visits FROM events WHERE (at::timestamptz AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1 AND $2 AND city IS NOT NULL AND city!='' GROUP BY city, country ORDER BY visits DESC LIMIT 10`, [R.from, R.to]) };
  if (R.cmp) {
    const prev = await ordersIn(R.cmp.from, R.cmp.to);
    out.prev = { kpi: await kpis(prev, all, R.cmp.to), breakdown: await breakdown(prev), series: series(prev, R.cmp.from, R.cmp.to, bucket), funnel: await funnel(R.cmp.from, R.cmp.to) };
  }
  return out;
}

/* ---------- home: things that need attention now ---------- */
async function home() {
  const one = async (q, ...a) => (await sql.query(q, a))[0];
  const today = ymd(new Date());
  const t = await ordersIn(today, today), y = await ordersIn(addDays(today, -1), addDays(today, -1));
  const toPack = (await one("SELECT COUNT(*) n FROM orders WHERE status='confirmed'")).n;
  const codToPack = (await one("SELECT COUNT(*) n FROM orders WHERE status='confirmed' AND pay_method='cod'")).n;
  const packedLate = (await one("SELECT COUNT(*) n FROM orders WHERE status='packed' AND created_at < (NOW() - INTERVAL '8 hours')::TEXT")).n;
  const packed = (await one("SELECT COUNT(*) n FROM orders WHERE status='packed'")).n;
  const inTransit = (await one("SELECT COUNT(*) n FROM orders WHERE status IN ('shipped','out_for_delivery')")).n;
  const stuck = (await one("SELECT COUNT(*) n FROM orders WHERE status IN ('shipped','out_for_delivery') AND created_at < (NOW() - INTERVAL '8 days')::TEXT")).n;
  const abandonedCandidates = await sql.query("SELECT id, customer_name, customer_phone, total, created_at, status FROM orders WHERE status IN ('pending_payment','payment_failed') AND created_at > (NOW() - INTERVAL '24 hours')::TEXT ORDER BY created_at DESC LIMIT 20", []);
  const abandonedList = [];
  for (const o of abandonedCandidates) {
    const check = await sql.query("SELECT 1 FROM orders WHERE customer_phone=$1 AND status NOT IN ('pending_payment','payment_failed') AND created_at >= $2", [o.customer_phone, o.created_at]);
    if (!check.length) abandonedList.push(o);
  }
  const unread = (await one('SELECT COUNT(*) n FROM messages WHERE handled=0')).n;
  const inv = await inventory();
  return { today: await breakdown(t), yesterday: await breakdown(y), toPack, codToPack, packed, packedLate, inTransit, stuck, abandoned: abandonedList, unread, low: inv.filter(p => p.low).map(p => ({ id: p.id, name: p.name, stock: p.stock, days: p.daysCover })) };
}

/* ---------- inventory intelligence ---------- */
async function inventory() {
  const { list } = await S.catalog();
  const sold = {};
  const soldRows = await sql.query("SELECT product_id, -SUM(qty) u FROM stock_moves WHERE qty<0 AND reason LIKE 'Order %' AND at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '30 days')::TEXT GROUP BY product_id", []);
  soldRows.forEach(r => { sold[r.product_id] = r.u; });
  const back = {};
  const backRows = await sql.query("SELECT product_id, SUM(qty) u FROM stock_moves WHERE qty>0 AND (reason LIKE 'Cancelled %' OR reason LIKE 'Returned %' OR reason LIKE 'RTO %') AND at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '30 days')::TEXT GROUP BY product_id", []);
  backRows.forEach(r => { back[r.product_id] = r.u; });
  return list.filter(p => p.kind === 'product').map(p => {
    const u30 = Math.max(0, (sold[p.id] || 0) - (back[p.id] || 0));
    const perDay = u30 / 30;
    const daysCover = perDay > 0 ? Math.floor(p.stock / perDay) : null;
    const start = p.stock + u30;
    return { id: p.id, name: p.name, sku: p.sku, stock: p.stock, reorder: p.reorder_level, cost: p.cost || 0, price: p.price, sold30: u30, perDay: round(perDay), daysCover,
      sellThrough: start ? round(u30 / start * 100) : 0, value: round(p.stock * (p.cost || 0)), retailValue: p.stock * p.price,
      low: p.stock <= p.reorder_level || (daysCover !== null && daysCover <= 14) };
  });
}

/* ---------- customers: RFM + cohorts ---------- */
async function customers() {
  const rows = await allValidOrders();
  const now = Date.now();
  const m = {};
  rows.forEach(o => {
    const x = m[o.customer_phone] || (m[o.customer_phone] = { phone: o.customer_phone, name: o.customer_name, city: o.city, orders: 0, spent: 0, first: o.created_at, last: o.created_at });
    x.orders++; if (!REVERSED.includes(o.status)) x.spent += o.total; x.last = o.created_at; x.name = o.customer_name; x.city = o.city;
  });
  const list = Object.values(m).map(x => ({ ...x, spent: round(x.spent), days: Math.floor((now - Date.parse(x.last.replace(' ', 'T') + 'Z')) / DAY) }));
  const quint = (arr, v, asc) => { if (!arr.length) return 3; const s = [...arr].sort((a, b) => a - b); const i = s.findIndex(x => x >= v); const p = (i < 0 ? s.length - 1 : i) / Math.max(1, s.length - 1); const sc = Math.min(5, 1 + Math.floor(p * 5)); return asc ? 6 - sc : sc; };
  const D = list.map(c => c.days), F = list.map(c => c.orders), M = list.map(c => c.spent);
  list.forEach(c => {
    c.r = Math.max(1, Math.min(5, quint(D, c.days, true))); c.f = Math.max(1, Math.min(5, quint(F, c.orders))); c.m = Math.max(1, Math.min(5, quint(M, c.spent)));
    const fm = Math.round((c.f + c.m) / 2);
    c.group = c.orders === 1 && c.days <= 30 ? 'New'
      : c.r >= 4 && fm >= 4 ? 'Champions'
      : c.r >= 3 && fm >= 3 ? 'Loyal'
      : c.r >= 4 && fm <= 2 ? 'Promising'
      : c.r === 3 && fm <= 2 ? 'Needs attention'
      : c.r <= 2 && fm >= 4 ? 'At risk'
      : c.r === 2 ? 'Almost lost'
      : 'Dormant';
  });
  const groups = {};
  list.forEach(c => { const g = groups[c.group] || (groups[c.group] = { group: c.group, customers: 0, spent: 0 }); g.customers++; g.spent += c.spent; });
  // cohorts: month of first order → % ordering again in month +1..+6
  const byMonth = {};
  list.forEach(c => { const k = c.first.slice(0, 7); (byMonth[k] = byMonth[k] || []).push(c.phone); });
  const monthsOf = {}; rows.forEach(o => { (monthsOf[o.customer_phone] = monthsOf[o.customer_phone] || new Set()).add(o.created_at.slice(0, 7)); });
  const mAdd = (k, n) => { const [y, mo] = k.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1 + n, 1)); return d.toISOString().slice(0, 7); };
  const cohorts = Object.keys(byMonth).sort().slice(-8).map(k => ({ month: k, size: byMonth[k].length,
    ret: [1, 2, 3, 4, 5, 6].map(n => { const t = mAdd(k, n); if (t > new Date().toISOString().slice(0, 7)) return null; const c = byMonth[k].filter(p => monthsOf[p].has(t)).length; return round(c / byMonth[k].length * 100); }) }));
  return { total: list.length, repeat: list.filter(c => c.orders > 1).length, list: list.sort((a, b) => b.spent - a.spent), groups: Object.values(groups).map(g => ({ ...g, spent: round(g.spent) })), cohorts };
}

/* ---------- discount codes performance ---------- */
async function discounts(q) {
  const R = range(q);
  const list = await ordersIn(R.from, R.to);
  const codes = await sql.query('SELECT * FROM coupons ORDER BY code', []);
  const m = Object.fromEntries(codes.map(c => [c.code, { ...c, used: 0, revenue: 0, given: 0 }]));
  list.forEach(o => { if (!o.coupon) return; const x = m[o.coupon] || (m[o.coupon] = { code: o.coupon, percent: null, active: 0, used: 0, revenue: 0, given: 0 }); x.used++; if (!REVERSED.includes(o.status)) x.revenue += o.total; x.given += o.discount; });
  const noCode = list.filter(o => !o.coupon);
  return { range: R, codes: Object.values(m).map(x => ({ ...x, revenue: round(x.revenue), given: round(x.given), aov: x.used ? round(x.revenue / x.used) : 0, roi: x.given ? round(x.revenue / x.given) : null })).sort((a, b) => b.revenue - a.revenue),
    withCode: list.length - noCode.length, withoutCode: noCode.length };
}

/* ---------- delivery & RTO ---------- */
async function delivery(q) {
  const R = range(q);
  const list = await ordersIn(R.from, R.to);
  const h = (a, b) => (Date.parse(b.replace(' ', 'T') + 'Z') - Date.parse(a.replace(' ', 'T') + 'Z')) / 3600000;
  const ship = [], deliver = [];
  const pins = {};
  for (const o of list) {
    const evRows = await sql.query('SELECT status, MIN(at) at FROM order_events WHERE order_id=$1 GROUP BY status', [o.id]);
    const e = Object.fromEntries(evRows.map(x => [x.status, x.at]));
    if (e.shipped) ship.push(h(o.created_at, e.shipped));
    if (e.shipped && e.delivered) deliver.push(h(e.shipped, e.delivered) / 24);
    if (['shipped', 'out_for_delivery', 'delivered', 'returned', 'rto'].includes(o.status)) {
      const p = pins[o.pincode] || (pins[o.pincode] = { pincode: o.pincode, city: o.city, state: o.state, shipped: 0, rto: 0, cod: 0 });
      p.shipped++; if (o.status === 'rto') p.rto++; if (o.pay_method === 'cod') p.cod++;
    }
  }
  const med = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const i = Math.floor(s.length / 2); return round(s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2); };
  const count = st => list.filter(o => st.includes(o.status)).length;
  const shippedAll = count(['shipped', 'out_for_delivery', 'delivered', 'returned', 'rto']);
  const pay = ['cod', 'prepaid'].map(k => {
    const L = list.filter(o => (k === 'cod') === (o.pay_method === 'cod'));
    const sh = L.filter(o => ['shipped', 'out_for_delivery', 'delivered', 'returned', 'rto'].includes(o.status));
    return { key: k, name: k === 'cod' ? 'Cash on Delivery' : 'Prepaid', orders: L.length, shipped: sh.length, delivered: sh.filter(o => o.status === 'delivered').length, rto: sh.filter(o => o.status === 'rto').length,
      rtoRate: sh.length ? round(sh.filter(o => o.status === 'rto').length / sh.length * 100) : 0 };
  });
  return { range: R, statuses: { toPack: count(['confirmed']), packed: count(['packed']), inTransit: count(['shipped', 'out_for_delivery']), delivered: count(['delivered']), rto: count(['rto']), returned: count(['returned']), cancelled: count(['cancelled']) },
    shipped: shippedAll, rtoRate: shippedAll ? round(count(['rto']) / shippedAll * 100) : 0, medianShipHours: med(ship), medianDeliverDays: med(deliver), byPay: pay,
    byState: byState(list), riskyPins: Object.values(pins).filter(p => p.rto > 0).map(p => ({ ...p, rtoRate: round(p.rto / p.shipped * 100) })).sort((a, b) => b.rtoRate - a.rtoRate || b.rto - a.rto).slice(0, 20) };
}

/* ---------- GST (B2C, prices inclusive of GST) ---------- */
async function gst(q) {
  const R = range(q), c = await cfg();
  const list = (await ordersIn(R.from, R.to)).filter(o => !REVERSED.includes(o.status));
  const rate = c.gst_rate, home = c.home_state;
  const m = {};
  let tv = 0, cg = 0, sg = 0, ig = 0, inv = 0;
  list.forEach(o => {
    const taxable = o.total * 100 / (100 + rate), tax = o.total - taxable;
    const intra = o.state === home;
    const x = m[o.state] || (m[o.state] = { state: o.state, invoices: 0, invoiceValue: 0, taxable: 0, cgst: 0, sgst: 0, igst: 0 });
    x.invoices++; x.invoiceValue += o.total; x.taxable += taxable;
    if (intra) { x.cgst += tax / 2; x.sgst += tax / 2; cg += tax / 2; sg += tax / 2; } else { x.igst += tax; ig += tax; }
    tv += taxable; inv += o.total;
  });
  const rows = Object.values(m).map(x => ({ ...x, invoiceValue: round(x.invoiceValue), taxable: round(x.taxable), cgst: round(x.cgst), sgst: round(x.sgst), igst: round(x.igst), rate, type: x.state === home ? 'Intra-state' : 'Inter-state' }))
    .sort((a, b) => b.taxable - a.taxable);
  const units = {}; list.forEach(o => o.items.forEach(i => { units[i.id] = (units[i.id] || 0) + i.q; }));
  return { range: R, rate, hsn: c.hsn, gstin: c.gstin, homeState: home, invoices: list.length, invoiceValue: round(inv), taxable: round(tv), cgst: round(cg), sgst: round(sg), igst: round(ig), totalTax: round(cg + sg + ig),
    byState: rows, hsnSummary: [{ hsn: c.hsn, description: 'Skin care preparations', uqc: 'NOS', qty: Object.values(units).reduce((a, b) => a + b, 0), value: round(inv), taxable: round(tv), igst: round(ig), cgst: round(cg), sgst: round(sg), rate }] };
}

/* ---------- true profit per order ---------- */
async function profit(q) {
  const R = range(q), c = await cfg();
  const { byId } = await S.catalog();
  const list = await ordersIn(R.from, R.to);
  const costOf = i => { const p = byId[i.id]; if (!p) return 0; if (p.kind === 'set') return (p.items || []).reduce((s, k) => s + ((byId[k] && byId[k].cost) || 0), 0) * i.q; return (p.cost || 0) * i.q; };
  const missingCost = Object.values(byId).filter(p => p.kind === 'product' && !(p.cost > 0)).map(p => p.name);
  let revenue = 0, gstAmt = 0, cogs = 0, ship = 0, gateway = 0, codCost = 0, rtoLoss = 0;
  list.forEach(o => {
    const rev = REVERSED.includes(o.status);
    if (o.status === 'rto') { rtoLoss += c.rto_cost + c.ship_cost; return; }
    if (rev) return;
    const ex = o.total * 100 / (100 + c.gst_rate);
    revenue += ex; gstAmt += o.total - ex;
    cogs += o.items.reduce((s, i) => s + costOf(i), 0);
    ship += c.ship_cost;
    if (o.pay_method === 'cod') codCost += c.cod_cost; else gateway += o.total * c.gateway_pct / 100;
  });
  const other = await sql.query(`SELECT category, SUM(amount) amt FROM expenses WHERE day BETWEEN $1 AND $2 AND category NOT IN ('Stock purchase','Courier & shipping') GROUP BY category ORDER BY amt DESC`, [R.from, R.to]);
  const otherTotal = other.reduce((t, x) => t + x.amt, 0);
  const profitVal = revenue - cogs - ship - gateway - codCost - rtoLoss - otherTotal;
  return { range: R, settings: c, missingCost, revenueExGst: round(revenue), gst: round(gstAmt), cogs: round(cogs), shipping: round(ship), gateway: round(gateway), codCost: round(codCost), rtoLoss: round(rtoLoss), otherExpenses: round(otherTotal), otherByCat: other.map(x => ({ category: x.category, amount: round(x.amt) })),
    profit: round(profitVal), margin: revenue ? round(profitVal / revenue * 100) : 0, orders: list.filter(o => !REVERSED.includes(o.status)).length };
}

/* ---------- curated report library (each returns a flat table) ---------- */
const LIB = [
  { id: 'sales-over-time', cat: 'Sales', name: 'Sales over time', q: 'How much did I sell each day?' },
  { id: 'sales-by-product', cat: 'Sales', name: 'Sales by product & set', q: 'Which products earn the most?' },
  { id: 'sales-breakdown', cat: 'Sales', name: 'Total sales breakdown', q: 'Where did the money go?' },
  { id: 'sales-by-payment', cat: 'Sales', name: 'Sales by payment method', q: 'COD vs prepaid — how do customers pay?' },
  { id: 'sales-by-state', cat: 'Sales', name: 'Sales by state', q: 'Where are my customers?' },
  { id: 'discount-performance', cat: 'Marketing', name: 'Discount code performance', q: 'Which codes bring revenue?' },
  { id: 'traffic-sources', cat: 'Marketing', name: 'Visitors by source', q: 'Where do visitors come from?' },
  { id: 'utm-campaigns', cat: 'Marketing', name: 'UTM campaigns', q: 'Which ad, post or link brought visits and orders? (last 30 days)' },
  { id: 'orders-list', cat: 'Orders', name: 'Orders (detailed)', q: 'Every order in the period' },
  { id: 'delivery-rto', cat: 'Delivery', name: 'Delivery & RTO by state', q: 'Where do parcels come back?' },
  { id: 'risky-pincodes', cat: 'Delivery', name: 'High-RTO pincodes', q: 'Which pincodes to watch for COD?' },
  { id: 'inventory-cover', cat: 'Inventory', name: 'Days of stock left', q: 'When will each product run out?' },
  { id: 'customers-top', cat: 'Customers', name: 'Top customers', q: 'Who spends the most?' },
  { id: 'customers-rfm', cat: 'Customers', name: 'Customer groups (RFM)', q: 'Who are champions vs at-risk?' },
  { id: 'gst-state', cat: 'Finance', name: 'GST by state (GSTR-1 B2C)', q: 'Tax collected, by place of supply' },
  { id: 'gst-hsn', cat: 'Finance', name: 'GST HSN summary', q: 'HSN-wise summary for filing' },
  { id: 'profit', cat: 'Finance', name: 'True profit', q: 'What do I actually keep?' },
  { id: 'expenses', cat: 'Finance', name: 'Expenses by category', q: 'Where is my money going?' },
  { id: 'daily-pl', cat: 'Finance', name: 'Daily sales vs expenses', q: 'Did each day make money?' }
];
async function runReport(id, q) {
  const R = range(q);
  const T = (columns, rows, extra) => ({ id, ...LIB.find(r => r.id === id), range: R, columns, rows, ...(extra || {}) });
  const C = (key, label, type) => ({ key, label, type: type || 'text' });
  switch (id) {
    case 'sales-over-time': { const s = series(await ordersIn(R.from, R.to), R.from, R.to, bucketOf(R.n)); return T([C('k', 'Period'), C('orders', 'Orders', 'int'), C('net', 'Net sales', 'inr'), C('total', 'Total sales', 'inr')], s, { chart: { type: 'line', x: 'k', y: 'total' } }); }
    case 'sales-by-product': return T([C('name', 'Product'), C('units', 'Units', 'int'), C('gross', 'Gross sales', 'inr'), C('discounts', 'Discounts', 'inr'), C('reversals', 'Returns/RTO', 'inr'), C('net', 'Net sales', 'inr')], await byProduct(await ordersIn(R.from, R.to)), { chart: { type: 'bar', x: 'name', y: 'net' } });
    case 'sales-breakdown': { const b = await breakdown(await ordersIn(R.from, R.to)); return T([C('label', 'Line'), C('value', 'Amount', 'inr')], [
      { label: 'Gross sales', value: b.gross }, { label: '− Code discounts', value: -b.coupon }, { label: '− Prepaid discounts', value: -b.prepaid }, { label: '− Returns, RTO & cancellations', value: -b.reversals },
      { label: '= Net sales', value: b.net }, { label: '+ Shipping charges', value: b.shipping }, { label: '+ COD fees', value: b.codFees }, { label: '= Total sales', value: b.total }, { label: 'of which GST (included)', value: b.gst }]); }
    case 'sales-by-payment': return T([C('name', 'Method'), C('orders', 'Orders', 'int'), C('total', 'Total sales', 'inr'), C('delivered', 'Delivered', 'int'), C('rto', 'RTO', 'int'), C('cancelled', 'Cancelled', 'int')], byPayment(await ordersIn(R.from, R.to)), { chart: { type: 'bar', x: 'name', y: 'orders' } });
    case 'sales-by-state': return T([C('state', 'State'), C('orders', 'Orders', 'int'), C('total', 'Total sales', 'inr'), C('cod', 'COD orders', 'int'), C('rtoRate', 'RTO %', 'pct')], byState(await ordersIn(R.from, R.to)), { chart: { type: 'bar', x: 'state', y: 'total' } });
    case 'discount-performance': return T([C('code', 'Code'), C('percent', 'Off %', 'int'), C('used', 'Orders', 'int'), C('revenue', 'Revenue', 'inr'), C('given', 'Discount given', 'inr'), C('aov', 'Avg order', 'inr'), C('roi', '₹ revenue per ₹1 discount', 'x')], (await discounts(q)).codes, { chart: { type: 'bar', x: 'code', y: 'revenue' } });
    case 'traffic-sources': return T([C('source', 'Source'), C('sessions', 'Visits', 'int'), C('orders', 'Visits that bought', 'int')], (await traffic(R.from, R.to)).sources, { chart: { type: 'bar', x: 'source', y: 'sessions' } });
    case 'utm-campaigns': return T([C('source', 'Source'), C('medium', 'Medium'), C('campaign', 'Campaign'), C('content', 'Ad / post'), C('term', 'Keyword'), C('visits', 'Visits', 'int'), C('carts', 'Added to cart', 'int'), C('checkouts', 'Started checkout', 'int'), C('orders', 'Orders', 'int'), C('sales', 'Sales', 'inr')], await campaigns(R.from, R.to), { chart: { type: 'bar', x: 'campaign', y: 'visits' } });
    case 'orders-list': return T([C('id', 'Order'), C('day', 'Date'), C('customer_name', 'Customer'), C('city', 'City'), C('state', 'State'), C('pay', 'Payment'), C('status', 'Status'), C('coupon', 'Code'), C('total', 'Total', 'inr')],
      (await ordersIn(R.from, R.to)).reverse().map(o => ({ ...o, pay: o.pay_method.toUpperCase() })));
    case 'delivery-rto': return T([C('state', 'State'), C('orders', 'Orders', 'int'), C('shipped', 'Shipped', 'int'), C('rto', 'RTO', 'int'), C('rtoRate', 'RTO %', 'pct'), C('cod', 'COD orders', 'int')], (await delivery(q)).byState, { chart: { type: 'bar', x: 'state', y: 'rtoRate' } });
    case 'risky-pincodes': return T([C('pincode', 'Pincode'), C('city', 'City'), C('state', 'State'), C('shipped', 'Shipped', 'int'), C('rto', 'RTO', 'int'), C('rtoRate', 'RTO %', 'pct'), C('cod', 'COD', 'int')], (await delivery(q)).riskyPins);
    case 'inventory-cover': return T([C('name', 'Product'), C('sku', 'SKU'), C('stock', 'In stock', 'int'), C('sold30', 'Sold (30 days)', 'int'), C('perDay', 'Per day', 'num'), C('daysCover', 'Days left', 'int'), C('sellThrough', 'Sell-through %', 'pct'), C('value', 'Stock value (cost)', 'inr')], await inventory(), { chart: { type: 'bar', x: 'name', y: 'daysCover' }, noDate: true });
    case 'customers-top': return T([C('name', 'Customer'), C('city', 'City'), C('orders', 'Orders', 'int'), C('spent', 'Spent', 'inr'), C('days', 'Days since last order', 'int'), C('group', 'Group')], (await customers()).list.slice(0, 200), { noDate: true });
    case 'customers-rfm': return T([C('group', 'Group'), C('customers', 'Customers', 'int'), C('spent', 'Total spent', 'inr')], (await customers()).groups, { chart: { type: 'bar', x: 'group', y: 'customers' }, noDate: true });
    case 'gst-state': return T([C('state', 'Place of supply'), C('type', 'Type'), C('rate', 'Rate %', 'int'), C('invoices', 'Invoices', 'int'), C('invoiceValue', 'Invoice value', 'inr2'), C('taxable', 'Taxable value', 'inr2'), C('igst', 'IGST', 'inr2'), C('cgst', 'CGST', 'inr2'), C('sgst', 'SGST', 'inr2')], (await gst(q)).byState);
    case 'gst-hsn': return T([C('hsn', 'HSN'), C('description', 'Description'), C('uqc', 'UQC'), C('qty', 'Total qty', 'int'), C('value', 'Total value', 'inr2'), C('taxable', 'Taxable value', 'inr2'), C('igst', 'IGST', 'inr2'), C('cgst', 'CGST', 'inr2'), C('sgst', 'SGST', 'inr2'), C('rate', 'Rate %', 'int')], (await gst(q)).hsnSummary);
    case 'profit': { const p = await profit(q); return T([C('label', 'Line'), C('value', 'Amount', 'inr')], [
      { label: 'Sales (excl. GST)', value: p.revenueExGst }, { label: '− Product cost (COGS)', value: -p.cogs }, { label: '− Courier cost', value: -p.shipping }, { label: '− Payment gateway fees', value: -p.gateway },
      { label: '− COD handling', value: -p.codCost }, { label: '− RTO losses', value: -p.rtoLoss }, { label: '− Other expenses (ads, packaging, salaries…)', value: -p.otherExpenses }, { label: '= Profit', value: p.profit }], { note: p.missingCost.length ? 'Add product costs in Products to make this accurate: ' + p.missingCost.join(', ') : '' }); }
    case 'expenses': { const e = await expenseSummary(R.from, R.to); return T([C('category', 'Category'), C('entries', 'Entries', 'int'), C('amount', 'Amount', 'inr')], e.byCat, { chart: { type: 'bar', x: 'category', y: 'amount' } }); }
    case 'daily-pl': {
      const list = await ordersIn(R.from, R.to);
      const ex = {};
      const exRows = await sql.query('SELECT day, SUM(amount) a FROM expenses WHERE day BETWEEN $1 AND $2 GROUP BY day', [R.from, R.to]);
      exRows.forEach(x => { ex[x.day] = x.a; });
      const rows = [];
      for (let d = R.from; d <= R.to; d = addDays(d, 1)) { const b = await breakdown(list.filter(o => o.day === d)); rows.push({ day: d, orders: b.orders, sales: b.total, expenses: round(ex[d] || 0), net: round(b.total - (ex[d] || 0)) }); }
      return T([C('day', 'Date'), C('orders', 'Orders', 'int'), C('sales', 'Sales', 'inr'), C('expenses', 'Expenses', 'inr'), C('net', 'Sales − expenses', 'inr')], rows.reverse(), { chart: { type: 'line', x: 'day', y: 'net' } });
    }
    default: return null;
  }
}

/* ---------- storefront event intake ---------- */
const EVT = ['page_view', 'product_view', 'add_to_cart', 'begin_checkout', 'purchase', 'search', 'remove_from_cart'];
const cl = (v, n) => (v == null ? null : String(v).replace(/[^\w\-./:@ ]/g, '').slice(0, n) || null);
/* ---- visitor geo (best-effort, cached per IP) ---- */
const CC = { IN: 'India', US: 'United States', GB: 'United Kingdom', AE: 'United Arab Emirates', CA: 'Canada', AU: 'Australia', SG: 'Singapore', NP: 'Nepal', BD: 'Bangladesh', LK: 'Sri Lanka', PK: 'Pakistan', DE: 'Germany', FR: 'France', SA: 'Saudi Arabia', MY: 'Malaysia', QA: 'Qatar', KW: 'Kuwait', OM: 'Oman', NZ: 'New Zealand' };
const ccName = hc => CC[hc] || (hc && hc.length === 2 ? hc : '');
const isPrivateIp = ip => !ip || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fc|fd)/i.test(ip);
async function saveGeo(ip, country, region, city) {
  try {
    await sql`INSERT INTO geo (ip,country,region,city) VALUES (${ip},${country || 'Unknown'},${region || ''},${city || ''}) ON CONFLICT (ip) DO UPDATE SET country=EXCLUDED.country, region=EXCLUDED.region, city=EXCLUDED.city`;
    await sql`UPDATE events SET country=${country || 'Unknown'}, city=${city || ''} WHERE ip=${ip} AND (country IS NULL OR country='')`;
  } catch (e) { }
}
function geoLookup(ip) {
  return new Promise(resolve => {
    try {
      const http = require('http');
      const req = http.get(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,regionName,city`, { timeout: 2500 }, res => {
        let d = ''; res.on('data', c => d += c); res.on('end', () => { try { const j = JSON.parse(d); resolve(j.status === 'success' ? { country: j.country, region: j.regionName, city: j.city } : null); } catch (e) { resolve(null); } });
      });
      req.on('error', () => resolve(null)); req.on('timeout', () => { req.destroy(); resolve(null); });
    } catch (e) { resolve(null); }
  });
}
function resolveGeo(ip, hc, city) {
  require('./background').later(async () => {
    if (ip && city && ccName(hc)) { await saveGeo(ip, ccName(hc), '', city); return; }
    if (!ip || (await sql`SELECT 1 FROM geo WHERE ip=${ip}`).length) return;
    if (isPrivateIp(ip)) { await saveGeo(ip, ccName(hc) || 'Local', '', ''); return; }
    if (ccName(hc)) { await saveGeo(ip, ccName(hc), '', ''); return; }
    const rr = await geoLookup(ip);
    await saveGeo(ip, rr ? rr.country : 'Unknown', rr ? rr.region : '', rr ? rr.city : '');
  }, 'Visitor location');
}

async function logEvent(b) {
  if (!b || !EVT.includes(b.e) || !/^[a-z0-9]{6,40}$/i.test(String(b.sid || ''))) return false;
  const ip = cl(b.ip, 45);
  const gRows = ip ? await sql`SELECT country, city FROM geo WHERE ip=${ip}` : [];
  const g = gRows.length ? gRows[0] : null;
  /* the host's own location for this request is newer than the one remembered for the IP */
  const country = ccName(b.hc) || (g ? g.country : null), city = b.city || (g && g.country === country ? g.city : null);
  await sql`INSERT INTO events (sid,type,product,path,ref,utm_source,utm_medium,utm_campaign,utm_content,utm_term,device,ip,country,city)
    VALUES (${b.sid},${b.e},${cl(b.p, 40)},${cl(b.path, 60)},${cl(b.ref, 80)},${cl(b.us, 40)},${cl(b.um, 40)},${cl(b.uc, 60)},${cl(b.ux, 80)},${cl(b.ut, 60)},${['mobile', 'desktop', 'tablet'].includes(b.dev) ? b.dev : null},${ip || null},${country},${city})`;
  if (ip && (!g || (b.city && b.city !== g.city))) resolveGeo(ip, b.hc, b.city);
  return true;
}
async function pruneEvents() { await sql.query("DELETE FROM events WHERE at < (NOW() - INTERVAL '30 days')::TEXT", []); }

/* ---------- expenses ---------- */
const EXP_CATS = ['Ads & marketing', 'Influencers', 'Packaging', 'Courier & shipping', 'Stock purchase', 'Salaries', 'Rent & utilities', 'Software & tools', 'Other'];
async function listExpenses(from, to) { return await sql.query('SELECT * FROM expenses WHERE day BETWEEN $1 AND $2 ORDER BY day DESC, id DESC', [from, to]); }
async function addExpense(b) {
  const day = parseDay(b.day) || ymd(new Date());
  const category = EXP_CATS.includes(b.category) ? b.category : 'Other';
  const amount = Math.round(Number(b.amount) * 100) / 100;
  if (!(amount > 0 && amount < 10000000)) { const e = new Error('Enter an amount above ₹0.'); e.status = 400; throw e; }
  const note = String(b.note || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 120) || null;
  const via = ['UPI', 'Cash', 'Card', 'Bank transfer', 'Other'].includes(b.paid_via) ? b.paid_via : null;
  const r = await sql`INSERT INTO expenses (day,category,amount,note,paid_via) VALUES (${day},${category},${amount},${note},${via}) RETURNING id`;
  return { id: r[0].id };
}
async function delExpense(id) { await sql.query('DELETE FROM expenses WHERE id=$1', [Number(id)]); }
async function expenseSummary(from, to) {
  const byCat = (await sql.query('SELECT category, COUNT(*) entries, SUM(amount) amount FROM expenses WHERE day BETWEEN $1 AND $2 GROUP BY category ORDER BY amount DESC', [from, to])).map(x => ({ ...x, amount: round(x.amount) }));
  return { total: round(byCat.reduce((t, x) => t + x.amount, 0)), byCat };
}

/* ---------- daily report (WhatsApp) ---------- */
const fmtINR = n => (n < 0 ? '-' : '') + '₹' + Math.round(Math.abs(n)).toLocaleString('en-IN');
const fmtDay = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
async function daily(dayIn) {
  const day = parseDay(dayIn) || ymd(new Date());
  const list = await ordersIn(day, day), b = await breakdown(list);
  const prevDay = addDays(day, -1), pb = await breakdown(await ordersIn(prevDay, prevDay));
  const kept = list.filter(o => !REVERSED.includes(o.status));
  const cod = kept.filter(o => o.pay_method === 'cod').length, prepaid = kept.length - cod;
  const prods = (await byProduct(list)).filter(p => p.net > 0);
  const ex = await expenseSummary(day, day);
  const monthFrom = day.slice(0, 8) + '01';
  const mb = await breakdown(await ordersIn(monthFrom, day)), mex = await expenseSummary(monthFrom, day);
  const H = await home();
  const data = { day, label: fmtDay(day), sales: b.total, orders: b.orders, kept: kept.length, units: b.units, aov: kept.length ? round(b.total / kept.length) : 0, cod, prepaid,
    cancelled: b.revOrders, prevSales: pb.total, top: prods[0] ? { name: prods[0].name.replace('RIANYA ', ''), units: prods[0].units } : null,
    expenses: ex.total, expensesByCat: ex.byCat, net: round(b.total - ex.total),
    month: { from: monthFrom, sales: mb.total, orders: mb.orders, expenses: mex.total, net: round(mb.total - mex.total) },
    todo: { toPack: H.toPack, codToPack: H.codToPack, inTransit: H.inTransit, low: H.low } };
  const ch = data.prevSales ? Math.round((data.sales - data.prevSales) / data.prevSales * 100) : null;
  const L = [];
  L.push('*RIANYA · Daily report*', '📅 ' + data.label, '');
  L.push('*Sales*');
  L.push(`💰 Total sales: *${fmtINR(data.sales)}*${ch != null ? ` (${ch >= 0 ? '▲' : '▼'} ${Math.abs(ch)}% vs yesterday)` : ''}`);
  L.push(`🛍️ Orders: ${data.orders}${data.cancelled ? ` (${data.cancelled} cancelled/returned)` : ''} · Units: ${data.units}`);
  if (data.kept) L.push(`💵 COD ${cod} · Prepaid ${prepaid} · Avg order ${fmtINR(data.aov)}`);
  if (data.top) L.push(`⭐ Top product: ${data.top.name} (${data.top.units} units)`);
  L.push('');
  L.push('*Expenses*');
  L.push(`💸 Today: ${fmtINR(data.expenses)} · Net: ${fmtINR(data.net)}`);
  L.push('');
  L.push(`*${day.slice(0, 7)} so far*`);
  L.push(`📊 Sales ${fmtINR(data.month.sales)} · Expenses ${fmtINR(data.month.expenses)} · Net ${fmtINR(data.month.net)}`);
  const todo = [];
  if (data.todo.toPack) todo.push(`📦 ${data.todo.toPack} to pack (${data.todo.codToPack} COD)`);
  if (data.todo.inTransit) todo.push(`🚚 ${data.todo.inTransit} in transit`);
  if (data.todo.low && data.todo.low.length) todo.push('⚠️ Low stock: ' + data.todo.low.map(p => `${p.name.replace(/^(Hydrating|Radiance|Silk-Shield) /, '')} (${p.stock})`).join(', '));
  if (todo.length) { L.push('', '*To do*', ...todo); }
  data.text = L.join('\n');
  /* one-line values for the WhatsApp Business template (template parameters cannot contain new lines) */
  data.params = [data.label, fmtINR(data.sales), String(data.orders), `COD ${cod} / Prepaid ${prepaid}`, fmtINR(data.expenses), fmtINR(data.net), fmtINR(data.month.sales), fmtINR(data.month.expenses), fmtINR(data.month.net)];
  return data;
}

/* fill state for existing orders once */
(async () => { try { const rows = await sql`SELECT id, pincode FROM orders WHERE state IS NULL`; for (const o of rows) await sql`UPDATE orders SET state=${stateOf(o.pincode)} WHERE id=${o.id}`; } catch(e) {} })();

module.exports = { EXP_CATS, listExpenses, addExpense, delExpense, expenseSummary, daily, ymd, cfg, saveCfg, stateOf, range, overview, home, inventory, customers, discounts, delivery, gst, profit, LIB, runReport, logEvent, pruneEvents, breakdown, ordersIn, live, abandoned, dismissDraft };
