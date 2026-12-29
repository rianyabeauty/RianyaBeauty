'use strict';
const { sql, getSetting, setSetting } = require('./db');

const TOKEN = () => String(process.env.DELHIVERY_TOKEN || '').trim();
const BASE = () => (process.env.DELHIVERY_BASE || 'https://track.delhivery.com').replace(/\/$/, '');
const HDR = () => ({ Authorization: 'Token ' + TOKEN() });

const DEF = { pickup: '', perUnit: 120, pack: 80, l: 16, b: 12, h: 8, hsn: '3304', mode: 'Surface', auto: true };
async function cfg() { let s = {}; try { s = JSON.parse(await getSetting('dlv_book') || '{}'); } catch (e) { } return { ...DEF, ...s }; }
async function saveCfg(b) {
  const c = await cfg(), num = (v, lo, hi, d) => { const n = Math.round(Number(v)); return n >= lo && n <= hi ? n : d; };
  const out = {
    pickup: b.pickup != null ? String(b.pickup).replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 80) : c.pickup,
    perUnit: num(b.perUnit, 1, 5000, c.perUnit), pack: num(b.pack, 0, 5000, c.pack),
    l: num(b.l, 1, 200, c.l), b: num(b.b, 1, 200, c.b), h: num(b.h, 1, 200, c.h),
    hsn: b.hsn != null ? (String(b.hsn).replace(/\D/g, '').slice(0, 8) || c.hsn) : c.hsn,
    mode: b.mode === 'Express' ? 'Express' : 'Surface',
    auto: b.auto != null ? !!b.auto : c.auto
  };
  await setSetting('dlv_book', JSON.stringify(out)); return out;
}
const ready = async () => !!TOKEN() && !!(await cfg()).pickup;
const log = async (order, kind, ok, waybill, info) => { try { await sql`INSERT INTO courier_bookings (order_id,kind,ok,waybill,info) VALUES (${order||null},${kind},${ok?1:0},${waybill||null},${String(info||'').slice(0,500)})`; } catch(e) {} };
const err = (m, c = 400) => { const e = new Error(m); e.status = c; return e; };
const txt = v => String(v == null ? '' : v).replace(/[&#%;\\]/g, ' ').replace(/\s+/g, ' ').trim();

async function content(k, d) { try { const C = require('./content'), o = await C.overrides(); const v = o[k] != null && o[k] !== '' ? o[k] : (C.SCHEMA.fields[k] || {}).d; return v != null && v !== '' ? v : d; } catch (e) { return d; } }
function units(o) { return JSON.parse(o.items || '[]').reduce((t, i) => t + (Number(i.q) || 1), 0); }
async function weight(o) { const c = await cfg(); return units(o) * c.perUnit + c.pack; }

/* box size (cm) and weight (g) typed on one order; without it the default box from Booking settings is used */
function parseBox(b) {
  if (!b || ['l', 'b', 'h', 'gm'].every(k => b[k] == null || b[k] === '')) return null;
  const num = (v, hi, what) => { const n = Math.round(Number(v) * 10) / 10; if (!(n > 0 && n <= hi)) throw err(`Enter a correct ${what} (more than 0, up to ${hi}).`); return n; };
  return { l: num(b.l, 200, 'box length in cm'), b: num(b.b, 200, 'box width in cm'), h: num(b.h, 200, 'box height in cm'), gm: Math.max(1, Math.round(num(b.gm, 50000, 'weight in grams'))) };
}
async function boxOf(o) {
  try { const s = JSON.parse(await getSetting('dlv_box:' + o.id) || 'null'); if (s && s.l && s.b && s.h && s.gm) return s; } catch (e) { }
  const c = await cfg(); return { l: c.l, b: c.b, h: c.h, gm: await weight(o) };
}
const saveBox = (id, x) => setSetting('dlv_box:' + id, JSON.stringify(x));
const boxText = x => `${x.l} × ${x.b} × ${x.h} cm · ${x.gm} g`;

async function call(method, path, body, form) {
  if (!TOKEN()) throw err('Delhivery is not connected. Add DELHIVERY_TOKEN in Hostinger first.');
  const opt = { method, headers: HDR(), signal: AbortSignal.timeout(20000) };
  if (body) {
    if (form) { opt.headers['Content-Type'] = 'application/x-www-form-urlencoded'; opt.body = 'format=json&data=' + encodeURIComponent(JSON.stringify(body)); }
    else { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  }
  if (path === '/api/p/edit') opt.headers.Accept = 'application/json';
  let r;
  try { r = await fetch(BASE() + path, opt); } catch (e) { throw err('Could not reach Delhivery. Please try again in a minute.', 502); }
  const raw = await r.text();
  if (r.status === 401 || r.status === 403) throw err('Delhivery did not accept the token. Check DELHIVERY_TOKEN in Hostinger.', 502);
  let d = null; try { d = JSON.parse(raw); } catch (e) { }
  if (!r.ok && !d) throw err(`Delhivery replied with an error (${r.status}). ${raw.slice(0, 160)}`, 502);
  return { status: r.status, d, raw };
}

/* Delhivery's edit/cancel reply can be JSON or XML, and "status" can be true, "True" or "Success".
   ok: true = done, false = refused, null = the reply does not say */
function editReply({ status, d, raw }) {
  const tag = k => { const m = String(raw || '').match(new RegExp('<' + k + '[^>]*>([^<]*)</' + k + '>', 'i')); return m ? m[1].trim() : ''; };
  const get = k => { const v = d && typeof d === 'object' ? d[k] : tag(k); return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v).trim(); };
  const st = get('status'), bad = /^(|false|null|none|\[\]|\{\})$/i.test(get('error')) ? '' : get('error');
  const ok = status >= 400 || bad || /^(false|fail|failed|failure|error)$/i.test(st) ? false : /^(true|success)$/i.test(st) ? true : null;
  return { ok, msg: bad || get('remark') || get('remarks') || get('rmk') || '' };
}

function remarks(d, p) {
  const bits = [];
  if (p && p.remarks) bits.push(...[].concat(p.remarks));
  if (d && d.rmk) bits.push(d.rmk);
  if (d && d.error) bits.push(d.error);
  return bits.filter(Boolean).map(x => String(x)).join(' · ').slice(0, 300) || 'Delhivery did not accept this booking.';
}

/* the shipment we send to Delhivery for one order */
async function payload(o, box) {
  const x = box || await boxOf(o), c = await cfg(), items = JSON.parse(o.items || '[]'), cod = o.pay_method === 'cod';
  let state = ''; try { state = require('./reports').stateOf(o.pincode); } catch (e) { }
  return {
    shipments: [{
      name: txt(o.customer_name), add: txt(o.address), pin: String(o.pincode), city: txt(o.city), state: state === 'Other' ? '' : state, country: 'India',
      phone: String(o.customer_phone), order: o.id, payment_mode: cod ? 'COD' : 'Pre-paid',
      cod_amount: cod ? Math.round(o.total) : 0, total_amount: Math.round(o.total),
      products_desc: txt(items.map(i => `${i.name} x${i.q}`).join(', ')).slice(0, 200), quantity: String(units(o)), hsn_code: c.hsn,
      seller_name: txt(await content('biz.name', 'RIANYA Beauty and Lifestyle')), seller_add: txt(await content('biz.addr', '')), seller_gst_tin: String(await content('biz.gstin', '')).trim(), seller_inv: o.id,
      order_date: String(o.created_at || '').replace(' ', 'T'), weight: String(x.gm),
      shipment_length: String(x.l), shipment_width: String(x.b), shipment_height: String(x.h), shipping_mode: c.mode, address_type: 'home', waybill: ''
    }],
    pickup_location: { name: c.pickup }
  };
}

async function preview(o) {
  const c = await cfg(), x = await boxOf(o);
  return { ready: await ready(), token: !!TOKEN(), pickup: c.pickup, weight: x.gm, box: `${x.l} × ${x.b} × ${x.h} cm`, dims: x, mode: c.mode, cod: o.pay_method === 'cod', amount: Math.round(o.total) };
}

async function book(id, auto, input) {
  const typed = parseBox(input);
  const o = (await sql`SELECT * FROM orders WHERE id=${id}`)[0];
  if (!o) throw err('Order not found.', 404);
  if (!['confirmed', 'packed'].includes(o.status)) throw err('Only new or packed orders can be booked.');
  if (String(o.awb || '').trim()) throw err('This order already has an AWB number (' + o.awb + ').');
  if (o.pay_method !== 'cod' && o.payment_status !== 'PAID') throw err('This online order is not paid yet, so it cannot be booked.');
  const c = await cfg();
  if (!c.pickup) throw err('Add your Delhivery pickup location name first (Delhivery tracking page → Booking settings).');
  const box = typed || await boxOf(o);
  const { d, raw } = await call('POST', '/api/cmu/create.json', await payload(o, box), true);
  const p = d && Array.isArray(d.packages) ? d.packages[0] : null;
  const ok = !!(p && p.waybill && /success/i.test(String(p.status || 'success')) && d.success !== false);
  if (!ok) { const m = remarks(d, p); await log(o.id, 'book', false, null, m || raw.slice(0, 300)); const e = err('Delhivery: ' + m, 400); e.logged = true; throw e; }
  const wb = String(p.waybill).trim();
  await sql`UPDATE orders SET courier='Delhivery', awb=${wb}, tracking_url=NULL WHERE id=${o.id}`;
  try { await saveBox(o.id, box); } catch (e) { console.error('Box size not saved for ' + o.id + ':', e.message); }
  const admin = require('./routes/admin');
  /* booked by itself: nobody has packed it yet, so it stays under New */
  if (auto) await require('./store').addEvent(o.id, o.status, 'Booked with Delhivery · AWB ' + wb);
  else if (o.status === 'confirmed') await admin.setStatus(o.id, 'packed', 'Booked with Delhivery · AWB ' + wb);
  else await require('./store').addEvent(o.id, 'packed', 'Booked with Delhivery · AWB ' + wb);
  await log(o.id, 'book', true, wb, boxText(box) + (p.sort_code ? ' · Sort code ' + p.sort_code : ''));
  return { ok: true, waybill: wb };
}

/* Called once for each new COD order and each newly paid online order.
   Never throws: the order itself is safe even if Delhivery refuses the booking.
   Failures show in admin → Delhivery tracking → Recent bookings, and the
   "Book with Delhivery" button on the order still works. */
async function autoBook(id) {
  try {
    if (!(await cfg()).auto) return;
    const o = (await sql`SELECT pay_method FROM orders WHERE id=${id}`)[0];
    const CF = require('./cashfree');
    if (o && o.pay_method !== 'cod' && (CF.isMock() || CF.mode() !== 'production')) return; // test payments must not create real shipments
    await book(id, true);
  } catch (e) {
    console.error('Delhivery auto booking failed for ' + id + ':', e.message);
    if (!e.logged) await log(id, 'book', false, null, e.message);
  }
}

/* change box size and weight on a parcel that already has an AWB but has not left yet */
async function updateBox(id, input) {
  const box = parseBox(input);
  if (!box) throw err('Enter the box size and weight.');
  const o = (await sql`SELECT * FROM orders WHERE id=${id}`)[0];
  if (!o || !o.awb || !/delhivery/i.test(o.courier || '')) throw err('This order has no Delhivery booking.');
  if (!['confirmed', 'packed'].includes(o.status)) throw err('This parcel has already left, so its box size cannot be changed.');
  const x = await call('POST', '/api/p/edit', { waybill: o.awb, shipment_length: box.l, shipment_width: box.b, shipment_height: box.h, gm: box.gm });
  const { ok, msg } = editReply(x);
  if (!ok) {
    await log(o.id, 'box', false, o.awb, msg || 'Reply: ' + (x.raw.slice(0, 300) || 'empty'));
    throw err(ok === false ? 'Delhivery: ' + (msg || 'the box size was not changed.') : 'Delhivery did not clearly confirm the change. Please check the box size in Delhivery One.');
  }
  await saveBox(o.id, box);
  await log(o.id, 'box', true, o.awb, boxText(box));
  return { ok: true, box };
}

async function labelLink(id) {
  const o = (await sql`SELECT id,awb,courier FROM orders WHERE id=${id}`)[0];
  if (!o || !o.awb || !/delhivery/i.test(o.courier || '')) throw err('This order has no Delhivery AWB yet.');
  const { d } = await call('GET', `/api/p/packing_slip?wbns=${encodeURIComponent(o.awb)}&pdf=true`);
  const p = d && Array.isArray(d.packages) ? d.packages[0] : null;
  const url = p && (p.pdf_download_link || p.pdf_link);
  if (!url || !/^https:\/\//.test(url)) throw err('Delhivery did not send a label yet. You can also print it from your Delhivery One panel (Orders → Ready to ship).', 502);
  return { url };
}

async function cancel(id) {
  const o = (await sql`SELECT * FROM orders WHERE id=${id}`)[0];
  if (!o || !o.awb || !/delhivery/i.test(o.courier || '')) throw err('This order has no Delhivery booking.');
  if (!['confirmed', 'packed'].includes(o.status)) throw err('This parcel has already left. Ask Delhivery support to stop it.');
  let ok = false, m = '';
  try { const x = await call('POST', '/api/p/edit', { waybill: o.awb, cancellation: 'true' }), e = editReply(x); ok = e.ok === true; m = e.msg || (ok ? '' : 'Reply: ' + (x.raw.slice(0, 300) || 'empty')); }
  catch (e) { m = e.message; }
  /* not clearly confirmed: ask Delhivery's tracking whether the parcel is cancelled */
  for (let i = 0; !ok && i < 2; i++) {
    if (i) await new Promise(r => setTimeout(r, 2000));
    try { ok = await require('./delhivery').isCancelled(o.awb); } catch (e) { }
  }
  if (!ok) { await log(o.id, 'cancel', false, o.awb, m); throw err('Delhivery did not cancel it. ' + m); }
  await sql`UPDATE orders SET awb=NULL WHERE id=${o.id}`;
  await require('./store').addEvent(o.id, o.status, 'Delhivery booking cancelled (AWB ' + o.awb + ')');
  await log(o.id, 'cancel', true, o.awb, '');
  return { ok: true };
}

async function pickup(b) {
  const c = await cfg(); if (!c.pickup) throw err('Add your Delhivery pickup location name first.');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(b.date || '') ? b.date : null;
  const time = /^\d{2}:\d{2}$/.test(b.time || '') ? b.time + ':00' : null;
  const n = Math.max(1, Math.min(500, parseInt(b.count, 10) || 0));
  if (!date || !time) throw err('Choose a pickup date and time.');
  const { d, raw } = await call('POST', '/fm/request/new/', { pickup_time: time, pickup_date: date, pickup_location: c.pickup, expected_package_count: n });
  const pid = d && (d.pickup_id || d.pickupId || (d.data && d.data.pickup_id));
  if (!pid) { const m = (d && (d.error || d.message || (d.pr_exist && 'A pickup is already booked for this date.') || JSON.stringify(d).slice(0, 200))) || raw.slice(0, 200); await log(null, 'pickup', false, null, m); throw err('Delhivery: ' + m); }
  await log(null, 'pickup', true, String(pid), `${date} ${time.slice(0, 5)} · ${n} parcel${n > 1 ? 's' : ''}`);
  return { ok: true, pickupId: pid };
}

async function pincode(pin) {
  if (!/^[1-9]\d{5}$/.test(String(pin || ''))) throw err('Enter a 6-digit pincode.');
  const { d } = await call('GET', `/c/api/pin-codes/json/?filter_codes=${pin}`);
  const x = d && Array.isArray(d.delivery_codes) && d.delivery_codes[0] && d.delivery_codes[0].postal_code;
  if (!x) return { pin, ok: false };
  return { pin, ok: true, city: x.city || x.district || '', state: x.state_code || '', cod: x.cod === 'Y', prepaid: x.pre_paid === 'Y', pickup: x.pickup === 'Y' };
}

async function status() {
  const c = await cfg();
  const packed = parseInt((await sql`SELECT COUNT(*) n FROM orders WHERE status='packed' AND courier LIKE '%elhivery%' AND awb IS NOT NULL AND awb<>''`)[0].n);
  return { token: !!TOKEN(), ready: await ready(), cfg: c, packed, log: await sql`SELECT * FROM courier_bookings ORDER BY id DESC LIMIT 15` };
}

module.exports = { cfg, saveCfg, ready, preview, book, updateBox, autoBook, labelLink, cancel, pickup, pincode, status, payload };
