'use strict';
/* Delhivery booking from the admin: create the shipment (AWB comes back and is saved on the order),
   get the shipping label, request a pickup, cancel a booking, check a pincode.
   Uses the same DELHIVERY_TOKEN as tracking. Nothing here runs by itself: every booking is a button press. */
const { db, getSetting, setSetting } = require('./db');

const BASE = () => String(process.env.DELHIVERY_BASE || 'https://track.delhivery.com').replace(/\/$/, '');
const TOKEN = () => String(process.env.DELHIVERY_TOKEN || '').trim();
const HDR = () => ({ Authorization: 'Token ' + TOKEN(), Accept: 'application/json' });

db.exec(`CREATE TABLE IF NOT EXISTS courier_bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  order_id TEXT, kind TEXT NOT NULL, ok INTEGER NOT NULL, waybill TEXT, info TEXT
)`);

const DEF = { pickup: '', perUnit: 120, pack: 80, l: 16, b: 12, h: 8, hsn: '3304', mode: 'Surface' };
function cfg() { let s = {}; try { s = JSON.parse(getSetting('dlv_book') || '{}'); } catch (e) { } return { ...DEF, ...s }; }
function saveCfg(b) {
  const c = cfg(), num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return n >= lo && n <= hi ? n : d; };
  const out = {
    pickup: b.pickup != null ? String(b.pickup).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 80) : c.pickup,
    perUnit: num(b.perUnit, 1, 5000, c.perUnit), pack: num(b.pack, 0, 5000, c.pack),
    l: num(b.l, 1, 200, c.l), b: num(b.b, 1, 200, c.b), h: num(b.h, 1, 200, c.h),
    hsn: b.hsn != null ? (String(b.hsn).replace(/\D/g, '').slice(0, 8) || c.hsn) : c.hsn,
    mode: b.mode === 'Express' ? 'Express' : 'Surface'
  };
  setSetting('dlv_book', JSON.stringify(out)); return out;
}
const ready = () => !!TOKEN() && !!cfg().pickup;
const log = (order, kind, ok, waybill, info) => db.prepare('INSERT INTO courier_bookings (order_id,kind,ok,waybill,info) VALUES (?,?,?,?,?)').run(order || null, kind, ok ? 1 : 0, waybill || null, String(info || '').slice(0, 500));
const err = (m, c = 400) => { const e = new Error(m); e.status = c; return e; };
const txt = v => String(v == null ? '' : v).replace(/[&#%;\\]/g, ' ').replace(/\s+/g, ' ').trim();

function content(k, d) { try { const C = require('./content'), o = C.overrides(); const v = o[k] != null && o[k] !== '' ? o[k] : (C.SCHEMA.fields[k] || {}).d; return v != null && v !== '' ? v : d; } catch (e) { return d; } }
function units(o) { return JSON.parse(o.items || '[]').reduce((t, i) => t + (Number(i.q) || 1), 0); }
function weight(o) { const c = cfg(); return units(o) * c.perUnit + c.pack; }

async function call(method, path, body, form) {
  if (!TOKEN()) throw err('Delhivery is not connected. Add DELHIVERY_TOKEN in Hostinger first.');
  const opt = { method, headers: HDR(), signal: AbortSignal.timeout(20000) };
  if (body) {
    if (form) { opt.headers['Content-Type'] = 'application/x-www-form-urlencoded'; opt.body = 'format=json&data=' + encodeURIComponent(JSON.stringify(body)); }
    else { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  }
  let r;
  try { r = await fetch(BASE() + path, opt); } catch (e) { throw err('Could not reach Delhivery. Please try again in a minute.', 502); }
  const raw = await r.text();
  if (r.status === 401 || r.status === 403) throw err('Delhivery did not accept the token. Check DELHIVERY_TOKEN in Hostinger.', 502);
  let d = null; try { d = JSON.parse(raw); } catch (e) { }
  if (!r.ok && !d) throw err(`Delhivery replied with an error (${r.status}). ${raw.slice(0, 160)}`, 502);
  return { status: r.status, d, raw };
}

function remarks(d, p) {
  const bits = [];
  if (p && p.remarks) bits.push(...[].concat(p.remarks));
  if (d && d.rmk) bits.push(d.rmk);
  if (d && d.error) bits.push(d.error);
  return bits.filter(Boolean).map(x => String(x)).join(' · ').slice(0, 300) || 'Delhivery did not accept this booking.';
}

/* the shipment we send to Delhivery for one order */
function payload(o) {
  const c = cfg(), items = JSON.parse(o.items || '[]'), cod = o.pay_method === 'cod';
  let state = ''; try { state = require('./reports').stateOf(o.pincode); } catch (e) { }
  return {
    shipments: [{
      name: txt(o.customer_name), add: txt(o.address), pin: String(o.pincode), city: txt(o.city), state: state === 'Other' ? '' : state, country: 'India',
      phone: String(o.customer_phone), order: o.id, payment_mode: cod ? 'COD' : 'Pre-paid',
      cod_amount: cod ? Math.round(o.total) : 0, total_amount: Math.round(o.total),
      products_desc: txt(items.map(i => `${i.name} x${i.q}`).join(', ')).slice(0, 200), quantity: String(units(o)), hsn_code: c.hsn,
      seller_name: txt(content('biz.name', 'RIANYA Beauty and Lifestyle')), seller_add: txt(content('biz.addr', '')), seller_gst_tin: String(content('biz.gstin', '')).trim(), seller_inv: o.id,
      order_date: String(o.created_at || '').replace(' ', 'T'), weight: String(weight(o)),
      shipment_length: String(c.l), shipment_width: String(c.b), shipment_height: String(c.h), shipping_mode: c.mode, address_type: 'home', waybill: ''
    }],
    pickup_location: { name: c.pickup }
  };
}

function preview(o) {
  const c = cfg();
  return { ready: ready(), token: !!TOKEN(), pickup: c.pickup, weight: weight(o), box: `${c.l} × ${c.b} × ${c.h} cm`, mode: c.mode, cod: o.pay_method === 'cod', amount: Math.round(o.total) };
}

async function book(id) {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if (!o) throw err('Order not found.', 404);
  if (!['confirmed', 'packed'].includes(o.status)) throw err('Only new or packed orders can be booked.');
  if (String(o.awb || '').trim()) throw err('This order already has an AWB number (' + o.awb + ').');
  if (o.pay_method !== 'cod' && o.payment_status !== 'PAID') throw err('This online order is not paid yet, so it cannot be booked.');
  if (!cfg().pickup) throw err('Add your Delhivery pickup location name first (Delhivery tracking page → Booking settings).');
  const { d, raw } = await call('POST', '/api/cmu/create.json', payload(o), true);
  const p = d && Array.isArray(d.packages) ? d.packages[0] : null;
  const ok = !!(p && p.waybill && /success/i.test(String(p.status || 'success')) && d.success !== false);
  if (!ok) { const m = remarks(d, p); log(o.id, 'book', false, null, m || raw.slice(0, 300)); throw err('Delhivery: ' + m, 400); }
  const wb = String(p.waybill).trim();
  db.prepare("UPDATE orders SET courier='Delhivery', awb=?, tracking_url=NULL WHERE id=?").run(wb, o.id);
  const admin = require('./routes/admin');
  if (o.status === 'confirmed') admin.setStatus(o.id, 'packed', 'Booked with Delhivery · AWB ' + wb);
  else require('./store').addEvent(o.id, 'packed', 'Booked with Delhivery · AWB ' + wb);
  log(o.id, 'book', true, wb, p.sort_code ? 'Sort code ' + p.sort_code : '');
  return { ok: true, waybill: wb };
}

async function labelLink(id) {
  const o = db.prepare('SELECT id,awb,courier FROM orders WHERE id=?').get(id);
  if (!o || !o.awb || !/delhivery/i.test(o.courier || '')) throw err('This order has no Delhivery AWB yet.');
  const { d } = await call('GET', `/api/p/packing_slip?wbns=${encodeURIComponent(o.awb)}&pdf=true`);
  const p = d && Array.isArray(d.packages) ? d.packages[0] : null;
  const url = p && (p.pdf_download_link || p.pdf_link);
  if (!url || !/^https:\/\//.test(url)) throw err('Delhivery did not send a label yet. You can also print it from your Delhivery One panel (Orders → Ready to ship).', 502);
  return { url };
}

async function cancel(id) {
  const o = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  if (!o || !o.awb || !/delhivery/i.test(o.courier || '')) throw err('This order has no Delhivery booking.');
  if (!['confirmed', 'packed'].includes(o.status)) throw err('This parcel has already left. Ask Delhivery support to stop it.');
  const { d } = await call('POST', '/api/p/edit', { waybill: o.awb, cancellation: 'true' });
  const ok = d && (d.status === true || /cancel/i.test(String(d.remark || d.remarks || '')) && d.status !== false);
  if (!ok) { const m = (d && (d.remark || d.error || d.remarks)) || 'Delhivery did not cancel it.'; log(o.id, 'cancel', false, o.awb, m); throw err('Delhivery: ' + m); }
  db.prepare("UPDATE orders SET awb=NULL WHERE id=?").run(o.id);
  require('./store').addEvent(o.id, o.status, 'Delhivery booking cancelled (AWB ' + o.awb + ')');
  log(o.id, 'cancel', true, o.awb, '');
  return { ok: true };
}

async function pickup(b) {
  const c = cfg(); if (!c.pickup) throw err('Add your Delhivery pickup location name first.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : null;
  const time = /^\d{2}:\d{2}$/.test(b.time || '') ? b.time + ':00' : null;
  const n = Math.max(1, Math.min(500, parseInt(b.count, 10) || 0));
  if (!date || !time) throw err('Choose a pickup date and time.');
  const { d, raw } = await call('POST', '/fm/request/new/', { pickup_time: time, pickup_date: date, pickup_location: c.pickup, expected_package_count: n });
  const pid = d && (d.pickup_id || d.pickupId || (d.data && d.data.pickup_id));
  if (!pid) { const m = (d && (d.error || d.message || (d.pr_exist && 'A pickup is already booked for this date.') || JSON.stringify(d).slice(0, 200))) || raw.slice(0, 200); log(null, 'pickup', false, null, m); throw err('Delhivery: ' + m); }
  log(null, 'pickup', true, String(pid), `${date} ${time.slice(0, 5)} · ${n} parcel${n > 1 ? 's' : ''}`);
  return { ok: true, pickupId: pid };
}

async function pincode(pin) {
  if (!/^[1-9]\d{5}$/.test(String(pin || ''))) throw err('Enter a 6-digit pincode.');
  const { d } = await call('GET', `/c/api/pin-codes/json/?filter_codes=${pin}`);
  const x = d && Array.isArray(d.delivery_codes) && d.delivery_codes[0] && d.delivery_codes[0].postal_code;
  if (!x) return { pin, ok: false };
  return { pin, ok: true, city: x.city || x.district || '', state: x.state_code || '', cod: x.cod === 'Y', prepaid: x.pre_paid === 'Y', pickup: x.pickup === 'Y' };
}

function status() {
  const c = cfg();
  const packed = db.prepare("SELECT COUNT(*) n FROM orders WHERE status='packed' AND courier LIKE '%elhivery%' AND awb IS NOT NULL AND awb<>''").get().n;
  return { token: !!TOKEN(), ready: ready(), cfg: c, packed, log: db.prepare('SELECT * FROM courier_bookings ORDER BY id DESC LIMIT 15').all() };
}

module.exports = { cfg, saveCfg, ready, preview, book, labelLink, cancel, pickup, pincode, status, payload };
