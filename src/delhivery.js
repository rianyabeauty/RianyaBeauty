'use strict';
/* Delhivery live tracking (Pull API).
   GET https://track.delhivery.com/api/v1/packages/json/?waybill=<awb,awb>&token=<token>
   Env: DELHIVERY_TOKEN (API token from the Delhivery One panel)
        DELHIVERY_BASE  optional, defaults to production (https://track.delhivery.com)
   Every 30 minutes it checks open Delhivery parcels and moves the order forward:
   in transit → Shipped, out for delivery → Out for delivery, delivered → Delivered, RTO → RTO. */
const { db } = require('./db');

db.exec(`
CREATE TABLE IF NOT EXISTS courier_track (
  order_id TEXT PRIMARY KEY,
  awb TEXT, status TEXT, status_type TEXT, location TEXT, status_at TEXT,
  instructions TEXT, scans TEXT, checked_at INTEGER, error TEXT
);
CREATE TABLE IF NOT EXISTS courier_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT DEFAULT (datetime('now')), checked INTEGER, changed INTEGER, info TEXT
);`);

const BASE = () => String(process.env.DELHIVERY_BASE || 'https://track.delhivery.com').replace(/\/$/, '');
const TOKEN = () => String(process.env.DELHIVERY_TOKEN || '').trim();
const configured = () => !!TOKEN();
const OPEN = ['confirmed', 'packed', 'shipped', 'out_for_delivery'];
const isDelhivery = o => /delhivery/i.test(o.courier || '') && !!String(o.awb || '').trim();
const RANK = { confirmed: 0, packed: 1, shipped: 2, out_for_delivery: 3, delivered: 4 };

/* Delhivery status → our order status (null = leave as it is) */
function mapStatus(type, status) {
  const t = String(type || '').toUpperCase(), s = String(status || '').toLowerCase();
  if (t === 'DL') return /rto|return/.test(s) ? 'rto' : 'delivered';
  if (t === 'RT') return 'rto';
  if (/^rto|returned to origin/.test(s)) return 'rto';
  if (t === 'UD') {
    if (/dispatched|out for delivery/.test(s)) return 'out_for_delivery';
    if (/in transit|pending|reached|picked up/.test(s)) return 'shipped';
    return null; // Manifested / Not Picked: not moving yet
  }
  if (/^delivered/.test(s)) return 'delivered';
  return null;
}
function label(type, status) {
  const m = mapStatus(type, status);
  return { delivered: 'Delivered', out_for_delivery: 'Out for delivery', shipped: 'In transit', rto: 'Returning to us' }[m] || String(status || 'Booked with Delhivery');
}

async function fetchWaybills(awbs) {
  const url = `${BASE()}/api/v1/packages/json/?waybill=${encodeURIComponent(awbs.join(','))}&token=${encodeURIComponent(TOKEN())}`;
  const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 12000);
  try {
    const r = await fetch(url, { headers: { Authorization: 'Token ' + TOKEN(), Accept: 'application/json' }, signal: ctl.signal });
    const txt = await r.text();
    if (r.status === 401 || /couldn.?t be authenticated/i.test(txt)) throw new Error('Delhivery did not accept the API token.');
    if (!r.ok) throw new Error('Delhivery replied ' + r.status);
    let d; try { d = JSON.parse(txt); } catch (e) { throw new Error('Unexpected reply from Delhivery.'); }
    const out = {};
    (d.ShipmentData || []).forEach(x => { const s = x && x.Shipment; if (s && s.AWB) out[String(s.AWB)] = s; });
    return out;
  } finally { clearTimeout(tm); }
}

/* save the latest scan and move the order forward; returns true if the order status changed */
function apply(o, s) {
  const st = s.Status || {};
  const scans = (s.Scans || []).map(x => x.ScanDetail || x).filter(Boolean).map(x => ({ at: x.ScanDateTime || x.StatusDateTime || '', scan: x.Scan || '', type: x.ScanType || '', loc: x.ScannedLocation || '', note: x.Instructions || '' }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 25);
  db.prepare(`INSERT INTO courier_track (order_id, awb, status, status_type, location, status_at, instructions, scans, checked_at, error) VALUES (?,?,?,?,?,?,?,?,?,NULL)
    ON CONFLICT(order_id) DO UPDATE SET awb=excluded.awb, status=excluded.status, status_type=excluded.status_type, location=excluded.location, status_at=excluded.status_at, instructions=excluded.instructions, scans=excluded.scans, checked_at=excluded.checked_at, error=NULL`)
    .run(o.id, o.awb, st.Status || '', st.StatusType || '', st.StatusLocation || '', st.StatusDateTime || '', st.Instructions || '', JSON.stringify(scans), Date.now());
  const to = mapStatus(st.StatusType, st.Status);
  if (!to || to === o.status || !OPEN.includes(o.status)) return false;
  if (to !== 'rto' && (RANK[to] || 0) <= (RANK[o.status] || 0)) return false;
  const setStatus = require('./routes/admin').setStatus;
  return setStatus(o.id, to, `Delhivery: ${st.Status || ''}${st.StatusLocation ? ' · ' + st.StatusLocation : ''}`.trim());
}

let running = false;
/* check open Delhivery parcels. ids = only these orders (optional). */
async function sync(ids) {
  if (!configured()) return { ok: false, reason: 'Delhivery API token is not set up yet.' };
  if (running) return { ok: false, reason: 'A check is already running. Try again in a minute.' };
  running = true;
  let checked = 0, changed = 0; const errors = [];
  try {
    const rows = ids && ids.length
      ? db.prepare(`SELECT * FROM orders WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids)
      : db.prepare(`SELECT * FROM orders WHERE status IN (${OPEN.map(() => '?').join(',')}) AND awb IS NOT NULL AND awb <> '' AND created_at >= datetime('now','-60 days')`).all(...OPEN);
    const list = rows.filter(isDelhivery);
    for (let i = 0; i < list.length; i += 25) {
      const part = list.slice(i, i + 25);
      try {
        const got = await fetchWaybills(part.map(o => String(o.awb).trim()));
        part.forEach(o => {
          const s = got[String(o.awb).trim()];
          checked++;
          if (s) { if (apply(o, s)) changed++; }
          else db.prepare(`INSERT INTO courier_track (order_id, awb, checked_at, error) VALUES (?,?,?,?) ON CONFLICT(order_id) DO UPDATE SET checked_at=excluded.checked_at, error=excluded.error`).run(o.id, o.awb, Date.now(), 'Delhivery has no record of this tracking number yet.');
        });
      } catch (e) { errors.push(e.message); }
    }
    db.prepare('INSERT INTO courier_sync_log (checked, changed, info) VALUES (?,?,?)').run(checked, changed, errors.length ? errors[0].slice(0, 200) : null);
    db.prepare('DELETE FROM courier_sync_log WHERE id NOT IN (SELECT id FROM courier_sync_log ORDER BY id DESC LIMIT 300)').run();
    return errors.length && !checked ? { ok: false, reason: errors[0], checked, changed } : { ok: true, checked, changed, warning: errors[0] || null };
  } finally { running = false; }
}

/* for the customer Track page: refresh one order if the last check is older than 15 minutes */
async function fresh(o) {
  if (!configured() || !isDelhivery(o)) return;
  const t = db.prepare('SELECT checked_at FROM courier_track WHERE order_id=?').get(o.id);
  if (t && Date.now() - (t.checked_at || 0) < 15 * 60000) return;
  if (!OPEN.includes(o.status) && t) return;
  await Promise.race([sync([o.id]), new Promise(r => setTimeout(r, 6000))]).catch(() => { });
}
function latest(orderId) {
  const t = db.prepare('SELECT * FROM courier_track WHERE order_id=?').get(orderId);
  if (!t || (!t.status && !t.error)) return null;
  let scans = []; try { scans = JSON.parse(t.scans || '[]'); } catch (e) { }
  return { status: t.status, label: label(t.status_type, t.status), location: t.location, at: t.status_at, note: t.instructions, scans: scans.slice(0, 6), checkedAt: t.checked_at, error: t.error };
}
function adminStatus() {
  return { configured: configured(), base: BASE(),
    open: db.prepare(`SELECT COUNT(*) n FROM orders WHERE status IN (${OPEN.map(() => '?').join(',')}) AND courier LIKE '%elhivery%' AND awb IS NOT NULL AND awb <> ''`).get(...OPEN).n,
    log: db.prepare('SELECT * FROM courier_sync_log ORDER BY id DESC LIMIT 20').all(),
    recent: db.prepare(`SELECT t.order_id, t.awb, t.status, t.location, t.status_at, t.error, t.checked_at, o.status AS order_status, o.customer_name FROM courier_track t JOIN orders o ON o.id=t.order_id ORDER BY t.checked_at DESC LIMIT 30`).all() };
}

function start() {
  const every = 30 * 60000;
  const t1 = setTimeout(maybeSync, 15000); if (t1.unref) t1.unref();
  const t2 = setInterval(maybeSync, every); if (t2.unref) t2.unref();
}
/* runs a check if the last one is older than 30 minutes (the server may restart often, so timers alone are not enough) */
function maybeSync() {
  if (!configured() || running) return;
  const last = db.prepare("SELECT (strftime('%s','now') - strftime('%s', at)) AS ago FROM courier_sync_log ORDER BY id DESC LIMIT 1").get();
  if (last && last.ago < 30 * 60) return;
  sync().catch(e => console.error('Delhivery sync', e.message));
}
/* checks the token with a dummy tracking number: a wrong token gets 401 from Delhivery */
async function test() {
  if (!configured()) return { ok: false, reason: 'DELHIVERY_TOKEN is not set in Hostinger yet.' };
  try { await fetchWaybills(['0000000000000']); return { ok: true }; }
  catch (e) { return { ok: false, reason: e.name === 'AbortError' ? 'Delhivery did not reply in time. Try again.' : e.message }; }
}
module.exports = { configured, sync, fresh, latest, adminStatus, start, mapStatus, maybeSync, test };
