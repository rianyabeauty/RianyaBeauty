'use strict';
const { sql, getSetting, setSetting } = require('./db');
const RP = require('./reports');

const K = ['wa_recipients', 'wa_auto', 'wa_time', 'wa_token', 'wa_phone_id', 'wa_template', 'wa_lang', 'wa_last_sent'];
const get = async k => (await getSetting(k)) || '';
const MAX = 5;
const normPhone = x => String(x || '').replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
const recipients = async () => { try { const a = JSON.parse(await get('wa_recipients') || '[]'); return Array.isArray(a) ? a.filter(r => /^[6-9]\d{9}$/.test(r.phone)).slice(0, MAX) : []; } catch (e) { return []; } };
const numbers = async () => (await recipients()).map(r => r.phone);

async function config() {
  const t = await get('wa_token');
  const recs = await recipients();
  const nums = recs.map(r => r.phone);
  const logRows = await sql`SELECT * FROM wa_log ORDER BY id DESC LIMIT 15`;
  return { max: MAX, recipients: recs, numbers: nums, auto: (await get('wa_auto')) === '1', time: (await get('wa_time')) || '21:00', phoneId: await get('wa_phone_id'), template: (await get('wa_template')) || 'daily_sales_report', lang: (await get('wa_lang')) || 'en',
    tokenSet: !!t, tokenHint: t ? '••••' + t.slice(-4) : '', lastSent: await get('wa_last_sent'), ready: !!(t && await get('wa_phone_id') && nums.length),
    log: logRows };
}
function bad(m) { const e = new Error(m); e.status = 400; return e; }
const log = async (day, to, ok, info) => { try { await sql`INSERT INTO wa_log (day,recipient,ok,info) VALUES (${day},${to},${ok?1:0},${String(info||'').slice(0,300)})`; } catch(e) {} };

async function save(b) {
  if (b.recipients !== undefined) {
    if (!Array.isArray(b.recipients)) throw bad('Send a list of founders.');
    const list = b.recipients.map(r => ({ name: String((r && r.name) || '').replace(/[<>\u0000-\u001f]/g, '').trim().slice(0, 40), phone: normPhone(r && r.phone) })).filter(r => r.phone || r.name);
    if (list.length > MAX) throw bad(`You can add up to ${MAX} founders.`);
    for (const r of list) { if (!/^[6-9]\d{9}$/.test(r.phone)) throw bad(`Check the mobile number for ${r.name || 'a founder'} (10 digits).`); if (!r.name) throw bad('Add a name for every number.'); }
    if (new Set(list.map(r => r.phone)).size !== list.length) throw bad('The same number is added twice.');
    await setSetting('wa_recipients', JSON.stringify(list));
  }
  if (b.auto !== undefined) await setSetting('wa_auto', b.auto ? '1' : '0');
  if (b.time !== undefined && /^([01]\d|2[0-3]):[0-5]\d$/.test(b.time)) await setSetting('wa_time', b.time);
  if (b.phoneId !== undefined) await setSetting('wa_phone_id', String(b.phoneId).replace(/\D/g, '').slice(0, 30));
  if (b.template !== undefined) await setSetting('wa_template', String(b.template).replace(/[^a-z0-9_]/g, '').slice(0, 60));
  if (b.lang !== undefined) await setSetting('wa_lang', String(b.lang).replace(/[^A-Za-z_]/g, '').slice(0, 10) || 'en');
  if (b.token) await setSetting('wa_token', String(b.token).trim().slice(0, 600));
  if (b.clearToken) await setSetting('wa_token', '');
  return config();
}

async function sendTo(to, data) {
  const phoneId = await get('wa_phone_id'), token = await get('wa_token'), template = (await get('wa_template')) || 'daily_sales_report', lang = (await get('wa_lang')) || 'en';
  const res = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: '91' + to, type: 'template', template: { name: template, language: { code: lang }, components: [{ type: 'body', parameters: data.params.map(t => ({ type: 'text', text: t })) }] } }),
    signal: AbortSignal.timeout(15000)
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((j.error && (j.error.error_user_msg || j.error.message)) || ('HTTP ' + res.status));
  return (j.messages && j.messages[0] && j.messages[0].id) || 'sent';
}

async function sendReport(day) {
  const c = await config();
  if (!c.ready) { const e = new Error('Add the WhatsApp Business details and at least one founder first.'); e.status = 400; throw e; }
  const data = await RP.daily(day);
  const out = [];
  for (const n of c.numbers) {
    try { const id = await sendTo(n, data); await log(data.day, n, true, id); out.push({ to: n, ok: true }); }
    catch (err) { await log(data.day, n, false, err.message); out.push({ to: n, ok: false, error: err.message }); }
  }
  return { day: data.day, results: out };
}

let timer = null;
async function tick() {
  try {
    const c = await config();
    if (!c.auto || !c.ready) return;
    const now = new Date(Date.now() + 330 * 60000);
    const today = now.toISOString().slice(0, 10), hhmm = now.toISOString().slice(11, 16);
    if (hhmm < c.time || c.lastSent === today) return;
    await setSetting('wa_last_sent', today);
    await sendReport(today);
  } catch (e) { console.error('Daily WhatsApp report:', e.message); }
}
function start() {
  if (timer) return;
  timer = setInterval(tick, 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = { config, save, sendReport, start, tick };
