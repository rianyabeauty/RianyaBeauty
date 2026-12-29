'use strict';
const { sql } = require('./db');

const BASE = () => String(process.env.DELHIVERY_BASE || 'https://track.delhivery.com').replace(/\/$/, '');
const TOKEN = () => String(process.env.DELHIVERY_TOKEN || '').trim();
const configured = () => !!TOKEN();
const OPEN = ['confirmed', 'packed', 'shipped', 'out_for_delivery'];
const isDelhivery = o => /delhivery/i.test(o.courier || '') && !!String(o.awb || '').trim();
const RANK = { confirmed: 0, packed: 1, shipped: 2, out_for_delivery: 3, delivered: 4 };

function mapStatus(type, status) {
  const t = String(type || '').toUpperCase(), s = String(status || '').toLowerCase();
  if (t === 'DL') return /rto|return/.test(s) ? 'rto' : 'delivered';
  if (t === 'RT') return 'rto';
  if (/^rto|returned to origin/.test(s)) return 'rto';
  if (t === 'UD') {
    if (/dispatched|out for delivery/.test(s)) return 'out_for_delivery';
    if (/in transit|pending|reached|picked up/.test(s)) return 'shipped';
    return null;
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

/* true when Delhivery's latest status for this AWB says the shipment was cancelled */
async function isCancelled(awb) {
  const k = String(awb || '').trim(), s = (await fetchWaybills([k]))[k], st = (s && s.Status) || {};
  return /cancel+ed/i.test(`${st.Status || ''} ${st.Instructions || ''}`);
}

async function apply(o, s) {
  const st = s.Status || {};
  const scans = (s.Scans || []).map(x => x.ScanDetail || x).filter(Boolean).map(x => ({ at: x.ScanDateTime || x.StatusDateTime || '', scan: x.Scan || '', type: x.ScanType || '', loc: x.ScannedLocation || '', note: x.Instructions || '' }))
    .sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 25);
  await sql`INSERT INTO courier_track (order_id, awb, status, status_type, location, status_at, instructions, scans, checked_at, error)
    VALUES (${o.id},${o.awb},${st.Status||''},${st.StatusType||''},${st.StatusLocation||''},${st.StatusDateTime||''},${st.Instructions||''},${JSON.stringify(scans)},${Date.now()},NULL)
    ON CONFLICT(order_id) DO UPDATE SET awb=EXCLUDED.awb, status=EXCLUDED.status, status_type=EXCLUDED.status_type, location=EXCLUDED.location, status_at=EXCLUDED.status_at, instructions=EXCLUDED.instructions, scans=EXCLUDED.scans, checked_at=EXCLUDED.checked_at, error=NULL`;
  const to = mapStatus(st.StatusType, st.Status);
  if (!to || to === o.status || !OPEN.includes(o.status)) return false;
  if (to !== 'rto' && (RANK[to] || 0) <= (RANK[o.status] || 0)) return false;
  const setStatus = require('./routes/admin').setStatus;
  return setStatus(o.id, to, `Delhivery: ${st.Status || ''}${st.StatusLocation ? ' · ' + st.StatusLocation : ''}`.trim());
}

let running = false;
async function sync(ids) {
  if (!configured()) return { ok: false, reason: 'Delhivery API token is not set up yet.' };
  if (running) return { ok: false, reason: 'A check is already running. Try again in a minute.' };
  running = true;
  let checked = 0, changed = 0; const errors = [];
  try {
    let rows;
    if (ids && ids.length) {
      rows = await sql.query(`SELECT * FROM orders WHERE id = ANY($1)`, [ids]);
    } else {
      rows = await sql.query(`SELECT * FROM orders WHERE status = ANY($1) AND awb IS NOT NULL AND awb <> '' AND created_at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '60 days')::TEXT`, [OPEN]);
    }
    const list = rows.filter(isDelhivery);
    for (let i = 0; i < list.length; i += 25) {
      const part = list.slice(i, i + 25);
      try {
        const got = await fetchWaybills(part.map(o => String(o.awb).trim()));
        for (const o of part) {
          const s = got[String(o.awb).trim()];
          checked++;
          if (s) { if (await apply(o, s)) changed++; }
          else await sql`INSERT INTO courier_track (order_id, awb, checked_at, error) VALUES (${o.id},${o.awb},${Date.now()},${'Delhivery has no record of this tracking number yet.'})
            ON CONFLICT(order_id) DO UPDATE SET checked_at=EXCLUDED.checked_at, error=EXCLUDED.error`;
        }
      } catch (e) { errors.push(e.message); }
    }
    await sql`INSERT INTO courier_sync_log (checked, changed, info) VALUES (${checked},${changed},${errors.length ? errors[0].slice(0, 200) : null})`;
    await sql`DELETE FROM courier_sync_log WHERE id NOT IN (SELECT id FROM courier_sync_log ORDER BY id DESC LIMIT 300)`;
    return errors.length && !checked ? { ok: false, reason: errors[0], checked, changed } : { ok: true, checked, changed, warning: errors[0] || null };
  } finally { running = false; }
}

async function fresh(o) {
  if (!configured() || !isDelhivery(o)) return;
  const rows = await sql`SELECT checked_at FROM courier_track WHERE order_id=${o.id}`;
  const t = rows[0];
  if (t && Date.now() - (t.checked_at || 0) < 15 * 60000) return;
  if (!OPEN.includes(o.status) && t) return;
  await Promise.race([sync([o.id]), new Promise(r => setTimeout(r, 6000))]).catch(() => { });
}

async function latest(orderId) {
  const rows = await sql`SELECT * FROM courier_track WHERE order_id=${orderId}`;
  const t = rows[0];
  if (!t || (!t.status && !t.error)) return null;
  let scans = []; try { scans = JSON.parse(t.scans || '[]'); } catch (e) { }
  return { status: t.status, label: label(t.status_type, t.status), location: t.location, at: t.status_at, note: t.instructions, scans: scans.slice(0, 6), checkedAt: t.checked_at, error: t.error };
}

async function adminStatus() {
  const open = (await sql`SELECT courier, awb FROM orders WHERE status = ANY(${OPEN}) AND awb IS NOT NULL AND awb <> ''`).filter(isDelhivery).length;
  const log = await sql`SELECT * FROM courier_sync_log ORDER BY id DESC LIMIT 10`;
  const recent = await sql`SELECT t.order_id, t.awb, t.status, t.location, t.checked_at, t.error, o.customer_name, o.status AS order_status
    FROM courier_track t JOIN orders o ON o.id = t.order_id ORDER BY t.checked_at DESC NULLS LAST LIMIT 20`;
  return { configured: configured(), base: BASE(), open, log, recent };
}

function start() {
  const every = 30 * 60000;
  const t1 = setTimeout(maybeSync, 15000); if (t1.unref) t1.unref();
  const t2 = setInterval(maybeSync, every); if (t2.unref) t2.unref();
}

function maybeSync() {
  if (!configured() || running) return;
  return sync().catch(e => console.error('Delhivery sync', e.message));
}

async function test() {
  if (!configured()) return { ok: false, reason: 'DELHIVERY_TOKEN is not set yet.' };
  try { await fetchWaybills(['0000000000000']); return { ok: true }; }
  catch (e) { return { ok: false, reason: e.name === 'AbortError' ? 'Delhivery did not reply in time.' : e.message }; }
}

module.exports = { configured, sync, fresh, latest, adminStatus, start, mapStatus, maybeSync, test, isCancelled };
