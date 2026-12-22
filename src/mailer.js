'use strict';
/* Customer emails: order confirmation and dispatch, plus the new-order alert.
   Sends through Resend (resend.com):
     RESEND_API_KEY      the API key from Resend
     MAIL_FROM           default "RIANYA <hello@rianya.in>" (its domain must be verified in Resend)
     MAIL_REPLY_TO       default hello@rianya.in
     ORDER_ALERT_EMAIL   where new-order alerts go, default hello@rianya.in
     MAIL_TRANSPORT=file local testing: writes emails to DATA_DIR/mail-outbox instead of sending
   Nothing is sent until RESEND_API_KEY is set. */
const fs = require('fs');
const path = require('path');
const { sql, DATA_DIR } = require('./db');
const CONTENT = require('./content');
const COUR = require('./couriers');

const SITE = () => String(process.env.FRONTEND_URL || 'https://rianya.in').replace(/\/$/, '');
const fileMode = () => process.env.MAIL_TRANSPORT === 'file';
const apiKey = () => String(process.env.RESEND_API_KEY || '').trim();
function configured() { return fileMode() || !!apiKey(); }
const fromAddr = () => process.env.MAIL_FROM || 'RIANYA <hello@rianya.in>';
const replyTo = () => process.env.MAIL_REPLY_TO || 'hello@rianya.in';
/* website-editable email text; falls back to the defaults if it cannot be read */
const loadText = async () => { try { return await CONTENT.overrides(); } catch (e) { return {}; } };

/* text helpers */
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const ctOf = ov => k => (k in ov ? ov[k] : (CONTENT.SCHEMA.fields[k] || {}).d);
const fill = (s, o) => String(s || '').replace(/\{name\}/g, o.customer_name.split(' ')[0]).replace(/\{order\}/g, o.id);

function build(o, kind, ov) {
  const ct = ctOf(ov || {});
  const P = kind === 'dispatch' ? 'em.d' : 'em.c';
  const items = JSON.parse(o.items || '[]');
  const tr = kind === 'dispatch' ? COUR.tracking(o) : null;
  const trackSite = `${SITE()}/track-order`;
  const subject = fill(ct(P + '.subject'), o), k = fill(ct(P + '.k'), o), h = fill(ct(P + '.h'), o), text = fill(ct(P + '.text'), o), foot = ct('em.foot');
  const amt = '₹' + Math.round(Number(o.total) || 0).toLocaleString('en-IN');
  const payLabel = o.pay_method === 'cod' ? `Cash on Delivery · pay ${amt} on delivery` : `Paid online in advance · ${amt} received`;
  const invNote = kind === 'confirmation' ? 'Your GST invoice is attached to this email as a PDF.' : '';
  const rows = [['Subtotal', inr(o.subtotal)]];
  if (o.discount) rows.push([`Code ${o.coupon || ''}`.trim(), '−' + inr(o.discount)]);
  if (o.prepaid_discount) rows.push(['Prepaid saving', '−' + inr(o.prepaid_discount)]);
  rows.push([o.pay_method === 'cod' ? 'Shipping & COD fee' : 'Shipping', o.shipping ? inr(o.shipping) : 'Free']);
  const btn = (href, label) => `<a href="${esc(href)}" style="display:inline-block;background:#1F2B22;color:#F6F3ED;text-decoration:none;border-radius:40px;padding:14px 26px;font:600 12px/1 Arial,sans-serif;letter-spacing:2px;text-transform:uppercase">${esc(label)}</a>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#F3F1ED;color:#1F2B22">
<div style="display:none;max-height:0;overflow:hidden">${esc(text)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F1ED"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBFAF7;border:1px solid #DAD6CB;border-radius:20px;overflow:hidden">
<tr><td align="center" style="padding:28px 24px 8px"><a href="${esc(SITE())}"><img src="${esc(SITE())}/mail/logo.png" width="150" alt="RIANYA" style="display:block;border:0;width:150px;height:auto"></a></td></tr>
<tr><td style="padding:12px 32px 4px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:3px;text-transform:uppercase;color:#A8693F;text-align:center">${esc(k)}</td></tr>
<tr><td style="padding:4px 32px 10px;font:400 32px/1.15 Georgia,'Times New Roman',serif;color:#1F2B22;text-align:center">${esc(h)}</td></tr>
<tr><td style="padding:0 40px 20px;font:400 15px/1.65 Arial,sans-serif;color:#4C5340;text-align:center">${esc(text)}</td></tr>
<tr><td style="padding:0 32px 18px" align="center"><table role="presentation" cellpadding="0" cellspacing="0" style="background:#F3F1ED;border-radius:12px"><tr><td style="padding:12px 20px;font:400 14px/1.5 Arial,sans-serif;color:#1F2B22">Order <b>${esc(o.id)}</b> · ${esc(payLabel)}</td></tr></table>${invNote ? `<p style="margin:10px 0 0;font:400 13px/1.5 Arial,sans-serif;color:#5E6658">${esc(invNote)}</p>` : ''}</td></tr>
${tr ? `<tr><td style="padding:0 32px 22px" align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #DAD6CB;border-radius:14px"><tr><td style="padding:18px 20px;font:400 14px/1.6 Arial,sans-serif;color:#1F2B22;text-align:center">
  Courier: <b>${esc(tr.courier)}</b>${tr.awb ? `<br>Tracking number (AWB): <b style="font-size:17px;letter-spacing:1px">${esc(tr.awb)}</b>` : ''}
  ${tr.url ? `<div style="padding-top:14px">${btn(tr.url, tr.exact ? 'Track your parcel' : 'Track on ' + tr.courier)}</div>${!tr.exact && tr.awb ? `<div style="padding-top:8px;font-size:12px;color:#6B705F">Enter the tracking number on the ${esc(tr.courier)} page.</div>` : ''}` : ''}
  <div style="padding-top:10px;font-size:12px"><a href="${esc(trackSite)}" style="color:#A8693F">Or track on rianya.in with your order number and mobile number</a></div></td></tr></table></td></tr>`
    : kind === 'dispatch' ? `<tr><td style="padding:0 32px 22px" align="center">${btn(trackSite, 'Track your order')}</td></tr>` : ''}
<tr><td style="padding:0 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #DAD6CB">
${items.map(i => `<tr><td style="padding:12px 0;font:400 14px/1.4 Arial,sans-serif;color:#1F2B22;border-bottom:1px solid #EAE7DE">${esc(i.name)} × ${Number(i.q) || 1}</td><td align="right" style="padding:12px 0;font:400 14px Arial,sans-serif;color:#1F2B22;border-bottom:1px solid #EAE7DE">${inr((i.price || 0) * (i.q || 1))}</td></tr>`).join('')}
${rows.map(([a, b]) => `<tr><td style="padding:6px 0;font:400 13px Arial,sans-serif;color:#6B705F">${esc(a)}</td><td align="right" style="padding:6px 0;font:400 13px Arial,sans-serif;color:#6B705F">${esc(b)}</td></tr>`).join('')}
<tr><td style="padding:10px 0 4px;font:600 16px Arial,sans-serif;color:#1F2B22;border-top:1px solid #DAD6CB">Total</td><td align="right" style="padding:10px 0 4px;font:600 16px Arial,sans-serif;color:#1F2B22;border-top:1px solid #DAD6CB">${inr(o.total)}</td></tr>
</table></td></tr>
<tr><td style="padding:18px 32px 6px;font:400 13px/1.6 Arial,sans-serif;color:#6B705F"><b style="color:#1F2B22">Delivering to</b><br>${esc(o.customer_name)}<br>${esc(o.address)}<br>${esc(o.city)} – ${esc(o.pincode)}</td></tr>
${kind === 'confirmation' ? `<tr><td style="padding:16px 32px 4px" align="center">${btn(trackSite, 'Track your order')}</td></tr>` : ''}
<tr><td style="padding:22px 32px 26px;font:400 12px/1.6 Arial,sans-serif;color:#6B705F;text-align:center;border-top:1px solid #EAE7DE">${esc(foot)}<br><span style="color:#A8693F">Elevating Everyday Beauty.</span><br>${esc(ct('biz.name') || 'RIANYA Beauty and Lifestyle')}${ct('biz.gstin') ? ' · GSTIN ' + esc(ct('biz.gstin')) : ''}</td></tr>
</table></td></tr></table></body></html>`;
  const plain = [k.toUpperCase(), '', h, '', text, '', `Order ${o.id} · ${payLabel}`, invNote,
    ...(tr ? ['', `Courier: ${tr.courier}`, tr.awb ? `Tracking number (AWB): ${tr.awb}` : '', tr.url ? `Track: ${tr.url}` : ''] : []),
    '', ...items.map(i => `${i.name} x ${i.q} — ${inr((i.price || 0) * (i.q || 1))}`), ...rows.map(([a, b]) => `${a}: ${b}`), `Total: ${inr(o.total)}`,
    '', `Delivering to: ${o.customer_name}, ${o.address}, ${o.city} – ${o.pincode}`, '', `Track your order: ${trackSite}`, '', foot].filter(x => x !== undefined).join('\n');
  return { subject, html, text: plain };
}

const log = async (orderId, kind, to, status, error) => {
  try {
    await sql`INSERT INTO email_log (order_id, kind, to_addr, status, error) VALUES (${orderId || null}, ${kind}, ${to}, ${status}, ${error ? String(error).slice(0, 300) : null})`;
  } catch (e) { console.error('email_log insert failed', e.message); }
};
const alreadySent = async (orderId, kind) => {
  const rows = await sql`SELECT 1 FROM email_log WHERE order_id=${orderId} AND kind=${kind} AND status='sent'`;
  return rows.length > 0;
};

/* idemKey stops Resend sending the same automatic email twice (it remembers keys for 24 hours) */
async function deliver(to, msg, idemKey) {
  if (fileMode()) { const dir = path.join(DATA_DIR, 'mail-outbox'); fs.mkdirSync(dir, { recursive: true }); const stem = path.join(dir, Date.now() + '-' + Math.random().toString(36).slice(2, 7)); fs.writeFileSync(stem + '.html', msg.html); (msg.attachments || []).forEach(a => fs.writeFileSync(stem + '-' + a.filename, a.content)); return { id: 'file' }; }
  const body = { from: fromAddr(), to: [to], reply_to: replyTo(), subject: msg.subject, html: msg.html, text: msg.text };
  if (msg.attachments && msg.attachments.length) body.attachments = msg.attachments.map(a => ({ filename: a.filename, content: Buffer.from(a.content).toString('base64') }));
  const headers = { Authorization: 'Bearer ' + apiKey(), 'Content-Type': 'application/json' };
  if (idemKey) headers['Idempotency-Key'] = idemKey;
  let r;
  try { r = await fetch('https://api.resend.com/emails', { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) }); }
  catch (e) { throw new Error(e.name === 'TimeoutError' ? 'Resend did not reply in time.' : 'Could not reach Resend.'); }
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'Resend did not accept the API key or the sender address. ' + (d.message || '') : (d.message || 'Resend replied ' + r.status));
  return d;
}

/* send one order email; never throws. force=true sends again even if already sent. */
async function sendOrderEmail(orderId, kind, force) {
  try {
    if (!['confirmation', 'dispatch'].includes(kind)) return { ok: false, reason: 'Unknown email' };
    const rows = await sql`SELECT * FROM orders WHERE id=${orderId}`;
    const o = rows[0];
    if (!o) return { ok: false, reason: 'Order not found' };
    const to = String(o.customer_email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(to)) return { ok: false, reason: 'This customer did not give an email address.' };
    if (!configured()) { await log(o.id, kind, to, 'skipped', 'Email sending is not set up yet'); return { ok: false, reason: 'Email sending is not set up yet.' }; }
    if (!force && await alreadySent(o.id, kind)) return { ok: false, reason: 'Already sent' };
    const msg = build(o, kind, await loadText());
    /* order confirmation carries the GST invoice as a PDF */
    if (kind === 'confirmation') {
      try {
        const INV = require('./invoice');
        if (INV.issued(o)) { const buf = await INV.pdf(o); msg.attachments = [{ filename: INV.fileName(await INV.numberFor(o)), content: buf, contentType: 'application/pdf' }]; }
      } catch (e) { console.error('Invoice PDF failed', o.id, e.message); }
    }
    await deliver(to, msg, force ? null : `order-${o.id}-${kind}`);
    await log(o.id, kind, to, 'sent');
    return { ok: true };
  } catch (e) {
    console.error('Email failed', orderId, kind, e.message);
    try {
      const rows = await sql`SELECT customer_email FROM orders WHERE id=${orderId}`;
      await log(orderId, kind, (rows[0] && rows[0].customer_email) || '?', 'failed', e.message);
    } catch (x) { }
    return { ok: false, reason: 'Sending failed: ' + e.message };
  }
}
const { later } = require('./background');
const queue = (orderId, kind) => later(() => sendOrderEmail(orderId, kind), 'Order email');

async function sendTest(to) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(to || ''))) throw Object.assign(new Error('Enter a valid email address.'), { status: 400 });
  if (!configured()) throw Object.assign(new Error('Email sending is not set up yet. Add RESEND_API_KEY in Vercel first.'), { status: 400 });
  const sample = { id: 'RY-TEST', customer_name: 'Test Customer', customer_email: to, address: '12 Sample Street', city: 'Ahmedabad', pincode: '380001', pay_method: 'upi', items: JSON.stringify([{ name: 'RIANYA Radiance Revival Serum', q: 1, price: 899 }]), subtotal: 899, discount: 0, prepaid_discount: 45, shipping: 0, total: 854, courier: 'Delhivery', awb: '1234567890123' };
  try { await deliver(to, build(sample, 'dispatch', await loadText())); await log(null, 'test', to, 'sent'); }
  catch (e) { await log(null, 'test', to, 'failed', e.message); throw Object.assign(new Error('Sending failed: ' + e.message), { status: 400 }); }
}
async function status() {
  const logRows = await sql`SELECT * FROM email_log ORDER BY id DESC LIMIT 40`;
  const sent30 = await sql`SELECT COUNT(*) n FROM email_log WHERE status='sent' AND at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '30 days')::TEXT`;
  const failed30 = await sql`SELECT COUNT(*) n FROM email_log WHERE status='failed' AND at >= (NOW() AT TIME ZONE 'UTC' - INTERVAL '30 days')::TEXT`;
  return { configured: configured(), host: fileMode() ? 'the local outbox folder' : 'Resend', from: fromAddr(),
    log: logRows,
    sent30: parseInt(sent30[0].n) || 0,
    failed30: parseInt(failed30[0].n) || 0 };
}
const forOrder = async id => await sql`SELECT kind, to_addr, status, error, at FROM email_log WHERE order_id=${id} ORDER BY id`;

/* ---- New-order alert to the store inbox ---- */
const alertTo = () => String(process.env.ORDER_ALERT_EMAIL || 'hello@rianya.in').trim();
function buildAdminAlert(o) {
  const items = JSON.parse(o.items || '[]');
  const amt = '₹' + Math.round(Number(o.total) || 0).toLocaleString('en-IN');
  const pay = o.pay_method === 'cod' ? `COD — collect ${amt} on delivery` : `Prepaid — ${amt} paid online`;
  const adminUrl = `${SITE()}/admin`;
  const subject = `🛎️ New order ${o.id} · ${amt} · ${o.pay_method === 'cod' ? 'COD' : 'Prepaid'}`;
  const btn = (href, label) => `<a href="${esc(href)}" style="display:inline-block;background:#1F2B22;color:#F6F3ED;text-decoration:none;border-radius:40px;padding:14px 26px;font:600 12px/1 Arial,sans-serif;letter-spacing:2px;text-transform:uppercase">${esc(label)}</a>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#F3F1ED;color:#1F2B22">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F3F1ED"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#FBFAF7;border:1px solid #DAD6CB;border-radius:20px;overflow:hidden">
<tr><td style="padding:22px 32px 6px;font:600 11px/1.4 Arial,sans-serif;letter-spacing:3px;text-transform:uppercase;color:#A8693F">New order received</td></tr>
<tr><td style="padding:0 32px 10px;font:400 30px/1.15 Georgia,serif;color:#1F2B22">Order ${esc(o.id)}</td></tr>
<tr><td style="padding:0 32px 16px" align="left"><table role="presentation" cellpadding="0" cellspacing="0" style="background:#F3F1ED;border-radius:12px"><tr><td style="padding:12px 20px;font:600 15px/1.5 Arial,sans-serif;color:#1F2B22">${esc(pay)}</td></tr></table></td></tr>
<tr><td style="padding:0 32px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #DAD6CB">
${items.map(i => `<tr><td style="padding:10px 0;font:400 14px/1.4 Arial,sans-serif;color:#1F2B22;border-bottom:1px solid #EAE7DE">${esc(i.name)} × ${Number(i.q) || 1}</td><td align="right" style="padding:10px 0;font:400 14px Arial,sans-serif;color:#1F2B22;border-bottom:1px solid #EAE7DE">${inr((i.price || 0) * (i.q || 1))}</td></tr>`).join('')}
<tr><td style="padding:10px 0 4px;font:600 16px Arial,sans-serif;color:#1F2B22">Total</td><td align="right" style="padding:10px 0 4px;font:600 16px Arial,sans-serif;color:#1F2B22">${inr(o.total)}</td></tr>
</table></td></tr>
<tr><td style="padding:16px 32px 4px;font:400 13px/1.7 Arial,sans-serif;color:#4C5340"><b style="color:#1F2B22">Customer</b><br>${esc(o.customer_name)}<br>${esc(o.customer_phone || '')}${o.customer_email ? '<br>' + esc(o.customer_email) : ''}<br>${esc(o.address)}, ${esc(o.city)} – ${esc(o.pincode)}</td></tr>
<tr><td style="padding:18px 32px 26px" align="center">${btn(adminUrl, 'Open admin')}</td></tr>
</table></td></tr></table></body></html>`;
  const text = [`NEW ORDER ${o.id}`, pay, '', ...items.map(i => `${i.name} x ${i.q} — ${inr((i.price || 0) * (i.q || 1))}`), `Total: ${inr(o.total)}`,
    '', `Customer: ${o.customer_name}, ${o.customer_phone || ''}${o.customer_email ? ', ' + o.customer_email : ''}`, `${o.address}, ${o.city} – ${o.pincode}`, '', `Admin: ${adminUrl}`].join('\n');
  return { subject, html, text };
}
async function sendAdminAlert(orderId, force) {
  try {
    const rows = await sql`SELECT * FROM orders WHERE id=${orderId}`;
    const o = rows[0];
    if (!o) return { ok: false, reason: 'Order not found' };
    const to = alertTo();
    if (!configured()) { await log(o.id, 'admin_alert', to, 'skipped', 'Email sending is not set up yet'); return { ok: false, reason: 'Email not set up' }; }
    if (!force && await alreadySent(o.id, 'admin_alert')) return { ok: false, reason: 'Already sent' };
    await deliver(to, buildAdminAlert(o), force ? null : `order-${o.id}-admin_alert`);
    await log(o.id, 'admin_alert', to, 'sent');
    return { ok: true };
  } catch (e) {
    console.error('Admin alert failed', orderId, e.message);
    try { await log(orderId, 'admin_alert', alertTo(), 'failed', e.message); } catch (x) { }
    return { ok: false, reason: e.message };
  }
}
const queueAdminAlert = (orderId) => later(() => sendAdminAlert(orderId), 'New-order alert');

module.exports = { configured, sendOrderEmail, queue, sendTest, status, forOrder, build, sendAdminAlert, queueAdminAlert };
